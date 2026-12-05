import 'server-only';
import { recentErrors } from './appErrors';
import { currentLimits, storedBytes } from './capacity';
import { sql } from './db';
import { dbProviderOf, dbRegionOf } from './dbProvider';
import { env } from './env';
import { channelStatuses } from './ingest/jobs';
import { licenseState, memberCount } from './license';
import { redact } from './redact';
import { getSettings, setupStateOf, type SettingKey } from './settings';
import { BOT_SCOPES } from './slack/manifest';
import { deleteObject, openObject, uploadObject } from './storage';
import { updateState } from './updates';
import { APP_VERSION } from './version';

// 自己診断と診断情報（docs/product-spec.md §9-5）。
// 診断情報に入れないもの：メッセージ・ファイル・人やチャンネルの名前・鍵（設定は「あるか」だけ）

export type CheckStatus = 'ok' | 'warn' | 'ng';
export type Check = { key: string; label: string; status: CheckStatus; detail: string; hint?: string };

const HOUR = 60 * 60 * 1000;

async function step(key: string, label: string, fn: () => Promise<Omit<Check, 'key' | 'label'>>): Promise<Check> {
  try {
    return { key, label, ...(await fn()) };
  } catch (e) {
    return { key, label, status: 'ng', detail: redact(String((e as Error)?.message ?? e), 300) };
  }
}

export async function selfTest(): Promise<Check[]> {
  const settings = await getSettings({ fresh: true });
  const installed = setupStateOf(settings) === 'installed';
  const installedAt = settings.setup_completed_at ? new Date(settings.setup_completed_at) : null;
  // 時間のかかる確かめ（Blob の読み書き・Slack への問い合わせ）があるので、全部を同時に走らせる
  return Promise.all([
    step('db', 'DB', async () => {
      await sql()`select 1 from app_errors limit 1`;
      return { status: 'ok', detail: '読み書きできます' };
    }),

    step('blob', 'ファイル置き場（Blob）', async () => {
      const path = `diagnostics/selftest-${Date.now()}`;
      const text = 'selftest';
      await uploadObject(path, new TextEncoder().encode(text).buffer as ArrayBuffer, 'text/plain');
      const obj = await openObject(path);
      const got = obj ? await new Response(obj.stream).text() : null;
      await deleteObject(path);
      if (got !== text) {
        return { status: 'ng', detail: '置いたファイルを読めませんでした', hint: 'Vercel の Storage で Blob がこのプロジェクトにつながっているか確かめてください' };
      }
      return { status: 'ok', detail: '置いて、読んで、消せます' };
    }),

    step('slack', 'Slack のトークンと権限', async () => {
      if (!installed || !settings.slack_bot_token) {
        return { status: 'ng', detail: 'まだ Slack とつないでいません', hint: '設定の案内画面（/setup）から Slack をつないでください' };
      }
      const res = await fetch('https://slack.com/api/auth.test', {
        method: 'POST',
        headers: { authorization: `Bearer ${settings.slack_bot_token}` },
        cache: 'no-store',
      });
      const data = (await res.json()) as { ok: boolean; error?: string; team_id?: string };
      if (!data.ok) {
        return { status: 'ng', detail: `Slack に断られました（${data.error ?? res.status}）`, hint: 'Slack アプリがアンインストールされていないか確かめてください。入れ直すと直ることがあります' };
      }
      if (data.team_id && data.team_id !== settings.slack_team_id) {
        return { status: 'ng', detail: 'トークンのワークスペースが、設定のワークスペースと違います' };
      }
      const granted = new Set((res.headers.get('x-oauth-scopes') ?? '').split(',').map((x) => x.trim()).filter(Boolean));
      const missing = granted.size === 0 ? [] : BOT_SCOPES.filter((sc) => !granted.has(sc));
      if (missing.length > 0) {
        return { status: 'ng', detail: `足りない権限: ${missing.join(', ')}`, hint: 'Slack アプリを入れ直して、権限を許可してください' };
      }
      return { status: 'ok', detail: 'トークンが有効で、権限がそろっています' };
    }),

    step('cron', '定期実行', async () => {
      const [r] = await sql()<{ last: Date | null }[]>`
        select greatest(
          (select max(started_at) from cron_runs where kind = 'daily'),
          (select max(last_success_at) from sync_state where kind = 'daily')
        ) as last
      `;
      const last = r?.last ?? null;
      if (last && Date.now() - last.getTime() < 30 * HOUR) return { status: 'ok', detail: `最後に動いた日時: ${last.toISOString()}` };
      if (!installedAt || Date.now() - installedAt.getTime() < 30 * HOUR) {
        return { status: 'ok', detail: '設定して間もないため、まだ 1 回目を待っています' };
      }
      return {
        status: 'ng',
        detail: last ? `最後に動いたのは ${last.toISOString()} です` : 'まだ一度も動いていません',
        hint: 'Vercel のプロジェクトの Settings → Cron Jobs が有効か、Deployment Protection が本番の URL にかかっていないか確かめてください',
      };
    }),

    step('events', 'Slack からのイベント', async () => {
      const [r] = await sql()<{ last: Date | null }[]>`select max(received_at) as last from event_inbox`;
      const last = r?.last ?? null;
      if (last && Date.now() - last.getTime() < 7 * 24 * HOUR) return { status: 'ok', detail: `最後に届いた日時: ${last.toISOString()}` };
      return {
        status: 'warn',
        detail: last ? `最後に届いたのは ${last.toISOString()} です` : 'まだ一度も届いていません',
        hint: '投稿の少ないワークスペースなら問題ありません。投稿があるのに届かないときは、Slack アプリの Event Subscriptions が有効か確かめてください',
      };
    }),

    step('license', 'ライセンス', async () => {
      const l = await licenseState();
      if (l.kind === 'licensed') return { status: 'ok', detail: '購入済み' };
      if (l.kind === 'trial') return { status: 'ok', detail: `試用中（あと ${l.daysLeft} 日）` };
      return { status: 'warn', detail: '試用の期間が終わり、取り込みを止めています', hint: '管理画面の「購入する」から購入できます' };
    }),

    step('errors', '直近 24 時間のエラー', async () => {
      const [r] = await sql()<{ n: number }[]>`select count(*)::int as n from app_errors where at > now() - interval '24 hours'`;
      return r.n === 0 ? { status: 'ok', detail: 'ありません' } : { status: 'warn', detail: `${r.n} 件（下の診断情報に直近の分が入ります）` };
    }),
  ]);
}

const MARK: Record<CheckStatus, string> = { ok: '○', warn: '△', ng: '×' };
const SETTING_KEYS: SettingKey[] = [
  'slack_app_id', 'slack_client_id', 'slack_client_secret', 'slack_signing_secret', 'slack_bot_token',
  'slack_team_id', 'slack_bot_user_id', 'alert_webhook_url', 'storage_limit', 'setup_completed_at', 'license_key',
];
const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 16).replace('T', ' ') : '-');

// checks は自己診断の結果（Promise でもよい。自己診断と同時に読み出しを始められる）
export async function diagnosticsText(checksOrPromise: Check[] | Promise<Check[]>): Promise<string> {
  const s = sql();
  // 互いに関係のない読み出しは同時に走らせる
  const [settings, l, members, [db], limits, stored, files, [inbox], channels, errors, update] = await Promise.all([
    getSettings(),
    licenseState(),
    memberCount(),
    s<{ n: string }[]>`select pg_database_size(current_database())::bigint as n`,
    currentLimits(),
    storedBytes(),
    s<{ status: string; n: number }[]>`select status, count(*)::int as n from files group by status order by status`,
    s<{ pending: number; failed: number }[]>`
      select count(*) filter (where processed_at is null)::int as pending,
        count(*) filter (where processed_at is null and last_error is not null)::int as failed
      from event_inbox`,
    channelStatuses(),
    recentErrors(30),
    updateState(),
  ]);
  const checks = await checksOrPromise;
  const lines: string[] = [];
  const push = (...l: string[]) => lines.push(...l);

  push('== アプリ ==',
    `版: ${APP_VERSION}（最新 ${update.latest?.version ?? '確かめられず'}${update.staleDays !== null ? `・入っていない版が出てから ${update.staleDays} 日` : ''}）`,
    `リポジトリ: ${update.updateUrl ? 'GitHub' : (process.env.VERCEL_GIT_PROVIDER ?? '-')}`,
    `コミット: ${process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? '-'}`,
    `関数の地域: ${process.env.VERCEL_REGION ?? '-'}`,
    `ワークスペース: ${settings.slack_team_id ?? '-'}`,
    `設定の状態: ${setupStateOf(settings)}（設定が終わった日時 ${settings.setup_completed_at ?? '-'}）`,
    `設定の有無: ${SETTING_KEYS.map((k) => `${k}=${settings[k] ? 'あり' : 'なし'}`).join(' ')}`);

  push(`ライセンス: ${l.kind === 'licensed' ? `購入済み（上限 ${l.payload.seats ?? 'なし'}）` : l.kind === 'trial' ? `試用中（あと ${l.daysLeft} 日）` : '試用の期間が終了'}`,
    `人数: ${members}`);

  push('', '== 自己診断 ==', ...checks.map((c) => `${MARK[c.status]} ${c.label}: ${c.detail}`));

  push('', '== 容量 ==',
    `DB: ${dbProviderOf(env.databaseUrl)}・地域 ${dbRegionOf(env.databaseUrl) ?? '-'}・${Math.round(Number(db.n) / 1024 / 1024)} MB`,
    `ファイル: ${Math.round(stored / 1024 / 1024)} MB／上限 ${limits.totalBytes === null ? 'なし' : `${Math.round(limits.totalBytes / 1024 / 1024)} MB`}`);
  push(`ファイルの状態: ${files.map((f) => `${f.status}=${f.n}`).join(' ') || '-'}`);
  push(`未処理のイベント: ${inbox.pending}（うちエラー ${inbox.failed}）`);

  push('', '== チャンネル（ID・種類・ボット・件数・初回／毎日／毎週の最後の成功・最後のエラー） ==');
  for (const c of channels) {
    push([
      c.channel_id,
      c.is_private ? '非公開' : '公開',
      c.deleted_at ? '削除' : c.hidden_at ? '非表示' : c.is_archived ? 'アーカイブ' : '',
      c.bot_is_member ? 'ボットあり' : 'ボットなし',
      `${c.messages} 件`,
      `${iso(c.initial_done)}／${iso(c.daily_done)}／${iso(c.weekly_done)}`,
      c.last_error ? `エラー ${redact(c.last_error, 200)}` : '',
    ].filter(Boolean).join(' | '));
  }

  push('', `== 直近のエラー（${errors.length} 件） ==`);
  for (const e of errors) {
    push(`${iso(e.at)} [${e.source}] ${e.message}`);
    if (e.detail) push(...e.detail.split('\n').slice(0, 4).map((x) => `    ${x}`));
  }
  return lines.join('\n');
}
