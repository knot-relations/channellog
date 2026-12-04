import { notFound } from 'next/navigation';
import { cronSecretProblem, env } from '@/lib/env';
import { isSetupUnlocked } from '@/lib/setup';
import { getSettings, setupStateOf, type SetupState } from '@/lib/settings';
import { buildManifest } from '@/lib/slack/manifest';
import { createAppAction, manualAppAction, unlockAction } from './actions';

// 設定の案内画面（docs/product-spec.md §5）。設定が終わったら 404。

export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  wrong: '合言葉が違います。',
  locked: '合言葉の入力に何度も失敗しました。15 分ほど待ってからやり直してください。',
  expired: '時間が切れました。もう一度合言葉を入れてください。',
  config_token_format: '設定用トークンの形が違います。「xoxe.xoxp-」で始まる方（Access Token）を貼ってください。',
  slack_unreachable: 'Slack につながりませんでした。少し待ってからやり直してください。',
  manual_format: '入れた値の形が違います。Slack の Basic Information の画面から、そのままコピーしてください。',
  install_cancelled: 'インストールを取り消しました。',
  install_state: '途中で時間が切れました。もう一度「Slack にインストール」を押してください。',
  install_token: 'Slack からの応答を確かめられませんでした。もう一度「Slack にインストール」を押してください。',
  install_enterprise: 'Enterprise Grid の組織全体へのインストールには対応していません。ワークスペースを選んでインストールしてください。',
};

const SLACK_ERRORS: Record<string, string> = {
  invalid_auth: '設定用トークンが正しくありません。',
  not_authed: '設定用トークンが正しくありません。',
  token_expired: '設定用トークンの期限（12 時間）が切れています。作り直してください。',
  invalid_manifest: 'Slack がアプリの設定を受け付けませんでした。この画面の URL が Slack から開けるか（Vercel の保護がかかっていないか）確かめてください。',
  ratelimited: 'Slack が混み合っています。少し待ってからやり直してください。',
};

type Search = { error?: string; code?: string; manual?: string };

export default async function SetupPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;

  const secretProblem = cronSecretProblem();
  if (secretProblem) {
    return (
      <Card title="はじめに：合言葉を入れてください">
        <p className="login-error" role="alert">{secretProblem}。</p>
        <p>
          Vercel のプロジェクトの Settings → Environment Variables で、<code>CRON_SECRET</code> に
          32 文字以上のランダムな文字列を入れて、もう一度デプロイ（Redeploy）してください。
          この値が設定の案内画面の合言葉になります。
        </p>
      </Card>
    );
  }

  let state: SetupState;
  try {
    state = setupStateOf(await getSettings({ fresh: true }));
  } catch (e) {
    console.error('setup:', e instanceof Error ? e.message : e);
    return (
      <Card title="データベースを読めません">
        <p className="login-error" role="alert">データベースにつながらないか、中の設定を読めませんでした。</p>
        <p>
          Vercel のプロジェクトに Neon か Supabase がつながっているか（Storage）を確かめてください。
          途中で <code>CRON_SECRET</code> を変えた場合は、元の値に戻してください。
        </p>
      </Card>
    );
  }
  if (state === 'installed') notFound();

  const error = sp.error ? (sp.error === 'slack'
    ? `Slack でアプリを作れませんでした（${sp.code ?? 'unknown'}）。${SLACK_ERRORS[sp.code ?? ''] ?? ''}`
    : ERRORS[sp.error] ?? 'うまくいきませんでした。') : null;
  const errorView = error && <p className="login-error" role="alert">{error}</p>;

  if (!(await isSetupUnlocked())) {
    return (
      <Card title="設定をはじめます">
        <p>デプロイのときに入れた合言葉（<code>CRON_SECRET</code> の値）を入れてください。</p>
        {errorView}
        <form action={unlockAction} className="setup-form">
          <label>
            合言葉
            <input type="password" name="passphrase" required autoComplete="current-password" />
          </label>
          <button className="button button-primary" type="submit">次へ</button>
        </form>
      </Card>
    );
  }

  if (state === 'app_created') {
    return (
      <Card title="2/2 Slack にインストール">
        <p>Slack アプリができました。次に、ワークスペースにインストールします。</p>
        <p>
          Slack の承認画面で、<strong>見張りの通知を送るチャンネル</strong>を 1 つ選んでください
          （取り込みが止まったときなどに知らせます。それ以外は何も投稿しません）。
        </p>
        {errorView}
        <a className="button button-primary" href="/api/setup/install">Slack にインストール</a>
      </Card>
    );
  }

  const manifest = JSON.stringify(buildManifest(env.appUrl), null, 2);
  return (
    <Card title="1/2 Slack アプリを作る">
      <p>このアーカイブ専用の Slack アプリを、ワークスペースに自動で作ります。</p>
      <ol className="setup-steps">
        <li>
          <a href="https://api.slack.com/apps" target="_blank" rel="noreferrer">api.slack.com/apps</a> を開き、
          Slack のワークスペースの管理者のアカウントでログインする
        </li>
        <li>下のほうの「Your App Configuration Tokens」で <strong>Generate Token</strong> を押し、このワークスペースを選ぶ</li>
        <li>できた <strong>Access Token</strong>（<code>xoxe.xoxp-</code> で始まる方）をコピーして、下に貼る</li>
      </ol>
      <p className="setup-note">トークンはアプリを作るのに 1 回使うだけで、保存しません（12 時間で自動で切れます）。</p>
      {sp.manual ? null : errorView}
      <form action={createAppAction} className="setup-form">
        <label>
          設定用トークン（Access Token）
          <input type="password" name="config_token" required autoComplete="off" spellCheck={false} />
        </label>
        <button className="button button-primary" type="submit">Slack アプリを作る</button>
      </form>

      <details className="setup-manual" open={!!sp.manual}>
        <summary>設定用トークンを作れないとき（手で作る）</summary>
        <ol className="setup-steps">
          <li><a href="https://api.slack.com/apps?new_app=1" target="_blank" rel="noreferrer">api.slack.com/apps</a> で Create New App → From a manifest を選び、ワークスペースを選ぶ</li>
          <li>JSON のタブに、下の内容をそのまま貼って作る（配布 Manage Distribution は有効にしない）</li>
          <li>Basic Information の画面の App ID・Client ID・Client Secret・Signing Secret を下に入れる</li>
        </ol>
        <textarea className="setup-manifest" readOnly value={manifest} rows={12} />
        {sp.manual ? errorView : null}
        <form action={manualAppAction} className="setup-form">
          <label>App ID<input name="app_id" required autoComplete="off" spellCheck={false} /></label>
          <label>Client ID<input name="client_id" required autoComplete="off" spellCheck={false} /></label>
          <label>Client Secret<input type="password" name="client_secret" required autoComplete="off" /></label>
          <label>Signing Secret<input type="password" name="signing_secret" required autoComplete="off" /></label>
            <button className="button" type="submit">この値で続ける</button>
        </form>
      </details>
    </Card>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="login">
      <div className="login-card setup-card">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}
