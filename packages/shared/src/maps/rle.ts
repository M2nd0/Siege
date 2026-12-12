/**
 * Run-length codec for map paint layers (MAP_EDITOR_PLAN D1). A run is an Int16 value and a
 * uint16 count, both little-endian, stored as base64. Pure: no DOM or Node APIs.
 */

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    const rem = bytes.length - i;
    out += ALPHA[(n >> 18) & 63]! + ALPHA[(n >> 12) & 63]!;
    out += rem > 1 ? ALPHA[(n >> 6) & 63]! : '=';
    out += rem > 2 ? ALPHA[n & 63]! : '=';
  }
  return out;
}

export function base64ToBytes(s: string): Uint8Array {
  if (s.length % 4 !== 0 || !B64_RE.test(s)) throw new RangeError('invalid base64 paint data');
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => {
      const ch = s[i + k]!;
      return ch === '=' ? 0 : ALPHA.indexOf(ch);
    });
    const n = (v[0]! << 18) | (v[1]! << 12) | (v[2]! << 6) | v[3]!;
    const bytes = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    for (let k = 0; k < 3 && o < out.length; k++) out[o++] = bytes[k]!;
  }
  return out;
}

/** Encodes integer values in Int16 range as runs. */
export function encodeRuns(values: ArrayLike<number>): string {
  const bytes: number[] = [];
  const n = values.length;
  let i = 0;
  while (i < n) {
    const v = values[i]!;
    if (!Number.isInteger(v) || v < -32768 || v > 32767) {
      throw new RangeError(`paint value out of Int16 range: ${v}`);
    }
    let j = i + 1;
    while (j < n && values[j] === v && j - i < 65535) j++;
    const count = j - i;
    const vv = v & 0xffff;
    bytes.push(vv & 255, vv >> 8, count & 255, count >> 8);
    i = j;
  }
  return bytesToBase64(Uint8Array.from(bytes));
}

/** Decodes runs into exactly `length` values; throws if the run lengths do not add up. */
export function decodeRuns(s: string, length: number): Int16Array {
  const bytes = base64ToBytes(s);
  if (bytes.length % 4 !== 0) throw new RangeError('truncated run data');
  const out = new Int16Array(length);
  let o = 0;
  for (let b = 0; b < bytes.length; b += 4) {
    const v = (((bytes[b + 1]! << 8) | bytes[b]!) << 16) >> 16;
    const count = bytes[b + 2]! | (bytes[b + 3]! << 8);
    if (o + count > length) throw new RangeError('run data longer than the map');
    out.fill(v, o, o + count);
    o += count;
  }
  if (o !== length) throw new RangeError(`run data covers ${o} of ${length} values`);
  return out;
}
