-- 製品版のスキーマ（docs/product-spec.md §4）
--
-- お客さん専用の DB（Neon）なので、ほかのアプリと同居しない。表は public スキーマに置く。
-- 元の設計（共有の Supabase・db/original/）との違い：
--   専用ロール・権限・RLS は無し（DB 全部がこのアプリのもの）／pgroonga の代わりに pg_trgm／ファイル置き場は Vercel Blob
--
-- このファイルは、デプロイのビルドの最初に scripts/migrate.mjs が当てる。お客さんは SQL を流さない。
-- **一度配ったファイルは書き換えない。** 変えるときは次の番号のファイルを足す（足すだけの変更・§4・§8）。

-- 日本語の部分一致検索（§4-1）
create extension if not exists pg_trgm;

create table workspace (
  id            boolean primary key default true check (id),  -- 1 行だけ
  team_id       text not null,
  name          text not null,
  domain        text,
  icon_url      text,
  bot_user_id   text,
  updated_at    timestamptz not null default now()
);

create table users (
  user_id       text primary key,
  name          text not null default '',          -- ハンドル
  real_name     text not null default '',
  display_name  text not null default '',
  avatar_path   text,                              -- ファイル置き場のパス（avatars/<user_id>）
  avatar_source text,                              -- 取り込んだ元の URL（変わったら取り直す）
  is_bot        boolean not null default false,
  is_admin      boolean not null default false,    -- Slack の管理者・オーナー
  deleted       boolean not null default false,    -- Slack で無効化された
  updated_at    timestamptz not null default now()
);

create table channels (
  channel_id    text primary key,
  name          text not null,
  topic         text not null default '',
  purpose       text not null default '',
  is_private    boolean not null,
  is_archived   boolean not null default false,
  deleted_at    timestamptz,                       -- Slack でチャンネルが削除された
  bot_is_member boolean not null default false,
  created_at    timestamptz,                       -- Slack 上の作成日時
  first_seen_at timestamptz not null default now(), -- このアプリが初めて知った日時（見張りの猶予に使う）
  hidden_at     timestamptz,                       -- 管理者が非表示にした（spec §6・§8）
  hidden_by     text,
  updated_at    timestamptz not null default now()
);

-- 非公開チャンネルのメンバー（公開チャンネルは持たない・spec §6）
create table channel_members (
  channel_id    text not null references channels on delete cascade,
  user_id       text not null,
  primary key (channel_id, user_id)
);
create index channel_members_user_idx on channel_members (user_id);

create table messages (
  channel_id      text not null references channels on delete cascade,
  ts              text not null,                   -- Slack の ts（文字列のまま。数値にすると桁が落ちる）
  posted_at       timestamptz not null,            -- ts から作った日時（並べ替え・日付の絞り込み用）
  thread_ts       text,                            -- 返信なら親の ts。親自身は ts と同じ
  user_id         text,
  subtype         text,
  text            text not null default '',
  blocks          jsonb,
  attachments     jsonb,
  reactions       jsonb not null default '[]',     -- [{ name, users: [...], count }]
  reply_count     integer not null default 0,      -- Slack の値（表示は DB の返信数を数える）
  latest_reply    text,                            -- Slack の値
  replies_synced  text,                            -- 返信を取り込み終えた時点の latest_reply
  edited_at       timestamptz,
  deleted_at      timestamptz,                     -- 削除済み（画面・検索には出さない）
  last_seen_at    timestamptz not null default now(), -- 照合で最後に Slack 上で見えた日時
  raw             jsonb not null,
  primary key (channel_id, ts)
);
create index messages_channel_posted_idx on messages (channel_id, posted_at desc);
create index messages_thread_idx on messages (channel_id, thread_ts) where thread_ts is not null;
create index messages_user_idx on messages (user_id);
-- 部分一致（ILIKE）の索引。3 文字以上の語で効く（§4-1）
create index messages_text_trgm_idx on messages using gin (text gin_trgm_ops);

create table files (
  file_id       text primary key,
  channel_id    text not null,
  message_ts    text not null,
  name          text not null default '',
  title         text not null default '',
  mimetype      text,
  filetype      text,
  size          bigint,
  storage_path  text,
  -- pending: まだ / stored: 保存済み / failed: 失敗（再試行する） / too_large: 大きすぎる
  -- external: 外部サービスのファイル / hidden: 無料プランで既に見えない / deleted: Slack で削除
  status        text not null default 'pending',
  attempts      integer not null default 0,
  last_error    text,
  raw           jsonb not null,
  updated_at    timestamptz not null default now()
);
create index files_message_idx on files (channel_id, message_ts);
create index files_status_idx on files (status) where status in ('pending', 'failed');

create table emoji (
  name          text primary key,
  alias_for     text,                              -- 別名なら元の名前
  source_url    text,
  storage_path  text,
  updated_at    timestamptz not null default now()
);

-- 取り込みの進み具合（spec §5-3）
create table sync_state (
  channel_id      text not null references channels on delete cascade,
  kind            text not null check (kind in ('initial', 'daily', 'weekly')),
  cursor          text,                            -- Slack のページの続き
  pass_started_at timestamptz,                     -- いまの 1 周を始めた日時（削除の照合に使う）
  last_success_at timestamptz,                     -- 1 周を最後まで終えた日時
  last_error      text,
  last_error_at   timestamptz,
  primary key (channel_id, kind)
);

-- Events API で受け取ったもの（spec §5-2）
create table event_inbox (
  event_id      text primary key,
  payload       jsonb not null,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz,
  attempts      integer not null default 0,
  last_error    text
);
create index event_inbox_pending_idx on event_inbox (received_at) where processed_at is null;

-- 見張りの通知を同じ問題で送り続けないため（spec §9）
create table alert_state (
  key           text primary key,
  message       text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  last_sent_at  timestamptz
);
