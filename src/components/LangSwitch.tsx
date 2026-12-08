'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { langSwitchHref, type Lang } from '@/lib/lang';

// 画面の言語を切り替えるリンク（docs/spec.md §8-1）。今の画面に戻ってくる
export function LangSwitch({ to, label, className }: { to: Lang; label: string; className?: string }) {
  const pathname = usePathname();
  const params = useSearchParams().toString();
  const back = params ? `${pathname}?${params}` : pathname;
  return <a href={langSwitchHref(to, back)} className={className} lang={to} hrefLang={to}>{label}</a>;
}
