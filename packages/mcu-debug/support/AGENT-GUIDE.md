# MCU AI Debug 中文使用指南

本指南列出插件向 AI 开放的全部入口。优先使用 CLI 的结构化 JSON 结果。所有示例变量名均为示例，操作前应核对用户工程中的真实定义。

## 从现有 F5 会话开始

用户按 F5 后，执行 `mcu-ai-debug sessions --json` 查看会话。选定 `kind: "f5"` 的条目，后续命令传 `--session ID`。ID 可用唯一前缀。没有指定 ID 时只匹配当前工作目录的唯一会话；多个匹配会报错，不自动选第一个。CLI 断开连接不结束 F5。

F5 始终先使用原有配置。成功时不替换探针或配置。仅在识别到“未找到探针”后临时切换 ST-LINK / CMSIS-DAP 重试一次；不写回 launch.json。自定义配置、权限错误和目标连接错误不自动替换。

调试配置按工程保存。打开另一个未配置的工程时，F5 会提示生成 STM32 配置或打开本工程的调试配置；选择芯片、探针及 ELF 后，再次按 F5。也可从侧栏“功能与 AI 工具”点击“为当前工程生成 STM32 配置”。不从其他工程复制未知硬件参数，不修改已有有效配置；取消配置不会启动 GDB 或烧录。

使用插件生成的 STM32 构建任务时，F5 先执行原任务。只有任务失败（或任务缺失）后才检查并补全配置，再重试一次；成功时不额外检查或改动配置文件。可补全缺失的根 `CMakeLists.txt`、构建配置、`.clangd` 和 `.gitignore`，已有文件不覆盖。CubeMX 子目录和工具链仍在时，复用其源码清单及目标芯片参数；保留 launch.json 中的 ELF 名称，并从已有编译数据库恢复已知的自定义源码和头文件目录。工程首次生成后，务必核对自定义源文件与编译选项。取消构建或重试失败时不启动烧录。

## AI 终端打印与检索

以下在线命令都使用同一个 F5 会话。用 `--session ID` 选定会话。先检查已有输出，再决定是否增加打印。命令前缀为 `mcu-ai-debug`。

```sh
mcu-ai-debug log read --source uart --lines 50 --session ID
mcu-ai-debug log search ERROR --source rtt --lines 20 --session ID
mcu-ai-debug log add motor.c:42 "speed=%d kp=%.2f" motor.speed motor.kp --session ID
mcu-ai-debug log watch motor.speed --interval 200 --when '>100' --session ID
mcu-ai-debug log list --session ID
mcu-ai-debug log remove w1 --session ID
```

- `log read`、`log search` 读取当前会话共享的最近约 64 KiB 消息。区分大小写，默认最后 50 行，可选 1–500 行。来源可选 `all / gdb / server / uart / rtt / watch / fault`。串口和 RTT 需要先在插件中接通。持续查看输出用 `attach --session ID`。
- `log add` 在暂停时设置 GDB 动态打印点，继续后每次命中打印。无需改固件。用带调试信息的源码位置，检查返回的实际行号。仅接受数值、字符和指针格式，参数使用简单变量或成员。会消耗断点资源，可能短暂中断 CPU，避免用于实时控制热路径。
- `log watch` 按 50–10000 ms 间隔读取一个全局变量，运行时要求 GDB Live Watch。可省略 `--when`，支持 `> >= < <= == !=` 加数字。VS Code 的“输出 → MCU AI · 会话名”及 CLI 可查看结果。读取失败会停止该项。按返回 ID 删除，`log remove --all` 清除该会话内本工具添加的打印项。删除动态打印点需暂停。

## 自动故障诊断

```sh
mcu-ai-debug fault arm --session ID
mcu-ai-debug fault status --session ID
mcu-ai-debug fault analyze --session ID
mcu-ai-debug fault disarm --session ID
mcu-ai-debug fault can hcan1 --kind bxcan --session ID
mcu-ai-debug fault can hfdcan1 --kind fdcan --session ID
mcu-ai-debug fault heartbeat motor.rxCount --interval 500 --session ID
mcu-ai-debug fault analyze --file fault.json
```

- Cortex-M3/M4/M7 上，暂停后 `fault arm` 给 `HardFault_Handler` 原始入口加断点。继续运行后，命中入口自动读取 CFSR、HFSR、有效地址、调用栈并尝试根据 EXC_RETURN、MSP/PSP 恢复异常 PC 和源码。保持暂停，查看 `fault status` 的最近报告或 `log read --source fault`。`fault disarm` 在暂停时只删除本工具设的异常断点。工具不会自动复位或继续执行。
- 已暂停可直接 `fault analyze`。不在入口、栈损坏、非精确总线错误或缺少符号时，报告可能没有可靠的故障行。离线文件示例为 `{"cfsr":"0x8200","hfsr":"0x40000000","bfar":4,"stackedPc":"0x08001000"}`，可附 `mmfar`。寄存器有效位决定是否展示地址。
- `fault can` 在暂停时读取 HAL 句柄中的控制器状态、总线关闭、错误被动、告警、收发错误计数及最后错误码。先核对控制器类型。读取 FDCAN PSR/ECR 可能清除部分状态或计数，请避免与固件诊断同时读取。
- `fault heartbeat` 需要运行中的 Live Watch，在 50–10000 ms 内对比两次递增计数。用接收计数检查设备更新，用控制循环计数检查任务进展。结合日志、总线状态与预期周期判断。两次相同只能说明未观察到变化，不能据此认定离线或死锁。

## 耗时、控制周期与 CAN 分析

在工程根目录运行，或传 `--cwd 工程目录`。仅在用户要求修改源码时插桩，先保存编辑器文件并预览。支持 UTF-8 的普通 C 函数、GCC 兼容 ARMv7-M / ARMv7E-M、可用的 DWT CYCCNT 和正确的 `SystemCoreClock`。宏生成的定义、裸函数、递归及并发重入函数不适用。避免给启动、时钟初始化或故障处理函数插桩。

```sh
mcu-ai-debug trace add ControlLoop --file Core/Src/main.c --dry-run
mcu-ai-debug trace add ControlLoop --file Core/Src/main.c
mcu-ai-debug trace add SysTick_Handler
mcu-ai-debug trace can --bus CAN1 --id 0x201 --tx-id 0x200
mcu-ai-debug trace list
# 重新编译并烧录带测点的固件，F5 启用 GDB Live Watch 后运行
mcu-ai-debug trace start --duration 10 --interval 50 --session ID
mcu-ai-debug trace status --session ID
mcu-ai-debug trace stop --session ID
mcu-ai-debug trace report --session ID
mcu-ai-debug trace remove 测点ID --dry-run
mcu-ai-debug trace remove 测点ID
```

1. `trace add` 在函数入口和退出路径计时，含提前返回和被中断的时间。`trace can` 在 HAL 读帧成功路径按总线、帧 ID 过滤，`--tx-id` 可选，同时记录发送入队成功路径。H7 可用 `--bus FDCAN1`。ID ≤ 0x7ff 按标准帧，其余按扩展帧。只支持标准 HAL 命名和接口。可用 `--file` 限定到具体 .c 文件。`--dry-run` 不写文件。
2. 测点会启用 DWT，每点占约 1.51 KiB RAM，有少量执行开销。M7 开启数据缓存时确保探针可见测点所在内存。`trace start` 从当前序号开始，每点 128 个槽，支持 1–8 个测点。采集时长 1–300 秒，轮询间隔 20–2000 ms，单点最多 5 万条。到时自动停，提前结束用 `trace stop`。报告仅在当前会话保存，结束 F5 前请读取。
3. 先检查 `unavailable`（未解析的测点，例如链接器移除未使用的 HAL 函数）、`error`、`dropped`、`invalid` 和 `ambiguousTiming`。丢样时缩短轮询间隔或减少测点。无效样本需核对 DWT 是否可用、时钟与内存可见性。采集中不要复位、改频或长时间暂停。周期应短于计数器半圈。`durationUs` 为调用耗时，`periodUs` 为函数进入周期或 HAL 成功返回周期。报告提供数量、最小、平均、最大、P95、P99 和标准差。`nextFeedbackGapUs` 是发送入队成功到下一次 HAL 读帧成功的间隔，周期反馈可能与指令无关。
4. 同一条 CAN 命令的收发测点共用 ID。按 ID 撤销或用 `trace remove --all` 移除全部，保留插桩块外的代码。块被手工修改时拒绝删除。撤销后重新编译、烧录才会移除板上的测量代码。插桩不会自动改 F5 配置或烧录。

### 带事务标识的真实收发记录

运行 `mcu-ai-debug trace report --file events.json`，也支持每行一个对象的 JSONL。示例数据如下。

```json
[
  {"bus":"CAN1","id":"0x200","event":"submit","us":100,"seq":7},
  {"bus":"CAN1","id":"0x200","event":"tx","us":120,"seq":7},
  {"bus":"CAN1","id":"0x201","event":"rx","us":380,"seq":7},
  {"bus":"CAN1","id":"0x201","event":"isr","us":510,"seq":7}
]
```

使用同一时钟、按微秒递增排列。`submit` 为提交，`tx` 和 `rx` 为实际收发帧起点，`isr` 为接收中断入口。只有协议或采集端能确认配对时才填写同一总线内唯一的事务号 `seq`。不能用帧 ID 或出现顺序代替事务号。示例得到排队 20 µs、请求到应答帧起点 260 µs、接收帧起点到中断 130 µs。最后一项包含帧传输时间。无事务号时仅统计接收周期。测总线真实时间需另行获取控制器硬件时间戳或总线分析仪记录。

## 统一 Live Watch

同一个 Live Watch 面板显示两种数据：`[G]` 为 GDB 读取的固件变量；`[J]` 为 RTT / UART 收到的 JSON 遥测。结构体和数组可以展开。JSON 遥测只读，不能通过修改界面缓存改变固件。

| CLI 工具 | 参数与作用 |
| --- | --- |
| `sessions --json` | 列出 F5、独立 CLI 和 Cockpit 会话及工作目录、状态、ID。 |
| `watch list --session ID` | 列出当前已缓存的 G / J 叶子变量、选择项、来源、时间及连接状态。不主动读取硬件。未展开的 GDB 子成员需先展开或按变量名读取。 |
| `watch add motor.pid.kp motor.pid.ki --session ID` | 将明确指定的 GDB 变量加入面板；支持结构体成员和固定数组下标。 |
| `watch remove motor.pid.ki --session ID` | 从面板删除指定 GDB 表达式，不改固件。 |
| `var read G:motor.pid.kp G:motors[0].speed --session ID` | 主动读取指定变量，返回调试器结果；不会自动暂停、复位或烧录。运行中读取需要该会话已启用 GDB Live Watch；未启用时仅允许已暂停会话。 |
| `var read 'J:完整key' --session ID` | 读取 watch list 返回的 JSON key 对应的最后一个已接收值，附带样本时间和来源。不是新的硬件采样。 |
| `var write G:motor.pid.kp 1.25 --session ID` | 只修改指定的一个可写标量，并重新读取，返回修改前后的结果。变量可为结构体叶子成员或固定下标数组元素。数值可用十进制、十六进制、浮点数、布尔值、枚举名或单个字符。函数调用、脚本和任意调试命令不作为写入值接受。 |

`var read` 与 `var write` 的 G 变量名仅接受变量、`.` / `->` 成员访问和固定非负数组下标，不执行函数调用。结构体可以读取，整体写入结构体或数组会被拒绝。写入失败和读回失败会返回非零退出码，不能声称成功。

## AI 添加和编辑曲线

| CLI 工具 | 作用 |
| --- | --- |
| `graph list --session ID` | 返回当前统一曲线选择的变量及来源。 |
| `graph set G:motor.pid.kp G:motor.speed --session ID` | 替换所选会话的曲线变量列表，并打开曲线；其他会话的选择保留。 |
| `graph add G:motor.current --session ID` | 保留已有变量并增加指定变量。 |
| `graph remove G:motor.current --session ID` | 删除指定曲线变量。 |
| `graph set --file variables.json --session ID` | 从明确列表加载 G / J 混合曲线变量。 |
| `graph open --session ID` | 显示已有选择的曲线。 |
| `graph clear --session ID` | 清空曲线变量选择。 |

人工点击工具栏“打开曲线”时，也可以在同一个可展开变量树中选择 G / J。曲线和设备反馈诊断保留独立按钮、独立标签页。暂停曲线显示不停止 CSV 录制。

## AI 配置与 CSV 录制

AI 列表保存在工程的 `.vscode/livewatch-profiles.json`，与 launch.json 相互独立。配置可以在尚未开始调试时创建。只记录显式列出的叶子变量；录制开始后再加入 Live Watch 的变量不会自动增加 CSV 列。

先创建 `variables.json`：

```json
{
  "variables": [
    { "source": "G", "expression": "motor.pid.kp" },
    { "source": "G", "expression": "motor.speed" },
    { "source": "J", "watch": "JSON", "path": ["motor", "rpm"], "transport": "UART", "endpoint": "/dev/ttyACM0" }
  ]
}
```

G / J 前缀防止同名变量混淆。`J:key` 可直接使用 watch list 返回的完整 key，但包含会话身份，适合当前调试。希望跨重启复用配置时使用 `watch`、`path`、`transport`、`endpoint` 对象。`watch` 为具名 JSON 的名称（如 `motor={...}` 中的 motor）；普通 JSON 行使用 `JSON`。数组下标在 path 中写字符串，如 `["motors", "0", "rpm"]`。RTT endpoint 是通道编号字符串，如 `"0"`；UART endpoint 是端口名。出现多个匹配时必须补充端点，不会合并来源。

| CLI 工具 | 作用 |
| --- | --- |
| `record config list [--cwd 工程目录]` | 查看工程中的所有 AI 列表。 |
| `record config save --name pid --file variables.json [--cwd 工程目录]` | 添加或替换名为 pid 的配置，只保存明确变量列表。 |
| `record config delete --name pid [--cwd 工程目录]` | 删除指定配置。 |
| `record config load --name pid --session ID` | 在所选会话检查并解析该列表，不开始录制。缺失、断开或歧义变量会报错，不回退为“全部变量”。 |
| `record start --profile pid --output data.csv --session ID` | 加载指定配置并开始录制。 |
| `record start --file variables.json --output data.csv --session ID` | 直接使用列表录制，无需保存配置。 |
| `record status --session ID` | 查看是否录制、文件路径和固定变量列表。 |
| `record stop --session ID` | 停止录制并等待文件写完。 |

人工点击“开始 CSV 录制”后，可以选择“手动选择变量”或“加载 AI 配置的读取列表”。手动选择允许展开结构体或数组并只勾选叶子字段。不会把整个面板的所有变量默认纳入录制。开始后同一位置的按钮变为“停止录制并保存 CSV”；再次点击，停止采样后选择保存位置。取消保存会保留临时 CSV，再次点击可继续保存；重载窗口后也会保留待保存入口。AI CLI 的 --output 仍直接指定文件，record stop 等待写入完成。

CSV 包含 `Timestamp`（毫秒）、`Source`（触发本行的 G / J）、`Session`（触发本行的调试会话）及所选变量列。G / J 采样异步，每行更新触发来源的值，其他列使用本次录制以来最后接收的值；尚未收到的值为空，不将不同来源误称为同步测量。断开所选调试会话时停止录制。已有文件拒绝覆盖。磁盘错误或写入积压超过 4 MiB 时停止并报告错误。

输出路径以 `.jsonl` 结尾时保留 JSON Lines 录制，每行包含 timestamp、source、sessionId、values，同样仅含所选变量。

## 原有交互调试工具

这些入口继续保留，不会为读取变量另起一个烧录会话。

| 入口 | 功能和用法 |
| --- | --- |
| `attach --session ID` | 接入现有 F5 或 CLI，标准输入接收 GDB / 元命令，标准输出为会话消息。Ctrl+C 只断开 CLI。 |
| `manual run --session ID` | 显示人工 Start / Stop 交互；Start 后持续转发 GDB、RTT、UART，Stop 后结束交互。 |
| `manual start --session ID` | 等待人工 Start，返回人工交互的状态和标识。 |
| `manual status --session ID` | 查询人工交互状态。 |
| `manual wait --session ID`、`manual stop --session ID` | 等待同一次人工 Stop。stop 不代替用户点击按钮。取消返回退出码 2。 |
| `debug -c 配置名` | 使用原生 CLI 创建独立调试会话；会执行该配置对应的构建、连接和加载流程。仅在用户要求独立调试时使用。完整原生参数见 `mcu-ai-debug debug --help`。 |
| `proxy ...` | 原生 Probe Agent / 远程探针管理。先执行 `mcu-ai-debug proxy --help` 查看实际子命令。 |
| `mcu-debug ...` | 兼容入口，与 mcu-ai-debug 使用同一 CLI 分发。 |

attach 模式可使用的命令：

| 命令 | 作用 |
| --- | --- |
| `status` / `!!status` | 查询当前会话及可用 RTT / UART 流。 |
| `pause` / `!!sigint` | 暂停目标。 |
| `continue` / `c` / `cont` | 继续执行。 |
| `reset` / `!!reset` | 复位目标。 |
| `restart` / `!!restart` | 重新启动调试会话。 |
| `exit` | 结束调试会话。它与断开 attach 不同。 |
| 普通 GDB 命令 | 通过现有 REPL 发送，例如 `p motor.speed`、`x/16wx 0x24000000`、`info registers`、`bt`。写内存、修改变量和执行控制命令需与用户意图相符。优先使用 var read/write 的结构化工具读取或修改变量。 |
| `!!send [流前缀] 内容` | 向已有 RTT / UART 流发送内容。流名称使用 status 返回值，存在多个流时不能猜测。 |
| `!!livewatch read` | 原有 GDB 面板缓存快照接口。统一工具使用 watch list。 |
| `!!livewatch add {"expression":"motor.speed","userRequested":true}` | 原有单个 GDB 表达式添加接口。 |
| `!!livewatch remove {"expression":"motor.speed","userRequested":true}` | 原有表达式删除接口。 |
| `!!NOTE:[JSON Patch 数组]` | 给当前会话维护调试笔记。 |
| `!!AI-REQUEST:内容`、`!!AI-REQUEST-CLEAR`、`!!ai 内容` | 会话中的人工请求和 AI 状态消息。 |
| `!!manual start|wait|status|stop --request-id 标识` | 人工交互底层协议。通常直接使用 manual CLI。 |

CLI 新增工具通过同一会话的 `!!unified {"requestId":"唯一标识","op":"工具名",...}` 请求执行；JSON 回复包含 `command: "unified"`、相同 requestId、ok 及 data/error。工具名为本文的 var.read/write、watch.list/add/remove、graph.list/set/add/remove/clear/open、record.start/stop/status/config.load。配置文件的 list/save/delete 在 CLI 本地执行，不访问硬件。新脚本应调用命令行工具而非自行解析混杂的调试日志。

## 原生 CLI 与探针工具

这些命令继续转交随插件附带的 mdbg，不会自动接入现有 F5。以下列出可供 AI 使用的入口；`da-helper` 是适配器内部符号与反汇编协议，不作为人工命令使用。

| 工具 | 参数与例子 |
| --- | --- |
| `debug` | `-c/--config 名称或索引`、`-j/--json launch路径`、`-s/--settings settings路径`、`-l/--log-file 日志路径`、`-d/--debug`、`--wait-for-client`、`--nostdin`（隐含等待客户端）、`-r/--script 脚本路径`、`--dump-config`、`--no-tui`（适合 AI 输出）。例：`mcu-ai-debug debug -c STM32 --no-tui`；会执行该配置的构建和调试加载流程。 |
| `attach` | `--session ID` 接入共享会话；以 `sessions --json` 列表为准。Ctrl+C 断开客户端，不退出目标会话。 |
| `proxy --status` | 查询本机 Probe Agent，不启动新代理。`--instance 名称` 选择实例。 |
| `proxy` | 启动探针代理：`-H/--host 地址`（额外监听地址，仍监听回环）、`-p/--port 端口`（0 自动）、`-t/--token 令牌` 或 `MDBG_PROXY_TOKEN`、`--instance 名称`、`--idle-timeout 秒`（默认 18000）、`-d/--debug`、`--log-stderr`、`--log-dir 目录`。`--heartbeat` 是父进程看门狗参数，不用于普通 AI 调用。 |
| `proxy --shutdown [--all]` | 优雅停止所选或全部代理。会影响使用该代理的调试连接，仅在用户要求时执行。 |
| `proxy --close-serial 路径或all [--all]` | 强制关闭代理串口；影响现有串口使用者。 |
| `serial list --json [--all]` | 以 JSON 列出本机串口；`--all` 包括通常被过滤的端口。 |
| `serial serve --path /dev/ttyACM0 --baud 115200 --tcp-port 4242` | 打开指定串口并桥接 TCP；也可用 `--vidpid VID:PID`、`--serial 序列号` 或 `--match 描述文字` 唯一选择设备。附加参数：`--data-bits 5到8`、`--stop-bits 1或2`、`--parity none/even/odd`、`--flow-control none/software/hardware`、`--persist`（设备重连后等待并恢复）。优先复用插件已经打开的串口，避免抢占。 |
| `rsp-probe --port 3333 --no-resume` | 诊断现有 GDB RSP 服务。可选 `--host 地址`（默认 127.0.0.1）、`--addr 地址`（默认 0xE0000000）、`--timeout 毫秒`（默认 2500）、`-v/--verbose`。不带 `--no-resume` 的测试可能恢复目标执行；只在用户要求诊断时使用。 |
| `help`、各工具 `--help` | 查看当前二进制支持的精确参数。二进制原生帮助可能为英文，中文含义见本节。 |

## 线束图与设备诊断

从侧栏“功能与 AI 工具”打开线束图，或在“设备诊断”页切换到“线束图”。离线时也能编辑。设计记录只写入工程的线束文件，不自动改诊断配置、F5 配置或固件。

- 点击“＋ 模块”后输入名称，按 Enter 或点“应用”。拖动标题移动模块。选择模块可重命名、绑定反馈设备或删除。拖动空白处平移，用缩放按钮或 Ctrl 加滚轮调整大小。
- 点击模块的“＋ 接口”。输入和输出的名称与类型默认均为“电源”，双向信号接口默认名称“信号线”、类型 CAN。名称与类型可以分别修改。在类型栏直接输入如 RS485，添加后本图会记住它。点击画布空白处也可预先添加自定义类型。用铅笔编辑或删除接口。
- 依次点两个接口，自动分配可用的正整数线号。点击线中间的编号，输入 `01`、`P-03` 等再按 Enter，也可以断开。全图线号唯一，支持 1–16 个字符。输入只接一个输出，输出可分支。同类型信号线允许多点连接。类型名匹配仅做逻辑校验，需核实真实管脚、电平、极性、载流量和总线终端。
- “从诊断导入”添加尚未绑定的设备及总线，不猜测实际连线。已有模块可手动选择“关联诊断设备”。同一诊断槽位仅绑定一个模块。切换车辆会切换图。诊断设备的地址等信息改变后，检查绑定并重新确认。
- F5 后点击“开始诊断”。图上显示在线状态、可用的帧率与告警。虚线提示关联设备异常，不能据此断定线束断路。诊断表的“线束 / 测试点”列可跳到相关模块或线号。原诊断配置中的线号与图中线号分别保留，修改图不会覆盖原记录。停止、过期或没有有效读数时，不沿用旧的在线结论。

### AI 线束 CLI

在工程根目录执行，或加 `--cwd 工程目录`。默认图保存到 `.vscode/hardware-topology.json`。多车辆时显式传 `--profile device-diagnostics.车辆名.json`，对应 `.vscode/hardware-topology.车辆名.json`。旧版 `can-diagnostics.json` 使用 `.vscode/hardware-topology.can-diagnostics.legacy.json`。离线 CLI 不跟踪界面当前选择，请核对 `wiring list` 返回的 file 和 profile。

```sh
mcu-ai-debug wiring list
mcu-ai-debug wiring add 分电板 --x 48 --y 52
mcu-ai-debug wiring add 右轮电调 --x 356 --y 52
mcu-ai-debug wiring port 分电板 --kind out
mcu-ai-debug wiring port 右轮电调 --kind in
mcu-ai-debug wiring connect 分电板.电源 右轮电调.电源 --number P-01
mcu-ai-debug wiring add 主控板 --x 664 --y 52
mcu-ai-debug wiring port 主控板 CAN2
mcu-ai-debug wiring port 右轮电调
mcu-ai-debug wiring connect 主控板.CAN2 右轮电调.信号线 --number 02
mcu-ai-debug wiring type RS485
mcu-ai-debug wiring port 主控板 通信口 --kind signal --type RS485
mcu-ai-debug wiring check
mcu-ai-debug wiring export --format csv --output chassis.csv
```

- `list` 返回模块、接口、线束、已保存类型与可绑定的 targets。可用模块名、`模块名.接口名` 或返回的完整 ID 指定对象。同名输入和输出请使用接口 ID。创建接口的 `--kind` 为 `in / out / signal`，省略时为 signal。省略接口名时自动命名。`--type` 可直接创建类型。
- `wiring module 主控板 --name 主控 --x 60 --y 100` 移动或重命名。`wiring edit-port 主控.通信口 --name 数据口 --type RS485 --kind signal` 修改接口。已连接接口改动后仍需匹配，冲突时先断开。
- `wiring number 02 03` 重新编号。`wiring disconnect 03` 断开指定线束。`wiring remove-port 主控.数据口` 删除接口，`wiring remove 主控` 删除模块，都会一并删除受影响的连线。删除前核对 ID 和范围。
- `wiring import` 从当前诊断文件导入未绑定设备。手动用 `wiring bind 右轮电调 motors:0` 绑定，也可用 `devices:0`、`buses:0` 或 `none` 解绑。先核实设备与槽位，不按例子照搬。`wiring diagnose --session ID` 只读复用设备诊断面板正在采样的 F5 会话，返回模块状态、对应线号和诊断建议，不另起采样。
- `check` 检查连接和失效绑定，`export` 导出含线号、类型和两端名称的 CSV，默认 `wiring.csv`，不覆盖已有文件。界面支持撤销、重做。CLI 修改会刷新已打开的图，外部编辑与未保存修改冲突时先核对文件再重新加载。

## 设备反馈诊断 CLI

位于插件的 `support/device-diagnostics/cli.js`，可通过 `node 路径/cli.js --help` 获取实际参数：

- `discover 源码.c [更多源码.c]`：扫描固件反馈接收代码，寻找可映射变量；不是硬件在线扫描。
- `validate device-diagnostics.json`：检查设备诊断 JSON 配置。
- `plan device-diagnostics.json [motors:编号 devices:编号 ...]`：生成明确诊断范围；motors 编号 0～11、devices 编号 0～31。
- `report record.jsonl`：读取已经导出的 JSONL 诊断记录并生成报告；也兼容直接传入记录文件路径。

设备诊断读取固件已解析的反馈变量；CAN/FDCAN、UART/USART、SPI、I²C 等均需固件已有变量映射。不把未观测误报为离线，不推断不存在的硬件字段。面板可以导出诊断采样和状态变化供离线分析。

## 旧版 MCP 工具

旧 MCP 默认关闭，已弃用；需要时由用户在设置中开启。通过“生成 MCP 配置”添加客户端配置。它的五个工具面向原有 GDB Live Watch，不提供统一 J 遥测工具：

| 工具名 | 参数与作用 |
| --- | --- |
| `get_livewatch_variables` | `{}`：返回已加载的 GDB 面板变量缓存。 |
| `add_livewatch_variable` | `{"expr":"motor.speed","userRequested":true}`：用户要求时添加表达式。 |
| `expand_livewatch_struct` | `{"expr":"motor"}`：展开指定结构体或数组。 |
| `record_livewatch_variables` | `{"duration_ms":5000}`：返回指定时长的 GDB 时序数据。 |
| `record_livewatch_variables_manual` | `{}`：由人工点击开始、停止的 GDB 录制。 |

G / J 混合曲线和明确列表文件录制使用本文新 CLI。不要因为旧 MCP 未启用而修改用户调试配置。

## 返回值与执行约定

新增工具成功：`{"ok":true,"data":...}`；失败：`{"ok":false,"error":"原因"}`，退出码 1。不要将超时、断开、部分失败或仅写入成功而读回失败报告为完整成功。

先读取或列出来源，再做用户要求的修改。只操作明确选定会话和变量。新增曲线或录制列表不要求重生成 launch.json。GDB Live Watch 未启用时不会擅自暂停、复位或重新烧录。实体板操作仅在用户任务授权范围内进行。

<!-- agent-prompt -->
```text
使用 MCU AI Debug 的内置 CLI。先运行 mcu-ai-debug sessions --json，选择用户工程唯一的 F5 会话，并对后续命令显式传 --session ID。统一 Live Watch 的 G 表示 GDB 变量，J 表示只读 JSON 遥测。用 watch list 检查变量来源，用 var read 读取指定变量；仅在用户要求时用 var write 修改指定可写标量并核对返回的读回结果。用 graph set/add/remove 编辑 G/J 混合曲线。用户要求录制时，将明确的变量列表写入 variables.json，再用 record config save 保存命名配置，用 record start --profile 名称 --output 文件 --session ID 录制，只记录所选变量。用 record stop 等待文件写完。不要修改原来正确的 launch.json，不要因工具失败擅自复位或烧录，不把 JSON 缓存值说成新的硬件采样。通过 log read/search 检查日志，按需 log add/watch 增加打印。用 fault arm/status/analyze 分析异常，fault can/heartbeat 核查总线和计数器。仅在授权后使用 trace add/can 插桩，先 --dry-run，再编译烧录，使用 trace start/report 获取耗时并按 ID 撤销。不要把周期反馈当作指令应答。使用 wiring list 核对工程和车辆，按要求用 wiring add/port/connect/number 编辑线束，用 wiring diagnose 查询采样中的设备及关联线号。设备无反馈时核对实际接线和供电。完整参数见插件内置的中文 AI 使用指南和 mcu-ai-debug --help。
```
