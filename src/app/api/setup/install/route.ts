import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { env } from '@/lib/env';
import { isSetupUnlocked } from '@/lib/setup';
import { getSettings, setupStateOf } from '@/lib/settings';
import { BOT_SCOPES, installRedirectUrl } from '@/lib/slack/manifest';

// 「Slack にインストール」（docs/product-spec.md §5-1 の 5）。Slack の承認画面へ送る。

export async function GET() {
  const settings = await getSettings({ fresh: true });
  if (setupStateOf(settings) !== 'app_created') return new Response('not found', { status: 404 });
  if (!(await isSetupUnlocked())) return NextResponse.redirect(`${env.appUrl}/setup?error=expired`, 302);

  const state = randomBytes(24).toString('base64url');
  (await cookies()).set('sa_install_state', state, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax', path: '/', maxAge: 600,
  });
  const url = new URL('https://slack.com/oauth/v2/authorize');
  url.searchParams.set('client_id', settings.slack_client_id!);
  url.searchParams.set('scope', BOT_SCOPES.join(','));
  url.searchParams.set('redirect_uri', installRedirectUrl(env.appUrl));
  url.searchParams.set('state', state);
  return NextResponse.redirect(url.toString(), 302);
}
