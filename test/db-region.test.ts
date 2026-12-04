import { describe, expect, it } from 'vitest';
import { dbRegionOf, farDbRegion } from '../src/lib/dbProvider';

describe('DB の地域（ホスト名から読む）', () => {
  it('Neon', () => {
    expect(dbRegionOf('postgres://u:p@ep-cool-name-123456-pooler.ap-southeast-1.aws.neon.tech/db?sslmode=require')).toBe('ap-southeast-1');
    expect(dbRegionOf('postgres://u:p@ep-cool-name-123456.c-2.us-east-1.aws.neon.tech/db')).toBe('us-east-1');
    expect(dbRegionOf('postgres://u:p@ep-x.eastus2.azure.neon.tech/db')).toBe('eastus2');
  });
  it('Supabase の pooler', () => {
    expect(dbRegionOf('postgres://u.ref:p@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres')).toBe('ap-northeast-1');
    expect(dbRegionOf('postgres://u.ref:p@aws-1-us-east-1.pooler.supabase.com:5432/postgres')).toBe('us-east-1');
  });
  it('分からないときは null（知らせない）', () => {
    expect(dbRegionOf('postgres://u:p@db.abcdef.supabase.co:5432/postgres')).toBeNull();
    expect(dbRegionOf('postgres://u:p@localhost/db')).toBeNull();
    expect(dbRegionOf('not a url')).toBeNull();
  });
  it('シンガポール以外だけを知らせる', () => {
    expect(farDbRegion('postgres://u:p@ep-x-pooler.ap-southeast-1.aws.neon.tech/db')).toBeNull();
    expect(farDbRegion('postgres://u:p@ep-x-pooler.us-east-1.aws.neon.tech/db')).toBe('us-east-1');
    expect(farDbRegion('postgres://u:p@localhost/db')).toBeNull();
  });
});
