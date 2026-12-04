-- 設定の案内画面で入る値（docs/product-spec.md §5・§6）
-- 値は CRON_SECRET から作った鍵で暗号化して入れる（src/lib/secrets.ts）。DB だけが漏れても Slack の鍵は読めない。

create table settings (
  key         text primary key,
  value       text not null,                 -- 暗号文（AES-256-GCM）
  updated_at  timestamptz not null default now()
);

-- 合言葉の打ち間違い。総当たりを止めるために数える（§5-2）
create table setup_failures (
  at          timestamptz not null default now()
);
create index setup_failures_at_idx on setup_failures (at);
