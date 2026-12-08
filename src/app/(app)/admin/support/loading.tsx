import { getT } from '@/lib/i18n';

// 管理画面から「自己診断と問い合わせ」を押したとき、すぐに画面を切り替える（中身は page.tsx があとから流し込む）
export default async function Loading() {
  const t = (await getT()).support;
  return (
    <div className="admin">
      <header className="channel-head">
        <div className="channel-title"><h1>{t.title}</h1></div>
      </header>
      <div className="admin-body">
        <section>
          <h2>{t.diagnostics}</h2>
          <p role="status" aria-live="polite">{t.running}</p>
        </section>
      </div>
    </div>
  );
}
