// 自動の更新（docs/product-spec.md §8）。お客さんのリポジトリの .github/workflows/update.yml が毎日 1 回動かす。
//
//   node scripts/update.mjs
//
// 1. 配布用の公開リポジトリの release.json を読み、同じ大きな版で今より新しい版があるか見る
// 2. あれば、配布用のリポジトリの main の中身を取ってきて、リポジトリの中身（.git と .github を除く）を丸ごと入れ替える。
//    取ってきたものの版が release.json に載っていて、今より新しく、同じ大きな版のときだけ入れる
// 3. コミットとプッシュはワークフローが行う（GITHUB_OUTPUT に updated・from・to を書く）
//
// - お客さんの設定はリポジトリに無い（環境変数と DB）ので、丸ごと入れ替えてよい
// - .github は入れ替えない（GITHUB_TOKEN ではワークフローのファイルを変えられない）。だから手順はこのスクリプトに書く
// - 大きな版は越えない。版を下げることもしない
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const DIST = 'rioone-lgtm/chat-archive-dist';
export const RELEASE_JSON_URL = `https://raw.githubusercontent.com/${DIST}/main/release.json`;
export const TARBALL_URL = `https://codeload.github.com/${DIST}/tar.gz/refs/heads/main`;

// 入れ替えないもの（リポジトリの一番上の名前）
export const KEEP = ['.git', '.github'];

const VERSION_RE = /^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$/;

export function isVersion(v) {
  return typeof v === 'string' && VERSION_RE.test(v);
}

export function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

// release.json の中から、同じ大きな版で今より新しい、いちばん新しい版を選ぶ。無ければ null
export function pickUpdate(release, current, major) {
  const list = Array.isArray(release?.releases) ? release.releases : [];
  const ok = list.filter((r) => isVersion(r?.version) && r.major === major && compareVersions(r.version, current) > 0);
  ok.sort((x, y) => compareVersions(y.version, x.version));
  return ok[0] ?? null;
}

// 取ってきた中身（got）を、今の版（current）の上に入れてよいか
export function acceptable(release, got, current) {
  const list = Array.isArray(release?.releases) ? release.releases : [];
  return isVersion(got.version) && got.productMajor === current.productMajor &&
    compareVersions(got.version, current.version) > 0 &&
    list.some((r) => r?.version === got.version && r.major === current.productMajor);
}

function readPackage(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (!isVersion(pkg.version) || !Number.isInteger(pkg.productMajor)) {
    throw new Error(`package.json の version・productMajor が読めません（${dir}）`);
  }
  return pkg;
}

function output(values) {
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
  else process.stdout.write(lines);
}

// 取ってきた版の中身（src）で、リポジトリ（dest）を入れ替える
export function replaceTree(src, dest) {
  for (const name of readdirSync(dest)) {
    if (!KEEP.includes(name)) rmSync(join(dest, name), { recursive: true, force: true });
  }
  for (const name of readdirSync(src)) {
    if (!KEEP.includes(name)) cpSync(join(src, name), join(dest, name), { recursive: true });
  }
}

async function main() {
  const root = resolve(process.cwd());
  // 開発用のリポジトリ（配布用に出さないものがある）では動かさない。誤って入れても上書きしないように
  if (existsSync(join(root, 'release', 'versions.json'))) {
    console.log('開発用のリポジトリなので更新しません。');
    output({ updated: 'false' });
    return;
  }
  const pkg = readPackage(root);

  const res = await fetch(RELEASE_JSON_URL, { headers: { 'cache-control': 'no-cache' } });
  if (!res.ok) throw new Error(`release.json を読めませんでした（${res.status}）`);
  const release = await res.json();
  const next = pickUpdate(release, pkg.version, pkg.productMajor);
  if (!next) {
    console.log(`今の版 v${pkg.version} が最新です。`);
    output({ updated: 'false' });
    return;
  }

  console.log(`v${pkg.version} → v${next.version} に更新します。`);
  const work = mkdtempSync(join(tmpdir(), 'chat-archive-update-'));
  let to;
  try {
    const tar = await fetch(TARBALL_URL);
    if (!tar.ok) throw new Error(`新しい版の中身を取ってこられませんでした（${tar.status}）`);
    const file = join(work, 'release.tar.gz');
    writeFileSync(file, Buffer.from(await tar.arrayBuffer()));
    const src = join(work, 'src');
    execFileSync('mkdir', ['-p', src]);
    execFileSync('tar', ['-xzf', file, '-C', src, '--strip-components=1']);

    // 取ってきたものが、release.json に載っている新しい版かを確かめてから入れ替える
    // （読んだあとに次の版が出ていれば、そちらが入る。それでも同じ決まりで確かめる）
    const got = readPackage(src);
    if (!acceptable(release, got, pkg)) {
      throw new Error(`取ってきた中身の版（v${got.version}）が、入れてよい版ではありません（release.json では v${next.version}）`);
    }
    if (!existsSync(join(src, 'scripts', 'update.mjs'))) {
      throw new Error('取ってきた中身に scripts/update.mjs がありません（次から更新できなくなるので入れません）');
    }
    replaceTree(src, root);
    to = got.version;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  output({ updated: 'true', from: pkg.version, to });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
