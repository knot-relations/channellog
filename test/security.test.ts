import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isAllowedPath } from '../src/lib/storagePaths';
import { safeFileName } from '../src/lib/safeFileName';
import { decodeSession, encodeSession } from '../src/lib/sessionToken';
import { verifySlackSignature } from '../src/lib/slack/verify';

describe('Slack の署名（docs/spec.md §5-2）', () => {
  const secret = 'signing-secret';
  const body = '{"type":"event_callback"}';
  const now = 1_800_000_000;
  const sig = (ts: number, b = body) =>
    'v0=' + createHmac('sha256', secret).update(`v0:${ts}:${b}`).digest('hex');

  it('正しい署名は通す', () => {
    expect(verifySlackSignature({ signingSecret: secret, timestamp: String(now), signature: sig(now), body, now })).toBe(true);
  });
  it('本文が違えば断る', () => {
    expect(verifySlackSignature({ signingSecret: secret, timestamp: String(now), signature: sig(now, '{}'), body, now })).toBe(false);
  });
  it('5 分より古いものは断る（使い回し対策）', () => {
    const old = now - 301;
    expect(verifySlackSignature({ signingSecret: secret, timestamp: String(old), signature: sig(old), body, now })).toBe(false);
  });
  it('署名が無ければ断る', () => {
    expect(verifySlackSignature({ signingSecret: secret, timestamp: null, signature: null, body, now })).toBe(false);
  });
});

describe('セッション（§6）', () => {
  const secret = 'x'.repeat(40);
  it('署名した中身は読める', () => {
    const t = encodeSession({ uid: 'U1', exp: 2_000_000_000 }, secret);
    expect(decodeSession(t, secret, 1_900_000_000)).toEqual({ uid: 'U1', exp: 2_000_000_000 });
  });
  it('書き換えたものは読めない', () => {
    const t = encodeSession({ uid: 'U1', exp: 2_000_000_000 }, secret);
    const forged = Buffer.from(JSON.stringify({ uid: 'U2', exp: 2_000_000_000 })).toString('base64url') + '.' + t.split('.')[1];
    expect(decodeSession(forged, secret, 1_900_000_000)).toBeNull();
  });
  it('期限切れは読めない', () => {
    const t = encodeSession({ uid: 'U1', exp: 1_000 }, secret);
    expect(decodeSession(t, secret, 2_000)).toBeNull();
  });
  it('別の秘密で作ったものは読めない', () => {
    const t = encodeSession({ uid: 'U1', exp: 2_000_000_000 }, 'y'.repeat(40));
    expect(decodeSession(t, secret, 1_900_000_000)).toBeNull();
  });
});

describe('ファイル置き場のパス（§7-3）', () => {
  it('決まった形だけ通す', () => {
    expect(isAllowedPath('files/F0123ABC/report.pdf')).toBe(true);
    expect(isAllowedPath('emoji/party-parrot')).toBe(true);
    expect(isAllowedPath('avatars/U0123ABC')).toBe(true);
  });
  it('ほかの場所・上へのぼるパスは断る', () => {
    expect(isAllowedPath('../other-bucket/x.jpg')).toBe(false);
    expect(isAllowedPath('files/F1/../../x')).toBe(false);
    expect(isAllowedPath('/files/F1/a')).toBe(false);
    expect(isAllowedPath('other-bucket/F1/a')).toBe(false);
    expect(isAllowedPath('files/F1/日本語.pdf')).toBe(false);
    expect(isAllowedPath('files/F1/a/b')).toBe(false);
  });
  it('アプリが作るファイル名は門番の形に収まる', () => {
    for (const name of ['報告書 2026.pdf', '../../etc/passwd', '.env', 'a/b\\c.txt', '']) {
      expect(isAllowedPath(`files/F1/${safeFileName(name)}`)).toBe(true);
    }
  });
});

// ── 守ること（§13）をコードの形で見張る ──
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const src = files(join(__dirname, '../src')).filter((f) => /\.(ts|tsx)$/.test(f));
const read = (f: string) => readFileSync(f, 'utf8');

describe('守ること', () => {
  it('本文を HTML として埋め込まない', () => {
    for (const f of src) expect(read(f), f).not.toContain('dangerouslySetInnerHTML');
  });
  it('アプリは service role key を使わない（Storage は門番を通す）', () => {
    for (const f of src) {
      expect(read(f), f).not.toMatch(/SERVICE_ROLE|service_role|sb_secret_/);
    }
  });
  it('@supabase/* を依存に入れない', () => {
    const pkg = JSON.parse(read(join(__dirname, '../package.json')));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(Object.keys(deps).filter((d) => d.startsWith('@supabase/'))).toEqual([]);
  });
  it('Slack へ書き込むメソッドを呼ばない（読み取り専用）', () => {
    for (const f of src) {
      expect(read(f), f).not.toMatch(/chat\.(postMessage|update|delete)|reactions\.add|files\.(upload|delete)/);
    }
  });
  it('jsonb の列に JSON.stringify した文字列を渡さない（二重に文字列化される）', () => {
    for (const f of src) expect(read(f), f).not.toMatch(/JSON\.stringify\([^)]*\)\s*\}?\s*::jsonb/);
  });
  it('秘密の環境変数に NEXT_PUBLIC_ を付けない', () => {
    for (const f of src) expect(read(f), f).not.toMatch(/NEXT_PUBLIC_/);
  });
  it('メッセージを読む関数は、どれも見られるチャンネルで絞っている', () => {
    const view = read(join(__dirname, '../src/lib/view.ts'));
    for (const fn of ['getMessagePage', 'getThread', 'findMessage', 'listChannels']) {
      const body = view.slice(view.indexOf(`export async function ${fn}`));
      const next = body.indexOf('\nexport ', 10);
      expect(body.slice(0, next > 0 ? next : undefined), fn).toContain('visibleChannelIds(viewerId)');
    }
    expect(read(join(__dirname, '../src/lib/search.ts'))).toContain('visibleChannelIds(viewerId)');
    expect(read(join(__dirname, '../src/app/api/files/[id]/route.ts'))).toContain('canSeeChannel');
    // 管理者が非表示にしたチャンネルは、誰にも見せない
    expect(read(join(__dirname, '../src/lib/access.ts'))).toContain('c.hidden_at is null');
  });
});

describe('DATABASE_URL の確認（パスワードをログに出さない）', async () => {
  const { checkDatabaseUrl } = await import('../src/lib/dbUrl');
  it('形が崩れていたら、パスワードを含まないエラーにする', () => {
    const bad = 'postgresql://user.ref:pa/ss+word@host:6543/postgres';
    try {
      checkDatabaseUrl(bad);
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('pa/ss+word');
    }
  });
  it('正しい形は通す', () => {
    expect(() => checkDatabaseUrl('postgresql://u.ref:abc123@host:6543/postgres')).not.toThrow();
  });
});

describe('検索の語（ILIKE の形・product-spec §4-1）', async () => {
  const { likePattern } = await import('../src/lib/searchQuery');
  it('語を「含む」の形にする', () => {
    expect(likePattern('会議')).toBe('%会議%');
  });
  it('% _ \\ はそのままの文字として探す（何にでも当たる形にしない）', () => {
    expect(likePattern('100%')).toBe('%100\\%%');
    expect(likePattern('a_b')).toBe('%a\\_b%');
    expect(likePattern('C:\\tmp')).toBe('%C:\\\\tmp%');
  });
  it('検索は ILIKE を使い、pgroonga の演算子を使わない', () => {
    const search = read(join(__dirname, '../src/lib/search.ts'));
    expect(search).toContain('ilike ${likePattern(t)}');
    expect(search).not.toContain('&@');
  });
});

describe('ファイルを返すときのヘッダー（スクリプトを動かさない・product-spec §3）', async () => {
  const { canShowInline, contentDisposition, fileResponseHeaders } = await import('../src/lib/fileHeaders');
  const headers = (contentType: string, download = false, filename?: string) =>
    fileResponseHeaders({ contentType, download, filename, cache: 'none' });

  it('HTML・SVG・JavaScript は、その場で開かせずダウンロードにする', () => {
    for (const t of ['text/html', 'text/html; charset=utf-8', 'image/svg+xml', 'application/javascript', 'application/xhtml+xml']) {
      expect(canShowInline(t), t).toBe(false);
      const h = headers(t);
      expect(h.get('content-type'), t).toBe('application/octet-stream');
      expect(h.get('content-disposition'), t).toMatch(/^attachment/);
      expect(h.get('content-security-policy'), t).toContain('sandbox');
    }
  });
  it('画像はその場で開ける。nosniff と sandbox を付ける', () => {
    const h = headers('image/png');
    expect(h.get('content-type')).toBe('image/png');
    expect(h.get('content-disposition')).toBe('inline');
    expect(h.get('x-content-type-options')).toBe('nosniff');
    expect(h.get('content-security-policy')).toContain('sandbox');
  });
  it('PDF はその場で開ける（Chrome が表示しなくなるので sandbox は付けない）', () => {
    const h = headers('application/pdf');
    expect(h.get('content-disposition')).toBe('inline');
    expect(h.get('content-security-policy')).toBeNull();
    expect(h.get('x-content-type-options')).toBe('nosniff');
  });
  it('download を付けたら、画像でもダウンロードにする', () => {
    expect(headers('image/png', true).get('content-disposition')).toMatch(/^attachment/);
  });
  it('日本語のファイル名は filename* で渡し、filename には ASCII だけを入れる', () => {
    const d = contentDisposition('attachment', '報告書 "2026".pdf');
    expect(d).toContain(`filename*=UTF-8''${encodeURIComponent('報告書 "2026".pdf')}`);
    expect(d).toMatch(/filename="[\x20-\x7e]*"/);
    expect(d).not.toMatch(/filename="[^"]*"[^;]*"/);
  });
  it('ファイルの入口は、置き場の URL へ送らず、権限を確かめてから流す', () => {
    const route = read(join(__dirname, '../src/app/api/files/[id]/route.ts'));
    expect(route).toContain('canSeeChannel');
    expect(route).toContain('fileResponseHeaders');
    expect(route).not.toMatch(/redirect/i);
  });
  it('ファイル置き場は非公開ストアだけを使う', () => {
    const storage = read(join(__dirname, '../src/lib/storage.ts'));
    expect(storage).toContain("access: 'private'");
    expect(storage).not.toContain("'public'");
  });
});

describe('マイグレーション（product-spec §4）', () => {
  const dir = join(__dirname, '../db/migrations');
  const names = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  it('ファイル名は「番号_名前.sql」', () => {
    for (const f of names) expect(f).toMatch(/^\d+_[a-z0-9_]+\.sql$/);
  });
  it('元の設計の名残（専用ロール・pgroonga・Supabase Storage）を持ち込まない', () => {
    for (const f of names) {
      const body = read(join(dir, f)).replace(/--.*$/gm, '');
      expect(body, f).not.toMatch(/slack_archive_app|pgroonga|storage\.buckets|\banon\b|\bauthenticated\b/);
    }
  });
  it('表を消す・列を消す・型を変える変更を書かない（足すだけ）', () => {
    for (const f of names) {
      const body = read(join(dir, f)).replace(/--.*$/gm, '');
      expect(body, f).not.toMatch(/\bdrop\s+(table|column|schema)\b|\balter\s+column\b.*\btype\b|\brename\b/i);
    }
  });
});

describe('DB に入れる設定の暗号化（product-spec §6）', async () => {
  const { decryptValue, deriveKey, encryptValue } = await import('../src/lib/secrets');
  const secret = 'c'.repeat(40);
  const key = deriveKey(secret, 'settings');
  it('暗号化したものは同じ鍵と名前で読める', () => {
    const v = encryptValue(key, 'slack_bot_token', 'xoxb-1-2-3');
    expect(v).not.toContain('xoxb');
    expect(decryptValue(key, 'slack_bot_token', v)).toBe('xoxb-1-2-3');
  });
  it('毎回違う暗号文になる', () => {
    expect(encryptValue(key, 'k', 'v')).not.toBe(encryptValue(key, 'k', 'v'));
  });
  it('別の欄へ入れ替えたもの・鍵が違うもの・書き換えたものは読めない', () => {
    const v = encryptValue(key, 'slack_bot_token', 'xoxb-1');
    expect(decryptValue(key, 'alert_webhook_url', v)).toBeNull();
    expect(decryptValue(deriveKey('d'.repeat(40), 'settings'), 'slack_bot_token', v)).toBeNull();
    const raw = Buffer.from(v.slice(3), 'base64url');
    raw[raw.length - 1] ^= 1;
    expect(decryptValue(key, 'slack_bot_token', 'v1.' + raw.toString('base64url'))).toBeNull();
    expect(decryptValue(key, 'slack_bot_token', 'garbage')).toBeNull();
  });
  it('用途ごとに別の鍵になる', () => {
    const a = deriveKey(secret, 'session').toString('hex');
    const b = deriveKey(secret, 'settings').toString('hex');
    const c = deriveKey(secret, 'internal').toString('hex');
    expect(new Set([a, b, c]).size).toBe(3);
    expect(a).not.toContain(Buffer.from(secret).toString('hex'));
  });
});

describe('設定の案内画面（product-spec §5）', async () => {
  const { looksLikeConfigToken, looksLikeConfigRefreshToken, parseManualApp } = await import('../src/lib/setupAuth');
  const { unsignedChallenge } = await import('../src/lib/slack/urlVerification');
  const { buildManifest, BOT_SCOPES, USER_SCOPES } = await import('../src/lib/slack/manifest');

  it('鍵の元はお客さんに入れてもらわず、アプリが作る。設定の画面は期間を区切って開ける', () => {
    const keysSrc = readFileSync(join(__dirname, '../src/lib/keys.ts'), 'utf8');
    expect(keysSrc).toMatch(/randomBytes\(32\)/);
    expect(keysSrc).toMatch(/on conflict \(id\) do nothing/); // 同時に作っても 1 つだけ残る
    const setupSrc = readFileSync(join(__dirname, '../src/lib/setup.ts'), 'utf8');
    expect(setupSrc).toMatch(/SETUP_WINDOW_HOURS = 24/);
    // 設定の操作はどれも、期間の中かを確かめ直す
    for (const f of ['../src/app/setup/actions.ts', '../src/app/api/setup/install/route.ts', '../src/app/api/setup/callback/route.ts']) {
      expect(readFileSync(join(__dirname, f), 'utf8'), f).toMatch(/isSetupOpen\(\)/);
    }
  });
  it('定期実行は誰でも呼べるが間を空けずには動かない。続きはアプリの合図が要る', () => {
    const src = readFileSync(join(__dirname, '../src/lib/cron.ts'), 'utf8');
    expect(src).toMatch(/daily: 20, weekly: 24 \* 6/);
    expect(src).toMatch(/where cron_runs\.started_at < now\(\) - make_interval/);
    expect(src).toMatch(/if \(!\(await caller\(req\)\)\) return new Response\('unauthorized', \{ status: 401 \}\)/);
  });
  it('設定用トークンと手で入れる値の形を確かめる', () => {
    expect(looksLikeConfigToken('xoxe.xoxp-1-Mi0yLTEyMzQ1Njc4OTAx')).toBe(true);
    expect(looksLikeConfigToken('xoxe-1-refresh-token-abcdef')).toBe(false); // Refresh Token の方
    // Refresh Token は別に見分けて、Access Token をもらい直すのに使う
    // 値は組み立てて作る（本物の鍵に見える文字列を置くと、GitHub の鍵の見張りに止められる）
    expect(looksLikeConfigRefreshToken(['xoxe', '1', 'x'.repeat(24)].join('-'))).toBe(true);
    expect(looksLikeConfigRefreshToken('xoxe.xoxp-1-Mi0yLTEyMzQ1Njc4OTAx')).toBe(false);
    expect(looksLikeConfigRefreshToken('xoxe-1-a b')).toBe(false);
    expect(looksLikeConfigToken('xoxb-123-456')).toBe(false);
    const ok = { appId: 'A0123456789', clientId: '1234567890.1234567890', clientSecret: 'a'.repeat(32), signingSecret: 'b'.repeat(32) };
    expect(parseManualApp(ok)).not.toBeNull();
    expect(parseManualApp({ ...ok, signingSecret: 'x' })).toBeNull();
  });
  it('署名なしで答えるのは url_verification の challenge だけ', () => {
    expect(unsignedChallenge('{"type":"url_verification","challenge":"abc123"}')).toBe('abc123');
    expect(unsignedChallenge('{"type":"event_callback","event_id":"Ev1"}')).toBeNull();
    expect(unsignedChallenge('{"type":"url_verification","challenge":"<script>"}')).toBeNull();
    expect(unsignedChallenge('{"type":"url_verification","challenge":{"a":1}}')).toBeNull();
    expect(unsignedChallenge('not json')).toBeNull();
  });
  it('署名なしの答えは Signing Secret が無いあいだだけ（イベントの受け口）', () => {
    const route = read(join(__dirname, '../src/app/api/slack/events/route.ts'));
    const i = route.indexOf('unsignedChallenge(body)');
    expect(i).toBeGreaterThan(0);
    expect(route.slice(route.lastIndexOf('if (', i), i)).toContain('!settings.slack_signing_secret');
    expect(route.indexOf('verifySlackSignature({')).toBeGreaterThan(i);
    expect(route).not.toMatch(/insert[\s\S]*unsignedChallenge/);
  });
  it('Slack アプリは読み取りだけ・社内アプリのまま', () => {
    const m = buildManifest('https://example.vercel.app');
    for (const s of BOT_SCOPES) {
      expect(s).not.toMatch(/:write|^chat:|^im:|^mpim:|^admin|^files:write|^channels:manage|^groups:write/);
    }
    expect([...USER_SCOPES]).toEqual(['openid', 'profile']);
    expect(m.oauth_config.redirect_urls).toEqual([
      'https://example.vercel.app/api/auth/callback',
      'https://example.vercel.app/api/setup/callback',
    ]);
    expect(m.settings.event_subscriptions.request_url).toBe('https://example.vercel.app/api/slack/events');
    expect(JSON.stringify(m)).not.toMatch(/distribution|is_public/i);
  });
  it('設定の操作は、どれも期間の中か・設定の途中かを確かめ直す', () => {
    const actions = read(join(__dirname, '../src/app/setup/actions.ts'));
    for (const fn of ['createAppAction', 'manualAppAction']) {
      const body = actions.slice(actions.indexOf(`export async function ${fn}`));
      expect(body.slice(0, body.indexOf('\n}')), fn).toMatch(/await guard\(\)[\s\S]*setupState\(\{ fresh: true \}\)\) !== 'none'/);
    }
    for (const r of ['install', 'callback']) {
      const route = read(join(__dirname, `../src/app/api/setup/${r}/route.ts`));
      expect(route, r).toContain("!== 'app_created'");
      expect(route, r).toContain('isSetupOpen()');
    }
    // 設定が終わったら閉じる
    expect(read(join(__dirname, '../src/app/setup/page.tsx'))).toMatch(/state === 'installed'\) notFound\(\)/);
  });
  it('設定用トークンを保存しない・Slack の値を環境変数から読まない', () => {
    expect(read(join(__dirname, '../src/app/setup/actions.ts'))).not.toMatch(/config_token:|slack_config_token/);
    for (const f of src) expect(read(f), f).not.toMatch(/process\.env\.SLACK_|env\.slack[A-Z]/);
  });
});

describe('容量の上限（product-spec §7）', async () => {
  const { decideStore, limitsFor, secondsNeeded, DEFAULT_TOTAL_BYTES, MAX_FILE_BYTES } = await import('../src/lib/capacityRules');
  const MB = 1024 * 1024;
  it('既定は無料プランでも止まらない上限（全体 900MB）。1 ファイルの大きさには上限を設けない', () => {
    const l = limitsFor(false);
    expect(l.totalBytes).toBe(DEFAULT_TOTAL_BYTES);
    expect(DEFAULT_TOTAL_BYTES).toBeLessThan(1024 * MB);
    expect(decideStore(10 * MB, 0, l)).toBe('ok');
    expect(decideStore(300 * MB, 0, l)).toBe('ok');
    expect(decideStore(10 * MB, 895 * MB, l)).toBe('skipped');
    expect(decideStore(300 * MB, 700 * MB, l)).toBe('skipped');
  });
  it('上限を外すと、全体の上限も無い（Slack の最大 1GB より大きいものは来ない）', () => {
    const l = limitsFor(true);
    expect(l.totalBytes).toBeNull();
    expect(decideStore(900 * MB, 50_000 * MB, l)).toBe('ok');
    expect(decideStore(MAX_FILE_BYTES + 1, 0, l)).toBe('too_large');
  });
  it('1GB のファイルでも 1 回の実行（280 秒）の中で送りきれる見積もり', () => {
    expect(secondsNeeded(MAX_FILE_BYTES)).toBeLessThan(260);
  });
  it('大きいファイルは流しながら分割して送る（メモリに丸ごと読まない）', () => {
    const files = read(join(__dirname, '../src/lib/ingest/files.ts'));
    expect(files).toContain('uploadStream(');
    expect(files).toContain('STREAM_FROM_BYTES');
    expect(read(join(__dirname, '../src/lib/storage.ts'))).toContain('multipart: true');
  });
});

describe('DB の接続（product-spec §3・§4）', async () => {
  const { dbProviderOf, normalizeDatabaseUrl } = await import('../src/lib/dbProvider');
  it('つなぎ先を見分ける', () => {
    expect(dbProviderOf('postgresql://u:p@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb')).toBe('neon');
    expect(dbProviderOf('postgres://u:p@localhost/db')).toBe('other');
  });
  it('サーバーに断られる余計なパラメータを落とし、sslmode は残す', () => {
    const u = normalizeDatabaseUrl('postgres://u:p@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require&pgbouncer=true');
    expect(u).toBe('postgres://u:p@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require');
    expect(read(join(__dirname, '../scripts/migrate.mjs'))).toMatch(/k !== 'sslmode'/);
  });
  it('どの表も RLS を有効にする（DB の Data API などから読めないように）', () => {
    const dir = join(__dirname, '../db/migrations');
    const all = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => read(join(dir, f)).replace(/--.*$/gm, '')).join('\n');
    const tables = [...all.matchAll(/create table (?:if not exists )?(\w+)/gi)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThan(5);
    for (const t of tables) expect(all, t).toMatch(new RegExp(`alter table ${t}\\s+enable row level security`));
    expect(read(join(__dirname, '../scripts/migrate.mjs'))).toContain('alter table schema_migrations enable row level security');
  });
});

describe('作り手の表示', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
  it('ログイン画面と管理画面に出す。リンクはアプリのアドレスを伝えない', () => {
    const credit = read('src/components/Credit.tsx');
    expect(credit).toContain('rel="noopener noreferrer"');
    expect(credit).toContain('{t.credit.trademark}');
    expect(read('src/lib/messages/ja.ts')).toContain('本製品は Slack の公式製品ではありません');
    expect(read('src/lib/messages/en.ts')).toContain('This product is not an official Slack product');
    expect(read('src/app/login/page.tsx')).toContain('<Credit />');
    expect(read('src/app/(app)/admin/page.tsx')).toContain('<Credit />');
    expect(read('src/app/(app)/admin/support/page.tsx')).toContain('<Credit />');
  });
  it('購入と問い合わせは、HP の新しいアドレスへ', async () => {
    expect(read('src/lib/license.ts')).toContain("'https://www.knot-relations.com/channellog/buy'");
    expect(read('src/lib/license.ts')).toContain("'https://www.knot-relations.com/en/channellog/buy'");
    expect(read('src/lib/support.ts')).toContain("'https://www.knot-relations.com/api/channellog/support'");
  });
});

describe('お知らせの送り先', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
  it('管理画面では、見られるチャンネルのときだけ名前を出す', () => {
    const admin = read('src/app/(app)/admin/page.tsx');
    expect(admin).toContain('await canSeeChannel(viewer.userId, appSettings.alert_channel_id)');
  });
  it('インストールの直後に、選んだチャンネルへ 1 通だけ知らせる（届かなくても設定は終える）', () => {
    const cb = read('src/app/api/setup/callback/route.ts');
    expect(cb).toContain('await sendWelcome(data.incoming_webhook.url, notifyLang)');
    expect(cb).toMatch(/catch \{\s*\/\/ 送れなくても続ける/);
  });
});
