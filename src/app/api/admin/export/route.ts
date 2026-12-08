import { getViewer } from '@/lib/auth';
import { exportEntries, type ExportFormat } from '@/lib/export/export';
import { jstDay } from '@/lib/export/format';
import { zipStream } from '@/lib/export/zip';
import { getFmt, getT } from '@/lib/i18n';

// メッセージの書き出し（docs/product-spec.md §10-1）。管理者だけ。
// 中身は exportEntries が**その人の見られるチャンネルだけ**に絞る（管理者にも閲覧の特権は無い・spec §6）。
// 少しずつ zip にして流す（全部を一度に持たない）。

export const maxDuration = 300;

export async function GET(req: Request) {
  const viewer = await getViewer();
  if (!viewer) return new Response('unauthorized', { status: 401 });
  if (!viewer.isAdmin) return new Response('not found', { status: 404 });

  const f = new URL(req.url).searchParams.get('format');
  if (f !== 'csv' && f !== 'slack') return new Response('bad request', { status: 400 });
  const format: ExportFormat = f;

  const filename = `channellog-${jstDay(new Date())}-${format === 'csv' ? 'csv' : 'slack'}.zip`;
  const [t, fmt] = await Promise.all([getT(), getFmt()]);
  return new Response(zipStream(exportEntries(viewer.userId, format, { t, tz: fmt.tz })), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
