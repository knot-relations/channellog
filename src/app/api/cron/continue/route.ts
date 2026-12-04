import { runAndChain } from '@/lib/cron';
import type { SyncKind } from '@/lib/ingest/channelSync';

// 時間内に終わらなかった取り込みの続き（lib/cron.ts が自分で呼ぶ）
export const maxDuration = 300;

const KINDS: SyncKind[] = ['initial', 'daily', 'weekly'];

export async function GET(req: Request) {
  const k = new URL(req.url).searchParams.get('kind') as SyncKind | null;
  return runAndChain(req, k && KINDS.includes(k) ? k : 'initial');
}
