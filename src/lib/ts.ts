// Slack の ts（"1700000000.123456"）を扱う。数値にすると桁が落ちるので文字列のまま持つ。

export function tsToDate(ts: string): Date {
  const [sec, micro = '0'] = ts.split('.');
  return new Date(Number(sec) * 1000 + Math.floor(Number(micro.padEnd(6, '0').slice(0, 6)) / 1000));
}

export function dateToTs(d: Date): string {
  return (d.getTime() / 1000).toFixed(6);
}

export function isTs(v: string | undefined | null): v is string {
  return !!v && /^\d{9,11}\.\d{1,6}$/.test(v);
}
