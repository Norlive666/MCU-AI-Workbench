import { variableName } from "./unified-watch";

export function word(value: unknown): number {
    const n = typeof value === "string" && /^(?:0x[\da-f]+|\d+)$/i.test(value.trim()) ? Number(value) : value;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error("需要 32 位无符号整数");
    return n;
}
export const hex = (n: number) => "0x" + word(n).toString(16).padStart(8, "0");
const faultBits: Record<number, string> = {
    0: "IACCVIOL 取指访问违规", 1: "DACCVIOL 数据访问违规", 3: "MUNSTKERR 出栈失败", 4: "MSTKERR 入栈失败",
    5: "MLSPERR 浮点状态保存失败", 8: "IBUSERR 取指总线错误", 9: "PRECISERR 精确总线错误",
    10: "IMPRECISERR 非精确总线错误", 11: "UNSTKERR 总线出栈失败", 12: "STKERR 总线入栈失败",
    13: "LSPERR 浮点状态保存失败", 16: "UNDEFINSTR 未定义指令", 17: "INVSTATE 非法状态",
    18: "INVPC 异常返回地址无效", 19: "NOCP 协处理器不可用", 24: "UNALIGNED 非对齐访问", 25: "DIVBYZERO 除零",
};
export function decodeFault(raw: Record<string, unknown>) {
    const c = word(raw.cfsr), h = word(raw.hfsr);
    const findings = Object.entries(faultBits).filter(([bit]) => c & (1 << Number(bit))).map(([, label]) => label);
    if (h & 0x40000000) findings.push("FORCED 可配置异常升级为 HardFault");
    if (h & 2) findings.push("VECTTBL 异常向量读取失败");
    if (h & 0x80000000) findings.push("DEBUGEVT 调试事件");
    const stackValid = !(c & 0x3838);
    const precise = stackValid && !(c & 0x400) && !!(c & 0x30f0303);
    const bfar = (c & 0x8000) && raw.bfar != null ? hex(word(raw.bfar)) : undefined;
    const mmfar = (c & 0x80) && raw.mmfar != null ? hex(word(raw.mmfar)) : undefined;
    const pc = stackValid && raw.stackedPc != null ? hex(word(raw.stackedPc)) : undefined;
    const hints = [];
    if (!stackValid) hints.push("异常栈可能损坏，请检查栈边界和溢出");
    if (c & 0x400) hints.push("异步总线错误，栈中 PC 不能确定出错指令");
    if ([bfar, mmfar].some(x => x && Number(x) < 1024)) hints.push("访问地址接近零，请核对指针及成员偏移");
    if (!findings.length) hints.push("未发现明确的异常状态位，不能据此排除卡死或复位");
    return { cfsr: hex(c), hfsr: hex(h), bfar, mmfar, stackedPc: pc, faultPc: precise ? pc : undefined, findings, hints };
}
export function canHealth(kind: string, status: number, counters: number) {
    const fd = kind === "fdcan";
    if (!fd && kind !== "bxcan") throw new Error("CAN 类型应为 bxcan 或 fdcan");
    return { kind, status: hex(status), counters: hex(counters), busOff: !!(status & (fd ? 128 : 4)),
        errorPassive: !!(status & (fd ? 32 : 2)), warning: !!(status & (fd ? 64 : 1)),
        txErrors: fd ? counters & 255 : status >>> 16 & 255, rxErrors: fd ? counters >>> 8 & 127 : status >>> 24,
        lastErrorCode: fd ? status & 7 : status >>> 4 & 7 };
}
export function printCommand(location: string, format: string, args: string[]) {
    if (typeof location !== "string" || !/^[\w./\\ -]+\.(?:c|cpp|cc|h|hpp|s):[1-9]\d*$/i.test(location) || location.startsWith("-"))
        throw new Error("打印位置应为文件名:行号");
    if (typeof format !== "string" || format.length > 200 || /[\x00-\x1f"\\]/.test(format)) throw new Error("打印格式无效");
    const plain = format.replace(/%%/g, "");
    const spec = /%(?:0?\d{1,2})?(?:\.\d{1,2})?[diuxXofegcp]/g;
    if (plain.replace(spec, "").includes("%") || (plain.match(spec) ?? []).length !== args.length || args.length > 8)
        throw new Error("格式与变量数量不匹配，仅允许数字、字符、指针格式及 %%");
    return ["-dprintf-insert", JSON.stringify(location), JSON.stringify(format + "\n"), ...args.map(variableName)].join(" ");
}
export function recentLogs(history: string[], source = "all", lines = 50, query = "") {
    if (!["all", "gdb", "server", "rtt", "uart", "watch", "fault"].includes(source) || !Number.isInteger(lines) || lines < 1 || lines > 500 || typeof query !== "string")
        throw new Error("日志来源或行数不正确，最多读取 500 行");
    const result = [];
    for (const entry of history) {
        const packet = JSON.parse(entry);
        const key = ({ GDB: "gdb", "GDB-SERVER": "server", RTT: "rtt", serial: "uart", WATCH: "watch", FAULT: "fault" } as Record<string, string>)[packet.source];
        if (!key || (source !== "all" && key !== source)) continue;
        for (const line of String(packet.message ?? "").split(/\r?\n/)) if (line && line.includes(query))
            result.push({ timestamp: packet.timestamp, source: key, prefix: packet.prefix, message: line });
    }
    return result.slice(-lines);
}
export function stats(samples: number[]) {
    if (!samples.length) return { count: 0 };
    const sorted = samples.slice().sort((a, b) => a - b);
    const mean = samples.reduce((s, n) => s + n, 0) / samples.length;
    const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
    return { count: sorted.length, min: sorted[0], mean, max: sorted.at(-1), p95: percentile(.95), p99: percentile(.99),
        jitterStdDev: Math.sqrt(samples.reduce((s, n) => s + (n - mean) ** 2, 0) / samples.length) };
}

// One clock domain, one exchange per correlation key. Periodic feedback may have no request.
export function busReport(events: any[]) {
    if (!Array.isArray(events) || !events.length) throw new Error("请提供同一时基的 CAN 事件数组");
    const groups = new Map<string, Record<string, number>>(), periods = new Map<string, number[]>(), previous = new Map<string, number>();
    let last = -1;
    for (const e of events) {
        const id = word(e.id);
        if (id > 0x1fffffff || !/^(?:FD)?CAN[1-9]$/.test(e.bus) || !Number.isFinite(e.us) || e.us < 0 || e.us < last ||
            !["submit", "tx", "rx", "isr"].includes(e.event)) throw new Error("CAN 事件必须按统一的微秒时钟排序，并含 bus、id、event、us");
        last = e.us;
        if (e.event === "rx") {
            const key = e.bus + ":" + hex(id);
            if (!periods.has(key)) periods.set(key, []);
            if (previous.has(key)) periods.get(key)!.push(e.us - previous.get(key)!);
            previous.set(key, e.us);
        }
        if (e.seq == null) continue;
        if (!Number.isSafeInteger(e.seq) || e.seq < 0) throw new Error("seq 必须是唯一的非负事务序号");
        const key = e.bus + ":" + e.seq, group = groups.get(key) ?? {};
        if (Object.hasOwn(group, e.event)) throw new Error("同一事务的事件重复，不能可靠配对");
        group[e.event] = e.us; groups.set(key, group);
    }
    const diff = (from: string, to: string) => stats([...groups.values()].flatMap(g => {
        if (g[from] == null || g[to] == null) return [];
        if (g[to] < g[from]) throw new Error("CAN 事务时间顺序无效");
        return [g[to] - g[from]];
    }));
    return { rxPeriodUs: Object.fromEntries([...periods].map(([id, samples]) => [id, stats(samples)])),
        queueUs: diff("submit", "tx"), frameStartToIsrUs: diff("rx", "isr"), requestToReplyUs: diff("tx", "rx"),
        note: "仅按同一总线及明确事务序号配对。帧起点到中断含接收帧传输时间。" };
}
