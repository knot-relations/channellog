import { createHmac, timingSafeEqual } from 'node:crypto';

// 署名付きの Cookie の中身（docs/spec.md §6）。秘密は引数で受け取る（テストできるように）。
// 形: base64url(JSON).base64url(HMAC-SHA256)

export type SessionPayload = { uid: string; exp: number }; // exp は秒

export const SESSION_DAYS = 7;

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function encodeSession(payload: SessionPayload, secret: string): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${data}.${sign(data, secret)}`;
}

export function decodeSession(
  token: string | undefined,
  secret: string,
  now = Math.floor(Date.now() / 1000),
): SessionPayload | null {
  if (!token) return null;
  const [data, sig, extra] = token.split('.');
  if (!data || !sig || extra !== undefined) return null;
  const a = Buffer.from(sign(data, secret));
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(data, 'base64url').toString()) as SessionPayload;
    if (typeof p.uid !== 'string' || typeof p.exp !== 'number') return null;
    if (p.exp < now) return null;
    return p;
  } catch {
    return null;
  }
}
