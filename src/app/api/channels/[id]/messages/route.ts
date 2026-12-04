import { getViewer } from '@/lib/auth';
import { isTs } from '@/lib/ts';
import { getMessagePage } from '@/lib/view';

// スクロールで前後を読み込むための口（docs/spec.md §8）。権限は getMessagePage の中で確かめる。

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const viewer = await getViewer();
  if (!viewer) return new Response('unauthorized', { status: 401 });
  const { id } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const before = sp.get('before');
  const after = sp.get('after');
  const page = await getMessagePage(viewer.userId, id, {
    before: isTs(before) ? before : undefined,
    after: isTs(after) ? after : undefined,
  });
  if (!page) return new Response('not found', { status: 404 });
  return Response.json(page, { headers: { 'cache-control': 'private, no-store' } });
}
