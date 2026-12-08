// 接続文字列の形が崩れていると、postgres はエラーの中に接続文字列をそのまま書き出す
// （＝パスワードがログに残る）。先に自分で確かめ、パスワードを含まないエラーにする。
export function checkDatabaseUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(
      'DATABASE_URL の形が正しくありません。パスワードに / + @ : # ? などの記号が入っていないか確かめてください（英数字だけにするのが簡単です） / DATABASE_URL is not in the right format. Check that the password doesn\'t contain symbols such as / + @ : # ? (using only letters and numbers is easiest)',
    );
  }
  if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') {
    throw new Error('DATABASE_URL は postgresql:// で始めてください / DATABASE_URL must start with postgresql://');
  }
}
