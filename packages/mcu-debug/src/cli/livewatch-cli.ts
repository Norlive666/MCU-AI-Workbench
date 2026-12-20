import { wiringCommand } from "./wiring-cli";
import { toolCommand } from "./ai-tools";
import * as fs from "node:fs";
import * as path from "node:path";
import * as net from "node:net";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { SessionRegistry, selectSession } from "../common/session-registry";
import { selection, readProfiles, saveProfile } from "../common/unified-watch";

export const HELP = `MCU AI Workbench · AI 调试工具

用法（输出均为 JSON，失败退出码为 1）：
  var read G:motor.pid.kp G:motors[0].speed --session ID
  var write G:motor.pid.kp 1.25 --session ID
  var read 'J:完整变量key' --session ID
  watch list --session ID
  watch add motor.pid.kp motor.pid.ki --session ID
  watch remove motor.pid.ki --session ID
  graph list|open|clear --session ID
  graph set|add|remove G:motor.pid.kp --session ID
  graph set --file variables.json --session ID
  record config list [--cwd 工程目录]
  record config save --name pid --file variables.json [--cwd 工程目录]
  record config delete --name pid [--cwd 工程目录]
  record config load --name pid --session ID
  record start --profile pid --output data.csv --session ID
  record start --file variables.json --output data.csv --session ID
  record status|stop --session ID
  log read [--source all|gdb|server|rtt|uart|watch|fault] [--lines 50]
  log search ERROR [--source uart] [--lines 50]
  log add motor.c:42 "speed=%d" motor.speed
  log watch motor.speed [--interval 200] [--when '>100']
  log list | log remove ID|--all
  fault arm|disarm|status | fault analyze [--file fault.json]
  fault can hcan1 --kind bxcan|fdcan | fault heartbeat motor.rxCount [--interval 500]
  trace add FUNCTION [--file main.c] [--dry-run]
  trace can --bus CAN1 --id 0x201 [--tx-id 0x200] [--file HAL.c] [--dry-run]
  trace list | trace remove ID|--all [--dry-run]
  trace start [--duration 10] [--interval 50] [--file main.c]
  trace status|stop | trace report [--file events.json]

  wiring list|check|import [--profile device-diagnostics.车辆.json] [--cwd 工程目录]
  wiring add 模块名 [--x 48 --y 52] [--bind motors:0]
  wiring module 模块名 [--name 新名称] [--x 100 --y 200]
  wiring type 类型名 | wiring port 模块名 [接口名] [--kind in|out|signal] [--type CAN]
  wiring edit-port 模块名.接口名 [--name 名称] [--type 类型] [--kind 方向]
  wiring connect 模块A.接口 模块B.接口 [--number P01]
  wiring number 旧线号 新线号 | wiring disconnect 线号
  wiring bind 模块名 motors:0|devices:0|buses:0|none
  wiring remove 模块名 | wiring remove-port 模块名.接口名
  wiring export --format csv [--output wiring.csv] | wiring diagnose --session ID

在线命令可加 --session ID，间隔为毫秒，采集时长为秒。插桩会更改工程 C 源码，需重新编译烧录。
log add 和 fault arm/disarm 需要暂停。打印点可能扰动实时性，测时请用 trace。

variables.json：{"variables":[{"source":"G","expression":"motor.pid.kp"},
  {"source":"J","watch":"JSON","path":["motor","rpm"],"transport":"UART","endpoint":"/dev/ttyACM0"}]}

G：固件中的 GDB 变量，可读取并修改可写标量；J：JSON 遥测，只读。
--file 也接受 ["G:motor.pid.kp", "G:motor.pid.ki"]。
AI 配置保存在 .vscode/livewatch-profiles.json，不修改 launch.json。
录制仅使用指定列表，不自动记录全部变量；CSV 文件已存在时拒绝覆盖。
请先运行 sessions --json 查询会话；ID 可使用唯一前缀。
未指定 --session 时只选择当前工程唯一的会话，有多个匹配时拒绝猜测。
独立 CLI 的原有 debug、attach、manual、proxy 仍保留，详见内置中文 AI 使用指南。
`;

export interface ParsedCommand { op: string; session?: string; cwd: string; [key: string]: unknown; }
export function parseCommand(argv: string[], cwd = process.cwd()): ParsedCommand {
    const positions: string[] = [], options: Record<string, string> = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg.startsWith("--")) {
            if (!["--session", "--file", "--output", "--profile", "--name", "--cwd"].includes(arg)) throw new Error(`未知参数：${arg}`);
            if (Object.hasOwn(options, arg)) throw new Error(`重复参数：${arg}`);
            const value = argv[++i]; if (!value || value.startsWith("--")) throw new Error(`缺少参数值：${arg}`);
            options[arg] = value;
        } else positions.push(arg);
    }
    const [group, action, ...rest] = positions;
    const allowed = ["--session", "--cwd"];
    if (group === "var" && action === "read" || group === "graph" && ["set", "add", "remove"].includes(action)) allowed.push("--file");
    if (group === "record") {
        if (action === "start") allowed.push("--profile", "--file", "--output");
        if (action === "config" && rest[0] !== "list") allowed.push("--name");
        if (action === "config" && rest[0] === "save") allowed.push("--file");
    }
    for (const option of Object.keys(options)) if (!allowed.includes(option)) throw new Error(`此命令不支持参数：${option}`);
    const directory = path.resolve(options["--cwd"] ?? cwd);
    const parsed: ParsedCommand = { op: `${group}.${action}`, cwd: directory, session: options["--session"] };
    const variables = () => {
        if (options["--file"] && rest.length) throw new Error("请使用变量参数或 --file，不能同时指定");
        return selection(options["--file"] ? JSON.parse(fs.readFileSync(path.resolve(directory, options["--file"]), "utf8")) : rest);
    };
    if (group === "var") {
        if (action === "read") parsed.variables = variables();
        else if (action === "write") {
            if (rest.length !== 2 || options["--file"]) throw new Error("用法：var write G:变量名 值 --session ID");
            parsed.variables = selection([rest[0]]); parsed.value = rest[1];
        } else throw new Error("var 支持 read 或 write");
    } else if (group === "watch") {
        if (action === "list" && !rest.length) return parsed;
        if (!["add", "remove"].includes(action) || !rest.length) throw new Error("用法：watch list|add|remove [变量名...] --session ID");
        parsed.expressions = rest;
    } else if (group === "graph") {
        if (["list", "open", "clear"].includes(action) && !rest.length && !options["--file"]) return parsed;
        if (!["set", "add", "remove"].includes(action)) throw new Error("graph 支持 list、open、clear、set、add、remove");
        parsed.variables = variables();
    } else if (group === "record") {
        if (action === "config") {
            const [operation, ...extra] = rest;
            if (extra.length || !["list", "save", "delete", "load"].includes(operation)) throw new Error("record config 支持 list、save、delete、load");
            parsed.op = `record.config.${operation}`;
            if (operation !== "list" && !options["--name"]) throw new Error("必须指定 --name");
            parsed.name = options["--name"];
            if (operation === "save") {
                if (!options["--file"]) throw new Error("保存 AI 配置必须指定 --file");
                parsed.variables = selection(JSON.parse(fs.readFileSync(path.resolve(directory, options["--file"]), "utf8")));
            }
        } else if (action === "start") {
            if (rest.length || !options["--output"] || (!!options["--profile"] === !!options["--file"])) throw new Error("录制需要 --output，以及 --profile 或 --file 中的一项");
            parsed.file = options["--output"]; parsed.profile = options["--profile"];
            if (options["--file"]) parsed.variables = variables();
        } else if (!["status", "stop"].includes(action) || rest.length) throw new Error("record 支持 config、start、status、stop");
    } else throw new Error("未知命令，请使用 --help 查看用法");
    return parsed;
}
export function rpc(endpoint: string, request: object, timeout = 20000): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const requestId = randomUUID(), socket = net.connect(endpoint);
        const lines = createInterface({ input: socket, crlfDelay: Infinity });
        let answered = false;
        const timer = setTimeout(() => finish(new Error("等待插件响应超时，请检查 F5 会话和扩展版本")), timeout);
        const finish = (error?: Error, data?: unknown) => {
            if (answered) return;
            answered = true; clearTimeout(timer); lines.close(); socket.destroy();
            error ? reject(error) : resolve(data);
        };
        lines.on("line", line => {
            let packet;
            try { packet = JSON.parse(line); } catch { return; }
            if (packet.command !== "unified" || packet.requestId !== requestId) return;
            packet.ok ? finish(undefined, packet.data) : finish(new Error(packet.error ?? "工具执行失败"));
        });
        socket.once("connect", () => socket.write("!!unified " + JSON.stringify({ ...request, requestId }) + "\n"));
        socket.once("error", error => finish(error));
        socket.once("close", () => finish(new Error("会话已断开，未收到工具结果")));
    });
}
export async function run(argv = process.argv.slice(2)): Promise<void> {
    if (!argv.length || argv.includes("--help") || argv.includes("-h")) { process.stdout.write(HELP); return; }
    const tool = argv[0] === "wiring" ? wiringCommand(argv) : ["log", "fault", "trace"].includes(argv[0]) ? toolCommand(argv) : undefined;
    if (tool && "data" in tool) { process.stdout.write(JSON.stringify({ ok: true, data: tool.data }, null, 2) + "\n"); return; }
    const request: ParsedCommand = tool?.request ?? parseCommand(argv);
    let data: unknown;
    if (request.op === "record.config.list") data = readProfiles(request.cwd);
    else if (request.op === "record.config.save") data = saveProfile(request.cwd, request.name as string, request.variables as any);
    else if (request.op === "record.config.delete") data = saveProfile(request.cwd, request.name as string, undefined);
    else {
        const record = selectSession(new SessionRegistry().list(), request.session, request.cwd);
        if (record.kind !== "f5") throw new Error("统一 Live Watch 工具需要 F5 会话；独立 CLI 仍可使用原有 attach 调试命令");
        data = await rpc((record.socket ?? record.pipe)!, request);
    }
    process.stdout.write(JSON.stringify({ ok: true, data }, null, 2) + "\n");
}
