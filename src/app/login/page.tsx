import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/auth';
import { Credit } from '@/components/Credit';
import { PRODUCT_NAME } from '@/lib/product';
import { setupState } from '@/lib/settings';
import { getT } from '@/lib/i18n';
import { pick } from '@/lib/lang';

// 設定が終わったかを毎回 DB で確かめる
export const dynamic = 'force-dynamic';


export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if ((await setupState({ fresh: true })) !== 'installed') redirect('/setup');
  if (await getViewer()) redirect('/');
  const { error } = await searchParams;
  const t = (await getT()).login;
  return (
    <div className="login">
      <div className="login-card">
        <h1>{PRODUCT_NAME}</h1>
        {error && <p className="login-error" role="alert">{pick(t.errors, error) ?? t.failed}</p>}
        <a className="button button-primary" href="/api/auth/login">{t.button}</a>
      </div>
      <Credit />
    </div>
  );
}
