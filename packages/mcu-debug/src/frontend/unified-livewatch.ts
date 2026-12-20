import { wiringStatus } from "./wiring-host";
export { mountWiring, refreshWiring } from "./wiring-host";
import { SessionTools } from "./session-tools";
import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import { EditableTreeViewProvider, TreeItem, TreeViewProviderDelegate } from "./webview_tree/editable-tree";
import { LiveWatchGrapher } from "./views/live-watch-grapher";
import { registerFeatureGuide } from "./feature-guide";
import { Selector, WatchField, UnifiedRecording, selection, readProfiles, variableName, scalarInput, numericValue } from "../common/unified-watch";

// The installed custom backend also owns device diagnostics and the existing F5
// retry fixes. Keep that backend intact; consume its existing provider contract.
type Legacy = Record<string, any>;
const VIEW = "mcu-ai-debug.unifiedLiveWatch";
const COMMAND = "mcu-ai-debug.unified";

export class UnifiedLiveWatch implements TreeViewProviderDelegate, vscode.Disposable {
    public readonly tree: EditableTreeViewProvider;
    public readonly graph: LiveWatchGrapher;
    private graphFields: WatchField[] = [];
    private recorder?: UnifiedRecording;
    private recordingPending = false;
    private uiFile?: string;
    private disposed = false;
    private tools = new Map<string, SessionTools>();
    private readonly expanded = new Map<string, boolean>();
    private readonly subscriptions: vscode.Disposable[] = [];
    private readonly restore: (() => void)[] = [];
    private readonly gdb: Legacy;
    private readonly json: Legacy;
    private readonly bridge: Legacy;
    private readonly gdbListener = (time: number, data: Record<string, unknown>) => {
        const session = this.gdbSession();
        if (session) this.push(time, "G", session.id, Object.fromEntries(Object.entries(data).map(([expr, value]) => [`G:${session.id}:${expr}`, value])));
    };

    constructor(private readonly context: vscode.ExtensionContext, private readonly extension: Legacy) {
        this.gdb = extension.liveWatchProvider;
        this.json = extension.rttWatchProvider;
        this.bridge = extension.sessionBridge;
        if (!this.gdb || !this.json?.store || !this.bridge) throw new Error("Live Watch 后端未完整初始化，请重载窗口");
        this.tree = new EditableTreeViewProvider(context.extensionUri, this, { copyFirmwarePrompt: true });
        this.graph = new LiveWatchGrapher(context.extensionPath, {
            title: "Live Watch 曲线", viewType: "mcu-ai-debug.unifiedGraph",
            labelForKey: key => this.graphFields.find(f => f.key === key)?.label ?? key,
        });
        this.gdb.setRefreshCallback(() => this.tree.refresh());
        this.gdb.setUpdateItemsCallback((items: TreeItem[]) => this.tree.updateComposite(items.map(item => this.decorate(item, "G"))));
        this.gdb.mcpListeners.push(this.gdbListener);
        const feed = this.json.store.feed.bind(this.json.store);
        this.replace(this.json.store, "feed", (...args: unknown[]) => {
            const frames = feed(...args);
            for (const frame of frames) this.push(frame.timestamp, "J", frame.source.sessionId,
                Object.fromEntries(Object.entries(frame.values).map(([key, value]) => ["J:" + key, value])));
            return frames;
        });
        const refreshJson = this.json.tree.refresh.bind(this.json.tree);
        this.replace(this.json.tree, "refresh", () => { refreshJson(); this.tree.refresh(); });
        const updateJson = this.json.tree.updateComposite.bind(this.json.tree);
        this.replace(this.json.tree, "updateComposite", (items: TreeItem[]) => {
            updateJson(items); this.tree.updateComposite(items.map(item => this.decorate(item, "J")));
        });
        const endSource = this.json.store.endSource.bind(this.json.store);
        this.replace(this.json.store, "endSource", (source: unknown) => {
            endSource(source);
            const disconnected = this.json.store.leaves.filter((node: any) => !this.json.store.isActive(node.sourceId)).map((node: any) => "J:" + node.key);
            this.recorder?.disconnectKeys(disconnected);
        });
        const oldCommand = this.bridge.command.bind(this.bridge);
        this.replace(this.bridge, "command", async (session: vscode.DebugSession | undefined, socket: unknown, owner: AbortSignal, client: AbortSignal, input: string, reply: (data: object) => void) => {
            if (!input.startsWith("!!unified ")) return oldCommand(session, socket, owner, client, input, reply);
            let request: any;
            try {
                request = JSON.parse(input.slice(10));
                if (!request || typeof request.requestId !== "string") throw new Error("缺少 requestId");
                if (owner.aborted || client.aborted || this.disposed) throw new Error("会话已结束");
                let data: unknown;
                if (session && /^(log|fault|trace)\./.test(request.op)) {
                    let tools = this.tools.get(session.id);
                    if (!tools) {
                        tools = new SessionTools(session, socket as any, () => this.isPaused(session),
                            () => this.gdbSession()?.id === session.id ? this.gdb.getLiveSessionId() : undefined);
                        this.tools.set(session.id, tools);
                    }
                    data = await tools.request(request);
                } else data = await this.request(session, request);
                reply({ command: "unified", requestId: request.requestId, ok: true, data });
            } catch (error) { reply({ command: "unified", requestId: request?.requestId, ok: false, error: String(error) }); }
        });
        // Existing toolbar commands are retained as aliases to the unified operations.
        this.replace(extension.liveWatchGrapher, "openGraph", () => this.openGraph());
        for (const provider of [this.gdb, this.json]) {
            this.replace(provider, "startRecording", () => this.startRecordingUI());
            this.replace(provider, "stopRecording", () => this.stopRecording());
        }
        this.replace(this.json, "openGraph", () => this.openGraph());
        const register = (name: string, action: (...args: any[]) => unknown) => this.subscriptions.push(vscode.commands.registerCommand(COMMAND + "." + name, (...args) =>
            Promise.resolve(action(...args)).catch(error => vscode.window.showErrorMessage(String(error)))));
        register("add", () => this.tree.add());
        register("graph", () => this.openGraph());
        register("record", () => this.startRecordingUI());
        register("stop", () => this.stopRecording());
        register("prompt", () => this.onCopyFirmwarePrompt());
        this.subscriptions.push(vscode.window.registerWebviewViewProvider(VIEW, this.tree));
        this.subscriptions.push(vscode.debug.registerDebugAdapterTrackerFactory("mcu-debug", {
            createDebugAdapterTracker: session => ({ onDidSendMessage: message => {
                if (message.type === "event" && message.event === "stopped") setImmediate(() => void this.tools.get(session.id)?.onStop());
            } }),
        }));
        this.subscriptions.push(vscode.debug.onDidTerminateDebugSession(session => {
            this.tools.get(session.id)?.dispose();
            this.tools.delete(session.id);
            this.recorder?.disconnect(session.id);
            if (this.recorder?.fields.some(f => f.sessionId === session.id)) void this.stopRecording().catch(error => vscode.window.showErrorMessage(String(error)));
            this.tree.refresh();
        }));
        const pending = context.workspaceState.get<string>("unified.pendingCsv");
        if (pending && fs.existsSync(pending)) this.uiFile = pending;
        void vscode.commands.executeCommand("setContext", "mcu-ai-debug:unifiedRecording", !!this.uiFile);
    }
    private replace(target: Legacy, key: string, value: any): void {
        const original = target[key]; target[key] = value; this.restore.push(() => { target[key] = original; });
    }
    private gdbSession(): vscode.DebugSession | undefined { return (this.gdb.constructor as unknown as { session?: vscode.DebugSession }).session; }
    private original(item: Pick<TreeItem, "id">): Pick<TreeItem, "id"> { return { id: item.id.slice(2) }; }
    private decorate(item: TreeItem, source: "G" | "J"): TreeItem {
        return { ...item, id: source + ":" + item.id, label: `[${source}] ${item.label}`,
            ...(source === "J" ? { readonly: true, expanded: this.expanded.get(item.id) ?? false } : {}) };
    }
    public async getChildren(element?: TreeItem): Promise<TreeItem[]> {
        if (element) {
            const source = element.id.startsWith("J:") ? "J" : "G";
            return (await (source === "G" ? this.gdb : this.json).getChildren(this.original(element))).filter((item: TreeItem) => item.id !== "dummy-msg").map((item: TreeItem) => this.decorate(item, source));
        }
        const items = (await this.gdb.getChildren()).filter((item: TreeItem) => item.id !== "dummy-msg").map((item: TreeItem) => this.decorate(item, "G"));
        for (const root of this.json.store.roots) for (const watchId of root.children) {
            const watch = this.json.store.nodes.get(watchId);
            if (!watch) continue;
            const nodes = watch.watch === "JSON" ? watch.children.map((id: string) => this.json.store.nodes.get(id)) : [watch];
            for (const node of nodes.filter(Boolean)) {
                const item = this.json.item(node);
                item.contextValue = `${root.label} | ${item.contextValue ?? ""}`;
                items.push(this.decorate(item, "J"));
            }
        }
        return items.length ? items : [{ id: "dummy-msg", label: "添加 GDB 变量，或通过 RTT / UART 接收逐行 JSON。G 表示 GDB，J 表示 JSON。", readonly: true }];
    }
    public async onEditName(item: Pick<TreeItem, "id">, value: string): Promise<void> { if (item.id.startsWith("G:")) await this.gdb.onEditName(this.original(item), value.replace(/^\[G\]\s*/, "")); }
    public async onEditValue(item: Pick<TreeItem, "id">, value: string): Promise<void> { if (item.id.startsWith("G:")) await this.gdb.onEditValue(this.original(item), value); }
    public async onDelete(item: Pick<TreeItem, "id">): Promise<void> { if (item.id.startsWith("G:")) await this.gdb.onDelete(this.original(item)); }
    public async onAdd(value: string): Promise<void> { await this.gdb.onAdd(value); }
    public async onAddMany(value: string): Promise<any> { return this.gdb.onAddMany(value); }
    public async onDeleteMany(items: TreeItem[]): Promise<any> { return this.gdb.onDeleteMany(items.filter(i => i.id.startsWith("G:")).map(i => this.original(i))); }
    public async onMoveUp(item: Pick<TreeItem, "id">): Promise<void> { if (item.id.startsWith("G:")) await this.gdb.onMoveUp(this.original(item)); }
    public async onMoveDown(item: Pick<TreeItem, "id">): Promise<void> { if (item.id.startsWith("G:")) await this.gdb.onMoveDown(this.original(item)); }
    public async onSetFormat(item: Pick<TreeItem, "id">, format: string): Promise<void> { if (item.id.startsWith("G:")) await this.gdb.onSetFormat(this.original(item), format); }
    public async onSetExpanded(item: Pick<TreeItem, "id">, expanded: boolean): Promise<void> {
        if (item.id.startsWith("J:")) this.expanded.set(item.id.slice(2), expanded);
        else await this.gdb.onSetExpanded(this.original(item), expanded);
    }
    public async onCopyFirmwarePrompt(): Promise<void> {
        const text = fs.readFileSync(path.join(this.context.extensionPath, "support/JSON-WATCH-PROMPT.txt"), "utf8");
        await vscode.env.clipboard.writeText(text);
        void vscode.window.showInformationMessage("已复制中文 JSON 遥测输出说明");
    }
    private field(item: TreeItem): WatchField | undefined {
        if (item.id.startsWith("J:")) {
            const node = this.json.store.nodes.get(item.id.slice(2));
            if (!node?.key) return;
            const source = this.json.store.source(node.sourceId);
            const transport = source.transport ?? "RTT", endpoint = transport === "UART" ? source.port ?? source.label : String(source.channel ?? 0);
            return { key: "J:" + node.key, label: `[J] ${node.watch}${node.path.map((p: string) => /^\d+$/.test(p) ? `[${p}]` : `.${p}`).join("")} (${transport} ${endpoint}; ${source.sessionName})`,
                selector: { source: "J", watch: node.watch, path: [...node.path], transport, endpoint }, sessionId: source.sessionId,
                value: node.scalar, sampledAt: this.json.store.sampledAt(node.sourceId), active: this.json.store.isActive(node.sourceId) };
        }
        const node = this.gdb.findNodeById(this.gdb.rootNode, item.id.slice(2)), session = this.gdbSession();
        if (!node || !session || node.isComposite()) return;
        const expression = node.getExpr();
        return { key: `G:${session.id}:${expression}`, label: `[G] ${expression}`, selector: { source: "G", expression }, sessionId: session.id,
            value: node.getDisplayValue(), sampledAt: this.gdb.lastSampleAt, active: !!this.gdb.getLiveSessionId() && !!node.gdbVarName };
    }
    public async fields(): Promise<WatchField[]> {
        const result: WatchField[] = [];
        const walk = (node: Legacy) => {
            if (node.isDummyNode()) return;
            const children = node.getChildren();
            if (node !== this.gdb.rootNode && !node.isComposite() && !children.length) {
                const field = this.field({ id: "G:" + node.id, label: node.getName() }); if (field) result.push(field);
            }
            for (const child of children) walk(child);
        };
        walk(this.gdb.rootNode);
        for (const node of this.json.store.leaves) {
            const field = this.field(this.decorate(this.json.item(node), "J")); if (field) result.push(field);
        }
        return [...new Map(result.map(field => [field.key, field])).values()];
    }
    private cwd(session?: vscode.DebugSession): string {
        const folder = session?.workspaceFolder ?? vscode.workspace.workspaceFolders?.[0];
        if (!folder) throw new Error("请先打开工程目录");
        return folder.uri.fsPath;
    }
    private async resolve(variables: Selector[], session?: vscode.DebugSession): Promise<WatchField[]> {
        for (const item of variables) if (item.source === "G") {
            const active = this.gdbSession();
            if (!active || (session && active.id !== session.id)) throw new Error("所选会话不是当前 GDB Live Watch 会话");
            this.gdb.assertPanelSession(active.id);
            await this.gdb.onAddMany(item.expression);
        }
        if (variables.some(v => v.source === "G")) await this.gdb.refresh();
        const available = await this.fields();
        return variables.map(item => {
            const candidates = available.filter(field => (!session || field.sessionId === session.id) && (item.source === "G"
                ? field.selector.source === "G" && field.selector.expression === item.expression
                : field.selector.source === "J" && (item.key ? field.key === "J:" + item.key :
                    field.selector.watch === item.watch && JSON.stringify(field.selector.path) === JSON.stringify(item.path)
                    && (!item.transport || field.selector.transport === item.transport) && (item.endpoint === undefined || field.selector.endpoint === item.endpoint))));
            if (candidates.length !== 1) throw new Error(`变量${candidates.length ? "存在多个匹配，请指定传输端点" : "不可用，请先接收或展开该变量"}：${JSON.stringify(item)}`);
            if (!candidates[0].active) throw new Error(`变量已断开：${candidates[0].label}`);
            return candidates[0];
        }).filter((field, index, all) => all.findIndex(f => f.key === field.key) === index);
    }
    private async pick(title: string, previous: string[] = []): Promise<WatchField[] | undefined> {
        const roots = await this.getChildren();
        if (roots[0]?.id === "dummy-msg") throw new Error("暂无变量，请添加 GDB 变量或接收 JSON 数据");
        const panel = vscode.window.createWebviewPanel("mcu-ai-debug.unifiedPicker", title, vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [this.context.extensionUri] });
        const resource = (file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "resources", file));
        const nonce = randomBytes(16).toString("hex");
        panel.webview.html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}'"><link rel="stylesheet" href="${resource("watch-picker.css")}"><main><p>展开结构体或数组，勾选字段。勾选父项会包括其所有子字段。G：GDB；J：JSON。</p><ul id="variables"></ul><p id="status" role="status"></p></main><footer><button id="accept">确定</button><button id="cancel">取消</button></footer><script nonce="${nonce}" src="${resource("watch-picker.js")}"></script></html>`;
        const known = new Map<string, TreeItem>();
        const childrenForPicker = async (item: TreeItem): Promise<TreeItem[]> => {
            const node = item.id.startsWith("G:") ? this.gdb.findNodeById(this.gdb.rootNode, item.id.slice(2)) : undefined;
            const expanded = node?.expanded;
            if (node) node.expanded = true;
            try { return await this.getChildren(item); }
            finally { if (node) node.expanded = expanded; }
        };
        const describe = (items: TreeItem[]) => items.map(item => {
            known.set(item.id, item); const field = this.field(item);
            return { id: item.id, label: item.label, group: !!item.hasChildren, picked: !!field && previous.includes(field.key), description: field?.label ?? "" };
        });
        return new Promise(resolve => {
            let finished = false;
            const finish = (fields?: WatchField[]) => { if (!finished) { finished = true; resolve(fields); panel.dispose(); } };
            panel.onDidDispose(() => finish());
            panel.webview.onDidReceiveMessage(async message => {
                try {
                    if (message.type === "ready") await panel.webview.postMessage({ type: "show", roots: describe(roots), selectAll: false, accept: "使用所选变量" });
                    else if (message.type === "cancel") finish();
                    else if (message.type === "expand") {
                        const item = known.get(message.id); if (!item) throw new Error("变量已失效");
                        await panel.webview.postMessage({ type: "children", id: item.id, items: describe(await childrenForPicker(item)) });
                    } else if (message.type === "accept") {
                        const changes = new Map<string, boolean>(message.changes);
                        const fields = new Map((await this.fields()).filter(f => previous.includes(f.key)).map(f => [f.key, f]));
                        let visited = 0;
                        const walk = async (item: TreeItem, selected: boolean, depth = 0): Promise<void> => {
                            if (++visited > 4096 || depth > 16) throw new Error("变量树过大，请缩小选择范围");
                            if (item.hasChildren) {
                                for (const child of await childrenForPicker(item)) await walk(child, selected, depth + 1);
                            } else {
                                const field = this.field(item);
                                if (field) { if (selected) fields.set(field.key, field); else fields.delete(field.key); }
                            }
                        };
                        for (const [id, checked] of changes) {
                            const item = known.get(id); if (!item) throw new Error("所选变量已失效");
                            await walk(item, checked);
                        }
                        if (!fields.size) throw new Error("请至少选择一个叶子变量");
                        finish([...fields.values()]);
                    }
                } catch (error) { await panel.webview.postMessage({ type: "error", id: message.type === "expand" ? message.id : undefined, message: String(error) }); }
            });
        });
    }
    public async openGraph(): Promise<void> {
        const fields = await this.pick("Live Watch：选择曲线变量", this.graphFields.map(f => f.key));
        if (fields) await this.setGraph(fields);
    }
    private async setGraph(fields: WatchField[]): Promise<void> {
        this.graphFields = fields;
        this.graph.configure(fields.map(f => f.key));
    }
    private push(timestamp: number, source: "G" | "J", sessionId: string, values: Record<string, unknown>): void {
        this.graph.pushData(timestamp, Object.fromEntries(Object.entries(values).map(([key, value]) => [key, numericValue(value)])));
        this.recorder?.record(timestamp, source, sessionId, values);
    }
    public async startRecordingUI(): Promise<void> {
        if (this.uiFile && !this.recorder) { await this.saveUIRecording(); return; }
        if (this.recorder || this.recordingPending) throw new Error("正在录制，请先停止当前录制");
        const mode = await vscode.window.showQuickPick([{ label: "手动选择变量", mode: "manual" }, { label: "加载 AI 配置的读取列表", mode: "profile" }], { title: "CSV 录制：选择变量来源" });
        if (!mode) return;
        let fields: WatchField[] | undefined;
        if (mode.mode === "manual") fields = await this.pick("CSV：选择要记录的变量");
        else {
            const profiles = readProfiles(this.cwd()).profiles;
            const name = await vscode.window.showQuickPick(Object.keys(profiles), { title: "选择 AI 录制配置（仅记录配置列出的变量）" });
            if (!name) { if (!Object.keys(profiles).length) void vscode.window.showInformationMessage("尚无 AI 配置，可使用 record config save 创建"); return; }
            fields = await this.resolve(profiles[name].variables, this.gdbSession() ?? vscode.debug.activeDebugSession);
        }
        if (!fields) return;
        const folder = vscode.Uri.joinPath(this.context.storageUri ?? this.context.globalStorageUri, "livewatch-recordings").fsPath;
        fs.mkdirSync(folder, { recursive: true });
        const file = path.join(folder, `livewatch-${Date.now()}-${randomBytes(4).toString("hex")}.csv`);
        await this.startRecording(file, fields);
        this.uiFile = file;
        await this.context.workspaceState.update("unified.pendingCsv", file);
    }
    public async startRecording(file: string, fields: WatchField[]): Promise<void> {
        if (this.recorder || this.recordingPending || this.uiFile) throw new Error("已有录制或尚未保存的 CSV，请先停止并保存");
        if (!fields.length || fields.some(f => !f.active)) throw new Error("录制列表为空或包含已断开的变量");
        this.recordingPending = true;
        try {
            const recorder = new UnifiedRecording(file, fields.map(f => ({ ...f })), error => {
                if (this.recorder === recorder) this.recorder = undefined;
                void vscode.commands.executeCommand("setContext", "mcu-ai-debug:unifiedRecording", !!this.uiFile);
                void vscode.window.showErrorMessage(`CSV 录制失败：${error.message}`);
            });
            this.recorder = recorder;
            await recorder.ready;
            if (this.disposed || this.recorder !== recorder) { await recorder.stop(); throw new Error("录制启动已取消"); }
            await vscode.commands.executeCommand("setContext", "mcu-ai-debug:unifiedRecording", true);
        } finally { this.recordingPending = false; }
    }
    public async stopRecording(): Promise<void> {
        const recorder = this.recorder; this.recorder = undefined;
        await recorder?.stop();
        if (this.uiFile && !this.disposed) await this.saveUIRecording();
        await vscode.commands.executeCommand("setContext", "mcu-ai-debug:unifiedRecording", !!this.uiFile && !this.disposed);
    }
    private async saveUIRecording(): Promise<void> {
        const file = this.uiFile; if (!file) return;
        const uri = await vscode.window.showSaveDialog({ title: "停止录制并保存 CSV", defaultUri: vscode.Uri.file(path.join(this.cwd(), path.basename(file))), filters: { CSV: ["csv"] }, saveLabel: "保存录制" });
        if (!uri) { void vscode.window.showInformationMessage("录制已停止，CSV 已暂存；再次点击录制按钮可继续保存。"); return; }
        await vscode.workspace.fs.copy(vscode.Uri.file(file), uri, { overwrite: true });
        if (uri.fsPath !== file) fs.rmSync(file, { force: true });
        this.uiFile = undefined;
        await this.context.workspaceState.update("unified.pendingCsv", undefined);
        await vscode.commands.executeCommand("setContext", "mcu-ai-debug:unifiedRecording", false);
        void vscode.window.showInformationMessage(`CSV 已保存：${uri.fsPath}`);
    }
    public async request(session: vscode.DebugSession | undefined, request: any): Promise<unknown> {
        if (!session) throw new Error("请通过 --session 指定正在运行的 F5 会话");
        switch (request.op) {
            case "wiring.diagnose": return wiringStatus(session.id, request.profile);
            case "watch.list": return { variables: (await this.fields()).filter(f => f.sessionId === session.id) };
            case "watch.add":
            case "watch.remove": {
                this.gdb.assertPanelSession(session.id);
                const result = [];
                for (const expression of request.expressions ?? []) result.push(await this.gdb.changePanelExpression(session.id, request.op.split(".")[1], variableName(expression.replace(/^G:/, ""))));
                this.tree.refresh(); return result;
            }
            case "var.read":
            case "var.write": {
                const inputs = selection(request.variables);
                if (request.op === "var.write" && (inputs.length !== 1 || inputs[0].source !== "G")) throw new Error("仅支持修改一个 GDB 变量；JSON 遥测为只读");
                const values = [];
                for (const item of inputs) {
                    if (item.source === "J") { const [field] = await this.resolve([item], session); values.push(field); continue; }
                    const expression = variableName(item.expression);
                    const live = this.gdbSession()?.id === session.id ? this.gdb.getLiveSessionId() : undefined;
                    if (!live && !this.isPaused(session)) throw new Error("该会话未启用 GDB Live Watch，请启用或手动暂停后重试");
                    const read = async () => {
                        const result = await session.customRequest(live ? "evaluateLive" : "evaluate", {
                            expression, context: "watch", ...(live ? { command: "evaluateLive", sessionId: live } : {}) });
                        if (!result || typeof result.result !== "string" || !result.result || /^<.*>$/.test(result.result))
                            throw new Error(`变量读取失败：${expression} ${result?.result ?? "调试器未返回数值"}`);
                        return result;
                    };
                    const before = await read();
                    if (request.op === "var.write") {
                        const value = scalarInput(request.value);
                        if (before.variablesReference || before.variableObject?.variablesReference) throw new Error("请选择具体叶子成员，不能整体写入结构体或数组");
                        if (before.variableObject?.presentationHint?.attributes?.includes("readOnly")) throw new Error("指定变量为只读");
                        await session.customRequest(live ? "setExpressionLive" : "setExpression", {
                            expression, value, ...(live ? { command: "setExpressionLive", sessionId: live } : {}) });
                        values.push({ source: "G", expression, before: before.result ?? before.variableObject?.value, ...(await read()) });
                    } else values.push({ source: "G", expression, ...before });
                }
                return { sessionId: session.id, variables: values };
            }
            case "graph.list": return this.graphFields.filter(f => f.sessionId === session.id);
            case "graph.set":
            case "graph.add":
            case "graph.remove": {
                const variables = selection(request.variables);
                const wanted = request.op === "graph.remove" ? this.graphFields.filter(f => f.sessionId === session.id && variables.some(v =>
                    JSON.stringify(v) === JSON.stringify(f.selector) || v.source === "J" && v.key && f.key === "J:" + v.key)) : await this.resolve(variables, session);
                const fields = request.op === "graph.set" ? [...this.graphFields.filter(f => f.sessionId !== session.id), ...wanted] : request.op === "graph.add" ?
                    [...new Map([...this.graphFields, ...wanted].map(f => [f.key, f])).values()] : this.graphFields.filter(f => !wanted.some(w => w.key === f.key));
                await this.setGraph(fields); return fields;
            }
            case "graph.clear": await this.setGraph(this.graphFields.filter(f => f.sessionId !== session.id)); return [];
            case "graph.open": this.graph.configure(this.graphFields.map(f => f.key)); return this.graphFields;
            case "record.start": {
                const variables = request.profile ? readProfiles(this.cwd(session)).profiles[request.profile]?.variables : selection(request.variables);
                if (!variables) throw new Error("找不到指定的 AI 录制配置");
                if (typeof request.file !== "string" || !request.file) throw new Error("必须指定 CSV 文件路径");
                await this.startRecording(path.resolve(this.cwd(session), request.file), await this.resolve(variables, session));
                return this.recordStatus();
            }
            case "record.stop":
            case "record.status":
                if (this.recorder && !this.recorder.fields.some(f => f.sessionId === session.id)) throw new Error("当前录制属于其他会话");
                if (request.op === "record.stop") await this.stopRecording();
                return this.recordStatus();
            case "record.config.load": {
                const profile = readProfiles(this.cwd(session)).profiles[request.name];
                if (!profile) throw new Error("找不到指定的 AI 录制配置");
                return { variables: await this.resolve(profile.variables, session) };
            }
            default: throw new Error(`未知工具：${request.op}`);
        }
    }
    private isPaused(session: vscode.DebugSession): boolean {
        return [...this.bridge.bindings.values()].some((binding: any) => binding.session.id === session.id && binding.socket.record.status === "paused");
    }
    public recordStatus(): object { return { recording: !!this.recorder, file: this.recorder?.file ?? this.uiFile, pendingSave: !!this.uiFile && !this.recorder, variables: this.recorder?.fields ?? [] }; }
    public dispose(): void {
        this.disposed = true;
        for (const tools of this.tools.values()) tools.dispose();
        this.tools.clear();
        const index = this.gdb.mcpListeners.indexOf(this.gdbListener); if (index >= 0) this.gdb.mcpListeners.splice(index, 1);
        this.restore.reverse().forEach(restore => restore());
        this.subscriptions.forEach(subscription => subscription.dispose()); this.graph.dispose();
        void this.stopRecording().catch(() => {});
    }
}
export async function activateUnified(context: vscode.ExtensionContext, extension: Legacy): Promise<UnifiedLiveWatch> {
    const unified = new UnifiedLiveWatch(context, extension);
    context.subscriptions.push(unified, ...registerFeatureGuide(context));
    extension.unifiedLiveWatch = unified;
    return unified;
}
