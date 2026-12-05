import 'server-only';
import { sql } from './db';
import { redact } from './redact';

// エラーの記録（docs/product-spec.md §9-5）。お客さんの DB に直近 KEEP 件だけ残す。
// 記録に失敗しても、元の処理は止めない（何も投げない）。

const KEEP = 500;

export async function recordError(source: string, err: unknown, detail?: string): Promise<void> {
  try {
    const e = err as { message?: unknown; stack?: unknown; code?: unknown };
    const message = redact(String(e?.message ?? err), 500);
    const stack = typeof e?.stack === 'string' ? e.stack.split('\n').slice(1, 8).join('\n') : '';
    const extra = [detail, stack].filter(Boolean).join('\n');
    const s = sql();
    await s`
      insert into app_errors (source, message, detail)
      values (${source.slice(0, 100)}, ${message}, ${extra ? redact(extra, 2000) : null})
    `;
    await s`delete from app_errors where id <= (select max(id) - ${KEEP} from app_errors)`;
  } catch {
    // 記録できなくても元の処理を続ける
  }
}

export type AppErrorRow = { at: Date; source: string; message: string; detail: string | null };

export async function recentErrors(limit = 30): Promise<AppErrorRow[]> {
  return sql()<AppErrorRow[]>`
    select at, source, message, detail from app_errors order by id desc limit ${limit}
  `;
}
