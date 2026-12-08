import { fill, type Fmt } from '@/lib/lang';
import type { UiText } from '@/lib/messages';
import type { ViewMessage } from '@/lib/viewTypes';
import { bytesLabel, dateTimeLabel, timeLabel } from './format';
import { EmojiView, Rich } from './Rich';

// メッセージ 1 件（docs/spec.md §8）。サーバーでもクライアントでも使う。

const SYSTEM_SUBTYPES = new Set([
  'channel_join', 'channel_leave', 'channel_topic', 'channel_purpose', 'channel_name',
  'channel_archive', 'channel_unarchive', 'group_join', 'group_leave', 'group_topic',
  'group_purpose', 'group_name', 'group_archive', 'group_unarchive', 'pinned_item', 'unpinned_item',
]);

function Avatar({ src, name, small = false }: { src: string | null; name: string; small?: boolean }) {
  const cls = small ? 'avatar avatar-small' : 'avatar';
  if (src) return <img className={cls} src={src} alt="" loading="lazy" />;
  return <span className={`${cls} avatar-fallback`} aria-hidden>{name.slice(0, 1)}</span>;
}

export function MessageView({
  m, channelId, t, fmt, compact = false, highlight = false, inThread = false,
}: {
  m: ViewMessage; channelId: string; t: UiText; fmt: Fmt; compact?: boolean; highlight?: boolean; inThread?: boolean;
}) {
  const link = `/c/${channelId}?ts=${m.ts}`;
  const system = m.subtype && SYSTEM_SUBTYPES.has(m.subtype);
  return (
    <article
      id={`m-${m.ts}`}
      className={`msg${compact ? ' msg-compact' : ''}${highlight ? ' msg-highlight' : ''}${system ? ' msg-system' : ''}`}
    >
      <div className="msg-gutter">
        {compact
          ? <a className="msg-time-hover" href={link} title={dateTimeLabel(m.postedAt, fmt)}>{timeLabel(m.postedAt, fmt)}</a>
          : <Avatar src={m.user.avatar} name={m.user.name} />}
      </div>
      <div className="msg-body">
        {!compact && (
          <header className="msg-head">
            <span className="msg-name">{m.user.name}</span>
            {m.user.isBot && <span className="badge">{t.appBadge}</span>}
            <a className="msg-time" href={link} title={dateTimeLabel(m.postedAt, fmt)}>{timeLabel(m.postedAt, fmt)}</a>
          </header>
        )}
        {m.broadcast && !inThread && m.threadTs && (
          <div className="msg-broadcast">
            <a href={`/c/${channelId}?thread=${m.threadTs}`}>{t.threadReply}</a>{t.alsoSentToChannel}
          </div>
        )}
        <Rich blocks={m.blocks} />
        {m.edited && <span className="msg-edited">{t.edited}</span>}

        {m.attachments.length > 0 && (
          <div className="attachments">
            {m.attachments.map((a, i) => (
              <div className="attachment" key={i}>
                {a.service && <div className="attachment-service">{a.service}</div>}
                {a.title && (a.href
                  ? <a className="attachment-title" href={a.href} target="_blank" rel="noopener noreferrer nofollow">{a.title}</a>
                  : <div className="attachment-title">{a.title}</div>)}
                {a.text && <div className="attachment-text">{a.text.length > 300 ? a.text.slice(0, 300) + '…' : a.text}</div>}
              </div>
            ))}
          </div>
        )}

        {m.files.length > 0 && (
          <div className="files">
            {m.files.map((f) => {
              if (f.status === 'stored' && f.isImage) {
                return (
                  <a key={f.id} href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="file-image">
                    <img src={`/api/files/${f.id}`} alt={f.name} loading="lazy" />
                  </a>
                );
              }
              const note = {
                stored: bytesLabel(f.size),
                pending: t.filePending,
                failed: t.fileFailed,
                too_large: t.fileTooLarge,
                skipped: t.fileSkipped,
                external: t.fileExternal,
                hidden: t.fileHidden,
                deleted: t.fileDeleted,
              }[f.status] ?? f.status;
              return (
                <div key={f.id} className="file-card">
                  <span className="file-icon" aria-hidden>📄</span>
                  <span className="file-meta">
                    <span className="file-name">{f.name}</span>
                    <span className="file-note">{note}</span>
                  </span>
                  {f.status === 'stored' && <a className="button" href={`/api/files/${f.id}?download`}>{t.download}</a>}
                </div>
              );
            })}
          </div>
        )}

        {m.reactions.length > 0 && (
          <div className="reactions">
            {m.reactions.map((r, i) => (
              // 押した人の名前は、カーソルを合わせる（スマホではタップする）と吹き出しで出る。
              // button にしているのはタップとキーボードで開けるようにするため（押しても何も変えない）
              <button key={i} type="button" className="reaction" aria-label={fill(t.reactionAria, { emoji: r.emoji.name, n: r.count, users: r.users.join(t.listSep) })}>
                <EmojiView e={r.emoji} /> <span className="reaction-count">{r.count}</span>
                <span className="reaction-who" role="tooltip">
                  <span className="reaction-who-emoji"><EmojiView e={r.emoji} /></span>
                  {fill(t.reactedWith, { users: r.users.join(t.listSep), emoji: r.emoji.name })}
                  {r.count - r.users.length === 1 && t.reactedOther1}
                  {r.count - r.users.length > 1 && fill(t.reactedOthers, { n: r.count - r.users.length })}
                </span>
              </button>
            ))}
          </div>
        )}

        {!inThread && m.replyCount > 0 && (
          <a className="replies" href={`/c/${channelId}?thread=${m.ts}`}>
            <span className="replies-avatars">
              {m.replyUsers.map((u, i) => <Avatar key={i} src={u.avatar} name={u.name} small />)}
            </span>
            <span className="replies-count">{m.replyCount === 1 ? t.replies1 : fill(t.repliesN, { n: m.replyCount })}</span>
            {m.lastReplyAt && <span className="replies-last">{fill(t.lastReply, { at: dateTimeLabel(m.lastReplyAt, fmt) })}</span>}
          </a>
        )}
      </div>
    </article>
  );
}

// 同じ人が 5 分以内に続けて書いたものはまとめて出す（Slack と同じ）
export function isCompact(prev: ViewMessage | undefined, m: ViewMessage): boolean {
  if (!prev || !m.user.id || prev.user.id !== m.user.id) return false;
  if (prev.replyCount > 0 || m.subtype || prev.subtype) return false;
  return new Date(m.postedAt).getTime() - new Date(prev.postedAt).getTime() < 5 * 60 * 1000;
}
