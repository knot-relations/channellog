// 自動の更新のワークフロー（docs/product-spec.md §8-1）。お客さんのリポジトリの .github/workflows/update.yml に置く。
// Vercel のデプロイボタンは複製のときに .github を落とすので、管理画面の「自動の更新を有効にする」から、
// GitHub の新しいファイルの画面にこの中身を入れた状態で開き、お客さんに「Commit changes」を押してもらう。
// 変えたら、入れ済みのお客さんの分は変わらない（GITHUB_TOKEN ではワークフローを書き換えられない）。手順は scripts/update.mjs に書く。

export const UPDATE_WORKFLOW_PATH = '.github/workflows/update.yml';

export const UPDATE_WORKFLOW_YML = [
  "# 自動の更新（毎日 1 回）。新しい版があれば取り込んでコミットし、Vercel がデプロイします。",
  "# 手順は scripts/update.mjs にあります。このファイルは更新で書き換わらないので、変えないでください。",
  "# （アプリの管理画面の「自動の更新を有効にする」から入れたファイルです）",
  "# 今すぐ更新したいときは、GitHub のこの画面の「Run workflow」を押してください。",
  "name: Update ChannelLog",
  "",
  "on:",
  "  schedule:",
  "    - cron: '23 18 * * *' # 毎日 3:23（日本時間）",
  "  workflow_dispatch:",
  "",
  "permissions:",
  "  contents: write",
  "",
  "concurrency:",
  "  group: update",
  "  cancel-in-progress: false",
  "",
  "jobs:",
  "  update:",
  "    # 配布元のリポジトリそのものでは動かさない",
  "    if: github.repository != 'knot-relations/channellog'",
  "    runs-on: ubuntu-latest",
  "    timeout-minutes: 10",
  "    steps:",
  "      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6.1.0",
  "      - id: update",
  "        run: node scripts/update.mjs",
  "      - if: steps.update.outputs.updated == 'true'",
  "        env:",
  "          FROM: ${{ steps.update.outputs.from }}",
  "          TO: ${{ steps.update.outputs.to }}",
  "        run: |",
  "          git config user.name 'github-actions[bot]'",
  "          git config user.email '41898282+github-actions[bot]@users.noreply.github.com'",
  "          git add -A",
  "          git commit -m \"更新: v$FROM → v$TO\"",
  "          git push",
].join('\n') + '\n';
