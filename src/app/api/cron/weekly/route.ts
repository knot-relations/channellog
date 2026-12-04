import { runAndChain } from '@/lib/cron';

// Vercel Cron から呼ばれる（docs/spec.md §5-4）。Authorization: Bearer ${CRON_SECRET} を確かめる
export const maxDuration = 300;

export async function GET(req: Request) {
  return runAndChain(req, 'weekly');
}
