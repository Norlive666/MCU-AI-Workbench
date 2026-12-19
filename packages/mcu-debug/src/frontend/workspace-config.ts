import * as os from "node:os";
import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import { parse } from "jsonc-parser";

const serverTypes = ["jlink", "openocd", "stutil", "stlink", "probe-rs", "pyocd", "bmp", "pe", "external", "qemu"];

function readFile(file: string): string | undefined {
    try { return fs.readFileSync(file, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}

// Only called after a failed build, or by the explicitly invoked generator.
// Existing files and the selected launch/task configuration are never replaced.
export function restoreMissingCubeMxFiles(folder: vscode.WorkspaceFolder, config?: vscode.DebugConfiguration): string[] {
    const dir = folder.uri.fsPath, added: string[] = [];
    const add = (name: string, contents: string) => {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        try { fs.writeFileSync(file, contents, { flag: "wx" }); added.push(name); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    };
    const tasks = parse(readFile(path.join(dir, ".vscode/tasks.json")) ?? "{}")?.tasks ?? [];
    if (!config) {
        const configs = (parse(readFile(path.join(dir, ".vscode/launch.json")) ?? "{}")?.configurations ?? []).filter((item: any) => item.type === "mcu-debug");
        if (configs.length === 1) config = configs[0];
    }
    const toolchain = "cmake/gcc-arm-none-eabi.cmake";
    if (readFile(path.join(dir, toolchain)) !== undefined && readFile(path.join(dir, "cmake/stm32cubemx/CMakeLists.txt")) !== undefined) {
        const elf = typeof config?.executable === "string" ? path.posix.basename(config.executable.replaceAll("\\", "/")) : "";
        const iocs = fs.readdirSync(dir).filter(name => name.endsWith(".ioc"));
        const project = elf.endsWith(".elf") ? elf.slice(0, -4) : iocs.length === 1 ? /^ProjectManager.ProjectName=(.+)$/m.exec(readFile(path.join(dir, iocs[0])) ?? "")?.[1].trim() : folder.name;
        const sources = new Set<string>(), includes = new Set<string>();
        const database = parse(readFile(path.join(dir, "build/mcu-ai-debug/compile_commands.json")) ?? "[]");
        const relative = (file: string, base: string) => {
            const name = path.relative(dir, path.resolve(base, file)).replaceAll("\\", "/");
            return name && !name.startsWith("../") && !path.isAbsolute(name) && !/[";$\r\n]/.test(name) && fs.existsSync(path.join(dir, name)) ? name : undefined;
        };
        for (const entry of Array.isArray(database) ? database : []) {
            if (typeof entry.file !== "string") continue;
            const name = relative(entry.file, entry.directory ?? dir);
            if (name && !/^(?:Core\/|Drivers\/|startup_)/.test(name) && /\.(?:c|s)$/i.test(name)) sources.add(name);
            for (const match of String(entry.command ?? "").matchAll(/(?:^|\s)-I(?:"([^"]+)"|'([^']+)'|(\S+))/g)) {
                const include = relative(match[1] ?? match[2] ?? match[3], entry.directory ?? dir);
                if (include && !/^(?:Core\/|Drivers\/)/.test(include)) includes.add(include);
            }
        }
        const extra = (command: string, names: Set<string>) => names.size ? `${command}(\${CMAKE_PROJECT_NAME} PRIVATE\n${[...names].map(name => `    "\${CMAKE_CURRENT_SOURCE_DIR}/${name}"`).join("\n")}\n)\n` : "";
        if (project && /^[A-Za-z_][\w.-]*$/.test(project)) add("CMakeLists.txt", `# Restored by MCU AI Workbench from the existing CubeMX build files.
cmake_minimum_required(VERSION 3.22)
set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_TOOLCHAIN_FILE "\${CMAKE_CURRENT_LIST_DIR}/${toolchain}" CACHE FILEPATH "Arm GCC toolchain")
project(${project} LANGUAGES C ASM)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
add_executable(\${CMAKE_PROJECT_NAME})
add_subdirectory(cmake/stm32cubemx)
${extra("target_sources", sources)}${extra("target_include_directories", includes)}
`);
        if (readFile(path.join(dir, "CMakePresets.json")) === undefined && readFile(path.join(dir, "CMakeUserPresets.json")) === undefined) {
            const presets = new Set<string>();
            for (const task of tasks) {
                const args = task.args ?? [], index = args.indexOf("--preset");
                if (index >= 0 && /^(Debug|Release)$/.test(args[index + 1])) presets.add(args[index + 1]);
            }
            if (presets.size) add("CMakePresets.json", JSON.stringify({ version: 3, configurePresets: [...presets].map(name => ({ name, generator: "Ninja", binaryDir: "${sourceDir}/build/mcu-ai-debug", toolchainFile: "${sourceDir}/" + toolchain, cacheVariables: { CMAKE_BUILD_TYPE: name } })) }, null, 4) + "\n");
        }
    }
    add(".clangd", "CompileFlags:\n  CompilationDatabase: build/mcu-ai-debug\n");
    add(".gitignore", "/build/\n/.cache/clangd/\n/compile_commands.json\n/CMakeUserPresets.json\n");
    return added;
}

export async function runStm32BuildWithRecovery(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): Promise<vscode.DebugConfiguration | undefined> {
    if (!folder || typeof config.preLaunchTask !== "string" || !/^MCU AI (?:Workbench|Debug): Build STM32$/.test(config.preLaunchTask)) return config;
    const findTask = async () => (await vscode.tasks.fetchTasks()).find(task => task.name === config.preLaunchTask && typeof task.scope === "object" && task.scope.uri.toString() === folder.uri.toString());
    const run = (task: vscode.Task): Promise<number | undefined> => {
        return new Promise((resolve, reject) => {
            let execution: vscode.TaskExecution | undefined;
            const subscription = vscode.tasks.onDidEndTaskProcess(event => {
                if (event.execution === execution) { dispose(); resolve(event.exitCode); }
            });
            const ended = vscode.tasks.onDidEndTask(event => {
                if (event.execution === execution) { dispose(); resolve(undefined); }
            });
            const dispose = () => { subscription.dispose(); ended.dispose(); };
            vscode.tasks.executeTask(task).then(value => { execution = value; }, error => { dispose(); reject(error); });
        });
    };
    const task = await findTask();
    if (task) {
        const exitCode = await run(task);
        if (exitCode === 0) return { ...config, preLaunchTask: undefined };
        if (exitCode === undefined) return undefined;
    }
    // The original task has now failed (or is missing). Only now inspect and
    // complete files. The task is retried once; GDB starts only if it succeeds.
    const added = restoreMissingCubeMxFiles(folder, config);
    const dir = folder.uri.fsPath;
    const missing = ["CMakeLists.txt", "cmake/mcu-ai-debug-build.cmake", ".vscode/tasks.json", ".vscode/mcu-ai-debug.openocd.cfg"].some(name => readFile(path.join(dir, name)) === undefined);
    if (missing || !task) await vscode.commands.executeCommand("mcu-ai-debug.generateStm32Configuration", folder);
    if (added.length || missing || !task) {
        const retry = await findTask();
        if (retry) {
            void vscode.window.showInformationMessage("首次构建失败，已检查并补全缺失配置，正在重试一次。");
            if (await run(retry) === 0) return { ...config, preLaunchTask: undefined };
        }
    }
    void vscode.window.showErrorMessage("STM32 构建失败，请查看任务终端。已有配置未被覆盖；本次未启动烧录或调试。");
    return undefined;
}

// Check before starting the console, GDB or a probe. A new workspace must select
// its own chip/probe; an existing valid configuration is passed through untouched.
export async function ensureWorkspaceDebugConfiguration(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): Promise<boolean> {
    const platform = os.platform() === "darwin" ? "osx" : os.platform() === "win32" ? "windows" : "linux";
    const type = { ...config, ...config[platform] }.servertype;
    if (serverTypes.includes(type) || (typeof type === "string" && type.includes("${"))) return true;
    if (!folder) {
        const action = await vscode.window.showInformationMessage("请先打开 MCU 工程文件夹，再配置芯片、探针和固件 ELF。", "打开文件夹");
        if (action) await vscode.commands.executeCommand("workbench.action.files.openFolder");
        return false;
    }
    const reason = type == null || type === "" ? "尚未配置 GDB 服务器类型（servertype）" : `GDB 服务器类型 ${JSON.stringify(type)} 不受支持`;
    const action = await vscode.window.showWarningMessage(
        `工程“${folder.name}”${reason}。调试配置按工程保存，需要选择本工程的芯片、探针和 ELF。支持：${serverTypes.join("、")}。`,
        "生成 STM32 配置", "打开调试配置",
    );
    if (action === "生成 STM32 配置") {
        await vscode.commands.executeCommand("mcu-ai-debug.generateStm32Configuration", folder);
    } else if (action === "打开调试配置") {
        const uri = vscode.Uri.joinPath(folder.uri, ".vscode", "launch.json");
        try {
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
        } catch (error) {
            if (!(error instanceof vscode.FileSystemError) || error.code !== "FileNotFound") throw error;
            await vscode.commands.executeCommand("workbench.action.debug.configure");
        }
    }
    // Configuration generation can be cancelled; start only on the next F5.
    return false;
}
