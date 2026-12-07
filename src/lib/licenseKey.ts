import { createPublicKey, verify } from 'node:crypto';

// ライセンスキーと試用（docs/product-spec.md §9-2）。テストから読むので server-only にしない。
//
// キーの形: CA1.<中身>.<署名>（どちらも base64url）
//   中身 = JSON { team: ワークスペースの ID, seats: 人数の上限（無制限は null）, major: 大きな版, iat: 発行日（秒） }
//   署名 = 当方の秘密鍵で「CA1.<中身>」に付けた Ed25519 の署名
// アプリは当方の公開鍵で手元で確かめる。当方のサーバーには問い合わせない。

/**
 * 当方の公開鍵（Ed25519・SPKI の PEM）。2026-12 に当方の手元で鍵の組を作った。
 * 組になる秘密鍵は、キーを発行する関数（当方の HP）の環境変数にだけ置き、このリポジトリには絶対に入れない。
 * 鍵を替えるときは、秘密鍵と一緒に替えて新しい版を出す（古い版は古いキーしか受け付けない）。
 * null にすると、どのキーも無効（試用だけ）。
 */
export const LICENSE_PUBLIC_KEY_PEM: string | null = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAW2RR1nbggHK9qFDyOYmyvcMqtc74IqsZ+qBxQrN14hA=
-----END PUBLIC KEY-----
`;

export const APP_MAJOR = 1;
export const TRIAL_DAYS = 30;
export const TRIAL_WARN_DAYS = 7;
const PREFIX = 'CA1';
const DAY = 24 * 60 * 60 * 1000;

export type LicensePayload = { team: string; seats: number | null; major: number; iat: number };

export type KeyCheck =
  | { ok: true; payload: LicensePayload }
  | { ok: false; reason: 'format' | 'signature' | 'team' | 'major' | 'no_public_key' };

function isPayload(v: unknown): v is LicensePayload {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return typeof p.team === 'string' && /^[TE][A-Z0-9]{2,20}$/.test(p.team)
    && (p.seats === null || (Number.isInteger(p.seats) && (p.seats as number) > 0))
    && Number.isInteger(p.major) && Number.isInteger(p.iat);
}

export function checkLicenseKey(
  key: string, teamId: string, publicKeyPem: string | null = LICENSE_PUBLIC_KEY_PEM,
): KeyCheck {
  if (!publicKeyPem) return { ok: false, reason: 'no_public_key' };
  const parts = key.trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: 'format' };
  const [, body, sig] = parts;
  if (!/^[A-Za-z0-9_-]{10,2000}$/.test(body) || !/^[A-Za-z0-9_-]{80,100}$/.test(sig)) return { ok: false, reason: 'format' };

  let good = false;
  try {
    good = verify(null, Buffer.from(`${PREFIX}.${body}`), createPublicKey(publicKeyPem), Buffer.from(sig, 'base64url'));
  } catch {
    good = false;
  }
  if (!good) return { ok: false, reason: 'signature' };

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'format' };
  }
  if (!isPayload(payload)) return { ok: false, reason: 'format' };
  if (payload.team !== teamId) return { ok: false, reason: 'team' };
  if (payload.major !== APP_MAJOR) return { ok: false, reason: 'major' };
  return { ok: true, payload };
}

export type LicenseState =
  | { kind: 'licensed'; payload: LicensePayload }
  | { kind: 'trial'; endsAt: Date; daysLeft: number }
  | { kind: 'expired'; endedAt: Date };

// 試用の起点は設定が終わった日時。キーが正しければ試用に関係なく使える
export function licenseStateOf(input: {
  setupCompletedAt: string | undefined;
  licenseKey: string | undefined;
  teamId: string | undefined;
  now: Date;
  publicKeyPem?: string | null;
}): LicenseState {
  if (input.licenseKey && input.teamId) {
    const c = checkLicenseKey(input.licenseKey, input.teamId, input.publicKeyPem === undefined ? LICENSE_PUBLIC_KEY_PEM : input.publicKeyPem);
    if (c.ok) return { kind: 'licensed', payload: c.payload };
  }
  const start = input.setupCompletedAt ? new Date(input.setupCompletedAt) : input.now;
  const endsAt = new Date((Number.isNaN(start.getTime()) ? input.now : start).getTime() + TRIAL_DAYS * DAY);
  if (input.now < endsAt) {
    return { kind: 'trial', endsAt, daysLeft: Math.ceil((endsAt.getTime() - input.now.getTime()) / DAY) };
  }
  return { kind: 'expired', endedAt: endsAt };
}

// 人数の上限（product-spec §9-1）。上限を超えてから SEAT_GRACE_DAYS 日たっても超えたままなら、取り込みを止める
export const SEAT_GRACE_DAYS = 14;

export type SeatCheck =
  | { over: false }
  | { over: true; seats: number; members: number; since: Date; stopsAt: Date; stopped: boolean };

export function seatCheckOf(input: {
  state: LicenseState;
  members: number;
  overSince: string | undefined; // 前に超えていると分かった最初の日時（無ければ今が最初）
  now: Date;
}): SeatCheck {
  const { state, members, now } = input;
  if (state.kind !== 'licensed' || state.payload.seats === null || members <= state.payload.seats) return { over: false };
  const prev = input.overSince ? new Date(input.overSince) : null;
  const since = prev && !Number.isNaN(prev.getTime()) && prev <= now ? prev : now;
  const stopsAt = new Date(since.getTime() + SEAT_GRACE_DAYS * DAY);
  return { over: true, seats: state.payload.seats, members, since, stopsAt, stopped: now >= stopsAt };
}

export function ingestionAllowed(state: LicenseState, seats: SeatCheck = { over: false }): boolean {
  return state.kind !== 'expired' && !(seats.over && seats.stopped);
}
