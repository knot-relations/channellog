# ChannelLog

Slack の無料プランで見えなくなる過去のメッセージとファイルを自動で取り込み、
**チーム全員が Slack と同じ権限で**、Slack と同じような画面で読める Web アプリです。

アプリも、取り込んだメッセージとファイルも、**あなたの Vercel の中だけ**に置かれます。
提供元（株式会社Knot Relations）のサーバーにはデータを送りません。

## 入れ方

導入の手順（画面の写真つき）は製品のページにあります。

1. 下の「Deploy」ボタンを押す
2. データベース（Neon）とファイル置き場（Blob）が自動で作られる。地域などは最初のままでよい
3. デプロイが終わったら URL を開き、案内に沿って Slack をつなぐ（デプロイから 24 時間以内）

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fknot-relations%2Fchannellog&project-name=channellog&repository-name=channellog&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%2C%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D)

## 使うには

このリポジトリのソースは誰でも読めますが、使用・改変・配布ができるのは利用規約で定める範囲に限ります。**30 日の試用のあとも使い続けるには、購入が必要です**（[`LICENSE`](./LICENSE)・[利用規約](./TERMS.md)）。

- 設定が終わってから **30 日間は試用**できます。試用が終わると、新しいメッセージの取り込みを止めます
  （取り込んだものは、そのまま読めて検索もできます）
- 購入は、アプリの管理画面の「購入する」から。キーを入れると取り込みを再開し、止まっていたあいだの分も取り込み直します

## 更新

新しい版は**自動で入ります**。Slack をつないだあと、管理画面の「版と更新」にある **「自動の更新を有効にする」** を 1 回だけ押して、
開いた GitHub の画面で「Commit changes」を押してください。以降は GitHub Actions（「更新」）が毎日 1 回、
新しい版があれば取り込んでコミットし、Vercel がデプロイします。ビルドに失敗したときは、前の版が動き続けます。

- 管理画面の「版と更新」に、今の版と最新の版が出ます。「今すぐ更新する」から、すぐに更新することもできます
- 更新はリポジトリの中身を丸ごと入れ替えます。**このリポジトリのコードを直しても、次の更新で元に戻ります**
  （設定は Vercel の環境変数と DB にあるので、更新で消えることはありません）
- `.github/workflows/update.yml` は消したり変えたりしないでください。止めたいときは GitHub の Actions の画面で「Disable workflow」を押します
- 大きな版（v1 → v2）には自動では上がりません
