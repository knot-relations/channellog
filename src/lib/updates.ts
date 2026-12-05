import 'server-only';
import { APP_MAJOR } from './licenseKey';
import { UPDATE_WORKFLOW_PATH, UPDATE_WORKFLOW_YML } from './updateWorkflow';
import { APP_VERSION } from './version';

// 自動の更新の様子（docs/product-spec.md §8-2）。更新そのものはお客さんのリポジトリの GitHub Actions が行う。
// アプリは配布用の公開リポジトリの release.json を読むだけ（当方には何も送らない）。

const RELEASE_JSON_URL = 'https://raw.githubusercontent.com/rioone-lgtm/chat-archive-dist/main/release.json';
export const UPDATE_STALE_DAYS = 14;

export type Release = { version: string; major: number; date: string; notes: string };
export type UpdateState = {
  current: string;
  latest: Release | null; // 読めなかったら null
  behind: Release[]; // 入っていない版（新しい順）
  staleDays: number | null; // 入っていない版のうち、いちばん古いものが出てからの日数
  updateUrl: string | null; // お客さんのリポジトリの更新のワークフローの画面
};

const VERSION_RE = /^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$/;
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

export function parseReleases(json: unknown): Release[] {
  const list = (json as { releases?: unknown })?.releases;
  if (!Array.isArray(list)) return [];
  return list
    .filter((r): r is Release =>
      typeof r?.version === 'string' && VERSION_RE.test(r.version) &&
      typeof r.major === 'number' && typeof r.date === 'string' && DATE_RE.test(r.date) &&
      typeof r.notes === 'string')
    .map((r) => ({ version: r.version, major: r.major, date: r.date, notes: r.notes.slice(0, 500) }));
}

export function updateStateOf(releases: Release[] | null, current: string, major: number, now: Date, updateUrl: string | null): UpdateState {
  if (!releases) return { current, latest: null, behind: [], staleDays: null, updateUrl };
  const same = releases.filter((r) => r.major === major).sort((a, b) => compareVersions(b.version, a.version));
  const behind = same.filter((r) => compareVersions(r.version, current) > 0);
  const oldest = behind.at(-1);
  const staleDays = oldest ? Math.floor((now.getTime() - Date.parse(`${oldest.date}T00:00:00Z`)) / 86_400_000) : null;
  return { current, latest: same[0] ?? null, behind, staleDays, updateUrl };
}

// Vercel の Git の連携から、お客さんのリポジトリの更新の画面を作る（GitHub のときだけ）
function repoUrl(e: Record<string, string | undefined>): string | null {
  const owner = e.VERCEL_GIT_REPO_OWNER;
  const slug = e.VERCEL_GIT_REPO_SLUG;
  if (e.VERCEL_GIT_PROVIDER !== 'github' || !owner || !slug) return null;
  if (!/^[A-Za-z0-9-]{1,39}$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(slug)) return null;
  return `https://github.com/${owner}/${slug}`;
}

export function updateWorkflowUrl(e: Record<string, string | undefined> = process.env): string | null {
  const base = repoUrl(e);
  return base ? `${base}/actions/workflows/update.yml` : null;
}

// 自動の更新を入れる画面：GitHub の新しいファイルの画面を、名前と中身を入れた状態で開く
export function workflowSetupUrl(e: Record<string, string | undefined> = process.env): string | null {
  const base = repoUrl(e);
  if (!base) return null;
  const ref = e.VERCEL_GIT_COMMIT_REF && /^[A-Za-z0-9._/-]{1,100}$/.test(e.VERCEL_GIT_COMMIT_REF) ? e.VERCEL_GIT_COMMIT_REF : 'main';
  const q = new URLSearchParams({ filename: UPDATE_WORKFLOW_PATH, value: UPDATE_WORKFLOW_YML });
  return `${base}/new/${ref}?${q}`;
}

async function fetchReleases(): Promise<Release[] | null> {
  try {
    const res = await fetch(RELEASE_JSON_URL, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return parseReleases(await res.json());
  } catch {
    return null;
  }
}

export async function updateState(): Promise<UpdateState> {
  return updateStateOf(await fetchReleases(), APP_VERSION, APP_MAJOR, new Date(), updateWorkflowUrl());
}
