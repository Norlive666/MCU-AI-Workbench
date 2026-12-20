import * as fs from "node:fs";
import * as path from "node:path";
import { check, describe, edit } from "../common/wiring";
import { loadWiring, profileEntries, saveWiring, wiringPath } from "../common/wiring-files";

const spec: Record<string, [number, number, ...string[]]> = {
    list: [0, 0],
    check: [0, 0],
    import: [0, 0],
    type: [1, 1],
    add: [1, 1, "x", "y", "bind"],
    module: [1, 1, "name", "x", "y"],
    bind: [2, 2],
    port: [1, 2, "kind", "type"],
    "edit-port": [1, 1, "kind", "type", "name"],
    connect: [2, 2, "number"],
    number: [2, 2],
    remove: [1, 1],
    "remove-port": [1, 1],
    disconnect: [1, 1],
    export: [0, 0, "output", "format"],
    diagnose: [0, 0, "session"],
};
export function wiringCommand(argv: string[], cwd = process.cwd()) {
    const [, action, ...rest] = argv;
    if (!Object.hasOwn(spec, action)) throw new Error("未知线束命令，请查看 --help");
    const [min, max, ...allowed] = spec[action],
        args: string[] = [],
        o: Record<string, string> = {};
    for (let i = 0; i < rest.length; i++) {
        if (!rest[i].startsWith("--")) {
            args.push(rest[i]);
            continue;
        }
        const k = rest[i].slice(2),
            value = rest[++i];
        if (![...allowed, "cwd", "profile"].includes(k) || Object.hasOwn(o, k) || !value || value.startsWith("--")) throw new Error("参数无效、缺少值或重复 --" + k);
        o[k] = value;
    }
    if (args.length < min || args.length > max) throw new Error("线束参数数量不符，请查看 --help");
    const root = path.resolve(o.cwd ?? cwd);
    if (action === "diagnose") return { request: { op: "wiring.diagnose", cwd: root, session: o.session, profile: o.profile } };
    const profiles = fs.readdirSync(root).filter((n) => /^(?:device-diagnostics(?:\.[\p{L}\p{N}_-]{1,48})?|can-diagnostics)\.json$/u.test(n));
    const profile = o.profile ?? ["device-diagnostics.json", "can-diagnostics.json"].find((n) => profiles.includes(n)) ?? (profiles.length === 1 ? profiles[0] : undefined);
    if (o.profile && !profiles.includes(o.profile)) throw new Error("未找到指定车辆配置");
    if (!profile && profiles.length > 1) throw new Error("存在多份车辆配置，请用 --profile 指定文件名");
    const file = wiringPath(root, profile),
        { graph, revision } = loadWiring(file);
    const entries = profileEntries(root, profile);
    if (action === "list") return { data: { file, profile, targets: entries, ...graph } };
    if (action === "check") return { data: { file, warnings: check(graph, entries) } };
    if (action === "export") {
        if (o.format && o.format !== "csv") throw new Error("仅支持 --format csv");
        const rows = graph.wires.map((w) => Object.values(describe(graph, w)));
        const quote = (v: string) => '"' + (/^[=+@-]/.test(v) ? "'" : "") + v.replaceAll('"', '""') + '"';
        const csv = "\uFEFF" + [["线号", "类型", "起点", "终点"], ...rows].map((row) => row.map(quote).join(",")).join("\r\n") + "\r\n";
        const output = path.resolve(root, o.output ?? "wiring.csv");
        fs.writeFileSync(output, csv, { flag: "wx" });
        return { data: { output, count: rows.length } };
    }
    const updated = edit(graph, action, args, o, entries);
    saveWiring(file, updated, revision);
    return { data: { file, ...updated } };
}
