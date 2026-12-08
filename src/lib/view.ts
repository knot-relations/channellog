import 'server-only';
import { cache } from 'react';
import { visibleChannelIds } from './access';
import { getT } from './i18n';
import type { Messages } from './messages';
import { sql } from './db';
import { type Resolver } from './render/ast';
import { makeEmojiResolver } from './render/emojiData';
import { parseMrkdwn } from './render/mrkdwn';
import { richTextFromBlocks } from './render/richText';
import type { SlackFile } from './slack/api';
import type {
  MessagePage, ViewAttachment, ViewChannel, ViewFile, ViewMessage,
} from './viewTypes';

// 画面に出すデータを作る。**どの関数もはじめに visibleChannelIds で絞る**（docs/spec.md §6）。

type UserRow = { user_id: string; label: string; avatar_path: string | null; is_bot: boolean };

const directory = cache(async () => {
  const s = sql();
  const users = await s<UserRow[]>`
    select user_id,
           coalesce(nullif(display_name, ''), nullif(real_name, ''), name) as label,
           avatar_path, is_bot
    from users
  `;
  const emoji = await s<{ name: string; alias_for: string | null; storage_path: string | null }[]>`
    select name, alias_for, storage_path from emoji
  `;
  const channels = await s<{ channel_id: string; name: string }[]>`select channel_id, name from channels`;
  return {
    users: new Map(users.map((u) => [u.user_id, u])),
    emoji: new Map(emoji.map((e) => [e.name, e])),
    channels: new Map(channels.map((c) => [c.channel_id, c.name])),
  };
});

// 書き出し（src/lib/export/export.ts）でも使う
// t … 見る人の言語の呼び名（非公開チャンネル・@グループ）
export async function resolverFor(viewerId: string, t: Messages['view']): Promise<{ r: Resolver; users: Map<string, UserRow> }> {
  const dir = await directory();
  const visible = new Set(await visibleChannelIds(viewerId));
  const emoji = makeEmojiResolver(dir.emoji);
  return {
    users: dir.users,
    r: {
      user: (id) => dir.users.get(id)?.label ?? id,
      // 見えないチャンネルの名前は出さない（非公開チャンネルの存在が分かるため）
      channel: (id) => {
        const name = dir.channels.get(id);
        if (!name) return null;
        return visible.has(id) ? { name, visible: true } : { name: t.privateChannel, visible: false };
      },
      emoji,
      group: t.group,
    },
  };
}

export async function listChannels(viewerId: string): Promise<ViewChannel[]> {
  const ids = await visibleChannelIds(viewerId);
  if (ids.length === 0) return [];
  const s = sql();
  const rows = await s<{
    channel_id: string; name: string; is_private: boolean; is_archived: boolean;
    deleted_at: Date | null; topic: string; purpose: string;
  }[]>`
    select channel_id, name, is_private, is_archived, deleted_at, topic, purpose
    from channels where channel_id in ${s(ids)}
    order by name
  `;
  return rows.map((c) => ({
    id: c.channel_id, name: c.name, isPrivate: c.is_private, isArchived: c.is_archived,
    deleted: !!c.deleted_at, topic: c.topic, purpose: c.purpose,
  }));
}

export async function getChannel(viewerId: string, channelId: string): Promise<ViewChannel | null> {
  return (await listChannels(viewerId)).find((c) => c.id === channelId) ?? null;
}

type MessageRow = {
  channel_id: string;
  ts: string;
  posted_at: Date;
  thread_ts: string | null;
  user_id: string | null;
  subtype: string | null;
  text: string;
  blocks: unknown;
  attachments: unknown;
  reactions: { name: string; users: string[]; count: number }[];
  edited_at: Date | null;
  raw: { files?: SlackFile[]; username?: string; bot_profile?: { name?: string } };
  reply_count: number;
  last_reply_at: Date | null;
  reply_users: string[] | null;
};

const IMAGE = /^image\/(png|jpe?g|gif|webp)$/;

async function toView(rows: MessageRow[], viewerId: string): Promise<ViewMessage[]> {
  if (rows.length === 0) return [];
  const tv = (await getT()).view;
  const { r, users } = await resolverFor(viewerId, tv);
  const s = sql();
  const fileIds = rows.flatMap((m) => (m.raw.files ?? []).map((f) => f.id)).filter(Boolean);
  const fileRows = fileIds.length
    ? await s<{ file_id: string; name: string; title: string; mimetype: string | null; status: string; size: number | null }[]>`
        select file_id, name, title, mimetype, status, size from files where file_id in ${s(fileIds)}`
    : [];
  const files = new Map(fileRows.map((f) => [f.file_id, f]));
  const avatar = (id: string | null) => {
    const u = id ? users.get(id) : undefined;
    return u?.avatar_path ? `/api/avatars/${u.user_id}` : null;
  };

  return rows.map((m): ViewMessage => {
    const u = m.user_id ? users.get(m.user_id) : undefined;
    const name = u?.label ?? m.raw.bot_profile?.name ?? m.raw.username ?? m.user_id ?? tv.unknown;
    const blocks = richTextFromBlocks(m.blocks, r) ?? parseMrkdwn(m.text, r);
    const viewFiles: ViewFile[] = (m.raw.files ?? []).map((f) => {
      const row = files.get(f.id);
      return {
        id: f.id,
        name: row?.title || row?.name || f.title || f.name || tv.file,
        isImage: IMAGE.test(row?.mimetype ?? f.mimetype ?? ''),
        status: row?.status ?? 'pending',
        size: row?.size ?? f.size ?? null,
      };
    });
    const attachments: ViewAttachment[] = Array.isArray(m.attachments)
      ? (m.attachments as Record<string, any>[]).map((a) => ({
          title: a.title ?? null,
          href: typeof a.title_link === 'string' || typeof a.from_url === 'string'
            ? (a.title_link ?? a.from_url) : null,
          text: a.text ?? a.fallback ?? null,
          service: a.service_name ?? null,
        }))
      : [];
    return {
      ts: m.ts,
      postedAt: m.posted_at.toISOString(),
      user: { id: m.user_id, name, avatar: avatar(m.user_id), isBot: !!u?.is_bot || !m.user_id },
      blocks,
      files: viewFiles,
      attachments,
      reactions: (m.reactions ?? []).map((x) => ({
        emoji: r.emoji(x.name.split('::')[0], skinOf(x.name)),
        count: x.count,
        users: x.users.map((id) => r.user(id)),
      })),
      edited: !!m.edited_at,
      subtype: m.subtype,
      threadTs: m.thread_ts,
      replyCount: m.reply_count,
      replyUsers: (m.reply_users ?? []).slice(0, 5).map((id) => ({ name: r.user(id), avatar: avatar(id) })),
      lastReplyAt: m.last_reply_at?.toISOString() ?? null,
      broadcast: m.subtype === 'thread_broadcast',
    };
  });
}

function skinOf(name: string): number | undefined {
  const m = /::skin-tone-([2-6])$/.exec(name);
  return m ? Number(m[1]) : undefined;
}

// チャンネルに並ぶメッセージ = 親と、チャンネルにも投稿された返信
const PAGE = 50;

function selectTopLevel(channelId: string, where: ReturnType<ReturnType<typeof sql>>, order: 'asc' | 'desc', limit: number) {
  const s = sql();
  return s<MessageRow[]>`
    select m.channel_id, m.ts, m.posted_at, m.thread_ts, m.user_id, m.subtype, m.text, m.blocks,
      m.attachments, m.reactions, m.edited_at, m.raw,
      coalesce(r.n, 0)::int as reply_count, r.last as last_reply_at, r.users as reply_users
    from messages m
    left join lateral (
      select count(*) as n, max(x.posted_at) as last,
             (array_agg(distinct x.user_id) filter (where x.user_id is not null)) as users
      from messages x
      where x.channel_id = m.channel_id and x.thread_ts = m.ts and x.ts <> m.ts and x.deleted_at is null
    ) r on true
    where m.channel_id = ${channelId}
      and m.deleted_at is null
      and (m.thread_ts is null or m.thread_ts = m.ts or m.subtype = 'thread_broadcast')
      and ${where}
    order by m.posted_at ${order === 'asc' ? s`asc` : s`desc`}, m.ts ${order === 'asc' ? s`asc` : s`desc`}
    limit ${limit}
  `;
}

export async function getMessagePage(
  viewerId: string,
  channelId: string,
  opts: { before?: string; after?: string; around?: Date } = {},
): Promise<MessagePage | null> {
  if (!(await visibleChannelIds(viewerId)).includes(channelId)) return null;
  const s = sql();

  let rows: MessageRow[];
  let hasBefore = false;
  let hasAfter = false;
  if (opts.after) {
    const r = await selectTopLevel(channelId, s`m.ts::numeric > ${opts.after}::numeric`, 'asc', PAGE + 1);
    hasAfter = r.length > PAGE;
    rows = r.slice(0, PAGE);
    hasBefore = true;
  } else if (opts.before) {
    const r = await selectTopLevel(channelId, s`m.ts::numeric < ${opts.before}::numeric`, 'desc', PAGE + 1);
    hasBefore = r.length > PAGE;
    rows = r.slice(0, PAGE).reverse();
    hasAfter = true;
  } else if (opts.around) {
    const half = Math.floor(PAGE / 2);
    const older = await selectTopLevel(channelId, s`m.posted_at < ${opts.around}`, 'desc', half + 1);
    const newer = await selectTopLevel(channelId, s`m.posted_at >= ${opts.around}`, 'asc', half + 1);
    hasBefore = older.length > half;
    hasAfter = newer.length > half;
    rows = [...older.slice(0, half).reverse(), ...newer.slice(0, half)];
  } else {
    const r = await selectTopLevel(channelId, s`true`, 'desc', PAGE + 1);
    hasBefore = r.length > PAGE;
    rows = r.slice(0, PAGE).reverse();
  }
  return { messages: await toView(rows, viewerId), hasBefore, hasAfter };
}

export async function getThread(
  viewerId: string, channelId: string, threadTs: string,
): Promise<ViewMessage[] | null> {
  if (!(await visibleChannelIds(viewerId)).includes(channelId)) return null;
  const rows = await sql()<MessageRow[]>`
    select m.channel_id, m.ts, m.posted_at, m.thread_ts, m.user_id, m.subtype, m.text, m.blocks,
      m.attachments, m.reactions, m.edited_at, m.raw,
      0 as reply_count, null::timestamptz as last_reply_at, null::text[] as reply_users
    from messages m
    where m.channel_id = ${channelId} and m.deleted_at is null
      and (m.ts = ${threadTs} or m.thread_ts = ${threadTs})
    order by m.posted_at, m.ts
    limit 1000
  `;
  if (rows.length === 0) return null;
  return toView(rows, viewerId);
}

// メッセージのリンク：返信なら親を返す
export async function findMessage(viewerId: string, channelId: string, ts: string) {
  if (!(await visibleChannelIds(viewerId)).includes(channelId)) return null;
  const [m] = await sql()<{ ts: string; thread_ts: string | null; posted_at: Date; subtype: string | null }[]>`
    select ts, thread_ts, posted_at, subtype from messages
    where channel_id = ${channelId} and ts = ${ts} and deleted_at is null
  `;
  return m ?? null;
}

export { toView, type MessageRow };
