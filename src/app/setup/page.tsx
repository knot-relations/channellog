import { notFound } from 'next/navigation';
import { env } from '@/lib/env';
import { isSetupOpen, SETUP_WINDOW_HOURS } from '@/lib/setup';
import { getSettings, setupStateOf, type SetupState } from '@/lib/settings';
import { buildManifest } from '@/lib/slack/manifest';
import { dbProviderOf, DB_LABEL, farDbRegion, regionLabel } from '@/lib/dbProvider';
import { createAppAction, manualAppAction } from './actions';

// 設定の案内画面（docs/product-spec.md §5）。設定が終わったら 404。

export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  config_token_format: '設定用トークンの形が違います。Slack の画面の「Access Token」（xoxe.xoxp- で始まる方）をコピーして貼ってください。',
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

  let state: SetupState;
  try {
    state = setupStateOf(await getSettings({ fresh: true }));
  } catch (e) {
    console.error('setup:', e instanceof Error ? e.message : e);
    return (
      <Card title="データベースを読めません">
        <p className="login-error" role="alert">データベースにつながらないか、中の設定を読めませんでした。</p>
        <p>
          Vercel のプロジェクトに Neon がつながっているか（Storage）を確かめてください。
          環境変数に <code>CRON_SECRET</code> を入れている場合は、途中で値を変えていないか確かめてください（変えたなら元の値に戻してください）。
        </p>
      </Card>
    );
  }
  if (state === 'installed') notFound();

  const error = sp.error ? (sp.error === 'slack'
    ? `Slack でアプリを作れませんでした（${sp.code ?? 'unknown'}）。${SLACK_ERRORS[sp.code ?? ''] ?? ''}`
    : ERRORS[sp.error] ?? 'うまくいきませんでした。') : null;
  const errorView = error && <p className="login-error" role="alert">{error}</p>;

  if (!(await isSetupOpen())) {
    return (
      <Card title="設定の期間が過ぎました">
        <p>
          安全のため、設定の画面はデプロイしてから {SETUP_WINDOW_HOURS} 時間だけ開いています。
        </p>
        <p>
          Vercel のプロジェクトの <strong>Deployments</strong> で、いちばん上のデプロイの「…」から <strong>Redeploy</strong> を押してください。
          終わったらこの画面を開き直すと、また {SETUP_WINDOW_HOURS} 時間開きます（ここまでの設定は残っています）。
        </p>
      </Card>
    );
  }

  const regionWarning = <DbRegionWarning />;

  if (state === 'app_created') {
    return (
      <Card title="2/2 Slack にインストール">
        {regionWarning}
        <p>Slack アプリができました。次に、ワークスペースにインストールします。</p>
        <p>
          次の Slack の画面で、<strong>投稿先のチャンネル</strong>を聞かれます。
          ChannelLog が止まったとき（エラーや容量の上限など）に、お知らせを送るチャンネルです。
          めったに届かず、それ以外は何も投稿しません。
        </p>
        <p>
          管理者が見るチャンネルを選んでください。先に「#channellog-お知らせ」のような専用のチャンネルを作っておくと、迷わずに選べます。
          選んだチャンネルには、確認のメッセージが 1 通届きます。
        </p>
        {errorView}
        <a className="button button-primary" href="/api/setup/install">Slack にインストール</a>
      </Card>
    );
  }

  const manifest = JSON.stringify(buildManifest(env.appUrl), null, 2);
  return (
    <Card title="1/2 Slack アプリを作る">
      {regionWarning}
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

// DB がシンガポール以外に作られていたら、取り込みを始める前に知らせる（作り直すなら今がいちばん楽）
function DbRegionWarning() {
  const region = farDbRegion(env.databaseUrl);
  if (!region) return null;
  const label = DB_LABEL[dbProviderOf(env.databaseUrl)];
  return (
    <div className="setup-warning" role="alert">
      <p>
        <strong>DB（{label}）が{regionLabel(region)}に作られています。</strong>
        このアプリはシンガポールで動くため、このままだと画面の表示が遅くなります（使うことはできます）。
      </p>
      <p>
        作り直すなら、Slack をつなぐ前の今がいちばん簡単です。Vercel のプロジェクトの Storage で今の DB を外して消し、
        {label} を地域 <strong>Singapore</strong> で作り直してこのプロジェクトにつなぎ、Redeploy してから、この画面を開き直してください。
      </p>
    </div>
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
