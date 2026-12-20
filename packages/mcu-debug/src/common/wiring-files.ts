import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { emptyWiring, targets, validate, Wiring } from "./wiring";

export function wiringPath(root: string, profile = "device-diagnostics.json") {
    const match = /^device-diagnostics(?:\.([\p{L}\p{N}_-]{1,48}))?\.json$/u.exec(profile);
    if (!match && profile !== "can-diagnostics.json") throw new Error("请指定工程根目录下的诊断配置文件名");
    const suffix = match?.[1] ? "." + match[1] : profile === "can-diagnostics.json" ? ".can-diagnostics.legacy" : "";
    return path.join(root, ".vscode", "hardware-topology" + suffix + ".json");
}
export function profileEntries(root: string, profile?: string) {
    if (!profile) return [];
    wiringPath(root, profile);
    const data = JSON.parse(fs.readFileSync(path.join(root, profile), "utf8").replace(/^\uFEFF/, ""));
    return targets(data);
}
function read(file: string) {
    try {
        return fs.readFileSync(file, "utf8");
    } catch (e: any) {
        if (e.code === "ENOENT") return null;
        throw e;
    }
}
const revision = (text: string | null) => (text === null ? "new" : createHash("sha256").update(text).digest("hex"));
export function loadWiring(file: string) {
    const text = read(file);
    return { graph: text === null ? emptyWiring() : validate(JSON.parse(text.replace(/^\uFEFF/, ""))), revision: revision(text) };
}
export function saveWiring(file: string, graph: Wiring, base: string) {
    const value = JSON.stringify(validate(graph), null, 2) + "\n";
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.lstatSync(dir).isSymbolicLink() || (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink())) throw new Error("为避免修改工程外文件，不写入符号链接");
    const tmp = file + "." + randomUUID() + ".tmp";
    try {
        fs.writeFileSync(tmp, value, { flag: "wx" });
        if (revision(read(file)) !== base) throw new Error("线束文件已被其他操作修改，请重新加载后再编辑");
        fs.renameSync(tmp, file);
    } finally {
        fs.rmSync(tmp, { force: true });
    }
    return revision(value);
}
