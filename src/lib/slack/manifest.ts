// Slack アプリの設定（manifest）を、このアプリの URL で組み立てる（docs/product-spec.md §5）。
// 設定の案内画面が apps.manifest.create に渡す。手で作るときは案内画面に出す JSON を貼る。
// テストから読むので server-only にしない。
//
// 「配布（Public Distribution）」は有効にしない＝社内アプリのまま（読み取りの制限を受けないため・§1）。
// 書き込みの権限は持たない（Slack に書き込まない）。通知だけは incoming-webhook（インストール時に選んだ 1 チャンネルだけ）。

import type { Lang } from '../lang';
import { messages } from '../messages';

export const BOT_SCOPES = [
  // 読み取り
  'channels:read',
  'channels:history',
  'channels:join', // 公開チャンネルに自分で入る（読むため）
  'groups:read',
  'groups:history',
  'files:read',
  'reactions:read',
  'users:read',
  'emoji:read',
  'team:read',
  // 状態の通知だけ
  'incoming-webhook',
] as const;

// Sign in with Slack
export const USER_SCOPES = ['openid', 'profile'] as const;

export const BOT_EVENTS = [
  'message.channels',
  'message.groups',
  'reaction_added',
  'reaction_removed',
  'member_joined_channel',
  'member_left_channel',
  'channel_created',
  'channel_rename',
  'channel_archive',
  'channel_unarchive',
  'channel_deleted',
  'channel_left',
  'group_rename',
  'group_archive',
  'group_unarchive',
  'group_deleted',
  'group_left',
  'user_change',
  'team_join',
  'emoji_changed',
] as const;

export function loginRedirectUrl(appUrl: string) {
  return `${appUrl}/api/auth/callback`;
}
export function installRedirectUrl(appUrl: string) {
  return `${appUrl}/api/setup/callback`;
}

export function buildManifest(appUrl: string, lang: Lang = 'ja') {
  return {
    display_information: {
      name: 'ChannelLog',
      description: messages[lang].manifestDescription,
      background_color: '#1f3a3d',
    },
    features: {
      bot_user: { display_name: 'channellog', always_online: false },
    },
    oauth_config: {
      redirect_urls: [loginRedirectUrl(appUrl), installRedirectUrl(appUrl)],
      scopes: { bot: [...BOT_SCOPES], user: [...USER_SCOPES] },
    },
    settings: {
      event_subscriptions: {
        request_url: `${appUrl}/api/slack/events`,
        bot_events: [...BOT_EVENTS],
      },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}
