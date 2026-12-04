// ファイル置き場のキーに使えるファイル名にする（storagePaths.ts の形に合わせる・英数字と . _ - だけ）。
// 元の名前は files.name に残し、ダウンロードのときに付ける。
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._]+/, '')
    .replace(/_+/g, '_');
  return (cleaned || 'file').slice(0, 200);
}
