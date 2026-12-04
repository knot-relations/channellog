-- 鍵の元をアプリが自分で作って持つ（docs/product-spec.md §6）。
-- お客さんに CRON_SECRET を入れてもらうのをやめたため。環境変数に CRON_SECRET があるときはそちらを使い、
-- この表は使わない（先に CRON_SECRET で設定を済ませた環境を壊さないため）。

-- 鍵の元。1 行だけ。最初に要ったときにアプリが作る（src/lib/keys.ts）
create table if not exists app_secret (
  id int primary key check (id = 1),
  value text not null,
  created_at timestamptz not null default now()
);

-- 定期実行を外から呼ばれても、間を空けずに何度も動かないようにする（src/lib/cron.ts）
create table if not exists cron_runs (
  kind text primary key,
  started_at timestamptz not null
);

-- 設定の案内画面を開けておく期間。デプロイ（VERCEL_DEPLOYMENT_ID）ごとに、最初に開いてから 24 時間（src/lib/setup.ts）
create table if not exists setup_window (
  deployment_id text primary key,
  opened_at timestamptz not null default now()
);

alter table app_secret enable row level security;
alter table cron_runs enable row level security;
alter table setup_window enable row level security;
