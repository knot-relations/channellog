// 署名を確かめられないあいだの URL 確認（docs/product-spec.md §5-3）。
// url_verification の形をしていて、challenge が短い文字列のときだけ、その値を返す。ほかは null（断る）。
// DB には何も書かない。テストから読むので server-only にしない。

export function unsignedChallenge(body: string): string | null {
  if (body.length > 2000) return null;
  let p: unknown;
  try {
    p = JSON.parse(body);
  } catch {
    return null;
  }
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  if (o.type !== 'url_verification') return null;
  if (typeof o.challenge !== 'string' || !/^[A-Za-z0-9_\-.]{1,200}$/.test(o.challenge)) return null;
  return o.challenge;
}
