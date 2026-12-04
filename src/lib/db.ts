import 'server-only';
import postgres from 'postgres';
import { checkDatabaseUrl } from './dbUrl';
import { env } from './env';
import { normalizeDatabaseUrl } from './dbProvider';

// お客さん専用の DB（Neon か Supabase）につなぐ（docs/product-spec.md §3）。接続先は Vercel が入れる。
// どちらもプール（トランザクションモード）を通るので、prepared statement は使えない＝prepare: false。
// 表は public スキーマにある（db/migrations/）。
declare global {
  // 開発時のホットリロードで接続が増えないように
  var __slackArchiveSql: postgres.Sql | undefined;
}

export function sql(): postgres.Sql {
  if (!globalThis.__slackArchiveSql) {
    checkDatabaseUrl(env.databaseUrl);
    globalThis.__slackArchiveSql = postgres(normalizeDatabaseUrl(env.databaseUrl), {
      prepare: false,
      max: 5,
      idle_timeout: 20,
      transform: { undefined: null },
    });
  }
  return globalThis.__slackArchiveSql;
}
