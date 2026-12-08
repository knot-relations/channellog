import 'server-only';
import { exportableChannelIds } from '../access';
import { sql } from '../db';
import { parseMrkdwn } from '../render/mrkdwn';
import { richTextFromBlocks } from '../render/richText';
import { resolverFor } from '../view';
import type { Messages } from '../messages';
import { CSV_BOM, csvRow, jstDateTime, jstDay, plainText, tsDate, uniqueNames } from './format';
import type { ZipEntry } from './zip';

// メッセージの書き出し（docs/product-spec.md §10-1）。管理画面から管理者だけが使う。
// **範囲は、その人が入れるチャンネルだけ**（exportableChannelIds。公開と、本人が入っている非公開。管理者にも閲覧の特権は無い・spec §6）。
// 非表示にしたチャンネルは入れる（過去の記録として）。
// 削除済みのメッセージは入れない。ファイルは名前だけ（中身は入れない）。Slack の形式は Slack から受け取った記録をそのまま出すので、テキストファイルの冒頭（preview）は入る（管理画面にそう書いてある）。

export type ExportFormat = 'csv' | 'slack';

type Ch = {
  channel_id: string; name: string; is_private: boolean; is_archived: boolean;
  topic: string; purpose: string; created_at: Date | null;
};
type Row = {
  ts: string; thread_ts: string | null; user_id: string | null; subtype: string | null;
  text: string; blocks: unknown;
  raw: Record<string, unknown> & { files?: { id?: string; name?: string; title?: string }[]; username?: string; bot_profile?: { name?: string } };
};

const enc = new TextEncoder();
const BATCH = 2000;

async function channelsOf(viewerId: string): Promise<Ch[]> {
  const ids = await exportableChannelIds(viewerId);
  if (ids.length === 0) return [];
  const s = sql();
  return s<Ch[]>`
    select channel_id, name, is_private, is_archived, topic, purpose, created_at
    from channels where channel_id in ${s(ids)} order by name
  `;
}

// 1 チャンネルの削除されていないメッセージを、順に少しずつ読む（続きはキーで指す。
// 接続の置き場（pooler）を通すので、サーバー側のカーソルは使わない）
//   thread … スレッドごと（親 → 返信）。CSV 用
//   time   … 投稿の順（ts は桁がそろった文字なので、文字の順 = 時刻の順）。Slack の形用
async function* messagesOf(channelId: string, order: 'thread' | 'time'): AsyncGenerator<Row[]> {
  const s = sql();
  let last: Row | null = null;
  for (;;) {
    const lastRoot: string | null = last ? (last.thread_ts ?? last.ts) : null;
    const rows: Row[] = order === 'thread'
      ? await s<Row[]>`
          select ts, thread_ts, user_id, subtype, text, blocks, raw from messages
          where channel_id = ${channelId} and deleted_at is null
            ${last ? s`and (coalesce(thread_ts, ts), ts <> coalesce(thread_ts, ts), ts) > (${lastRoot}, ${last.ts !== lastRoot}, ${last.ts})` : s``}
          order by coalesce(thread_ts, ts), ts <> coalesce(thread_ts, ts), ts
          limit ${BATCH}`
      : await s<Row[]>`
          select ts, thread_ts, user_id, subtype, text, blocks, raw from messages
          where channel_id = ${channelId} and deleted_at is null
            ${last ? s`and ts > ${last.ts}` : s``}
          order by ts
          limit ${BATCH}`;
    if (rows.length > 0) yield rows;
    if (rows.length < BATCH) return;
    last = rows[rows.length - 1];
  }
}

// CSV の見出しと日時は、書き出した人の言語と時間帯（t・tz）。流しながら作るので、リクエストの中で先に決めて渡す
export async function* exportEntries(
  viewerId: string, format: ExportFormat, opts: { t: Messages; tz: string },
): AsyncGenerator<ZipEntry> {
  const channels = await channelsOf(viewerId);
  const names = uniqueNames(channels.map((c) => ({ id: c.channel_id, name: c.name })));
  if (format === 'csv') yield* csvEntries(viewerId, channels, names, opts);
  else yield* slackEntries(channels, names);
}

// ── CSV：チャンネルごとに 1 つ。スレッドの返信は親のすぐ後ろに並べる ──
async function* csvEntries(
  viewerId: string, channels: Ch[], names: Map<string, string>, { t, tz }: { t: Messages; tz: string },
): AsyncGenerator<ZipEntry> {
  const { r, users } = await resolverFor(viewerId, t.view);
  const s = sql();
  for (const c of channels) {
    const parts: string[] = [CSV_BOM, csvRow(t.csv.headers)];
    for await (const rows of messagesOf(c.channel_id, 'thread')) {
      const fileIds = rows.flatMap((m) => (m.raw.files ?? []).map((f) => f.id)).filter((x): x is string => !!x);
      const fileRows = fileIds.length
        ? await s<{ file_id: string; name: string; title: string }[]>`select file_id, name, title from files where file_id in ${s(fileIds)}`
        : [];
      const fileNames = new Map(fileRows.map((f) => [f.file_id, f.title || f.name]));
      for (const m of rows) {
        const who = (m.user_id ? users.get(m.user_id)?.label : undefined) ?? m.raw.bot_profile?.name ?? m.raw.username ?? m.user_id ?? t.view.unknown;
        const body = plainText(richTextFromBlocks(m.blocks, r) ?? parseMrkdwn(m.text, r));
        const isReply = !!m.thread_ts && m.thread_ts !== m.ts;
        const files = (m.raw.files ?? []).map((f) => (f.id && fileNames.get(f.id)) || f.title || f.name || t.view.file).join('\n');
        parts.push(csvRow([jstDateTime(tsDate(m.ts), tz), who, body, isReply ? jstDateTime(tsDate(m.thread_ts!), tz) : '', files]));
      }
    }
    yield { name: `${names.get(c.channel_id)}.csv`, data: enc.encode(parts.join('')) };
  }
}

// ── Slack の書き出しと同じ形：users.json・channels.json・groups.json と、チャンネル/日付.json ──
async function* slackEntries(channels: Ch[], names: Map<string, string>): AsyncGenerator<ZipEntry> {
  const s = sql();
  const json = (v: unknown) => enc.encode(JSON.stringify(v, null, 4));

  const users = await s<{ user_id: string; name: string; real_name: string; display_name: string; is_bot: boolean; deleted: boolean }[]>`
    select user_id, name, real_name, display_name, is_bot, deleted from users order by user_id`;
  yield {
    name: 'users.json',
    data: json(users.map((u) => ({
      id: u.user_id, name: u.name, real_name: u.real_name, deleted: u.deleted, is_bot: u.is_bot,
      profile: { real_name: u.real_name, display_name: u.display_name },
    }))),
  };

  const privIds = channels.filter((c) => c.is_private).map((c) => c.channel_id);
  const members = privIds.length
    ? await s<{ channel_id: string; user_id: string }[]>`
        select channel_id, user_id from channel_members where channel_id in ${s(privIds)} order by user_id`
    : [];
  const meta = (c: Ch) => ({
    id: c.channel_id,
    name: c.name,
    created: c.created_at ? Math.floor(c.created_at.getTime() / 1000) : 0,
    is_archived: c.is_archived,
    topic: { value: c.topic },
    purpose: { value: c.purpose },
    ...(c.is_private ? { members: members.filter((m) => m.channel_id === c.channel_id).map((m) => m.user_id) } : {}),
  });
  yield { name: 'channels.json', data: json(channels.filter((c) => !c.is_private).map(meta)) };
  yield { name: 'groups.json', data: json(channels.filter((c) => c.is_private).map(meta)) };

  for (const c of channels) {
    const dir = names.get(c.channel_id);
    let day: string | null = null;
    let list: unknown[] = [];
    for await (const rows of messagesOf(c.channel_id, 'time')) {
      for (const m of rows) {
        const d = jstDay(tsDate(m.ts));
        if (day && d !== day) {
          yield { name: `${dir}/${day}.json`, data: json(list) };
          list = [];
        }
        day = d;
        list.push(m.raw);
      }
    }
    if (day) yield { name: `${dir}/${day}.json`, data: json(list) };
  }
}
