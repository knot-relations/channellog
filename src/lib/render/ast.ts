// 本文の中間表現。サーバーで Slack の書式（mrkdwn / rich_text）から作り、
// 画面ではこれを React の要素として組み立てる。**HTML の文字列は作らない**（docs/spec.md §8）。

export type Emoji =
  | { kind: 'unicode'; name: string; char: string }
  | { kind: 'custom'; name: string; src: string }
  | { kind: 'unknown'; name: string };

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b' | 'i' | 's'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'user'; id: string; name: string }
  | { t: 'channel'; id: string; name: string; visible: boolean }
  | { t: 'special'; v: string } // @here @channel @everyone
  | { t: 'emoji'; e: Emoji }
  | { t: 'br' };

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'pre'; v: string }
  | { t: 'quote'; c: Block[] }
  | { t: 'list'; ordered: boolean; indent: number; offset: number; items: Inline[][] };

export type Resolver = {
  user(id: string): string;
  channel(id: string): { name: string; visible: boolean } | null;
  emoji(name: string, skinTone?: number): Emoji;
  /** ユーザーグループのメンションで名前が分からないときの呼び名（@グループ など。見る人の言語） */
  group?: string;
};

// http / https / mailto だけをリンクにする（javascript: などを通さない）
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') return u.toString();
  } catch {
    // 形が崩れている
  }
  return null;
}

export function unescapeSlack(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
