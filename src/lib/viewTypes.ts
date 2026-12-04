import type { Block, Emoji } from './render/ast';

// 画面に渡す形（サーバー → クライアント）。JSON にできるものだけ。

export type ViewFile = {
  id: string;
  name: string;
  isImage: boolean;
  status: string; // stored / pending / hidden / external / ...
  size: number | null;
};

export type ViewReaction = { emoji: Emoji; count: number; users: string[] };

export type ViewAttachment = {
  title: string | null;
  href: string | null;
  text: string | null;
  service: string | null;
};

export type ViewMessage = {
  ts: string;
  postedAt: string; // ISO
  user: { id: string | null; name: string; avatar: string | null; isBot: boolean };
  blocks: Block[];
  files: ViewFile[];
  attachments: ViewAttachment[];
  reactions: ViewReaction[];
  edited: boolean;
  subtype: string | null;
  threadTs: string | null;
  replyCount: number;
  replyUsers: { name: string; avatar: string | null }[];
  lastReplyAt: string | null;
  broadcast: boolean; // 返信で「チャンネルにも投稿」されたもの
};

export type ViewChannel = {
  id: string;
  name: string;
  isPrivate: boolean;
  isArchived: boolean;
  deleted: boolean;
  topic: string;
  purpose: string;
};

export type MessagePage = {
  messages: ViewMessage[]; // 古い順
  hasBefore: boolean;
  hasAfter: boolean;
};
