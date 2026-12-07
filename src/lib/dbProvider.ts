// どの Postgres につないでいるか・無料プランの DB の上限（docs/product-spec.md §3・§7）。
// テストから読むので server-only にしない。接続文字列はホスト名しか見ない。

export type DbProvider = 'neon' | 'other';

export function dbProviderOf(url: string): DbProvider {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'other';
  }
  if (host.endsWith('.neon.tech')) return 'neon';
  return 'other';
}

const MB = 1024 * 1024;

// 無料プランの DB の大きさの上限（2026-12 時点）。有料かは分からないので、近づいたら知らせるだけにする
export const FREE_DB_BYTES: Record<DbProvider, number | null> = {
  neon: 1024 * MB, // Neon Free: 1 プロジェクト 1GB（超えると書き込みが止まる）
  other: null,
};

export const DB_LABEL: Record<DbProvider, string> = { neon: 'Neon', other: 'Postgres' };

// DB の地域（docs/product-spec.md §12）。デプロイボタンでは地域を決められないので、地域は固定しない
// （vercel.json に regions を書かない）。最初はアプリの関数（Vercel の既定 iad1）も Neon も
// Washington, D.C. で、そのままなら近い。お客さまが片方だけ変えると問い合わせのたびに往復の時間がかかるので、
// DB の接続先のホスト名と、関数が動いている地域（VERCEL_REGION）を比べて、違えば知らせる。

// Vercel の関数の地域 → 同じ場所の AWS の地域（Neon は AWS の地域名をホスト名に持つ）
export const VERCEL_TO_AWS: Record<string, string> = {
  iad1: 'us-east-1',
  cle1: 'us-east-2',
  sfo1: 'us-west-1',
  pdx1: 'us-west-2',
  yul1: 'ca-central-1',
  gru1: 'sa-east-1',
  dub1: 'eu-west-1',
  lhr1: 'eu-west-2',
  cdg1: 'eu-west-3',
  fra1: 'eu-central-1',
  arn1: 'eu-north-1',
  cpt1: 'af-south-1',
  dxb1: 'me-central-1',
  bom1: 'ap-south-1',
  sin1: 'ap-southeast-1',
  syd1: 'ap-southeast-2',
  hkg1: 'ap-east-1',
  hnd1: 'ap-northeast-1',
  icn1: 'ap-northeast-2',
  kix1: 'ap-northeast-3',
};

const REGION_LABEL: Record<string, string> = {
  'us-east-1': 'ワシントン D.C.（米国東部）',
  'us-east-2': 'オハイオ（米国東部）',
  'us-west-1': 'サンフランシスコ（米国西部）',
  'us-west-2': 'オレゴン（米国西部）',
  'ca-central-1': 'モントリオール',
  'sa-east-1': 'サンパウロ',
  'eu-west-1': 'ダブリン',
  'eu-west-2': 'ロンドン',
  'eu-west-3': 'パリ',
  'eu-central-1': 'フランクフルト',
  'eu-north-1': 'ストックホルム',
  'af-south-1': 'ケープタウン',
  'me-central-1': 'ドバイ',
  'ap-south-1': 'ムンバイ',
  'ap-southeast-1': 'シンガポール',
  'ap-southeast-2': 'シドニー',
  'ap-east-1': '香港',
  'ap-northeast-1': '東京',
  'ap-northeast-2': 'ソウル',
  'ap-northeast-3': '大阪',
};

export function regionLabel(region: string): string {
  return REGION_LABEL[region] ?? region;
}

// 関数が動いている地域（AWS の地域名）。手元で動かしているときなど、分からなければ null
export function appRegionOf(vercelRegion: string | undefined): string | null {
  return (vercelRegion && VERCEL_TO_AWS[vercelRegion]) || null;
}

export type RegionMismatch = {
  app: string; // 関数の地域（AWS の地域名）
  db: string; // DB の地域
  suggest: string | null; // DB と同じ場所の Vercel の地域（iad1 など）。無ければ null
};

// 関数と DB の地域がどちらも分かり、違うときだけ返す
export function regionMismatch(databaseUrl: string, vercelRegion: string | undefined): RegionMismatch | null {
  const db = dbRegionOf(databaseUrl);
  const app = appRegionOf(vercelRegion);
  if (!db || !app || db === app) return null;
  const suggest = Object.keys(VERCEL_TO_AWS).find((k) => VERCEL_TO_AWS[k] === db) ?? null;
  return { app, db, suggest };
}

// Neon: ep-xxx-pooler.ap-southeast-1.aws.neon.tech / ep-xxx.c-2.us-east-1.aws.neon.tech
export function dbRegionOf(url: string): string | null {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.endsWith('.neon.tech')) {
    const labels = host.split('.');
    const i = labels.findIndex((l) => l === 'aws' || l === 'azure');
    if (i > 1 && /^[a-z0-9-]+$/.test(labels[i - 1])) return labels[i - 1];
  }
  return null;
}

// 接続文字列から、postgres.js がサーバーに送ってしまう余計なパラメータを落とす。
// （接続文字列に channel_binding や、Prisma 向けの pgbouncer=true などが付いていると、
//  そのまま渡すと「知らない設定」としてサーバーに断られる）。sslmode だけ残す
export function normalizeDatabaseUrl(url: string): string {
  const u = new URL(url);
  for (const k of [...u.searchParams.keys()]) {
    if (k !== 'sslmode') u.searchParams.delete(k);
  }
  return u.toString();
}
