import 'server-only';
import { recordError } from '../appErrors';
import { sql } from '../db';
import { currentLimits, storedBytes } from '../capacity';
import { decideStore, secondsNeeded, STREAM_FROM_BYTES } from '../capacityRules';
import { requireSlack } from '../settings';
import { type SlackFile } from '../slack/api';
import { safeFileName, uploadObject, uploadStream } from '../storage';
import type { Deadline } from './deadline';

// ファイルを Slack から取ってきてファイル置き場（Vercel Blob）に入れる（docs/spec.md §5-3）。
// - 大きさの上限と、全体の上限（無料プランのとき）は docs/product-spec.md §7
// - 大きいファイルは流しながら送る（メモリに丸ごと読まない）。残り時間で送りきれなければ次の実行に回す
// - 失敗したものは failed のまま残し、次の実行で再試行する（5 回まで）

const MAX_ATTEMPTS = 5;

export type StoreResult = 'stored' | 'deferred' | 'not_stored' | 'failed';

const FINAL = new Set(['stored', 'too_large', 'skipped', 'external', 'hidden', 'deleted']);

export async function storeFile(fileId: string, deadline: Deadline): Promise<StoreResult> {
  const s = sql();
  const [row] = await s<{ raw: SlackFile; status: string; attempts: number }[]>`
    select raw, status, attempts from files where file_id = ${fileId}
  `;
  if (!row || FINAL.has(row.status) || row.attempts >= MAX_ATTEMPTS) return 'not_stored';
  const f = row.raw;
  const url = f.url_private_download ?? f.url_private;
  if (!url) {
    await s`update files set status = 'failed', attempts = attempts + 1, last_error = 'no_url', updated_at = now()
            where file_id = ${fileId}`;
    return 'failed';
  }

  const size = f.size ?? 0;
  const limits = await currentLimits();
  const decision = decideStore(size, limits.totalBytes === null ? 0 : await storedBytes(), limits);
  if (decision !== 'ok') {
    await s`update files set status = ${decision}, updated_at = now() where file_id = ${fileId}`;
    return 'not_stored';
  }
  // 残り時間で送りきれないものは、次の実行に回す（途中で関数が止められると、毎回やり直しになるため）
  if (deadline.remainingMs() < secondsNeeded(size) * 1000) return 'deferred';

  // 先に試行回数を数える（途中で関数が止められても、無限に繰り返さない）
  await s`update files set attempts = attempts + 1, updated_at = now() where file_id = ${fileId}`;
  const signal = AbortSignal.timeout(Math.max(5_000, deadline.remainingMs()));
  try {
    const { botToken } = await requireSlack();
    const res = await fetch(url, { headers: { authorization: `Bearer ${botToken}` }, signal });
    if (!res.ok || !res.body) throw new Error(`slack_${res.status}`);
    // 権限が足りないと Slack はログイン画面の HTML を返す
    if ((res.headers.get('content-type') ?? '').startsWith('text/html') && f.mimetype !== 'text/html') {
      await res.body.cancel();
      throw new Error('slack_returned_html');
    }
    const path = `files/${fileId}/${safeFileName(f.name ?? f.title ?? fileId)}`;
    const contentType = f.mimetype ?? 'application/octet-stream';
    let bytes: number;
    if (size < STREAM_FROM_BYTES) {
      const body = await res.arrayBuffer();
      bytes = body.byteLength;
      if (bytes > limits.fileBytes) throw new TooLarge();
      await uploadObject(path, body, contentType);
    } else {
      const counted = countBytes(res.body, limits.fileBytes);
      await uploadStream(path, counted.stream, contentType, signal);
      bytes = counted.bytes();
    }
    await s`
      update files set status = 'stored', storage_path = ${path}, size = ${bytes},
        last_error = null, updated_at = now()
      where file_id = ${fileId}
    `;
    return 'stored';
  } catch (e) {
    if (e instanceof TooLarge || (e as Error)?.cause instanceof TooLarge) {
      await s`update files set status = 'too_large', updated_at = now() where file_id = ${fileId}`;
      return 'not_stored';
    }
    await recordError('file', e, `file ${fileId}`);
    await s`
      update files set status = 'failed',
        last_error = ${String((e as Error).message ?? e).slice(0, 500)}, updated_at = now()
      where file_id = ${fileId}
    `;
    return 'failed';
  }
}

class TooLarge extends Error {
  constructor() {
    super('too_large');
  }
}

// 流れた大きさを数える。上限を超えたら止める（Slack の言う大きさが実際と違っても、上限は守る）
function countBytes(src: ReadableStream<Uint8Array>, max: number) {
  let n = 0;
  const stream = src.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        n += chunk.byteLength;
        if (n > max) controller.error(new TooLarge());
        else controller.enqueue(chunk);
      },
    }),
  );
  return { stream, bytes: () => n };
}

// 保存待ちのファイルを進める。残り時間で送りきれないものがあったら deferred を数える
export async function storePendingFiles(deadline: Deadline): Promise<{ stored: number; deferred: number }> {
  const rows = await sql()<{ file_id: string }[]>`
    select f.file_id from files f
    join channels c on c.channel_id = f.channel_id and c.hidden_at is null -- 非表示のチャンネルは取りに行かない
    where f.status = 'pending' or (f.status = 'failed' and f.attempts < ${MAX_ATTEMPTS})
    order by coalesce(f.size, 0), f.updated_at  -- 小さいものから（大きいものに時間を取られないように）
    limit 500
  `;
  let stored = 0;
  let deferred = 0;
  for (const r of rows) {
    if (deadline.nearlyOver()) break;
    const res = await storeFile(r.file_id, deadline);
    if (res === 'stored') stored++;
    if (res === 'deferred') deferred++;
  }
  return { stored, deferred };
}
