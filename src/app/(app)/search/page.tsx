import { MessageView } from '@/components/Message';
import { requireViewer } from '@/lib/auth';
import { getFmt, getT } from '@/lib/i18n';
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
  const [t, fmt] = await Promise.all([getT(), getFmt()]);
  const { hits, hasMore } = q.trim() ? await search(viewer.userId, q, page) : { hits: [], hasMore: false };

  return (
    <div className="search-page">
      <header className="channel-head">
        <div className="channel-title">
          <h1>{t.search.title}</h1>
          <p className="channel-topic">
            {t.search.syntax} <code>{t.search.inChannel}</code> <code>{t.search.fromName}</code> <code>on:2026-01-31</code>{' '}
            <code>after:2026-01-01</code> <code>before:2026-02-01</code>
          </p>
        </div>
      </header>
      <div className="search-results">
        {!q.trim() && <p className="empty">{t.search.empty}</p>}
        {q.trim() && hits.length === 0 && <p className="empty">{t.search.noHits(q)}</p>}
        {hits.map((h) => (
          <div key={`${h.channelId}:${h.message.ts}`} className="search-hit">
            <a className="search-hit-chan" href={`/c/${h.channelId}?ts=${h.message.ts}`}>#{h.channelName}</a>
            <MessageView m={h.message} channelId={h.channelId} t={t.ui} fmt={fmt} inThread />
          </div>
        ))}
        <nav className="pager">
          {page > 0 && <a className="button" href={`/search?q=${encodeURIComponent(q)}&page=${page - 1}`}>{t.search.newer}</a>}
          {hasMore && <a className="button" href={`/search?q=${encodeURIComponent(q)}&page=${page + 1}`}>{t.search.older}</a>}
        </nav>
      </div>
    </div>
  );
}
