import 'server-only';
import { cookies } from 'next/headers';
import { sql } from './db';
import { env } from './env';
import { decodeSession, encodeSession } from './sessionToken';
import { FAILURE_WINDOW_MINUTES, MAX_FAILURES, passphraseMatches } from './setupAuth';

// 設定の案内画面を開けるのは、合言葉（CRON_SECRET）を入れた人だけ（docs/product-spec.md §5-2）。
// 合言葉が合ったら、1 時間だけ使える署名付きの Cookie を渡す。

export const SETUP_COOKIE = 'sa_setup';
const SETUP_SECONDS = 60 * 60;

export async function isSetupUnlocked(): Promise<boolean> {
  const token = (await cookies()).get(SETUP_COOKIE)?.value;
  const p = decodeSession(token, env.setupSecret);
  return p?.uid === 'setup';
}

export type UnlockResult = 'ok' | 'wrong' | 'locked';

export async function unlockSetup(passphrase: string): Promise<UnlockResult> {
  const s = sql();
  await s`delete from setup_failures where at < now() - interval '1 day'`;
  const [{ n }] = await s<{ n: number }[]>`
    select count(*)::int as n from setup_failures
    where at > now() - make_interval(mins => ${FAILURE_WINDOW_MINUTES})
  `;
  if (n >= MAX_FAILURES) return 'locked';
  if (!passphraseMatches(passphrase, env.cronSecret)) {
    await s`insert into setup_failures default values`;
    return 'wrong';
  }
  const exp = Math.floor(Date.now() / 1000) + SETUP_SECONDS;
  (await cookies()).set(SETUP_COOKIE, encodeSession({ uid: 'setup', exp }, env.setupSecret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SETUP_SECONDS,
  });
  return 'ok';
}

export async function lockSetup() {
  (await cookies()).delete(SETUP_COOKIE);
}
