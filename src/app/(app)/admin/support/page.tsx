import Link from 'next/link';
import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { Credit } from '@/components/Credit';
import { requireViewer } from '@/lib/auth';
import { diagnosticsText, selfTest, type CheckStatus } from '@/lib/diagnostics';
import { getSettings } from '@/lib/settings';
import { sendSupportRequest } from '@/lib/support';
import { APP_VERSION } from '@/lib/version';

// 自己診断と問い合わせ（docs/product-spec.md §9-5）。Slack の管理者・オーナーだけ。
// 診断情報は、お客さんが中身を見て「送る」を押したときだけ、その中身だけを当方に送る。

export const maxDuration = 60;

async function send(form: FormData) {
  'use server';
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const r = await sendSupportRequest({
    email: String(form.get('email') ?? ''),
    message: String(form.get('message') ?? ''),
    diagnostics: String(form.get('diagnostics') ?? ''),
  });
  redirect(r.ok ? '/admin/support?sent=1' : `/admin/support?error=${encodeURIComponent(r.error)}`);
}

const MARK: Record<CheckStatus, string> = { ok: '○', warn: '△', ng: '×' };

export default async function SupportPage({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect('/');
  const sp = await searchParams;

  // 自己診断は数秒かかる（Blob の読み書き・Slack への問い合わせ）。先に画面の枠を出し、結果はあとから流し込む
  return (
    <div className="admin">
      <header className="channel-head">
        <div className="channel-title"><h1>サポート</h1></div>
      </header>
      <div className="admin-body">
        <p><Link href="/admin">← 管理に戻る</Link>　版 {APP_VERSION}</p>
        {sp.sent && <p className="notice" role="status">送りました。返信は、入力したメールアドレスに届きます。</p>}
        {sp.error && <p className="notice" role="alert">{sp.error}</p>}
        <Suspense fallback={<SupportLoading />}>
          <SupportBody />
        </Suspense>
        <Credit />
      </div>
    </div>
  );
}

function SupportLoading() {
  return (
    <section>
      <h2>自己診断</h2>
      <p role="status" aria-live="polite">診断しています…（数秒かかります）</p>
    </section>
  );
}

async function SupportBody() {
  const checksP = selfTest();
  const [checks, text, settings] = await Promise.all([checksP, diagnosticsText(checksP), getSettings()]);
  const teamId = settings.slack_team_id;

  return (
    <>
      <section>
        <h2>自己診断</h2>
        <table className="table">
          <tbody>
            {checks.map((c) => (
              <tr key={c.key}>
                <th>{MARK[c.status]} {c.label}</th>
                <td className={c.status === 'ng' ? 'err' : undefined}>
                  {c.detail}
                  {c.hint && <><br />{c.hint}</>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>問い合わせる</h2>
        <p>
          困っていることを書いて「送る」を押すと、下の診断情報と一緒に開発元に届きます。メーラーは開きません。
          診断情報には、メッセージ・ファイル・人やチャンネルの名前・鍵は入りません（送る前に中身を確かめられます）。
        </p>
        {teamId ? (
          <form action={send} className="setup-form">
            <label>
              返信先のメールアドレス
              <input type="email" name="email" required autoComplete="email" maxLength={200} />
            </label>
            <label>
              困っていること
              <textarea name="message" required rows={6} maxLength={5000} className="support-message" />
            </label>
            <details>
              <summary>送る診断情報（{text.split('\n').length} 行）</summary>
              <textarea name="diagnostics" readOnly value={text} rows={16} className="setup-manifest" />
            </details>
            <button type="submit" className="button button-primary">送る</button>
          </form>
        ) : (
          <p>Slack とつなぐ前は、ここから送れません。設定の案内画面の連絡先にメールしてください。</p>
        )}
      </section>
    </>
  );
}
