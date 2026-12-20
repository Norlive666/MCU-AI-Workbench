import { run } from "./livewatch-cli";
const args = process.argv.slice(2);
if (!args.length || ["--help", "-h", "var", "graph", "record", "watch", "log", "trace", "fault", "wiring"].includes(args[0])) {
    void run(args).catch(error => { process.stderr.write(JSON.stringify({ ok: false, error: error.message }) + "\n"); process.exitCode = 1; });
} else {
    // Keep every existing native command and the custom batch-watch CLI intact.
    require("./legacy-ai-cli.js");
}
