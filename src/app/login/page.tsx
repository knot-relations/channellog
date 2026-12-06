import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/auth';
import { Credit } from '@/components/Credit';
import { PRODUCT_NAME } from '@/lib/product';
import { setupState } from '@/lib/settings';

// 設定が終わったかを毎回 DB で確かめる
export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  cancelled: 'ログインを取り消しました。',
  state: 'ログインの途中で時間が切れました。もう一度お試しください。',
  nonce: 'ログインの途中で時間が切れました。もう一度お試しください。',
  token: 'Slack からの応答を確認できませんでした。もう一度お試しください。',
  team: 'このワークスペースのアカウントではありません。',
  inactive: 'このアカウントではログインできません。',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if ((await setupState({ fresh: true })) !== 'installed') redirect('/setup');
  if (await getViewer()) redirect('/');
  const { error } = await searchParams;
  return (
    <div className="login">
      <div className="login-card">
        <h1>{PRODUCT_NAME}</h1>
        <p>ワークスペースの過去のメッセージとファイルを読めます。Slack のアカウントでログインしてください。</p>
        {error && <p className="login-error" role="alert">{ERRORS[error] ?? 'ログインできませんでした。'}</p>}
        <a className="button button-primary" href="/api/auth/login">Slack でログイン</a>
      </div>
      <Credit />
    </div>
  );
}
