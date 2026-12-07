import 'server-only';
import { checkAndAlert, slackAppRemoved } from '../alerts';
import { sql } from '../db';
import { runChannelPass, type SyncKind } from './channelSync';
import { Deadline } from './deadline';
import { syncAllMembers, syncChannels, syncEmoji, syncUsers, syncWorkspace } from './directory';
import { processInbox } from './events';
import { storePendingFiles } from './files';
import { setupState } from '../settings';
import { canIngest, licenseState, refreshSeats } from '../license';

// 定期実行の本体（docs/spec.md §5-1）。
//   daily  … ③ 毎日の照合（直近 14 日）＋ 名簿 ＋ 状態の通知
//   weekly … ④ 週 1 回の照合（60〜85 日目）
//   initial… ① 初回の取り込みを進めるだけ（管理画面の「続きを進める」）
// どれも、まだ終わっていない初回の取り込みを先に進める。

export type RunSummary = {
  kind: SyncKind;
  events: number;
  channelsDone: number;
  channelsIncomplete: number;
  channelsError: number;
  files: number;
  alerts: number;
  finished: boolean; // 時間内にやることが全部終わったか
};

export const RUN_SECONDS = 280; // maxDuration（300 秒）の手前

export async function runSync(kind: SyncKind, seconds = RUN_SECONDS): Promise<RunSummary> {
  const deadline = new Deadline(seconds);
  const s = sql();
  const summary: RunSummary = {
    kind, events: 0, channelsDone: 0, channelsIncomplete: 0, channelsError: 0,
    files: 0, alerts: 0, finished: false,
  };
  // Slack とつなぐ前（設定の案内画面の途中）は何もしない
  if ((await setupState()) !== 'installed') return { ...summary, finished: true };

  // 人数の上限（product-spec §9-1）。超えた日を覚える
  if (kind === 'daily') await refreshSeats();

  // 試用が終わってキーが無いとき（product-spec §9-2）・人数の超過で止めたとき・Slack のアプリが外されたときは取り込まない。
  // 状態の確かめだけは回す。人数の超過で止めているときは、人を減らせば戻るよう名簿だけは読み直す
  if (!(await canIngest()) || (await slackAppRemoved())) {
    if (kind === 'daily') {
      if ((await licenseState()).kind === 'licensed' && !(await slackAppRemoved())) {
        await syncUsers(deadline);
        await refreshSeats();
      }
      summary.alerts = await checkAndAlert();
    }
    return { ...summary, finished: true };
  }

  // 取りこぼしたイベントを先に片付ける（§5-2 の 6）
  summary.events = await processInbox(deadline);

  // 名簿。初回（まだ何も無い）か、毎日の照合でその日まだ読んでいないとき
  const [w] = await s<{ fresh: boolean }[]>`
    select updated_at > now() - interval '20 hours' as fresh from workspace
  `;
  if (!w || (kind === 'daily' && !w.fresh)) {
    await syncWorkspace();
    await syncChannels();
    await syncUsers(deadline);
    await syncAllMembers(deadline);
    await syncEmoji(deadline);
  }

  // 照合の 1 周を終えて間もないチャンネルは飛ばす（続きの呼び直しで同じ周を繰り返さないため）
  const recent = kind === 'weekly' ? '6 days' : '20 hours';
  const channels = await s<{ channel_id: string; initial_done: boolean; recently_done: boolean }[]>`
    select c.channel_id,
      (i.last_success_at is not null) as initial_done,
      (k.last_success_at is not null and k.cursor is null and k.pass_started_at is null
        and k.last_success_at > now() - ${recent}::interval) as recently_done
    from channels c
    left join sync_state i on i.channel_id = c.channel_id and i.kind = 'initial'
    left join sync_state k on k.channel_id = c.channel_id and k.kind = ${kind}
    where c.bot_is_member and c.deleted_at is null and c.hidden_at is null -- 非表示にしたものは取り込まない
    order by initial_done, c.channel_id
  `;

  let allDone = true;
  for (const c of channels) {
    if (deadline.nearlyOver()) { allDone = false; break; }
    const passes: SyncKind[] = [];
    if (!c.initial_done) passes.push('initial');
    else if (kind !== 'initial' && !c.recently_done) passes.push(kind);
    for (const p of passes) {
      const r = await runChannelPass(c.channel_id, p, deadline);
      if (r === 'done') summary.channelsDone++;
      else if (r === 'incomplete') { summary.channelsIncomplete++; allDone = false; }
      else summary.channelsError++;
    }
  }

  const files = await storePendingFiles(deadline);
  summary.files = files.stored;
  if (files.deferred > 0) allDone = false;
  const [pending] = await s<{ n: number }[]>`
    select count(*)::int as n from files where status = 'pending' or (status = 'failed' and attempts < 5)
  `;
  if (pending.n > 0) allDone = false;

  if (kind === 'daily') {
    // 処理済みのイベントは 30 日で消す
    await s`delete from event_inbox where processed_at < now() - interval '30 days'`;
    summary.alerts = await checkAndAlert();
  }

  summary.finished = allDone && !deadline.nearlyOver();
  return summary;
}

export type ChannelStatus = {
  channel_id: string;
  name: string;
  is_private: boolean;
  is_archived: boolean;
  bot_is_member: boolean;
  hidden_at: Date | null;
  deleted_at: Date | null;
  messages: number;
  initial_done: Date | null;
  daily_done: Date | null;
  weekly_done: Date | null;
  last_error: string | null;
};

export async function channelStatuses(): Promise<ChannelStatus[]> {
  return sql()<ChannelStatus[]>`
    select c.channel_id, c.name, c.is_private, c.is_archived, c.bot_is_member, c.deleted_at, c.hidden_at,
      (select count(*)::int from messages m where m.channel_id = c.channel_id and m.deleted_at is null) as messages,
      (select last_success_at from sync_state where channel_id = c.channel_id and kind = 'initial') as initial_done,
      (select last_success_at from sync_state where channel_id = c.channel_id and kind = 'daily') as daily_done,
      (select last_success_at from sync_state where channel_id = c.channel_id and kind = 'weekly') as weekly_done,
      (select string_agg(distinct last_error, ' / ') from sync_state
        where channel_id = c.channel_id and last_error is not null) as last_error
    from channels c
    order by c.is_private, c.name
  `;
}
