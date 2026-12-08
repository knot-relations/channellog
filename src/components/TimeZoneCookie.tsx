'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { TZ_COOKIE } from '@/lib/lang';

// ブラウザの時間帯をクッキーに入れる（日時をその時間帯で出すため・src/lib/lang.ts）。
// 変わったときだけ入れて、画面を出し直す
export function TimeZoneCookie({ current }: { current: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || tz === current || !/^[A-Za-z0-9_+\-/]{1,64}$/.test(tz)) return;
    document.cookie = `${TZ_COOKIE}=${tz}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
    // サーバーが受け付けない時間帯のときに出し直しを繰り返さないよう、出し直しはタブごとに 1 回だけ
    if (sessionStorage.getItem(TZ_COOKIE) === tz) return;
    sessionStorage.setItem(TZ_COOKIE, tz);
    router.refresh();
  }, [current, router]);
  return null;
}
