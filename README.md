# chat-archive（仮の名前）

Slack の無料プランで見えなくなる過去のメッセージとファイルを自動で取り込み、
**チーム全員が Slack と同じ権限で**、Slack と同じような画面で読める Web アプリです。

アプリも、取り込んだメッセージとファイルも、**あなたの Vercel の中だけ**に置かれます。
作者のサーバーにはデータを送りません。

## 入れ方

導入の手順（画面の写真つき）は製品のページにあります。

1. 下の「Deploy」ボタンを押す
2. DB（Neon）とファイル置き場（Blob）が自動で作られる。地域はどちらも **Singapore** を選ぶ
3. `CRON_SECRET` に 32 文字以上のランダムな文字列を貼る（設定画面の合言葉になります）
4. デプロイが終わったら URL を開き、案内に沿って Slack をつなぐ

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Frioone-lgtm%2Fchat-archive-dist&project-name=chat-archive&repository-name=chat-archive&env=CRON_SECRET&envDescription=32%E6%96%87%E5%AD%97%E4%BB%A5%E4%B8%8A%E3%81%AE%E3%83%A9%E3%83%B3%E3%83%80%E3%83%A0%E3%81%AA%E6%96%87%E5%AD%97%E5%88%97%EF%BC%88%E8%A8%AD%E5%AE%9A%E7%94%BB%E9%9D%A2%E3%81%AE%E5%90%88%E8%A8%80%E8%91%89%E3%81%AB%E3%81%AA%E3%82%8A%E3%81%BE%E3%81%99%E3%80%82Learn+More+%E3%82%92%E6%8A%BC%E3%81%99%E3%81%A8%E4%BD%9C%E3%82%8C%E3%81%BE%E3%81%99%EF%BC%89&envLink=https%3A%2F%2Fgenerate-secret.vercel.app%2F32&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%2C%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D)

## 使うには

このリポジトリのソースは読めますが、**使うには購入が必要です**（[`LICENSE`](./LICENSE)）。
