import 'server-only';
import { sql } from './db';
import { keys } from './keys';
import { decryptValue, encryptValue } from './secrets';

// 設定の案内画面で入る値（docs/product-spec.md §6）。DB の settings に暗号化して置く。

export type SettingKey =
  | 'slack_app_id'
  | 'slack_client_id'
  | 'slack_client_secret'
  | 'slack_signing_secret'
  | 'slack_bot_token'
  | 'slack_team_id'
  | 'slack_bot_user_id'
  | 'alert_webhook_url'
  | 'alert_channel' // お知らせの送り先のチャンネルの名前（#…）。インストールのときに Slack が返す
  | 'alert_channel_id'
  | 'storage_limit' // ファイルの保存量の上限。無ければ既定（無料プランの上限）。'off' で外す（§7）
  | 'setup_completed_at'
  | 'license_key'
  | 'seats_over_since' // 人数がライセンスの上限を超えた最初の日時（ISO）。超えていなければ空（§9-1）
  | 'update_workflow' // 自動の更新のワークフローを入れたか（§8-1）
  | 'notify_lang'; // Slack への通知の言語（ja / en）。インストールした人の画面の言語から始め、管理画面で変えられる

export type Settings = Partial<Record<SettingKey, string>>;

// 設定が終わったあとは変わらないので、少しのあいだ覚えておく（取り込みのたびに DB を読まない）。
// 設定の途中は覚えない（案内画面の次の手順がすぐ見えるように）
const TTL_MS = 60_000;
let cached: { at: number; value: Settings } | null = null;

export async function getSettings(opts: { fresh?: boolean } = {}): Promise<Settings> {
  if (!opts.fresh && cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const rows = await sql()<{ key: string; value: string }[]>`select key, value from settings`;
  const key = (await keys()).settings;
  const value: Settings = {};
  for (const r of rows) {
    const v = decryptValue(key, r.key, r.value);
    if (v === null) {
      throw new Error('DB の設定を読めません（鍵の元が変わった可能性があります・docs/product-spec.md §6） / Can\'t read the settings in the database (the key source may have changed)');
    }
    value[r.key as SettingKey] = v;
  }
  cached = value.setup_completed_at ? { at: Date.now(), value } : null;
  return value;
}

export async function setSettings(values: Settings): Promise<void> {
  const key = (await keys()).settings;
  const s = sql();
  await s.begin(async (tx) => {
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined) continue;
      await tx`
        insert into settings (key, value) values (${k}, ${encryptValue(key, k, v)})
        on conflict (key) do update set value = excluded.value, updated_at = now()
      `;
    }
  });
  cached = null;
}

export type SetupState = 'none' | 'app_created' | 'installed';

export function setupStateOf(s: Settings): SetupState {
  if (s.setup_completed_at && s.slack_bot_token && s.slack_team_id) return 'installed';
  if (s.slack_client_id && s.slack_client_secret && s.slack_signing_secret) return 'app_created';
  return 'none';
}

export async function setupState(opts: { fresh?: boolean } = {}): Promise<SetupState> {
  return setupStateOf(await getSettings(opts));
}

export type SlackSettings = {
  clientId: string;
  clientSecret: string;
  signingSecret: string;
  botToken: string;
  teamId: string;
  alertWebhookUrl: string | null;
};

export class NotSetUpError extends Error {
  constructor() {
    super('まだ Slack とつないでいません（/setup） / Not connected to Slack yet (/setup)');
  }
}

// 設定が終わっていなければ投げる
export async function requireSlack(): Promise<SlackSettings> {
  const s = await getSettings();
  if (setupStateOf(s) !== 'installed') throw new NotSetUpError();
  return {
    clientId: s.slack_client_id!,
    clientSecret: s.slack_client_secret!,
    signingSecret: s.slack_signing_secret!,
    botToken: s.slack_bot_token!,
    teamId: s.slack_team_id!,
    alertWebhookUrl: s.alert_webhook_url || null,
  };
}
