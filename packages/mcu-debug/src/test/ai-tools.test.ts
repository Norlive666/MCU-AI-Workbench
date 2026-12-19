import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { toolCommand } from "../cli/ai-tools";
import { busReport, canHealth, decodeFault, printCommand, recentLogs } from "../common/diagnostics";
import { RING_BYTES, TraceSamples } from "../common/trace";

test("GDB log points restrict formats and expressions; log search respects source and limit", () => {
    assert.equal(printCommand("motor.c:3", "n=%d", ["speed"]), '-dprintf-insert "motor.c:3" "n=%d\\n" speed');
    for (const arg of ["run()", "speed\ncontinue", "x=1"]) assert.throws(() => printCommand("motor.c:3", "%d", [arg]));
    for (const format of ["%s", "%n", "%d%d", "%d\n"]) assert.throws(() => printCommand("m.c:1", format, ["x"]));
    const history = ["GDB", "serial", "RTT", "WATCH"].map(source => JSON.stringify({ source, message: "OK\nerr1\nerr2" }));
    assert.deepEqual(recentLogs(history, "uart", 1, "err").map(x => x.message), ["err2"]);
    assert.equal(recentLogs(history, "all", 50, "err").length, 8);
});
test("fault addresses, async faults, invalid stacks and CAN error counters", () => {
    const raw = { cfsr: "0x8200", hfsr: "0x40000000", bfar: 4, mmfar: 8, stackedPc: 0x8001000 };
    const report = decodeFault(raw);
    assert.equal(report.bfar, "0x00000004"); assert.equal(report.mmfar, undefined);
    assert.equal(report.faultPc, "0x08001000"); assert.equal(report.findings.length, 2);
    assert.equal(decodeFault({ ...raw, cfsr: 0x600 }).faultPc, undefined);
    assert.equal(decodeFault({ ...raw, cfsr: 0x1200 }).stackedPc, undefined);
    assert.equal(canHealth("bxcan", 0x12230004, 0).txErrors, 35);
    assert.equal(canHealth("fdcan", 128, 0x200).rxErrors, 2);
    assert.equal(canHealth("fdcan", 128, 0x200).busOff, true);
});
test("transactions never cross buses and periodic feedback alone has no RTT", () => {
    const e = { bus: "CAN1", id: 513, event: "rx", us: 20, seq: 1 };
    const tx = { ...e, event: "tx", id: 512, us: 10 };
    const r = busReport([{ ...tx, event: "submit", us: 4 }, tx, e, { ...e, event: "isr", us: 24 }, { ...e, us: 1020, seq: undefined }]);
    assert.equal(r.requestToReplyUs.mean, 10); assert.equal(r.queueUs.mean, 6);
    assert.equal(r.frameStartToIsrUs.mean, 4); assert.equal(Object.values(r.rxPeriodUs)[0].mean, 1000);
    assert.equal(busReport([tx, { ...e, bus: "CAN2" }]).requestToReplyUs.count, 0);
    assert.throws(() => busReport([tx, e, e])); assert.throws(() => busReport([e, tx]));
});
test("DWT ring ignores history and in-flight writes, handles wrap and counts lost slots", () => {
    const s = new TraceSamples({ id: "0123456789ab", kind: "function", symbol: "mwai_0123456789ab_function", name: "tick" });
    const b = Buffer.alloc(RING_BYTES);
    b.writeUInt32LE(1000000, 4); s.push(b);
    function add(seq: number, tick: number) {
        const offset = 8 + (seq % 128) * 12;
        b.writeUInt32LE(seq + 1); b.writeUInt32LE(tick, offset); b.writeUInt32LE(4, offset + 4); b.writeUInt32LE(seq + 1, offset + 8);
    }
    add(0, 0xfffffffc); b.writeUInt32LE(2); s.push(b);
    assert.equal(s.report().durationUs.count, 1);
    add(1, 8); s.push(b); assert.equal(s.report().periodUs.mean, 12);
    for (let i = 4; i < 132; i++) add(i, i * 12);
    s.push(b); assert.equal(s.report().dropped, 2); assert.equal(s.report().periodUs.count, 128);
    b.writeUInt32LE(0); assert.throws(() => s.push(b), /复位/);
});
test("instrumentation is reversible with CRLF, BOM, comments and edits outside markers", t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mwai-"));
    t.after(() => fs.rmSync(root, { recursive: true }));
    const file = path.join(root, "motor.c");
    const text = '\uFEFF#define B 1\r\n// tick(){\r\nint tick(void){char *s="}"; if (B) return 2; return 0;}\r\n';
    fs.writeFileSync(file, text);
    const run = (...args: string[]) => toolCommand(["trace", ...args], root).data as any;
    run("add", "tick", "--dry-run"); assert.equal(fs.readFileSync(file, "utf8"), text);
    const { added } = run("add", "tick");
    assert.throws(() => run("add", "tick")); assert.equal(run("list")[0].id, added[0].id);
    fs.appendFileSync(file, "// keep");
    run("remove", added[0].id); assert.equal(fs.readFileSync(file, "utf8"), text + "// keep");
    run("add", "tick"); fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("cleanup(", "changed("));
    assert.throws(() => run("remove", "--all"), /已被编辑/);
    assert.throws(() => run("remove")); assert.throws(() => run("remove", "xxx", "--all"));
    assert.throws(() => run("add", "tick", "--file", "../outside.c"));
});
test("HAL hooks filter by bus and ID, preserve conditional returns and undo all blocks", t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mwai-"));
    t.after(() => fs.rmSync(root, { recursive: true }));
    const file = path.join(root, "hal.c");
    const orig = ["GetRxMessage", "AddTxMessage"].map(name => `int HAL_CAN_${name}(void *hcan, void *pHeader){if(1) return HAL_OK; return HAL_ERROR;}\n`).join("");
    fs.writeFileSync(file, orig);
    toolCommand(["trace", "can", "--bus", "CAN1", "--id", "0x201", "--tx-id", "0x200"], root);
    assert.match(fs.readFileSync(file, "utf8"), /Instance == CAN1.*StdId == 513U/);
    toolCommand(["trace", "remove", "--all"], root);
    assert.equal(fs.readFileSync(file, "utf8"), orig);
});

test("next feedback gap uses the same DWT across wrap and is separate from matched RTT", () => {
    function sample(kind: "tx" | "rx", tick: number) {
        const s = new TraceSamples({ id: "0123456789ab", kind, symbol: "mwai_0123456789ab_" + kind, name: "hal" });
        const data = Buffer.alloc(RING_BYTES);
        s.push(data);
        data.writeUInt32LE(1); data.writeUInt32LE(1000000, 4);
        data.writeUInt32LE(tick, 8); data.writeUInt32LE(2, 12); data.writeUInt32LE(1, 16);
        s.push(data); return s;
    }
    const tx = sample("tx", 0xfffffff0);
    assert.equal(tx.nextFeedback(sample("rx", 4))?.mean, 20);
    assert.equal(tx.nextFeedback(sample("rx", 0xffffffef))?.count, 0);
});
