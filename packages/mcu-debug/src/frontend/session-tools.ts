import * as vscode from "vscode";
import { setTimeout as wait } from "node:timers/promises";
import { canHealth, decodeFault, hex, printCommand, recentLogs, word } from "../common/diagnostics";
import { variableName } from "../common/unified-watch";
import { RING_BYTES, TracePoint, TraceSamples } from "../common/trace";

interface Output { history: string[]; publish(message: object): void; }
interface Printer { location?: string; format?: string; variables?: string[]; expression?: string; interval?: number; when?: string; timer?: NodeJS.Timeout; }
function range(value: string | undefined, fallback: number, min: number, max: number) {
    const n = value == null ? fallback : word(value);
    if (n < min || n > max) throw new Error(`数值范围为 ${min} 到 ${max}`);
    return n;
}
function condition(text?: string) {
    if (!text) return () => true;
    const match = /^(>=|<=|==|!=|>|<)\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/i.exec(text);
    if (!match || !Number.isFinite(Number(match[2]))) throw new Error("条件示例 '>100'、'==0'");
    const limit = Number(match[2]);
    return (value: string) => {
        const n = Number(value);
        if (!Number.isFinite(n)) throw new Error("条件打印需要数值变量");
        return ({ ">": n > limit, "<": n < limit, "==": n === limit, "!=": n !== limit, ">=": n >= limit, "<=": n <= limit })[match[1]];
    };
}
function address(value: string) {
    return word(String(value).split(/\s+/)[0]);
}

export class SessionTools {
    private channel?: vscode.OutputChannel;
    private closed = false;
    private printers = new Map<string, Printer>();
    private serial = 0;
    private fault?: { number: string; entry: number };
    private lastFault?: object;
    private trace?: { active: boolean; until: number; error?: string; timer?: NodeJS.Timeout; samples: TraceSamples[]; unavailable: string[] };
    constructor(private session: vscode.DebugSession, private output: Output, private paused: () => boolean,
        private live: () => string | undefined) {}
    private emit(source: "WATCH" | "FAULT", message: string) {
        if (this.closed) return;
        this.output.publish({ source, message });
        this.channel ??= vscode.window.createOutputChannel("MCU AI · " + this.session.name);
        this.channel.appendLine(`${new Date().toISOString()} [${source}] ${message}`);
    }
    private async mi(command: string) {
        if (!this.paused()) throw new Error("此操作需先手动暂停目标");
        const record = (await this.session.customRequest("execute-command", { command }))?.miOutput?.resultRecord;
        if (!record || record.resultClass === "error") throw new Error(record?.result?.msg ?? "GDB 未返回结果");
        return record.result;
    }
    private async reg(expression: string) {
        return address((await this.mi(`-data-evaluate-expression "(unsigned int)(${expression})"`)).value);
    }
    private async breakpoint(command: string) {
        const point = (await this.mi(command))?.bkpt;
        if (!/^\d+$/.test(point?.number)) throw new Error("未获得有效的 GDB 断点编号");
        return point;
    }
    private liveArgs() {
        if (this.paused()) return {};
        const sessionId = this.live();
        if (!sessionId) throw new Error("运行中采集需要启用 GDB Live Watch");
        return { sessionId };
    }
    private async read(expression: string) {
        const args = this.liveArgs(), command = args.sessionId ? "evaluateLive" : "evaluate";
        const value = (await this.session.customRequest(command, { command, ...args, expression, context: "watch" }))?.result;
        if (typeof value !== "string" || !value || value.startsWith("<")) throw new Error("变量读取失败 " + expression);
        return value;
    }
    private async memory(at: number, count: number) {
        const args = this.liveArgs(), command = args.sessionId ? "readMemoryLive" : "readMemory";
        const response = await this.session.customRequest(command, { command, ...args, memoryReference: hex(at), count });
        const data = Buffer.from(response?.data ?? "", "base64");
        if (data.length !== count) throw new Error("目标内存读取不完整 " + hex(at));
        return data;
    }
    private async analyze(entry?: number) {
        if (!this.paused()) throw new Error("请在异常现场暂停后再分析");
        const block = await this.memory(0xe000ed28, 20);
        const raw = { cfsr: block.readUInt32LE(0), hfsr: block.readUInt32LE(4), mmfar: block.readUInt32LE(12),
            bfar: block.readUInt32LE(16), stackedPc: undefined as number | undefined };
        const notes: string[] = [];
        let stack, source, registers;
        try {
            const thread = (await this.session.customRequest("threads")).threads[0];
            stack = (await this.session.customRequest("stackTrace", { threadId: thread.id, startFrame: 0, levels: 12 })).stackFrames;
        } catch { notes.push("无法读取调用栈"); }
        try {
            const pc = await this.reg("$pc"), lr = await this.reg("$lr");
            registers = { pc: hex(pc), lr: hex(lr) };
            const handler = entry ?? await this.reg("&HardFault_Handler");
            if ((handler >>> 1) === (pc >>> 1) && /^0xffffff[ef][19d]$/.test(hex(lr)) && !(raw.cfsr & 0x3838)) {
                const sp = await this.reg(lr & 4 ? "$psp" : "$msp");
                raw.stackedPc = (await this.memory(sp, 32)).readUInt32LE(24);
            } else notes.push("未确认异常入口或栈帧有效性，未推断出错 PC");
        } catch { notes.push("无法恢复异常栈帧，请检查调试符号和 MSP/PSP"); }
        const report = decodeFault(raw);
        if (report.faultPc) {
            try { source = (await this.mi(`-data-disassemble -s ${report.faultPc} -e ${hex(Number(report.faultPc) + 2)} -- 4`)).asm_insns; }
            catch { notes.push("无法映射出错指令，请用对应 ELF 查看"); }
        }
        return this.lastFault = { timestamp: new Date().toISOString(), ...report, registers, source, stack, notes };
    }
    async onStop() {
        const fault = this.fault;
        if (!fault) return;
        try {
            if ((await this.reg("$pc") >>> 1) !== (fault.entry >>> 1) || fault !== this.fault) return;
            this.emit("FAULT", JSON.stringify(await this.analyze(fault.entry)));
        } catch (error) { this.emit("FAULT", String(error)); }
    }
    private async watch(expression: string, interval: number, when?: string) {
        const matches = condition(when), id = "w" + ++this.serial;
        const printer: Printer = { expression, interval, when };
        const sample = async () => {
            const value = await this.read(expression);
            if (this.closed || this.printers.get(id) !== printer) return;
            if (matches(value)) this.emit("WATCH", `${id} ${expression}=${value}`);
            printer.timer = setTimeout(() => sample().catch(error => {
                this.printers.delete(id); this.emit("WATCH", id + " 已停止 " + error);
            }), interval);
        };
        this.printers.set(id, printer);
        try { await sample(); } catch (error) { this.printers.delete(id); throw error; }
        return { id, expression, interval, when };
    }
    private async start(points: TracePoint[], duration: number, interval: number) {
        if (this.trace?.active) throw new Error("已有采集任务，请先停止");
        if (!Array.isArray(points) || !points.length || points.length > 8) throw new Error("需在工程中选择 1 到 8 个测点，请检查 trace list 与 --cwd");
        const candidates = points.map(p => new TraceSamples(p));
        const samples: TraceSamples[] = [], unavailable: string[] = [];
        const trace = this.trace = { active: true, samples, unavailable, until: Date.now() + duration * 1000 } as NonNullable<typeof this.trace>;
        const addresses: number[] = [];
        const poll = async () => {
            for (const [i, sample] of samples.entries()) {
                if (!trace.active || this.closed) return;
                const data = await this.memory(addresses[i], RING_BYTES);
                if (!trace.active || this.closed) return;
                sample.push(data);
            }
            const left = trace.until - Date.now();
            if (left <= 0) trace.active = false;
            else trace.timer = setTimeout(() => poll().catch(error => { trace.active = false; trace.error = String(error); }), Math.min(interval, left));
        };
        try {
            for (const sample of candidates) {
                if (!trace.active || this.closed) throw new Error("采集已取消");
                try {
                    const addr = address(await this.read(`(unsigned long)&${sample.point.symbol}[0]`));
                    if (!addr || addr % 4) throw new Error("测点地址无效");
                    addresses.push(addr); samples.push(sample);
                } catch (error) {
                    // Unreferenced HAL functions and their buffers may be removed by --gc-sections.
                    unavailable.push(sample.point.name + " " + sample.point.symbol + " " + error);
                }
            }
            if (!samples.length) throw new Error("没有可用测点，请核对当前 ELF 和 Live Watch。" + unavailable.join(" / "));
            trace.until = Date.now() + duration * 1000;
            await poll();
        } catch (error) { trace.active = false; trace.error = String(error); throw error; }
        return { active: trace.active, duration, interval, points: samples.map(s => s.point), unavailable };
    }
    private stop() {
        if (this.trace) { clearTimeout(this.trace.timer); this.trace.active = false; }
    }
    async request({ op, args, options: o, points }: any) {
        const first = args[0];
        switch (op) {
            case "log.read": case "log.search":
                return recentLogs(this.output.history, o["--source"], range(o["--lines"], 50, 1, 500), first);
            case "log.add": {
                const variables = args.slice(2);
                const point = await this.breakpoint(printCommand(first, args[1], variables));
                const id = "p" + point.number;
                this.printers.set(id, { location: first, format: args[1], variables });
                return { id, location: first, resolvedLine: point.line };
            }
            case "log.watch":
                if (this.printers.size >= 32) throw new Error("请先删除不使用的打印点");
                return this.watch(variableName(first), range(o["--interval"], 200, 50, 10000), o["--when"]);
            case "log.list": return [...this.printers].map(([id, { timer, ...p }]) => ({ id, ...p }));
            case "log.remove": {
                const ids = o["--all"] ? [...this.printers.keys()] : [first];
                for (const id of ids) {
                    const printer = this.printers.get(id);
                    if (!printer) throw new Error("没有该打印点");
                    if (id.startsWith("p")) await this.mi("-break-delete " + id.slice(1));
                    clearTimeout(printer.timer); this.printers.delete(id);
                }
                return { removed: ids };
            }
            case "fault.arm": {
                if (!this.fault) {
                    const entry = await this.reg("&HardFault_Handler");
                    const point = await this.breakpoint('-break-insert "*HardFault_Handler"');
                    this.fault = { number: point.number, entry };
                }
                return { armed: true, ...this.fault };
            }
            case "fault.disarm":
                if (this.fault) await this.mi("-break-delete " + this.fault.number);
                this.fault = undefined; return { armed: false };
            case "fault.status": return { armed: !!this.fault, last: this.lastFault };
            case "fault.analyze": return this.analyze();
            case "fault.can": {
                const handle = variableName(first), kind = o["--kind"] ?? "bxcan";
                if (!["bxcan", "fdcan"].includes(kind)) throw new Error("请指定 bxcan 或 fdcan");
                const get = (reg: string) => this.reg(handle + ".Instance->" + reg);
                return kind === "fdcan" ? canHealth(kind, await get("PSR"), await get("ECR")) : canHealth(kind, await get("ESR"), 0);
            }
            case "fault.heartbeat": {
                if (this.paused()) throw new Error("请在目标运行中检查心跳");
                const expression = variableName(first), interval = range(o["--interval"], 500, 50, 10000);
                const before = await this.read(expression);
                await wait(interval);
                if (this.closed || this.paused()) throw new Error("检查期间目标停止");
                const after = await this.read(expression);
                return { expression, before, after, interval, changed: before !== after,
                    finding: before === after ? "未观察到进展，请核对更新周期、设备离线或任务阻塞" : "观察到变化" };
            }
            case "trace.start": return this.start(points, range(o["--duration"], 10, 1, 300), range(o["--interval"], 50, 20, 2000));
            case "trace.stop": this.stop(); // return the final report
            case "trace.report": case "trace.status": return { active: !!this.trace?.active, error: this.trace?.error, unavailable: this.trace?.unavailable,
                points: this.trace?.samples.map(s => {
                    const rx = s.point.kind === "tx" && this.trace?.samples.find(r => r.point.id === s.point.id && r.point.kind === "rx");
                    return { ...s.report(), nextFeedbackGapUs: rx ? s.nextFeedback(rx) : undefined };
                }) ?? [], note: "CAN 测点为 HAL 调用耗时和成功返回周期。到下一次接收的间隔不表示应答延迟。真实请求应答须用带事务序号的事件报告。" };
            default: throw new Error("未知诊断命令");
        }
    }
    dispose() {
        this.closed = true; this.stop();
        for (const p of this.printers.values()) clearTimeout(p.timer);
        this.printers.clear(); this.channel?.dispose();
    }
}
