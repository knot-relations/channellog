import { getViewer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { proxyStoredImage } from '@/lib/proxyImage';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getViewer())) return new Response('unauthorized', { status: 401 });
  const { id } = await ctx.params;
  const [u] = await sql()<{ avatar_path: string | null }[]>`select avatar_path from users where user_id = ${id}`;
  if (!u?.avatar_path) return new Response('not found', { status: 404 });
  return proxyStoredImage(u.avatar_path);
}
