import { PRODUCT_NAME, PRODUCT_PAGE, TERMS_PAGE, VENDOR_NAME } from '@/lib/product';

// 作り手の表示と、Slack の公式の製品ではないことの断り（docs/product-spec.md §10-2）。
// リンクは noreferrer：開いても、このアプリのアドレスを当社の HP に伝えない（お客さんの情報は受け取らない・§9-3）
export function Credit() {
  return (
    <footer className="credit">
      <p>
        <a href={PRODUCT_PAGE} target="_blank" rel="noopener noreferrer">{PRODUCT_NAME} · {VENDOR_NAME}</a>
        {' · '}
        <a href={TERMS_PAGE} target="_blank" rel="noopener noreferrer">利用規約</a>
      </p>
      <p>Slack は Slack Technologies, LLC の商標です。本製品は Slack の公式製品ではありません。</p>
    </footer>
  );
}
