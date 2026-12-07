'use client';
// 鍵（トークン）の入力欄。貼った値を確かめられるよう、欄の右端の目のボタンで見せられる。最初は隠しておく
import { useState } from 'react';

export function SecretInput({ name, required }: { name: string; required?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="secret-input">
      <input
        type={shown ? 'text' : 'password'}
        name={name}
        required={required}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
      />
      <button
        type="button"
        className="secret-input-toggle"
        aria-pressed={shown}
        aria-label={shown ? '隠す' : '表示する'}
        title={shown ? '隠す' : '表示する'}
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
