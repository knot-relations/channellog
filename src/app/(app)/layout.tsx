import { Suspense } from 'react';
import { Shell } from '@/components/Shell';
import { Sidebar } from '@/components/Sidebar';
import { requireViewer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { getLang, getT } from '@/lib/i18n';
import { listChannels } from '@/lib/view';
import { slackWorkspaceUrl } from '@/lib/slackLinks';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireViewer();
  const [channels, [ws], lang, t] = await Promise.all([
    listChannels(viewer.userId),
    sql()<{ name: string; team_id: string | null }[]>`select name, team_id from workspace`,
    getLang(),
    getT(),
  ]);
  return (
    <Suspense>
      <Shell
        labels={{ open: t.ui.menuOpen, close: t.ui.menuClose }}
        sidebar={<Sidebar workspaceName={ws?.name ?? 'Slack'} workspaceUrl={slackWorkspaceUrl(ws?.team_id)} channels={channels} viewer={viewer}
          t={t.ui} lang={lang} switchTo={t.switchTo} />}
      >
        {children}
      </Shell>
    </Suspense>
  );
}
