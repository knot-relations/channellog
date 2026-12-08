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
import type { Messages } from './messages';

type T = Messages['diag'];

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

export async function selfTest(t: T): Promise<Check[]> {
  const settings = await getSettings({ fresh: true });
  const installed = setupStateOf(settings) === 'installed';
  const installedAt = settings.setup_completed_at ? new Date(settings.setup_completed_at) : null;
  // 時間のかかる確かめ（Blob の読み書き・Slack への問い合わせ）があるので、全部を同時に走らせる
  return Promise.all([
    step('db', t.db, async () => {
      await sql()`select 1 from app_errors limit 1`;
      return { status: 'ok', detail: t.dbOk };
    }),

    step('blob', t.blob, async () => {
      const path = `diagnostics/selftest-${Date.now()}`;
      const text = 'selftest';
      await uploadObject(path, new TextEncoder().encode(text).buffer as ArrayBuffer, 'text/plain');
      const obj = await openObject(path);
      const got = obj ? await new Response(obj.stream).text() : null;
      await deleteObject(path);
      if (got !== text) {
        return { status: 'ng', detail: t.blobUnreadable, hint: t.blobHint };
      }
      return { status: 'ok', detail: t.blobOk };
    }),

    step('slack', t.slack, async () => {
      if (!installed || !settings.slack_bot_token) {
        return { status: 'ng', detail: t.slackNotConnected, hint: t.slackNotConnectedHint };
      }
      const res = await fetch('https://slack.com/api/auth.test', {
        method: 'POST',
        headers: { authorization: `Bearer ${settings.slack_bot_token}` },
        cache: 'no-store',
      });
      const data = (await res.json()) as { ok: boolean; error?: string; team_id?: string };
      if (!data.ok) {
        return { status: 'ng', detail: t.slackRefused(String(data.error ?? res.status)), hint: t.slackRefusedHint };
      }
      if (data.team_id && data.team_id !== settings.slack_team_id) {
        return { status: 'ng', detail: t.slackTeamMismatch };
      }
      const granted = new Set((res.headers.get('x-oauth-scopes') ?? '').split(',').map((x) => x.trim()).filter(Boolean));
      const missing = granted.size === 0 ? [] : BOT_SCOPES.filter((sc) => !granted.has(sc));
      if (missing.length > 0) {
        return { status: 'ng', detail: t.slackMissing(missing.join(', ')), hint: t.slackMissingHint };
      }
      return { status: 'ok', detail: t.slackOk };
    }),

    step('cron', t.cron, async () => {
      const [r] = await sql()<{ last: Date | null }[]>`
        select greatest(
          (select max(started_at) from cron_runs where kind = 'daily'),
          (select max(last_success_at) from sync_state where kind = 'daily')
        ) as last
      `;
      const last = r?.last ?? null;
      if (last && Date.now() - last.getTime() < 30 * HOUR) return { status: 'ok', detail: t.cronLast(last.toISOString()) };
      if (!installedAt || Date.now() - installedAt.getTime() < 30 * HOUR) {
        return { status: 'ok', detail: t.cronWaiting };
      }
      return {
        status: 'ng',
        detail: last ? t.cronLastWas(last.toISOString()) : t.cronNever,
        hint: t.cronHint,
      };
    }),

    step('events', t.events, async () => {
      const [r] = await sql()<{ last: Date | null }[]>`select max(received_at) as last from event_inbox`;
      const last = r?.last ?? null;
      if (last && Date.now() - last.getTime() < 7 * 24 * HOUR) return { status: 'ok', detail: t.eventsLast(last.toISOString()) };
      return {
        status: 'warn',
        detail: last ? t.eventsLastWas(last.toISOString()) : t.eventsNever,
        hint: t.eventsHint,
      };
    }),

    step('license', t.license, async () => {
      const l = await licenseState();
      if (l.kind === 'licensed') return { status: 'ok', detail: t.licensed };
      if (l.kind === 'trial') return { status: 'ok', detail: t.trial(l.daysLeft) };
      return { status: 'warn', detail: t.expired, hint: t.expiredHint };
    }),

    step('errors', t.errors, async () => {
      const [r] = await sql()<{ n: number }[]>`select count(*)::int as n from app_errors where at > now() - interval '24 hours'`;
      return r.n === 0 ? { status: 'ok', detail: t.errorsNone } : { status: 'warn', detail: t.errorsN(r.n) };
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
export async function diagnosticsText(checksOrPromise: Check[] | Promise<Check[]>, t: T): Promise<string> {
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

  push(t.tApp,
    t.tVersion(APP_VERSION, update.latest?.version ?? null, update.staleDays),
    `${t.tRepo}: ${update.updateUrl ? 'GitHub' : (process.env.VERCEL_GIT_PROVIDER ?? '-')}`,
    `${t.tCommit}: ${process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? '-'}`,
    `${t.tRegion}: ${process.env.VERCEL_REGION ?? '-'}`,
    `${t.tWorkspace}: ${settings.slack_team_id ?? '-'}`,
    t.tSetup(setupStateOf(settings), settings.setup_completed_at ?? '-'),
    `${t.tSettings}: ${SETTING_KEYS.map((k) => `${k}=${settings[k] ? t.tYes : t.tNo}`).join(' ')}`);

  push(`${t.tLicense}: ${l.kind === 'licensed' ? t.tLicensed(String(l.payload.seats ?? '-')) : l.kind === 'trial' ? t.tTrial(l.daysLeft) : t.tExpired}`,
    `${t.tMembers}: ${members}`);

  push('', t.tChecks, ...checks.map((c) => `${MARK[c.status]} ${c.label}: ${c.detail}`));

  push('', t.tCapacity,
    t.tDb(dbProviderOf(env.databaseUrl), dbRegionOf(env.databaseUrl) ?? '-', Math.round(Number(db.n) / 1024 / 1024)),
    t.tFiles(Math.round(stored / 1024 / 1024), limits.totalBytes === null ? '-' : `${Math.round(limits.totalBytes / 1024 / 1024)} MB`));
  push(`${t.tFileStatus}: ${files.map((f) => `${f.status}=${f.n}`).join(' ') || '-'}`);
  push(t.tInbox(inbox.pending, inbox.failed));

  push('', t.tChannels);
  for (const c of channels) {
    push([
      c.channel_id,
      c.is_private ? t.tPrivate : t.tPublic,
      c.deleted_at ? t.tDeleted : c.hidden_at ? t.tHidden : c.is_archived ? t.tArchived : '',
      c.bot_is_member ? t.tBot : t.tNoBot,
      `${c.messages}`,
      `${iso(c.initial_done)} / ${iso(c.daily_done)} / ${iso(c.weekly_done)}`,
      c.last_error ? `${t.tError} ${redact(c.last_error, 200)}` : '',
    ].filter(Boolean).join(' | '));
  }

  push('', t.tRecentErrors(errors.length));
  for (const e of errors) {
    push(`${iso(e.at)} [${e.source}] ${e.message}`);
    if (e.detail) push(...e.detail.split('\n').slice(0, 4).map((x) => `    ${x}`));
  }
  return lines.join('\n');
}
