import 'server-only';
import { recordError } from './appErrors';
import { sql } from './db';
import { env } from './env';
import { requireSlack } from './settings';
import { currentLimits, storedBytes } from './capacity';
import { WARN_RATIO } from './capacityRules';
import { dbProviderOf, DB_LABEL, FREE_DB_BYTES } from './dbProvider';
import { licenseState, memberCount } from './license';
import { TRIAL_WARN_DAYS } from './licenseKey';
import { UPDATE_STALE_DAYS, updateState } from './updates';

// 見張り（docs/spec.md §9）。黙って止まるのがいちばん怖い。
// 問題が無ければ何も送らない。同じ問題は初回と、その後 3 日ごとに 1 回だけ（once のものは初回だけ）。
// 通知に書くのは「何が・どこで・いつから」まで。メッセージの本文やファイルの中身は書かない。

const RESEND_DAYS = 3;

type Problem = { key: string; message: string; once?: boolean };

export async function findProblems(): Promise<Problem[]> {
  const s = sql();
  const problems: Problem[] = [];

  // ライセンス（product-spec §9-2）。止まっているあいだは、チャンネルごとの「取り込めていない」は出さない
  const license = await licenseState();
  const stopped = license.kind === 'expired';
  const day = (d: Date) => d.toISOString().slice(0, 10);
  if (license.kind === 'trial' && license.daysLeft <= TRIAL_WARN_DAYS) {
    problems.push({
      key: 'license:ending', once: true,
      message: `試用の期間があと ${license.daysLeft} 日（${day(license.endsAt)} まで）で終わります。` +
        `終わると新しいメッセージの取り込みを止めます（読むのはそのままできます）。管理画面から購入できます`,
    });
  }
  if (stopped) {
    problems.push({
      key: 'license:stopped', once: true,
      message: `試用の期間が ${day(license.endedAt)} に終わったため、新しいメッセージの取り込みを止めています。` +
        `管理画面から購入してキーを入れると、止まっていたあいだの分も取り込み直します`,
    });
  }
  if (license.kind === 'licensed' && license.payload.seats !== null) {
    const members = await memberCount();
    if (members > license.payload.seats) {
      problems.push({
        key: 'license:seats',
        message: `ワークスペースの人数（${members} 人）が、ライセンスの人数（${license.payload.seats} 人）を超えています。取り込みは続けます`,
      });
    }
  }

  // 取り込み（初回か毎日の照合）が 2 日以上成功していないチャンネル
  const stale = await s<{ channel_id: string; name: string; last: Date | null; err: string | null }[]>`
    select c.channel_id, c.name,
      greatest(i.last_success_at, d.last_success_at) as last,
      coalesce(d.last_error, i.last_error) as err
    from channels c
    left join sync_state i on i.channel_id = c.channel_id and i.kind = 'initial'
    left join sync_state d on d.channel_id = c.channel_id and d.kind = 'daily'
    where c.bot_is_member and c.deleted_at is null and c.hidden_at is null
      and c.first_seen_at < now() - interval '2 days'
      and coalesce(greatest(i.last_success_at, d.last_success_at), '-infinity') < now() - interval '2 days'
  `;
  for (const r of stopped ? [] : stale) {
    const since = r.last ? `${r.last.toISOString().slice(0, 10)} 以降` : 'まだ一度も';
    problems.push({
      key: `stale:${r.channel_id}`,
      message: `#${r.name} の取り込みが ${since} 成功していません${r.err ? `（${r.err}）` : ''}`,
    });
  }

  // ボットが外された非公開チャンネル
  const left = await s<{ channel_id: string; name: string }[]>`
    select channel_id, name from channels
    where is_private and not bot_is_member and deleted_at is null and not is_archived and hidden_at is null
  `;
  for (const r of left) {
    problems.push({
      key: `left:${r.channel_id}`,
      message: `非公開チャンネル #${r.name} にボットがいません。以降は取り込まれません`,
    });
  }

  // 処理されずに溜まったイベント
  const [inbox] = await s<{ n: number }[]>`
    select count(*)::int as n from event_inbox
    where processed_at is null and received_at < now() - interval '1 day'
  `;
  if (inbox.n > 0) {
    problems.push({ key: 'inbox', message: `Slack から届いたイベントが ${inbox.n} 件、1 日以上処理されていません` });
  }

  // 保存に失敗し続けているファイル
  const [failed] = await s<{ n: number }[]>`
    select count(*)::int as n from files where status = 'failed' and attempts >= 5
  `;
  if (failed.n > 0) {
    problems.push({ key: 'files', message: `ファイル ${failed.n} 件の保存に失敗しています` });
  }

  // 容量（docs/product-spec.md §7）
  const limits = await currentLimits();
  const LIFT_HINT = 'Vercel が有料プラン（Pro など）なら、管理画面で上限を外せます';
  if (limits.totalBytes !== null) {
    const used = await storedBytes();
    const pct = Math.floor((used / limits.totalBytes) * 100);
    if (used >= limits.totalBytes * WARN_RATIO) {
      problems.push({ key: 'blob_usage', message: `ファイルの保存量が上限の ${pct}% です。${LIFT_HINT}` });
    }
  }
  const [skipped] = await s<{ n: number }[]>`select count(*)::int as n from files where status = 'skipped'`;
  if (skipped.n > 0 && limits.totalBytes !== null) {
    problems.push({ key: 'blob_skipped', message: `容量の上限のため、ファイル ${skipped.n} 件を保存していません。${LIFT_HINT}` });
  }
  const provider = dbProviderOf(env.databaseUrl);
  const dbLimit = FREE_DB_BYTES[provider];
  if (dbLimit !== null) {
    const [db] = await s<{ n: string }[]>`select pg_database_size(current_database())::bigint as n`;
    const used = Number(db.n);
    if (used >= dbLimit * WARN_RATIO) {
      problems.push({
        key: 'db_usage',
        message: `DB の大きさが ${DB_LABEL[provider]} の無料プランの上限の ${Math.floor((used / dbLimit) * 100)}% です。` +
          `無料プランのままだと、上限で取り込みが止まります（有料プランなら気にしなくて構いません）`,
      });
    }
  }

  // 自動の更新（product-spec §8-2）。新しい版が出てから 14 日たっても入っていない
  const update = await updateState();
  if (update.latest && update.staleDays !== null && update.staleDays >= UPDATE_STALE_DAYS) {
    problems.push({
      key: `update:${update.latest.version}`,
      message: `新しい版（${update.latest.version}）が出てから ${update.staleDays} 日たちましたが、まだ入っていません（今は ${update.current}）。` +
        `自動の更新が止まっているかもしれません。管理画面の「今すぐ更新する」から更新できます`,
    });
  }

  return problems;
}

export async function checkAndAlert(): Promise<number> {
  const s = sql();
  const problems = await findProblems();
  const keys = problems.map((p) => p.key);

  // 解消したものは消す（次にまた起きたら初回として送る）
  if (keys.length > 0) await s`delete from alert_state where key not in ${s(keys)}`;
  else await s`delete from alert_state`;

  const toSend: Problem[] = [];
  for (const p of problems) {
    const [row] = await s<{ last_sent_at: Date | null }[]>`
      insert into alert_state (key, message) values (${p.key}, ${p.message})
      on conflict (key) do update set message = excluded.message, last_seen_at = now()
      returning last_sent_at
    `;
    const due = !row.last_sent_at ||
      (!p.once && row.last_sent_at.getTime() < Date.now() - RESEND_DAYS * 24 * 60 * 60 * 1000);
    if (due) toSend.push(p);
  }
  const { alertWebhookUrl } = await requireSlack();
  if (toSend.length === 0 || !alertWebhookUrl) return 0;

  const text = [
    ':warning: *Slack アーカイブの見張りから*',
    ...toSend.map((p) => `• ${p.message}`),
    `管理画面: ${env.appUrl}/admin`,
  ].join('\n');
  const res = await fetch(alertWebhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) await recordError('alert', new Error(`通知の Webhook が ${res.status} を返しました`));
  if (res.ok) {
    await s`update alert_state set last_sent_at = now() where key in ${s(toSend.map((p) => p.key))}`;
  }
  return toSend.length;
}
