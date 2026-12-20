export type Kind = "in" | "out" | "signal";
export interface Port {
    id: string;
    name: string;
    kind: Kind;
    type: string;
}
export interface Block {
    id: string;
    name: string;
    x: number;
    y: number;
    ports: Port[];
    binding?: string;
    identity?: string;
}
export interface Wire {
    id: string;
    from: string;
    to: string;
    number: string;
}
export interface Wiring {
    version: 1;
    types: string[];
    modules: Block[];
    wires: Wire[];
}
export interface Target {
    key: string;
    name: string;
    identity: string;
    signal: string;
    powerCable?: string;
    signalCable?: string;
}
export const emptyWiring = (): Wiring => ({ version: 1, types: [], modules: [], wires: [] });
export const kinds = { in: "输入", out: "输出", signal: "信号线" };
export const defaults = ["电源", "CAN", "UART", "SPI", "I²C", "PWM", "GPIO"];
const norm = (v: string) => v.toLowerCase();
const key = () => globalThis.crypto.randomUUID();
function name(s: string, max = 60) {
    if (typeof s !== "string" || !s.trim() || s !== s.trim() || /[\x00-\x1f]/.test(s) || s.length > max) throw new Error(`名称或编号应为 1～${max} 个字符，首尾不能留空`);
    return s;
}
function unique(set: Set<string>, value: string) {
    if (set.has(value)) throw new Error("存在重复项 " + value);
    set.add(value);
}
export function targets(profile: any): Target[] {
    return ["motors", "devices", "buses"].flatMap((group) =>
        (profile?.[group] ?? []).map((row: any) => {
            const motor = group === "motors";
            const signal = group === "devices" ? row.transport : "CAN";
            return {
                key: group + ":" + row.slot,
                name: row.name,
                signal,
                identity: JSON.stringify(motor ? [row.bus, row.canId] : [row.transport ?? "", row.name]),
                powerCable: row.powerCable,
                signalCable: motor ? row.canCable : row.cable,
            };
        }),
    );
}
export function moduleBy(g: Wiring, ref: string) {
    const m = g.modules.find((m) => m.id === ref) ?? g.modules.find((m) => m.name === ref);
    if (!m) throw new Error("找不到模块 " + ref);
    return m;
}
export function endpoint(g: Wiring, ref: string) {
    const found = g.modules.flatMap((m) => m.ports.filter((p) => p.id === ref || m.name + "." + p.name === ref).map((p) => ({ m, p })));
    if (found.length !== 1) throw new Error("接口不存在或重名，请用接口 ID 指定 " + ref);
    return found[0];
}
export function validate(g: Wiring) {
    if (!g || g.version !== 1 || !Array.isArray(g.modules) || !Array.isArray(g.types) || !Array.isArray(g.wires)) throw new Error("线束文件格式或版本不正确");
    const ids = new Set<string>(),
        names = new Set<string>(),
        types = new Set<string>(),
        bindings = new Set<string>();
    const ports = new Map<string, { m: Block; p: Port }>();
    for (const t of g.types) unique(types, norm(name(t, 32)));
    for (const m of g.modules) {
        unique(ids, name(m.id));
        unique(names, name(m.name));
        if (![m.x, m.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 100000) || !Array.isArray(m.ports)) throw new Error("模块位置或接口列表无效");
        if (m.binding != null) {
            if (!/^(motors|devices|buses):\d+$/.test(m.binding) || typeof m.identity !== "string") throw new Error("诊断绑定无效");
            unique(bindings, m.binding);
        }
        const labels = new Set<string>();
        for (const p of m.ports) {
            unique(ids, name(p.id));
            name(p.type, 32);
            if (!Object.hasOwn(kinds, p.kind)) throw new Error("接口方向应为 in、out 或 signal");
            unique(labels, kinds[p.kind] + " " + name(p.name));
            ports.set(p.id, { m, p });
        }
    }
    const numbers = new Set<string>(),
        pairs = new Set<string>(),
        inputs = new Set<string>();
    for (const w of g.wires) {
        unique(ids, name(w.id));
        unique(numbers, name(w.number, 16));
        const a = ports.get(w.from),
            b = ports.get(w.to);
        if (!a || !b || a.m === b.m) throw new Error("请选择两个不同模块的接口");
        if (norm(a.p.type) !== norm(b.p.type)) throw new Error(`接口类型不匹配（${a.p.type} 和 ${b.p.type}）`);
        if (a.p.kind === "out" && b.p.kind === "in") unique(inputs, b.p.id);
        else if (a.p.kind !== "signal" || b.p.kind !== "signal") throw new Error("输出接输入，信号线接同类型信号线");
        unique(pairs, JSON.stringify([w.from, w.to].sort()));
    }
    return g;
}
export function nextNumber(g: Wiring) {
    let i = 1;
    const used = new Set(g.wires.map((w) => w.number));
    while (used.has(String(i))) i++;
    return String(i);
}
export function cables(g: Wiring, m: Block) {
    return g.wires.filter((w) => m.ports.some((p) => p.id === w.from || p.id === w.to));
}
export function describe(g: Wiring, w: Wire) {
    const a = endpoint(g, w.from),
        b = endpoint(g, w.to);
    return { number: w.number, type: a.p.type, from: a.m.name + "." + a.p.name, to: b.m.name + "." + b.p.name };
}
export function check(g: Wiring, entries: Target[]) {
    validate(g);
    const warnings: string[] = [];
    for (const m of g.modules) {
        if (m.binding && !entries.some((t) => t.key === m.binding && t.identity === m.identity)) warnings.push(m.name + " 的诊断绑定已失效，请核对配置");
        if (!m.ports.length) warnings.push(m.name + " 尚未添加接口");
        for (const p of m.ports) if (!g.wires.some((w) => w.from === p.id || w.to === p.id)) warnings.push(m.name + "." + p.name + " 尚未连接");
    }
    return warnings;
}
export function feedback(g: Wiring, result: any, live: boolean) {
    const entries = targets(result);
    return g.modules.map((m) => {
        const [group, slot] = m.binding?.split(":") ?? [];
        const target = entries.find((t) => t.key === m.binding && t.identity === m.identity);
        const row = live && target ? result[group].find((r: any) => r.slot === Number(slot)) : undefined;
        return { id: m.id, name: m.name, binding: m.binding, state: row?.state ?? "unseen", hz: row?.hz, alerts: row?.alerts ?? [], advice: row?.advice, wires: cables(g, m).map((w) => w.number) };
    });
}
type Options = Record<string, string>;
export function edit(graph: Wiring, action: string, args: string[], o: Options = {}, entries: Target[] = []): Wiring {
    const g = structuredClone(graph);
    function remember(type: string) {
        if (![...defaults, ...g.types].some((t) => norm(t) === norm(type))) g.types.push(type);
    }
    function bind(m: Block, id: string) {
        if (!id) {
            delete m.binding;
            delete m.identity;
            return;
        }
        const t = entries.find((t) => t.key === id);
        if (!t) throw new Error("未找到对应的诊断设备，请检查车辆配置");
        m.binding = id;
        m.identity = t.identity;
    }
    function create(label: string) {
        const columns = o.columns === "2" ? 2 : 3;
        let idx = 0,
            x: number,
            y: number;
        do {
            x = 48 + (idx % columns) * 308;
            y = 52 + Math.floor(idx++ / columns) * 256;
        } while (g.modules.some((m) => Math.abs(x - m.x) < 245 && m.y < y + 200 && m.y + 115 + 34 * m.ports.length > y));
        const m: Block = { id: key(), name: label, x, y, ports: [] };
        g.modules.push(m);
        return m;
    }
    function addPort(m: Block, kind: Kind, label?: string, type?: string) {
        const signal = kind === "signal",
            fallback = signal ? "信号线" : "电源";
        let n = 1,
            title = label || fallback;
        if (!label) while (m.ports.some((p) => p.kind === kind && p.name === title)) title = fallback + ++n;
        const p = { id: key(), kind, type: type || (signal ? "CAN" : "电源"), name: title };
        remember(p.type);
        m.ports.push(p);
    }
    const wire = () => {
        const w = g.wires.find((w) => w.id === args[0] || w.number === args[0]);
        if (!w) throw new Error("未找到线束 " + args[0]);
        return w;
    };
    switch (action) {
        case "type":
            remember(name(args[0], 32));
            break;
        case "add":
        case "module":
        case "bind": {
            const m = action === "add" ? create(args[0]) : moduleBy(g, args[0]);
            if (o.name != null) m.name = o.name;
            if (o.x != null) m.x = Number(o.x);
            if (o.y != null) m.y = Number(o.y);
            if (action === "bind") bind(m, args[1] === "none" ? "" : args[1]);
            else if (o.bind != null) bind(m, o.bind);
            break;
        }
        case "port":
            addPort(moduleBy(g, args[0]), (o.kind ?? "signal") as Kind, args[1], o.type);
            break;
        case "edit-port": {
            const { p } = endpoint(g, args[0]);
            p.name = o.name ?? p.name;
            p.type = o.type ?? p.type;
            p.kind = (o.kind ?? p.kind) as Kind;
            remember(p.type);
            break;
        }
        case "connect": {
            const a = endpoint(g, args[0]).p,
                b = endpoint(g, args[1]).p;
            const [from, to] = a.kind === "in" ? [b, a] : [a, b];
            g.wires.push({ id: key(), from: from.id, to: to.id, number: o.number ?? nextNumber(g) });
            break;
        }
        case "number":
            wire().number = args[1];
            break;
        case "disconnect":
            g.wires.splice(g.wires.indexOf(wire()), 1);
            break;
        case "remove":
        case "remove-port": {
            const m = action === "remove" ? moduleBy(g, args[0]) : endpoint(g, args[0]).m;
            const removed = action === "remove" ? m.ports : [endpoint(g, args[0]).p];
            if (action === "remove") g.modules.splice(g.modules.indexOf(m), 1);
            else m.ports.splice(m.ports.indexOf(removed[0]), 1);
            g.wires = g.wires.filter((w) => !removed.some((p) => w.from === p.id || w.to === p.id));
            break;
        }
        case "import": {
            if (!entries.length) throw new Error("请先选择有设备的诊断配置");
            for (const t of entries) {
                if (g.modules.some((m) => m.binding === t.key)) continue;
                let label = t.name,
                    i = 1;
                while (g.modules.some((m) => m.name === label)) label = t.name + " " + ++i;
                const m = create(label);
                bind(m, t.key);
                if (!t.key.startsWith("buses:")) addPort(m, "in");
                addPort(m, "signal", undefined, t.signal);
            }
            break;
        }
        default:
            throw new Error("未知线束操作 " + action);
    }
    return validate(g);
}
