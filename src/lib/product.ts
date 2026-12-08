import type { Lang } from './lang';

// 製品と作り手の表示（docs/product-spec.md §10-2）。ログイン画面と管理画面のいちばん下に出す。
// 作り手の名前は言語で変わるので、文言の辞書（credit.vendor）にある
export const PRODUCT_NAME = 'ChannelLog';
const HP = 'https://www.knot-relations.com';

export function productPage(lang: Lang): string {
  return `${HP}${lang === 'en' ? '/en' : ''}/channellog`;
}
export function termsPage(lang: Lang): string {
  return `${HP}${lang === 'en' ? '/en' : ''}/channellog/terms`;
}
