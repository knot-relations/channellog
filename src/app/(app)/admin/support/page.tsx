import Link from 'next/link';
import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { Credit } from '@/components/Credit';
import { requireViewer } from '@/lib/auth';
import { diagnosticsText, selfTest, type CheckStatus } from '@/lib/diagnostics';
import { getSettings } from '@/lib/settings';
import { sendSupportRequest } from '@/lib/support';
import { APP_VERSION } from '@/lib/version';
import { getT } from '@/lib/i18n';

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
  const t = (await getT()).support;
  const errorText = sp.error && Object.hasOwn(t.errors, sp.error) ? t.errors[sp.error as keyof typeof t.errors] : null;

  // 自己診断は数秒かかる（Blob の読み書き・Slack への問い合わせ）。先に画面の枠を出し、結果はあとから流し込む
  return (
    <div className="admin">
      <header className="channel-head">
        <div className="channel-title"><h1>{t.title}</h1></div>
      </header>
      <div className="admin-body">
        <p><Link href="/admin">{t.back}</Link>　{t.version(APP_VERSION)}</p>
        {sp.sent && <p className="notice" role="status">{t.sent}</p>}
        {errorText && <p className="notice" role="alert">{errorText}</p>}
        <Suspense fallback={<SupportLoading />}>
          <SupportBody />
        </Suspense>
        <Credit />
      </div>
    </div>
  );
}

async function SupportLoading() {
  const t = (await getT()).support;
  return (
    <section>
      <h2>{t.diagnostics}</h2>
      <p role="status" aria-live="polite">{t.running}</p>
    </section>
  );
}

async function SupportBody() {
  const all = await getT();
  const t = all.support;
  const checksP = selfTest(all.diag);
  const [checks, text, settings] = await Promise.all([checksP, diagnosticsText(checksP, all.diag), getSettings()]);
  const teamId = settings.slack_team_id;

  return (
    <>
      <section>
        <h2>{t.diagnostics}</h2>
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
        <h2>{t.contact}</h2>
        <p>
          {t.contactNote1}{' '}
          {t.contactNote2}
        </p>
        {teamId ? (
          <form action={send} className="setup-form">
            <label>
              {t.email}
              <input type="email" name="email" required autoComplete="email" maxLength={200} />
            </label>
            <label>
              {t.problem}
              <textarea name="message" required rows={6} maxLength={5000} className="support-message" />
            </label>
            <details>
              <summary>{t.toSend(text.split('\n').length)}</summary>
              <textarea name="diagnostics" readOnly value={text} rows={16} className="setup-manifest" />
            </details>
            <button type="submit" className="button button-primary">{t.send}</button>
          </form>
        ) : (
          <p>{t.notConnected}</p>
        )}
      </section>
    </>
  );
}
