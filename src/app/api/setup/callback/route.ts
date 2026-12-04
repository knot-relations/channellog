import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { scheduleContinue } from '@/lib/cron';
import { env } from '@/lib/env';
import { isSetupUnlocked, lockSetup } from '@/lib/setup';
import { getSettings, setSettings, setupStateOf } from '@/lib/settings';
import { installRedirectUrl } from '@/lib/slack/manifest';

// Slack の承認画面からの戻り先（docs/product-spec.md §5-1 の 5）。
// ボットのトークン・ワークスペースの ID・通知の Webhook URL を受け取って DB に入れ、設定を終える。

function fail(reason: string) {
  return NextResponse.redirect(`${env.appUrl}/setup?error=${encodeURIComponent(reason)}`, 302);
}

type OAuthV2Access = {
  ok: boolean;
  error?: string;
  app_id?: string;
  token_type?: string;
  access_token?: string;
  bot_user_id?: string;
  team?: { id?: string } | null;
  is_enterprise_install?: boolean;
  incoming_webhook?: { url?: string } | null;
};

export async function GET(req: Request) {
  const settings = await getSettings({ fresh: true });
  if (setupStateOf(settings) !== 'app_created') return new Response('not found', { status: 404 });
  if (!(await isSetupUnlocked())) return fail('expired');

  const url = new URL(req.url);
  const jar = await cookies();
  const state = jar.get('sa_install_state')?.value;
  jar.delete('sa_install_state');
  if (url.searchParams.get('error')) return fail('install_cancelled');
  const code = url.searchParams.get('code');
  if (!code || !state || url.searchParams.get('state') !== state) return fail('install_state');

  let data: OAuthV2Access;
  try {
    const res = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: settings.slack_client_id!,
        client_secret: settings.slack_client_secret!,
        code,
        redirect_uri: installRedirectUrl(env.appUrl),
      }),
      cache: 'no-store',
    });
    data = await res.json();
  } catch {
    return fail('slack_unreachable');
  }
  if (!data.ok || data.token_type !== 'bot' || !data.access_token || !data.team?.id) {
    console.error('oauth.v2.access:', data.error ?? 'unexpected_response');
    return fail('install_token');
  }
  if (data.is_enterprise_install) return fail('install_enterprise');
  if (settings.slack_app_id && data.app_id && data.app_id !== settings.slack_app_id) return fail('install_token');

  await setSettings({
    slack_bot_token: data.access_token,
    slack_team_id: data.team.id,
    slack_bot_user_id: data.bot_user_id,
    alert_webhook_url: data.incoming_webhook?.url,
    setup_completed_at: new Date().toISOString(),
  });
  await lockSetup();

  // 初回の取り込みを始めておく（時間内に終わらなければ、自分で続きを呼ぶ・src/lib/cron.ts）
  scheduleContinue(1, 'initial');

  return NextResponse.redirect(`${env.appUrl}/login?setup=done`, 302);
}
