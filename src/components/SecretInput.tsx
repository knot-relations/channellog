'use client';
// 鍵（トークン）の入力欄。貼った値を確かめられるよう、欄の右端の目のボタンで見せられる。最初は隠しておく。
// type="password" にするとブラウザがパスワードとして保存しようとするので、普通の文字の欄にして CSS で伏せる
// （-webkit-text-security。効かないブラウザでは伏せずに見えるだけ）
import { useState } from 'react';

export function SecretInput({ name, required, labels }: { name: string; required?: boolean; labels: { show: string; hide: string } }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="secret-input">
      <input
        type="text"
        className={shown ? undefined : 'secret-input-masked'}
        name={name}
        required={required}
        autoComplete="off"
        data-1p-ignore
        data-lpignore="true"
        autoCapitalize="off"
        spellCheck={false}
      />
      <button
        type="button"
        className="secret-input-toggle"
        aria-pressed={shown}
        aria-label={shown ? labels.hide : labels.show}
        title={shown ? labels.hide : labels.show}
        onClick={() => setShown((v) => !v)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
          {shown && <path d="M3 3l18 18" />}
        </svg>
      </button>
    </span>
  );
}
