import { deflateRawSync } from 'node:zlib';

// zip を少しずつ作って流す（書き出し用・docs/product-spec.md §10-1）。
// 1 つのファイルの中身は全部そろってから書く（大きさと CRC を先に書けるので、データ記述子が要らない）。
// 名前は UTF-8（一般目的のビットの 11）。件数が 65535 を超えたら ZIP64 の終わりの記録を書く。
// 合計が 4 GB を超えるものは作らない（書き出しはメッセージだけなので、そこまで大きくならない）。

export type ZipEntry = { name: string; data: Uint8Array; mtime?: Date };

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d: Date): { time: number; date: number } {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

const MAX32 = 0xffffffff;

type Central = { name: Uint8Array; crc: number; csize: number; usize: number; method: number; time: number; date: number; offset: number };

export function zipStream(entries: AsyncIterable<ZipEntry>): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const central: Central[] = [];
  let offset = 0;
  const it = entries[Symbol.asyncIterator]();
  let done = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (done) return;
      try {
        const next = await it.next();
        if (!next.done) {
          const e = next.value;
          const name = enc.encode(e.name);
          const crc = crc32(e.data);
          // 小さいものや縮まないものはそのまま入れる
          const deflated = e.data.length > 64 ? deflateRawSync(e.data, { level: 6 }) : null;
          const useDeflate = !!deflated && deflated.length < e.data.length;
          const body = useDeflate ? deflated! : e.data;
          const method = useDeflate ? 8 : 0;
          const { time, date } = dosTime(e.mtime ?? new Date());
          if (offset + 30 + name.length + body.length > MAX32 || e.data.length > MAX32) {
            throw new Error('書き出しが 4 GB を超えました / The export exceeded 4 GB');
          }
          const h = new DataView(new ArrayBuffer(30));
          h.setUint32(0, 0x04034b50, true);
          h.setUint16(4, 20, true);
          h.setUint16(6, 0x0800, true);
          h.setUint16(8, method, true);
          h.setUint16(10, time, true);
          h.setUint16(12, date, true);
          h.setUint32(14, crc, true);
          h.setUint32(18, body.length, true);
          h.setUint32(22, e.data.length, true);
          h.setUint16(26, name.length, true);
          h.setUint16(28, 0, true);
          central.push({ name, crc, csize: body.length, usize: e.data.length, method, time, date, offset });
          offset += 30 + name.length + body.length;
          controller.enqueue(new Uint8Array(h.buffer));
          controller.enqueue(name);
          controller.enqueue(body);
          return;
        }
        // 中央ディレクトリと終わりの記録
        done = true;
        const cdStart = offset;
        let cdSize = 0;
        for (const c of central) {
          const h = new DataView(new ArrayBuffer(46));
          h.setUint32(0, 0x02014b50, true);
          h.setUint16(4, 0x0314, true); // 作った側: UNIX・2.0
          h.setUint16(6, 20, true);
          h.setUint16(8, 0x0800, true);
          h.setUint16(10, c.method, true);
          h.setUint16(12, c.time, true);
          h.setUint16(14, c.date, true);
          h.setUint32(16, c.crc, true);
          h.setUint32(20, c.csize, true);
          h.setUint32(24, c.usize, true);
          h.setUint16(28, c.name.length, true);
          h.setUint32(38, (0o100644 << 16) >>> 0, true); // ふつうのファイル rw-r--r--
          h.setUint32(42, c.offset, true);
          controller.enqueue(new Uint8Array(h.buffer));
          controller.enqueue(c.name);
          cdSize += 46 + c.name.length;
        }
        if (cdStart + cdSize > MAX32) throw new Error('書き出しが 4 GB を超えました / The export exceeded 4 GB');
        const many = central.length > 0xffff;
        if (many) {
          const z = new DataView(new ArrayBuffer(56 + 20));
          z.setUint32(0, 0x06064b50, true);
          z.setBigUint64(4, 44n, true);
          z.setUint16(12, 45, true);
          z.setUint16(14, 45, true);
          z.setBigUint64(24, BigInt(central.length), true);
          z.setBigUint64(32, BigInt(central.length), true);
          z.setBigUint64(40, BigInt(cdSize), true);
          z.setBigUint64(48, BigInt(cdStart), true);
          // ZIP64 の終わりの記録の場所
          z.setUint32(56, 0x07064b50, true);
          z.setBigUint64(64, BigInt(cdStart + cdSize), true);
          z.setUint32(72, 1, true);
          controller.enqueue(new Uint8Array(z.buffer));
        }
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, many ? 0xffff : central.length, true);
        end.setUint16(10, many ? 0xffff : central.length, true);
        end.setUint32(12, cdSize, true);
        end.setUint32(16, cdStart, true);
        controller.enqueue(new Uint8Array(end.buffer));
        controller.close();
      } catch (err) {
        done = true;
        controller.error(err);
        await it.return?.();
      }
    },
    async cancel() {
      done = true;
      await it.return?.();
    },
  });
}
