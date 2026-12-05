import { after } from 'next/server';
import { sql } from '@/lib/db';
import { Deadline } from '@/lib/ingest/deadline';
import { processInbox, type EventContext } from '@/lib/ingest/events';
import { kickContinue } from '@/lib/cron';
import { canIngest } from '@/lib/license';
import { getSettings, setupStateOf } from '@/lib/settings';
import { verifySlackSignature } from '@/lib/slack/verify';
import { unsignedChallenge } from '@/lib/slack/urlVerification';

// Events API の受け口（docs/spec.md §5-2）。
// Slack は 3 秒以内に返事が無いと失敗とみなす。**保存だけして即座に返し**、処理は after() で。

export const maxDuration = 300;

export async function POST(req: Request) {
  const body = await req.text();
  const settings = await getSettings();

  // 設定の途中（Signing Secret をまだ持っていない）は、Slack の URL 確認だけに答える（product-spec §5-3）。
  // Slack はアプリを作る瞬間にこれを送ってくるが、その時点ではまだ署名を確かめる鍵が無い
  if (!settings.slack_signing_secret) {
    const challenge = unsignedChallenge(body);
    if (challenge === null) return new Response('not set up', { status: 503 });
    return Response.json({ challenge });
  }

  const ok = verifySlackSignature({
    signingSecret: settings.slack_signing_secret,
    timestamp: req.headers.get('x-slack-request-timestamp'),
    signature: req.headers.get('x-slack-signature'),
    body,
  });
  if (!ok) return new Response('invalid signature', { status: 401 });

  let payload: Record<string, any>;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response('bad request', { status: 400 });
  }

  if (payload.type === 'url_verification') {
    return Response.json({ challenge: payload.challenge });
  }
  if (payload.type !== 'event_callback' || typeof payload.event_id !== 'string') {
    return new Response('ignored');
  }
  // インストールが終わるまでは受け取らない（どのワークスペースのものか確かめられない）
  if (setupStateOf(settings) !== 'installed') return new Response('ignored');
  if (payload.team_id && payload.team_id !== settings.slack_team_id) {
    return new Response('wrong team', { status: 403 });
  }

  // 試用が終わってキーが無いときは受け取ったことにして捨てる（product-spec §9-2）。
  // 失敗で返すと Slack が再送を続け、やがてイベントの配信を止めてしまう
  if (!(await canIngest())) return new Response('ok');

  // 同じ event_id（Slack の再送）は入れない
  const s = sql();
  await s`
    insert into event_inbox (event_id, payload) values (${payload.event_id}, ${s.json(payload)})
    on conflict (event_id) do nothing
  `;

  after(async () => {
    const ctx: EventContext = { deadline: new Deadline(maxDuration - 20), needsRun: false };
    await processInbox(ctx.deadline, 50, ctx);
    // ボットが招待された・大きいファイルを回したとき：取り込みの実行をすぐ呼ぶ
    if (ctx.needsRun) await kickContinue();
  });

  return new Response('ok');
}
