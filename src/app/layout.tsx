import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { TimeZoneCookie } from '@/components/TimeZoneCookie';
import { getLang } from '@/lib/i18n';
import { isTimeZone, TZ_COOKIE } from '@/lib/lang';
import { PRODUCT_NAME } from '@/lib/product';
import './globals.css';

export const metadata: Metadata = {
  title: PRODUCT_NAME,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#1f3a3d' },
    { media: '(prefers-color-scheme: dark)', color: '#132426' },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const tz = (await cookies()).get(TZ_COOKIE)?.value;
  return (
    <html lang={await getLang()}>
      <body>
        {children}
        <TimeZoneCookie current={isTimeZone(tz) ? tz : null} />
      </body>
    </html>
  );
}
