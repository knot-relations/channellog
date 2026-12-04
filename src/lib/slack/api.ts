import 'server-only';
import { requireSlack } from '../settings';

// Slack Web API の薄い包み。読み取りしかしない（docs/spec.md §13）。
// 社内アプリなので conversations.history / replies は Tier 3（毎分 50 回以上）。
// 429 が返ったら Retry-After だけ待って続ける（§5-3）。

export class SlackApiError extends Error {
  constructor(public method: string, public code: string) {
    super(`${method}: ${code}`);
  }
}

type SlackResponse = {
  ok: boolean;
  error?: string;
  response_metadata?: { next_cursor?: string };
  [key: string]: unknown;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function slackCall<T extends SlackResponse = SlackResponse>(
  method: string,
  params: Record<string, string | number | boolean | undefined> = {},
  token?: string,
): Promise<T> {
  token ??= (await requireSlack()).botToken;
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) body.set(k, String(v));
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`https://slack.com/api/${method}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
      cache: 'no-store',
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') ?? '5');
      await sleep(Math.min(wait, 60) * 1000);
      continue;
    }
    if (!res.ok) {
      if (res.status >= 500 && attempt < 4) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      throw new SlackApiError(method, `http_${res.status}`);
    }
    const data = (await res.json()) as T;
    if (!data.ok) {
      if (data.error === 'ratelimited') {
        await sleep(5000);
        continue;
      }
      throw new SlackApiError(method, data.error ?? 'unknown_error');
    }
    return data;
  }
  throw new SlackApiError(method, 'ratelimited');
}

// ── 使う型（必要な列だけ） ──

export type SlackFile = {
  id: string;
  name?: string;
  title?: string;
  mimetype?: string;
  filetype?: string;
  size?: number;
  mode?: string; // 'hosted' | 'external' | 'snippet' | 'tombstone' | 'hidden_by_limit' など
  is_external?: boolean;
  url_private?: string;
  url_private_download?: string;
  thumb_360?: string;
  thumb_720?: string;
  original_w?: number;
  original_h?: number;
};

export type SlackReaction = { name: string; users: string[]; count: number };

export type SlackMessage = {
  type?: string;
  subtype?: string;
  ts: string;
  thread_ts?: string;
  user?: string;
  bot_id?: string;
  username?: string;
  text?: string;
  blocks?: unknown[];
  attachments?: unknown[];
  files?: SlackFile[];
  reactions?: SlackReaction[];
  reply_count?: number;
  latest_reply?: string;
  edited?: { user?: string; ts: string };
  hidden?: boolean;
  [key: string]: unknown;
};

export type SlackChannel = {
  id: string;
  name: string;
  is_private: boolean;
  is_archived: boolean;
  is_member: boolean;
  is_im?: boolean;
  is_mpim?: boolean;
  created?: number;
  topic?: { value: string };
  purpose?: { value: string };
};

export type SlackUser = {
  id: string;
  name: string;
  deleted?: boolean;
  is_bot?: boolean;
  is_app_user?: boolean;
  is_admin?: boolean;
  is_owner?: boolean;
  real_name?: string;
  profile?: { display_name?: string; real_name?: string; image_72?: string };
};
