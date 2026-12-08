import 'server-only';

// 環境変数（docs/product-spec.md §6）。読むときに確かめる（ビルド時には無くてもよい）。
// お客さんが入れる環境変数は無い（DB とファイル置き場の分は Vercel が入れる）。
// Slack の値は DB の settings（src/lib/settings.ts）、鍵の元は DB の app_secret（src/lib/keys.ts）にある。

export const env = {
  // Neon をつなぐと Vercel が DATABASE_URL（プールを通る接続）を入れる
  get databaseUrl() {
    const v = process.env.DATABASE_URL;
    if (!v) throw new Error('DB の接続先がありません。Vercel のプロジェクトに Neon をつないでください（Storage） / No database connection. Connect Neon to your Vercel project (Storage)');
    return v;
  },
  // このアプリの URL。Vercel が入れる本番の URL から決める（独自ドメインなどで変えたいときだけ APP_URL）
  get appUrl() {
    const explicit = process.env.APP_URL;
    if (explicit) return explicit.replace(/\/$/, '');
    const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    if (prod) return `https://${prod}`;
    throw new Error('アプリの URL が分かりません（手元で動かすときは APP_URL を入れてください） / The app URL is unknown (set APP_URL when running locally)');
  },
};
