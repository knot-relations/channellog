import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { csvRow, jstDateTime, jstDay, plainText, safeName, tsDate, uniqueNames } from '../src/lib/export/format';
import { crc32, zipStream, type ZipEntry } from '../src/lib/export/zip';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

async function zipBytes(entries: ZipEntry[]): Promise<Buffer> {
  async function* gen() { yield* entries; }
  return Buffer.from(await new Response(zipStream(gen())).arrayBuffer());
}

describe('zip', () => {
  it('CRC32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('unzip で読める（日本語の名前・圧縮するもの・しないもの）', async () => {
    const big = 'あいうえお,'.repeat(5000);
    const buf = await zipBytes([
      { name: '一般.csv', data: new TextEncoder().encode(big) },
      { name: 'dir/2026-12-05.json', data: new TextEncoder().encode('[]') },
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
    try {
      const file = join(dir, 'a.zip');
      writeFileSync(file, buf);
      execFileSync('python3', ['-c', [
        'import sys, zipfile',
        'z = zipfile.ZipFile(sys.argv[1])',
        'assert z.testzip() is None',
        'print("\\n".join(z.namelist()))',
      ].join('\n'), file]);
      const names = execFileSync('python3', ['-c', 'import sys,zipfile;print("|".join(zipfile.ZipFile(sys.argv[1]).namelist()))', file]).toString().trim();
      expect(names).toBe('一般.csv|dir/2026-12-05.json');
      const got = execFileSync('python3', ['-c', 'import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', file, '一般.csv']).toString();
      expect(got).toBe(big);
      expect(buf.length).toBeLessThan(big.length / 10); // 縮んでいる
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('65535 件を超えても読める（ZIP64 の終わりの記録）', async () => {
    const entries = Array.from({ length: 70000 }, (_, i) => ({ name: `c/${i}.json`, data: new Uint8Array([0x5b, 0x5d]) }));
    const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
    try {
      const file = join(dir, 'a.zip');
      writeFileSync(file, await zipBytes(entries));
      const n = execFileSync('python3', ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(len(z.namelist()), z.read("c/69999.json").decode())', file]).toString().trim();
      expect(n).toBe('70000 []');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('書き出しの形', () => {
  it('本文をただの文字にする', () => {
    expect(plainText([
      { t: 'p', c: [{ t: 'text', v: 'こんにちは ' }, { t: 'user', id: 'U1', name: '山田' }, { t: 'text', v: ' ' }, { t: 'channel', id: 'C1', name: '非公開チャンネル', visible: false }] },
      { t: 'p', c: [{ t: 'link', href: 'https://example.com/', c: [{ t: 'text', v: '例' }] }, { t: 'br' }, { t: 'emoji', e: { kind: 'unicode', name: 'smile', char: '😄' } }, { t: 'emoji', e: { kind: 'custom', name: 'party', src: '/x' } }] },
      { t: 'quote', c: [{ t: 'p', c: [{ t: 'text', v: 'a\nb' }] }] },
      { t: 'list', ordered: true, indent: 0, offset: 0, items: [[{ t: 'text', v: '一' }], [{ t: 'text', v: '二' }]] },
    ])).toBe('こんにちは @山田 #非公開チャンネル\n例 (https://example.com/)\n😄:party:\n> a\n> b\n1. 一\n2. 二');
  });

  it('CSV は引用符で囲み、Excel の式にならないようにする', () => {
    expect(csvRow(['a"b', '=HYPERLINK("x")', '-1', '@x', '改行\nあり'])).toBe('"a""b","\'=HYPERLINK(""x"")","\'-1","\'@x","改行\nあり"\r\n');
  });

  it('日時は日本時間', () => {
    const d = tsDate('1764905400.000200'); // 2025-12-05 03:30:00 UTC
    expect(jstDateTime(d)).toBe('2025/12/05 12:30:00');
    expect(jstDay(tsDate('1764946800.000000'))).toBe('2025-12-06'); // UTC では 12/05 15:00
  });

  it('ファイルの名前に使えない文字を除き、重なったら ID を付ける', () => {
    expect(safeName('a/b\\c:..')).toBe('a_b_c_..');
    expect(safeName('../x')).toBe('__x');
    expect(safeName('')).toBe('_');
    const m = uniqueNames([{ id: 'C1', name: 'Dev' }, { id: 'C2', name: 'dev' }, { id: 'C3', name: '一般' }]);
    expect([...m.values()]).toEqual(['Dev_C1', 'dev_C2', '一般']);
  });
});

describe('書き出しの決まり', () => {
  const route = read('src/app/api/admin/export/route.ts');
  const exp = read('src/lib/export/export.ts');

  it('管理者だけ', () => {
    expect(route).toContain('if (!viewer.isAdmin) return new Response(\'not found\', { status: 404 })');
  });

  it('その人が見られるチャンネルだけ（管理者にも閲覧の特権は無い）', () => {
    expect(exp).toContain('exportableChannelIds(viewerId)');
    // 非公開はメンバーだけ（非表示のチャンネルは入れる）
    const access = read('src/lib/access.ts');
    const fn = access.slice(access.indexOf('export async function exportableChannelIds'));
    expect(fn).toContain('not c.is_private');
    expect(fn).toContain('m.user_id = ${userId}');
    expect(fn).not.toContain('hidden_at');
    expect(exp.match(/from channels/g)).toHaveLength(1);
    expect(exp).toContain('from channels where channel_id in ${s(ids)}');
  });

  it('削除済みのメッセージは入れない', () => {
    const selects = exp.match(/from messages[^`]*/g) ?? [];
    expect(selects.length).toBeGreaterThan(0);
    for (const q of selects) expect(q).toContain('deleted_at is null');
  });

  it('ファイルの中身は入れない', () => {
    expect(exp).not.toMatch(/openObject|storage_path/);
  });
});
