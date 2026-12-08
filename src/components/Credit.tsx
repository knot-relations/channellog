import { Suspense } from 'react';
import { getLang, getT } from '@/lib/i18n';
import { PRODUCT_NAME, productPage, termsPage } from '@/lib/product';
import { LangSwitch } from './LangSwitch';

// 作り手の表示と、Slack の公式の製品ではないことの断り（docs/product-spec.md §10-2）。言語の切り替えもここに置く。
// リンクは noreferrer：開いても、このアプリのアドレスを当社の HP に伝えない（お客さんの情報は受け取らない・§9-3）
export async function Credit() {
  const lang = await getLang();
  const t = await getT();
  return (
    <footer className="credit">
      <p>
        <a href={productPage(lang)} target="_blank" rel="noopener noreferrer">{PRODUCT_NAME} · {t.credit.vendor}</a>
        {' · '}
        <a href={termsPage(lang)} target="_blank" rel="noopener noreferrer">{t.credit.terms}</a>
        {' · '}
        <Suspense><LangSwitch to={lang === 'ja' ? 'en' : 'ja'} label={t.switchTo} /></Suspense>
      </p>
      <p>{t.credit.trademark}</p>
    </footer>
  );
}
