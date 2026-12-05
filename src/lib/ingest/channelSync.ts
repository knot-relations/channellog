import 'server-only';
import { recordError } from '../appErrors';
import { sql } from '../db';
import { slackCall, SlackApiError, type SlackMessage } from '../slack/api';
import { dateToTs } from '../ts';
import type { Deadline } from './deadline';
import { upsertMessage } from './messages';

// 1 チャンネルの取り込みの 1 周（docs/spec.md §5-1・§5-3）
//
//   initial … 見えている全部（導入時・ボットが新しく入ったとき）
//   daily   … 直近 14 日
//   weekly  … 60〜85 日目（消える前の最後の確認）
//
// 1 ページ（200 件）ずつ進め、続きの cursor を sync_state に残す。時間切れになったら
// そのページは次回やり直す（上書きなので同じ結果になる）。

export type SyncKind = 'initial' | 'daily' | 'weekly';

const DAY = 24 * 60 * 60 * 1000;
// これより古いものは無料プランで見えなくなりかけている。削除の照合をしない
// （見えなくなったものを「削除された」と取り違えないため）
const RECONCILE_LIMIT_DAYS = 85;

function rangeFor(kind: SyncKind, start: Date): { oldest?: string; latest?: string } {
  if (kind === 'daily') return { oldest: dateToTs(new Date(start.getTime() - 14 * DAY)) };
  if (kind === 'weekly') {
    return {
      oldest: dateToTs(new Date(start.getTime() - 85 * DAY)),
      latest: dateToTs(new Date(start.getTime() - 60 * DAY)),
    };
  }
  return {};
}

type State = { cursor: string | null; pass_started_at: Date | null };

export type PassResult = 'done' | 'incomplete' | 'error';

export async function runChannelPass(
  channelId: string, kind: SyncKind, deadline: Deadline,
): Promise<PassResult> {
  const s = sql();
  await s`
    insert into sync_state (channel_id, kind) values (${channelId}, ${kind})
    on conflict do nothing
  `;
  const [state] = await s<State[]>`
    select cursor, pass_started_at from sync_state
    where channel_id = ${channelId} and kind = ${kind}
  `;
  let cursor = state.cursor ?? undefined;
  let started = state.pass_started_at;
  if (!started) {
    started = new Date();
    await s`
      update sync_state set pass_started_at = ${started}, cursor = null
      where channel_id = ${channelId} and kind = ${kind}
    `;
  }
  const range = rangeFor(kind, started);

  try {
    for (;;) {
      if (deadline.nearlyOver()) return 'incomplete';
      const page = await slackCall<{
        ok: boolean;
        messages: SlackMessage[];
        has_more?: boolean;
        response_metadata?: { next_cursor?: string };
      }>('conversations.history', {
        channel: channelId, limit: 200, cursor, inclusive: true, ...range,
      });
      const seenAt = new Date();
      for (const m of page.messages) await upsertMessage(channelId, m, seenAt);

      // 返信が増えたスレッドだけ conversations.replies を呼ぶ
      const parents = page.messages.filter((m) => (m.reply_count ?? 0) > 0);
      if (parents.length > 0) {
        const need = await s<{ ts: string; latest_reply: string | null }[]>`
          select ts, latest_reply from messages
          where channel_id = ${channelId} and ts in ${s(parents.map((p) => p.ts))}
            and replies_synced is distinct from latest_reply
        `;
        for (const p of need) {
          if (deadline.nearlyOver()) return 'incomplete'; // cursor は進めない＝次回このページから
          await syncThread(channelId, p.ts, deadline);
        }
      }

      cursor = page.response_metadata?.next_cursor || undefined;
      if (!cursor) break;
      await s`update sync_state set cursor = ${cursor} where channel_id = ${channelId} and kind = ${kind}`;
    }

    // 1 周を最後まで見た。見えなかった親メッセージは Slack で削除されたもの
    if (kind !== 'initial') {
      const floor = new Date(Date.now() - RECONCILE_LIMIT_DAYS * DAY);
      await s`
        update messages set deleted_at = now()
        where channel_id = ${channelId}
          and deleted_at is null
          and (thread_ts is null or thread_ts = ts)
          and last_seen_at < ${started}
          and posted_at >= ${floor}
          and posted_at >= to_timestamp(${Number(range.oldest ?? 0)})
          and posted_at <= to_timestamp(${Number(range.latest ?? started.getTime() / 1000)})
      `;
    }
    await s`
      update sync_state set cursor = null, pass_started_at = null,
        last_success_at = now(), last_error = null, last_error_at = null
      where channel_id = ${channelId} and kind = ${kind}
    `;
    return 'done';
  } catch (e) {
    const code = e instanceof SlackApiError ? e.code : String((e as Error).message ?? e);
    await recordError('sync', e, `channel ${channelId} ${kind}`);
    await s`
      update sync_state set last_error = ${code}, last_error_at = now()
      where channel_id = ${channelId} and kind = ${kind}
    `;
    if (code === 'not_in_channel' || code === 'channel_not_found') {
      await s`update channels set bot_is_member = false where channel_id = ${channelId}`;
    }
    return 'error';
  }
}

// スレッドの返信を全部取り込む
export async function syncThread(channelId: string, threadTs: string, deadline?: Deadline) {
  const s = sql();
  const started = new Date();
  let cursor: string | undefined;
  let parentLatest: string | null = null;
  let complete = true;
  do {
    if (deadline?.nearlyOver()) {
      complete = false;
      break;
    }
    const page = await slackCall<{
      ok: boolean;
      messages: SlackMessage[];
      response_metadata?: { next_cursor?: string };
    }>('conversations.replies', { channel: channelId, ts: threadTs, limit: 200, cursor });
    for (const m of page.messages) {
      await upsertMessage(channelId, m, started);
      if (m.ts === threadTs) parentLatest = m.latest_reply ?? null;
    }
    cursor = page.response_metadata?.next_cursor || undefined;
  } while (cursor);
  if (!complete) return;

  // 見えなかった返信は削除されたもの（新しいスレッドだけ。古いものは見えなくなりかけている）
  const floor = new Date(Date.now() - RECONCILE_LIMIT_DAYS * DAY);
  await s`
    update messages set deleted_at = now()
    where channel_id = ${channelId} and thread_ts = ${threadTs} and ts <> ${threadTs}
      and deleted_at is null and last_seen_at < ${started}
      and (select posted_at from messages where channel_id = ${channelId} and ts = ${threadTs}) >= ${floor}
  `;
  await s`
    update messages set replies_synced = ${parentLatest}
    where channel_id = ${channelId} and ts = ${threadTs}
  `;
}
