import { runScheduled } from '@/lib/cron';

// Vercel Cron から呼ばれる（docs/spec.md §5-4）。誰でも呼べるが、前回から間を空けずには動かない（lib/cron.ts）
export const maxDuration = 300;

export async function GET(req: Request) {
  return runScheduled(req, 'weekly');
}
