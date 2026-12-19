import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { word } from "../common/diagnostics";
import { TracePoint } from "../common/trace";

const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
function sources(root: string, file?: string): string[] {
    if (file) {
        const full = fs.realpathSync(path.resolve(root, file));
        if (!full.startsWith(root + path.sep) || !full.endsWith(".c") || !fs.statSync(full).isFile()) throw new Error("请指定工程内的 .c 文件");
        return [full];
    }
    const files: string[] = [];
    function visit(dir: string) {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, item.name);
            if (item.isDirectory() && !item.name.startsWith(".") && !/^(build|node_modules|Debug|Release|target|cmake-build-.*)$/.test(item.name)) visit(full);
            if (item.isFile() && item.name.endsWith(".c")) files.push(full);
        }
    }
    visit(root); return files;
}
function mask(text: string) {
    return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|^[ \t]*#[^\n]*/gm, m => m.replace(/[^\r\n]/g, " "));
}
function definitions(code: string, name: string) {
    const matches = [...code.matchAll(new RegExp(`\\b${name}\\s*\\([^(){};]*\\)\\s*\\{`, "g"))];
    return matches.map(m => {
        const start = m.index! + m[0].length;
        let end = start, depth = 1;
        while (end < code.length && depth) {
            const c = code[end++]; if (c === "{") depth++; if (c === "}") depth--;
        }
        if (depth) throw new Error("无法确定函数边界，请检查条件编译和括号");
        return { start, end, signature: m[0] };
    });
}
function block(id: string, body: string, eol: string) {
    const content = ("\n" + body + "\n").replaceAll("\n", eol);
    return `/* MW:${id}:${digest(content)} */${content}/* MW-END:${id} */${eol}`;
}
const marker = /\/\* MW:([a-f0-9]{12}):([a-f0-9]{16}) \*\/([\s\S]*?)\/\* MW-END:\1 \*\/\r?\n/g;
function runtime(point: TracePoint) {
    const s = point.symbol;
    return `// MCU Workbench ${JSON.stringify(point)}
#include <stdint.h>
#if !defined(__GNUC__) || !(defined(__ARM_ARCH_7M__) || defined(__ARM_ARCH_7EM__))
#error MCU Workbench trace requires an ARMv7-M/ARMv7E-M GCC compatible toolchain and DWT
#endif
extern uint32_t SystemCoreClock;
volatile uint32_t ${s}[2 + 128 * 3] __attribute__((used,aligned(32)));
static inline uint32_t ${s}_now(void) {
    volatile uint32_t *ctrl = (volatile uint32_t *)0xE0001000UL;
    volatile uint32_t *demcr = (volatile uint32_t *)0xE000EDFCUL;
    if (!(*demcr & (1UL << 24))) *demcr |= (1UL << 24);
    if (!(*ctrl & 1U)) {
#if defined(__ARM_ARCH_7EM__)
        /* Some Cortex-M7 devices implement the CoreSight software lock. */
        if (((*(volatile uint32_t *)0xE000ED00UL >> 4) & 0xFFFU) == 0xC27U &&
            (*(volatile uint32_t *)0xE0001FB4UL & 3U) == 3U)
            *(volatile uint32_t *)0xE0001FB0UL = 0xC5ACCE55UL;
#endif
        *ctrl |= 1U;
    }
    return *(volatile uint32_t *)0xE0001004UL;
}
static inline void ${s}_done(uint32_t *start) {
    uint32_t end = ${s}_now();
    uint32_t seq = __atomic_fetch_add(&${s}[0], 1U, __ATOMIC_RELAXED);
    volatile uint32_t *slot = &${s}[2 + (seq & 127U) * 3];
    ${s}[1] = SystemCoreClock;
    slot[2] = 0;
    slot[0] = end;
    slot[1] = end - *start;
    __atomic_store_n(&slot[2], seq + 1U, __ATOMIC_RELEASE);
}`;
}
type Edit = { at: number; text: string };
function insert(text: string, edits: Edit[]) {
    for (const edit of edits.sort((a, b) => b.at - a.at)) text = text.slice(0, edit.at) + edit.text + text.slice(edit.at);
    return text;
}
export function instrument(root: string, action: string, args: string[], options: Record<string, string>) {
    root = fs.realpathSync(root);
    const files = sources(root, options["--file"]);
    const points: TracePoint[] = [], changes = new Map<string, { before: string; after: string }>();
    const can = action === "can", bus = options["--bus"], fd = bus?.startsWith("FDCAN");
    if (can && !/^(?:FD)?CAN[1-3]$/.test(bus)) throw new Error("请指定 --bus CAN1 或 FDCAN1 等");
    const name = can ? (fd ? "HAL_FDCAN_GetRxMessage" : "HAL_CAN_GetRxMessage") : args[0];
    if (action === "add" && (!name || !/^[a-zA-Z_]\w*$/.test(name) || /^(if|for|while|switch)$/.test(name))) throw new Error("需要一个 C 函数名");
    const candidates: string[] = [];
    for (const file of files) {
        const text = fs.readFileSync(file, "utf8");
        if (text.includes("/* MW:")) {
            const clean = text.replace(marker, (all, id, hash, content) => {
                const metadata = /\/\/ MCU Workbench (.+)/.exec(content);
                if (metadata) points.push({ ...JSON.parse(metadata[1]), file: path.relative(root, file) });
                if (action !== "remove" || (!options["--all"] && args[0] !== id)) return all;
                if (digest(content) !== hash) throw new Error("插桩块已被编辑，未删除：" + file);
                return "";
            });
            if (action === "remove" && (clean.includes("/* MW:" + (options["--all"] ? "" : args[0] + ":")) ||
                clean.includes("/* MW-END:" + (options["--all"] ? "" : args[0] + ":")))) throw new Error("插桩标记不完整，未修改文件");
            if (clean !== text) changes.set(file, { before: text, after: clean });
        }
        if ((can || action === "add") && text.includes(name) && definitions(mask(text), name).length) candidates.push(file);
    }
    if (action === "list") return points;
    if (action === "remove" && !changes.size) throw new Error("未找到指定插桩");
    const added: TracePoint[] = [];
    if (can || action === "add") {
        if (candidates.length !== 1) throw new Error("找不到唯一的 C 函数定义，请用 --file 指定，候选：" + candidates.join(", "));
        const file = candidates[0], before = fs.readFileSync(file, "utf8"), code = mask(before);
        const edits: Edit[] = [], id = randomUUID().replaceAll("-", "").slice(0, 12);
        const eol = before.includes("\r\n") ? "\r\n" : "\n";
        const targets = [name];
        if (can && options["--tx-id"]) targets.push(fd ? "HAL_FDCAN_AddMessageToTxFifoQ" : "HAL_CAN_AddTxMessage");
        for (const fn of targets) {
            const defs = definitions(code, fn);
            if (defs.length !== 1) throw new Error("找不到唯一的函数体：" + fn);
            const { start, end, signature } = defs[0];
            const kind = can ? (fn === name ? "rx" : "tx") : "function";
            const frame = can ? word(options[kind === "rx" ? "--id" : "--tx-id"]) : undefined;
            if (frame != null && frame > 0x1fffffff) throw new Error("CAN ID 超出范围");
            const point: TracePoint = { id, symbol: "mwai_" + id + "_" + kind, kind, name: fn, bus, frame };
            if (points.some(p => p.name === fn && p.bus === bus && p.frame === frame && p.file === path.relative(root, file))) throw new Error("该测点已存在，请先移除");
            const s = point.symbol;
            added.push({ ...point, file: path.relative(root, file) });
            edits.push({ at: before.startsWith("\uFEFF") ? 1 : 0, text: block(id, runtime(point), eol) });
            if (!can) {
                edits.push({ at: start, text: block(id, `    uint32_t ${s}_t __attribute__((cleanup(${s}_done))) = ${s}_now();`, eol) });
            } else {
                const handle = fd ? "hfdcan" : "hcan", h = fd ? (kind === "rx" ? "pRxHeader" : "pTxHeader") : "pHeader";
                if (![handle, h].every(x => new RegExp("\\b" + x + "\\b").test(signature))) throw new Error("不支持该 HAL 参数命名");
                const cond = fd ? `${h}->Identifier == ${frame}U && ${h}->IdType == FDCAN_${frame! <= 2047 ? "STANDARD" : "EXTENDED"}_ID` :
                    `${h}->IDE == CAN_ID_${frame! <= 2047 ? "STD" : "EXT"} && ${h}->${frame! <= 2047 ? "StdId" : "ExtId"} == ${frame}U`;
                const returns = [...code.slice(start, end).matchAll(/\breturn\s+HAL_OK\s*;/g)];
                if (!returns.length) throw new Error("无法识别 HAL 成功路径");
                edits.push({ at: start, text: block(id, `    uint32_t ${s}_t = ${s}_now();`, eol) });
                for (const ret of returns) {
                    const at = start + ret.index!;
                    edits.push({ at, text: block(id, `{ if (${handle}->Instance == ${bus} && ${cond}) ${s}_done(&${s}_t);`, eol) });
                    edits.push({ at: at + ret[0].length, text: block(id, "}", eol) });
                }
            }
        }
        changes.set(file, { before, after: insert(before, edits) });
    }
    for (const [file, { before, after }] of changes) {
        if (!fs.readFileSync(file).equals(Buffer.from(before))) throw new Error("文件已改变或不是 UTF-8：" + file);
        if (!options["--dry-run"]) {
            const tmp = file + ".mwai-" + randomUUID();
            fs.writeFileSync(tmp, after, { flag: "wx", mode: fs.statSync(file).mode });
            fs.renameSync(tmp, file);
        }
    }
    return { dryRun: !!options["--dry-run"], files: [...changes.keys()].map(file => path.relative(root, file)), added, rebuildRequired: !options["--dry-run"] };
}
