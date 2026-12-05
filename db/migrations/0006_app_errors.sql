-- 不具合への備え（docs/product-spec.md §9-5）。
-- アプリの中で起きたエラーを、お客さんの DB に直近の分だけ残す（Vercel の無料プランのログは 1 時間で消えるため）。
-- メッセージの本文やトークンは書かない（書く前に src/lib/redact.ts で伏せる）。
create table if not exists app_errors (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  source     text not null,          -- どこで（sync / file / event / cron / alert / request:<ルート>）
  message    text not null,          -- エラーの文（伏せたもの）
  detail     text                    -- 補足（チャンネルの ID・スタックなど。伏せたもの）
);
create index if not exists app_errors_at on app_errors (at desc);
alter table app_errors enable row level security;
