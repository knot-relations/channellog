import 'server-only';
import { randomBytes } from 'node:crypto';
import { sql } from './db';
import { deriveKey, MIN_SECRET_LENGTH } from './secrets';

// 鍵の元（docs/product-spec.md §6）。
// - ふつうは、アプリが最初に要ったときに自分で作り、DB の app_secret に置く（お客さんは何も入れない）
// - 環境変数 CRON_SECRET があるときはそちらを使う（CRON_SECRET で設定を済ませた環境を壊さないため。
//   このときだけ Vercel Cron が Authorization を付けてくるので、定期実行の呼び出しも確かめられる）
// 鍵の元から、用途ごとの鍵を HKDF で作る（Cookie の署名・DB の中の値の暗号化・定期実行の続きの呼び出し）。

let cachedRoot: string | null = null;

export function envCronSecret(): string | null {
  const v = process.env.CRON_SECRET;
  if (!v) return null;
  if (v.length < MIN_SECRET_LENGTH) {
    throw new Error(`CRON_SECRET が短すぎます（${MIN_SECRET_LENGTH} 文字以上にするか、消してください） / CRON_SECRET is too short (use at least ${MIN_SECRET_LENGTH} characters, or remove it)`);
  }
  return v;
}

async function rootSecret(): Promise<string> {
  const fromEnv = envCronSecret();
  if (fromEnv) return fromEnv;
  if (cachedRoot) return cachedRoot;
  const s = sql();
  // 同時に 2 つ作っても、先に入った 1 つだけが残る
  await s`insert into app_secret (id, value) values (1, ${randomBytes(32).toString('base64url')}) on conflict (id) do nothing`;
  const [row] = await s<{ value: string }[]>`select value from app_secret where id = 1`;
  cachedRoot = row.value;
  return cachedRoot;
}

export async function keys() {
  const root = await rootSecret();
  return {
    session: deriveKey(root, 'session').toString('base64url'),
    settings: deriveKey(root, 'settings'),
    // アプリが自分で /api/cron/continue を呼ぶときの合図
    internal: deriveKey(root, 'internal').toString('base64url'),
  };
}
