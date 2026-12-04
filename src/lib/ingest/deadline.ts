// 1 回の実行時間の上限の手前で区切るための目印（docs/spec.md §5-3）

export class Deadline {
  private readonly end: number;
  constructor(seconds: number, private readonly marginMs = 20_000) {
    this.end = Date.now() + seconds * 1000;
  }
  nearlyOver(): boolean {
    return Date.now() > this.end - this.marginMs;
  }
  // 区切りの目印まで、あと何ミリ秒あるか（0 以上）
  remainingMs(): number {
    return Math.max(0, this.end - this.marginMs - Date.now());
  }
}
