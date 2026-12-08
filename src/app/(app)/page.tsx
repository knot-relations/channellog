import { redirect } from 'next/navigation';
import { requireViewer } from '@/lib/auth';
import { getT } from '@/lib/i18n';
import { listChannels } from '@/lib/view';

export default async function Home() {
  const viewer = await requireViewer();
  const channels = (await listChannels(viewer.userId)).filter((c) => !c.isArchived && !c.deleted);
  const first = channels.find((c) => c.name === 'general') ?? channels[0];
  if (first) redirect(`/c/${first.id}`);
  const t = (await getT()).home;
  return (
    <div className="placeholder">
      <h1>{t.noChannels}</h1>
      <p>{t.willAppear}</p>
      {viewer.isAdmin && <p>{t.startFromAdminBefore}<a href="/admin">{t.adminLink}</a>{t.startFromAdminAfter}</p>}
    </div>
  );
}
