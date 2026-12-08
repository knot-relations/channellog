import 'server-only';
import { cookies, headers } from 'next/headers';
import { DEFAULT_TZ, isLang, isTimeZone, LANG_COOKIE, langFromAcceptLanguage, TZ_COOKIE, type Fmt, type Lang } from './lang';
import { messages, type Messages } from './messages';

// 画面の言語と時間帯を、リクエストから決める（決め方は ./lang.ts）。
// Slack への通知など、見る人がいないところでは使わない（notifyLang を使う）

export async function getLang(): Promise<Lang> {
  const chosen = (await cookies()).get(LANG_COOKIE)?.value;
  if (isLang(chosen)) return chosen;
  return langFromAcceptLanguage((await headers()).get('accept-language'));
}

export async function getT(): Promise<Messages> {
  return messages[await getLang()];
}

export async function getFmt(): Promise<Fmt> {
  const tz = (await cookies()).get(TZ_COOKIE)?.value;
  return { lang: await getLang(), tz: isTimeZone(tz) ? tz : DEFAULT_TZ };
}

