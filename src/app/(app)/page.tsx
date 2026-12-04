import { redirect } from 'next/navigation';
import { requireViewer } from '@/lib/auth';
import { listChannels } from '@/lib/view';

export default async function Home() {
  const viewer = await requireViewer();
  const channels = (await listChannels(viewer.userId)).filter((c) => !c.isArchived && !c.deleted);
  const first = channels.find((c) => c.name === 'general') ?? channels[0];
  if (first) redirect(`/c/${first.id}`);
  return (
    <div className="placeholder">
      <h1>まだチャンネルがありません</h1>
      <p>取り込みが始まると、ここにチャンネルが並びます。</p>
      {viewer.isAdmin && <p><a href="/admin">管理画面</a>から取り込みを始めてください。</p>}
    </div>
  );
}
