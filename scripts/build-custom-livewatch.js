// Build a small extension layer over the user's existing custom VSIX. The
// adapter, native helpers, device diagnostics and prior fixes remain intact.
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");
const { translateManifest, translateText } = require("./custom-livewatch-zh");
const root = path.resolve(__dirname, "..");
const workbench = process.argv.includes("--workbench");
const base = path.resolve(process.argv.slice(2).find(arg => arg !== "--workbench") || path.join(root, "../mcu-ai-debug-fix/package/extension"));
const output = path.join(root, workbench ? "workbench-build/extension" : "custom-build/extension");
const identity = JSON.parse(fs.readFileSync(path.join(root, "packages/mcu-debug/package.json"), "utf8"));
const brandText = text => workbench ? text.replaceAll("MCU-AI-Debug", identity.displayName).replaceAll("MCU AI Debug", identity.displayName) : text;

async function build() {
    fs.rmSync(output, { recursive: true, force: true });
    fs.mkdirSync(output, { recursive: true });
    fs.cpSync(base, output, { recursive: true });
    const options = {
        bundle: true, platform: "node", format: "cjs", target: "node22", sourcemap: true,
        external: ["vscode", "./legacy-ai-cli.js"],
        tsconfig: path.join(root, "packages/mcu-debug/tsconfig.unified.json"),
        alias: { "@mcu-debug/shared": path.join(root, "packages/shared/src/index.ts") },
    };
    await esbuild.build({ ...options, entryPoints: [path.join(root, "packages/mcu-debug/src/frontend/unified-livewatch.ts")], outfile: path.join(output, "dist/unified-livewatch.js") });
    await esbuild.build({ ...options, entryPoints: [path.join(root, "packages/mcu-debug/src/frontend/workspace-config.ts")], outfile: path.join(output, "dist/workspace-config.js") });
    fs.copyFileSync(path.join(base, "dist/mcu-ai-debug-cli.js"), path.join(output, "dist/legacy-ai-cli.js"));
    await esbuild.build({ ...options, entryPoints: [path.join(root, "packages/mcu-debug/src/cli/unified-main.ts")], outfile: path.join(output, "dist/mcu-ai-debug-cli.js") });
    const wiringDir = path.join(root, "packages/mcu-debug/src/webviews/wiring");
    const media = path.join(output, "support/device-diagnostics/media");
    const editor = await esbuild.build({ bundle: true, platform: "browser", target: "es2022", format: "iife",
        entryPoints: [path.join(wiringDir, "editor.js")], write: false });
    const panel = path.join(media, "panel.js");
    const panelSource = fs.readFileSync(panel, "utf8");
    const message = 'window.addEventListener("message", ({ data }) => {';
    if (!panelSource.includes(message)) throw new Error("诊断面板消息接口已改变");
    fs.writeFileSync(panel, panelSource.replace(message, message + '\n    if (data.type?.startsWith("wiring.")) return;') +
        "\n" + editor.outputFiles[0].text);
    fs.appendFileSync(path.join(media, "panel.css"), "\n" + fs.readFileSync(path.join(wiringDir, "wiring.css"), "utf8"));
    let extension = fs.readFileSync(path.join(base, "dist/extension.js"), "utf8");
    // The base VSIX owns the diagnostics session and profile picker. Mount the editor in the same panel.
    const wiringHooks = [
        ['f=()=>{o?.postMessage(p())}', 'f=()=>{o?.postMessage(p());o&&require("./unified-livewatch.js").refreshWiring()}'],
        ['hX(),{enableScripts:!0,retainContextWhenHidden:!0});im=n,pX(n)', 'showWiring===true?De.ViewColumn.Active:hX(),{enableScripts:!0,retainContextWhenHidden:!0});n.title="设备诊断与线束图";im=n,pX(n)'],
        ['function bt(T){let x=T.webview;', 'function bt(T,showWiring){require("./unified-livewatch.js").mountWiring(T,()=>({folder:h(),profile:u?.name,session:s?.session?.id,state:p()}),showWiring);let x=T.webview;'],
        ['deviceDiagnostics.open",()=>{if(im)return im.reveal();', 'deviceDiagnostics.open",showWiring=>{if(im){im.reveal();return im.webview.postMessage({type:"wiring.show",show:showWiring===true})}'],
        ['e(n)}),De.commands.registerCommand("mcu-ai-debug.deviceDiagnostics.createProfile"', 'e(n,showWiring===true)}),De.commands.registerCommand("mcu-ai-debug.deviceDiagnostics.createProfile"'],
    ];
    for (const [original, replacement] of wiringHooks) {
        if (extension.split(original).length !== 2) throw new Error("诊断面板挂载接口已改变 " + original);
        extension = extension.replace(original, () => replacement);
    }
    const exported = /activate:\(\)=>Vne,/;
    if (!exported.test(extension)) throw new Error("基础安装包的激活接口与预期不一致");
    extension = extension.replace(exported, "activate:()=>activateUnifiedCustom,")
        .replaceAll('"mcu-debug.liveWatch.focus"', '"mcu-ai-debug.unifiedLiveWatch.focus"');
    const resolve = 'async resolveDebugConfiguration(e,r,n){return this.base.resolveDebugConfiguration(e?.uri.fsPath,r)}';
    const generate = 'async function Ej(){';
    const chooseFolder = 'let e=t.length===1?t[0]:await Ce.window.showWorkspaceFolderPick({placeHolder:"Select the STM32 project folder"});';
    for (const expected of [resolve, generate, chooseFolder])
        if (extension.split(expected).length !== 2) throw new Error("基础安装包的工程配置接口与预期不一致");
    extension = extension.replace(resolve, 'async resolveDebugConfiguration(e,r,n){let h=require("./workspace-config.js");if(!await h.ensureWorkspaceDebugConfiguration(e,r))return;let c=await this.base.resolveDebugConfiguration(e?.uri.fsPath,r);return c?await h.runStm32BuildWithRecovery(e,c):void 0}')
        .replace(generate, 'async function Ej(folder){')
        .replace(chooseFolder, 'let e=folder&&t.find(x=>x.uri.toString()===folder.uri?.toString())||(t.length===1?t[0]:await Ce.window.showWorkspaceFolderPick({placeHolder:"Select the STM32 project folder"}));')
        .replace('e&&await RX(e)', 'e&&(await require("./workspace-config.js").restoreMissingCubeMxFiles(e),await RX(e))');
    if (workbench) {
        const oldId = '"Runzelee.mcu-ai-debug"';
        if (extension.split(oldId).length !== 2) throw new Error("旧扩展自引用数量与预期不一致");
        extension = extension.replace(oldId, JSON.stringify(identity.publisher + "." + identity.name));
    }
    extension += '\nasync function activateUnifiedCustom(context) { const extension = await Vne(context); await require("./unified-livewatch.js").activateUnified(context, extension); return extension; }\n';
    fs.writeFileSync(path.join(output, "dist/extension.js"), brandText(translateText(extension)));
    const pkg = translateManifest(JSON.parse(fs.readFileSync(path.join(base, "package.json"), "utf8")));
    pkg.contributes.views["mcu-ai-debug"] = [
        { type: "webview", id: "mcu-ai-debug.unifiedLiveWatch", name: "Live Watch", contextualTitle: "Live Watch（G：GDB / J：JSON）", icon: "$(pulse)", order: 1 },
        { type: "webview", id: "mcu-ai-debug.features", name: "功能与 AI 工具", order: 2, initialSize: 32 },
    ];
    const commands = [
        ["add", "添加 GDB 变量", "$(add)"],
        ["graph", "打开曲线（G / J 混合）", "$(graph-line)"], ["record", "开始 CSV 录制", "$(record)"],
        ["stop", "停止录制并保存 CSV", "$(debug-stop)"], ["prompt", "复制中文 JSON 固件说明", "$(copy)"],
    ];
    for (const [name, title, icon] of commands) pkg.contributes.commands.push({ command: "mcu-ai-debug.unified." + name, title, category: "MCU AI Debug", icon });
    const removed = command => /(?:toggleBatchEdit|saveSnapshot)$/.test(command);
    pkg.contributes.commands = pkg.contributes.commands.filter(item => !removed(item.command));
    for (const key of Object.keys(pkg.contributes.menus)) pkg.contributes.menus[key] = pkg.contributes.menus[key].filter(item => !removed(item.command ?? ""));
    pkg.contributes.commands.push(
        { command: "mcu-ai-debug.wiring.open", title: "打开线束图与设备诊断", enablement: "isWorkspaceTrusted", category: "MCU AI Debug", icon: "$(circuit-board)" },
        { command: "mcu-ai-debug.features.guide", title: "打开完整中文 AI 使用指南", category: "MCU AI Debug" },
        { command: "mcu-ai-debug.features.copy", title: "复制完整中文 AI 使用说明", category: "MCU AI Debug" },
    );
    pkg.contributes.menus["view/title"] = pkg.contributes.menus["view/title"].filter(item => !/view == (?:mcu-debug\.liveWatch|mcu-ai-debug\.rttLiveWatch)/.test(item.when ?? ""));
    for (const [name] of commands) pkg.contributes.menus["view/title"].push({
        command: "mcu-ai-debug.unified." + name,
        when: "view == mcu-ai-debug.unifiedLiveWatch" + (name === "record" ? " && !mcu-ai-debug:unifiedRecording" : name === "stop" ? " && mcu-ai-debug:unifiedRecording" : ""),
        group: name === "prompt" ? "livewatch" : name === "record" || name === "stop" ? "navigation@2" : name === "add" ? "navigation@1" : "navigation@3",
    });
    pkg.contributes.menus["view/title"].push({ command: "mcu-ai-debug.wiring.open", when: "view == mcu-ai-debug.unifiedLiveWatch && isWorkspaceTrusted", group: "navigation@1" });
    pkg.contributes.menus["view/title"].push({ command: "mcu-ai-debug.deviceDiagnostics.open", when: "view == mcu-ai-debug.unifiedLiveWatch && isWorkspaceTrusted", group: "navigation" });
    for (const items of Object.values(pkg.contributes.menus)) for (const item of items) if (item.when) item.when = item.when.replace(/view == mcu-debug\.liveWatch/g, "view == mcu-ai-debug.unifiedLiveWatch");
    pkg.customBuild = "unified-livewatch-20261203-project-completion";
    if (workbench) {
        for (const key of ["name", "publisher", "displayName", "author", "version", "icon"]) pkg[key] = identity[key];
        for (const key of ["repository", "homepage", "bugs", "qna"]) delete pkg[key];
        pkg.description = "AI 参与的 MCU 调试工作台：指定变量读写、统一 G/J Live Watch、曲线录制、终端打印、故障诊断、CAN 耗时分析与可视化线束设计。";
        pkg.customBuild = "workbench-20261220-wiring-import";
        for (const file of ["workbench-icon.svg", "workbench-icon.png", "workbench-sidebar.svg"])
            fs.copyFileSync(path.join(root, "packages/mcu-debug/images", file), path.join(output, "images", file));
        for (const containers of Object.values(pkg.contributes.viewsContainers)) for (const container of containers) {
            container.title = identity.displayName;
            container.icon = "images/workbench-sidebar.svg";
        }
        pkg.contributes.views["mcu-ai-debug"][0].icon = "images/workbench-sidebar.svg";
        for (const config of [].concat(pkg.contributes.configuration)) config.title = identity.displayName + " 调试设置";
        for (const command of pkg.contributes.commands) command.category = identity.displayName;
        for (const debuggerType of pkg.contributes.debuggers) debuggerType.label = identity.displayName;
    }
    fs.writeFileSync(path.join(output, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
    for (const file of ["AGENT-GUIDE.md", "JSON-WATCH-PROMPT.txt"]) fs.copyFileSync(path.join(root, "packages/mcu-debug/support", file), path.join(output, "support", file));
    fs.writeFileSync(path.join(output, "readme.md"), "# MCU AI Debug\n\n在 VS Code 中执行“Developer: Reload Window（重载窗口）”启用新版。\n\n" + fs.readFileSync(path.join(output, "support/AGENT-GUIDE.md"), "utf8"));
    const changelog = path.join(output, "changelog.md");
    fs.writeFileSync(changelog, "# 0.3.1（2026-12-20）\n\n- 在线束图中导入手机导出的 JSON，确认后替换当前车辆的线束图，可撤销。\n\n# 0.3.0（2026-12-19）\n\n- 新增线束图和设备诊断联动、自定义接口、居中线号与 wiring CLI。\n\n# 0.2.0（2026-12-19）\n\n- 新增 log 终端打印和检索、fault 异常诊断、trace 可撤销插桩与 CAN 分析。\n- 更新侧栏与内置中文 AI 指南。\n\n# 自定义更新：统一 Live Watch（2026-12-03）\n\n- 原构建任务失败后才补全缺失的构建配置、.clangd 和 .gitignore，保留现有文件并只重试一次。\n- Live Watch 仅顶层变量显示 G/J 标识，所有子成员不重复显示。\n- 新工程缺少或写错 GDB 服务器类型时提供中文配置引导，取消时不启动调试；保留已有有效配置。\n- 统一 GDB / JSON 变量面板，以 G / J 区分来源。\n- 支持 G / J 混合曲线与结构体、数组字段选择。\n- 新增 AI 变量读写、曲线编辑与明确列表录制 CLI。\n- 移除批量编辑、快照按钮；录制按钮切换为停止后保存。\n- 新增侧栏功能列表和完整中文 AI 工具指南。\n- 保留既有 GDB、初始化脚本、OpenOCD 默认配置及按失败重试修复。\n\n" + fs.readFileSync(changelog, "utf8"));
    for (const file of ["webview-tree.js", "watch-picker.js", "live-watch-graph.js", "live-watch-graph.html"]) {
        const target = path.join(output, "resources", file);
        let content = translateText(fs.readFileSync(target, "utf8")).replace('<html lang="en">', '<html lang="zh-CN">');
        if (file === "webview-tree.js") content = content.replace('function generateItemContentHtml(item, isTopLevel) {', 'function generateItemContentHtml(item, isTopLevel) {\n    if (!isTopLevel && /^(G|J):/.test(item.id)) item = { ...item, label: item.label.replace(/^\\[[GJ]\\]\\s*/, "") };')
            .replace("if (readOnlyTree) {", 'if (readOnlyTree || item.id.startsWith("J:")) {')
            .replace('batchMode && isTopLevel && item.id !== "dummy-msg"', 'batchMode && isTopLevel && item.id !== "dummy-msg" && !item.id.startsWith("J:")');
        fs.writeFileSync(target, content);
    }
    // Localize the newly built editable tree markup as well as the retained UI.
    const unified = path.join(output, "dist/unified-livewatch.js");
    fs.writeFileSync(unified, translateText(fs.readFileSync(unified, "utf8")));
    if (workbench) {
        for (const file of ["dist/unified-livewatch.js", "dist/mcu-ai-debug-cli.js", "dist/legacy-ai-cli.js", "support/AGENT-GUIDE.md", "support/JSON-WATCH-PROMPT.txt", "readme.md", "changelog.md"])
            fs.writeFileSync(path.join(output, file), brandText(fs.readFileSync(path.join(output, file), "utf8")));
        for (const file of ["AGENT-GUIDE.md", "agent-prompt.txt", "../skills/mcu-ai-debug-fw/SKILL.md"])
            fs.appendFileSync(path.join(output, "support/device-diagnostics", file), "\n线束图与设备诊断共用车辆配置。先运行 mcu-ai-debug wiring list 核对工程，多车时加 --profile 配置文件名。按授权用 wiring add/port/connect/number/bind 编辑并关联设备，用 wiring diagnose --session ID 读取诊断中的状态和线号。保留已有线号，不根据设备离线直接断定线缆断路。完整参数见 support/AGENT-GUIDE.md。\n");
        fs.appendFileSync(path.join(output, "support/skills/mcu-ai-debug-fw/SKILL.md"), "\n## Workbench 0.2.0 中文 CLI 指南\n\n详见 [内置 AI 指南](../../AGENT-GUIDE.md)。使用 log add/watch/read/search 打印和查找日志，fault arm/analyze/can/heartbeat 诊断故障，trace add/can/start/report/remove 测时。写入测点前先用 --dry-run。\n");
        fs.appendFileSync(path.join(output, "readme.md"), "\n## 项目来源与兼容性\n\n由 norlive666 定制，基于 [MCU AI Debug](https://github.com/Runzelee/mcu-ai-debug)；保留原有许可证和上游贡献者说明。\n\n为沿用现有工程，保留 `type: mcu-debug`、`mcu-ai-debug` / `mcu-debug` CLI 与设置标识。安装时请禁用旧版 MCU AI Debug，避免重复注册调试器、命令及视图。\n");
    }
    console.log(output);
}
build().catch(error => { console.error(error); process.exitCode = 1; });
