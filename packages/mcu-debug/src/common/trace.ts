import { stats } from "./diagnostics";

export interface TracePoint {
    id: string; symbol: string; name: string; kind: "function" | "tx" | "rx";
    bus?: string; frame?: number; file?: string;
}

export const RING_BYTES = (2 + 128 * 3) * 4;
export class TraceSamples {
    private cursor?: number;
    private previous?: number;
    private clock?: number;
    private dropped = 0;
    private invalid = 0;
    private elapsed: number[] = [];
    private periods: number[] = [];
    private ticks: number[] = [];
    private lastBatch?: number;
    private ambiguous = false;
    constructor(readonly point: TracePoint) {
        if (!/^[a-f0-9]{12}$/.test(point.id) || !["function", "tx", "rx"].includes(point.kind) ||
            point.symbol !== `mwai_${point.id}_${point.kind}`) throw new Error("插桩符号无效");
    }
    push(data: Buffer) {
        if (data.length !== RING_BYTES) throw new Error("插桩缓冲区读取不完整");
        const head = data.readUInt32LE(0), hz = data.readUInt32LE(4);
        const now = performance.now();
        if (this.cursor == null) { this.cursor = head; this.lastBatch = now; return; }
        const pending = (head - this.cursor) >>> 0;
        if (pending > 0x7fffffff) throw new Error("检测到目标复位，请重新开始采集");
        if (pending > 128) { this.dropped += pending - 128; this.previous = undefined; }
        if (this.clock && hz !== this.clock) throw new Error("采集中时钟频率发生变化，请重新开始");
        if (hz) this.clock = hz;
        for (let i = Math.min(128, pending); i > 0; i--) {
            const seq = (head - i) >>> 0, at = 8 + (seq & 127) * 12;
            const end = data.readUInt32LE(at), cycles = data.readUInt32LE(at + 4);
            if (data.readUInt32LE(at + 8) !== ((seq + 1) >>> 0)) {
                // A writer may have reserved but not yet committed this slot.
                this.cursor = seq;
                return;
            }
            if (!hz || !cycles) { this.invalid++; this.previous = undefined; continue; }
            if (this.elapsed.length >= 50000) throw new Error("单测点已达 5 万条，已保留已有样本");
            this.elapsed.push(cycles * 1e6 / hz);
            const tick = this.point.kind === "function" ? (end - cycles) >>> 0 : end;
            if (this.lastBatch != null && (now - this.lastBatch) * hz / 1000 >= 0x80000000) this.ambiguous = true;
            this.lastBatch = now;
            const delta = this.previous == null ? 0 : (tick - this.previous) >>> 0;
            if (delta >= 0x80000000) this.ambiguous = true;
            if (this.previous != null && !this.ambiguous) this.periods.push(delta * 1e6 / hz);
            if (this.point.kind !== "function") this.ticks.push(this.ticks.length ? this.ticks.at(-1)! + delta : tick);
            this.previous = tick;
        }
        this.cursor = head;
    }
    // Compare HAL completion times only. Never infer a protocol transaction from proximity.
    nextFeedback(rx: TraceSamples) {
        if (!this.clock || this.clock !== rx.clock || !this.ticks.length || !rx.ticks.length ||
            this.dropped || rx.dropped || this.invalid || rx.invalid || this.ambiguous || rx.ambiguous) return;
        const offset = this.ticks[0] + ((rx.ticks[0] - this.ticks[0]) | 0) - rx.ticks[0];
        const gaps: number[] = [];
        let j = 0;
        for (const tx of this.ticks) {
            while (j < rx.ticks.length && rx.ticks[j] + offset < tx) j++;
            if (j === rx.ticks.length) break;
            gaps.push((rx.ticks[j] + offset - tx) * 1e6 / this.clock);
        }
        return stats(gaps);
    }
    report() {
        return { ...this.point, hz: this.clock, dropped: this.dropped, invalid: this.invalid, ambiguousTiming: this.ambiguous,
            durationUs: stats(this.elapsed), periodUs: stats(this.periods) };
    }
}
