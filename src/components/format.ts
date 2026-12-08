import { localeOf, type Fmt } from '@/lib/lang';

// 日時の表示。見る人の言語と時間帯で出す（決め方は src/lib/lang.ts。時間帯が分からなければ日本時間）

export function timeLabel(iso: string, f: Fmt): string {
  return new Intl.DateTimeFormat(localeOf(f.lang), { timeZone: f.tz, hour: f.lang === 'en' ? 'numeric' : '2-digit', minute: '2-digit' })
    .format(new Date(iso));
}

export function dateTimeLabel(iso: string, f: Fmt): string {
  return new Intl.DateTimeFormat(localeOf(f.lang), f.lang === 'en'
    ? { timeZone: f.tz, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { timeZone: f.tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' },
  ).format(new Date(iso));
}

export function dayKey(iso: string, f: Fmt): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: f.tz }).format(new Date(iso)); // YYYY-MM-DD
}

export function dayLabel(iso: string, f: Fmt): string {
  return new Intl.DateTimeFormat(localeOf(f.lang), {
    timeZone: f.tz, year: 'numeric', month: 'long', day: 'numeric', weekday: f.lang === 'en' ? 'long' : 'short',
  }).format(new Date(iso));
}

export function bytesLabel(n: number | null): string {
  if (n === null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
