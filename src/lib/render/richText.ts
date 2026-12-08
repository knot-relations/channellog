import { type Block, type Inline, type Resolver, safeHref } from './ast';

// Slack の rich_text ブロックを中間表現にする。
// 今の Slack のアプリで書いたメッセージはこちらに正確な書式が入っている。
// https://api.slack.com/reference/block-kit/blocks#rich_text

type Style = { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean };
type El = Record<string, any>;

function styled(node: Inline, style?: Style): Inline {
  if (!style) return node;
  let n = node;
  if (style.code && n.t === 'text') n = { t: 'code', v: n.v };
  if (style.strike) n = { t: 's', c: [n] };
  if (style.italic) n = { t: 'i', c: [n] };
  if (style.bold) n = { t: 'b', c: [n] };
  return n;
}

function textNodes(v: string, style?: Style): Inline[] {
  const out: Inline[] = [];
  v.split('\n').forEach((part, i) => {
    if (i > 0) out.push({ t: 'br' });
    if (part) out.push(styled({ t: 'text', v: part }, style));
  });
  return out;
}

function inlineEls(els: El[] | undefined, r: Resolver): Inline[] {
  const out: Inline[] = [];
  for (const el of els ?? []) {
    switch (el.type) {
      case 'text':
        out.push(...textNodes(String(el.text ?? ''), el.style));
        break;
      case 'link': {
        const href = safeHref(String(el.url ?? ''));
        const label = String(el.text || el.url || '');
        out.push(href
          ? styled({ t: 'link', href, c: [{ t: 'text', v: label }] }, el.style)
          : { t: 'text', v: label });
        break;
      }
      case 'user':
        out.push({ t: 'user', id: el.user_id, name: r.user(el.user_id) });
        break;
      case 'channel': {
        const c = r.channel(el.channel_id);
        out.push({ t: 'channel', id: el.channel_id, name: c?.name ?? el.channel_id, visible: !!c?.visible });
        break;
      }
      case 'usergroup':
        out.push({ t: 'special', v: r.group ?? '@group' });
        break;
      case 'broadcast':
        out.push({ t: 'special', v: `@${el.range}` });
        break;
      case 'emoji': {
        const e = r.emoji(el.name, el.skin_tone);
        if (e.kind === 'unknown' && el.unicode) {
          const char = String(el.unicode).split('-').map((h: string) => String.fromCodePoint(parseInt(h, 16))).join('');
          out.push({ t: 'emoji', e: { kind: 'unicode', name: el.name, char } });
        } else if (e.kind === 'unknown') {
          out.push({ t: 'text', v: `:${el.name}:` });
        } else {
          out.push({ t: 'emoji', e });
        }
        break;
      }
      case 'date':
        out.push({ t: 'text', v: String(el.fallback ?? '') });
        break;
      default:
        if (typeof el.text === 'string') out.push(...textNodes(el.text, el.style));
    }
  }
  return out;
}

function trimTrailingBr(c: Inline[]): Inline[] {
  while (c.length && c[c.length - 1].t === 'br') c.pop();
  return c;
}

export function parseRichText(block: El, r: Resolver): Block[] {
  const out: Block[] = [];
  for (const el of block.elements ?? []) {
    switch (el.type) {
      case 'rich_text_section': {
        const c = trimTrailingBr(inlineEls(el.elements, r));
        if (c.length) out.push({ t: 'p', c });
        break;
      }
      case 'rich_text_preformatted':
        out.push({
          t: 'pre',
          v: (el.elements ?? []).map((x: El) => x.text ?? x.url ?? '').join(''),
        });
        break;
      case 'rich_text_quote':
        out.push({ t: 'quote', c: [{ t: 'p', c: trimTrailingBr(inlineEls(el.elements, r)) }] });
        break;
      case 'rich_text_list':
        out.push({
          t: 'list',
          ordered: el.style === 'ordered',
          indent: Number(el.indent ?? 0),
          offset: Number(el.offset ?? 0),
          items: (el.elements ?? []).map((sec: El) => inlineEls(sec.elements, r)),
        });
        break;
    }
  }
  return out;
}

// blocks に rich_text があればそれを、無ければ null（mrkdwn で読む）
export function richTextFromBlocks(blocks: unknown, r: Resolver): Block[] | null {
  if (!Array.isArray(blocks)) return null;
  const rich = blocks.filter((b: El) => b?.type === 'rich_text');
  if (rich.length === 0) return null;
  return rich.flatMap((b) => parseRichText(b as El, r));
}
