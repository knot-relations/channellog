// 画面の言語（日本語・英語）と時間帯の決め方。サーバーとブラウザのどちらからも使う（server-only にしない）。
// 決め方（docs/spec.md §8-1）：
// - 言語は、本人が画面の下で選んだもの（クッキー）→ ブラウザの言語（Accept-Language）の順
// - 時間帯は、ブラウザの時間帯（クッキー。ブラウザが自分で入れる）→ 日本時間
// - Slack への通知は見る人が決まらないので、設定をした人の画面の言語（設定の notify_lang。設定のときに決まる）

export type Lang = 'ja' | 'en';

export const LANG_COOKIE = 'cl_lang';
export const TZ_COOKIE = 'cl_tz';
export const DEFAULT_TZ = 'Asia/Tokyo';

export function isLang(v: unknown): v is Lang {
  return v === 'ja' || v === 'en';
}

/**
 * Accept-Language から言語を決める。日本語と英語のうち、先に（重みの高い順で）出てくるほう。
 * どちらも無ければ英語（日本語以外を使う人には英語のほうが読める）。ヘッダーが無ければ日本語
 */
export function langFromAcceptLanguage(header: string | null | undefined): Lang {
  if (!header) return 'ja';
  const tags = header
    .split(',')
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { tag: tag.toLowerCase(), q: q ? Number(q.slice(2)) : 1, i };
    })
    .filter((t) => t.tag && Number.isFinite(t.q) && t.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const t of tags) {
    if (t.tag === 'ja' || t.tag.startsWith('ja-')) return 'ja';
    if (t.tag === 'en' || t.tag.startsWith('en-')) return 'en';
  }
  return 'en';
}

/** 時間帯の名前（Asia/Tokyo など）として使えるか */
export function isTimeZone(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(v)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

/** 日時の表示に使う言語と時間帯 */
export type Fmt = { lang: Lang; tz: string };

export function localeOf(lang: Lang): string {
  return lang === 'en' ? 'en-US' : 'ja-JP';
}

/** 文言の {n} などを埋める（ブラウザで動く部品でも使う） */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** 画面の言語を切り替えるリンク（/api/lang がクッキーに入れて、元の画面へ戻す） */
export function langSwitchHref(to: Lang, back: string): string {
  return `/api/lang?${new URLSearchParams({ to, back })}`;
}

/** その時間帯での、ある日（YYYY-MM-DD）の 0 時 */
export function dayStartIn(day: string, tz: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]),
  );
  const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return new Date(guess - (local - guess));
}

/** 辞書から、URL などから来たキーで文言を引く（toString などの継いだものを拾わない） */
export function pick(r: Record<string, string>, k: string | null | undefined): string | undefined {
  return k && Object.hasOwn(r, k) ? r[k] : undefined;
}

/** Slack への通知の言語（設定をした人の画面の言語。v1.1.0 より前に設定したものは日本語） */
export function notifyLangOf(settings: { notify_lang?: string }): Lang {
  return isLang(settings.notify_lang) ? settings.notify_lang : 'ja';
}
