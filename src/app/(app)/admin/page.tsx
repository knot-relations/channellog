import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { bytesLabel, dateTimeLabel } from '@/components/format';
import { findProblems } from '@/lib/alerts';
import { requireViewer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { scheduleContinue } from '@/lib/cron';
import { channelStatuses, runSync } from '@/lib/ingest/jobs';
import { limitsLifted, setLimitsLifted } from '@/lib/capacity';
import { limitsFor } from '@/lib/capacityRules';
import { APP_DB_REGION, dbProviderOf, dbRegionOf, DB_LABEL, FREE_DB_BYTES, regionLabel } from '@/lib/dbProvider';
import { env } from '@/lib/env';
import { licenseState, memberCount, purchaseUrl, registerLicenseKey } from '@/lib/license';
import { getSettings, setSettings } from '@/lib/settings';
import { updateState, workflowSetupUrl } from '@/lib/updates';
import { APP_VERSION } from '@/lib/version';

// 管理画面（docs/spec.md §8）。Slack の管理者・オーナーだけ。
// 取り込みの状況・初回の取り込みの「続きを進める」・容量。
// ここにはメッセージの中身を出さない（管理者にも閲覧の特権は無い・§6）。

export const maxDuration = 300;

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
    ? `ファイルの上限を外しました。${n > 0 ? `保存していなかったファイル ${n} 件を取り直します。` : ''}`
    : 'ファイルの上限を戻しました（Vercel の無料プランでも止まらない設定です）。';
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

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ ran?: string; license_key?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const { ran, license_key: keyFromPurchase } = await searchParams;
  const s = sql();
  // 問い合わせは 1 つずつ順に待つ。Promise.all でまとめて投げると、この画面だけ
  // 応答が返らずに 5 分で打ち切られていた（2026-11-20。順にすると全部で 0.1 秒で終わる）
  const channels = await channelStatuses();
  const problems = await findProblems();
  const [usage] = await s<{ db: number }[]>`select pg_database_size(current_database())::bigint as db`;
  const files = await s<{ status: string; n: number; bytes: number | null }[]>`
      select status, count(*)::int as n, sum(size)::bigint as bytes from files group by status order by status`;
  const [inbox] = await s<{ pending: number }[]>`select count(*)::int as pending from event_inbox where processed_at is null`;
  const storedBytes = Number(files.find((f) => f.status === 'stored')?.bytes ?? 0);
  const lifted = await limitsLifted();
  const limits = limitsFor(lifted);
  const provider = dbProviderOf(env.databaseUrl);
  const dbFree = FREE_DB_BYTES[provider];
  const dbRegion = dbRegionOf(env.databaseUrl);
  const license = await licenseState();
  const members = await memberCount();
  const teamId = (await getSettings()).slack_team_id ?? '';
  const buyUrl = purchaseUrl(teamId, members);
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
            <table className="table">
              <tbody>
                <tr><th>状態</th><td>購入済み</td></tr>
                <tr>
                  <th>人数</th>
                  <td>
                    {members} 人 ／ {license.payload.seats === null ? '上限なし' : `${license.payload.seats} 人まで`}
                    {license.payload.seats !== null && members > license.payload.seats && '（超えています。取り込みは続けます）'}
                  </td>
                </tr>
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
          {license.kind !== 'licensed' && (
            <>
              <p>
                <a className="button button-primary" href={buyUrl} target="_blank" rel="noopener noreferrer">購入する</a>
              </p>
              <p className="setup-note">
                購入ページには、このワークスペースの ID と人数（{members} 人）だけを渡します。メッセージなどの中身は渡しません。
                購入するとキーがメールで届きます。下に貼ってください。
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
          <h2>見張り</h2>
          {problems.length === 0
            ? <p>問題はありません。</p>
            : <ul className="problems">{problems.map((p) => <li key={p.key}>{p.message}</li>)}</ul>}
          <p>
            うまく動かないときは <Link href="/admin/support">自己診断と問い合わせ</Link>（版 {APP_VERSION}）
          </p>
        </section>

        <section>
          <h2>版と更新</h2>
          <Suspense fallback={<p>今の版 {APP_VERSION}（最新の版を確かめています…）</p>}>
            <UpdateSection />
          </Suspense>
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
          <h2>容量</h2>
          <table className="table">
            <tbody>
              <tr>
                <th>DB（{DB_LABEL[provider]}）</th>
                <td>{bytesLabel(Number(usage.db))}{dbFree !== null && <> ／ 無料プランの上限 {bytesLabel(dbFree)}</>}</td>
              </tr>
              {dbRegion && (
                <tr><th>DB の地域</th><td>{regionLabel(dbRegion)}</td></tr>
              )}
              <tr>
                <th>ファイル（保存済み）</th>
                <td>{bytesLabel(storedBytes)}{limits.totalBytes !== null && <> ／ 上限 {bytesLabel(limits.totalBytes)}</>}</td>
              </tr>
              {files.map((f) => (
                <tr key={f.status}><th>ファイル: {f.status}</th><td>{f.n} 件</td></tr>
              ))}
              <tr><th>未処理のイベント</th><td>{inbox.pending} 件</td></tr>
            </tbody>
          </table>
          {dbRegion && dbRegion !== APP_DB_REGION && (
            <p className="notice" role="status">
              DB が{regionLabel(dbRegion)}にあります。アプリはシンガポールで動くため、画面の表示が遅くなります。
              移すには、Singapore に新しい DB を作って中身を移す必要があります（取り込み直しになることがあります）。
            </p>
          )}
          <h3>ファイルの上限</h3>
          {lifted ? (
            <>
              <p>
                上限を外しています。全体の上限なしで保存します。
                保存した量と、画面でファイルを開いたときの転送量は Vercel の利用料になります。
                Vercel を無料プラン（Hobby）に戻したときは、必ず上限を戻してください（無料プランは 1GB を超えると 30 日間ファイルが使えなくなります）。
              </p>
              <form action={setLimits.bind(null, false)}>
                <button type="submit" className="button">上限を戻す</button>
              </form>
            </>
          ) : (
            <>
              <p>
                Vercel の無料プラン（Hobby）でも止まらないように、ファイルの合計を {bytesLabel(limits.totalBytes ?? 0)} までにしています（1 ファイルの大きさの上限はありません）。
                入りきらないファイルは保存せずに飛ばします（メッセージの取り込みは続けます）。
              </p>
              <p>
                Vercel が有料プラン（Pro など）なら、上限を外せます。外すと、上限のために保存していなかったファイルのうち
                Slack でまだ見えるものを取り直します。
              </p>
              <form action={setLimits.bind(null, true)}>
                <button type="submit" className="button">上限を外す（Vercel が有料プランのとき）</button>
              </form>
            </>
          )}
        </section>

        <section>
          <h2>チャンネル</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>チャンネル</th><th>表示</th><th>ボット</th><th>件数</th><th>初回</th><th>毎日</th><th>週1回</th><th>エラー</th></tr>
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
                    <td>{c.bot_is_member ? '参加' : '—'}</td>
                    <td>{c.messages}</td>
                    <td>{c.initial_done ? dateTimeLabel(c.initial_done.toISOString()) : '未完了'}</td>
                    <td>{c.daily_done ? dateTimeLabel(c.daily_done.toISOString()) : '—'}</td>
                    <td>{c.weekly_done ? dateTimeLabel(c.weekly_done.toISOString()) : '—'}</td>
                    <td className="err">{c.last_error ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note">
            「非表示にする」と、そのチャンネルは全員のサイドバー・検索・リンクから消え、取り込みも止まります。
            保存済みのメッセージとファイルは消えません。「表示に戻す」と元どおりになり、止めていた間の分を取り込み直します
            （Slack で 90 日を過ぎて見えなくなった分は戻りません）。<br />
            非公開チャンネルは、ボットを招待したものだけが取り込まれます。
            ボットが入っていない非公開チャンネルは、ボットからは存在が見えないため、ここには出ません。
          </p>
        </section>
      </div>
    </div>
  );
}

// 自動の更新（docs/product-spec.md §8-2）。更新はお客さんのリポジトリの GitHub Actions が毎日 1 回行う
async function UpdateSection() {
  const [u, settings] = await Promise.all([updateState(), getSettings()]);
  const setupUrl = workflowSetupUrl();
  const added = settings.update_workflow === 'added' || (process.env.VERCEL_GIT_COMMIT_MESSAGE ?? '').startsWith('更新: v');
  const setup = !added && (
    <div className="notice">
      <p><strong>自動の更新が、まだ有効になっていません。</strong>はじめに 1 回だけ、次の手順で有効にしてください。</p>
      {setupUrl ? (
        <ol>
          <li>
            <a className="button button-primary" href={setupUrl} target="_blank" rel="noopener noreferrer">自動の更新を有効にする</a>
            　を押す（GitHub の画面が開き、更新の手順のファイルが入った状態になっています）
          </li>
          <li>開いた画面の右上の緑の「<strong>Commit changes…</strong>」を押し、出てきた画面でもう一度「<strong>Commit changes</strong>」を押す</li>
          <li>
            この画面に戻って、
            <form action={markWorkflowAdded} style={{ display: 'inline' }}>
              <button type="submit" className="button">有効にしました</button>
            </form>
            　を押す
          </li>
        </ol>
      ) : (
        <p className="setup-note">このアプリが GitHub のリポジトリから動いていないため、ここからは有効にできません。</p>
      )}
    </div>
  );
  return <>{setup}<UpdateStatus u={u} /></>;
}

function UpdateStatus({ u }: { u: Awaited<ReturnType<typeof updateState>> }) {
  if (!u.latest) {
    return <p>今の版 {u.current}。最新の版を確かめられませんでした（GitHub につながらないときに出ます。しばらくして開き直してください）。</p>;
  }
  if (u.behind.length === 0) {
    return <p>今の版 {u.current}。最新です。新しい版が出ると、毎日 1 回自動で取り込みます。</p>;
  }
  return (
    <>
      <p>
        今の版 {u.current}。新しい版 <strong>{u.latest.version}</strong> が出ています。ふだんは 1 日以内に自動で入ります。
        {u.staleDays !== null && u.staleDays >= 2 && '自動の更新が止まっているかもしれません。'}
      </p>
      <ul className="problems">
        {u.behind.map((r) => <li key={r.version}>{r.version}（{r.date}）: {r.notes}</li>)}
      </ul>
      {u.updateUrl ? (
        <>
          <p>
            <a className="button button-primary" href={u.updateUrl} target="_blank" rel="noopener noreferrer">今すぐ更新する</a>
          </p>
          <p className="setup-note">
            GitHub の更新の画面が開きます。右の「Run workflow」を押すと、数分で新しい版に入れ替わります。
            「This scheduled workflow is disabled」と出ていたら、「Enable workflow」を押してから押してください。
          </p>
        </>
      ) : (
        <p className="setup-note">このアプリの GitHub のリポジトリの「Actions」→「更新」→「Run workflow」で、今すぐ更新できます。</p>
      )}
    </>
  );
}
