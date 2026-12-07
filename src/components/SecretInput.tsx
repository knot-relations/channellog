'use client';
// 鍵（トークン）の入力欄。貼った値を確かめられるよう「表示」ボタンで見せられる。最初は隠しておく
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
      <button type="button" className="button" aria-pressed={shown} onClick={() => setShown((v) => !v)}>
        {shown ? '隠す' : '表示'}
      </button>
    </span>
  );
}
