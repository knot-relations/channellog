import { notFound } from 'next/navigation';
import { env } from '@/lib/env';
import { isSetupOpen, SETUP_WINDOW_HOURS } from '@/lib/setup';
import { getSettings, setupStateOf, type SetupState } from '@/lib/settings';
import { buildManifest } from '@/lib/slack/manifest';
import RegionWarning from '@/components/RegionWarning';
import { SecretInput } from '@/components/SecretInput';
import { createAppAction, manualAppAction } from './actions';
import { Suspense } from 'react';
import { LangSwitch } from '@/components/LangSwitch';
import { getLang, getT } from '@/lib/i18n';
import { pick } from '@/lib/lang';

// 設定の案内画面（docs/product-spec.md §5）。設定が終わったら 404。

export const dynamic = 'force-dynamic';

type Search = { error?: string; code?: string; manual?: string };

export default async function SetupPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const t = (await getT()).setup;
  const ui = (await getT()).ui;

  let state: SetupState;
  try {
    state = setupStateOf(await getSettings({ fresh: true }));
  } catch (e) {
    console.error('setup:', e instanceof Error ? e.message : e);
    return (
      <Card title={t.dbTitle}>
        <p className="login-error" role="alert">{t.dbError}</p>
        <p>
          {t.dbCheckNeon}{' '}
          {t.dbCheckSecretBefore}<code>CRON_SECRET</code>{t.dbCheckSecretAfter}
        </p>
      </Card>
    );
  }
  if (state === 'installed') notFound();

  const error = sp.error ? (sp.error === 'slack'
    ? `${t.slackFailed(sp.code ?? 'unknown')}${pick(t.slackErrors, sp.code) ?? ''}`
    : pick(t.errors, sp.error) ?? t.failed) : null;
  const errorView = error && <p className="login-error" role="alert">{error}</p>;

  if (!(await isSetupOpen())) {
    return (
      <Card title={t.expiredTitle}>
        <p>{t.expiredWindow(SETUP_WINDOW_HOURS)}</p>
        <p>{t.expiredRedeploy(SETUP_WINDOW_HOURS)}</p>
      </Card>
    );
  }

  const regionWarning = <RegionWarning databaseUrl={env.databaseUrl} className="setup-warning" />;

  if (state === 'app_created') {
    return (
      <Card title={t.installTitle}>
        {regionWarning}
        <p>{t.appCreated}</p>
        <p>
          {t.chooseChannelBefore}<strong>{t.allow}</strong>{t.chooseChannelAfter}
        </p>
        {errorView}
        <a className="button button-primary" href="/api/setup/install">{t.installButton}</a>
      </Card>
    );
  }

  const manifest = JSON.stringify(buildManifest(env.appUrl, await getLang()), null, 2);
  return (
    <Card title={t.createTitle}>
      {regionWarning}
      <p>{t.createIntro}</p>
      <ol className="setup-steps">
        <li>
          <a href="https://api.slack.com/apps" target="_blank" rel="noreferrer">api.slack.com/apps</a>{t.step1After}
        </li>
        <li>{t.step2Before}<strong>Generate Token</strong>{t.step2After}</li>
        <li>{t.step3Before}<strong>Access Token</strong>{t.or}<strong>Refresh Token</strong>{t.step3After}</li>
      </ol>
      {sp.manual ? null : errorView}
      <form action={createAppAction} className="setup-form">
        <label>
          {t.tokenLabel}
          <SecretInput name="config_token" required labels={{ show: ui.show, hide: ui.hide }} />
        </label>
        <button className="button button-primary" type="submit">{t.createButton}</button>
      </form>

      <details className="setup-manual" open={!!sp.manual}>
        <summary>{t.manualSummary}</summary>
        <ol className="setup-steps">
          <li><a href="https://api.slack.com/apps?new_app=1" target="_blank" rel="noreferrer">api.slack.com/apps</a>{t.manual1After}</li>
          <li>{t.manual2}</li>
          <li>{t.manual3}</li>
        </ol>
        <textarea className="setup-manifest" readOnly value={manifest} rows={12} />
        {sp.manual ? errorView : null}
        <form action={manualAppAction} className="setup-form">
          <label>App ID<input name="app_id" required autoComplete="off" spellCheck={false} /></label>
          <label>Client ID<input name="client_id" required autoComplete="off" spellCheck={false} /></label>
          <label>Client Secret<input type="password" name="client_secret" required autoComplete="off" /></label>
          <label>Signing Secret<input type="password" name="signing_secret" required autoComplete="off" /></label>
            <button className="button" type="submit">{t.continueButton}</button>
        </form>
      </details>
    </Card>
  );
}

async function Card({ title, children }: { title: string; children: React.ReactNode }) {
  const lang = await getLang();
  const t = await getT();
  return (
    <div className="login">
      <div className="login-card setup-card">
        <h1>{title}</h1>
        {children}
      </div>
      <footer className="credit">
        <p><Suspense><LangSwitch to={lang === 'ja' ? 'en' : 'ja'} label={t.switchTo} /></Suspense></p>
      </footer>
    </div>
  );
}
