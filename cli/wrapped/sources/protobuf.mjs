// A protobuf wire-format reader just big enough for Antigravity's metadata
// blobs: no schema, only field numbers, varints and nested messages. A
// length-delimited field is tried as a nested message and kept as bytes when
// it does not parse as one. Strings are returned only when asked for by path.

function varint(b, i) {
  let r = 0;
  let mul = 1;
  for (let n = 0; n < 10; n++) {
    if (i >= b.length) throw new Error('truncated varint');
    const x = b[i++];
    r += (x & 0x7f) * mul;
    mul *= 128;
    if (!(x & 0x80)) return [r, i];
  }
  throw new Error('varint too long');
}

/**
 * @param {Buffer} b
 * @returns {{ f: number, v?: number, bytes?: Buffer, msg?: any[] }[] | null} null when b is not a message
 */
export function decode(b, depth = 0) {
  const out = [];
  let i = 0;
  try {
    while (i < b.length) {
      let key;
      [key, i] = varint(b, i);
      const f = Math.floor(key / 8);
      const wt = key % 8;
      if (f === 0) return null;
      if (wt === 0) {
        let v;
        [v, i] = varint(b, i);
        out.push({ f, v });
      } else if (wt === 1) {
        if (i + 8 > b.length) return null;
        i += 8;
      } else if (wt === 5) {
        if (i + 4 > b.length) return null;
        i += 4;
      } else if (wt === 2) {
        let n;
        [n, i] = varint(b, i);
        if (i + n > b.length) return null;
        const bytes = b.subarray(i, i + n);
        i += n;
        const msg = depth < 8 && n > 0 ? decode(bytes, depth + 1) : null;
        out.push({ f, bytes, msg });
      } else {
        return null;
      }
    }
  } catch {
    return null;
  }
  return out;
}

/** The first varint at field f of a decoded message. */
export const int = (msg, f) => msg?.find((x) => x.f === f && x.v !== undefined)?.v;

/** The first nested message at field f. */
export const sub = (msg, f) => msg?.find((x) => x.f === f && x.msg)?.msg;

/** The first length-delimited field f, as UTF-8 text. */
export const str = (msg, f) => {
  const x = msg?.find((y) => y.f === f && y.bytes);
  return x ? x.bytes.toString('utf8') : undefined;
};

/** Every nested message anywhere below, depth first. */
export function* messages(msg) {
  for (const x of msg ?? []) {
    if (x.msg) {
      yield x.msg;
      yield* messages(x.msg);
    }
  }
}
