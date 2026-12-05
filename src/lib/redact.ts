// エラーの記録と診断情報から、鍵や接続先を伏せる（docs/product-spec.md §9-5）。テストから読むので server-only にしない。

const PATTERNS: [RegExp, string][] = [
  [/xox[a-z]-[A-Za-z0-9-]+/g, 'xox?-***'], // Slack のトークン
  [/xapp-[A-Za-z0-9-]+/g, 'xapp-***'],
  [/(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 ***'],
  [/\b(sk|rk|pk|whsec)_(test|live)?_?[A-Za-z0-9]+/g, '$1_***'],
  [/vercel_blob_rw_[A-Za-z0-9_]+/g, 'vercel_blob_rw_***'],
  [/(postgres(ql)?:\/\/)[^\s'"]+/gi, '$1***'], // DB の接続先（ユーザー名・パスワードを含む）
  [/https:\/\/hooks\.slack\.com\/[^\s'"]+/g, 'https://hooks.slack.com/***'], // 通知の Webhook
  [/CA1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, 'CA1.***'], // ライセンスキー
  [/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, '-----***-----'],
];

export function redact(text: string, max = 2000): string {
  let t = text;
  for (const [re, to] of PATTERNS) t = t.replace(re, to);
  return t.length > max ? `${t.slice(0, max)}…` : t;
}
