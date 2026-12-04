// DB のマイグレーションを当てる（docs/product-spec.md §4）。`npm run build` の最初に動く。
//
// - db/migrations/ の番号つきの .sql を、まだ当てていないものだけ順に当てる（1 ファイル 1 トランザクション）
// - 当てたものは schema_migrations に残す。何度動かしても同じ結果になる
// - 同時に 2 つのビルドが動いても重ならないように、アドバイザリーロックを取る
// - 失敗したらビルドを止める。Vercel では前の版が動き続ける（§8）
// - 接続文字列はログに出さない（パスワードが入っているため）
//
// プレビューのデプロイでも動く。変更は足すだけにしてあるので（§4）、前の版がそのまま動き続けられる。

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
const LOCK_KEY = 738201; // このアプリのマイグレーション用の番号（ほかと重ならなければ何でもよい）

// プールを通さない接続（Supabase はセッションモード）を使う。ロックとトランザクションを確実にするため。
// Neon をつなぐと DATABASE_URL_UNPOOLED、Supabase をつなぐと POSTGRES_URL_NON_POOLING を Vercel が入れる
const rawUrl =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL;

if (!rawUrl) {
  if (process.env.VERCEL) {
    console.error('マイグレーション: DB の接続先がありません。Vercel のプロジェクトに Neon か Supabase をつないでください（Storage）');
    process.exit(1);
  }
  console.log('マイグレーション: DATABASE_URL が無いので飛ばします（手元のビルド）');
  process.exit(0);
}

// postgres.js は知らないパラメータをサーバーに送ってしまう（Supabase の supa=... など）。sslmode だけ残す
// （src/lib/dbProvider.ts の normalizeDatabaseUrl と同じ）
let url;
try {
  const u = new URL(rawUrl);
  if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') throw new Error();
  for (const k of [...u.searchParams.keys()]) if (k !== 'sslmode') u.searchParams.delete(k);
  url = u.toString();
} catch {
  console.error('マイグレーション: DATABASE_URL の形が正しくありません（postgresql:// で始まる接続文字列にしてください）');
  process.exit(1);
}

const files = readdirSync(dir)
  .filter((f) => /^\d+_[a-z0-9_]+\.sql$/.test(f))
  .sort();

const sql = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 30 });

try {
  await sql`select pg_advisory_lock(${LOCK_KEY})`;
  await sql`
    create table if not exists schema_migrations (
      name       text primary key,
      applied_at timestamptz not null default now()
    )
  `;
  // Supabase では public の表が Data API（REST）から見えてしまうので、RLS を有効にして閉じる（0003 と同じ理由）
  await sql`alter table schema_migrations enable row level security`;
  const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name));
  const todo = files.filter((f) => !done.has(f));
  for (const f of todo) {
    const body = readFileSync(join(dir, f), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into schema_migrations (name) values (${f})`;
    });
    console.log(`マイグレーション: ${f} を当てました`);
  }
  if (todo.length === 0) console.log('マイグレーション: 当てるものはありません');
} catch (e) {
  // postgres のエラー文には接続文字列が入らない。念のため message だけを出す
  console.error(`マイグレーション: 失敗しました: ${e?.message ?? e}`);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
