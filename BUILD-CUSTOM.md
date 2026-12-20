# 统一 Live Watch 自定义构建

本补丁基于上游提交 `895e0f0`，叠加到用户已有的 `0.1.6-openocd-fix` 安装包。原有定制包含设备诊断、STM32H723、GDB 路径和初始化修复、结构化字段选择、OpenOCD 首次使用原配置及探针失败重试。这些功能与原生二进制按原包保留。

## 从当前仓库重建 MCU AI Workbench

直接安装请使用 [0.3.0 Release 安装包](https://github.com/Norlive666/MCU-AI-Workbench/releases/download/workbench-0.3.0/mcu-ai-workbench-0.3.0.vsix)。`vsix/base/` 中的旧包仅用于重建，包含编译好的原生程序、调试适配器以及部分后端定制逻辑。仓库中的上游源码和 Workbench 定制层需要结合该基础包才能重建此版本。

使用 Node.js 24、npm、Python 3 和 unzip，在仓库根目录执行以下命令。

```sh
npm ci --ignore-scripts
node scripts/sync-versions.js --check
mkdir -p workbench-build/base
unzip -q -o vsix/base/mcu-ai-debug-0.1.6-openocd-fix.vsix -d workbench-build/base
node scripts/build-custom-livewatch.js --workbench workbench-build/base/extension
python3 scripts/package-custom-livewatch.py --workbench vsix/base/mcu-ai-debug-0.1.6-openocd-fix.vsix
```

当前源码的产物为 `workbench-build/mcu-ai-workbench-0.3.0.vsix`。打包脚本检查原生程序、适配器、文件权限、jsonc-parser 依赖与扩展身份。压缩包时间戳可能随构建变化。

仓库内保留的旧版和构建基础包的 SHA-256 如下。新版校验值见 GitHub Release。

```text
e0a570e8e491b23bd8f006787680feeaac7cab85dcc7cd6619bfbebe30272c5c  vsix/mcu-ai-workbench-0.1.5.vsix
d2be60060d16aefddfc5200873bd6a6b0d60f8bc697fc10616bd3131e6099ac0  vsix/base/mcu-ai-debug-0.1.6-openocd-fix.vsix
```

## 验证

新代码类型检查：`node node_modules/typescript/bin/tsc -p packages/mcu-debug/tsconfig.unified.json`。

核心回归：`node --import tsx --test --test-isolation=none packages/mcu-debug/src/test/wiring.test.ts packages/mcu-debug/src/test/ai-tools.test.ts packages/mcu-debug/src/test/unified-watch.test.ts packages/mcu-debug/src/test/workspace-config.test.cjs`。包含严格变量列表、输入校验、配置文件不修改 launch.json、G/J CSV、JSONL 和本地会话 socket 协议。

真实 VS Code 扩展宿主回归在 `packages/mcu-debug/src/test/unified-livewatch.smoke.cjs`。将它复制到构建产物 `extension/test/` 后通过 `--extensionTestsPath` 运行，确保 VS Code 能识别测试所属扩展。用隔离 user-data、extensions 目录和临时工作区；需要安装包声明的四个 mcu-debug 依赖扩展。设置 `MCU_SMOKE_EXTENSION_ID=norlive666.mcu-ai-workbench`，通过 `MCU_UNIFIED_PORT` 设置与 `--remote-debugging-port` 一致的未占用端口，测试报告默认写入 `/tmp/mcu-unified-smoke`。

测试使用模拟 DAP 与 JSON 数据，不访问实体板。包括线束连线及编号、保存重开、诊断状态与车辆切换、运行中及暂停时指定变量读写、写后读回、错误拒绝、实际 G/J 树和曲线、结构体字段勾选、手选/AI 列表录制、停止后保存、取消后继续保存及原 launch.json 内容保持。激活测试开发版会自动更新用户 CLI 启动脚本；交付时必须重新激活已安装的最终包，使脚本指向安装目录。
