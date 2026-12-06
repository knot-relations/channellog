import { describe, expect, it } from 'vitest';
import { slackWorkspaceUrl } from '../src/lib/slackLinks';

describe('Slack へのリンク', () => {
  it('ワークスペースの ID から Slack の画面の URL を作る。形が違えば作らない', () => {
    expect(slackWorkspaceUrl('T0BR4MYT16J')).toBe('https://app.slack.com/client/T0BR4MYT16J');
    expect(slackWorkspaceUrl(null)).toBeNull();
    expect(slackWorkspaceUrl('T0/../x')).toBeNull();
    expect(slackWorkspaceUrl('javascript:alert(1)')).toBeNull();
  });
});
