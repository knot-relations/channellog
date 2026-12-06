import 'server-only';
import { recordError } from '../appErrors';
import { sql } from '../db';
import { slackCall, type SlackChannel, type SlackMessage, type SlackUser } from '../slack/api';
import type { Deadline } from './deadline';
import { syncEmoji, syncMembers, upsertUser } from './directory';
import { storeFile } from './files';
import {
  applyReaction, ensureChannel, markMessageDeleted, upsertChannelFromSlack, upsertMessage,
} from './messages';

// Events API で受け取ったものの処理（docs/spec.md §4-2・§5-2）。
// 受け口（/api/slack/events）は event_inbox に入れて 200 を返すだけ。処理はここで after() から。

type Envelope = { event_id: string; event: Record<string, any> };

// イベントの処理の途中で分かった「取り込みの実行を呼んだほうがよいこと」
// （ボットが招待された・大きいファイルを次の実行に回した）。受け口が after() で続きを呼ぶ
export type EventContext = { deadline: Deadline; needsRun: boolean };

async function botUserId(): Promise<string | null> {
  const [w] = await sql()<{ bot_user_id: string | null }[]>`select bot_user_id from workspace`;
  return w?.bot_user_id ?? null;
}

// 管理者が非表示にしたチャンネルは取り込まない（docs/spec.md §8）
async function isHidden(channelId: string): Promise<boolean> {
  const [c] = await sql()<{ hidden: boolean }[]>`
    select hidden_at is not null as hidden from channels where channel_id = ${channelId}
  `;
  return c?.hidden ?? false;
}

async function isPrivate(channelId: string): Promise<boolean> {
  const [c] = await sql()<{ is_private: boolean }[]>`
    select is_private from channels where channel_id = ${channelId}
  `;
  return c?.is_private ?? channelId.startsWith('G');
}

async function storeFilesOf(m: SlackMessage, ctx: EventContext) {
  for (const f of m.files ?? []) {
    if (!f.id) continue;
    const r = await storeFile(f.id, ctx.deadline);
    if (r === 'deferred') ctx.needsRun = true;
  }
}

export async function processEvent(env: Envelope, ctx: EventContext): Promise<void> {
  const e = env.event;
  const s = sql();

  switch (e.type) {
    case 'message': {
      if (e.channel_type === 'im' || e.channel_type === 'mpim') return; // DM は対象外
      const channel: string = e.channel;
      await ensureChannel(channel);
      if (await isHidden(channel)) return;
      if (e.subtype === 'message_deleted') {
        await markMessageDeleted(channel, e.deleted_ts);
        return;
      }
      if (e.subtype === 'message_changed' || e.subtype === 'message_replied') {
        const m = e.message as SlackMessage;
        if (m.subtype === 'tombstone') {
          await markMessageDeleted(channel, m.ts);
          return;
        }
        await upsertMessage(channel, m);
        await storeFilesOf(m, ctx);
        return;
      }
      const m = e as SlackMessage;
      await upsertMessage(channel, m);
      await storeFilesOf(m, ctx);
      return;
    }

    case 'reaction_added':
    case 'reaction_removed': {
      if (e.item?.type !== 'message') return;
      if (await isHidden(e.item.channel)) return;
      await applyReaction(e.item.channel, e.item.ts, e.reaction, e.user, e.type === 'reaction_added');
      return;
    }

    case 'member_joined_channel': {
      const channel: string = e.channel;
      if (e.user === (await botUserId())) {
        // ボットが入った = このチャンネルの取り込みを始める。過去ログは取り込みの実行ですぐに進める
        // （次の定期実行まで待たせない。無料プランの Vercel は 1 日 1 回しか定期実行できない）
        const info = await slackCall<{ ok: boolean; channel: SlackChannel }>('conversations.info', { channel });
        await upsertChannelFromSlack(info.channel, true);
        if (info.channel.is_private) await syncMembers(channel);
        ctx.needsRun = true;
        return;
      }
      await ensureChannel(channel);
      if (await isPrivate(channel)) {
        await s`
          insert into channel_members (channel_id, user_id) values (${channel}, ${e.user})
          on conflict do nothing
        `;
      }
      return;
    }

    case 'member_left_channel': {
      // 外れた瞬間に見られなくする（§6）
      await s`delete from channel_members where channel_id = ${e.channel} and user_id = ${e.user}`;
      return;
    }

    case 'channel_created': {
      const id: string = e.channel.id;
      try {
        await slackCall('conversations.join', { channel: id });
      } catch {
        // 参加できなくても一覧には載せる
      }
      const info = await slackCall<{ ok: boolean; channel: SlackChannel }>('conversations.info', { channel: id });
      await upsertChannelFromSlack(info.channel);
      return;
    }

    case 'channel_rename':
    case 'group_rename':
      await s`update channels set name = ${e.channel.name}, updated_at = now() where channel_id = ${e.channel.id}`;
      return;

    case 'channel_archive':
    case 'group_archive':
      await s`update channels set is_archived = true, updated_at = now() where channel_id = ${e.channel}`;
      return;

    case 'channel_unarchive':
    case 'group_unarchive':
      await s`update channels set is_archived = false, updated_at = now() where channel_id = ${e.channel}`;
      return;

    case 'channel_deleted':
    case 'group_deleted':
      await s`update channels set deleted_at = now(), bot_is_member = false, updated_at = now()
              where channel_id = ${e.channel}`;
      return;

    case 'group_left':
    case 'channel_left':
      // ボットが外された。中身は残し、以降は取り込まない（管理者が意図して外したものなので知らせない）
      await s`update channels set bot_is_member = false, updated_at = now() where channel_id = ${e.channel}`;
      return;

    case 'user_change':
    case 'team_join':
      await upsertUser(e.user as SlackUser);
      return;

    case 'emoji_changed':
      await syncEmoji();
      return;

    default:
      return; // 知らないイベントは何もしない
  }
}

// 未処理のイベントを古い順に処理する。失敗したものは残り、次の実行で再処理する
export async function processInbox(deadline: Deadline, limit = 200, ctx: EventContext = { deadline, needsRun: false }): Promise<number> {
  const s = sql();
  const rows = await s<{ event_id: string; payload: Envelope }[]>`
    select event_id, payload from event_inbox
    where processed_at is null and attempts < 10
    order by received_at
    limit ${limit}
  `;
  let n = 0;
  for (const r of rows) {
    if (deadline.nearlyOver()) break;
    // 先に試行回数を数える（途中で落ちても無限に繰り返さない）
    await s`update event_inbox set attempts = attempts + 1 where event_id = ${r.event_id}`;
    try {
      await processEvent(r.payload, ctx);
      await s`update event_inbox set processed_at = now(), last_error = null where event_id = ${r.event_id}`;
      n++;
    } catch (e) {
      await recordError('event', e, `event ${r.event_id} ${String((r.payload as { event?: { type?: unknown } })?.event?.type ?? '')}`);
      await s`update event_inbox set last_error = ${String((e as Error).message ?? e)}
              where event_id = ${r.event_id}`;
    }
  }
  return n;
}
