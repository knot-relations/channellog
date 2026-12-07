// アプリ（Vercel の関数）とデータベースの地域が違うときの知らせ（docs/product-spec.md §12）。
// 設定の案内画面と管理画面で出す。直し方は Vercel の設定を変えて Redeploy するだけ（DB は作り直さない）
import { dbProviderOf, DB_LABEL, regionLabel, regionMismatch } from '@/lib/dbProvider';

export default function RegionWarning({ databaseUrl, className }: { databaseUrl: string; className: string }) {
  const m = regionMismatch(databaseUrl, process.env.VERCEL_REGION);
  if (!m) return null;
  const label = DB_LABEL[dbProviderOf(databaseUrl)];
  return (
    <div className={className} role="status">
      <p>
        <strong>アプリとデータベース（{label}）の地域が違います。</strong>
        アプリは{regionLabel(m.app)}、データベースは{regionLabel(m.db)}にあるため、画面の表示が遅くなります（使うことはできます）。
      </p>
      <p>
        Vercel のプロジェクトの Settings → Functions の <strong>Function Region</strong> で、
        {m.suggest ? <><strong>{regionLabel(m.db)}（{m.suggest}）</strong>を</> : 'データベースにいちばん近い地域を'}
        選んで保存し、Deployments からいちばん上のデプロイを <strong>Redeploy</strong> してください。
      </p>
    </div>
  );
}
