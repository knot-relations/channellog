import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { env } from '@/lib/env';
import { setupState, requireSlack } from '@/lib/settings';
import { loginRedirectUrl } from '@/lib/slack/manifest';

// Sign in with Slack（OpenID Connect）の入口（docs/spec.md §4-3）

export async function GET() {
  if ((await setupState()) !== 'installed') return NextResponse.redirect(`${env.appUrl}/setup`, 302);
  const slack = await requireSlack();
  const state = randomBytes(24).toString('base64url');
  const nonce = randomBytes(24).toString('base64url');
  const jar = await cookies();
  const opts = {
    httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const, path: '/', maxAge: 600,
  };
  jar.set('sa_oauth_state', state, opts);
  jar.set('sa_oauth_nonce', nonce, opts);

  const url = new URL('https://slack.com/openid/connect/authorize');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile');
  url.searchParams.set('client_id', slack.clientId);
  url.searchParams.set('redirect_uri', loginRedirectUrl(env.appUrl));
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('team', slack.teamId);
  return NextResponse.redirect(url.toString(), 302);
}
