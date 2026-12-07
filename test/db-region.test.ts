import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appRegionOf, dbRegionOf, regionMismatch } from '../src/lib/dbProvider';

describe('DB の地域（ホスト名から読む）', () => {
  it('Neon', () => {
    expect(dbRegionOf('postgres://u:p@ep-cool-name-123456-pooler.ap-southeast-1.aws.neon.tech/db?sslmode=require')).toBe('ap-southeast-1');
    expect(dbRegionOf('postgres://u:p@ep-cool-name-123456.c-2.us-east-1.aws.neon.tech/db')).toBe('us-east-1');
    expect(dbRegionOf('postgres://u:p@ep-x.eastus2.azure.neon.tech/db')).toBe('eastus2');
  });
  it('分からないときは null（知らせない）', () => {
    expect(dbRegionOf('postgres://u:p@localhost/db')).toBeNull();
    expect(dbRegionOf('not a url')).toBeNull();
  });
});

describe('アプリと DB の地域のずれ', () => {
  const sg = 'postgres://u:p@ep-x-pooler.ap-southeast-1.aws.neon.tech/db';
  const us = 'postgres://u:p@ep-x-pooler.us-east-1.aws.neon.tech/db';
  it('関数の地域を AWS の地域名にする', () => {
    expect(appRegionOf('iad1')).toBe('us-east-1');
    expect(appRegionOf('sin1')).toBe('ap-southeast-1');
    expect(appRegionOf(undefined)).toBeNull();
    expect(appRegionOf('xyz1')).toBeNull();
  });
  it('同じ地域なら知らせない（最初の設定のまま＝どちらも Washington, D.C.）', () => {
    expect(regionMismatch(us, 'iad1')).toBeNull();
    expect(regionMismatch(sg, 'sin1')).toBeNull();
  });
  it('違えば、DB と同じ場所の Vercel の地域を勧める', () => {
    expect(regionMismatch(sg, 'iad1')).toEqual({ app: 'us-east-1', db: 'ap-southeast-1', suggest: 'sin1' });
    expect(regionMismatch(us, 'sin1')).toEqual({ app: 'ap-southeast-1', db: 'us-east-1', suggest: 'iad1' });
  });
  it('どちらかが分からなければ知らせない', () => {
    expect(regionMismatch(sg, undefined)).toBeNull();
    expect(regionMismatch('postgres://u:p@localhost/db', 'iad1')).toBeNull();
  });
  it('関数の地域は vercel.json で固定しない（世界のどこでも、最初の設定のままで近くなる）', () => {
    const v = JSON.parse(readFileSync('vercel.json', 'utf8'));
    expect(v.regions).toBeUndefined();
  });
});
