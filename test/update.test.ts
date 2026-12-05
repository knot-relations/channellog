import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

// @ts-expect-error JS のスクリプト（型の宣言なし）
import { acceptable, KEEP, pickUpdate, replaceTree, TARBALL_URL } from '../scripts/update.mjs';
import { APP_MAJOR } from '../src/lib/licenseKey';
import { UPDATE_WORKFLOW_YML } from '../src/lib/updateWorkflow';
import { parseReleases, updateStateOf, updateWorkflowUrl, workflowSetupUrl } from '../src/lib/updates';
import { APP_VERSION } from '../src/lib/version';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
// 開発用のリポジトリでは release/ の下、配布用では出したあとの場所にある
const readEither = (dev: string, dist: string) => (existsSync(join(__dirname, '..', dev)) ? read(dev) : read(dist));
const rel = (version: string, major = 1, date = '2026-12-01') => ({ version, major, date, notes: 'n' });

describe('scripts/update.mjs（お客さんのリポジトリで動く更新）', () => {
  it('同じ大きな版で、今より新しい、いちばん新しい版を選ぶ', () => {
    const r = { releases: [rel('0.4.0'), rel('0.10.0'), rel('0.9.1'), rel('2.0.0', 2)] };
    expect(pickUpdate(r, '0.4.0', 1)?.version).toBe('0.10.0');
    expect(pickUpdate(r, '0.10.0', 1)).toBeNull();
    expect(pickUpdate(r, '0.11.0', 1)).toBeNull(); // 下げない
  });

  it('形のおかしい版は相手にしない（コミットの文やタグの URL に入るため）', () => {
    const r = { releases: [rel('0.5.0; rm -rf /'), rel('../x'), rel('0.5.0-beta'), { version: '0.6.0' }, null] };
    expect(pickUpdate(r, '0.4.0', 1)).toBeNull();
    expect(pickUpdate({}, '0.4.0', 1)).toBeNull();
    expect(pickUpdate(null, '0.4.0', 1)).toBeNull();
    expect(TARBALL_URL).toBe('https://codeload.github.com/rioone-lgtm/chat-archive-dist/tar.gz/refs/heads/main');
  });

  it('取ってきた中身は、release.json に載っていて、今より新しく、同じ大きな版のときだけ入れる', () => {
    const r = { releases: [rel('0.5.0'), rel('0.6.0'), rel('2.0.0', 2)] };
    const cur = { version: '0.5.0', productMajor: 1 };
    expect(acceptable(r, { version: '0.6.0', productMajor: 1 }, cur)).toBe(true);
    expect(acceptable(r, { version: '0.7.0', productMajor: 1 }, cur)).toBe(false); // 載っていない
    expect(acceptable(r, { version: '0.5.0', productMajor: 1 }, cur)).toBe(false); // 新しくない
    expect(acceptable(r, { version: '2.0.0', productMajor: 2 }, cur)).toBe(false); // 大きな版を越える
  });

  it('入れ替えは .git と .github を残し、ほかは新しい版と同じにする', () => {
    const base = mkdtempSync(join(tmpdir(), 'update-test-'));
    try {
      const dest = join(base, 'dest');
      const src = join(base, 'src');
      for (const d of [dest, src, join(dest, '.git'), join(dest, '.github'), join(dest, 'old'), join(src, 'lib'), join(src, '.github')]) {
        mkdirSync(d, { recursive: true });
      }
      writeFileSync(join(dest, '.git', 'HEAD'), 'keep');
      writeFileSync(join(dest, '.github', 'update.yml'), 'customer');
      writeFileSync(join(dest, 'old', 'gone.ts'), 'x');
      writeFileSync(join(dest, 'package.json'), 'old');
      writeFileSync(join(src, 'package.json'), 'new');
      writeFileSync(join(src, 'lib', 'a.ts'), 'a');
      writeFileSync(join(src, '.github', 'update.yml'), 'dist');

      replaceTree(src, dest);
      expect(readFileSync(join(dest, '.git', 'HEAD'), 'utf8')).toBe('keep');
      expect(readFileSync(join(dest, '.github', 'update.yml'), 'utf8')).toBe('customer');
      expect(existsSync(join(dest, 'old'))).toBe(false);
      expect(readFileSync(join(dest, 'package.json'), 'utf8')).toBe('new');
      expect(readFileSync(join(dest, 'lib', 'a.ts'), 'utf8')).toBe('a');
      expect(KEEP).toEqual(['.git', '.github']);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('開発用のリポジトリを守る', () => {
  it('scripts/update.mjs は release/versions.json があるリポジトリでは何もしない', () => {
    const src = read('scripts/update.mjs');
    const guard = src.indexOf("existsSync(join(root, 'release', 'versions.json'))");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(src.indexOf('replaceTree(src, root)'));
  });
});

describe('更新のワークフロー（src/lib/updateWorkflow.ts）', () => {
  const yml = UPDATE_WORKFLOW_YML;

  it('外部のアクションはコミットのハッシュで固定する', () => {
    const uses = [...yml.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });

  it('権限は contents: write だけ。秘密の値を使わない', () => {
    expect(yml).toMatch(/permissions:\n\s+contents: write\n\n/);
    expect(yml).not.toMatch(/secrets\./);
  });

  it('run の中に ${{ }} を直接書かない（値は env で渡す）', () => {
    const runs = yml.split(/\n\s+(?:- )?(?=\w+:)/).filter((b) => b.startsWith('run:'));
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) expect(r).not.toContain('${{');
  });

  it('配布元のリポジトリそのものでは動かさない', () => {
    expect(yml).toContain("if: github.repository != 'rioone-lgtm/chat-archive-dist'");
  });
});

describe('版の決まり', () => {
  it('package.json の version・productMajor が、アプリの版・大きな版と合う', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.version).toBe(APP_VERSION);
    expect(pkg.productMajor).toBe(APP_MAJOR);
  });

  it('release/versions.json（配布用では release.json）に今の版が書いてある', () => {
    const { releases } = JSON.parse(readEither('release/versions.json', 'release.json'));
    const r = parseReleases({ releases }).find((x) => x.version === APP_VERSION);
    expect(r?.major).toBe(APP_MAJOR);
  });
});

describe('src/lib/updates.ts（管理画面と見張り）', () => {
  const now = new Date('2026-12-20T00:00:00Z');

  it('入っていない版と、出てからの日数', () => {
    const u = updateStateOf([rel('0.4.0'), rel('0.5.0', 1, '2026-12-01'), rel('0.6.0', 1, '2026-12-15'), rel('1.0.0', 2)], '0.4.0', 1, now, null);
    expect(u.latest?.version).toBe('0.6.0');
    expect(u.behind.map((r) => r.version)).toEqual(['0.6.0', '0.5.0']);
    expect(u.staleDays).toBe(19);
    expect(updateStateOf([rel('0.4.0')], '0.4.0', 1, now, null).staleDays).toBeNull();
    expect(updateStateOf(null, '0.4.0', 1, now, null).latest).toBeNull();
  });

  it('release.json の形のおかしいものは捨てる', () => {
    expect(parseReleases({ releases: [rel('x'), { ...rel('0.5.0'), date: 'today' }, rel('0.5.0')] }).map((r) => r.version)).toEqual(['0.5.0']);
    expect(parseReleases('nope')).toEqual([]);
  });

  it('更新の画面の URL は GitHub のときだけ、形を確かめて作る', () => {
    expect(updateWorkflowUrl({ VERCEL_GIT_PROVIDER: 'github', VERCEL_GIT_REPO_OWNER: 'acme', VERCEL_GIT_REPO_SLUG: 'chat-archive' }))
      .toBe('https://github.com/acme/chat-archive/actions/workflows/update.yml');
    expect(updateWorkflowUrl({ VERCEL_GIT_PROVIDER: 'gitlab', VERCEL_GIT_REPO_OWNER: 'a', VERCEL_GIT_REPO_SLUG: 'b' })).toBeNull();
    expect(updateWorkflowUrl({ VERCEL_GIT_PROVIDER: 'github', VERCEL_GIT_REPO_OWNER: 'a/../b', VERCEL_GIT_REPO_SLUG: 'b' })).toBeNull();
  });

  it('自動の更新を入れる画面は、GitHub の新しいファイルの画面に名前と中身を入れて開く', () => {
    const url = new URL(workflowSetupUrl({ VERCEL_GIT_PROVIDER: 'github', VERCEL_GIT_REPO_OWNER: 'acme', VERCEL_GIT_REPO_SLUG: 'ca', VERCEL_GIT_COMMIT_REF: 'main' })!);
    expect(url.origin + url.pathname).toBe('https://github.com/acme/ca/new/main');
    expect(url.searchParams.get('filename')).toBe('.github/workflows/update.yml');
    expect(url.searchParams.get('value')).toBe(UPDATE_WORKFLOW_YML);
    expect(url.href.length).toBeLessThan(8000);
    expect(workflowSetupUrl({})).toBeNull();
  });
});
