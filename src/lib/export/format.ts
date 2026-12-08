import type { Block, Inline } from '../render/ast';

// 書き出しの形を作る部分（DB に触らない）。docs/product-spec.md §10-1

const TZ = 'Asia/Tokyo';

// 本文の中間表現を、ただの文字にする（メンションは @名前、チャンネルは #名前、リンクは「文字 (URL)」）
function inlineText(c: Inline[]): string {
  return c.map((x) => {
    switch (x.t) {
      case 'text': return x.v;
      case 'b': case 'i': case 's': return inlineText(x.c);
      case 'code': return x.v;
      case 'link': {
        const label = inlineText(x.c);
        return !label || label === x.href || label === x.href.replace(/^mailto:/, '') ? x.href : `${label} (${x.href})`;
      }
      case 'user': return `@${x.name}`;
      case 'channel': return `#${x.name}`;
      case 'special': return `@${x.v}`;
      case 'emoji': return x.e.kind === 'unicode' ? x.e.char : `:${x.e.name}:`;
      case 'br': return '\n';
    }
  }).join('');
}

export function plainText(blocks: Block[]): string {
  return blocks.map((b): string => {
    switch (b.t) {
      case 'p': return inlineText(b.c);
      case 'pre': return b.v;
      case 'quote': return plainText(b.c).split('\n').map((l) => `> ${l}`).join('\n');
      case 'list': return b.items.map((it, i) => `${'  '.repeat(b.indent)}${b.ordered ? `${b.offset + i + 1}.` : '•'} ${inlineText(it)}`).join('\n');
    }
  }).join('\n');
}

// Slack の ts（"1700000000.000200"）から日時
export function tsDate(ts: string): Date {
  return new Date(Math.floor(Number(ts) * 1000));
}

// 日本時間（tz を渡せばその時間帯）の「2026/12/05 11:25:03」
export function jstDateTime(d: Date, tz: string = TZ): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

// 日本時間の「2026-12-05」（Slack の書き出しの、日ごとのファイルの名前）
export function jstDay(d: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(d);
}

// Excel で式として動かないようにする（=・+・-・@ で始まる値の前に ' を付ける）
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function csvRow(cells: string[]): string {
  return cells.map(csvCell).join(',') + '\r\n';
}

// Excel が UTF-8 と分かるように、先頭に BOM を付ける
export const CSV_BOM = '﻿';

// zip の中のファイル・フォルダの名前。使えない文字を _ にし、同じ名前が重なったら ID を付ける
export function safeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const s = name.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').replace(/^\.+/, '_').trim().slice(0, 80);
  return s || '_';
}

export function uniqueNames(channels: { id: string; name: string }[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const c of channels) {
    const n = safeName(c.name).toLowerCase();
    count.set(n, (count.get(n) ?? 0) + 1);
  }
  return new Map(channels.map((c) => {
    const n = safeName(c.name);
    return [c.id, (count.get(n.toLowerCase()) ?? 0) > 1 ? `${n}_${c.id}` : n];
  }));
}
