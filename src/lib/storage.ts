import 'server-only';
import { BlobNotFoundError, del, get, head, put } from '@vercel/blob';
import { isAllowedPath } from './storagePaths';

// ファイル置き場は Vercel Blob の非公開ストア（docs/product-spec.md §3）。
// どのストアかは BLOB_STORE_ID（Vercel が入れる）、鍵は Vercel が関数ごとに渡す短命の鍵（OIDC）。
// 手元で動かすときだけ BLOB_READ_WRITE_TOKEN を使う（SDK が自動で選ぶ）。読むのにも鍵が要るので、
// ファイルは必ずこのアプリを通して、権限を確かめてから渡す（見えない人には 404・spec §6）。
// Blob の URL は画面に出さない。

export async function uploadObject(path: string, data: ArrayBuffer, contentType: string): Promise<void> {
  if (!isAllowedPath(path)) throw new Error('ファイル置き場に使えないパスです / This path can\'t be used for file storage');
  await put(path, data, {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true, // 取り込みは上書きで、何度やっても同じ結果にする
    contentType: contentType || 'application/octet-stream',
  });
}

// 大きいファイル用。メモリに丸ごと読まずに、流しながら分割して送る
export async function uploadStream(
  path: string,
  stream: ReadableStream<Uint8Array>,
  contentType: string,
  abortSignal?: AbortSignal,
): Promise<void> {
  if (!isAllowedPath(path)) throw new Error('ファイル置き場に使えないパスです / This path can\'t be used for file storage');
  await put(path, stream, {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: contentType || 'application/octet-stream',
    multipart: true,
    abortSignal,
  });
}

export type StoredObject = {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  size: number;
};

// 無ければ null。
export async function openObject(path: string): Promise<StoredObject | null> {
  if (!isAllowedPath(path)) return null;
  try {
    const r = await get(path, { access: 'private' });
    if (!r || r.statusCode !== 200) return null;
    return { stream: r.stream, contentType: r.blob.contentType, size: r.blob.size };
  } catch (e) {
    if (e instanceof BlobNotFoundError) return null;
    throw e;
  }
}

export async function deleteObject(path: string): Promise<void> {
  if (!isAllowedPath(path)) throw new Error('ファイル置き場に使えないパスです / This path can\'t be used for file storage');
  await del(path);
}

// ファイル置き場が使えるかを確かめる（状態の表示）。無いパスを聞き、「無い」と返れば使える。止められていれば投げる
export async function probeObject(): Promise<void> {
  try {
    await head('diagnostics/probe');
  } catch (e) {
    if (e instanceof BlobNotFoundError) return;
    throw e;
  }
}

export { safeFileName } from './safeFileName';
