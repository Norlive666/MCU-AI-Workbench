const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const esbuild = require("esbuild");
const os = require("node:os");
const root = path.resolve(__dirname, "../../../..");
const source = fs.readFileSync(path.join(__dirname, "../frontend/workspace-config.ts"), "utf8");
const code = esbuild.transformSync(source, { loader: "ts", format: "cjs" }).code;
const folder = { name: "Other MCU", uri: { fsPath: "/tmp/other-mcu", toString: () => "file:///tmp/other-mcu" } };
function fixture(action, platform = "linux") {
    const calls = [], module = { exports: {} };
    class FileSystemError extends Error {}
    const vscode = {
        FileSystemError,
        tasks: {},
        window: {
            showWarningMessage: async (...args) => { calls.push(["warning", ...args]); return action; },
            showInformationMessage: async (...args) => { calls.push(["information", ...args]); return action; },
            showTextDocument: async doc => calls.push(["document", doc]),
        },
        commands: { executeCommand: async (...args) => calls.push(["command", ...args]) },
        workspace: { openTextDocument: async uri => uri },
        Uri: { joinPath: (uri, ...parts) => path.join(uri.fsPath, ...parts) },
    };
    vm.runInNewContext(code, { module, exports: module.exports, require: name => name === "vscode" ? vscode : name === "node:os" ? { platform: () => platform } : require(name) });
    return { ensure: module.exports.ensureWorkspaceDebugConfiguration, restore: module.exports.restoreMissingCubeMxFiles, build: module.exports.runStm32BuildWithRecovery, calls, vscode };
}
test("unconfigured F5 cancels before the legacy validator; no chip or probe is guessed", async () => {
    const f = fixture(), config = { type: "mcu-debug", name: "New MCU", request: "launch" };
    const before = JSON.stringify(config);
    assert.equal(await f.ensure(folder, config), false);
    assert.match(f.calls[0][1], /Other MCU.*尚未配置/);
    assert.equal(f.calls.length, 1);
    assert.equal(JSON.stringify(config), before);
});
test("all supported existing configurations pass through unchanged", async () => {
    const f = fixture();
    for (const servertype of ["jlink", "openocd", "stutil", "stlink", "probe-rs", "pyocd", "bmp", "pe", "external", "qemu", "${env:MCU_SERVER}"]) {
        const config = Object.freeze({ servertype, configFiles: Object.freeze(["custom.cfg"]), gdbPath: "/usr/bin/gdb" });
        assert.equal(await f.ensure(folder, config), true);
    }
    assert.deepEqual(f.calls, []);
});
test("the active OS overlay determines servertype without flattening or editing it", async () => {
    for (const [platform, key] of [["linux", "linux"], ["darwin", "osx"], ["win32", "windows"]]) {
        const f = fixture(undefined, platform), config = { servertype: "bad", [key]: { servertype: "external" } };
        const before = JSON.stringify(config);
        assert.equal(await f.ensure(folder, config), true);
        assert.equal(JSON.stringify(config), before);
        config[key].servertype = "bad";
        config.servertype = "external";
        assert.equal(await f.ensure(folder, config), false);
    }
});
test("generation targets the requested workspace; cancelling still never launches", async () => {
    const f = fixture("生成 STM32 配置");
    assert.equal(await f.ensure(folder, {}), false);
    assert.deepEqual(f.calls[1], ["command", "mcu-ai-debug.generateStm32Configuration", folder]);
});
test("invalid explicit type is explained and existing launch.json can be opened", async () => {
    const f = fixture("打开调试配置");
    assert.equal(await f.ensure(folder, { servertype: "OpenOCD" }), false);
    assert.match(f.calls[0][1], /OpenOCD.*不受支持/);
    assert.deepEqual(f.calls[1], ["document", "/tmp/other-mcu/.vscode/launch.json"]);
});
test("missing launch.json opens the VS Code configuration flow", async () => {
    const f = fixture("打开调试配置");
    f.vscode.workspace.openTextDocument = async () => { const error = new f.vscode.FileSystemError(); error.code = "FileNotFound"; throw error; };
    assert.equal(await f.ensure(folder, {}), false);
    assert.deepEqual(f.calls[1], ["command", "workbench.action.debug.configure"]);
});
test("no folder asks to open a project; no generator is invoked", async () => {
    const f = fixture("打开文件夹");
    assert.equal(await f.ensure(undefined, {}), false);
    assert.deepEqual(f.calls[1], ["command", "workbench.action.files.openFolder"]);
});
test("shipped provider invokes the guard before the legacy resolver", async () => {
    const bundle = fs.readFileSync(path.join(root, "workbench-build/extension/dist/extension.js"), "utf8");
    const method = bundle.match(/async resolveDebugConfiguration\(e,r,n\)\{.*?\}async resolveDebugConfigurationWithSubstitutedVariables/)[0].replace(/async resolveDebugConfigurationWithSubstitutedVariables$/, "");
    let allowed = false, baseCalls = 0;
    const provider = vm.runInNewContext(`({${method}})`, { require: () => ({ ensureWorkspaceDebugConfiguration: async () => allowed, runStm32BuildWithRecovery: async (folder, config) => config }) });
    provider.base = { resolveDebugConfiguration: async (dir, config) => { baseCalls++; return config; } };
    assert.equal(await provider.resolveDebugConfiguration(folder, {}), undefined);
    assert.equal(baseCalls, 0);
    allowed = true;
    const config = { servertype: "openocd" };
    assert.equal(await provider.resolveDebugConfiguration(folder, config), config);
    assert.equal(baseCalls, 1);
    assert(bundle.includes('async function Ej(folder)'));
    assert(bundle.includes('folder&&t.find(x=>x.uri.toString()===folder.uri?.toString())'));
});

function buildFixture(exitCodes) {
    const f = fixture(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcu-build-recovery-"));
    const project = { name: "board", uri: { fsPath: dir, toString: () => "file://" + dir } };
    const label = "MCU AI Workbench: Build STM32", task = { name: label, scope: project };
    const config = { preLaunchTask: label, executable: "${workspaceFolder}/build/mcu-ai-debug/chosen.elf", servertype: "openocd" };
    const listeners = new Set(), endListeners = new Set(), attempts = [];
    Object.assign(f.vscode.tasks, {
        fetchTasks: async () => [task],
        onDidEndTaskProcess: listener => { listeners.add(listener); return { dispose: () => listeners.delete(listener) }; },
        onDidEndTask: listener => { endListeners.add(listener); return { dispose: () => endListeners.delete(listener) }; },
        executeTask: async () => {
            const execution = {};
            attempts.push({ cmake: fs.existsSync(path.join(dir, "CMakeLists.txt")), clangd: fs.existsSync(path.join(dir, ".clangd")), gitignore: fs.existsSync(path.join(dir, ".gitignore")) });
            const exitCode = exitCodes[attempts.length - 1];
            setImmediate(() => { for (const listener of [...listeners]) listener({ execution, exitCode }); for (const listener of [...endListeners]) listener({ execution }); });
            return execution;
        },
    });
    f.vscode.window.showErrorMessage = async (...args) => f.calls.push(["error", ...args]);
    const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
    put(".vscode/tasks.json", JSON.stringify({ tasks: [{ label, command: "cmake", args: ["--preset", "Debug"] }] }));
    put(".vscode/mcu-ai-debug.openocd.cfg", "# existing probe configuration\n");
    put("cmake/mcu-ai-debug-build.cmake", "# existing build runner\n");
    put("cmake/stm32cubemx/CMakeLists.txt", "# existing CubeMX sources\n");
    put("cmake/gcc-arm-none-eabi.cmake", "# existing CPU/toolchain flags\n");
    return { ...f, dir, project, config, attempts, put, clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
test("a successful original F5 build never checks or creates missing configuration files", async () => {
    const f = buildFixture([0]);
    try {
        const before = JSON.stringify(f.config);
        const result = await f.build(f.project, f.config);
        assert.equal(result.preLaunchTask, undefined, "VS Code must not run the task twice");
        assert.equal(JSON.stringify(f.config), before);
        assert.deepEqual(fs.readdirSync(f.dir).sort(), [".vscode", "cmake"]);
        assert.equal(f.attempts.length, 1);
    } finally { f.clean(); }
});
test("only after failure, missing CMake/clangd/gitignore/presets are added and the original task retried once", async () => {
    const f = buildFixture([1, 0]);
    try {
        assert(await f.build(f.project, f.config));
        assert.deepEqual(f.attempts, [{ cmake: false, clangd: false, gitignore: false }, { cmake: true, clangd: true, gitignore: true }]);
        assert.match(fs.readFileSync(path.join(f.dir, "CMakeLists.txt"), "utf8"), /project\(chosen LANGUAGES C ASM\)/);
        assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, "CMakePresets.json"))).configurePresets[0].name, "Debug");
        assert.equal(f.calls.some(call => call[0] === "command"), false);
    } finally { f.clean(); }
});
test("cancelling a build never creates files or retries", async () => {
    const f = buildFixture([undefined]);
    try {
        assert.equal(await f.build(f.project, f.config), undefined);
        assert.equal(fs.existsSync(path.join(f.dir, ".clangd")), false);
        assert.equal(f.attempts.length, 1);
    } finally { f.clean(); }
});
test("a second build failure stops without launching GDB or overwriting existing files", async () => {
    const f = buildFixture([1, 1]);
    try {
        f.put(".clangd", "# my clangd configuration\n");
        f.put(".gitignore", "# my ignore rules\n");
        assert.equal(await f.build(f.project, f.config), undefined);
        assert.equal(f.attempts.length, 2);
        assert.equal(fs.readFileSync(path.join(f.dir, ".clangd"), "utf8"), "# my clangd configuration\n");
        assert.equal(fs.readFileSync(path.join(f.dir, ".gitignore"), "utf8"), "# my ignore rules\n");
        assert.equal(f.calls.at(-1)[0], "error");
    } finally { f.clean(); }
});
test("an ordinary compiler error with all configurations present does not trigger another build", async () => {
    const f = buildFixture([1]);
    try {
        f.restore(f.project, f.config);
        assert.equal(await f.build(f.project, f.config), undefined);
        assert.equal(f.attempts.length, 1);
    } finally { f.clean(); }
});
test("CMake recovery preserves known custom sources and includes from the existing compilation database", () => {
    const f = buildFixture([]);
    try {
        f.put("User/bsp/motor.c", "");
        f.put("build/mcu-ai-debug/compile_commands.json", JSON.stringify([{ directory: f.dir, file: f.dir + "/User/bsp/motor.c", command: "gcc -I" + f.dir + "/User/bsp -c motor.c" }]));
        f.restore(f.project, f.config);
        const cmake = fs.readFileSync(path.join(f.dir, "CMakeLists.txt"), "utf8");
        assert.match(cmake, /target_sources[\s\S]*User\/bsp\/motor.c/);
        assert.match(cmake, /target_include_directories[\s\S]*User\/bsp/);
    } finally { f.clean(); }
});
