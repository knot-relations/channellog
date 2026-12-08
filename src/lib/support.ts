import 'server-only';
import { recordError } from './appErrors';
import { getSettings } from './settings';
import { APP_VERSION } from './version';

// 問い合わせを開発元に送る（docs/product-spec.md §9-5）。お客さんが「送る」を押したときだけ呼ぶ。
// 送り先は開発元の HP。HP が開発元の問い合わせ用のアドレスにメールする（返信先はお客さん）。
export const SUPPORT_ENDPOINT = 'https://www.knot-relations.com/api/channellog/support';

export const SUPPORT_LIMITS = { message: 5000, diagnostics: 60000, email: 200 };

export function validSupportEmail(v: string): boolean {
  return v.length <= SUPPORT_LIMITS.email && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v);
}

// 断った理由。文言は画面の言語で出す（messages の support.errors）
export type SupportError = 'email' | 'message' | 'team' | 'send';

export async function sendSupportRequest(input: { email: string; message: string; diagnostics: string }):
  Promise<{ ok: true } | { ok: false; error: SupportError }> {
  const email = input.email.trim();
  const message = input.message.trim();
  if (!validSupportEmail(email)) return { ok: false, error: 'email' };
  if (!message) return { ok: false, error: 'message' };
  const team = (await getSettings()).slack_team_id;
  if (!team) return { ok: false, error: 'team' };
  try {
    const res = await fetch(SUPPORT_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        team,
        version: APP_VERSION,
        email,
        message: message.slice(0, SUPPORT_LIMITS.message),
        diagnostics: input.diagnostics.slice(0, SUPPORT_LIMITS.diagnostics),
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`support endpoint ${res.status}`);
    return { ok: true };
  } catch (e) {
    await recordError('support', e);
    return { ok: false, error: 'send' };
  }
}
