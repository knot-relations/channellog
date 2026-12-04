// 容量の上限の決まり（docs/product-spec.md §7）。テストから読むので server-only にしない。
//
// Vercel のプランはお客さんに聞かない（§7-1）。誰でも最初は無料プランでも止まらない上限で動かし、
// 有料プランのお客さんが管理画面で「上限を外す」を選ぶ。

const MB = 1024 * 1024;

// 無料プランの Blob は 1GB。超えると 30 日止まるので、手前で止める（アイコン・絵文字の分の余裕も残す）
export const DEFAULT_TOTAL_BYTES = 900 * MB;
// 1 ファイルの大きさには、プランによらず上限を設けない（Slack に上げられる最大の 1GB まで）。
// 無料プランでも、全体の上限に収まる限り保存する
export const MAX_FILE_BYTES = 1024 * MB;
// 知らせ始める割合
export const WARN_RATIO = 0.8;

export type Limits = { totalBytes: number | null; fileBytes: number };

export function limitsFor(lifted: boolean): Limits {
  return lifted
    ? { totalBytes: null, fileBytes: MAX_FILE_BYTES }
    : { totalBytes: DEFAULT_TOTAL_BYTES, fileBytes: MAX_FILE_BYTES };
}

export type StoreDecision = 'ok' | 'too_large' | 'skipped';

// size: Slack が言う大きさ（分からなければ 0）。used: 保存済みの合計
export function decideStore(size: number, used: number, limits: Limits): StoreDecision {
  if (size > limits.fileBytes) return 'too_large';
  if (limits.totalBytes !== null && used + size > limits.totalBytes) return 'skipped';
  return 'ok';
}

// 大きいファイルを 1 回の実行の残り時間で送りきれるか。遅めに見積もる（毎秒 5MB）＋ 30 秒
export function secondsNeeded(size: number): number {
  return Math.ceil(size / (5 * MB)) + 30;
}

// これより大きいものは、メモリに丸ごと読まずに流しながら送る
export const STREAM_FROM_BYTES = 20 * MB;
