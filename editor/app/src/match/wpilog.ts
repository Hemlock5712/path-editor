// Reads a robot's log: WPILib's .wpilog, or AdvantageKit's .wpilogxz (the same, packed with xz). A log that was cut off or
// damaged keeps everything before that, as the robot is switched off without closing its log.
//
// The file is gone through once to find each topic's records; values are read when they are asked for.
// The format: https://github.com/wpilibsuite/allwpilib/blob/main/wpiutil/doc/datalog.adoc

import { decodePose2d } from "../nt4/client.ts";

/** The most a log may unpack to: a small damaged or hostile file mustn't fill the memory. */
export const MOST_BYTES = 1536 * 1024 * 1024;

export interface Topic {
  /** As logged, such as "/RealOutputs/Odometry/Robot" or "NT:/Telemetry/Path/ToReef/Phase". */
  readonly name: string;
  readonly type: string;
  /** Seconds since the log's first record, never going back. */
  readonly t: Float64Array;
}

interface Records extends Topic {
  readonly at: Uint32Array;
  readonly size: Uint32Array;
}

const text = new TextDecoder();

/** Little-endian, up to 8 bytes: past 2^53 it is rounded, which a time in microseconds never reaches. */
function int(d: Uint8Array, at: number, bytes: number): number {
  let v = 0;
  for (let i = bytes - 1; i >= 0; i--) v = v * 256 + d[at + i]!;
  return v;
}

interface Entry {
  readonly name: string;
  readonly type: string;
  n: number;
}

export class Log {
  readonly topics: ReadonlyMap<string, Topic>;
  /** Seconds from the first record to the last. */
  readonly seconds: number;
  /** The end of the file is missing or can't be read. */
  readonly cut: boolean;
  private readonly view: DataView;

  constructor(
    private readonly bytes: Uint8Array,
    packedCut = false,
  ) {
    if (bytes.length < 12 || text.decode(bytes.subarray(0, 6)) !== "WPILOG") throw new Error("This isn't a robot log (.wpilog or .wpilogxz)");
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // count each topic's records, then keep where they are
    const topics = new Map<string, Entry>();
    let first = Infinity;
    let last = 0;
    let whole = this.each(topics, (e, t) => {
      e.n++;
      if (t < first) first = t;
      if (t > last) last = t;
    });
    whole &&= !packedCut;
    const kept = new Map<string, Records>();
    for (const e of topics.values()) kept.set(e.name, { name: e.name, type: e.type, t: new Float64Array(e.n), at: new Uint32Array(e.n), size: new Uint32Array(e.n) });
    const next = new Map<string, number>();
    this.each(new Map(), ({ name }, t, at, size) => {
      const r = kept.get(name)!;
      const i = next.get(name) ?? 0;
      next.set(name, i + 1);
      r.t[i] = Math.max((t - first) / 1e6, i > 0 ? r.t[i - 1]! : 0);
      r.at[i] = at;
      r.size[i] = size;
    });
    this.topics = kept;
    this.seconds = Number.isFinite(first) ? (last - first) / 1e6 : 0;
    this.cut = !whole;
  }

  /** Every value record in order. False if the file ends badly. */
  private each(topics: Map<string, Entry>, value: (entry: Entry, micros: number, at: number, size: number) => void): boolean {
    const d = this.bytes;
    const open = new Map<number, Entry>();
    let p = 12 + this.view.getUint32(8, true);
    while (p < d.length) {
      const head = d[p]!;
      const [a, b, c] = [(head & 3) + 1, ((head >> 2) & 3) + 1, ((head >> 4) & 7) + 1];
      const at = p + 1 + a + b + c;
      if (at > d.length) return false;
      const id = int(d, p + 1, a);
      const size = int(d, p + 1 + a, b);
      if (at + size > d.length) return false;
      if (id !== 0) {
        const entry = open.get(id);
        if (!entry) return false;
        value(entry, int(d, p + 1 + a + b, c), at, size);
      } else if (size === 0) {
        return false; // the blank end of a file the robot was still writing
      } else if (d[at] === 0) {
        const string = (from: number): [string, number] => {
          const end = from + 4 + this.view.getUint32(from, true);
          if (end > at + size) throw new Error("bad name");
          return [text.decode(d.subarray(from + 4, end)), end];
        };
        try {
          const [name, after] = string(at + 5);
          const [type] = string(after);
          // a topic can stop and start again: it is still one topic
          const was = topics.get(name);
          const entry = was?.type === type ? was : { name: was ? `${name} (${type})` : name, type, n: 0 };
          topics.set(entry.name, entry);
          open.set(this.view.getUint32(at + 1, true), entry);
        } catch {
          return false;
        }
      }
      p = at + size;
    }
    return true;
  }

  private read<T>(name: string, one: (at: number, size: number) => T): T[] {
    const r = this.topics.get(name) as Records | undefined;
    return r ? Array.from(r.at, (at, i) => one(at, r.size[i]!)) : [];
  }

  /** A number or a true or false (1 or 0) at each of the topic's times; NaN for any other type. */
  numbers(name: string): Float64Array {
    const type = this.topics.get(name)?.type;
    const v = this.view;
    const one =
      type === "double" ? (at: number) => v.getFloat64(at, true)
      : type === "float" ? (at: number) => v.getFloat32(at, true)
      : type === "int64" ? (at: number) => v.getInt32(at + 4, true) * 2 ** 32 + v.getUint32(at, true)
      : type === "boolean" ? (at: number) => v.getUint8(at)
      : () => Number.NaN; // prettier-ignore
    return Float64Array.from(this.read(name, one));
  }

  strings(name: string): string[] {
    return this.read(name, (at, size) => text.decode(this.bytes.subarray(at, at + size)));
  }

  raw(name: string): Uint8Array[] {
    return this.read(name, (at, size) => this.bytes.subarray(at, at + size));
  }

  poses(name: string): ({ x: number; y: number; heading: number } | null)[] {
    return this.raw(name).map(decodePose2d);
  }
}

/** Unpacks xz, keeping what comes before any damage. */
async function unpack(packed: Blob): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const { XzReadableStream } = await import("xz-decompress");
  const reader = (new XzReadableStream(packed.stream()) as ReadableStream<Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let cut = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value.slice()); // the unpacker uses its own buffer again
      size += value.length;
      if (size > MOST_BYTES) throw new RangeError("This log is too big to open here");
    }
  } catch (e) {
    if (e instanceof RangeError) throw e;
    cut = true;
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return { bytes, cut };
}

/** Opens a log, packed or not. Throws, in the user's words, if it isn't one. */
export async function openLog(file: Blob): Promise<Log> {
  if (file.size > MOST_BYTES) throw new Error("This log is too big to open here");
  const magic = new Uint8Array(await file.slice(0, 6).arrayBuffer());
  if (magic[0] !== 0xfd || text.decode(magic.subarray(1, 5)) !== "7zXZ") return new Log(new Uint8Array(await file.arrayBuffer()));
  const { bytes, cut } = await unpack(file);
  return new Log(bytes, cut);
}

// ------------------------------------------------------------------------------ writing one, for the example and the tests

export type LogValue = number | boolean | string | { readonly x: number; readonly y: number; readonly heading: number };

/** Writes a .wpilog. */
export class LogWriter {
  private readonly parts: Uint8Array[] = [];
  private readonly ids = new Map<string, number>();

  constructor() {
    const head = new Uint8Array(12);
    head.set(new TextEncoder().encode("WPILOG"));
    head[7] = 1; // version 1.0
    this.parts.push(head);
  }

  private record(id: number, seconds: number, data: Uint8Array): void {
    const out = new Uint8Array(17 + data.length);
    const v = new DataView(out.buffer);
    out[0] = 0b0111_1111; // 4 bytes of id, 4 of size, 8 of time
    v.setUint32(1, id, true);
    v.setUint32(5, data.length, true);
    v.setBigUint64(9, BigInt(Math.round(seconds * 1e6)), true);
    out.set(data, 17);
    this.parts.push(out);
  }

  /** A value as its bytes. */
  raw(seconds: number, name: string, type: string, data: Uint8Array): void {
    let id = this.ids.get(name);
    if (id === undefined) {
      this.ids.set(name, (id = this.ids.size + 1));
      const strings = [name, type, ""].map((s) => new TextEncoder().encode(s));
      const start = new Uint8Array(5 + strings.reduce((n, s) => n + 4 + s.length, 0));
      const v = new DataView(start.buffer);
      v.setUint32(1, id, true);
      let at = 5;
      for (const s of strings) {
        v.setUint32(at, s.length, true);
        start.set(s, at + 4);
        at += 4 + s.length;
      }
      this.record(0, seconds, start);
    }
    this.record(id, seconds, data);
  }

  /** A number is a "double", or an "int64" when `type` says so. */
  log(seconds: number, name: string, value: LogValue, type = "double"): void {
    if (typeof value === "string") return this.raw(seconds, name, "string", new TextEncoder().encode(value));
    if (typeof value === "boolean") return this.raw(seconds, name, "boolean", Uint8Array.of(value ? 1 : 0));
    const data = new Uint8Array(typeof value === "number" ? 8 : 24);
    const v = new DataView(data.buffer);
    if (typeof value !== "number") [value.x, value.y, value.heading].forEach((n, i) => v.setFloat64(i * 8, n, true));
    else if (type === "int64") v.setBigInt64(0, BigInt(value), true);
    else v.setFloat64(0, value, true);
    this.raw(seconds, name, typeof value === "number" ? type : "struct:Pose2d", data);
  }

  bytes(): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(this.parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}
