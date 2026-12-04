import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { keys } from './keys';
import { sql } from './db';
import { decodeSession, encodeSession, SESSION_DAYS } from './sessionToken';

export const SESSION_COOKIE = 'sa_session';

export type Viewer = {
  userId: string;
  name: string;
  isAdmin: boolean;
};

export async function setSession(userId: string) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 24 * 60 * 60;
  (await cookies()).set(SESSION_COOKIE, encodeSession({ uid: userId, exp }, (await keys()).session), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function clearSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

// リクエストのたびに DB で確かめ直す（無効化された人をその場で止める・§6）
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = decodeSession(token, (await keys()).session);
  if (!session) return null;
  const rows = await sql()<{ user_id: string; name: string; is_admin: boolean }[]>`
    select user_id,
           coalesce(nullif(display_name, ''), nullif(real_name, ''), name) as name,
           is_admin
    from users
    where user_id = ${session.uid} and not deleted and not is_bot
  `;
  if (rows.length === 0) return null;
  return { userId: rows[0].user_id, name: rows[0].name, isAdmin: rows[0].is_admin };
});

export async function requireViewer(): Promise<Viewer> {
  const v = await getViewer();
  if (!v) redirect('/login');
  return v;
}
