const descriptions = {
    sessionMode: "AI 调试面板的会话模式：current 跟随当前 F5；independent 创建独立调试会话。",
    enableTelemetry: "允许发送匿名使用统计。", dbgServerLogfile: "将 GDB 服务器输出写入指定日志文件。",
    armToolchainPath: "ARM GCC 工具链目录。", linux: "Linux 系统专用配置。", osx: "macOS 系统专用配置。", windows: "Windows 系统专用配置。",
    gdbPath: "GDB 可执行文件路径；显式指定时优先使用。Fedora 可使用支持 ARM 的系统 GDB。",
    objdumpPath: "objdump 可执行文件路径。", jlinkGDBServerPath: "J-Link GDB Server 可执行文件路径。",
    openocdPath: "OpenOCD 可执行文件路径。", pyocdPath: "pyOCD 可执行文件路径。", stlinkPath: "ST-LINK GDB Server 可执行文件路径。",
    stutilPath: "st-util 可执行文件路径。", PEGDBServerPath: "P&E GDB Server 可执行文件路径。",
    enableMcp: "启用已弃用的旧 MCP 接口。新 AI 工作流建议使用内置 CLI。默认关闭。",
    mcpRequireManualRecording: "旧 MCP 录制要求人工点击开始和停止。", mcpRecordingMaxDuration: "旧 MCP 自动录制的最长时间（毫秒）。",
    mcpManualRecordingMaxDuration: "旧 MCP 人工录制的最长时间（毫秒）。", mcpPreferredPort: "旧 MCP 首选监听端口。", mcpPortSearchRange: "首选端口被占用时搜索的端口范围。",
    servertype: "GDB 服务器类型。支持 OpenOCD、J-Link、ST-LINK、st-util、pyOCD、probe-rs、P&E、QEMU、BMP 和外部服务器；默认从 PATH 查找，可用 serverpath 指定路径。",
    cwd: "调试命令的工作目录。", debuggerArgs: "附加到 GDB 命令行的参数。",
    preLaunchCommands: "启动调试前执行的 GDB 命令。", postLaunchCommands: "启动调试后执行的 GDB 命令。",
    preAttachCommands: "附加到目标前执行的 GDB 命令。", postAttachCommands: "附加到目标后执行的 GDB 命令。",
    preResetCommands: "复位目标前执行的 GDB 命令。", postResetCommands: "复位目标后执行的 GDB 命令。",
    postRestartCommands: "旧版重启后命令，请优先使用 postResetCommands。",
    overrideLaunchCommands: "替换默认启动命令；使用空数组表示不执行默认启动命令。",
    overrideAttachCommands: "替换默认附加命令。", overrideRestartCommands: "旧版重启命令覆盖项，请优先使用 overrideResetCommands。",
    overrideResetCommands: "替换默认复位命令。", postStartSessionCommands: "调试会话启动完成后执行的 GDB 命令。",
    postResetSessionCommands: "复位会话完成后执行的 GDB 命令。", postRestartSessionCommands: "旧版重启会话后命令，请使用 postResetSessionCommands。",
    overridePreEndSessionCommands: "替换会话结束前的命令。", overrideGDBServerStartedRegex: "匹配服务器输出、判断服务器已就绪的正则表达式。",
    cpu: "QEMU 模拟的 CPU 类型。", machine: "QEMU 模拟的机器或开发板类型。", device: "芯片型号或服务器使用的设备标识。",
    rtos: "RTOS 任务调试支持。具体可用值由服务器决定。", toolchainPrefix: "工具链程序名前缀，默认 arm-none-eabi。",
    serverpath: "GDB 服务器可执行文件路径。", serverArgs: "附加到 GDB 服务器命令行的参数。",
    executable: "用于调试及默认加载的固件 ELF 文件。", env: "调试工具的附加环境变量。", envFile: "从文件加载环境变量。",
    loadFiles: "需要加载到目标的程序文件列表；可与调试符号文件分开指定。", symbolFiles: "调试符号文件及其地址或节偏移。",
    file: "文件路径。", offset: "加载偏移量。", textaddress: "代码段加载地址。", name: "名称。", address: "目标内存地址；RTT 可使用 auto 自动查找控制块。",
    gdbInterruptMode: "GDB 暂停目标时使用的中断方式。", gdbTarget: "外部 GDB 服务器地址（主机:端口）或串口设备。",
    runToMain: "旧版运行到 main 的选项，请使用 runToEntryPoint。", breakAfterReset: "复位后保持目标暂停。", runToEntryPoint: "启动后运行并停在指定入口函数，例如 main。",
    numberOfProcessors: "目标处理器或核心数量。", targetProcessor: "本会话使用的处理器编号，从 0 开始。",
    hardwareBreakpoints: "硬件断点的使用策略和数量限制。", hardwareWatchpoints: "硬件数据观察点的使用策略和数量限制。", require: "要求使用硬件资源。", limit: "允许使用的最大数量。",
    liveWatch: "GDB Live Watch 配置。在统一面板中以 G 标识显示。", enabled: "启用此功能。", samplesPerSecond: "每秒采样次数；运行中读取能力取决于目标和调试后端。",
    chainedConfigurations: "关联多个调试配置的启动和生命周期设置。", detached: "使用独立服务器。", lifecycleManagedByParent: "由父调试会话管理子会话的生命周期。",
    waitOnEvent: "等待指定事件后再启动子会话。", delayMs: "启动延迟（毫秒）。", overrides: "覆盖关联配置中的指定字段。", inherits: "从父会话继承的字段列表。", folder: "关联调试配置所属的工作区目录。",
    graphConfig: "传统 SWO 数据曲线配置。统一 G / J 曲线可直接从 Live Watch 工具栏或 AI CLI 配置。",
    annotate: "在曲线中显示注释。", label: "界面显示名称。", maximum: "数值轴最大值。", minimum: "数值轴最小值。", plots: "要绘制的数据序列。",
    graphId: "曲线数据源标识。", timespan: "显示的时间窗口（秒）。", xGraphId: "X 轴数据源标识。", xMaximum: "X 轴最大值。", xMinimum: "X 轴最小值。",
    yGraphId: "Y 轴数据源标识。", yMaximum: "Y 轴最大值。", yMinimum: "Y 轴最小值。",
    routeGdbServerOutputToDebugConsole: "同时将 GDB 服务器输出显示在调试控制台。", debugFlags: "调试插件自身所用的详细日志选项。",
    gdbTraces: "记录主 GDB 会话的原始协议。", liveGdbTraces: "记录实时监视 GDB 会话的原始协议。", vscodeRequests: "记录 VS Code 与调试适配器之间的请求。",
    gdbTracesParsed: "显示已解析的 GDB 协议数据。", timestamps: "在日志中附加时间戳。", debugDisassembly: "记录反汇编调试日志。", pathResolution: "记录源文件路径解析日志。", disableGdbTimeouts: "关闭 GDB 请求超时，主要用于调试插件自身。",
    svdFile: "外设寄存器描述 SVD 文件路径。", svdPath: "查找 SVD 文件的目录。", cliOptions: "命令行调试的附加选项。", logFile: "日志文件路径。",
    hostConfig: "通过 Probe Agent 使用另一台机器或宿主机上的探针。", type: "类型；具体可选值见枚举。", ssh: "SSH 连接配置。", host: "目标主机地址。",
    proxyPort: "Probe Agent 监听端口。", token: "Probe Agent 身份验证令牌，可通过环境变量提供。", serverPath: "探针主机上的服务器程序路径。", proxy: "Probe Agent 连接配置。",
    port: "端口或通道编号；具体范围见字段限制。", syncFiles: "从工程机器同步到探针主机的文件列表。", local: "工程机器上的文件路径。", remote: "探针主机上的文件路径。", ports: "端口或通道编号列表。",
    path: "文件或设备路径。", match: "串口设备匹配条件。", serial: "串口设备或串口连接配置。", vid: "USB 厂商 ID。", pid: "USB 产品 ID。",
    baud_rate: "串口波特率。", data_bits: "串口数据位。", stop_bits: "串口停止位。", parity: "串口校验方式。", flow_control: "串口流控方式。", log_file: "串口日志文件。", input_mode: "串口输入模式。",
    rttConfig: "RTT 配置，支持服务器原生模式和 GDB 内存读写模式。逐行 JSON 数据会以 J 标识进入统一 Live Watch。",
    searchSize: "搜索 RTT 控制块的字节范围。", searchId: "RTT 控制块的识别字符串，默认 SEGGER RTT。", useBuiltinRTT: "通过 GDB 内存读写实现内置 RTT，支持多通道。",
    hostName: "连接主机名。", tcpPort: "TCP 监听端口；留空自动选择。", pre_decoder: "数据进入解码器前使用的外部预处理程序。", channels: "应用预处理的 RTT 通道列表；不指定表示全部通道。",
    program: "外部预处理程序路径。", args: "程序参数列表。", polling_interval: "RTT 轮询间隔（毫秒）；过低可能影响探针稳定性。", rtt_start_retry: "重试启动服务器 RTT 的间隔（毫秒）。", clearSearch: "搜索到 RTT 控制块后清除搜索字符串。",
    decoders: "通道解码器列表。", prompt: "终端输入提示符。", noprompt: "不显示终端输入提示符。", noclear: "重新连接时保留原来的终端内容。", logfile: "保存原始数据的日志文件。", timestamp: "为输出添加时间戳。",
    encoding: "二进制数据的数值解码格式。", iencoding: "输入文字的编码。", scale: "解码后的数值倍率。", inputmode: "终端输入模式。", decoder: "自定义解码器模块路径。",
    swoConfig: "ITM / SWO 跟踪和解码配置，需要目标、探针和接线共同支持。", cpuFrequency: "CPU 时钟频率（Hz）。", source: "SWO 数据来源：探针、套接字、串口或文件。", swoPath: "SWO 文件或串口设备路径。", swoPort: "SWO 套接字端口。", showOnStartup: "调试启动时显示该通道。",
    swoFrequency: "SWO 时钟频率（Hz）。", swoEncoding: "SWO 线路编码方式。", ipAddress: "探针或服务器的 IP 地址。", serialNumber: "指定探针的 USB 序列号。", interface: "调试接口，例如 SWD 或 JTAG。", jlinkscript: "J-Link 初始化脚本路径。",
    openOCDLaunchCommands: "加载配置文件后传给 OpenOCD 的命令（-c 参数）。",
    openOCDAutoProbe: "首次使用原配置；只有明确未找到探针时，临时切换 ST-LINK / CMSIS-DAP 重试一次。不修改配置文件。设为 false 可关闭。",
    openOCDPreConfigLaunchCommands: "加载配置文件前传给 OpenOCD 的命令（-c 参数）。", configFiles: "OpenOCD / P&E 配置文件列表，按顺序加载。", searchDir: "OpenOCD 配置和脚本搜索目录（-s 参数）。",
    v1: "启用第一代 ST-LINK 的兼容支持。", stm32cubeprogrammer: "STM32CubeProgrammer 的程序目录。", targetId: "目标设备标识。", boardId: "开发板标识。", cmsisPack: "CMSIS Pack 路径或名称。", BMPGDBSerialPort: "Black Magic Probe 的 GDB 串口。", powerOverBMP: "通过 Black Magic Probe 向目标供电。", configurationSnippets: "调试配置示例。",
};
const titles = {
    "Deposit provisioning results to file": "将预配置结果保存到文件", "Add UART": "添加串口", "Clear Terminal": "清空终端",
    "Reset device": "复位设备", "Pause All Debug Sessions": "暂停全部调试会话", "Resume All Debug Sessions": "继续全部调试会话",
    "Disable Hex mode": "关闭十六进制显示", "Enable Hex mode": "启用十六进制显示", "Remove expression": "删除表达式", "List Available Serial Ports": "列出可用串口",
    "Edit expression": "编辑表达式", "Move expression up": "上移表达式", "Move expression down": "下移表达式", "Add to Live Watch": "添加到 Live Watch",
    "Start Debug Session from AI Cockpit": "从 AI 调试面板启动会话", "View Memory": "查看内存", "View Memory (Legacy)": "查看内存（旧版）",
    "Toggle hex display in Variables window": "切换变量窗口的十六进制显示", "Add expression to Live Watch window": "添加 GDB 变量", "Install CLI Tools": "安装 CLI 工具",
    "Generate STM32 Project Configuration": "生成 STM32 工程配置", "Check Proxy Extension": "检查代理扩展", "Show Probe Agent Status": "查看探针代理状态",
    "Toggle Live Watch Batch Edit": "批量编辑变量", "Save Snapshot": "保存快照", "Start Recording": "开始 CSV 录制", "Stop Recording": "停止录制",
    "Open Live Graph": "打开统一曲线", "Open Real-Time Graph": "打开统一曲线", "Generate MCP Configuration for AI Agents (Deprecated)": "生成 AI MCP 配置（已弃用）",
    "Select Debug Session": "选择调试会话", "Disconnect from Shared Session": "断开共享会话", "Clear JSON Samples": "清空 JSON 样本", "Copy Firmware Prompt": "复制中文固件输出说明",
};
function translateManifest(pkg) {
    const missing = new Set();
    function visit(value, key = "") {
        if (Array.isArray(value)) { value.forEach(item => visit(item, key)); return; }
        if (!value || typeof value !== "object") return;
        for (const property of ["description", "markdownDescription"]) if (typeof value[property] === "string" && !/[\u4e00-\u9fff]/.test(value[property])) {
            const name = key.split(".").pop();
            if (!descriptions[name]) missing.add(name);
            else value[property] = descriptions[name];
        }
        if (Array.isArray(value.enumDescriptions)) value.enumDescriptions = value.enumDescriptions.map((text, index) => /[\u4e00-\u9fff]/.test(text) ? text : value.enum?.[index] === "current" ? "共享当前窗口的 F5 调试会话，不另启 GDB 或调试服务器。" : value.enum?.[index] === "independent" ? "启动独立调试会话。" : `选择 ${value.enum?.[index] ?? index}。`);
        if (Array.isArray(value.markdownEnumDescriptions)) value.markdownEnumDescriptions = value.markdownEnumDescriptions.map((text, index) => /[\u4e00-\u9fff]/.test(text) ? text : `选择 ${value.enum?.[index] ?? index}。`);
        for (const [name, child] of Object.entries(value)) visit(child, ["properties", "items", "additionalProperties", "allOf", "oneOf", "anyOf"].includes(name) ? key : name);
    }
    visit(pkg.contributes);
    if (missing.size) throw new Error("尚未翻译的说明：" + [...missing].join(", "));
    for (const command of pkg.contributes.commands) command.title = titles[command.title] ?? command.title;
    for (const config of [].concat(pkg.contributes.configuration)) config.title = "MCU AI Debug 调试设置";
    pkg.displayName = "MCU AI Debug";
    pkg.description = "MCU 调试、统一 G/J Live Watch、混合曲线、AI 变量读写、按配置录制 CSV 与设备反馈诊断。";
    return pkg;
}

const text = {
    "Waiting for samples": "等待采样", "Selected numeric fields will appear here as data arrives.": "收到数据后，所选数值变量将在此显示。", "Waiting for data...": "等待数据…",
    "Paused": "已暂停", "Live": "实时", "Pan": "平移", "0 series": "0 条曲线", "${channels.length} series": "${channels.length} 条曲线",
    "Resume graph updates": "继续曲线显示", "Resume automatic following": "恢复自动跟随", "Switch to manual pan and zoom": "切换为手动平移和缩放",
    "Remove selected (${selectedIds.size})": "删除所选变量（${selectedIds.size}）", "Removal cancelled.": "已取消删除。",
    "Edit Value": "编辑数值", "Select Format": "选择数值格式", "Edit Expression": "编辑表达式", "Move Up": "上移", "Move Down": "下移", "Delete": "删除",
    "Select expression": "选择表达式", "Click to copy firmware prompt.": "点击复制固件输出说明。",
    "Add new expression to Live Watch": "向 Live Watch 添加 GDB 变量", "Expression": "表达式", "Value": "数值", "Edit ${fieldName}": "编辑 ${fieldName}",
    "Paste expressions (one per line), then choose which to add": "每行粘贴一个表达式，然后勾选要添加的变量", "Expressions to add": "待添加的表达式",
    "Add selected": "添加所选变量", "Select all watches": "全选变量", "Remove selected": "删除所选变量", "Done": "完成", "Remove": "删除",
    "No available fields": "没有可用字段", "Graph controls": "曲线控制", "Pause graph updates": "暂停曲线显示", "Clear graph data": "清空曲线数据",
    "Follow latest samples automatically": "自动跟随最新数据", "Time window in seconds": "时间窗口（秒）", "Real-time variable graph": "实时变量曲线",
    "Y-axis zoom (drag to zoom vertically)": "拖动缩放数值轴", "Time-axis zoom (drag to zoom horizontally)": "拖动缩放时间轴", "Vertical zoom": "数值轴缩放", "Time zoom": "时间轴缩放",
    "Real-Time Watch Graph": "Live Watch 实时曲线", "Overlay": "叠加", "Split": "分图", "Window": "时间窗口", "Layout": "布局",
    "Pause": "暂停", "Resume": "继续", "Clear": "清空", "Auto": "自动", "Natural": "自然格式", "Decimal": "十进制", "Hex": "十六进制", "Octal": "八进制", "Binary": "二进制",
};
function translateText(source) {
    for (const [english, chinese] of Object.entries(text).sort((a, b) => b[0].length - a[0].length)) {
        // Translate text nodes and quoted UI strings without changing identifiers.
        source = source.split('"' + english + '"').join('"' + chinese + '"')
            .split("'" + english + "'").join("'" + chinese + "'")
            .split("`" + english + "`").join("`" + chinese + "`")
            .split(">" + english + "<").join(">" + chinese + "<");
    }
    return source;
}
module.exports = { translateManifest, translateText };
