import 'server-only';
import type { JSONValue } from 'postgres';
import { sql } from '../db';
import { slackCall, type SlackChannel, type SlackFile, type SlackMessage } from '../slack/api';
import { tsToDate } from '../ts';

// メッセージの保存（docs/spec.md §5-3）。
// 何度やっても同じ結果になる上書き（upsert）。キーは (channel_id, ts)。
// jsonb の列には s.json() で渡す。JSON.stringify した文字列を渡すと、postgres がもう一度
// 文字列にして「JSON の文字列」が入ってしまう（2026-11-20 に 1 度やった）。

function fileStatus(f: SlackFile): string {
  if (f.mode === 'tombstone') return 'deleted';
  if (f.mode === 'hidden_by_limit') return 'hidden';
  if (f.is_external || f.mode === 'external') return 'external';
  return 'pending';
}

export async function upsertChannelFromSlack(c: SlackChannel, botIsMember?: boolean) {
  const member = botIsMember ?? c.is_member;
  await sql()`
    insert into channels (channel_id, name, topic, purpose, is_private, is_archived, bot_is_member, created_at, updated_at)
    values (${c.id}, ${c.name}, ${c.topic?.value ?? ''}, ${c.purpose?.value ?? ''}, ${c.is_private},
            ${c.is_archived}, ${member}, ${c.created ? new Date(c.created * 1000) : null}, now())
    on conflict (channel_id) do update set
      name = excluded.name, topic = excluded.topic, purpose = excluded.purpose,
      is_private = excluded.is_private, is_archived = excluded.is_archived,
      bot_is_member = excluded.bot_is_member, updated_at = now()
  `;
}

// 知らないチャンネルのメッセージが来たら、先にチャンネルを作る（外部キーのため）
export async function ensureChannel(channelId: string) {
  const rows = await sql()`select 1 from channels where channel_id = ${channelId}`;
  if (rows.length > 0) return;
  const info = await slackCall<{ ok: boolean; channel: SlackChannel }>('conversations.info', {
    channel: channelId,
  });
  if (info.channel.is_im || info.channel.is_mpim) throw new Error('DM は取り込まない / DMs are not imported');
  await upsertChannelFromSlack(info.channel);
}

export async function upsertMessage(channelId: string, m: SlackMessage, seenAt = new Date()) {
  const s = sql();
  const isReply = m.thread_ts && m.thread_ts !== m.ts;
  const threadTs = m.thread_ts ?? (m.reply_count ? m.ts : null);
  await s`
    insert into messages (
      channel_id, ts, posted_at, thread_ts, user_id, subtype, text, blocks, attachments,
      reactions, reply_count, latest_reply, edited_at, deleted_at, last_seen_at, raw
    ) values (
      ${channelId}, ${m.ts}, ${tsToDate(m.ts)}, ${threadTs}, ${m.user ?? null}, ${m.subtype ?? null},
      ${m.text ?? ''},
      ${m.blocks ? s.json(m.blocks as JSONValue) : null},
      ${m.attachments ? s.json(m.attachments as JSONValue) : null},
      ${s.json((m.reactions ?? []) as JSONValue)},
      ${isReply ? 0 : (m.reply_count ?? 0)}, ${m.latest_reply ?? null},
      ${m.edited ? tsToDate(m.edited.ts) : null}, null, ${seenAt},
      ${s.json(m as JSONValue)}
    )
    on conflict (channel_id, ts) do update set
      thread_ts = excluded.thread_ts, user_id = excluded.user_id, subtype = excluded.subtype,
      text = excluded.text, blocks = excluded.blocks, attachments = excluded.attachments,
      reactions = excluded.reactions, reply_count = excluded.reply_count,
      latest_reply = excluded.latest_reply, edited_at = excluded.edited_at,
      deleted_at = null, last_seen_at = excluded.last_seen_at, raw = excluded.raw
  `;
  for (const f of m.files ?? []) {
    if (!f.id) continue;
    const status = fileStatus(f);
    await s`
      insert into files (file_id, channel_id, message_ts, name, title, mimetype, filetype, size, status, raw)
      values (${f.id}, ${channelId}, ${m.ts}, ${f.name ?? ''}, ${f.title ?? ''}, ${f.mimetype ?? null},
              ${f.filetype ?? null}, ${f.size ?? null}, ${status}, ${s.json(f as JSONValue)})
      on conflict (file_id) do update set
        name = excluded.name, title = excluded.title,
        -- 保存済みのものは戻さない。Slack で消されたら印だけ付ける（ファイルは残す）
        status = case
          when files.status = 'stored' then files.status
          when excluded.status = 'pending' and files.status in ('failed', 'too_large', 'skipped') then files.status
          else excluded.status end,
        raw = case when excluded.status = 'pending' then excluded.raw else files.raw end,
        updated_at = now()
    `;
  }
}

export async function markMessageDeleted(channelId: string, ts: string) {
  await sql()`
    update messages set deleted_at = coalesce(deleted_at, now())
    where channel_id = ${channelId} and ts = ${ts}
  `;
}

// リアクションの増減。同じイベントを 2 度処理しても結果が変わらないように集合として扱う。
export async function applyReaction(
  channelId: string, ts: string, name: string, userId: string, added: boolean,
) {
  const s = sql();
  const rows = await s<{ reactions: { name: string; users: string[]; count: number }[] }[]>`
    select reactions from messages where channel_id = ${channelId} and ts = ${ts}
  `;
  if (rows.length === 0) return false; // まだ取り込んでいない。照合で揃う
  const list = rows[0].reactions ?? [];
  let r = list.find((x) => x.name === name);
  if (!r && added) {
    r = { name, users: [], count: 0 };
    list.push(r);
  }
  if (r) {
    const users = new Set(r.users);
    if (added) users.add(userId);
    else users.delete(userId);
    r.users = [...users];
    r.count = r.users.length;
  }
  const next = list.filter((x) => x.count > 0);
  await s`
    update messages set reactions = ${s.json(next as JSONValue)}
    where channel_id = ${channelId} and ts = ${ts}
  `;
  return true;
}
