import * as fs from "node:fs";
import * as path from "node:path";
import { busReport, decodeFault } from "../common/diagnostics";
import { instrument } from "./instrument";

const commands: Record<string, [number, number, ...string[]]> = {
    "log.read": [0, 0, "--source", "--lines"], "log.search": [1, 1, "--source", "--lines"],
    "log.add": [2, 10], "log.watch": [1, 1, "--interval", "--when"], "log.list": [0, 0], "log.remove": [0, 1, "--all"],
    "fault.arm": [0, 0], "fault.disarm": [0, 0], "fault.status": [0, 0], "fault.analyze": [0, 0, "--file"],
    "fault.can": [1, 1, "--kind"], "fault.heartbeat": [1, 1, "--interval"],
    "trace.add": [1, 1, "--file", "--dry-run"], "trace.can": [0, 0, "--bus", "--id", "--tx-id", "--file", "--dry-run"],
    "trace.remove": [0, 1, "--all", "--file", "--dry-run"], "trace.list": [0, 0, "--file"],
    "trace.start": [0, 0, "--duration", "--interval", "--file"], "trace.stop": [0, 0], "trace.status": [0, 0],
    "trace.report": [0, 0, "--file"],
};
export function toolCommand(argv: string[], cwd = process.cwd()) {
    const [group, action, ...rest] = argv, op = group + "." + action;
    const spec = commands[op];
    if (!spec) throw new Error("未知诊断命令，请查看 --help");
    const [min, max, ...allowed] = spec;
    const args: string[] = [], options: Record<string, string> = {};
    for (let i = 0; i < rest.length; ++i) {
        const arg = rest[i];
        if (!arg.startsWith("--")) { args.push(arg); continue; }
        if (![...allowed, "--cwd", "--session"].includes(arg) || Object.hasOwn(options, arg)) throw new Error("参数无效或重复 " + arg);
        const value = ["--dry-run", "--all"].includes(arg) ? "1" : rest[++i];
        if (!value || value.startsWith("--")) throw new Error("缺少参数值 " + arg);
        options[arg] = value;
    }
    if (args.length < min || args.length > max || (action === "remove" && !!args.length === !!options["--all"]))
        throw new Error("参数数量不符，请查看 --help，删除时指定 ID 或 --all");
    const directory = path.resolve(options["--cwd"] ?? cwd);
    const file = options["--file"];
    if (group === "trace" && ["add", "can", "remove", "list"].includes(action))
        return { data: instrument(directory, action, args, options) };
    if (file && (op === "fault.analyze" || op === "trace.report")) {
        const raw = fs.readFileSync(path.resolve(directory, file), "utf8").trim();
        if (op === "fault.analyze") return { data: decodeFault(JSON.parse(raw)) };
        return { data: busReport(raw.startsWith("[") ? JSON.parse(raw) : raw.split(/\r?\n/).map(s => JSON.parse(s))) };
    }
    const points = op === "trace.start" ? instrument(directory, "list", [], options) : undefined;
    return { request: { op, cwd: directory, session: options["--session"], args, options, points } };
}
