import { notFound } from 'next/navigation';
import { MessageView } from '@/components/Message';
import { MessageList } from '@/components/MessageList';
import { requireViewer } from '@/lib/auth';
import { getFmt, getT } from '@/lib/i18n';
import { dayStartIn, fill } from '@/lib/lang';
import { isTs } from '@/lib/ts';
import { findMessage, getChannel, getMessagePage, getThread } from '@/lib/view';

// チャンネルの画面（docs/spec.md §8）。権限は getChannel / getMessagePage / getThread の中で確かめる。
//   ?ts=…      そのメッセージの位置を開いて光らせる（メッセージのリンク）
//   ?thread=…  右にスレッドを開く
//   ?date=…    その日の位置へ
//   ?before= / ?after=  JavaScript が無いときの「さらに前／後」

type Search = { ts?: string; thread?: string; date?: string; before?: string; after?: string };

export default async function ChannelPage({
  params, searchParams,
}: {
  params: Promise<{ channelId: string }>;
  searchParams: Promise<Search>;
}) {
  const viewer = await requireViewer();
  const { channelId } = await params;
  const sp = await searchParams;
  const [t, fmt] = await Promise.all([getT(), getFmt()]);
  const channel = await getChannel(viewer.userId, channelId);
  if (!channel) notFound(); // 見えないチャンネルも 404（§6）

  let threadTs = isTs(sp.thread) ? sp.thread : undefined;
  let highlightTs: string | undefined; // 光らせるメッセージ
  let listHighlight: string | undefined; // 一覧で光らせるもの（返信なら親）
  let around: Date | undefined;

  if (isTs(sp.ts)) {
    const m = await findMessage(viewer.userId, channelId, sp.ts);
    if (m) {
      highlightTs = m.ts;
      const isReply = m.thread_ts && m.thread_ts !== m.ts && m.subtype !== 'thread_broadcast';
      if (isReply) {
        threadTs = m.thread_ts!;
        listHighlight = m.thread_ts!;
        const parent = await findMessage(viewer.userId, channelId, m.thread_ts!);
        around = parent?.posted_at ?? m.posted_at;
      } else {
        listHighlight = m.ts;
        around = m.posted_at;
      }
    }
  } else if (threadTs) {
    const parent = await findMessage(viewer.userId, channelId, threadTs);
    if (parent) {
      around = parent.posted_at;
      listHighlight = threadTs;
    }
  } else if (sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date)) {
    around = dayStartIn(sp.date, fmt.tz);
  }

  const page = await getMessagePage(viewer.userId, channelId, {
    around,
    before: !around && isTs(sp.before) ? sp.before : undefined,
    after: !around && isTs(sp.after) ? sp.after : undefined,
  });
  if (!page) notFound();
  const thread = threadTs ? await getThread(viewer.userId, channelId, threadTs) : null;

  return (
    <div className={`channel${thread ? ' channel-with-thread' : ''}`}>
      <section className="channel-main" aria-label={`#${channel.name}`}>
        <header className="channel-head">
          <div className="channel-title">
            <h1>{channel.isPrivate ? '🔒 ' : '# '}{channel.name}</h1>
            {channel.isArchived && <span className="badge">{t.channel.archived}</span>}
            {channel.deleted && <span className="badge badge-warn">{t.channel.deletedInSlack}</span>}
            {(channel.topic || channel.purpose) && (
              <p className="channel-topic">{channel.topic || channel.purpose}</p>
            )}
          </div>
          <form className="date-jump" action={`/c/${channelId}`}>
            <label>
              <span className="visually-hidden">{t.channel.jumpToDate}</span>
              <input type="date" name="date" defaultValue={sp.date} required />
            </label>
            <button type="submit" className="button">{t.channel.go}</button>
          </form>
        </header>
        <MessageList
          key={`${channelId}:${highlightTs ?? ''}:${sp.date ?? ''}:${sp.before ?? ''}:${sp.after ?? ''}`}
          channelId={channelId}
          initial={page}
          highlightTs={listHighlight}
          t={t.ui}
          fmt={fmt}
        />
      </section>

      {thread && threadTs && (
        <aside className="thread" aria-label={t.channel.thread}>
          <header className="thread-head">
            <h2>{t.channel.thread}</h2>
            <span className="thread-chan">#{channel.name}</span>
            <a className="thread-close" href={`/c/${channelId}?ts=${threadTs}`} aria-label={t.channel.closeThread}>×</a>
          </header>
          <div className="thread-body">
            {thread.map((m, i) => (
              <div key={m.ts}>
                <MessageView m={m} channelId={channelId} t={t.ui} fmt={fmt} inThread highlight={m.ts === highlightTs && i > 0} />
                {i === 0 && thread.length > 1 && (
                  <div className="thread-count">{thread.length === 2 ? t.ui.replies1 : fill(t.ui.repliesN, { n: thread.length - 1 })}</div>
                )}
              </div>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}
