import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as net from "node:net";
import { createInterface } from "node:readline";
import { selection, variableName, scalarInput, readProfiles, saveProfile, UnifiedRecording, WatchField } from "../common/unified-watch";
import { parseCommand, rpc } from "../cli/livewatch-cli";

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), "mcu-unified-unit-"));
const field = (source: "G" | "J", name: string, sessionId = "selected"): WatchField => ({
    key: `${source}:${name}`, label: `[${source}] ${name}`, sessionId, active: true,
    selector: source === "G" ? { source, expression: name } : { source, key: name },
});

test("explicit G/J selectors remain distinct and invalid profiles never imply all variables", () => {
    assert.deepEqual(selection(["G:motor.speed", "J:motor.speed", "G:motor.speed"]), [
        { source: "G", expression: "motor.speed" }, { source: "J", key: "motor.speed" },
    ]);
    for (const value of [undefined, {}, [], { variables: [] }, ["G:run()"], [{ source: "J", path: [] }]]) assert.throws(() => selection(value));
});

test("variable read/write inputs cannot contain commands or function calls", () => {
    for (const value of ["motor.pid.kp", "motors[0].speed", "controller->gain"]) assert.equal(variableName(value), value);
    for (const value of ["1.25", "-0x10", "1e-3f", "true", "MODE_RUN", "'A'"]) assert.equal(scalarInput(value), value);
    for (const value of ["run()", "motor=1", "motor;reset", "motor\nreset", "array[index]"]) assert.throws(() => variableName(value));
    for (const value of ["call()", "1;reset", "1\ncontinue", "a+b", ""]) assert.throws(() => scalarInput(value));
});

test("AI profiles round-trip without modifying existing launch configuration", () => {
    const cwd = temporary();
    try {
        fs.mkdirSync(path.join(cwd, ".vscode"));
        const launch = path.join(cwd, ".vscode/launch.json"), text = '{"configurations":[{"name":"known-good","configFiles":["my.cfg"]}]}\n';
        fs.writeFileSync(launch, text);
        const variables = selection(["G:motor.pid.kp", { source: "J", watch: "JSON", path: ["motor", "rpm"], transport: "UART", endpoint: "/dev/ttyACM0" }]);
        saveProfile(cwd, "pid", variables);
        assert.deepEqual(readProfiles(cwd).profiles.pid.variables, variables);
        saveProfile(cwd, "__proto__", variables);
        assert.equal(Object.hasOwn(readProfiles(cwd).profiles, "__proto__"), true);
        assert.equal(fs.readFileSync(launch, "utf8"), text);
        assert.throws(() => saveProfile(cwd, "invalid", []));
        saveProfile(cwd, "pid", undefined);
        assert.equal(Object.hasOwn(readProfiles(cwd).profiles, "pid"), false);
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("mixed CSV records exactly selected columns, unrelated events and sessions do not add rows", async () => {
    const cwd = temporary(), file = path.join(cwd, "data.csv"), errors: Error[] = [];
    try {
        const recording = new UnifiedRecording(file, [field("G", "motor.pid.kp"), field("J", "rpm")], e => errors.push(e));
        await recording.ready;
        recording.record(1, "G", "other", { "G:motor.pid.kp": 999 });
        recording.record(2, "G", "selected", { "G:unselected": "MUST_NOT_APPEAR" });
        recording.record(3, "G", "selected", { "G:motor.pid.kp": 1.5, "G:unselected": "MUST_NOT_APPEAR" });
        recording.record(4, "J", "selected", { "J:rpm": 4000, "J:unselected": 999 });
        recording.disconnectKeys(["J:rpm"]);
        recording.record(5, "G", "selected", { "G:motor.pid.kp": 2 });
        await recording.stop();
        const data = fs.readFileSync(file, "utf8"), rows = data.trimEnd().split("\n");
        assert.equal(rows.length, 4);
        assert.equal(rows[0], '"Timestamp","Source","Session","[G] motor.pid.kp","[J] rpm"');
        assert.equal(rows[1], '"3","G","selected","1.5",""');
        assert.equal(rows[2], '"4","J","selected","1.5","4000"');
        assert.equal(rows[3], '"5","G","selected","2",""');
        assert.ok(!data.includes("unselected") && !data.includes("999") && !data.includes("MUST_NOT_APPEAR"));
        assert.deepEqual(errors, []);
        const second = new UnifiedRecording(file, [field("G", "motor.pid.kp")], () => {});
        await assert.rejects(second.ready, /EEXIST/);
        assert.equal(fs.readFileSync(file, "utf8"), data);
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("JSONL keeps the same explicit allowlist", async () => {
    const cwd = temporary(), file = path.join(cwd, "data.jsonl");
    try {
        const recording = new UnifiedRecording(file, [field("J", "rpm")], () => {});
        await recording.ready;
        recording.record(1, "J", "selected", { "J:rpm": 5, "J:private": 999 });
        await recording.stop();
        assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).values, { "J:rpm": "5" });
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("CLI parsing requires an explicit recording list and preserves negative write values", () => {
    assert.equal(parseCommand(["var", "write", "G:motor.speed", "-1.5", "--session", "abc"]).value, "-1.5");
    assert.throws(() => parseCommand(["record", "start", "--output", "data.csv"]));
    assert.throws(() => parseCommand(["record", "start", "--output", "data.csv", "--file", "a", "--profile", "b"]));
    assert.throws(() => parseCommand(["var", "read", "motor.speed", "--bogus", "1"]));
    assert.throws(() => parseCommand(["graph", "set"]));
    assert.throws(() => parseCommand(["watch", "list", "--profile", "all"]));
    assert.throws(() => parseCommand(["watch", "add", "motor.speed", "--session", "one", "--session", "two"]));
});

test("RPC ignores stale/unrelated replies and reports structured failures and disconnects", async () => {
    const cwd = temporary(), endpoint = path.join(cwd, "rpc.sock");
    const server = net.createServer(socket => {
        socket.write(JSON.stringify({ command: "unified", requestId: "old", ok: true, data: "wrong" }) + "\n");
        createInterface({ input: socket }).on("line", line => {
            const request = JSON.parse(line.slice(10));
            if (request.op === "disconnect") { socket.destroy(); return; }
            socket.write(JSON.stringify({ command: "unified", requestId: request.requestId, ok: request.op === "good", data: 42, error: "selected variable missing" }) + "\n");
        });
    });
    try {
        await new Promise<void>(resolve => server.listen(endpoint, resolve));
        assert.equal(await rpc(endpoint, { op: "good" }), 42);
        await assert.rejects(rpc(endpoint, { op: "bad" }), /selected variable missing/);
        await assert.rejects(rpc(endpoint, { op: "disconnect" }), /断开/);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); fs.rmSync(cwd, { recursive: true, force: true }); }
});
