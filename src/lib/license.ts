import 'server-only';
import { sql } from './db';
import { checkLicenseKey, ingestionAllowed, licenseStateOf, type KeyCheck, type LicenseState } from './licenseKey';
import { env } from './env';
import { getSettings, setSettings } from './settings';

// ライセンスの状態（docs/product-spec.md §9-2）。決まりは licenseKey.ts。

/**
 * 当方の購入ページ。ワークスペースの ID・名前・人数・このアプリの URL を付けて開く（お客さんは打たない）。
 * 名前は購入ページで取り違えを防ぐために見せるだけ（購入ページは保存も Stripe への受け渡しもしない）。
 * 支払いが済むと、購入ページがこのアプリの管理画面を ?license_key=… 付きで開き、キーの欄が埋まる
 */
export const PURCHASE_PAGE = 'https://www.knot-relations.com/channellog/buy';

export function purchaseUrl(teamId: string, members: number, teamName?: string | null): string {
  const u = new URL(PURCHASE_PAGE);
  u.searchParams.set('team', teamId);
  const name = (teamName ?? '').trim().slice(0, 80);
  if (name) u.searchParams.set('name', name);
  u.searchParams.set('members', String(members));
  u.searchParams.set('back', new URL(env.appUrl).origin);
  return u.toString();
}

export async function licenseState(): Promise<LicenseState> {
  const s = await getSettings();
  return licenseStateOf({
    setupCompletedAt: s.setup_completed_at,
    licenseKey: s.license_key,
    teamId: s.slack_team_id,
    now: new Date(),
  });
}

export async function canIngest(): Promise<boolean> {
  return ingestionAllowed(await licenseState());
}

// ボットでない有効なメンバーの数（段階と比べる・§9-1）
export async function memberCount(): Promise<number> {
  const [r] = await sql()<{ n: number }[]>`select count(*)::int as n from users where not deleted and not is_bot`;
  return r?.n ?? 0;
}

// キーを確かめて入れる。正しければ、止まっていたあいだの分を取り込み直すため、全チャンネルの初回の取り込みをやり直す
export async function registerLicenseKey(key: string): Promise<KeyCheck> {
  const s = await getSettings({ fresh: true });
  const check = checkLicenseKey(key, s.slack_team_id ?? '');
  if (!check.ok) return check;
  await setSettings({ license_key: key.trim() });
  await sql()`delete from sync_state where kind = 'initial'`;
  return check;
}
