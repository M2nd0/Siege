import { ORDERS } from '../balance/movement';

/**
 * Compact unit-id lists (UNIT_CONTROL v1.2 O8). A list of more than `ORDERS.idRangeThreshold`
 * ids is sent as `{ r: [start, count, start, count, …] }` over the ascending, de-duplicated
 * ids; shorter lists stay plain arrays. Decoding restores the ascending list.
 */
export interface IdRanges {
  r: number[];
}

export function packIds(ids: readonly number[]): number[] | IdRanges {
  if (ids.length <= ORDERS.idRangeThreshold) return ids.slice();
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const r: number[] = [];
  let start = sorted[0]!;
  let prev = start;
  for (let i = 1; i < sorted.length; i++) {
    const id = sorted[i]!;
    if (id === prev + 1) {
      prev = id;
      continue;
    }
    r.push(start, prev - start + 1);
    start = prev = id;
  }
  r.push(start, prev - start + 1);
  return { r };
}

/** Inverse of `packIds`; returns null for anything malformed or absurdly large. */
export function unpackIds(v: unknown, max = 1000): number[] | null {
  if (Array.isArray(v)) return v.every((x) => Number.isInteger(x)) ? (v as number[]) : null;
  if (typeof v !== 'object' || v === null) return null;
  const r = (v as IdRanges).r;
  if (!Array.isArray(r) || r.length % 2 !== 0) return null;
  const out: number[] = [];
  for (let i = 0; i < r.length; i += 2) {
    const start = r[i];
    const n = r[i + 1];
    if (!Number.isInteger(start) || !Number.isInteger(n) || (n as number) < 1) return null;
    if (out.length + (n as number) > max) return null;
    for (let k = 0; k < (n as number); k++) out.push((start as number) + k);
  }
  return out;
}
