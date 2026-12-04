// どの Postgres につないでいるか・無料プランの DB の上限（docs/product-spec.md §3・§7）。
// テストから読むので server-only にしない。接続文字列はホスト名しか見ない。

export type DbProvider = 'neon' | 'supabase' | 'other';

export function dbProviderOf(url: string): DbProvider {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'other';
  }
  if (host.endsWith('.neon.tech')) return 'neon';
  if (host.endsWith('.supabase.com') || host.endsWith('.supabase.co')) return 'supabase';
  return 'other';
}

const MB = 1024 * 1024;

// 無料プランの DB の大きさの上限（2026-12 時点）。有料かは分からないので、近づいたら知らせるだけにする
export const FREE_DB_BYTES: Record<DbProvider, number | null> = {
  neon: 1024 * MB, // Neon Free: 1 プロジェクト 1GB（超えると書き込みが止まる）
  supabase: 500 * MB, // Supabase Free: 500MB
  other: null,
};

export const DB_LABEL: Record<DbProvider, string> = { neon: 'Neon', supabase: 'Supabase', other: 'Postgres' };

// DB の地域（docs/product-spec.md §12）。デプロイボタンでは地域を決められず、Neon も Blob も
// 最初は Washington, D.C. になっている。アプリの関数はシンガポール（sin1・vercel.json）で動くので、
// DB が遠いと問い合わせのたびに往復の時間がかかる。ホスト名から読めるときだけ確かめる。
export const APP_DB_REGION = 'ap-southeast-1';

const REGION_LABEL: Record<string, string> = {
  'ap-southeast-1': 'シンガポール',
  'ap-northeast-1': '東京',
  'ap-southeast-2': 'シドニー',
  'us-east-1': 'ワシントン D.C.（米国東部）',
  'us-east-2': 'オハイオ（米国東部）',
  'us-west-2': 'オレゴン（米国西部）',
  'eu-central-1': 'フランクフルト',
  'eu-west-2': 'ロンドン',
  'sa-east-1': 'サンパウロ',
};

export function regionLabel(region: string): string {
  return REGION_LABEL[region] ?? region;
}

// Neon:     ep-xxx-pooler.ap-southeast-1.aws.neon.tech / ep-xxx.c-2.us-east-1.aws.neon.tech
// Supabase: aws-0-ap-southeast-1.pooler.supabase.com（db.<ref>.supabase.co には地域が無い）
export function dbRegionOf(url: string): string | null {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const supa = /^aws-\d+-([a-z0-9-]+)\.pooler\.supabase\.com$/.exec(host);
  if (supa) return supa[1];
  if (host.endsWith('.neon.tech')) {
    const labels = host.split('.');
    const i = labels.findIndex((l) => l === 'aws' || l === 'azure');
    if (i > 1 && /^[a-z0-9-]+$/.test(labels[i - 1])) return labels[i - 1];
  }
  return null;
}

// シンガポール以外の地域だと分かったときだけ、その地域を返す
export function farDbRegion(url: string): string | null {
  const region = dbRegionOf(url);
  return region && region !== APP_DB_REGION ? region : null;
}

// 接続文字列から、postgres.js がサーバーに送ってしまう余計なパラメータを落とす。
// （Supabase の接続文字列には supa=... が、Prisma 向けのものには pgbouncer=true などが付いていて、
//  そのまま渡すと「知らない設定」としてサーバーに断られる）。sslmode だけ残す
export function normalizeDatabaseUrl(url: string): string {
  const u = new URL(url);
  for (const k of [...u.searchParams.keys()]) {
    if (k !== 'sslmode') u.searchParams.delete(k);
  }
  return u.toString();
}
