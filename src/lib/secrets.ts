import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

// 鍵の元から用途ごとの鍵を作る・DB に入れる値を暗号化する（docs/product-spec.md §6）。
// 鍵の元はアプリが作って DB に置く（環境変数 CRON_SECRET があればそちら・src/lib/keys.ts）。ほかの鍵はここから HKDF で作る。
// テストから読むので server-only にせず、秘密は引数で受け取る。

export const MIN_SECRET_LENGTH = 32;

export type KeyPurpose = 'session' | 'settings' | 'internal';

export function deriveKey(secret: string, purpose: KeyPurpose): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'chat-archive', `chat-archive/${purpose}/v1`, 32));
}

// 形: v1.base64url(iv 12 バイト | tag 16 バイト | 暗号文)
// name（設定の名前）を追加認証データにして、別の設定の欄へ入れ替えられても読めないようにする
export function encryptValue(key: Buffer, name: string, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(name));
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

// 読めなければ null（鍵が違う・書き換えられた）
export function decryptValue(key: Buffer, name: string, stored: string): string | null {
  if (!stored.startsWith('v1.')) return null;
  const raw = Buffer.from(stored.slice(3), 'base64url');
  if (raw.length < 28) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    d.setAAD(Buffer.from(name));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
