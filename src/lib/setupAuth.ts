// 設定の案内画面で入れる値の形の確かめ（docs/product-spec.md §5）。
// テストから読むので server-only にしない。

// Slack の設定用トークン（App Configuration Token）。xoxe.xoxp- で始まる
export function looksLikeConfigToken(v: string): boolean {
  return /^xoxe\.xoxp-[A-Za-z0-9-]{10,400}$/.test(v);
}

// 同じ画面に並んで出る Refresh Token（xoxe-1- で始まる）。間違えて貼られやすいので、これも受け取る。
// これを tooling.tokens.rotate に渡すと、新しい Access Token がもらえる
export function looksLikeConfigRefreshToken(v: string): boolean {
  return /^xoxe-1-[A-Za-z0-9-]{10,400}$/.test(v);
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
