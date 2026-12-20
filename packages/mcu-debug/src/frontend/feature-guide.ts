import * as vscode from "vscode";
import * as fs from "node:fs";

export function registerFeatureGuide(context: vscode.ExtensionContext): vscode.Disposable[] {
    const guide = vscode.Uri.joinPath(context.extensionUri, "support", "AGENT-GUIDE.md");
    return [
        vscode.commands.registerCommand("mcu-ai-debug.wiring.open", () => vscode.commands.executeCommand("mcu-ai-debug.deviceDiagnostics.open", true)),
        vscode.commands.registerCommand("mcu-ai-debug.features.guide", () => vscode.commands.executeCommand("markdown.showPreview", guide)),
        vscode.commands.registerCommand("mcu-ai-debug.features.copy", async () => {
            await vscode.env.clipboard.writeText(fs.readFileSync(guide.fsPath, "utf8"));
            void vscode.window.showInformationMessage("已复制完整中文 AI 使用说明（含全部工具）");
        }),
        vscode.window.registerWebviewViewProvider("mcu-ai-debug.features", {
            resolveWebviewView(view) {
                view.webview.options = { enableCommandUris: ["mcu-ai-debug.wiring.open", "mcu-ai-debug.features.guide", "mcu-ai-debug.features.copy", "mcu-ai-debug.generateStm32Configuration"] };
                view.webview.html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>body{padding:4px 14px 14px;font:var(--vscode-font-size)/1.55 var(--vscode-font-family);color:var(--vscode-foreground)}h3{font-size:1em;margin:14px 0 4px}ul{padding-left:18px;margin:4px 0}li{margin:4px 0}code{font-size:.95em;overflow-wrap:anywhere}a{color:var(--vscode-textLink-foreground)}p{margin:8px 0}.hint{color:var(--vscode-descriptionForeground)}</style></head><body>
<p><a href="command:mcu-ai-debug.features.guide">打开完整中文指南</a> · <a href="command:mcu-ai-debug.features.copy">复制 AI 使用说明</a></p>
<p><a href="command:mcu-ai-debug.wiring.open">打开线束图与设备诊断</a></p>
<h3>插件功能</h3><ul>
<li>F5 调试与烧录、断点、暂停、继续及复位；先用原配置，构建失败才补全缺失文件并重试一次，探针缺失才切换重试。</li>
<li>统一 Live Watch：<b>[G]</b> GDB 变量读写，<b>[J]</b> RTT / UART JSON 遥测（只读）。</li>
<li>展开结构体和数组；AI 可直接管理 GDB 观察变量。</li>
<li>G / J 混合实时曲线、缩放及暂停显示。</li>
<li>CSV 录制：手选变量或加载 AI 列表；再次点击停止并保存。CLI 也支持 JSONL。</li>
<li>源码打印点、条件变量打印和 GDB / RTT / 串口日志检索。</li>
<li>HardFault 自动取证、CAN 状态与设备心跳检查。</li>
<li>函数和中断耗时、控制周期及 CAN 收发分析。</li>
<li>拖放模块、自定义电源和信号接口、连线编号及设备状态联动。</li>
<li>设备反馈诊断、诊断配置、记录导出和离线报告。</li>
<li>AI 调试面板、共享调试会话、RTT / 串口收发。</li>
<li>STM32 工程配置（含 H723）、内存 / 外设 / RTOS 查看、探针代理。</li></ul>
<p><a href="command:mcu-ai-debug.generateStm32Configuration">为当前工程生成 STM32 配置</a>。新工程需要单独选择芯片、探针和 ELF；已有配置的工程直接按 F5。</p>
<h3>AI 可用工具</h3><ul>
<li><code>sessions --json</code>：查找会话；<code>attach</code>：接入现有调试。</li>
<li><code>var read / write</code>：读取 / 修改指定 GDB 变量，写后读回；J 仅读取缓存。</li>
<li><code>watch list / add / remove</code>：查看、添加、移除观察变量。</li>
<li><code>graph list / set / add / remove / clear / open</code>：编辑 G / J 曲线。</li>
<li><code>record config list / save / delete / load</code>：管理 AI 录制列表。</li>
<li><code>record start / status / stop</code>：按明确列表录制。</li>
<li><code>log add / watch / read / search / list / remove</code> 管理打印和查找日志。</li>
<li><code>fault arm / status / analyze / disarm / can / heartbeat</code> 排查异常。</li>
<li><code>trace add / can / list / remove</code> 预览、插桩和撤销。</li>
<li><code>trace start / status / stop / report</code> 采集与分析耗时。</li>
<li><code>manual run / start / wait / status / stop</code>：人工控制调试交互。</li>
<li><code>wiring list / add / port / connect / number / bind / diagnose / export</code> 设计线束、查看反馈、导出清单。</li>
<li>设备诊断 <code>discover / validate / plan / report</code>。</li>
<li>原生 <code>debug / proxy / serial / rsp-probe</code> 与 GDB / 会话元命令。</li>
<li>旧 MCP 的读取、添加、展开和两种录制工具（默认关闭）。</li></ul>
<p class="hint">命令入口：mcu-ai-debug。在线工具使用 --session ID 选择会话。完整参数、JSON 列表格式、缓存语义和例子见上方指南。</p>
</body></html>`;
            },
        }),
    ];
}
