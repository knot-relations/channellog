import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { redact } from '../src/lib/redact';
import { isAllowedPath } from '../src/lib/storagePaths';
import { APP_VERSION } from '../src/lib/version';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('鍵を伏せる（エラーの記録・診断情報）', () => {
  it('Slack のトークン・Bearer・Stripe・Blob・DB の接続先・Webhook・ライセンスキー・PEM', () => {
    const raw = [
      'token xoxb-1234-5678-abcdEFGH and xoxp-1-2-3',
      'authorization: Bearer abc.def-ghi',
      'sk_live_abc123 whsec_xyz',
      'vercel_blob_rw_ABC_def',
      'postgres://user:pass@ep-x.neon.tech/db?sslmode=require',
      'https://hooks.slack.com/services/T0/B0/xyz',
      'CA1.eyJ0ZWFtIjoiVDAifQ.c2ln',
      `-----BEGIN ${'PRIVATE'} KEY-----\nMC4CAQAw\n-----END ${'PRIVATE'} KEY-----`,
    ].join('\n');
    const out = redact(raw);
    for (const secret of ['1234-5678', 'abc.def-ghi', 'sk_live_abc123', 'whsec_xyz', 'rw_ABC', 'user:pass', 'B0/xyz', 'eyJ0ZWFt', 'MC4CAQAw']) {
      expect(out).not.toContain(secret);
    }
  });
  it('長すぎるものは切る', () => {
    expect(redact('a'.repeat(5000), 100)).toHaveLength(101);
  });
  it('ふつうのエラーの文はそのまま', () => {
    expect(redact('not_in_channel')).toBe('not_in_channel');
  });
});

describe('自己診断と診断情報', () => {
  it('版は package.json と揃っている', () => {
    expect(JSON.parse(read('package.json')).version).toBe(APP_VERSION);
  });
  it('自己診断で使うファイル置き場のパスは、決まった形だけ', () => {
    expect(isAllowedPath('diagnostics/selftest-1796431672211')).toBe(true);
    expect(isAllowedPath('diagnostics/other')).toBe(false);
  });
  it('診断情報に、メッセージの本文・人やチャンネルの名前を入れない', () => {
    const src = read('src/lib/diagnostics.ts');
    expect(src).not.toMatch(/\bc\.name\b|real_name|display_name|from messages|\bm\.text\b/);
  });
  it('問い合わせは、管理者が「送る」を押したときだけ送る（送り先を呼ぶのは support.ts だけ）', () => {
    const page = read('src/app/(app)/admin/support/page.tsx');
    expect(page).toMatch(/'use server'/);
    expect(page).toMatch(/viewer\.isAdmin/);
    const callers = ['src/lib/diagnostics.ts', 'src/lib/appErrors.ts', 'src/instrumentation.ts', 'src/lib/cron.ts']
      .filter((p) => read(p).includes('SUPPORT_ENDPOINT') || read(p).includes('chat-archive/support'));
    expect(callers).toEqual([]);
  });
});
