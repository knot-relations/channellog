import { describe, expect, it } from 'vitest';
import type { Emoji, Resolver } from '../src/lib/render/ast';
import { safeHref } from '../src/lib/render/ast';
import { makeEmojiResolver } from '../src/lib/render/emojiData';
import { parseInline, parseMrkdwn } from '../src/lib/render/mrkdwn';
import { parseRichText, richTextFromBlocks } from '../src/lib/render/richText';

const emoji = makeEmojiResolver(new Map([
  ['partyparrot', { alias_for: null, storage_path: 'emoji/partyparrot' }],
  ['parrot', { alias_for: 'partyparrot', storage_path: null }],
]));

const r: Resolver = {
  user: (id) => ({ U1: '山田' } as Record<string, string>)[id] ?? id,
  channel: (id) => (id === 'C1' ? { name: 'general', visible: true }
    : id === 'G9' ? { name: '非公開チャンネル', visible: false } : null),
  emoji: (name, tone) => emoji(name, tone),
};

describe('mrkdwn', () => {
  it('太字・斜体・取り消し線・コード', () => {
    expect(parseInline('*太字* と _斜体_ と ~消し~ と `x*y`', r)).toEqual([
      { t: 'b', c: [{ t: 'text', v: '太字' }] },
      { t: 'text', v: ' と ' },
      { t: 'i', c: [{ t: 'text', v: '斜体' }] },
      { t: 'text', v: ' と ' },
      { t: 's', c: [{ t: 'text', v: '消し' }] },
      { t: 'text', v: ' と ' },
      { t: 'code', v: 'x*y' },
    ]);
  });

  it('英単語の中の記号は書式にしない', () => {
    expect(parseInline('snake_case_name と 2*3*4', r)).toEqual([{ t: 'text', v: 'snake_case_name と 2*3*4' }]);
  });

  it('メンション・チャンネル・リンク・特別なメンション', () => {
    const nodes = parseInline('<@U1> <#C1|general> <https://example.com|例> <!here>', r);
    expect(nodes).toContainEqual({ t: 'user', id: 'U1', name: '山田' });
    expect(nodes).toContainEqual({ t: 'channel', id: 'C1', name: 'general', visible: true });
    expect(nodes).toContainEqual({ t: 'link', href: 'https://example.com/', c: [{ t: 'text', v: '例' }] });
    expect(nodes).toContainEqual({ t: 'special', v: '@here' });
  });

  it('見えないチャンネルの名前は出さない', () => {
    const nodes = parseInline('<#G9|秘密の名前>', r);
    expect(nodes).toEqual([{ t: 'channel', id: 'G9', name: '非公開チャンネル', visible: false }]);
  });

  it('javascript: はリンクにしない', () => {
    expect(parseInline('<javascript:alert(1)|押して>', r)).toEqual([{ t: 'text', v: '押して' }]);
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,x')).toBeNull();
  });

  it('&amp; &lt; &gt; を戻す（HTML として読ませない）', () => {
    expect(parseInline('a &lt;b&gt; &amp; c', r)).toEqual([{ t: 'text', v: 'a <b> & c' }]);
  });

  it('絵文字（標準・カスタム・別名・肌の色・知らないもの）', () => {
    const nodes = parseInline(':+1: :thumbsup::skin-tone-3: :partyparrot: :parrot: :nanika:', r);
    const emojis = nodes.filter((n) => n.t === 'emoji').map((n) => (n as { e: Emoji }).e);
    expect(emojis[0]).toEqual({ kind: 'unicode', name: '+1', char: '👍' });
    expect(emojis[1]).toMatchObject({ kind: 'unicode', char: '👍🏼' });
    expect(emojis[2]).toEqual({ kind: 'custom', name: 'partyparrot', src: '/api/emoji/partyparrot' });
    expect(emojis[3]).toEqual({ kind: 'custom', name: 'parrot', src: '/api/emoji/partyparrot' });
    expect(nodes[nodes.length - 1]).toEqual({ t: 'text', v: ' :nanika:' });
  });

  it('コードブロックと引用', () => {
    const blocks = parseMrkdwn('前\n```\nconst a = 1;\n```\n&gt; 引用\n後', r);
    expect(blocks).toEqual([
      { t: 'p', c: [{ t: 'text', v: '前' }] },
      { t: 'pre', v: 'const a = 1;\n' },
      { t: 'quote', c: [{ t: 'p', c: [{ t: 'text', v: '引用' }] }] },
      { t: 'p', c: [{ t: 'text', v: '後' }] },
    ]);
  });
});

describe('rich_text', () => {
  it('書式・リンク・メンション・箇条書き・コードブロック', () => {
    const blocks = parseRichText({
      type: 'rich_text',
      elements: [
        {
          type: 'rich_text_section',
          elements: [
            { type: 'text', text: '太字', style: { bold: true } },
            { type: 'text', text: ' と ' },
            { type: 'user', user_id: 'U1' },
            { type: 'link', url: 'https://example.com', text: 'リンク' },
            { type: 'emoji', name: 'tada', unicode: '1f389' },
          ],
        },
        {
          type: 'rich_text_list', style: 'ordered', indent: 0,
          elements: [
            { type: 'rich_text_section', elements: [{ type: 'text', text: '一' }] },
            { type: 'rich_text_section', elements: [{ type: 'text', text: '二' }] },
          ],
        },
        { type: 'rich_text_preformatted', elements: [{ type: 'text', text: 'code' }] },
      ],
    }, r);
    expect(blocks[0]).toEqual({
      t: 'p',
      c: [
        { t: 'b', c: [{ t: 'text', v: '太字' }] },
        { t: 'text', v: ' と ' },
        { t: 'user', id: 'U1', name: '山田' },
        { t: 'link', href: 'https://example.com/', c: [{ t: 'text', v: 'リンク' }] },
        { t: 'emoji', e: { kind: 'unicode', name: 'tada', char: '🎉' } },
      ],
    });
    expect(blocks[1]).toEqual({
      t: 'list', ordered: true, indent: 0, offset: 0,
      items: [[{ t: 'text', v: '一' }], [{ t: 'text', v: '二' }]],
    });
    expect(blocks[2]).toEqual({ t: 'pre', v: 'code' });
  });

  it('rich_text が無ければ null（mrkdwn で読む）', () => {
    expect(richTextFromBlocks([{ type: 'section' }], r)).toBeNull();
    expect(richTextFromBlocks(undefined, r)).toBeNull();
  });
});
