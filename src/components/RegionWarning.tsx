// アプリ（Vercel の関数）とデータベースの地域が違うときの知らせ（docs/product-spec.md §12）。
// 設定の案内画面と管理画面で出す。直し方は Vercel の設定を変えて Redeploy するだけ（DB は作り直さない）
import { dbProviderOf, DB_LABEL, regionLabel, regionMismatch } from '@/lib/dbProvider';
import { getT } from '@/lib/i18n';

export default async function RegionWarning({ databaseUrl, className }: { databaseUrl: string; className: string }) {
  const m = regionMismatch(databaseUrl, process.env.VERCEL_REGION);
  if (!m) return null;
  const t = (await getT()).region;
  const label = DB_LABEL[dbProviderOf(databaseUrl)];
  const name = (r: string) => regionLabel(r, t.names);
  return (
    <div className={className} role="status">
      <p>
        <strong>{t.mismatch(label)}</strong>
        {t.slow(name(m.app), name(m.db))}
      </p>
      <p>
        {t.fixBefore}<strong>Function Region</strong>
        {t.fixChoose(m.suggest ? t.withCode(name(m.db), m.suggest) : t.nearest)}
        {t.fixAfter}<strong>Redeploy</strong>{t.fixEnd}
      </p>
    </div>
  );
}
