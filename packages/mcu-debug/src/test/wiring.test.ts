import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { cables, check, describe, edit, emptyWiring, feedback, targets, validate } from "../common/wiring";
import { loadWiring, saveWiring, wiringPath } from "../common/wiring-files";
import { wiringCommand } from "../cli/wiring-cli";

const profile = { buses: [{ slot: 0, name: "FDCAN1" }], motors: [{ slot: 0, name: "电调", bus: 0, canId: 513, powerCable: "P1" }], devices: [{ slot: 0, name: "接收机", transport: "UART" }] };
function fixture() {
    let g = emptyWiring();
    for (const name of ["分电板", "左轮", "右轮"]) {
        g = edit(g, "add", [name]);
        g = edit(g, "port", [name], { kind: name === "分电板" ? "out" : "in" });
        g = edit(g, "port", [name]);
    }
    return g;
}

test("in/out default to power, signals default to CAN, custom types survive renaming", () => {
    let g = fixture();
    assert.deepEqual(
        g.modules[0].ports.map((p) => [p.name, p.kind, p.type]),
        [
            ["电源", "out", "电源"],
            ["信号线", "signal", "CAN"],
        ],
    );
    assert.equal(g.modules[1].ports[0].name, "电源");
    g = edit(g, "port", ["左轮"], { kind: "in" });
    assert.equal(g.modules[1].ports[2].name, "电源2");
    g = edit(g, "type", ["RS485"]);
    g = edit(g, "port", ["右轮", "反馈"], { type: "rs485" });
    g = edit(g, "edit-port", ["右轮.反馈"], { name: "主站", type: "自定义总线" });
    assert.deepEqual(g.types, ["RS485", "自定义总线"]);
    assert.throws(() => edit(g, "connect", ["左轮.信号线", "右轮.主站"]), /不匹配/);
    assert.throws(() => edit(g, "port", ["右轮", "非法"], { kind: "bad" }));
});
test("wires use permanent endpoint IDs, reserve numbers, and remove dependent links only", () => {
    let g = edit(fixture(), "connect", ["左轮.电源", "分电板.电源"], { number: "P-01" });
    g = edit(g, "connect", ["分电板.电源", "右轮.电源"]);
    g = edit(g, "connect", ["分电板.信号线", "右轮.信号线"]);
    assert.deepEqual(
        g.wires.map((w) => w.number),
        ["P-01", "1", "2"],
    );
    assert.throws(() => edit(g, "number", ["1", "2"]), /重复/);
    assert.throws(() => edit(g, "connect", ["右轮.信号线", "分电板.信号线"]), /重复/);
    assert.throws(() => edit(g, "connect", ["左轮.电源", "右轮.电源"]));
    assert.throws(() => edit(g, "edit-port", ["右轮.电源"], { type: "CAN" }));
    g = edit(g, "module", ["左轮"], { name: "新左轮", x: "130", y: "200" });
    g = edit(g, "number", ["P-01", "007"]);
    assert.deepEqual(describe(g, g.wires[0]), { number: "007", type: "电源", from: "分电板.电源", to: "新左轮.电源" });
    g = edit(g, "remove-port", ["分电板.信号线"]);
    assert.equal(g.wires.length, 2);
    g = edit(g, "remove", ["右轮"]);
    assert.equal(g.wires.length, 1);
    assert.equal(cables(g, g.modules[0]).length, 1);
    assert.throws(() => validate({ ...g, modules: [] }));
});
test("opposite directions can share a label but ambiguous names require explicit IDs", () => {
    let g = edit(fixture(), "port", ["分电板"], { kind: "in" });
    assert.throws(() => edit(g, "connect", ["分电板.电源", "左轮.电源"]), /重名/);
    g = edit(g, "connect", [g.modules[0].ports[0].id, "左轮.电源"]);
    assert.equal(g.wires.length, 1);
});
test("diagnostic bindings distinguish group and identity; stopped readings are never live", () => {
    const entries = targets(profile);
    let g = edit(emptyWiring(), "import", [], {}, entries);
    assert.equal(g.modules.length, 3);
    assert.deepEqual(edit(g, "import", [], {}, entries), g);
    assert.equal(g.wires.length, 0);
    g = edit(g, "connect", ["电调.信号线", "FDCAN1.信号线"]);
    const result = { ...profile, motors: [{ ...profile.motors[0], state: "offline" }], devices: [{ ...profile.devices[0], state: "online" }] };
    assert.deepEqual(
        feedback(g, result, true).map((m) => m.state),
        ["offline", "online", "unseen"],
    );
    assert.deepEqual(feedback(g, result, true)[0].wires, ["1"]);
    assert(feedback(g, result, false).every((m) => m.state === "unseen"));
    result.motors[0].canId++;
    assert.equal(feedback(g, result, true)[0].state, "unseen");
    assert(check(g, targets(result)).some((w) => w.includes("失效")));
    assert.throws(() => edit(g, "bind", ["电调", "devices:0"], {}, entries));
});
test("CLI car profiles stay isolated, preserve profile bytes, and export selected wiring safely", (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mwai-wires-"));
    t.after(() => fs.rmSync(root, { recursive: true }));
    const car = "device-diagnostics.底盘.json",
        other = "device-diagnostics.云台.json";
    for (const name of [car, other]) fs.writeFileSync(path.join(root, name), JSON.stringify(profile));
    const run = (...args: string[]) => wiringCommand(["wiring", ...args, "--profile", car], root).data as any;
    assert.throws(() => wiringCommand(["wiring", "list"], root), /多份/);
    run("import");
    run("add", "=电池");
    run("port", "=电池", "--kind", "out");
    run("connect", "=电池.电源", "电调.电源", "--number", "P-01");
    assert.equal(run("list").wires[0].number, "P-01");
    assert.equal(loadWiring(wiringPath(root, other)).graph.modules.length, 0);
    assert.equal(fs.readFileSync(path.join(root, car), "utf8"), JSON.stringify(profile));
    const csv = run("export").output;
    assert.match(fs.readFileSync(csv, "utf8"), /"P-01","电源","'=电池.电源","电调.电源"/);
    assert.throws(() => run("export"), /EEXIST/);
    assert.throws(() => wiringPath(root, "../../x.json"));
    assert.throws(() => run("remove", "电调", "--all"));
});
test("an outdated editor cannot overwrite a CLI edit or malformed file", (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mwai-file-"));
    t.after(() => fs.rmSync(root, { recursive: true }));
    const file = wiringPath(root);
    const first = loadWiring(file);
    saveWiring(file, fixture(), first.revision);
    assert.throws(() => saveWiring(file, first.graph, first.revision), /重新加载/);
    assert.equal(loadWiring(file).graph.modules.length, 3);
    fs.writeFileSync(file, "{");
    assert.throws(() => wiringCommand(["wiring", "add", "A"], root));
    assert.equal(fs.readFileSync(file, "utf8"), "{");
});
