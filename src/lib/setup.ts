import 'server-only';
import { sql } from './db';

// 設定の案内画面を開けておく期間（docs/product-spec.md §5-2）。
//
// お客さんに合言葉を入れてもらうのをやめたので、Slack をつなぐまでは URL を知っている人なら誰でも設定できる。
// ずっと開けっぱなしにしないよう、デプロイごとに「最初に開いてから 24 時間」だけ開ける。
// 過ぎたら、Vercel で Redeploy すると、新しいデプロイの分としてまた 24 時間開く
// （Redeploy できるのはプロジェクトの持ち主だけ）。設定が終わったら、期間に関係なく閉じる（呼ぶ側で確かめる）。

export const SETUP_WINDOW_HOURS = 24;

function deploymentId(): string {
  return process.env.VERCEL_DEPLOYMENT_ID || 'local';
}

export async function isSetupOpen(): Promise<boolean> {
  const s = sql();
  const id = deploymentId();
  await s`insert into setup_window (deployment_id) values (${id}) on conflict (deployment_id) do nothing`;
  const [row] = await s<{ open: boolean }[]>`
    select opened_at > now() - make_interval(hours => ${SETUP_WINDOW_HOURS}) as open
    from setup_window where deployment_id = ${id}
  `;
  return row?.open ?? false;
}
