import type { Block, Emoji, Inline } from '@/lib/render/ast';

// 本文を React の要素として組み立てる。**HTML の文字列を埋め込まない**（docs/spec.md §8）。

export function EmojiView({ e, big = false }: { e: Emoji; big?: boolean }) {
  if (e.kind === 'custom') {
    return (
      <img className={big ? 'emoji emoji-big' : 'emoji'} src={e.src} alt={`:${e.name}:`} title={`:${e.name}:`} loading="lazy" />
    );
  }
  if (e.kind === 'unicode') {
    return <span className={big ? 'emoji-char emoji-big' : 'emoji-char'} title={`:${e.name}:`}>{e.char}</span>;
  }
  return <>{`:${e.name}:`}</>;
}

function InlineView({ n, channelHref }: { n: Inline; channelHref: (id: string) => string }) {
  switch (n.t) {
    case 'text': return <>{n.v}</>;
    case 'br': return <br />;
    case 'b': return <strong><Inlines c={n.c} channelHref={channelHref} /></strong>;
    case 'i': return <em><Inlines c={n.c} channelHref={channelHref} /></em>;
    case 's': return <s><Inlines c={n.c} channelHref={channelHref} /></s>;
    case 'code': return <code className="code-inline">{n.v}</code>;
    case 'link':
      return (
        <a href={n.href} target="_blank" rel="noopener noreferrer nofollow">
          <Inlines c={n.c} channelHref={channelHref} />
        </a>
      );
    case 'user': return <span className="mention">@{n.name}</span>;
    case 'channel':
      return n.visible
        ? <a className="mention" href={channelHref(n.id)}>#{n.name}</a>
        : <span className="mention mention-muted">#{n.name}</span>;
    case 'special': return <span className="mention mention-special">{n.v}</span>;
    case 'emoji': return <EmojiView e={n.e} />;
  }
}

function Inlines({ c, channelHref }: { c: Inline[]; channelHref: (id: string) => string }) {
  return <>{c.map((n, i) => <InlineView key={i} n={n} channelHref={channelHref} />)}</>;
}

// 絵文字だけのメッセージは大きく出す（Slack と同じ）
function onlyEmoji(blocks: Block[]): boolean {
  if (blocks.length !== 1 || blocks[0].t !== 'p') return false;
  const c = blocks[0].c.filter((n) => !(n.t === 'text' && !n.v.trim()));
  return c.length > 0 && c.length <= 23 && c.every((n) => n.t === 'emoji');
}

export function Rich({ blocks }: { blocks: Block[] }) {
  const channelHref = (id: string) => `/c/${id}`;
  if (onlyEmoji(blocks)) {
    const c = (blocks[0] as { c: Inline[] }).c;
    return (
      <div className="rich">
        <p>{c.map((n, i) => (n.t === 'emoji' ? <EmojiView key={i} e={n.e} big /> : null))}</p>
      </div>
    );
  }
  return (
    <div className="rich">
      {blocks.map((b, i) => <BlockView key={i} b={b} channelHref={channelHref} />)}
    </div>
  );
}

function BlockView({ b, channelHref }: { b: Block; channelHref: (id: string) => string }) {
  switch (b.t) {
    case 'p': return <p><Inlines c={b.c} channelHref={channelHref} /></p>;
    case 'pre': return <pre className="code-block">{b.v}</pre>;
    case 'quote':
      return <blockquote>{b.c.map((x, i) => <BlockView key={i} b={x} channelHref={channelHref} />)}</blockquote>;
    case 'list': {
      const items = b.items.map((it, i) => <li key={i}><Inlines c={it} channelHref={channelHref} /></li>);
      const style = { marginLeft: `${b.indent * 1.5}em` };
      return b.ordered
        ? <ol style={style} start={b.offset + 1}>{items}</ol>
        : <ul style={style}>{items}</ul>;
    }
  }
}
