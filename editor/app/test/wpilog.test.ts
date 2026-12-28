// Reading robot logs: whole, packed, cut off, damaged, and not a log at all.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Log, LogWriter, openLog } from "../src/match/wpilog.ts";

function sample(): Uint8Array<ArrayBuffer> {
  const w = new LogWriter();
  for (let i = 0; i < 500; i++) {
    const t = 1000 + i * 0.02;
    w.log(t, "/Pose", { x: i * 0.01, y: -1, heading: 0.5 });
    w.log(t, "/Volts", 12 - i * 0.001);
    if (i % 100 === 0) w.log(t, "/Step", i % 200 ? "score" : "pick up");
  }
  w.log(1010, "/On", true);
  w.log(1010, "/Match", 12, "int64");
  return w.bytes();
}

test("every topic comes back with its times and values", () => {
  const log = new Log(sample());
  expect(log.cut).toBe(false);
  expect(log.seconds).toBeCloseTo(10, 6);
  expect(log.topics.get("/Pose")!.t[499]).toBeCloseTo(9.98, 6);
  expect(log.poses("/Pose")[100]).toEqual({ x: 1, y: -1, heading: 0.5 });
  expect(log.numbers("/Volts")[10]).toBeCloseTo(11.99, 9);
  expect(log.strings("/Step")).toEqual(["pick up", "score", "pick up", "score", "pick up"]);
  expect([log.numbers("/On")[0], log.numbers("/Match")[0]]).toEqual([1, 12]);
  expect(log.numbers("/Not there")).toHaveLength(0);
});

test("a log cut off anywhere keeps what came before", () => {
  const whole = sample();
  for (const part of [0.9, 0.5, 0.1]) {
    const log = new Log(whole.slice(0, Math.floor(whole.length * part) - 3));
    expect(log.cut).toBe(true);
    const n = log.topics.get("/Pose")!.t.length;
    expect(n).toBeGreaterThan(500 * part - 12);
    expect(n).toBeLessThanOrEqual(500 * part + 12);
  }
  // the robot had made the file longer than it had filled
  const blank = new Uint8Array(whole.length + 4096);
  blank.set(whole);
  const log = new Log(blank);
  expect(log.cut).toBe(true);
  expect(log.topics.get("/Pose")!.t).toHaveLength(500);
});

// test/fixtures/sample.wpilogxz: sample() packed by Python's lzma
test("a packed log reads the same, and cut off or damaged keeps the start", async () => {
  const packed = readFileSync(new URL("./fixtures/sample.wpilogxz", import.meta.url));
  const log = await openLog(new Blob([packed]));
  expect(log.cut).toBe(false);
  expect(log.poses("/Pose")).toEqual(new Log(sample()).poses("/Pose"));
  const cut = await openLog(new Blob([packed.subarray(0, Math.floor(packed.length * 0.6))]));
  expect(cut.cut).toBe(true);
  expect(cut.topics.get("/Pose")!.t.length).toBeGreaterThan(50);
  expect(cut.topics.get("/Pose")!.t.length).toBeLessThan(500);
});

test("anything else is refused in plain words", async () => {
  await expect(openLog(new Blob(["not a log, just some text"]))).rejects.toThrow("This isn't a robot log");
  await expect(openLog(new Blob([Uint8Array.of(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0, 1, 2, 3)]))).rejects.toThrow("This isn't a robot log");
});

// Real logs, where this computer has a folder of them: MYELIN_LOGS=C:/robot/logs npm test
const real = process.env.MYELIN_LOGS;
test.runIf(real && existsSync(real))("real logs open", () => {
  for (const f of readdirSync(real!).filter((n) => n.endsWith(".wpilog") && statSync(join(real!, n)).size > 0)) {
    const log = new Log(new Uint8Array(readFileSync(join(real!, f))));
    console.log(f, log.topics.size, "topics", log.seconds.toFixed(1), "s", log.cut ? "cut" : "");
    expect(log.topics.size, f).toBeGreaterThan(10);
  }
}, 60_000);
