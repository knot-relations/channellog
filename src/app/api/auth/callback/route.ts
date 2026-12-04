import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { setSession } from '@/lib/auth';
import { sql } from '@/lib/db';
import { env } from '@/lib/env';
import { requireSlack, setupState } from '@/lib/settings';
import { loginRedirectUrl } from '@/lib/slack/manifest';
import { upsertUser } from '@/lib/ingest/directory';
import { slackCall, type SlackUser } from '@/lib/slack/api';

// Sign in with Slack の戻り先（docs/spec.md §4-3）。
// このワークスペースの、無効化されていない人だけを通す。

function fail(reason: string) {
  return NextResponse.redirect(`${env.appUrl}/login?error=${encodeURIComponent(reason)}`, 302);
}

export async function GET(req: Request) {
  if ((await setupState()) !== 'installed') return NextResponse.redirect(`${env.appUrl}/setup`, 302);
  const slack = await requireSlack();
  const url = new URL(req.url);
  const jar = await cookies();
  const state = jar.get('sa_oauth_state')?.value;
  const nonce = jar.get('sa_oauth_nonce')?.value;
  jar.delete('sa_oauth_state');
  jar.delete('sa_oauth_nonce');

  if (url.searchParams.get('error')) return fail('cancelled');
  const code = url.searchParams.get('code');
  if (!code || !state || url.searchParams.get('state') !== state) return fail('state');

  const tokenRes = await fetch('https://slack.com/api/openid.connect.token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: slack.clientId,
      client_secret: slack.clientSecret,
      code,
      redirect_uri: loginRedirectUrl(env.appUrl),
    }),
  });
  const token = (await tokenRes.json()) as { ok: boolean; access_token?: string; id_token?: string };
  if (!token.ok || !token.access_token || !token.id_token) return fail('token');

  // id_token は Slack から TLS で直接受け取ったもの。nonce だけ確かめる
  try {
    const claims = JSON.parse(Buffer.from(token.id_token.split('.')[1], 'base64url').toString());
    if (claims.nonce !== nonce) return fail('nonce');
  } catch {
    return fail('token');
  }

  const info = await slackCall<{
    ok: boolean;
    'https://slack.com/user_id': string;
    'https://slack.com/team_id': string;
  }>('openid.connect.userInfo', {}, token.access_token);
  if (info['https://slack.com/team_id'] !== slack.teamId) return fail('team');
  const userId = info['https://slack.com/user_id'];

  // 最新の状態をボットのトークンで読み直す（無効化・管理者の判定）
  const u = await slackCall<{ ok: boolean; user: SlackUser }>('users.info', { user: userId });
  await upsertUser(u.user);
  if (u.user.deleted || u.user.is_bot) return fail('inactive');
  const [row] = await sql()`select 1 from users where user_id = ${userId} and not deleted`;
  if (!row) return fail('inactive');

  await setSession(userId);
  return NextResponse.redirect(`${env.appUrl}/`, 302);
}
