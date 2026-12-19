import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";

export type Selector = { source: "G"; expression: string } | {
    source: "J"; key?: string; watch?: string; path?: string[];
    transport?: "RTT" | "UART"; endpoint?: string;
};
export interface WatchField {
    key: string; label: string; selector: Selector; sessionId: string;
    value?: string | number | boolean | null; sampledAt?: number; active: boolean;
}
export interface WatchProfile { variables: Selector[]; }
export interface ProfileFile { version: 1; profiles: Record<string, WatchProfile>; }
export const PROFILE_FILE = ".vscode/livewatch-profiles.json";

export function variableName(value: unknown): string {
    if (typeof value !== "string" || !/^[A-Za-z_]\w*(?:(?:\.|->)[A-Za-z_]\w*|\[\d+\])*$/.test(value))
        throw new Error("变量名应为全局变量、结构体成员或固定数组下标，例如 motor.pid.kp、motors[0].speed");
    return value;
}
export function scalarInput(value: unknown): string {
    if (typeof value !== "string" || !/^(?:[+-]?(?:0x[\da-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)[uUlLfF]*|[A-Za-z_]\w*|'(?:[^'\\\r\n]|\\.)')$/i.test(value))
        throw new Error("写入值应为数字、布尔值、枚举名或单个字符，不接受函数调用和命令");
    return value;
}
export function selector(value: unknown): Selector {
    if (typeof value === "string") {
        if (value.startsWith("J:") && value.length > 2) return { source: "J", key: value.slice(2) };
        return { source: "G", expression: variableName(value.replace(/^G:/, "")) };
    }
    if (!value || typeof value !== "object") throw new Error("变量选择项必须为字符串或对象");
    const item = value as Record<string, unknown>;
    if (item.source === "G") return { source: "G", expression: variableName(item.expression) };
    if (item.source !== "J") throw new Error("source 必须为 G 或 J");
    if (typeof item.key === "string" && item.key) return { source: "J", key: item.key };
    if (typeof item.watch !== "string" || !item.watch || !Array.isArray(item.path) || !item.path.every(p => typeof p === "string"))
        throw new Error("JSON 变量需要指定 key，或 watch 与 path 数组");
    if (item.transport !== undefined && !["UART", "RTT"].includes(item.transport as string)) throw new Error("transport 必须为 UART 或 RTT");
    if (item.endpoint !== undefined && typeof item.endpoint !== "string") throw new Error("endpoint 必须为字符串");
    return { source: "J", watch: item.watch, path: item.path as string[],
        ...(item.transport ? { transport: item.transport as "RTT" | "UART" } : {}),
        ...(item.endpoint !== undefined ? { endpoint: item.endpoint as string } : {}) };
}
export function selection(value: unknown): Selector[] {
    const values = Array.isArray(value) ? value : (value as WatchProfile)?.variables;
    if (!Array.isArray(values) || !values.length || values.length > 512) throw new Error("variables 必须包含 1 到 512 个明确指定的变量");
    return [...new Map(values.map(item => { const parsed = selector(item); return [JSON.stringify(parsed), parsed]; })).values()];
}
export function readProfiles(cwd: string): ProfileFile {
    const file = path.join(cwd, PROFILE_FILE);
    if (!fs.existsSync(file)) return { version: 1, profiles: {} };
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (data.version !== 1 || !data.profiles || typeof data.profiles !== "object" || Array.isArray(data.profiles)) throw new Error("Live Watch 配置文件格式无效");
    const profiles: Record<string, WatchProfile> = Object.create(null);
    for (const [name, profile] of Object.entries(data.profiles)) profiles[name] = { variables: selection(profile) };
    return { version: 1, profiles };
}
export function saveProfile(cwd: string, name: string, variables: Selector[] | undefined): ProfileFile {
    if (!name || name.length > 128 || /[\r\n]/.test(name)) throw new Error("配置名称无效");
    const data = readProfiles(cwd);
    if (variables) Object.defineProperty(data.profiles, name, { value: { variables: selection(variables) }, enumerable: true, configurable: true, writable: true });
    else delete data.profiles[name];
    const file = path.join(cwd, PROFILE_FILE), temporary = file + "." + randomUUID() + ".tmp";
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + "\n", { flag: "wx" }); fs.renameSync(temporary, file); }
    finally { fs.rmSync(temporary, { force: true }); }
    return data;
}
export function numericValue(value: unknown): string {
    if (typeof value === "boolean") return value ? "1" : "0";
    const raw = String(value ?? "");
    const character = raw.match(/^(-?\d+)\s+'.*'$/);
    const enumeration = raw.match(/^.*=\s*(-?\d+)$/);
    return character?.[1] ?? enumeration?.[1] ?? raw;
}
const csv = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;

/** A fixed allowlist; later watches never become recording columns implicitly. */
export class UnifiedRecording {
    private stream: fs.WriteStream;
    private error?: Error;
    private closed = false;
    private latest = new Map<string, unknown>();
    public readonly ready: Promise<void>;
    constructor(public readonly file: string, public readonly fields: WatchField[], private readonly onError: (error: Error) => void) {
        if (!fields.length) throw new Error("录制列表为空");
        this.stream = fs.createWriteStream(file, { flags: "wx" });
        this.ready = new Promise((resolve, reject) => {
            this.stream.once("open", () => {
                if (!file.toLowerCase().endsWith(".jsonl")) this.write(["Timestamp", "Source", "Session", ...fields.map(f => f.label)].map(csv).join(",") + "\n");
                resolve();
            });
            this.stream.once("error", reject);
        });
        this.stream.on("error", error => { if (!this.error) { this.error = error; this.closed = true; this.onError(error); } });
    }
    private write(line: string): void {
        if (this.error || this.closed) return;
        if (this.stream.writableLength + Buffer.byteLength(line) > 4 * 1024 * 1024) {
            this.stream.destroy(new Error("CSV 写入积压超过 4 MiB，已停止录制")); return;
        }
        this.stream.write(line);
    }
    public record(timestamp: number, source: "G" | "J", sessionId: string, data: Record<string, unknown>): void {
        if (this.closed) return;
        let changed = false;
        for (const field of this.fields) if (field.sessionId === sessionId && Object.hasOwn(data, field.key)) {
            this.latest.set(field.key, numericValue(data[field.key])); changed = true;
        }
        if (changed) this.write(this.file.toLowerCase().endsWith(".jsonl")
            ? JSON.stringify({ timestamp, source, sessionId, values: Object.fromEntries(this.fields.map(f => [f.key, this.latest.get(f.key) ?? null])) }) + "\n"
            : [timestamp, source, sessionId, ...this.fields.map(f => this.latest.get(f.key) ?? "")].map(csv).join(",") + "\n");
    }
    public disconnect(sessionId: string): void {
        for (const field of this.fields) if (field.sessionId === sessionId) this.latest.delete(field.key);
    }
    public disconnectKeys(keys: string[]): void { for (const key of keys) this.latest.delete(key); }
    public async stop(): Promise<void> {
        if (this.error) throw this.error;
        if (this.closed) return;
        this.closed = true;
        await new Promise<void>((resolve, reject) => { this.stream.once("error", reject); this.stream.end(resolve); });
    }
}
