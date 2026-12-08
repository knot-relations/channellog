import 'server-only';
import { sql } from '../db';
import { requireSlack } from '../settings';
import { slackCall, type SlackChannel, type SlackUser } from '../slack/api';
import { uploadObject } from '../storage';
import { upsertChannelFromSlack } from './messages';
import type { Deadline } from './deadline';

// ワークスペース・ユーザー・チャンネル・メンバー・絵文字（docs/spec.md §5-1 ③）

export async function syncWorkspace() {
  const team = await slackCall<{
    ok: boolean;
    team: { id: string; name: string; domain: string; icon?: { image_132?: string } };
  }>('team.info');
  const auth = await slackCall<{ ok: boolean; user_id: string; team_id: string }>('auth.test');
  if (auth.team_id !== (await requireSlack()).teamId) {
    throw new Error(`ボットのトークンが別のワークスペース（${auth.team_id}）のものです / The bot token is for a different workspace (${auth.team_id})`);
  }
  await sql()`
    insert into workspace (id, team_id, name, domain, icon_url, bot_user_id, updated_at)
    values (true, ${team.team.id}, ${team.team.name}, ${team.team.domain},
            ${team.team.icon?.image_132 ?? null}, ${auth.user_id}, now())
    on conflict (id) do update set
      team_id = excluded.team_id, name = excluded.name, domain = excluded.domain,
      icon_url = excluded.icon_url, bot_user_id = excluded.bot_user_id, updated_at = now()
  `;
}

export async function upsertUser(u: SlackUser, deadline?: Deadline) {
  const s = sql();
  const avatar = u.profile?.image_72 ?? null;
  await s`
    insert into users (user_id, name, real_name, display_name, is_bot, is_admin, deleted, updated_at)
    values (${u.id}, ${u.name ?? ''}, ${u.profile?.real_name ?? u.real_name ?? ''},
            ${u.profile?.display_name ?? ''}, ${!!(u.is_bot || u.id === 'USLACKBOT')},
            ${!!(u.is_admin || u.is_owner)}, ${!!u.deleted}, now())
    on conflict (user_id) do update set
      name = excluded.name, real_name = excluded.real_name, display_name = excluded.display_name,
      is_bot = excluded.is_bot, is_admin = excluded.is_admin, deleted = excluded.deleted,
      updated_at = now()
  `;
  if (!avatar || (deadline && deadline.nearlyOver())) return;
  const [row] = await s<{ avatar_source: string | null }[]>`
    select avatar_source from users where user_id = ${u.id}
  `;
  if (row?.avatar_source === avatar) return;
  try {
    const res = await fetch(avatar);
    if (!res.ok) return;
    const path = `avatars/${u.id}`;
    await uploadObject(path, await res.arrayBuffer(), res.headers.get('content-type') ?? 'image/png');
    await s`update users set avatar_path = ${path}, avatar_source = ${avatar} where user_id = ${u.id}`;
  } catch {
    // アイコンは次の照合で取り直す
  }
}

export async function syncUsers(deadline: Deadline) {
  let cursor: string | undefined;
  do {
    const page = await slackCall<{
      ok: boolean;
      members: SlackUser[];
      response_metadata?: { next_cursor?: string };
    }>('users.list', { limit: 200, cursor });
    for (const u of page.members) await upsertUser(u, deadline);
    cursor = page.response_metadata?.next_cursor || undefined;
  } while (cursor && !deadline.nearlyOver());
}

// チャンネル一覧。公開チャンネルにはボットが自分で参加する（§4-2 channel_created と同じ）
export async function syncChannels() {
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    const page = await slackCall<{
      ok: boolean;
      channels: SlackChannel[];
      response_metadata?: { next_cursor?: string };
    }>('conversations.list', {
      types: 'public_channel,private_channel',
      exclude_archived: false,
      limit: 200,
      cursor,
    });
    for (const c of page.channels) {
      seen.add(c.id);
      let member = c.is_member;
      if (!c.is_private && !c.is_member && !c.is_archived) {
        try {
          await slackCall('conversations.join', { channel: c.id });
          member = true;
        } catch {
          member = false;
        }
      }
      await upsertChannelFromSlack(c, member);
    }
    cursor = page.response_metadata?.next_cursor || undefined;
  } while (cursor);
  // 一覧に出なくなった非公開チャンネル = ボットが外された（中身は残す）
  const known = await sql()<{ channel_id: string }[]>`
    select channel_id from channels where bot_is_member and is_private and deleted_at is null
  `;
  for (const k of known) {
    if (!seen.has(k.channel_id)) {
      await sql()`update channels set bot_is_member = false where channel_id = ${k.channel_id}`;
    }
  }
}

// 非公開チャンネルのメンバー表を Slack と突き合わせて正す（§6）
export async function syncMembers(channelId: string) {
  const members: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await slackCall<{
      ok: boolean;
      members: string[];
      response_metadata?: { next_cursor?: string };
    }>('conversations.members', { channel: channelId, limit: 1000, cursor });
    members.push(...page.members);
    cursor = page.response_metadata?.next_cursor || undefined;
  } while (cursor);
  await sql().begin(async (tx) => {
    await tx`delete from channel_members where channel_id = ${channelId}`;
    for (const u of members) {
      await tx`insert into channel_members (channel_id, user_id) values (${channelId}, ${u})`;
    }
  });
}

export async function syncAllMembers(deadline: Deadline) {
  const rows = await sql()<{ channel_id: string }[]>`
    select channel_id from channels where is_private and bot_is_member and deleted_at is null
  `;
  for (const r of rows) {
    if (deadline.nearlyOver()) return;
    await syncMembers(r.channel_id);
  }
}

export async function syncEmoji(deadline?: Deadline) {
  const data = await slackCall<{ ok: boolean; emoji: Record<string, string> }>('emoji.list');
  const s = sql();
  const names = Object.keys(data.emoji);
  const current = new Map(
    (await s<{ name: string; source_url: string | null; storage_path: string | null }[]>`
      select name, source_url, storage_path from emoji
    `).map((r) => [r.name, r]),
  );
  for (const name of names) {
    const value = data.emoji[name];
    if (value.startsWith('alias:')) {
      await s`
        insert into emoji (name, alias_for, source_url, storage_path, updated_at)
        values (${name}, ${value.slice(6)}, null, null, now())
        on conflict (name) do update set alias_for = excluded.alias_for, updated_at = now()
      `;
      continue;
    }
    const prev = current.get(name);
    if (prev && prev.source_url === value && prev.storage_path) continue;
    if (deadline?.nearlyOver()) continue;
    if (!/^[a-z0-9_+\-']{1,100}$/.test(name)) continue;
    try {
      const res = await fetch(value);
      if (!res.ok) continue;
      const path = `emoji/${name}`;
      await uploadObject(path, await res.arrayBuffer(), res.headers.get('content-type') ?? 'image/png');
      await s`
        insert into emoji (name, alias_for, source_url, storage_path, updated_at)
        values (${name}, null, ${value}, ${path}, now())
        on conflict (name) do update set
          alias_for = null, source_url = excluded.source_url,
          storage_path = excluded.storage_path, updated_at = now()
      `;
    } catch {
      // 次の照合で取り直す
    }
  }
  const keep = new Set(names);
  for (const name of current.keys()) {
    if (!keep.has(name)) await s`delete from emoji where name = ${name}`;
  }
}
