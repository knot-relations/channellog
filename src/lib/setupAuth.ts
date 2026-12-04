import { createHash, timingSafeEqual } from 'node:crypto';

// 設定の案内画面の合言葉と、入力の形の確かめ（docs/product-spec.md §5-2）。
// テストから読むので server-only にせず、秘密は引数で受け取る。

// 長さが違っても時間が変わらないように、両方をハッシュにしてから比べる
export function passphraseMatches(given: string, secret: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b) && given.length > 0;
}

// 合言葉の打ち間違いは、15 分に MAX_FAILURES 回まで（全体で数える）
export const FAILURE_WINDOW_MINUTES = 15;
export const MAX_FAILURES = 10;

// Slack の設定用トークン（App Configuration Token）。xoxe.xoxp- で始まる
export function looksLikeConfigToken(v: string): boolean {
  return /^xoxe\.xoxp-[A-Za-z0-9-]{10,400}$/.test(v);
}

export type ManualApp = { appId: string; clientId: string; clientSecret: string; signingSecret: string };

// 手で作ったアプリの値（Basic Information の画面からコピーしたもの）
export function parseManualApp(f: { appId: string; clientId: string; clientSecret: string; signingSecret: string }): ManualApp | null {
  const t = (s: string) => s.trim();
  const m = { appId: t(f.appId), clientId: t(f.clientId), clientSecret: t(f.clientSecret), signingSecret: t(f.signingSecret) };
  if (!/^A[A-Z0-9]{6,20}$/.test(m.appId)) return null;
  if (!/^\d{5,20}\.\d{5,20}$/.test(m.clientId)) return null;
  if (!/^[a-f0-9]{32}$/.test(m.clientSecret)) return null;
  if (!/^[a-f0-9]{32}$/.test(m.signingSecret)) return null;
  return m;
}
