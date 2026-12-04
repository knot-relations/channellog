import { getViewer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { proxyStoredImage } from '@/lib/proxyImage';

export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  if (!(await getViewer())) return new Response('unauthorized', { status: 401 });
  const { name } = await ctx.params;
  const [e] = await sql()<{ storage_path: string | null }[]>`
    select storage_path from emoji where name = ${decodeURIComponent(name)}
  `;
  if (!e?.storage_path) return new Response('not found', { status: 404 });
  return proxyStoredImage(e.storage_path);
}
