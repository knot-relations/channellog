import 'server-only';
import { deriveKey, MIN_SECRET_LENGTH } from './secrets';

// 環境変数（docs/product-spec.md §6）。読むときに確かめる（ビルド時には無くてもよい）。
// Slack の値は環境変数ではなく DB の settings にある（src/lib/settings.ts）。

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`環境変数 ${name} が設定されていません`);
  return v;
}

// CRON_SECRET が無い・短いときの説明（設定の案内画面にも出す）
export function cronSecretProblem(): string | null {
  const v = process.env.CRON_SECRET;
  if (!v) return 'Vercel のプロジェクトの環境変数に CRON_SECRET がありません';
  if (v.length < MIN_SECRET_LENGTH) return `CRON_SECRET が短すぎます（${MIN_SECRET_LENGTH} 文字以上にしてください）`;
  return null;
}

function cronSecret(): string {
  const p = cronSecretProblem();
  if (p) throw new Error(p);
  return process.env.CRON_SECRET!;
}

export const env = {
  // Neon をつなぐと DATABASE_URL、Supabase をつなぐと POSTGRES_URL を Vercel が入れる（どちらもプールを通る接続）
  get databaseUrl() {
    const v = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!v) throw new Error('DB の接続先がありません。Vercel のプロジェクトに Neon か Supabase をつないでください（Storage）');
    return v;
  },
  get cronSecret() { return cronSecret(); },
  // Cookie の署名・DB の中の値の暗号化・設定の案内画面の Cookie。どれも CRON_SECRET から作る
  get sessionSecret() { return deriveKey(cronSecret(), 'session').toString('base64url'); },
  get setupSecret() { return deriveKey(cronSecret(), 'setup').toString('base64url'); },
  get settingsKey() { return deriveKey(cronSecret(), 'settings'); },
  // このアプリの URL。Vercel が入れる本番の URL から決める（独自ドメインなどで変えたいときだけ APP_URL）
  get appUrl() {
    const explicit = process.env.APP_URL;
    if (explicit) return explicit.replace(/\/$/, '');
    const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    if (prod) return `https://${prod}`;
    throw new Error('アプリの URL が分かりません（手元で動かすときは APP_URL を入れてください）');
  },
};
