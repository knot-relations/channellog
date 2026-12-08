import type { Lang } from '../lang';
import { en } from './en';
import { ja } from './ja';

// 文言の辞書。型は日本語のものに合わせる（英語に足りないキーがあると型のエラーになる）
export type Messages = typeof ja;
export type UiText = Messages['ui'];

export const messages: Record<Lang, Messages> = { ja, en };
