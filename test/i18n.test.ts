import { describe, expect, it } from 'vitest';
import { dayStartIn, fill, isTimeZone, langFromAcceptLanguage, notifyLangOf, pick } from '../src/lib/lang';
import { en } from '../src/lib/messages/en';
import { ja } from '../src/lib/messages/ja';

// 画面の言語（docs/spec.md §8-2）

function shape(v: unknown, path = ''): string[] {
  if (typeof v === 'function') return [`${path}()${v.length}`];
  if (Array.isArray(v)) return [`${path}[${v.length}]`];
  if (v && typeof v === 'object') return Object.keys(v).sort().flatMap((k) => shape((v as Record<string, unknown>)[k], `${path}.${k}`));
  return [`${path}:${typeof v}`];
}
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('文言の辞書', () => {
  it('日本語と英語でキー・形がそろっている', () => {
    expect(shape(en)).toEqual(shape(ja));
  });
  it('ブラウザに渡す ui は文字だけで、{n} などの穴が同じ', () => {
    for (const [k, v] of Object.entries(ja.ui)) {
      expect(typeof v).toBe('string');
      expect(holes(en.ui[k as keyof typeof en.ui]), k).toEqual(holes(v));
    }
  });
  it('関数の文言は、どちらの言語でも渡した値を入れる', () => {
    expect(en.alerts.seatsOver(12, 10, '2026-12-31')).toContain('12');
    expect(ja.alerts.seatsOver(12, 10, '2026-12-31')).toContain('2026-12-31');
    expect(en.admin.nMembers(1)).toBe('1 member');
    expect(en.admin.nMembers(3)).toBe('3 members');
  });
  it('英語の文言に日本語が混ざっていない（言語の切り替えのリンクを除く）', () => {
    const jp = /[぀-ヿ一-鿿]/;
    const texts = shape(en).length > 0 ? JSON.stringify({ ...en, switchTo: '' }, (_k, v) => (typeof v === 'function' ? String(v) : v)) : '';
    // 関数は本体の文字（テンプレート）で確かめる
    expect(jp.test(texts.replace(/（|）/g, ''))).toBe(false);
  });
});

describe('言語と時間帯の決め方（src/lib/lang.ts）', () => {
  it('Accept-Language の重みの高いほうの日本語・英語', () => {
    expect(langFromAcceptLanguage('ja,en-US;q=0.9')).toBe('ja');
    expect(langFromAcceptLanguage('en-US,en;q=0.9,ja;q=0.8')).toBe('en');
    expect(langFromAcceptLanguage('ja;q=0.5,en;q=0.8')).toBe('en');
    expect(langFromAcceptLanguage('fr-FR,de;q=0.9')).toBe('en');
    expect(langFromAcceptLanguage('fr-FR,ja;q=0.5')).toBe('ja');
    expect(langFromAcceptLanguage(null)).toBe('ja');
    expect(langFromAcceptLanguage('')).toBe('ja');
  });
  it('時間帯の名前だけを受け付ける', () => {
    expect(isTimeZone('Asia/Tokyo')).toBe(true);
    expect(isTimeZone('America/New_York')).toBe(true);
    expect(isTimeZone('Not/AZone')).toBe(false);
    expect(isTimeZone('a; path=/')).toBe(false);
    expect(isTimeZone(undefined)).toBe(false);
  });
  it('その時間帯での日の始まり', () => {
    expect(dayStartIn('2026-01-31', 'Asia/Tokyo').toISOString()).toBe('2026-01-30T15:00:00.000Z');
    expect(dayStartIn('2026-01-31', 'America/New_York').toISOString()).toBe('2026-01-31T05:00:00.000Z');
    expect(dayStartIn('2026-07-01', 'Europe/London').toISOString()).toBe('2026-06-30T23:00:00.000Z');
  });
  it('穴埋めと、辞書の引き方', () => {
    expect(fill('{n} replies', { n: 3 })).toBe('3 replies');
    expect(pick({ a: 'x' }, 'a')).toBe('x');
    expect(pick({ a: 'x' }, 'toString')).toBeUndefined();
    expect(pick({ a: 'x' }, undefined)).toBeUndefined();
  });
  it('Slack への通知の言語は、選ぶ前の設定では日本語', () => {
    expect(notifyLangOf({})).toBe('ja');
    expect(notifyLangOf({ notify_lang: 'en' })).toBe('en');
    expect(notifyLangOf({ notify_lang: 'xx' })).toBe('ja');
  });
});
