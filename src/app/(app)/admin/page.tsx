import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { termsPage } from '@/lib/product';
import { getFmt, getLang, getT } from '@/lib/i18n';
import { isLang, notifyLangOf, pick } from '@/lib/lang';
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
import type { Fmt } from '@/lib/lang';
import type { Messages } from '@/lib/messages';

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
  const t = (await getT()).admin.ran;
  const msg = s.finished ? t.caughtUp : t.progressed(s.channelsDone, s.channelsIncomplete, s.files);
  redirect(`/admin?ran=${encodeURIComponent(msg)}`);
}

// 容量の上限を外す・戻す（docs/product-spec.md §7-1）
async function setLimits(lift: boolean) {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const n = await setLimitsLifted(lift);
  if (lift && n > 0) scheduleContinue(1, 'initial');
  const t = (await getT()).admin.ran;
  const msg = lift ? t.lifted(n) : t.restored;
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
  const t = (await getT()).admin.ran;
  const msg = hide ? t.hidden(c.name) : t.unhidden(c.name);
  redirect(`/admin?ran=${encodeURIComponent(msg)}`);
}

// ライセンスキーを入れる（docs/product-spec.md §9-2）
async function registerKey(form: FormData) {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const key = String(form.get('license_key') ?? '');
  const r = await registerLicenseKey(key);
  const t = (await getT()).admin;
  if (!r.ok) redirect(`/admin?ran=${encodeURIComponent(pick(t.keyFailure, r.reason) ?? r.reason)}`);
  if (!r.resumed) redirect(`/admin?ran=${encodeURIComponent(t.ran.keyEntered)}`);
  scheduleContinue(1, 'initial');
  redirect(`/admin?ran=${encodeURIComponent(t.ran.keyResumed)}`);
}

// 自動の更新のワークフローを入れたと、管理者が知らせる（product-spec §8-1）
async function markWorkflowAdded() {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  await setSettings({ update_workflow: 'added' });
  redirect(`/admin?ran=${encodeURIComponent((await getT()).admin.ran.workflowAdded)}`);
}

// Slack への通知の言語を変える（docs/spec.md §8-1）
async function setNotifyLang(form: FormData) {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const lang = form.get('notify_lang');
  if (isLang(lang)) await setSettings({ notify_lang: lang });
  redirect(`/admin?ran=${encodeURIComponent((await getT()).admin.ran.notifyLang)}`);
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ ran?: string; license_key?: string; lift?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const { ran, license_key: keyFromPurchase, lift: liftParam } = await searchParams;
  const confirmLift = liftParam === '1';
  const s = sql();
  const [all, fmt, lang] = await Promise.all([getT(), getFmt(), getLang()]);
  const t = all.admin;
  // 問い合わせは 1 つずつ順に待つ。Promise.all でまとめて投げると、この画面だけ
  // 応答が返らずに 5 分で打ち切られていた（2026-11-20。順にすると全部で 0.1 秒で終わる）
  const channels = await channelStatuses();
  const status = await archiveStatus(all.alerts);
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
      ? t.alertSet
      : await canSeeChannel(viewer.userId, appSettings.alert_channel_id)
        ? appSettings.alert_channel
        : t.alertSetHidden;
  const notifyLang = notifyLangOf(appSettings);
  const [ws] = await sql()<{ name: string }[]>`select name from workspace`;
  const buyUrl = purchaseUrl(lang, teamId, members, ws?.name);
  const seats = await seatCheck(license);
  const upgradeUrl = license.kind === 'licensed' && license.payload.seats !== null
    ? purchaseUrl(lang, teamId, members, ws?.name, appSettings.license_key)
    : null;
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const incomplete = channels.filter((c) => !c.hidden_at && !c.deleted_at && c.bot_is_member && !c.initial_done).length;
 

  return (
    <div className="admin">
      <header className="channel-head">
        <div className="channel-title"><h1>{t.title}</h1></div>
      </header>
      <div className="admin-body">
        {ran && <p className="notice" role="status">{ran}</p>}

        <section>
          <h2>{t.license}</h2>
          {license.kind === 'licensed' ? (
            <table className="table table-kv">
              <tbody>
                <tr><th>{t.status}</th><td>{t.purchased}</td></tr>
                <tr><th>{t.seatLimit}</th><td>{license.payload.seats === null ? t.unlimited : t.nMembers(license.payload.seats)}</td></tr>
                <tr><th>{t.currentMembers}</th><td>{t.currentMembersValue(members)}</td></tr>
              </tbody>
            </table>
          ) : license.kind === 'trial' ? (
            <p>{t.trial(license.daysLeft, day(license.endsAt))}</p>
          ) : (
            <p className="notice" role="status">{t.trialEnded(day(license.endedAt))}</p>
          )}
          {seats.over && (
            <p className="notice" role="status">
              {seats.stopped
                ? t.seatsStopped(seats.members, seats.seats, SEAT_GRACE_DAYS)
                : t.seatsOver(seats.members, seats.seats, day(seats.stopsAt))}
            </p>
          )}
          {upgradeUrl && (
            <>
              <p>
                <a className={`button${seats.over ? ' button-primary' : ''}`} href={upgradeUrl} target="_blank" rel="noopener noreferrer">{t.buyUnlimited}</a>
              </p>
              <p className="setup-note">
                {t.upgradeNote}{' '}
                {t.readTermsBefore}<a href={termsPage(lang)} target="_blank" rel="noopener noreferrer">{t.readTermsLink}</a>{t.readTermsAfter}
              </p>
              <form action={registerKey} className="setup-form">
                <label>
                  {t.newKey}
                  <input name="license_key" required autoComplete="off" spellCheck={false}
                    defaultValue={typeof keyFromPurchase === 'string' ? keyFromPurchase.slice(0, 2000) : undefined} />
                </label>
                <button type="submit" className="button">{t.enterKey}</button>
              </form>
            </>
          )}
          {license.kind !== 'licensed' && (
            <>
              <p>
                <a className="button button-primary" href={buyUrl} target="_blank" rel="noopener noreferrer">{t.buy}</a>
              </p>
              <p className="setup-note">
                {t.buyNote}{' '}
                {t.readTermsBefore}<a href={termsPage(lang)} target="_blank" rel="noopener noreferrer">{t.readTermsLink}</a>{t.readTermsAfter}
              </p>
              <form action={registerKey} className="setup-form">
                <label>
                  {t.key}
                  <input name="license_key" required autoComplete="off" spellCheck={false}
                    defaultValue={typeof keyFromPurchase === 'string' ? keyFromPurchase.slice(0, 2000) : undefined} />
                </label>
                <button type="submit" className="button">{t.enterKey}</button>
              </form>
            </>
          )}
        </section>

        <section>
          <h2>{t.status}</h2>
          <table className="table table-kv">
            <tbody>
              <tr>
                <th>{t.lastRun}</th>
                <td>{lastRun?.at ? dateTimeLabel(lastRun.at.toISOString(), fmt) : '—'}</td>
              </tr>
              <tr>
                <th>{t.version}</th>
                <td>
                  v{update.current}
                  {update.latest && update.behind.length > 0 && (
                    <>
                      {t.newVersion(update.latest.version)}
                      {update.updateUrl && <>{t.sep}<a href={update.updateUrl} target="_blank" rel="noopener noreferrer">{t.updateNow}</a></>}{t.newVersionEnd}
                    </>
                  )}
                </td>
              </tr>
              <tr>
                <th>{t.alertChannel}</th>
                <td>{alertChannel ?? '—'}</td>
              </tr>
              <tr>
                <th>{t.notifyLang}</th>
                <td>
                  <form action={setNotifyLang} className="inline-form">
                    <select name="notify_lang" defaultValue={notifyLang} aria-label={t.notifyLang}>
                      <option value="ja" lang="ja">日本語</option>
                      <option value="en" lang="en">English</option>
                    </select>
                    {' '}<button type="submit" className="button">{t.change}</button>
                  </form>
                  <span className="note">{t.notifyLangNote}</span>
                </td>
              </tr>
              <tr>
                <th>{t.status}</th>
                <td className={problems.length > 0 ? 'err' : undefined}>
                  {status.stop ? t.stopped(status.stop.message) : problems.length > 0 ? t.error : t.ok}
                </td>
              </tr>
            </tbody>
          </table>
          {problems.length > 0 && <ul className="problems">{problems.map((p) => <li key={p.key}>{p.message}</li>)}</ul>}
          <UpdateWorkflowSetup />
          <p><Link href="/admin/support">{t.supportLink}</Link></p>
        </section>

        {incomplete > 0 && (
          <section>
            <h2>{t.initial}</h2>
            <p>{t.initialNote(incomplete)}</p>
            <form action={runNow}>
              <button type="submit" className="button button-primary">{t.continue}</button>
            </form>
          </section>
        )}

        <section>
          <h2 id="capacity">{t.capacity}</h2>
          <table className="table table-kv">
            <tbody>
              <tr><th>DB（{DB_LABEL[provider]}）</th><td>{bytesLabel(Number(usage.db))}</td></tr>
              {dbRegion && (
                <tr><th>{t.dbRegion}</th><td>{regionLabel(dbRegion, all.region.names)}</td></tr>
              )}
              <tr>
                <th>{t.files}</th>
                <td>
                  {t.filesValue(files.find((f) => f.status === 'stored')?.n ?? 0, bytesLabel(storedBytes))}
                  {lifted ? t.noLimit : t.savedUpTo(bytesLabel(limits.totalBytes ?? 0))}
                  {lifted ? (
                    <form action={setLimits.bind(null, false)}>{' '}<button type="submit" className="button">{t.restoreLimit}</button></form>
                  ) : !confirmLift && (
                    <>{' '}<a className="button" href="/admin?lift=1#capacity">{t.removeLimit}</a></>
                  )}
                </td>
              </tr>
              {files.filter((f) => f.status !== 'stored').map((f) => (
                <tr key={f.status}><th>{t.filesOf(pick(t.fileStatus, f.status) ?? f.status)}</th><td>{t.nItems(f.n)}</td></tr>
              ))}
            </tbody>
          </table>
          {confirmLift && !lifted && (
            <div className="notice" role="alert">
              <p>{t.liftWarning}</p>
              <form action={setLimits.bind(null, true)}>
                <button type="submit" className="button button-primary">{t.removeLimit}</button>
              </form>
              {' '}<a href="/admin#capacity">{t.cancel}</a>
            </div>
          )}
          <RegionWarning databaseUrl={env.databaseUrl} className="notice" />
        </section>

        <section>
          <h2>{t.channels}</h2>
          <div className="table-wrap">
            <table className="table table-middle table-first-col">
              <thead>
                <tr><th>{t.colChannel}</th><th>{t.colVisibility}</th><th>{t.colCount}</th><th>{t.colIngest}</th></tr>
              </thead>
              <tbody>
                {channels.map((c) => (
                  <tr key={c.channel_id} className={c.hidden_at ? 'row-hidden' : undefined}>
                    <td>{c.is_private ? '🔒' : '#'}{c.name}{c.is_archived ? t.archivedSuffix : ''}{c.deleted_at ? t.deletedSuffix : ''}</td>
                    <td>
                      <form action={setHidden.bind(null, c.channel_id, !c.hidden_at)}>
                        <button type="submit" className="button">
                          {c.hidden_at ? t.unhide : t.hide}
                        </button>
                      </form>
                      {c.hidden_at && <span className="note">{t.hiddenSince(dateTimeLabel(c.hidden_at.toISOString(), fmt))}</span>}
                    </td>
                    <td>{c.messages}</td>
                    <IngestCell c={c} t={t} fmt={fmt} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note">
            {t.hideNote1}<br />
            {t.hideNote2}
          </p>
        </section>

        <section>
          <h2>{t.export}</h2>
          <table className="table table-kv">
            <tbody>
              <tr>
                <th>CSV</th>
                <td><a className="button" href="/api/admin/export?format=csv" download>{t.download}</a>　{t.csvNote}</td>
              </tr>
              <tr>
                <th>{t.slackFormat}</th>
                <td><a className="button" href="/api/admin/export?format=slack" download>{t.download}</a>　{t.slackFormatNote}</td>
              </tr>
            </tbody>
          </table>
          <p className="note">
            {t.exportNote1}<br />
            {t.exportNote2}
          </p>
        </section>

        <Credit />
      </div>
    </div>
  );
}

// チャンネルの取り込みの様子（初回・毎日・週 1 回の照合と、そのエラーを 1 つにまとめる）。
// エラーは次に成功すると消えるので、出ていれば今失敗しているもの
function IngestCell({ c, t, fmt }: { c: Awaited<ReturnType<typeof channelStatuses>>[number]; t: Messages['admin']; fmt: Fmt }) {
  if (c.deleted_at) return <td>—</td>;
  if (c.hidden_at) return <td>{t.ingestStopped}</td>; // 理由と日時は「表示」の列に出る
  if (c.last_error) return <td className="err">{t.ingestError(c.last_error)}</td>;
  if (!c.bot_is_member) {
    if (c.is_private) return <td>{t.ingestBotRemoved}</td>;
    return <td>{c.is_archived ? '—' : t.ingestBotCouldNotJoin}</td>;
  }
  if (!c.initial_done) return <td>{t.ingestInitial}</td>;
  const last = [c.initial_done, c.daily_done, c.weekly_done]
    .filter((d): d is Date => d !== null)
    .reduce((a, b) => (a > b ? a : b));
  return <td>{dateTimeLabel(last.toISOString(), fmt)}</td>;
}

// 自動の更新を有効にする手順（docs/product-spec.md §8-1）。有効にするまでだけ出す
async function UpdateWorkflowSetup() {
  const settings = await getSettings();
  const added = settings.update_workflow === 'added' || /^(更新|Update): v/.test(process.env.VERCEL_GIT_COMMIT_MESSAGE ?? '');
  if (added) return null;
  const t = (await getT()).admin;
  const setupUrl = workflowSetupUrl();
  return (
    <div className="notice">
      <p><strong>{t.workflowOff}</strong>{t.workflowOnce}</p>
      {setupUrl ? (
        <ol>
          <li>
            <a className="button button-primary" href={setupUrl} target="_blank" rel="noopener noreferrer">{t.workflowButton}</a>
            {t.workflowStep1After}
          </li>
          <li>{t.workflowStep2Before}<strong>Commit changes…</strong>{t.workflowStep2Middle}<strong>Commit changes</strong>{t.workflowStep2After}</li>
          <li>
            <form action={markWorkflowAdded} style={{ display: 'inline' }}>
              <button type="submit" className="button">{t.workflowDone}</button>
            </form>
            {t.workflowStep3After}
          </li>
        </ol>
      ) : (
        <p className="setup-note">{t.workflowNoRepo}</p>
      )}
    </div>
  );
}
