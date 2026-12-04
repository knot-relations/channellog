import { MessageView } from '@/components/Message';
import { requireViewer } from '@/lib/auth';
import { search } from '@/lib/search';

// 検索（docs/spec.md §8）。見られるチャンネルの中だけを探す（§6）。

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const viewer = await requireViewer();
  const { q = '', page: pageParam } = await searchParams;
  const page = Math.max(0, Number(pageParam ?? '0') || 0);
  const { hits, hasMore } = q.trim() ? await search(viewer.userId, q, page) : { hits: [], hasMore: false };

  return (
    <div className="search-page">
      <header className="channel-head">
        <div className="channel-title">
          <h1>検索</h1>
          <p className="channel-topic">
            書き方: <code>in:#チャンネル</code> <code>from:@名前</code> <code>on:2026-01-31</code>{' '}
            <code>after:2026-01-01</code> <code>before:2026-02-01</code>
          </p>
        </div>
      </header>
      <div className="search-results">
        {!q.trim() && <p className="empty">左上の検索欄に語を入れてください。</p>}
        {q.trim() && hits.length === 0 && <p className="empty">「{q}」に当てはまるメッセージはありません。</p>}
        {hits.map((h) => (
          <div key={`${h.channelId}:${h.message.ts}`} className="search-hit">
            <a className="search-hit-chan" href={`/c/${h.channelId}?ts=${h.message.ts}`}>#{h.channelName}</a>
            <MessageView m={h.message} channelId={h.channelId} inThread />
          </div>
        ))}
        <nav className="pager">
          {page > 0 && <a className="button" href={`/search?q=${encodeURIComponent(q)}&page=${page - 1}`}>← 新しい結果</a>}
          {hasMore && <a className="button" href={`/search?q=${encodeURIComponent(q)}&page=${page + 1}`}>古い結果 →</a>}
        </nav>
      </div>
    </div>
  );
}
