import data from '@emoji-mart/data';
import type { Emoji } from './ast';

// 標準の絵文字。Slack の名前（:+1: :smile: など）は emoji-mart の id と揃っている。

type EmojiMartData = {
  emojis: Record<string, { skins: { native: string }[] }>;
  aliases: Record<string, string>;
};
const d = data as unknown as EmojiMartData;

// Slack にあって emoji-mart で名前が違うもの
const SLACK_ALIASES: Record<string, string> = {
  simple_smile: 'slightly_smiling_face',
  thumbsup: '+1',
  thumbsdown: '-1',
};

export function standardEmoji(name: string, skinTone?: number): Emoji | null {
  const id = d.emojis[name] ? name : (d.aliases[name] ?? SLACK_ALIASES[name]);
  const e = id ? d.emojis[id] : undefined;
  if (!e) return null;
  // Slack の skin-tone-2〜6 が emoji-mart の skins[1〜5]
  const skin = skinTone && skinTone >= 2 ? e.skins[skinTone - 1] : undefined;
  return { kind: 'unicode', name, char: (skin ?? e.skins[0]).native };
}

// カスタム絵文字（別名は元をたどる）と標準の絵文字をまとめて引く
export function makeEmojiResolver(custom: Map<string, { alias_for: string | null; storage_path: string | null }>) {
  return (name: string, skinTone?: number): Emoji => {
    let n = name;
    for (let i = 0; i < 5; i++) {
      const c = custom.get(n);
      if (!c) break;
      if (c.alias_for) { n = c.alias_for; continue; }
      if (c.storage_path) return { kind: 'custom', name, src: `/api/emoji/${encodeURIComponent(n)}` };
      break;
    }
    return standardEmoji(n, skinTone) ?? { kind: 'unknown', name };
  };
}
