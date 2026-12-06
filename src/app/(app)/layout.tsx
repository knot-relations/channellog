import { Suspense } from 'react';
import { Shell } from '@/components/Shell';
import { Sidebar } from '@/components/Sidebar';
import { requireViewer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { listChannels } from '@/lib/view';
import { slackWorkspaceUrl } from '@/lib/slackLinks';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireViewer();
  const [channels, [ws]] = await Promise.all([
    listChannels(viewer.userId),
    sql()<{ name: string; team_id: string | null }[]>`select name, team_id from workspace`,
  ]);
  return (
    <Suspense>
      <Shell sidebar={<Sidebar workspaceName={ws?.name ?? 'Slack'} workspaceUrl={slackWorkspaceUrl(ws?.team_id)} channels={channels} viewer={viewer} />}>
        {children}
      </Shell>
    </Suspense>
  );
}
