import 'server-only';
import { cache } from 'react';
import { sql } from './db';

// 閲覧権限の判定は**ここ 1 か所**（docs/spec.md §6）。
// 一覧・スレッド・検索・ファイル・メッセージのリンクは、すべてこの結果で絞る。
//
//   公開チャンネル  … ワークスペースの全員
//   非公開チャンネル … channel_members に今載っている人だけ
//
// 管理者にも特権は無い（Slack と同じ）。
//
// 管理者が非表示にしたチャンネル（channels.hidden_at）は、誰にも見せない（管理者自身にも）。
// 戻すのは管理画面から。

export const visibleChannelIds = cache(async (userId: string): Promise<string[]> => {
  const rows = await sql()<{ channel_id: string }[]>`
    select c.channel_id
    from channels c
    where c.hidden_at is null
      and (
        not c.is_private
        or exists (
          select 1 from channel_members m
          where m.channel_id = c.channel_id and m.user_id = ${userId}
        )
      )
  `;
  return rows.map((r) => r.channel_id);
});

export async function canSeeChannel(userId: string, channelId: string): Promise<boolean> {
  return (await visibleChannelIds(userId)).includes(channelId);
}

// 書き出し（docs/product-spec.md §10-1）で入れてよいチャンネル。
// 見られるチャンネルと同じ決まり（公開は全員・非公開はメンバーだけ）だが、**非表示にしたチャンネルも入れる**
// （終わった話を非表示にしても、過去の記録としては取り出したいため。管理者だけが使う）。
export async function exportableChannelIds(userId: string): Promise<string[]> {
  const rows = await sql()<{ channel_id: string }[]>`
    select c.channel_id
    from channels c
    where not c.is_private
       or exists (
         select 1 from channel_members m
         where m.channel_id = c.channel_id and m.user_id = ${userId}
       )
  `;
  return rows.map((r) => r.channel_id);
}
