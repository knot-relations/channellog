'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import type { Viewer } from '@/lib/auth';
import { fill, langSwitchHref, type Lang } from '@/lib/lang';
import type { UiText } from '@/lib/messages';
import { PRODUCT_NAME } from '@/lib/product';
import type { ViewChannel } from '@/lib/viewTypes';

// 左のサイドバー（docs/spec.md §8）。見られるチャンネルだけが渡ってくる。

function ChannelLink({ c, current }: { c: ViewChannel; current?: string }) {
  return (
    <li>
      <a href={`/c/${c.id}`} className={`chan${c.id === current ? ' chan-current' : ''}`}
        aria-current={c.id === current ? 'page' : undefined}>
        <span className="chan-mark" aria-hidden>{c.isPrivate ? '🔒' : '#'}</span>
        <span className="chan-name">{c.name}</span>
      </a>
    </li>
  );
}

export function Sidebar({
  workspaceName, workspaceUrl, channels, viewer, t, lang, switchTo,
}: {
  t: UiText;
  lang: Lang;
  switchTo: string;
  workspaceName: string;
  workspaceUrl: string | null;
  channels: ViewChannel[];
  viewer: Viewer;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const current = /^\/c\/([^/?]+)/.exec(pathname)?.[1];
  const query = pathname === '/search' ? params.get('q') ?? '' : '';
  const active = channels.filter((c) => !c.isArchived && !c.deleted);
  const archived = channels.filter((c) => c.isArchived && !c.deleted);
  const deleted = channels.filter((c) => c.deleted);
  return (
    <nav className="sidebar-inner" aria-label={t.channelsNav}>
      <div className="ws">
        {workspaceUrl ? (
          <a href={workspaceUrl} className="ws-name" target="_blank" rel="noopener noreferrer" title={t.openInSlack}>
            {workspaceName}<span className="ws-ext" aria-label={t.openInSlackAria}>↗</span>
          </a>
        ) : (
          <a href="/" className="ws-name">{workspaceName}</a>
        )}
        <div className="ws-sub">{PRODUCT_NAME}</div>
      </div>
      <form action="/search" className="search-form" role="search">
        <input type="search" name="q" defaultValue={query} key={query} placeholder={t.searchPlaceholder} aria-label={t.search} />
      </form>

      <div className="chan-section">
        <div className="chan-heading">{t.channels}</div>
        <ul>{active.map((c) => <ChannelLink key={c.id} c={c} current={current} />)}</ul>
      </div>
      {archived.length > 0 && (
        <details className="chan-section" open={archived.some((c) => c.id === current)}>
          <summary className="chan-heading">{fill(t.archivedN, { n: archived.length })}</summary>
          <ul>{archived.map((c) => <ChannelLink key={c.id} c={c} current={current} />)}</ul>
        </details>
      )}
      {deleted.length > 0 && (
        <details className="chan-section" open={deleted.some((c) => c.id === current)}>
          <summary className="chan-heading">{fill(t.deletedInSlackN, { n: deleted.length })}</summary>
          <ul>{deleted.map((c) => <ChannelLink key={c.id} c={c} current={current} />)}</ul>
        </details>
      )}

      <div className="me">
        <span className="me-name">{viewer.name}</span>
        {viewer.isAdmin && <a href="/admin" className="me-link">{t.admin}</a>}
        <form action="/api/auth/logout" method="post">
          <button type="submit" className="link-button">{t.signOut}</button>
        </form>
        <a href={langSwitchHref(lang === 'ja' ? 'en' : 'ja', params.toString() ? `${pathname}?${params}` : pathname)} className="me-link"
          lang={lang === 'ja' ? 'en' : 'ja'}>{switchTo}</a>
      </div>
    </nav>
  );
}
