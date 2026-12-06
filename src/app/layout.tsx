import type { Metadata, Viewport } from 'next';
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

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
