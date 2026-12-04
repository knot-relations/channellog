// 保存したファイルを、このアプリの URL から返すときのヘッダー（docs/product-spec.md §3）。
//
// ファイルは誰でも Slack に上げられる。HTML や SVG をこのアプリと同じ場所でそのまま開かせると、
// 中のスクリプトがログイン中の人として動いてしまう。だから：
// - その場で開いてよいのは、スクリプトを持たない種類（画像・PDF・動画・音声・テキスト）だけ。ほかは必ずダウンロードにする
// - どの種類でも、ブラウザに中身を推測させない（nosniff）・スクリプトを動かさない（CSP の sandbox）
// テストからも読むので server-only にしない。

const INLINE_TYPES = [
  /^image\/(png|jpeg|gif|webp|avif|bmp)$/,
  /^application\/pdf$/,
  /^video\/(mp4|webm|quicktime)$/,
  /^audio\/(mpeg|mp4|ogg|wav|webm|x-m4a)$/,
  /^text\/plain$/,
];

export function canShowInline(contentType: string): boolean {
  const t = contentType.split(';')[0].trim().toLowerCase();
  return INLINE_TYPES.some((re) => re.test(t));
}

// RFC 6266 / 5987。日本語のファイル名は filename* で渡し、filename には ASCII だけを入れる
export function contentDisposition(kind: 'inline' | 'attachment', filename?: string): string {
  if (!filename) return kind;
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function fileResponseHeaders(opts: {
  contentType: string;
  size?: number;
  filename?: string;
  download: boolean;
  cache: 'none' | 'day';
}): Headers {
  const inline = !opts.download && canShowInline(opts.contentType);
  const h = new Headers({
    // その場で開かないものは、種類を伝えずにダウンロードさせる
    'content-type': inline ? opts.contentType : 'application/octet-stream',
    'content-disposition': contentDisposition(inline ? 'inline' : 'attachment', opts.filename),
    'x-content-type-options': 'nosniff',
    'cache-control': opts.cache === 'day' ? 'private, max-age=86400' : 'private, no-store',
  });
  // PDF はブラウザの PDF 表示がこのページとは切り離して動かす。sandbox を付けると Chrome が表示しなくなるので付けない
  if (!/^application\/pdf/i.test(h.get('content-type') ?? '')) {
    h.set('content-security-policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  }
  if (opts.size != null) h.set('content-length', String(opts.size));
  return h;
}
