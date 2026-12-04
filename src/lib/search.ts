import 'server-only';
import { visibleChannelIds } from './access';
import { sql } from './db';
import { likePattern, parseSearchQuery } from './searchQuery';
import { toView, type MessageRow } from './view';
import type { ViewMessage } from './viewTypes';

// 全文検索（docs/spec.md §8）。語ごとに部分一致（ILIKE・pg_trgm の索引）を重ねる（docs/product-spec.md §4-1）。
// **見られるチャンネルの中だけ**を探す（§6）。削除済みは出さない。

export type SearchHit = { channelId: string; channelName: string; message: ViewMessage };

const PAGE = 30;
const JST = '+09:00';

export async function search(viewerId: string, q: string, page = 0) {
  const p = parseSearchQuery(q);
  const visible = await visibleChannelIds(viewerId);
  if (visible.length === 0 || (!p.terms.length && !p.channels.length && !p.users.length && !p.on && !p.after && !p.before)) {
    return { hits: [] as SearchHit[], hasMore: false };
  }
  const s = sql();
  const conds = [s`m.channel_id in ${s(visible)}`, s`m.deleted_at is null`];
  for (const t of p.terms) conds.push(s`m.text ilike ${likePattern(t)}`);
  if (p.channels.length) {
    conds.push(s`m.channel_id in (select channel_id from channels where name in ${s(p.channels)})`);
  }
  if (p.users.length) {
    conds.push(s`m.user_id in (
      select user_id from users
      where name in ${s(p.users)} or display_name in ${s(p.users)} or real_name in ${s(p.users)}
    )`);
  }
  if (p.on) {
    conds.push(s`m.posted_at >= ${p.on + 'T00:00:00' + JST}::timestamptz`);
    conds.push(s`m.posted_at < (${p.on + 'T00:00:00' + JST}::timestamptz + interval '1 day')`);
  }
  if (p.after) conds.push(s`m.posted_at >= (${p.after + 'T00:00:00' + JST}::timestamptz + interval '1 day')`);
  if (p.before) conds.push(s`m.posted_at < ${p.before + 'T00:00:00' + JST}::timestamptz`);

  const where = conds.reduce((acc, c) => s`${acc} and ${c}`);
  const rows = await s<(MessageRow & { channel_name: string })[]>`
    select m.channel_id, m.ts, m.posted_at, m.thread_ts, m.user_id, m.subtype, m.text, m.blocks,
      m.attachments, m.reactions, m.edited_at, m.raw,
      0 as reply_count, null::timestamptz as last_reply_at, null::text[] as reply_users,
      c.name as channel_name
    from messages m join channels c on c.channel_id = m.channel_id
    where ${where}
    order by m.posted_at desc
    limit ${PAGE + 1} offset ${page * PAGE}
  `;
  const slice = rows.slice(0, PAGE);
  const views = await toView(slice, viewerId);
  return {
    hits: slice.map((r, i) => ({ channelId: r.channel_id, channelName: r.channel_name, message: views[i] })),
    hasMore: rows.length > PAGE,
  };
}
