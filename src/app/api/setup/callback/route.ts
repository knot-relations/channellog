import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { scheduleContinue } from '@/lib/cron';
import { env } from '@/lib/env';
import { isSetupOpen } from '@/lib/setup';
import { getSettings, setSettings, setupStateOf } from '@/lib/settings';
import { PRODUCT_NAME } from '@/lib/product';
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
  incoming_webhook?: { url?: string; channel?: string; channel_id?: string } | null;
};

export async function GET(req: Request) {
  const settings = await getSettings({ fresh: true });
  if (setupStateOf(settings) !== 'app_created') return new Response('not found', { status: 404 });
  if (!(await isSetupOpen())) return fail('closed');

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
    alert_channel: data.incoming_webhook?.channel?.slice(0, 100),
    alert_channel_id: /^[CG][A-Z0-9]{2,20}$/.test(data.incoming_webhook?.channel_id ?? '') ? data.incoming_webhook!.channel_id : undefined,
    setup_completed_at: new Date().toISOString(),
  });

  // 選んだチャンネルに、何のためのチャンネルかを 1 通だけ知らせる（届くことの確かめにもなる）。
  // 届かなくても設定は終える（管理画面の自己診断で分かる）
  if (data.incoming_webhook?.url) await sendWelcome(data.incoming_webhook.url);

  // 初回の取り込みを始めておく（時間内に終わらなければ、自分で続きを呼ぶ・src/lib/cron.ts）
  scheduleContinue(1, 'initial');

  return NextResponse.redirect(`${env.appUrl}/login?setup=done`, 302);
}

async function sendWelcome(webhookUrl: string) {
  // 後半は、管理者がそのままメンバーに転送できる形にする（引用の部分）
  const text = [
    `:wave: *${PRODUCT_NAME} のお知らせは、このチャンネルに届きます*`,
    '取り込みが止まったときや、容量の上限で保存できなくなった場合に通知されます。',
    '',
    `> *${PRODUCT_NAME} で Slack の過去ログを読めます*`,
    `> ${env.appUrl}`,
    '> Slack のアカウントでログインしてください。',
    `> 非公開チャンネルは、${PRODUCT_NAME} を追加したチャンネルだけが保存されます。`,
    `> 追加するには、そのチャンネルを開き、メッセージの欄に \`/invite @${PRODUCT_NAME}\` と入力して送信してください（チャンネルのメンバーなら誰でも追加できます）。`,
  ].join('\n');
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // 送れなくても続ける
  }
}
