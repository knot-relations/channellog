import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { TERMS_PAGE } from '@/lib/product';
import { Credit } from '@/components/Credit';
import { bytesLabel, dateTimeLabel } from '@/components/format';
import { canSeeChannel } from '@/lib/access';
import { archiveStatus } from '@/lib/alerts';
import { requireViewer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { scheduleContinue } from '@/lib/cron';
import { channelStatuses, runSync } from '@/lib/ingest/jobs';
import { limitsLifted, setLimitsLifted } from '@/lib/capacity';
import { limitsFor } from '@/lib/capacityRules';
import { dbProviderOf, dbRegionOf, DB_LABEL, regionLabel } from '@/lib/dbProvider';
import RegionWarning from '@/components/RegionWarning';
import { env } from '@/lib/env';
import { licenseState, memberCount, purchaseUrl, registerLicenseKey, seatCheck } from '@/lib/license';
import { SEAT_GRACE_DAYS } from '@/lib/licenseKey';
import { getSettings, setSettings } from '@/lib/settings';
import { updateState, workflowSetupUrl } from '@/lib/updates';
import { APP_VERSION } from '@/lib/version';

// 管理画面（docs/spec.md §8）。Slack の管理者・オーナーだけ。
// 取り込みの状況・初回の取り込みの「続きを進める」・容量。
// ここにはメッセージの中身を出さない（管理者にも閲覧の特権は無い・§6）。

export const maxDuration = 300;

// ファイルの状態（files.status）の呼び名。保存済みは「ファイル」の行に件数と量でまとめて出す
const FILE_STATUS_LABEL: Record<string, string> = {
  pending: '保存待ち',
  failed: '保存に失敗',
  skipped: '上限のため保存せず',
  too_large: '大きすぎて保存せず',
  external: '外部のファイル・保存せず',
  hidden: 'Slack で見えなくなっていた',
  deleted: '削除済み',
};

async function runNow() {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const s = await runSync('initial', 240);
  if (!s.finished) scheduleContinue(1, 'initial');
  const msg = s.finished
    ? '取り込みは追いついています。'
    : `進めました（チャンネル ${s.channelsDone} 件完了・${s.channelsIncomplete} 件続きあり、ファイル ${s.files} 件）。続きがあります。`;
  redirect(`/admin?ran=${encodeURIComponent(msg)}`);
}

// 容量の上限を外す・戻す（docs/product-spec.md §7-1）
async function setLimits(lift: boolean) {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const n = await setLimitsLifted(lift);
  if (lift && n > 0) scheduleContinue(1, 'initial');
  const msg = lift
    ? `ファイルの合計の上限を外しました。${n > 0 ? `保存していなかったファイル ${n} 件を取り直します。` : ''}`
    : 'ファイルの合計の上限を戻しました。';
  redirect(`/admin?ran=${encodeURIComponent(msg)}`);
}

// チャンネルの非表示（docs/spec.md §8）。全員から見えなくなり、取り込みも止まる。
// 保存済みのデータは消さない。戻すと、Slack で見えている範囲を取り込み直して、止めていた間を埋める。
async function setHidden(channelId: string, hide: boolean) {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const s = sql();
  const [c] = await s<{ name: string }[]>`select name from channels where channel_id = ${channelId}`;
  if (!c) redirect('/admin');
  if (hide) {
    await s`
      update channels set hidden_at = now(), hidden_by = ${viewer.userId}
      where channel_id = ${channelId} and hidden_at is null
    `;
  } else {
    await s.begin(async (tx) => {
      await tx`update channels set hidden_at = null, hidden_by = null where channel_id = ${channelId}`;
      // 初回の取り込みからやり直す（止めていた間の分を埋めるため）
      await tx`delete from sync_state where channel_id = ${channelId} and kind = 'initial'`;
    });
  }
  revalidatePath('/', 'layout');
  const msg = hide
    ? `#${c.name} を非表示にしました。取り込みも止まります（保存済みのデータは残っています）。`
    : `#${c.name} を表示に戻しました。次の取り込みで、止めていた間の分を取り込み直します。`;
  redirect(`/admin?ran=${encodeURIComponent(msg)}`);
}

// ライセンスキーを入れる（docs/product-spec.md §9-2）
const KEY_FAILURE: Record<string, string> = {
  format: 'キーの形が違います。メールのキーを、前後の空白を含めずにそのまま貼ってください。',
  signature: 'キーを確かめられませんでした。一部が欠けていないか確かめてください。',
  team: 'このキーは別のワークスペース用です。購入したときのワークスペースとつないでいるか確かめてください。',
  major: 'このキーはこの版のアプリでは使えません。',
  no_public_key: 'この版のアプリはまだキーを受け付けません。新しい版に更新してください。',
};

async function registerKey(form: FormData) {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const key = String(form.get('license_key') ?? '');
  const r = await registerLicenseKey(key);
  if (!r.ok) redirect(`/admin?ran=${encodeURIComponent(KEY_FAILURE[r.reason])}`);
  if (!r.resumed) redirect(`/admin?ran=${encodeURIComponent('キーを入れました。')}`);
  scheduleContinue(1, 'initial');
  redirect(`/admin?ran=${encodeURIComponent('キーを入れました。取り込みを再開し、止まっていたあいだの分も取り込み直します。')}`);
}

// 自動の更新のワークフローを入れたと、管理者が知らせる（product-spec §8-1）
async function markWorkflowAdded() {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  await setSettings({ update_workflow: 'added' });
  redirect(`/admin?ran=${encodeURIComponent('自動の更新を有効にしました。新しい版が出ると、毎日 1 回自動で取り込みます。')}`);
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ ran?: string; license_key?: string; lift?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const { ran, license_key: keyFromPurchase, lift: liftParam } = await searchParams;
  const confirmLift = liftParam === '1';
  const s = sql();
  // 問い合わせは 1 つずつ順に待つ。Promise.all でまとめて投げると、この画面だけ
  // 応答が返らずに 5 分で打ち切られていた（2026-11-20。順にすると全部で 0.1 秒で終わる）
  const channels = await channelStatuses();
  const status = await archiveStatus();
  const update = await updateState(); // archiveStatus と同じ取得（1 時間取っておく）を使う
  // 最後に取り込みが動いた日時（定期実行・チャンネルの取り込みの完了・Slack からのイベントの処理のうち新しいもの）
  const [lastRun] = await s<{ at: Date | null }[]>`
    select greatest(
      (select max(started_at) from cron_runs),
      (select max(last_success_at) from sync_state),
      (select max(processed_at) from event_inbox)
    ) as at`;
  const problems = status.problems;
  const [usage] = await s<{ db: number }[]>`select pg_database_size(current_database())::bigint as db`;
  const files = await s<{ status: string; n: number; bytes: number | null }[]>`
      select status, count(*)::int as n, sum(size)::bigint as bytes from files group by status order by status`;
  const storedBytes = Number(files.find((f) => f.status === 'stored')?.bytes ?? 0);
  const lifted = await limitsLifted();
  const limits = limitsFor(lifted);
  const provider = dbProviderOf(env.databaseUrl);
  const dbRegion = dbRegionOf(env.databaseUrl);
  const license = await licenseState();
  const members = await memberCount();
  const appSettings = await getSettings();
  const teamId = appSettings.slack_team_id ?? '';
  // お知らせの送り先。見られないチャンネルの名前は出さない（非公開チャンネルの存在が分かるため・spec §6）。
  // まだ取り込んでいないチャンネルは、公開か非公開か分からないので名前を出さない
  const alertChannel = !appSettings.alert_webhook_url
    ? null
    : !appSettings.alert_channel || !appSettings.alert_channel_id
      ? '設定済み'
      : await canSeeChannel(viewer.userId, appSettings.alert_channel_id)
        ? appSettings.alert_channel
        : '設定済み（あなたが参加していないチャンネル）';
  const [ws] = await sql()<{ name: string }[]>`select name from workspace`;
  const buyUrl = purchaseUrl(teamId, members, ws?.name);
  const seats = await seatCheck(license);
  const upgradeUrl = license.kind === 'licensed' && license.payload.seats !== null
    ? purchaseUrl(teamId, members, ws?.name, appSettings.license_key)
    : null;
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const incomplete = channels.filter((c) => !c.hidden_at && !c.deleted_at && c.bot_is_member && !c.initial_done).length;
 

  return (
    <div className="admin">
      <header className="channel-head">
        <div className="channel-title"><h1>管理</h1></div>
      </header>
      <div className="admin-body">
        {ran && <p className="notice" role="status">{ran}</p>}

        <section>
          <h2>ライセンス</h2>
          {license.kind === 'licensed' ? (
            <table className="table table-kv">
              <tbody>
                <tr><th>状態</th><td>購入済み</td></tr>
                <tr><th>人数の上限</th><td>{license.payload.seats === null ? 'なし' : `${license.payload.seats} 人`}</td></tr>
                <tr><th>今の人数</th><td>{members} 人（ボットと無効になった人を除く）</td></tr>
              </tbody>
            </table>
          ) : license.kind === 'trial' ? (
            <p>
              試用中です。あと {license.daysLeft} 日（{day(license.endsAt)} まで）。
              試用が終わると新しいメッセージの取り込みを止めます（取り込んだものは、そのまま読めます）。
            </p>
          ) : (
            <p className="notice" role="status">
              試用の期間が {day(license.endedAt)} に終わったため、新しいメッセージの取り込みを止めています。
              取り込んだものは、そのまま読めます。購入してキーを入れると、止まっていたあいだの分も取り込み直します
              （Slack の無料プランで見えている 90 日以内のものは失われません）。
            </p>
          )}
          {seats.over && (
            <p className="notice" role="status">
              {seats.stopped
                ? <>人数（{seats.members} 人）がライセンスの上限（{seats.seats} 人）を {SEAT_GRACE_DAYS} 日間超えたため、新しいメッセージの取り込みを止めています。
                  取り込んだものは、そのまま読めます。人数の上限なしを購入するか人数を減らすと、止まっていたあいだの分も取り込み直します。</>
                : <>人数（{seats.members} 人）がライセンスの上限（{seats.seats} 人）を超えています。
                  {day(seats.stopsAt)} までに人数の上限なしを購入するか人数を減らさないと、新しいメッセージの取り込みが止まります。</>}
            </p>
          )}
          {upgradeUrl && (
            <>
              <p>
                <a className={`button${seats.over ? ' button-primary' : ''}`} href={upgradeUrl} target="_blank" rel="noopener noreferrer">人数の上限なしを購入する</a>
              </p>
              <p className="setup-note">
                今のライセンスとの差額で、人数の上限なしのライセンスを購入できます。購入後に発行されるライセンスキーを下に貼ってください。
                購入の前に<a href={TERMS_PAGE} target="_blank" rel="noopener noreferrer">利用規約</a>をご確認ください。
              </p>
              <form action={registerKey} className="setup-form">
                <label>
                  新しいライセンスキー
                  <input name="license_key" required autoComplete="off" spellCheck={false}
                    defaultValue={typeof keyFromPurchase === 'string' ? keyFromPurchase.slice(0, 2000) : undefined} />
                </label>
                <button type="submit" className="button">キーを入れる</button>
              </form>
            </>
          )}
          {license.kind !== 'licensed' && (
            <>
              <p>
                <a className="button button-primary" href={buyUrl} target="_blank" rel="noopener noreferrer">購入する</a>
              </p>
              <p className="setup-note">
                上記ボタンからライセンスキーを購入できます。購入後に発行されるライセンスキーを下に貼ってください。
                購入の前に<a href={TERMS_PAGE} target="_blank" rel="noopener noreferrer">利用規約</a>をご確認ください。
              </p>
              <form action={registerKey} className="setup-form">
                <label>
                  ライセンスキー
                  <input name="license_key" required autoComplete="off" spellCheck={false}
                    defaultValue={typeof keyFromPurchase === 'string' ? keyFromPurchase.slice(0, 2000) : undefined} />
                </label>
                <button type="submit" className="button">キーを入れる</button>
              </form>
            </>
          )}
        </section>

        <section>
          <h2>状態</h2>
          <table className="table table-kv">
            <tbody>
              <tr>
                <th>最後に取り込みが動いた日時</th>
                <td>{lastRun?.at ? dateTimeLabel(lastRun.at.toISOString()) : '—'}</td>
              </tr>
              <tr>
                <th>バージョン</th>
                <td>
                  v{update.current}
                  {update.latest && update.behind.length > 0 && (
                    <>
                      （新しいバージョン v{update.latest.version} があります。自動で入ります
                      {update.updateUrl && <>・<a href={update.updateUrl} target="_blank" rel="noopener noreferrer">今すぐ更新する</a></>}）
                    </>
                  )}
                </td>
              </tr>
              <tr>
                <th>お知らせの送り先</th>
                <td>{alertChannel ?? '—'}</td>
              </tr>
              <tr>
                <th>状態</th>
                <td className={problems.length > 0 ? 'err' : undefined}>
                  {status.stop ? `停止（${status.stop.message}）` : problems.length > 0 ? 'エラー' : '正常'}
                </td>
              </tr>
            </tbody>
          </table>
          {problems.length > 0 && <ul className="problems">{problems.map((p) => <li key={p.key}>{p.message}</li>)}</ul>}
          <UpdateWorkflowSetup />
          <p><Link href="/admin/support">自己診断と問い合わせ</Link></p>
        </section>

        {incomplete > 0 && (
          <section>
            <h2>初回の取り込み</h2>
            <p>
              初回の取り込みが終わっていないチャンネルが {incomplete} 件あります。ふだんは自動で進みます。
              止まっているように見えるときは、ここから今すぐ進められます（1 回で最大 4 分ほど。終わらなければ自動で続きが呼ばれます）。
            </p>
            <form action={runNow}>
              <button type="submit" className="button button-primary">続きを進める</button>
            </form>
          </section>
        )}

        <section>
          <h2 id="capacity">容量</h2>
          <table className="table table-kv">
            <tbody>
              <tr><th>DB（{DB_LABEL[provider]}）</th><td>{bytesLabel(Number(usage.db))}</td></tr>
              {dbRegion && (
                <tr><th>DB の地域</th><td>{regionLabel(dbRegion)}</td></tr>
              )}
              <tr>
                <th>ファイル</th>
                <td>
                  {files.find((f) => f.status === 'stored')?.n ?? 0} 件・{bytesLabel(storedBytes)}
                  {lifted ? '（上限なし）' : `（合計 ${bytesLabel(limits.totalBytes ?? 0)} まで保存）`}
                  {lifted ? (
                    <form action={setLimits.bind(null, false)}>{' '}<button type="submit" className="button">上限を戻す</button></form>
                  ) : !confirmLift && (
                    <>{' '}<a className="button" href="/admin?lift=1#capacity">上限を外す</a></>
                  )}
                </td>
              </tr>
              {files.filter((f) => f.status !== 'stored').map((f) => (
                <tr key={f.status}><th>ファイル（{FILE_STATUS_LABEL[f.status] ?? f.status}）</th><td>{f.n} 件</td></tr>
              ))}
            </tbody>
          </table>
          {confirmLift && !lifted && (
            <div className="notice" role="alert">
              <p>
                Vercel が有料プラン（Pro など）のときだけ外してください。無料プランで 1 GB を超えると、ファイルが 30 日使えなくなります。
                外すと、上限のために保存していなかったファイルのうち Slack でまだ見えるものを取り直します。
              </p>
              <form action={setLimits.bind(null, true)}>
                <button type="submit" className="button button-primary">上限を外す</button>
              </form>
              {' '}<a href="/admin#capacity">やめる</a>
            </div>
          )}
          <RegionWarning databaseUrl={env.databaseUrl} className="notice" />
        </section>

        <section>
          <h2>チャンネル</h2>
          <div className="table-wrap">
            <table className="table table-middle table-first-col">
              <thead>
                <tr><th>チャンネル</th><th>表示</th><th>件数</th><th>取り込み</th></tr>
              </thead>
              <tbody>
                {channels.map((c) => (
                  <tr key={c.channel_id} className={c.hidden_at ? 'row-hidden' : undefined}>
                    <td>{c.is_private ? '🔒' : '#'}{c.name}{c.is_archived ? '（アーカイブ済み）' : ''}{c.deleted_at ? '（削除済み）' : ''}</td>
                    <td>
                      <form action={setHidden.bind(null, c.channel_id, !c.hidden_at)}>
                        <button type="submit" className="button">
                          {c.hidden_at ? '表示に戻す' : '非表示にする'}
                        </button>
                      </form>
                      {c.hidden_at && <span className="note">非表示中（{dateTimeLabel(c.hidden_at.toISOString())}〜）</span>}
                    </td>
                    <td>{c.messages}</td>
                    <IngestCell c={c} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note">
            「非表示にする」と、そのチャンネルは全員のサイドバー・検索・リンクから消え、取り込みも止まります。<br />
            非公開チャンネルは、ボットを招待したものだけが取り込まれ、ここに出ます。
          </p>
        </section>

        <section>
          <h2>書き出し</h2>
          <table className="table table-kv">
            <tbody>
              <tr>
                <th>CSV</th>
                <td><a className="button" href="/api/admin/export?format=csv" download>ダウンロード</a>　Excel で開けます。チャンネルごとに 1 ファイル</td>
              </tr>
              <tr>
                <th>Slack の書き出しと同じ形</th>
                <td><a className="button" href="/api/admin/export?format=slack" download>ダウンロード</a>　ほかのツールへ移すとき用</td>
              </tr>
            </tbody>
          </table>
          <p className="note">
            取り込んだチャンネルのメッセージを zip で書き出します。ファイルの中身は入りません（Slack の形式では、テキストファイルの冒頭の数行が入ります）。<br />
            あなたが入っていない非公開チャンネルは入りません。
          </p>
        </section>

        <Credit />
      </div>
    </div>
  );
}

// チャンネルの取り込みの様子（初回・毎日・週 1 回の照合と、そのエラーを 1 つにまとめる）。
// エラーは次に成功すると消えるので、出ていれば今失敗しているもの
function IngestCell({ c }: { c: Awaited<ReturnType<typeof channelStatuses>>[number] }) {
  if (c.deleted_at) return <td>—</td>;
  if (c.hidden_at) return <td>止めています</td>; // 理由と日時は「表示」の列に出る
  if (c.last_error) return <td className="err">エラー（{c.last_error}）</td>;
  if (!c.bot_is_member) {
    if (c.is_private) return <td>止めています（ボットが外されました）</td>;
    return <td>{c.is_archived ? '—' : 'ボットが入れませんでした'}</td>;
  }
  if (!c.initial_done) return <td>初回の取り込み中</td>;
  const last = [c.initial_done, c.daily_done, c.weekly_done]
    .filter((d): d is Date => d !== null)
    .reduce((a, b) => (a > b ? a : b));
  return <td>{dateTimeLabel(last.toISOString())}</td>;
}

// 自動の更新を有効にする手順（docs/product-spec.md §8-1）。有効にするまでだけ出す
async function UpdateWorkflowSetup() {
  const settings = await getSettings();
  const added = settings.update_workflow === 'added' || (process.env.VERCEL_GIT_COMMIT_MESSAGE ?? '').startsWith('更新: v');
  if (added) return null;
  const setupUrl = workflowSetupUrl();
  return (
    <div className="notice">
      <p><strong>自動の更新が有効になっていません。</strong>はじめに 1 回だけ設定してください。</p>
      {setupUrl ? (
        <ol>
          <li>
            <a className="button button-primary" href={setupUrl} target="_blank" rel="noopener noreferrer">自動の更新を有効にする</a>
            　を押す（GitHub が開きます）
          </li>
          <li>右上の「<strong>Commit changes…</strong>」→「<strong>Commit changes</strong>」を押す</li>
          <li>
            <form action={markWorkflowAdded} style={{ display: 'inline' }}>
              <button type="submit" className="button">有効にしました</button>
            </form>
            　を押す
          </li>
        </ol>
      ) : (
        <p className="setup-note">GitHub のリポジトリから動いていないため、ここからは設定できません。</p>
      )}
    </div>
  );
}
