import 'server-only';
import { after } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { env } from './env';
import { runSync, type RunSummary } from './ingest/jobs';
import type { SyncKind } from './ingest/channelSync';

// 定期実行の入口の共通部分（docs/spec.md §5-4）。
// 時間内に終わらなかったら、自分で続きを呼ぶ（初回の取り込みを 1 日 1 回の Cron で待たないため）。
// 呼び直しは 1 系列あたり 100 回まで。

const MAX_CHAIN = 100;

export function cronAuthorized(req: Request): boolean {
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${env.cronSecret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function runAndChain(req: Request, kind: SyncKind): Promise<Response> {
  if (!cronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  const chain = Number(new URL(req.url).searchParams.get('chain') ?? '0');
  const summary: RunSummary = await runSync(kind);
  if (!summary.finished) scheduleContinue(chain + 1, kind);
  return Response.json({ ...summary, chain });
}

// 取り込みの実行を今すぐ呼ぶ（返事は待たない）。after() の中から使う
export async function kickContinue(kind: SyncKind = 'initial') {
  try {
    await fetch(`${env.appUrl}/api/cron/continue?chain=1&kind=${kind}`, {
      headers: { authorization: `Bearer ${env.cronSecret}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // 待たずに切る（向こうは動き続ける）
  }
}

// 時間内に終わらなかった続き（同じ種類の照合を、残りの cursor から進める）
export function scheduleContinue(chain: number, kind: SyncKind) {
  if (chain > MAX_CHAIN) return;
  after(async () => {
    try {
      await fetch(`${env.appUrl}/api/cron/continue?chain=${chain}&kind=${kind}`, {
        headers: { authorization: `Bearer ${env.cronSecret}` },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // 待たずに切る（向こうは動き続ける）
    }
  });
}
