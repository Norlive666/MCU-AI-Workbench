import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, feedback, validate } from "../common/wiring";
import { loadWiring, profileEntries, saveWiring, wiringPath } from "../common/wiring-files";

interface Context {
    folder?: vscode.WorkspaceFolder;
    profile?: string;
    session?: string;
    state: { mode: string; result?: unknown };
}
let refresh: (() => void) | undefined;
let current: (() => Context) | undefined;
export function refreshWiring() {
    refresh?.();
}

function location({ folder, profile }: Context) {
    if (!folder) throw new Error("请打开工程目录，多根工作区请先在「切换车辆」中选择工程");
    const root = folder.uri.fsPath;
    if (!profile && fs.readdirSync(root).some((f) => /^(device-diagnostics(?:\.[\p{L}\p{N}_-]+)?|can-diagnostics)\.json$/u.test(f))) throw new Error("请先在「切换车辆」中选择诊断配置");
    return { root, file: wiringPath(root, profile) };
}
export function wiringStatus(session: string, profile?: string) {
    const ctx = current?.();
    if (!ctx || ctx.session !== session || ctx.state.mode !== "live" || !ctx.state.result) throw new Error("请在指定 F5 会话的设备诊断面板开始采样，等待实时反馈");
    if (profile && ctx.profile !== profile) throw new Error("指定的车辆与当前诊断车辆不一致");
    const { file } = location(ctx),
        { graph } = loadWiring(file);
    return { file, profile: ctx.profile, modules: feedback(graph, ctx.state.result, true), wires: graph.wires.map((w) => describe(graph, w)) };
}
export function mountWiring(panel: vscode.WebviewPanel, context: () => Context, show: boolean) {
    const web = panel.webview;
    let lastFile = "",
        lastRevision = "",
        ready = false;
    let watcher: vscode.FileSystemWatcher | undefined;
    function post(body: object) {
        void web.postMessage(body);
    }
    function sync(force = false) {
        if (!ready) return;
        try {
            const ctx = context(),
                { root, file } = location(ctx);
            const changed = lastFile !== file;
            if (!changed && !force) return;
            if (changed) {
                watcher?.dispose();
                watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(ctx.folder!, "**/{hardware-topology*,device-diagnostics*,can-diagnostics}.json"));
                const update = (uri: vscode.Uri) => {
                    if (uri.fsPath !== file && uri.fsPath !== path.join(root, ctx.profile ?? "device-diagnostics.json")) return;
                    try {
                        if (uri.fsPath === file && loadWiring(file).revision === lastRevision) return;
                    } catch {
                        /* send the parse error below */
                    }
                    sync(true);
                };
                watcher.onDidChange(update);
                watcher.onDidCreate(update);
                watcher.onDidDelete(update);
            }
            const snapshot = loadWiring(file);
            lastFile = file;
            lastRevision = snapshot.revision;
            let entries: ReturnType<typeof profileEntries> = [],
                warning = "";
            try {
                entries = profileEntries(root, ctx.profile);
            } catch (error) {
                warning = "诊断配置读取失败 " + String(error);
            }
            post({ type: "wiring.load", ...snapshot, entries, file, warning, show });
            show = false;
        } catch (error) {
            lastFile = "";
            lastRevision = "";
            post({ type: "wiring.error", error: String(error), show, blocked: true });
        }
    }
    current = context;
    refresh = () => sync();
    const listener = web.onDidReceiveMessage(async (message) => {
        if (message?.type === "wiring.pick") {
            try {
                if (!vscode.workspace.isTrusted) throw new Error("请先信任工程再导入线束");
                const picked = await vscode.window.showOpenDialog({
                    title: "导入手机或电脑导出的线束图",
                    filters: { "线束 JSON": ["json"] },
                    canSelectMany: false,
                    openLabel: "选择线束图",
                });
                if (!picked?.length) return;
                const uri = picked[0];
                if ((await vscode.workspace.fs.stat(uri)).size > 4 * 1024 * 1024) throw new Error("请选择 4 MB 以内的线束 JSON");
                const bytes = await vscode.workspace.fs.readFile(uri);
                const graph = validate(JSON.parse(Buffer.from(bytes).toString("utf8").replace(/^\uFEFF/, "")));
                const { file, revision } = message;
                if (file !== lastFile || revision !== lastRevision) throw new Error("当前线束图已变化，请重新导入");
                const choice = await vscode.window.showWarningMessage(
                    `导入 ${graph.modules.length} 个模块、${graph.wires.length} 条线束？`,
                    { modal: true, detail: `将替换当前线束图，可撤销。诊断配置不变。\n${file}` },
                    "导入线束",
                );
                if (choice) post({ type: "wiring.picked", file, revision, graph });
            } catch (e) {
                void vscode.window.showErrorMessage("线束导入失败：" + String(e));
            }
            return;
        }
        if (message?.type === "wiring.ready") {
            ready = true;
            sync(true);
        }
        if (message?.type !== "wiring.save") return;
        try {
            if (!vscode.workspace.isTrusted) throw new Error("请先信任工程再保存线束");
            const { file } = location(context());
            if (!ready || file !== lastFile || file !== message.file) throw new Error("工程或车辆已切换，未保存旧图");
            if (vscode.workspace.textDocuments.some((doc) => doc.uri.fsPath === file && doc.isDirty)) throw new Error("线束 JSON 有未保存的修改，请先保存或撤销");
            lastRevision = saveWiring(file, message.graph, message.revision);
            post({ type: "wiring.saved", file, revision: lastRevision, token: message.token });
        } catch (error) {
            post({ type: "wiring.error", file: message.file, token: message.token, error: String(error) });
        }
    });
    panel.onDidDispose(() => {
        watcher?.dispose();
        listener.dispose();
        if (current === context) {
            refresh = undefined;
            current = undefined;
        }
    });
}
