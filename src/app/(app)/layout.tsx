import { Suspense } from 'react';
import { Shell } from '@/components/Shell';
import { Sidebar } from '@/components/Sidebar';
import { requireViewer } from '@/lib/auth';
import { sql } from '@/lib/db';
import { listChannels } from '@/lib/view';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireViewer();
  const [channels, [ws]] = await Promise.all([
    listChannels(viewer.userId),
    sql()<{ name: string }[]>`select name from workspace`,
  ]);
  return (
    <Suspense>
      <Shell sidebar={<Sidebar workspaceName={ws?.name ?? 'Slack'} channels={channels} viewer={viewer} />}>
        {children}
      </Shell>
    </Suspense>
  );
}
