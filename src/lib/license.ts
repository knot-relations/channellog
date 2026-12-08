import 'server-only';
import { sql } from './db';
import { SEAT_GRACE_DAYS, checkLicenseKey, ingestionAllowed, licenseStateOf, seatCheckOf, type KeyCheck, type LicenseState, type SeatCheck } from './licenseKey';
import { env } from './env';
import type { Lang } from './lang';
import { getSettings, setSettings } from './settings';

// ライセンスの状態（docs/product-spec.md §9-1・§9-2）。決まりは licenseKey.ts。

/**
 * 当方の購入ページ。ワークスペースの ID・名前・人数・このアプリの URL を付けて開く（お客さんは打たない）。
 * 名前は購入ページで取り違えを防ぐために見せるだけ（購入ページは保存も Stripe への受け渡しもしない）。
 * 支払いが済むと、購入ページがこのアプリの管理画面を ?license_key=… 付きで開き、キーの欄が埋まる
 */
export const PURCHASE_PAGE = 'https://www.knot-relations.com/channellog/buy';
export const PURCHASE_PAGE_EN = 'https://www.knot-relations.com/en/channellog/buy';

// upgradeFrom … 上の段階に切り替えるとき、今のキー。購入ページが署名を確かめて差額で売る（キーはこのワークスペースにしか使えない）
export function purchaseUrl(lang: Lang, teamId: string, members: number, teamName?: string | null, upgradeFrom?: string): string {
  const u = new URL(lang === 'en' ? PURCHASE_PAGE_EN : PURCHASE_PAGE);
  if (upgradeFrom) u.searchParams.set('upgrade', upgradeFrom);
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

// 人数の上限の状態。数は名簿（users）から数える。超えた最初の日時は refreshSeats が覚える
export async function seatCheck(state?: LicenseState): Promise<SeatCheck> {
  const st = state ?? (await licenseState());
  if (st.kind !== 'licensed' || st.payload.seats === null) return { over: false };
  const s = await getSettings();
  return seatCheckOf({ state: st, members: await memberCount(), overSince: s.seats_over_since || undefined, now: new Date() });
}

// 超えた最初の日時を覚える・消す（毎日の照合とキーを入れたとき）。今の状態を返す
export async function refreshSeats(): Promise<SeatCheck> {
  const check = await seatCheck(await licenseState());
  const s = await getSettings({ fresh: true });
  const next = check.over ? check.since.toISOString() : '';
  if ((s.seats_over_since ?? '') !== next) await setSettings({ seats_over_since: next });
  // 止めていたのが解けた（人数を減らした）。止まっていたあいだの分を取り込み直すため、初回の取り込みをやり直す
  const prev = s.seats_over_since ? new Date(s.seats_over_since) : null;
  const wasStopped = !!prev && !Number.isNaN(prev.getTime()) && Date.now() - prev.getTime() >= SEAT_GRACE_DAYS * 24 * 60 * 60 * 1000;
  if (wasStopped && !check.over) await sql()`delete from sync_state where kind = 'initial'`;
  return check;
}

export async function canIngest(): Promise<boolean> {
  const state = await licenseState();
  return ingestionAllowed(state, await seatCheck(state));
}

// ボットでない有効なメンバーの数（段階と比べる・§9-1）
export async function memberCount(): Promise<number> {
  const [r] = await sql()<{ n: number }[]>`select count(*)::int as n from users where not deleted and not is_bot`;
  return r?.n ?? 0;
}

// キーを確かめて入れる。取り込みが止まっていたなら（試用の終わり・人数の超過）、止まっていたあいだの分を取り込み直すため、
// 全チャンネルの初回の取り込みをやり直す（resumed）。動いていたなら、し直すものは無い
export async function registerLicenseKey(key: string): Promise<KeyCheck & { resumed?: boolean }> {
  const s = await getSettings({ fresh: true });
  const check = checkLicenseKey(key, s.slack_team_id ?? '');
  if (!check.ok) return check;
  const wasStopped = !(await canIngest());
  await setSettings({ license_key: key.trim() });
  await refreshSeats(); // 上の段階のキーなら、人数の超過が解ける
  if (wasStopped) await sql()`delete from sync_state where kind = 'initial'`;
  return { ...check, resumed: wasStopped };
}
