import 'server-only';
import { sql } from './db';
import { getSettings, setSettings } from './settings';
import { limitsFor, type Limits } from './capacityRules';

// 容量の見張り（docs/product-spec.md §7）。決まりは capacityRules.ts。

export async function limitsLifted(): Promise<boolean> {
  return (await getSettings()).storage_limit === 'off';
}

export async function currentLimits(): Promise<Limits> {
  return limitsFor(await limitsLifted());
}

// 保存済みのファイルの合計（Blob に入っている量の目安。アイコン・絵文字は含まない）
export async function storedBytes(): Promise<number> {
  const [r] = await sql()<{ n: string | null }[]>`
    select coalesce(sum(size), 0)::bigint as n from files where status = 'stored'
  `;
  return Number(r?.n ?? 0);
}

// 上限を外す・戻す。外したときは、上限のために保存しなかったファイルのうち、
// Slack でまだ見えるもの（無料プランの 90 日より手前）を取り直す（§7-1）
export async function setLimitsLifted(lifted: boolean): Promise<number> {
  await setSettings({ storage_limit: lifted ? 'off' : 'on' });
  if (!lifted) return 0;
  const limits = limitsFor(true);
  const rows = await sql()`
    update files f set status = 'pending', attempts = 0, last_error = null, updated_at = now()
    from messages m
    where m.channel_id = f.channel_id and m.ts = f.message_ts
      and m.posted_at > now() - interval '85 days'
      and (f.status = 'skipped' or (f.status = 'too_large' and coalesce(f.size, 0) <= ${limits.fileBytes}))
    returning f.file_id
  `;
  return rows.length;
}
