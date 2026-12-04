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
