'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

// スマホではサイドバーを引き出し式にする（docs/spec.md §8）。
// 画面が広ければ常に出ているので、JavaScript が無くても困らない。

export function Shell({ sidebar, children, labels }: { sidebar: ReactNode; children: ReactNode; labels: { open: string; close: string } }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const params = useSearchParams();
  useEffect(() => setOpen(false), [pathname, params]);

  return (
    <div className={`shell${open ? ' shell-open' : ''}`}>
      <button
        type="button"
        className="menu-button"
        aria-label={open ? labels.close : labels.open}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        ☰
      </button>
      <aside className="sidebar">{sidebar}</aside>
      <div className="sidebar-backdrop" onClick={() => setOpen(false)} aria-hidden />
      <main className="main">{children}</main>
    </div>
  );
}
