import { createHmac, timingSafeEqual } from 'node:crypto';

// Events API の署名を確かめる（docs/spec.md §5-2）。
// https://api.slack.com/authentication/verifying-requests-from-slack
// 秘密は引数で受け取る（テストできるように env を読まない）。

const MAX_AGE_SECONDS = 60 * 5;

export function verifySlackSignature(opts: {
  signingSecret: string;
  timestamp: string | null;
  signature: string | null;
  body: string;
  now?: number; // 秒
}): boolean {
  const { signingSecret, timestamp, signature, body } = opts;
  if (!timestamp || !signature) return false;
  if (!/^\d+$/.test(timestamp)) return false;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_AGE_SECONDS) return false;

  const expected =
    'v0=' + createHmac('sha256', signingSecret).update(`v0:${timestamp}:${body}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
