-- どの表も行単位のセキュリティ（RLS）を有効にする（docs/product-spec.md §4）
--
-- Supabase では public スキーマの表が Data API（REST）からも読めるようになっていて、
-- 鍵（anon key）を知っている人に中身が見えてしまう。RLS を有効にして許可（policy）を 1 つも作らなければ、
-- Data API からは何も読めない・書けない。
-- このアプリは表の持ち主として直接つなぐので、RLS の影響を受けない（持ち主には RLS がかからない）。
-- Neon でも害は無い。**表を足すときは、同じファイルで RLS も有効にする**（test/security.test.ts が見張る）。

alter table workspace       enable row level security;
alter table users           enable row level security;
alter table channels        enable row level security;
alter table channel_members enable row level security;
alter table messages        enable row level security;
alter table files           enable row level security;
alter table emoji           enable row level security;
alter table sync_state      enable row level security;
alter table event_inbox     enable row level security;
alter table alert_state     enable row level security;
alter table settings        enable row level security;
alter table setup_failures  enable row level security;
