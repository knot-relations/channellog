import 'server-only';
import { fileResponseHeaders } from './fileHeaders';
import { openObject } from './storage';

// アイコン・カスタム絵文字を、ファイル置き場から読んで返す。小さく何度も出るので、ブラウザに 1 日持たせる。
// 画像でなければ返さない（SVG もスクリプトを持ちうるので返さない・fileHeaders.ts）。
export async function proxyStoredImage(path: string): Promise<Response> {
  const obj = await openObject(path);
  if (!obj) return new Response('not found', { status: 404 });
  const type = obj.contentType || 'image/png';
  if (!/^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(type.split(';')[0].trim())) {
    await obj.stream.cancel();
    return new Response('not found', { status: 404 });
  }
  return new Response(obj.stream, {
    headers: fileResponseHeaders({ contentType: type, size: obj.size, download: false, cache: 'day' }),
  });
}
