-- 1 ファイル 50MB の上限をやめた（docs/product-spec.md §7-1）。
-- その上限で保存しなかったファイルのうち、Slack でまだ見えるもの（無料プランの 90 日より手前）を取り直す。
-- 表の形は変えない（中身を戻すだけ）。

update files f
set status = 'pending', attempts = 0, last_error = null, updated_at = now()
from messages m
where m.channel_id = f.channel_id and m.ts = f.message_ts
  and m.posted_at > now() - interval '85 days'
  and f.status = 'too_large'
  and coalesce(f.size, 0) <= 1024 * 1024 * 1024;
