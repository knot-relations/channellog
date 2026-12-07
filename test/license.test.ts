import { createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_MAJOR, checkLicenseKey, LICENSE_PUBLIC_KEY_PEM, ingestionAllowed, licenseStateOf, SEAT_GRACE_DAYS, seatCheckOf, TRIAL_DAYS } from '../src/lib/licenseKey';

// テストのためだけの鍵の組（毎回作る。本物の秘密鍵はリポジトリに置かない）
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const other = generateKeyPairSync('ed25519');

function makeKey(payload: object, key = privateKey): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = sign(null, Buffer.from(`CA1.${body}`), key).toString('base64url');
  return `CA1.${body}.${sig}`;
}
const TEAM = 'T0123ABCD';
const good = makeKey({ team: TEAM, seats: 50, major: APP_MAJOR, iat: 1_790_000_000 });
const DAY = 24 * 60 * 60 * 1000;

describe('ライセンスキー', () => {
  it('正しいキーは通る', () => {
    const r = checkLicenseKey(good, TEAM, PUB);
    expect(r).toEqual({ ok: true, payload: { team: TEAM, seats: 50, major: APP_MAJOR, iat: 1_790_000_000 } });
    expect(checkLicenseKey(`  ${good}\n`, TEAM, PUB).ok).toBe(true);
  });
  it('別の鍵で署名したもの・書き換えたものは通らない', () => {
    expect(checkLicenseKey(makeKey({ team: TEAM, seats: 50, major: APP_MAJOR, iat: 1 }, other.privateKey), TEAM, PUB))
      .toEqual({ ok: false, reason: 'signature' });
    const [, , sig] = good.split('.');
    const forged = Buffer.from(JSON.stringify({ team: TEAM, seats: null, major: APP_MAJOR, iat: 1_790_000_000 })).toString('base64url');
    expect(checkLicenseKey(`CA1.${forged}.${sig}`, TEAM, PUB)).toEqual({ ok: false, reason: 'signature' });
  });
  it('別のワークスペース・別の大きな版は通らない', () => {
    expect(checkLicenseKey(good, 'T9999', PUB)).toEqual({ ok: false, reason: 'team' });
    expect(checkLicenseKey(makeKey({ team: TEAM, seats: null, major: APP_MAJOR + 1, iat: 1 }), TEAM, PUB))
      .toEqual({ ok: false, reason: 'major' });
  });
  it('形が違うもの', () => {
    for (const k of ['', 'abc', 'CA2.x.y', good.replace('CA1.', 'CA1..'), `${good}.x`]) {
      expect(checkLicenseKey(k, TEAM, PUB).ok).toBe(false);
    }
    expect(checkLicenseKey(makeKey({ team: TEAM, seats: 0, major: APP_MAJOR, iat: 1 }), TEAM, PUB))
      .toEqual({ ok: false, reason: 'format' });
  });
  it('公開鍵がまだ無い版では、どのキーも通らない', () => {
    expect(checkLicenseKey(good, TEAM, null)).toEqual({ ok: false, reason: 'no_public_key' });
  });
});

describe('試用', () => {
  const start = new Date('2026-12-01T00:00:00Z');
  const at = (days: number) => new Date(start.getTime() + days * DAY);
  const state = (now: Date, licenseKey?: string) => licenseStateOf({
    setupCompletedAt: start.toISOString(), licenseKey, teamId: TEAM, now, publicKeyPem: PUB,
  });

  it(`設定から ${TRIAL_DAYS} 日は試用・その後は取り込みを止める`, () => {
    expect(state(at(0))).toMatchObject({ kind: 'trial', daysLeft: TRIAL_DAYS });
    expect(state(at(29.5))).toMatchObject({ kind: 'trial', daysLeft: 1 });
    expect(ingestionAllowed(state(at(29.9)))).toBe(true);
    expect(state(at(30))).toMatchObject({ kind: 'expired' });
    expect(ingestionAllowed(state(at(30)))).toBe(false);
  });
  it('正しいキーがあれば試用に関係なく取り込む', () => {
    expect(state(at(400), good)).toMatchObject({ kind: 'licensed' });
    expect(ingestionAllowed(state(at(400), good))).toBe(true);
  });
  it('正しくないキーは無いのと同じ', () => {
    expect(state(at(400), 'CA1.bad.key').kind).toBe('expired');
  });
});

describe('当方の公開鍵', () => {
  it('Ed25519 の公開鍵として読める', () => {
    expect(LICENSE_PUBLIC_KEY_PEM).not.toBeNull();
    expect(createPublicKey(LICENSE_PUBLIC_KEY_PEM!).asymmetricKeyType).toBe('ed25519');
  });
  it('テスト用の鍵で作ったキーは、当方の公開鍵では通らない', () => {
    expect(checkLicenseKey(good, TEAM)).toEqual({ ok: false, reason: 'signature' });
  });
});

describe('秘密鍵をリポジトリに置かない', () => {
  it('PRIVATE KEY を含むファイルが無い', () => {
    const root = join(__dirname, '..');
    const skip = new Set(['node_modules', '.git', '.next']);
    const MARK = ['PRIVATE', 'KEY-----'].join(' '); // このファイル自身に当たらないように
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (skip.has(name)) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (statSync(p).size < 1_000_000 && readFileSync(p, 'utf8').includes(MARK)) hits.push(p);
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});

describe('人数の上限（product-spec §9-1）', () => {
  const now = new Date('2027-03-01T00:00:00Z');
  const licensed = (seats: number | null) => ({ kind: 'licensed' as const, payload: { team: TEAM, seats, major: APP_MAJOR, iat: 1 } });
  it('上限以内・上限なし・試用中は超えていない', () => {
    expect(seatCheckOf({ state: licensed(10), members: 10, overSince: undefined, now })).toEqual({ over: false });
    expect(seatCheckOf({ state: licensed(null), members: 999, overSince: undefined, now })).toEqual({ over: false });
    const trial = { kind: 'trial' as const, endsAt: now, daysLeft: 3 };
    expect(seatCheckOf({ state: trial, members: 999, overSince: undefined, now })).toEqual({ over: false });
  });
  it('超えた日から猶予のあいだは取り込みを続け、過ぎたら止める', () => {
    const first = seatCheckOf({ state: licensed(10), members: 11, overSince: undefined, now });
    expect(first).toMatchObject({ over: true, seats: 10, members: 11, stopped: false });
    expect(ingestionAllowed(licensed(10), first)).toBe(true);
    const since = new Date(now.getTime() - (SEAT_GRACE_DAYS - 0.5) * DAY).toISOString();
    expect(seatCheckOf({ state: licensed(10), members: 11, overSince: since, now })).toMatchObject({ stopped: false });
    const old = new Date(now.getTime() - SEAT_GRACE_DAYS * DAY).toISOString();
    const late = seatCheckOf({ state: licensed(10), members: 11, overSince: old, now });
    expect(late).toMatchObject({ over: true, stopped: true });
    expect(ingestionAllowed(licensed(10), late)).toBe(false);
  });
  it('人数が戻るか上の段階のキーなら解ける', () => {
    const old = new Date(now.getTime() - 30 * DAY).toISOString();
    expect(seatCheckOf({ state: licensed(10), members: 9, overSince: old, now })).toEqual({ over: false });
    expect(seatCheckOf({ state: licensed(50), members: 11, overSince: old, now })).toEqual({ over: false });
  });
  it('覚えた日時がおかしいときは今日を最初の日とする', () => {
    for (const bad of ['x', new Date(now.getTime() + DAY).toISOString()]) {
      expect(seatCheckOf({ state: licensed(10), members: 11, overSince: bad, now })).toMatchObject({ stopped: false, since: now });
    }
  });
});
