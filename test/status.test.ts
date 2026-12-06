import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('状態（管理者が意図して止めたものは問題として知らせない）', () => {
  const alerts = read('src/lib/alerts.ts');

  it('非公開チャンネルからボットを外しても、問題にしない', () => {
    expect(alerts).not.toMatch(/key: `left:/);
  });

  it('Slack のアプリが外されたら、ほかの問題を出さずに「止まっています」とだけ出す', () => {
    const removed = alerts.indexOf('if (await slackAppRemoved())');
    expect(removed).toBeGreaterThan(0);
    expect(removed).toBeLessThan(alerts.indexOf('// 取り込み（初回か毎日の照合）が 2 日以上成功していないチャンネル'));
    expect(alerts).toMatch(/problems: \[\],\n\s+notify: \[\],/);
  });

  it('試用が終わったことは、画面の問題ではなく止まっている理由として出す（通知は 1 回）', () => {
    expect(alerts).toContain("notify.push({ key: 'license:stopped', once: true");
    expect(alerts).not.toMatch(/problems\.push\(\{\s*key: 'license:stopped'/);
  });

  it('画面の言葉は「見張り」ではなく「状態」', () => {
    for (const f of ['src/app/(app)/admin/page.tsx', 'src/app/setup/page.tsx', 'src/lib/alerts.ts']) {
      expect(read(f).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')).not.toContain('見張り');
    }
  });
});

describe('容量（サービスの上限をアプリに書かない）', () => {
  it('状態の通知と管理画面は、Neon・Vercel の無料プランの上限の数字で判定・表示しない', () => {
    const alerts = read('src/lib/alerts.ts');
    expect(alerts).not.toContain('FREE_DB_BYTES');
    expect(alerts).not.toContain('WARN_RATIO');
    expect(read('src/app/(app)/admin/page.tsx')).not.toContain('無料プランの上限');
  });

  it('実際に断られたこと（DB の disk_full・Blob の停止）で知らせる', () => {
    const alerts = read('src/lib/alerts.ts');
    expect(alerts).toContain("'53100'");
    expect(alerts).toContain('BlobStoreSuspendedError');
  });
});
