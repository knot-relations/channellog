import 'server-only';
import { recordError } from './appErrors';
import { after } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { sql } from './db';
import { env } from './env';
import { envCronSecret, keys } from './keys';
import { runSync, type RunSummary } from './ingest/jobs';
import type { SyncKind } from './ingest/channelSync';

// 定期実行の入口の共通部分（docs/spec.md §5-4・docs/product-spec.md §6）。
// 時間内に終わらなかったら、自分で続きを呼ぶ（初回の取り込みを 1 日 1 回の Cron で待たないため）。
// 呼び直しは 1 系列あたり 100 回まで。
//
// お客さんに CRON_SECRET を入れてもらわないので、Vercel Cron からの呼び出しは確かめられない
// （Vercel は CRON_SECRET があるときだけ Authorization を付ける）。そこで毎日・毎週の入口は誰でも呼べる代わりに、
// 前回から間を空けずには動かない（MIN_GAP）。外から何度呼ばれても、動くのは 1 日 1 回・1 週 1 回まで。
// 続き（/api/cron/continue）は、アプリだけが知っている合図（keys().internal）が無いと動かない。

const MAX_CHAIN = 100;

const MIN_GAP_HOURS: Partial<Record<SyncKind, number>> = { daily: 20, weekly: 24 * 6 };

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// 'vercel': CRON_SECRET を入れた環境で、Vercel Cron が付けてきた合図
// 'internal': アプリが自分で続きを呼んだ合図
async function caller(req: Request): Promise<'vercel' | 'internal' | null> {
  const got = req.headers.get('authorization') ?? '';
  const fromEnv = envCronSecret();
  if (fromEnv && same(got, `Bearer ${fromEnv}`)) return 'vercel';
  if (same(got, `Bearer ${(await keys()).internal}`)) return 'internal';
  return null;
}

// 前回から MIN_GAP 経っていれば、今回の開始を記録して true。経っていなければ false（何もしない）
async function claimRun(kind: SyncKind): Promise<boolean> {
  const hours = MIN_GAP_HOURS[kind];
  if (!hours) return false;
  const rows = await sql()`
    insert into cron_runs (kind, started_at) values (${kind}, now())
    on conflict (kind) do update set started_at = now()
    where cron_runs.started_at < now() - make_interval(hours => ${hours})
    returning kind
  `;
  return rows.length > 0;
}

// 毎日・毎週の入口（Vercel Cron から呼ばれる）
export async function runScheduled(req: Request, kind: 'daily' | 'weekly'): Promise<Response> {
  const who = await caller(req);
  // Vercel Cron から呼ばれたときも、動いた日時を残す（自己診断で「定期実行が動いているか」を見る・§9-5）
  if (who === 'vercel') await sql()`insert into cron_runs (kind, started_at) values (${kind}, now())
    on conflict (kind) do update set started_at = now()`;
  if (who !== 'vercel' && !(await claimRun(kind))) {
    return Response.json({ skipped: true, reason: 'ran_recently' });
  }
  return run(kind, 0);
}

// 続きの入口（アプリが自分で呼ぶ）
export async function runContinue(req: Request, kind: SyncKind): Promise<Response> {
  if (!(await caller(req))) return new Response('unauthorized', { status: 401 });
  const chain = Number(new URL(req.url).searchParams.get('chain') ?? '0');
  return run(kind, Number.isFinite(chain) ? chain : MAX_CHAIN);
}

async function run(kind: SyncKind, chain: number): Promise<Response> {
  let summary: RunSummary;
  try {
    summary = await runSync(kind);
  } catch (e) {
    await recordError('cron', e, `${kind} chain ${chain}`);
    throw e;
  }
  if (!summary.finished) scheduleContinue(chain + 1, kind);
  return Response.json({ ...summary, chain });
}

async function callContinue(chain: number, kind: SyncKind) {
  try {
    await fetch(`${env.appUrl}/api/cron/continue?chain=${chain}&kind=${kind}`, {
      headers: { authorization: `Bearer ${(await keys()).internal}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // 待たずに切る（向こうは動き続ける）
  }
}

// 取り込みの実行を今すぐ呼ぶ（返事は待たない）。after() の中から使う
export async function kickContinue(kind: SyncKind = 'initial') {
  await callContinue(1, kind);
}

// 時間内に終わらなかった続き（同じ種類の照合を、残りの cursor から進める）
export function scheduleContinue(chain: number, kind: SyncKind) {
  if (chain > MAX_CHAIN) return;
  after(() => callContinue(chain, kind));
}
