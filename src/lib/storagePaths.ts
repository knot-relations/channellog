// ファイル置き場に使ってよいパスの形（元は門番の Edge Function のもの・docs/spec.md §7-3）。テストからも読む。
// 製品版では Vercel Blob のパスにも同じ形を使う。

// files/<file_id>/<ファイル名（英数字と . _ - だけ）> ・ emoji/<名前> ・ avatars/<user_id> だけ
// 置き場のキーに使う文字を絞っておく（扱いやすく、パスの細工を防ぐ）ので、日本語のファイル名はアプリ側で置き換えてから渡す
// （元の名前はダウンロードのときに付ける）
const PATH_PATTERNS = [
  /^files\/[A-Z0-9]+\/[A-Za-z0-9._-]{1,200}$/,
  /^emoji\/[a-z0-9_+\-']{1,100}$/,
  /^avatars\/[A-Z0-9]+$/,
  /^diagnostics\/selftest-[0-9]{1,20}$/, // 自己診断で置いて読んで消す（§9-5）
];

export function isAllowedPath(path: string): boolean {
  if (path.includes("..") || path.startsWith("/") || path.includes("\\")) return false;
  return PATH_PATTERNS.some((re) => re.test(path));
}
