// 管理画面から「自己診断と問い合わせ」を押したとき、すぐに画面を切り替える（中身は page.tsx があとから流し込む）
export default function Loading() {
  return (
    <div className="admin">
      <header className="channel-head">
        <div className="channel-title"><h1>サポート</h1></div>
      </header>
      <div className="admin-body">
        <section>
          <h2>自己診断</h2>
          <p role="status" aria-live="polite">診断しています…（数秒かかります）</p>
        </section>
      </div>
    </div>
  );
}
