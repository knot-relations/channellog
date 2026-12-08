'use server';

import { redirect } from 'next/navigation';
import { env } from '@/lib/env';
import { isSetupOpen } from '@/lib/setup';
import { looksLikeConfigRefreshToken, looksLikeConfigToken, parseManualApp } from '@/lib/setupAuth';
import { setSettings, setupState } from '@/lib/settings';
import { buildManifest } from '@/lib/slack/manifest';
import { getLang } from '@/lib/i18n';

// 設定の案内画面の操作（docs/product-spec.md §5）。
// Server Action は画面を通さずにも呼べるので、どれも最初に「設定の途中か」「開けておく期間の中か」を確かめ直す。

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === 'string' ? v : '';
};

async function guard() {
  if ((await setupState({ fresh: true })) === 'installed') redirect('/login');
  if (!(await isSetupOpen())) redirect('/setup');
}

// 設定用トークンで Slack アプリを作る。トークンは使ったら捨てる（保存しない）
export async function createAppAction(form: FormData) {
  await guard();
  if ((await setupState({ fresh: true })) !== 'none') redirect('/setup');
  let token = str(form, 'config_token').trim();
  // Refresh Token を貼られたら、それで Access Token をもらい直す
  if (looksLikeConfigRefreshToken(token)) token = await accessTokenFromRefresh(token);
  if (!looksLikeConfigToken(token)) redirect('/setup?error=config_token_format');

  let data: {
    ok: boolean;
    error?: string;
    errors?: { message?: string; pointer?: string }[];
    app_id?: string;
    credentials?: { client_id?: string; client_secret?: string; signing_secret?: string };
  };
  try {
    const res = await fetch('https://slack.com/api/apps.manifest.create', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ manifest: JSON.stringify(buildManifest(env.appUrl, await getLang())) }),
      cache: 'no-store',
    });
    data = await res.json();
  } catch {
    redirect('/setup?error=slack_unreachable');
  }
  if (!data.ok) {
    // 詳しい理由は Vercel のログにだけ出す（トークンは出さない）
    console.error('apps.manifest.create:', data.error, JSON.stringify(data.errors ?? []).slice(0, 2000));
    const code = /^[a-z_]{1,60}$/.test(data.error ?? '') ? data.error : 'unknown';
    redirect(`/setup?error=slack&code=${code}`);
  }
  const c = data.credentials;
  if (!data.app_id || !c?.client_id || !c.client_secret || !c.signing_secret) redirect('/setup?error=slack&code=no_credentials');

  await setSettings({
    slack_app_id: data.app_id,
    slack_client_id: c.client_id,
    slack_client_secret: c.client_secret,
    slack_signing_secret: c.signing_secret,
  });
  redirect('/setup');
}

// Refresh Token から Access Token をもらう（tooling.tokens.rotate。認証は要らない）。
// もらったトークンも、アプリを作ったら捨てる
async function accessTokenFromRefresh(refresh: string): Promise<string> {
  let data: { ok: boolean; error?: string; token?: string };
  try {
    const res = await fetch('https://slack.com/api/tooling.tokens.rotate', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ refresh_token: refresh }),
      cache: 'no-store',
    });
    data = await res.json();
  } catch {
    redirect('/setup?error=slack_unreachable');
  }
  if (!data.ok || !data.token) {
    const code = /^[a-z_]{1,60}$/.test(data.error ?? '') ? data.error : 'unknown';
    redirect(`/setup?error=slack&code=${code}`);
  }
  return data.token;
}

// 設定用トークンを作れないとき：Slack の画面で手で作ったアプリの値を入れる
export async function manualAppAction(form: FormData) {
  await guard();
  if ((await setupState({ fresh: true })) !== 'none') redirect('/setup');
  const m = parseManualApp({
    appId: str(form, 'app_id'),
    clientId: str(form, 'client_id'),
    clientSecret: str(form, 'client_secret'),
    signingSecret: str(form, 'signing_secret'),
  });
  if (!m) redirect('/setup?error=manual_format&manual=1');
  await setSettings({
    slack_app_id: m.appId,
    slack_client_id: m.clientId,
    slack_client_secret: m.clientSecret,
    slack_signing_secret: m.signingSecret,
  });
  redirect('/setup');
}
