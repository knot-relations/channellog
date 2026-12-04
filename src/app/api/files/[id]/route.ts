import { canSeeChannel } from '@/lib/access';
import { getViewer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { fileResponseHeaders } from '@/lib/fileHeaders';
import { openObject } from '@/lib/storage';

// ファイルの入口（docs/product-spec.md §3）。**権限を確かめてから**、ファイル置き場（Vercel Blob の非公開ストア）
// から読んで、そのまま流して返す。見えないチャンネルのファイルは 404（403 だと存在が分かる・spec §6）。
// スクリプトを持ちうる種類（HTML・SVG など）は、その場で開かせずダウンロードにする（fileHeaders.ts）。

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const viewer = await getViewer();
  if (!viewer) return new Response('unauthorized', { status: 401 });
  const { id } = await ctx.params;

  const s = sql();
  const [f] = await s<{ storage_path: string | null; name: string; status: string; mimetype: string | null }[]>`
    select storage_path, name, status, mimetype from files where file_id = ${id}
  `;
  if (!f || f.status !== 'stored' || !f.storage_path) return new Response('not found', { status: 404 });

  // ファイルは複数のメッセージで共有されうる。見られるチャンネルに 1 つでも載っていれば見せる
  const places = await s<{ channel_id: string }[]>`
    select distinct m.channel_id from messages m
    where m.deleted_at is null and m.raw->'files' @> ${s.json([{ id }])}
  `;
  let allowed = false;
  for (const p of places) {
    if (await canSeeChannel(viewer.userId, p.channel_id)) { allowed = true; break; }
  }
  if (!allowed) return new Response('not found', { status: 404 });

  const download = new URL(req.url).searchParams.has('download');
  const obj = await openObject(f.storage_path);
  if (!obj) return new Response('not found', { status: 404 });
  return new Response(obj.stream, {
    headers: fileResponseHeaders({
      contentType: obj.contentType || f.mimetype || 'application/octet-stream',
      size: obj.size,
      filename: f.name || undefined,
      download,
      cache: 'none',
    }),
  });
}
