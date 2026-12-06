// Slack の画面へのリンク。ワークスペースの ID から作る（ドメインは変えられるので使わない）。
// Slack のアプリが入っていれば、ブラウザがアプリで開くかを聞く。
export function slackWorkspaceUrl(teamId: string | null | undefined): string | null {
  if (!teamId || !/^T[A-Z0-9]{2,20}$/.test(teamId)) return null;
  return `https://app.slack.com/client/${teamId}`;
}
