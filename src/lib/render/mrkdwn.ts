import { type Block, type Inline, type Resolver, safeHref, unescapeSlack } from './ast';

// Slack の mrkdwn（message.text）を中間表現にする。
// https://api.slack.com/reference/surfaces/formatting
// rich_text のブロックが無い古いメッセージやボットの投稿に使う。

// 書式の記号の外側に来てよい文字（英数字の直後・直前では書式にしない。日本語の隣は許す）
const OPEN_BEFORE = String.raw`(?<![A-Za-z0-9])`;
const CLOSE_AFTER = String.raw`(?![A-Za-z0-9])`;

const STYLE: { mark: string; t: 'b' | 'i' | 's' }[] = [
  { mark: '*', t: 'b' },
  { mark: '_', t: 'i' },
  { mark: '~', t: 's' },
];

function styleRegex(mark: string): RegExp {
  const m = '\\' + mark;
  return new RegExp(`${OPEN_BEFORE}${m}(?!\\s)([^${m}\\n]+?)(?<!\\s)${m}${CLOSE_AFTER}`);
}
const STYLE_RE = STYLE.map((s) => ({ ...s, re: styleRegex(s.mark) }));
const ANGLE_RE = /<([^<>\n]+)>/;
const CODE_RE = /`([^`\n]+)`/;
const EMOJI_RE = /:([a-z0-9_+\-']+):(?::skin-tone-([2-6]):)?/;

function angle(inner: string, r: Resolver): Inline {
  const [target, label] = inner.split('|', 2);
  if (target.startsWith('@')) {
    const id = target.slice(1);
    return { t: 'user', id, name: label ? unescapeSlack(label) : r.user(id) };
  }
  if (target.startsWith('#')) {
    const id = target.slice(1);
    const c = r.channel(id);
    return { t: 'channel', id, name: c?.name ?? (label ? unescapeSlack(label) : id), visible: !!c?.visible };
  }
  if (target.startsWith('!')) {
    const word = target.slice(1).split('^')[0];
    if (word.startsWith('subteam')) return { t: 'special', v: label ? unescapeSlack(label) : r.group ?? '@group' };
    if (word.startsWith('date')) return { t: 'text', v: label ? unescapeSlack(label) : '' };
    return { t: 'special', v: `@${word}` };
  }
  const href = safeHref(unescapeSlack(target));
  const text = unescapeSlack(label ?? target.replace(/^mailto:/, ''));
  if (!href) return { t: 'text', v: text };
  return { t: 'link', href, c: [{ t: 'text', v: text }] };
}

export function parseInline(src: string, r: Resolver): Inline[] {
  const out: Inline[] = [];
  let rest = src;
  while (rest.length > 0) {
    // いちばん手前で始まるものを選ぶ
    let best: { index: number; len: number; node: Inline } | null = null;
    const consider = (index: number, len: number, make: () => Inline) => {
      if (index >= 0 && (!best || index < best.index)) best = { index, len, node: make() };
    };

    const code = CODE_RE.exec(rest);
    if (code) consider(code.index, code[0].length, () => ({ t: 'code', v: unescapeSlack(code[1]) }));
    const ang = ANGLE_RE.exec(rest);
    if (ang) consider(ang.index, ang[0].length, () => angle(ang[1], r));
    const emo = EMOJI_RE.exec(rest);
    if (emo) {
      consider(emo.index, emo[0].length, () => ({
        t: 'emoji', e: r.emoji(emo[1], emo[2] ? Number(emo[2]) : undefined),
      }));
    }
    for (const s of STYLE_RE) {
      const m = s.re.exec(rest);
      if (m) consider(m.index, m[0].length, () => ({ t: s.t, c: parseInline(m[1], r) }));
    }

    const b = best as { index: number; len: number; node: Inline } | null;
    if (!b) {
      pushText(out, unescapeSlack(rest));
      break;
    }
    if (b.index > 0) pushText(out, unescapeSlack(rest.slice(0, b.index)));
    // 知らない絵文字は書いたままの文字にする
    if (b.node.t === 'emoji' && b.node.e.kind === 'unknown') pushText(out, rest.substr(b.index, b.len));
    else out.push(b.node);
    rest = rest.slice(b.index + b.len);
  }
  return out;
}

function pushText(out: Inline[], v: string) {
  if (!v) return;
  const parts = v.split('\n');
  parts.forEach((p, i) => {
    if (i > 0) out.push({ t: 'br' });
    if (!p) return;
    const last = out[out.length - 1];
    if (last && last.t === 'text') last.v += p;
    else out.push({ t: 'text', v: p });
  });
}

function paragraphs(text: string, r: Resolver): Block[] {
  const blocks: Block[] = [];
  const lines = text.split('\n');
  let quote: string[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join('\n'), r) });
    para = [];
  };
  const flushQuote = () => {
    if (quote.length) blocks.push({ t: 'quote', c: paragraphs(quote.join('\n'), r) });
    quote = [];
  };
  for (const line of lines) {
    const q = /^&gt;\s?(.*)$/.exec(line);
    if (q) {
      flushPara();
      quote.push(q[1]);
    } else {
      flushQuote();
      para.push(line);
    }
  }
  flushPara();
  flushQuote();
  return blocks;
}

export function parseMrkdwn(text: string, r: Resolver): Block[] {
  const blocks: Block[] = [];
  const re = /```([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const before = text.slice(last, m.index).replace(/\n$/, '');
    if (before) blocks.push(...paragraphs(before, r));
    blocks.push({ t: 'pre', v: unescapeSlack(m[1].replace(/^\n/, '')) });
    last = m.index + m[0].length;
  }
  const tail = text.slice(last).replace(/^\n/, '');
  if (tail) blocks.push(...paragraphs(tail, r));
  return blocks;
}
