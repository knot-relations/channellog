import type { Instrumentation } from 'next';

// 画面・API・サーバーアクションで起きたエラーを 1 か所で拾い、お客さんの DB に残す（docs/product-spec.md §9-5）
export const onRequestError: Instrumentation.onRequestError = async (err, _request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { recordError } = await import('./lib/appErrors');
  const digest = typeof err === 'object' && err !== null && 'digest' in err ? String((err as { digest: unknown }).digest) : '';
  await recordError(`request:${context.routePath}`, err, [context.routeType, digest && `digest ${digest}`].filter(Boolean).join(' '));
};
