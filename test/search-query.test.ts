import { describe, expect, it } from 'vitest';
import { parseSearchQuery } from '../src/lib/searchQuery';
import { dateToTs, isTs, tsToDate } from '../src/lib/ts';

describe('検索の書き方（docs/spec.md §8）', () => {
  it('絞り込みと語を分ける', () => {
    expect(parseSearchQuery('請求書 in:#sales-ops from:@yamada after:2026-01-01 "見積 書"')).toEqual({
      terms: ['請求書', '見積 書'],
      channels: ['sales-ops'],
      users: ['yamada'],
      after: '2026-01-01',
      before: null,
      on: null,
    });
  });
  it('日付の形でなければ普通の語として扱う', () => {
    expect(parseSearchQuery('on:きのう').terms).toEqual(['on:きのう']);
  });
});

describe('ts', () => {
  it('日時と行き来できる', () => {
    expect(tsToDate('1700000000.123456').toISOString()).toBe('2023-11-14T22:13:20.123Z');
    expect(dateToTs(new Date('2023-11-14T22:13:20.123Z'))).toBe('1700000000.123000');
  });
  it('形を確かめる', () => {
    expect(isTs('1700000000.123456')).toBe(true);
    expect(isTs('1; drop table')).toBe(false);
    expect(isTs(undefined)).toBe(false);
  });
});
