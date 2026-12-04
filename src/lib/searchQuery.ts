// 検索欄の書き方（Slack と同じ）を読む。docs/spec.md §8
//   in:#チャンネル  from:@人  after:2026-01-31  before:2026-02-01  on:2026-01-31
// それ以外の語は全部「含む」（AND）。"…" で囲めば空白を含む語になる。

export type ParsedQuery = {
  terms: string[];
  channels: string[]; // 名前（# なし）
  users: string[]; // 名前（@ なし）
  after: string | null; // YYYY-MM-DD（この日より後）
  before: string | null; // YYYY-MM-DD（この日より前）
  on: string | null;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// 検索の語を ILIKE の「含む」の形にする。% _ \ はそのままの文字として探す（\ で逃がす。Postgres の LIKE の既定）
export function likePattern(term: string): string {
  return '%' + term.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

export function parseSearchQuery(q: string): ParsedQuery {
  const out: ParsedQuery = { terms: [], channels: [], users: [], after: null, before: null, on: null };
  const tokens = q.match(/"[^"]*"|\S+/g) ?? [];
  for (const raw of tokens) {
    const tok = raw.startsWith('"') ? raw : raw;
    const m = /^(in|from|after|before|on):(.+)$/i.exec(tok);
    if (m && !tok.startsWith('"')) {
      const key = m[1].toLowerCase();
      const val = m[2].replace(/^["']|["']$/g, '');
      if (key === 'in') out.channels.push(val.replace(/^#/, ''));
      else if (key === 'from') out.users.push(val.replace(/^@/, ''));
      else if (DATE.test(val)) (out as any)[key] = val;
      else out.terms.push(tok);
      continue;
    }
    const term = tok.replace(/^"|"$/g, '').trim();
    if (term) out.terms.push(term);
  }
  return out;
}
