'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Fmt } from '@/lib/lang';
import type { UiText } from '@/lib/messages';
import type { MessagePage, ViewMessage } from '@/lib/viewTypes';
import { dayKey, dayLabel } from './format';
import { isCompact, MessageView } from './Message';

// メッセージ一覧。スクロールに合わせて前後を読み込む（docs/spec.md §8）。
// JavaScript が動かなくても、最初の 50 件と「さらに前へ」のリンクは読める。

export function MessageList({
  channelId, initial, highlightTs, t, fmt,
}: {
  channelId: string;
  t: UiText;
  fmt: Fmt;
  initial: MessagePage;
  highlightTs?: string;
}) {
  const [messages, setMessages] = useState<ViewMessage[]>(initial.messages);
  const [hasBefore, setHasBefore] = useState(initial.hasBefore);
  const [hasAfter, setHasAfter] = useState(initial.hasAfter);
  const [loading, setLoading] = useState<'before' | 'after' | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const topSentinel = useRef<HTMLDivElement>(null);
  const bottomSentinel = useRef<HTMLDivElement>(null);
  const keepFromBottom = useRef<number | null>(null);

  // 最初の位置：リンクで開いたらそのメッセージ、そうでなければいちばん下
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const target = highlightTs ? document.getElementById(`m-${highlightTs}`) : null;
    if (target) target.scrollIntoView({ block: 'center' });
    else if (!initial.hasAfter) el.scrollTop = el.scrollHeight;
    // 最初の 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 上に足したときは、見ていた位置を保つ
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && keepFromBottom.current !== null) {
      el.scrollTop = el.scrollHeight - keepFromBottom.current;
      keepFromBottom.current = null;
    }
  }, [messages]);

  const load = useCallback(async (dir: 'before' | 'after') => {
    if (loading) return;
    const edge = dir === 'before' ? messages[0]?.ts : messages[messages.length - 1]?.ts;
    if (!edge) return;
    setLoading(dir);
    try {
      const res = await fetch(`/api/channels/${channelId}/messages?${dir}=${edge}`);
      if (!res.ok) return;
      const page = (await res.json()) as MessagePage;
      if (dir === 'before') {
        const el = scroller.current;
        if (el) keepFromBottom.current = el.scrollHeight - el.scrollTop;
        setMessages((cur) => [...page.messages, ...cur]);
        setHasBefore(page.hasBefore);
      } else {
        setMessages((cur) => [...cur, ...page.messages]);
        setHasAfter(page.hasAfter);
      }
    } finally {
      setLoading(null);
    }
  }, [channelId, loading, messages]);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        if (e.target === topSentinel.current && hasBefore) load('before');
        if (e.target === bottomSentinel.current && hasAfter) load('after');
      }
    }, { root, rootMargin: '400px 0px' });
    if (topSentinel.current) io.observe(topSentinel.current);
    if (bottomSentinel.current) io.observe(bottomSentinel.current);
    return () => io.disconnect();
  }, [hasBefore, hasAfter, load]);

  return (
    <div className="msglist" ref={scroller}>
      <div ref={topSentinel} />
      {hasBefore ? (
        <div className="msglist-edge">
          {loading === 'before' ? t.loading : (
            <a href={`/c/${channelId}?before=${messages[0]?.ts ?? ''}`}>{t.loadEarlier}</a>
          )}
        </div>
      ) : (
        <div className="msglist-edge msglist-start">{t.channelStart}</div>
      )}

      {messages.length === 0 && <p className="empty">{t.noMessages}</p>}

      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const newDay = !prev || dayKey(prev.postedAt, fmt) !== dayKey(m.postedAt, fmt);
        return (
          <div key={m.ts}>
            {newDay && (
              <div className="day-divider"><span>{dayLabel(m.postedAt, fmt)}</span></div>
            )}
            <MessageView
              m={m}
              channelId={channelId}
              t={t}
              fmt={fmt}
              compact={!newDay && isCompact(prev, m)}
              highlight={m.ts === highlightTs}
            />
          </div>
        );
      })}

      {hasAfter && (
        <div className="msglist-edge">
          {loading === 'after' ? t.loading : (
            <a href={`/c/${channelId}?after=${messages[messages.length - 1]?.ts ?? ''}`}>{t.loadLater}</a>
          )}
        </div>
      )}
      <div ref={bottomSentinel} />
    </div>
  );
}
