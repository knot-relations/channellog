import 'server-only';
import { recordError } from './appErrors';
import { sql } from './db';
import { env } from './env';
import { getSettings, requireSlack } from './settings';
import { SlackApiError, slackCall } from './slack/api';
import { currentLimits } from './capacity';
import { BlobStoreSuspendedError } from '@vercel/blob';
import { probeObject } from './storage';
import { licenseState, seatCheck } from './license';
import { SEAT_GRACE_DAYS, TRIAL_WARN_DAYS } from './licenseKey';
import { UPDATE_STALE_DAYS, updateState } from './updates';
import { notifyLangOf } from './lang';
import { messages, type Messages } from './messages';

// 状態（docs/spec.md §9。画面では「状態」と呼ぶ）。黙って止まるのがいちばん怖い。
// 問題が無ければ何も送らない。同じ問題は初回と、その後 3 日ごとに 1 回だけ（once のものは初回だけ）。
// 通知に書くのは「何が・どこで・いつから」まで。メッセージの本文やファイルの中身は書かない。
//
// 管理者が意図して止めたもの（Slack のアプリを外す・非公開チャンネルからボットを外す・チャンネルを非表示にする）は
// 「問題」として知らせない（2026-12 に決めた）。Slack のアプリが外されたときは「取り込みは止まっています」とだけ出す。
// 試用が終わったときも問題ではなく「止まっている理由」として出す（通知は止めたときに 1 回だけ）。

const RESEND_DAYS = 3;

type Problem = { key: string; message: string; once?: boolean };

// 取り込みを止めている理由（問題ではなく、状態として出す）
export type Stop = { reason: 'slack_removed' | 'license'; message: string };
export type ArchiveStatus = { stop: Stop | null; problems: Problem[]; notify: Problem[] };

// Slack のアプリが外された（アンインストール・トークンの取り消し）ときに Slack が返すもの
const REMOVED = new Set(['invalid_auth', 'account_inactive', 'token_revoked', 'not_authed', 'team_disabled']);

export async function slackAppRemoved(): Promise<boolean> {
  try {
    await slackCall('auth.test');
    return false;
  } catch (e) {
    return e instanceof SlackApiError && REMOVED.has(e.code);
  }
}

// DB が容量の上限で書き込みを断っているか。圧縮の効かない 64KB ほどを書いて（新しい領域が要る大きさ）、すぐ取り消して確かめる。
// Neon は上限を超えると disk_full（53100）か「project size limit」のエラーを返す
async function dbWriteRefused(): Promise<boolean> {
  try {
    await sql().begin(async (tx) => {
      await tx`
        insert into app_errors (source, message, detail)
        select 'write-check', 'write-check', string_agg(md5(random()::text), '') from generate_series(1, 2000)
      `;
      throw new Rollback();
    });
    return false;
  } catch (e) {
    if (e instanceof Rollback) return false;
    const err = e as { code?: string; message?: string };
    return err?.code === '53100' || /size limit/i.test(err?.message ?? '');
  }
}
class Rollback extends Error {}

// ファイル置き場が Vercel に止められているか（使いすぎなど）
async function blobSuspended(): Promise<boolean> {
  try {
    await probeObject();
    return false;
  } catch (e) {
    return e instanceof BlobStoreSuspendedError;
  }
}

// t … 文言。画面では見る人の言語、Slack への通知では管理画面で選んだ言語
export async function archiveStatus(t: Messages['alerts']): Promise<ArchiveStatus> {
  const s = sql();
  const problems: Problem[] = [];
  const notify: Problem[] = []; // 画面の「問題」には出さないが、Slack に 1 回だけ知らせるもの

  // Slack のアプリが外された。管理者が意図して止めたものなので、ほかの「取り込めていない」は出さない
  if (await slackAppRemoved()) {
    return {
      stop: {
        reason: 'slack_removed',
        message: t.slackRemoved,
      },
      problems: [],
      notify: [],
    };
  }

  // ライセンス（product-spec §9-1・§9-2）。止まっているあいだは、チャンネルごとの「取り込めていない」は出さない
  const license = await licenseState();
  const seats = await seatCheck(license);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const stop: Stop | null = license.kind === 'expired'
    ? {
      reason: 'license',
      message: t.trialEnded(day(license.endedAt)),
    }
    : seats.over && seats.stopped
      ? {
        reason: 'license',
        message: t.seatsStopped(seats.members, seats.seats, SEAT_GRACE_DAYS),
      }
      : null;
  const stopped = stop !== null;
  if (license.kind === 'trial' && license.daysLeft <= TRIAL_WARN_DAYS) {
    problems.push({
      key: 'license:ending', once: true,
      message: t.trialEnding(license.daysLeft, day(license.endsAt)),
    });
  }
  if (stop && license.kind === 'expired') notify.push({ key: 'license:stopped', once: true, message: stop.message });
  if (stop && license.kind !== 'expired') notify.push({ key: 'license:seats_stopped', once: true, message: stop.message });
  if (seats.over && !seats.stopped) {
    problems.push({
      key: 'license:seats',
      message: t.seatsOver(seats.members, seats.seats, day(seats.stopsAt)),
    });
  }

  // 取り込み（初回か毎日の照合）が 2 日以上成功していないチャンネル
  const stale = await s<{ channel_id: string; name: string; last: Date | null; err: string | null }[]>`
    select c.channel_id, c.name,
      greatest(i.last_success_at, d.last_success_at) as last,
      coalesce(d.last_error, i.last_error) as err
    from channels c
    left join sync_state i on i.channel_id = c.channel_id and i.kind = 'initial'
    left join sync_state d on d.channel_id = c.channel_id and d.kind = 'daily'
    where c.bot_is_member and c.deleted_at is null and c.hidden_at is null
      and c.first_seen_at < now() - interval '2 days'
      and coalesce(greatest(i.last_success_at, d.last_success_at), '-infinity') < now() - interval '2 days'
  `;
  for (const r of stopped ? [] : stale) {
    problems.push({
      key: `stale:${r.channel_id}`,
      message: r.last ? t.staleSince(r.name, r.last.toISOString().slice(0, 10), r.err) : t.staleNever(r.name, r.err),
    });
  }

  // 処理されずに溜まったイベント
  const [inbox] = await s<{ n: number }[]>`
    select count(*)::int as n from event_inbox
    where processed_at is null and received_at < now() - interval '1 day'
  `;
  if (inbox.n > 0) {
    problems.push({ key: 'inbox', message: t.inbox(inbox.n) });
  }

  // 保存に失敗し続けているファイル
  const [failed] = await s<{ n: number }[]>`
    select count(*)::int as n from files where status = 'failed' and attempts >= 5
  `;
  if (failed.n > 0) {
    problems.push({ key: 'files', message: t.filesFailed(failed.n) });
  }

  // 容量（docs/product-spec.md §7）。サービスの上限は書かない（プランも上限もアプリからは分からず、変わることもある）。
  // 実際に断られたときだけ知らせる。アプリ自身のファイルの上限で飛ばしたものは件数を知らせる
  const limits = await currentLimits();
  const [skipped] = await s<{ n: number }[]>`select count(*)::int as n from files where status = 'skipped'`;
  if (skipped.n > 0 && limits.totalBytes !== null) {
    problems.push({ key: 'blob_skipped', message: t.filesSkipped(skipped.n) });
  }
  if (await dbWriteRefused()) {
    problems.push({ key: 'db_full', message: t.dbFull });
  }
  if (await blobSuspended()) {
    problems.push({ key: 'blob_suspended', message: t.blobSuspended });
  }

  // 自動の更新（product-spec §8-2）。新しい版が出てから 14 日たっても入っていない
  const update = await updateState();
  if (update.latest && update.staleDays !== null && update.staleDays >= UPDATE_STALE_DAYS) {
    problems.push({
      key: `update:${update.latest.version}`,
      message: t.updateStale(update.latest.version, update.staleDays),
    });
  }

  return { stop, problems, notify };
}

export async function checkAndAlert(): Promise<number> {
  const s = sql();
  const t = messages[notifyLangOf(await getSettings())].alerts;
  const status = await archiveStatus(t);
  const problems = [...status.notify, ...status.problems];
  const keys = problems.map((p) => p.key);

  let toSend: Problem[] = [];
  try {
    // 解消したものは消す（次にまた起きたら初回として送る）
    if (keys.length > 0) await s`delete from alert_state where key not in ${s(keys)}`;
    else await s`delete from alert_state`;

    for (const p of problems) {
      const [row] = await s<{ last_sent_at: Date | null }[]>`
        insert into alert_state (key, message) values (${p.key}, ${p.message})
        on conflict (key) do update set message = excluded.message, last_seen_at = now()
        returning last_sent_at
      `;
      const due = !row.last_sent_at ||
        (!p.once && row.last_sent_at.getTime() < Date.now() - RESEND_DAYS * 24 * 60 * 60 * 1000);
      if (due) toSend.push(p);
    }
  } catch {
    // DB に書けない（容量の上限など）。送ったかを覚えられないので、1 回きりのもの以外を毎回送る
    toSend = problems.filter((p) => !p.once);
  }
  const { alertWebhookUrl } = await requireSlack();
  if (toSend.length === 0 || !alertWebhookUrl) return 0;

  const text = [
    t.heading,
    ...toSend.map((p) => `• ${p.message}`),
    t.adminPage(`${env.appUrl}/admin`),
  ].join('\n');
  const res = await fetch(alertWebhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) await recordError('alert', new Error(`通知の Webhook が ${res.status} を返しました / The notification webhook returned ${res.status}`));
  if (res.ok) {
    await s`update alert_state set last_sent_at = now() where key in ${s(toSend.map((p) => p.key))}`.catch(() => {});
  }
  return toSend.length;
}
