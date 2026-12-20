import { defaults, kinds, edit, endpoint, describe, cables, feedback, check, emptyWiring } from "../../common/wiring";

// Loaded after the built-in diagnostics script. Both views share one VS Code API and one sampler.
const $ = (selector) => document.querySelector(selector);
function el(parent, tag, text, cls) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    parent.append(node);
    return node;
}
function button(parent, title, fn, cls) {
    const b = el(parent, "button", title, cls);
    b.type = "button";
    b.onclick = fn;
    return b;
}
const tabs = el(document.body, "div");
tabs.id = "mw-tabs";
document.body.prepend(tabs);
const info = el(document.body, "div", null, "mw-row mw-info");
$("header").after(info);
info.append($("#vehicle-profile"), $("#status"));
const editor = el(document.body, "div");
editor.id = "mw-editor";
editor.innerHTML = `<div class="mw-toolbar">
<button class="primary" id="mw-add">＋ 模块</button><button id="mw-import">从诊断导入</button>
<button id="mw-pick">导入线束</button>
<button id="mw-check">检查</button><button id="mw-undo">撤销</button><button id="mw-redo">重做</button>
<div class="mw-tools"><button id="mw-minus" aria-label="缩小">−</button><span id="mw-zoom"></span><button id="mw-plus" aria-label="放大">＋</button><button id="mw-fit">适应画布</button></div></div>
<div class="mw-layout"><div id="mw-board"><div id="mw-space"><div id="mw-world"><svg id="mw-lines"></svg></div></div>
<div id="mw-empty"><strong>从一个模块开始</strong>添加主控、分电板或电调，再添加接口。<br>也可以从当前车辆的诊断配置导入设备。</div></div>
<div id="mw-inspect"></div></div>
<div class="mw-row mw-bottom"><span id="mw-note" role="status"></span><span id="mw-save" class="dim"></span><button id="mw-reload">重新加载</button></div>`;
const board = $("#mw-board"),
    space = $("#mw-space"),
    world = $("#mw-world"),
    svg = $("#mw-lines"),
    side = $("#mw-inspect");
const tabDevices = button(tabs, "设备诊断", () => show(false)),
    tabMap = button(tabs, "线束图", () => show(true));
let g = emptyWiring(),
    entries = [],
    last = {},
    file = "",
    revision = "",
    pending,
    dirty = false,
    blocked = true;
let selection,
    armed,
    scale = 1,
    history = [],
    future = [],
    fitPending = true;
const blocks = new Map(),
    contacts = new Map(),
    badges = new Map();
function show(active) {
    editor.hidden = !active;
    for (const selector of ["#content", ".agent"]) $(selector).hidden = active;
    tabDevices.setAttribute("aria-pressed", String(!active));
    tabMap.setAttribute("aria-pressed", String(active));
    if (active) {
        if (fitPending) fit();
        else layout();
    }
}
function note(msg, bad = false) {
    $("#mw-note").textContent = msg;
    $("#mw-note").className = bad ? "bad" : "dim";
}
function controls() {
    $("#mw-add").disabled = blocked;
    $("#mw-import").disabled = blocked || !entries.length;
    $("#mw-pick").disabled = blocked || dirty || !!pending;
    $("#mw-check").disabled = blocked;
    $("#mw-undo").disabled = blocked || !history.length;
    $("#mw-redo").disabled = blocked || !future.length;
    $("#mw-save").textContent = blocked ? "未保存" : dirty || pending ? "保存中…" : revision === "new" ? "编辑后自动保存" : "已保存";
    $("#mw-save").title = file;
}
function flush() {
    if (!dirty || pending || blocked) return;
    pending = crypto.randomUUID();
    dirty = false;
    controls();
    vscode.postMessage({ type: "wiring.save", graph: g, revision, file, token: pending });
}
function change(action, args = [], options = {}, after) {
    if (blocked) {
        note("请先解决文件错误并重新加载", true);
        return;
    }
    try {
        if (action === "add" || action === "import") options.columns = board.clientWidth < 850 ? "2" : "3";
        const updated = edit(g, action, args, options, entries);
        history.push(g);
        if (history.length > 60) history.shift();
        future = [];
        g = updated;
        armed = null;
        dirty = true;
        selection = typeof after === "function" ? after() : after;
        render();
        flush();
        note("点击两个接口连线，点击线号可修改编号");
        return true;
    } catch (e) {
        note(e.message, true);
        return false;
    }
}
function travel(from, to) {
    if (blocked || !from.length) return;
    to.push(g);
    g = from.pop();
    selection = armed = null;
    dirty = true;
    render();
    flush();
    note("线束图已更新");
}
function select(kind, id) {
    if (blocked) return;
    selection = kind ? { kind, id } : null;
    armed = null;
    highlight();
    inspect();
    note("点击接口连线，拖动标题移动模块");
}
function highlight() {
    for (const [id, b] of blocks) b.classList.toggle("selected", selection?.id === id || (selection?.kind === "port" && b.contains(contacts.get(selection.id))));
    for (const [id, b] of contacts) b.classList.toggle("armed", armed === id);
    for (const [id, b] of badges) b.classList.toggle("selected", selection?.id === id);
}
function connect(id) {
    if (armed === id) {
        armed = null;
        highlight();
        note("已取消连线");
        return;
    }
    if (!armed) {
        const { m, p } = endpoint(g, id);
        select("port", id);
        armed = id;
        highlight();
        note(`已选 ${m.name} · ${p.name}，点击另一端连接，Esc 取消`);
        return;
    }
    const existing = g.wires.find((w) => [w.from, w.to].includes(id) && [w.from, w.to].includes(armed));
    if (existing) {
        select("wire", existing.id);
        return;
    }
    if (change("connect", [armed, id], {}, () => ({ kind: "wire", id: g.wires.at(-1).id }))) focusName();
}
function focusName() {
    const input = side.querySelector("input");
    if (input) {
        input.focus({ preventScroll: true });
        input.select();
        if (window.innerWidth <= 760) input.scrollIntoView({ block: "nearest" });
    }
}
function inspect() {
    side.replaceChildren();
    const heading = (title) => el(side, "h2", title);
    const line = (txt, cls = "dim") => el(side, "p", txt, cls);
    const field = (title, value, max = 60) => {
        const input = el(el(side, "label", title), "input");
        input.value = value;
        input.maxLength = max;
        input.onfocus = () => input.select();
        input.setAttribute("aria-label", title);
        input.onkeydown = (e) => {
            if (e.key === "Enter") side.querySelector(".primary")?.click();
        };
        return input;
    };
    const pick = (title, choices, value) => {
        const menu = el(el(side, "label", title), "select");
        menu.setAttribute("aria-label", title);
        for (const [id, title] of choices) menu.add(new Option(title, id));
        menu.value = value;
        return menu;
    };
    const actions = (save, remove, label = "删除") => {
        const row = el(side, "div", null, "mw-row");
        button(row, "应用", save, "primary");
        button(
            row,
            label,
            () => {
                row.replaceChildren();
                button(row, "确认" + label, remove, "mw-del");
                button(row, "取消", inspect);
            },
            "mw-del",
        );
    };
    const jump = (w) =>
        button(
            side,
            "线号 " + w.number,
            () => {
                select("wire", w.id);
                center(badges.get(w.id));
            },
            "mw-chip",
        );
    if (blocked) {
        heading("线束文件不可用");
        line("请检查下方提示，处理后重新加载。");
        return;
    }
    if (!selection) {
        heading("线束与接口");
        line(`${g.modules.length} 个模块 · ${g.wires.length} 条线束`);
        for (const [title, color] of [
            ["输入 / 输出 · 电源", "power"],
            ["信号线 · 默认 CAN", "signal"],
        ]) {
            const row = line("");
            el(row, "span", "", "mw-key").style.setProperty("--wire", `var(--${color})`);
            row.append(title);
        }
        line("拖动模块标题可移动。点击两个接口连线，点击线号可编辑。");
        line("拖动画布平移，按住 Ctrl 滚轮缩放。");
        for (const w of g.wires) jump(w);
        const t = field("自定义接口类型", "", 32);
        t.placeholder = "如 RS485";
        button(side, "添加类型", () => change("type", [t.value.trim()]), "primary");
        if (g.types.length) line(g.types.join(" · "));
        return;
    }
    const { kind, id } = selection;
    if (kind === "wire") {
        const w = g.wires.find((w) => w.id === id),
            desc = describe(g, w);
        heading("线束属性");
        line(desc.type);
        line(desc.from + " — " + desc.to, "");
        const num = field("线束编号", w.number, 16);
        actions(
            () => change("number", [w.id, num.value.trim()], {}, selection),
            () => change("disconnect", [id]),
            "断开",
        );
        line("虚线表示关联设备有告警，需现场核查线束。");
        return;
    }
    if (kind === "module") {
        const m = g.modules.find((m) => m.id === id);
        heading("模块属性");
        const name = field("模块名称", m.name);
        const match = entries.find((t) => t.key === m.binding && t.identity === m.identity);
        const choices = [["", "不绑定"], ...entries.map((t) => [t.key, t.name + " · " + t.key])];
        if (m.binding && !match) choices.push(["stale", "原设备已变更，需核对"]);
        const binding = pick("关联诊断设备", choices, match?.key ?? (m.binding ? "stale" : ""));
        actions(
            () => change("module", [id], { name: name.value.trim(), ...(binding.value !== "stale" ? { bind: binding.value } : {}) }, selection),
            () => change("remove", [id]),
            "删除模块",
        );
        if (match) {
            line(match.name);
            if (match.powerCable || match.signalCable) line("诊断配置线号 " + [match.powerCable, match.signalCable].filter(Boolean).join(" / "));
            el(side, "p").id = "mw-detail";
            updateLive();
        }
        for (const w of cables(g, m)) jump(w);
        button(side, "＋ 接口", () => select("new", m.id), "mw-chip");
        return;
    }
    const current = kind === "new" ? null : endpoint(g, id);
    const m = current?.m ?? g.modules.find((m) => m.id === id),
        p = current?.p;
    heading(p ? "接口属性" : "添加接口");
    line(m.name);
    const direction = pick("接口类别", Object.entries(kinds), p?.kind ?? "signal");
    const label = field("接口名称", p?.name ?? "");
    const type = field("接口类型", p?.type ?? "CAN", 32);
    type.setAttribute("list", "mw-types");
    const list = el(side, "datalist");
    list.id = "mw-types";
    for (const item of [...defaults, ...g.types]) el(list, "option").value = item;
    const hint = () => {
        label.placeholder = direction.value === "signal" ? "信号线" : "电源";
    };
    hint();
    direction.onchange = () => {
        if (["电源", "信号线"].includes(label.value)) label.value = "";
        hint();
        if (["电源", "CAN", ""].includes(type.value)) type.value = direction.value === "signal" ? "CAN" : "电源";
    };
    line("直接输入新类型即可保存，后续可从列表选择。");
    const apply = () => {
        const o = { kind: direction.value, type: type.value.trim() };
        if (!o.type) {
            note("请填写接口类型", true);
            return;
        }
        if (p) change("edit-port", [p.id], { ...o, name: label.value.trim() || label.placeholder }, { kind: "module", id: m.id });
        else change("port", [m.id, label.value.trim()], o, { kind: "module", id: m.id });
    };
    if (p) actions(apply, () => change("remove-port", [id]), "删除接口");
    else button(side, "添加接口", apply, "primary");
}
function layout() {
    if (editor.hidden) return;
    const width = Math.max((board.clientWidth - 1) / scale, ...g.modules.map((m) => m.x + 268));
    const height = Math.max((board.clientHeight - 1) / scale, ...g.modules.map((m) => m.y + blocks.get(m.id).offsetHeight + 50));
    world.style.width = width + "px";
    world.style.height = height + "px";
    world.style.transform = `scale(${scale})`;
    space.style.width = width * scale + "px";
    space.style.height = height * scale + "px";
    board.style.backgroundSize = `${20 * scale}px ${20 * scale}px`;
    $("#mw-zoom").textContent = Math.round(100 * scale) + "%";
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    const root = world.getBoundingClientRect();
    function anchor(id) {
        const btn = contacts.get(id),
            r = btn.querySelector(".mw-dot").getBoundingClientRect();
        return [(r.left + r.width / 2 - root.left) / scale, (r.top + r.height / 2 - root.top) / scale, btn.parentElement.classList.contains("right") ? 1 : -1];
    }
    const centers = [];
    const rects = [...blocks.values()].map((node) => ({ left: node.offsetLeft, right: node.offsetLeft + node.offsetWidth, top: node.offsetTop, bottom: node.offsetTop + node.offsetHeight }));
    for (const w of g.wires) {
        const [x, y, sign] = anchor(w.from),
            [a, b, end] = anchor(w.to);
        const badge = badges.get(w.id),
            curve = badge.curve;
        const bend = Math.max(35, Math.abs(a - x) * 0.54);
        let d = `M${x},${y} C${x + sign * bend},${y} ${a + end * bend},${b} ${a},${b}`;
        const obstacles = rects.filter((r) => r.left > Math.min(x, a) + 5 && r.right < Math.max(x, a) - 5 && r.top < Math.max(y, b) + 12 && r.bottom > Math.min(y, b) - 12);
        if (sign === end || (a - x) * sign < 0 || obstacles.length) {
            const first = contacts.get(w.from).closest(".mw-module"),
                second = contacts.get(w.to).closest(".mw-module");
            const bottom = Math.max(first.offsetTop + first.offsetHeight, second.offsetTop + second.offsetHeight, ...obstacles.map((r) => r.bottom)) + 24;
            const mid = sign === end ? (sign > 0 ? Math.max(x, a) + 34 : Math.min(x, a) - 28) : 0;
            if (sign === end && Math.abs(y - b) > 30 && Math.abs(x - a) < 215) d = `M${x},${y} H${mid} V${b} H${a}`;
            else d = `M${x},${y} h${sign * 22} V${bottom} H${a + end * 22} V${b} H${a}`;
        }
        curve.setAttribute("d", d);
        const length = curve.getTotalLength();
        let mid = curve.getPointAtLength(length / 2);
        for (const fraction of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75]) {
            const p = curve.getPointAtLength(length * fraction);
            const half = badge.offsetWidth / 2 + 3;
            if (centers.some((c) => Math.abs(c.x - p.x) < c.half + half && Math.abs(c.y - p.y) < 24)) continue;
            if (rects.some((r) => p.x + half > r.left && p.x - half < r.right && p.y + 11 > r.top && p.y - 11 < r.bottom)) continue;
            mid = p;
            break;
        }
        centers.push({ x: mid.x, y: mid.y, half: badge.offsetWidth / 2 + 3 });
        badge.style.left = mid.x + "px";
        badge.style.top = mid.y + "px";
    }
}
function fit(manual = false) {
    if (editor.hidden || !board.clientWidth) {
        fitPending = true;
        return;
    }
    fitPending = false;
    scale = Math.max(
        manual ? 0.25 : 0.8,
        Math.min(1, (board.clientWidth - 2) / Math.max(1, ...g.modules.map((m) => m.x + 268)), (board.clientHeight - 2) / Math.max(1, ...g.modules.map((m) => m.y + blocks.get(m.id).offsetHeight + 50))),
    );
    layout();
    board.scrollTo(0, 0);
}
function zoom(multiplier) {
    const next = Math.max(0.25, Math.min(2, scale * multiplier));
    const x = (board.scrollLeft + board.clientWidth / 2) / scale,
        y = (board.scrollTop + board.clientHeight / 2) / scale;
    scale = next;
    layout();
    board.scrollTo(x * scale - board.clientWidth / 2, y * scale - board.clientHeight / 2);
}
function center(node) {
    if (node) board.scrollTo((node.offsetLeft + node.offsetWidth / 2) * scale - board.clientWidth / 2, (node.offsetTop + node.offsetHeight / 2) * scale - board.clientHeight / 2);
}
function drag(handle, m, node) {
    handle.onpointerdown = (e) => {
        if (blocked || e.button !== 0) return;
        e.preventDefault();
        select("module", m.id);
        handle.setPointerCapture(e.pointerId);
        let x = m.x,
            y = m.y;
        handle.onpointermove = (event) => {
            x = Math.max(32, Math.round(m.x + (event.clientX - e.clientX) / scale));
            y = Math.max(10, Math.round(m.y + (event.clientY - e.clientY) / scale));
            node.style.left = x + "px";
            node.style.top = y + "px";
            layout();
        };
        handle.onlostpointercapture = () => {
            handle.onpointermove = null;
            if ((x !== m.x || y !== m.y) && blocks.get(m.id) === node) change("module", [m.id], { x, y }, { kind: "module", id: m.id });
        };
    };
}
function render() {
    world.replaceChildren(svg);
    svg.replaceChildren();
    blocks.clear();
    badges.clear();
    contacts.clear();
    $("#mw-empty").hidden = !!g.modules.length || blocked;
    const byPort = new Map(g.modules.flatMap((m) => m.ports.map((p) => [p.id, m])));
    for (const m of g.modules) {
        const node = el(world, "article", null, "mw-module");
        blocks.set(m.id, node);
        node.style.left = m.x + "px";
        node.style.top = m.y + "px";
        const head = el(node, "div", null, "mw-head");
        head.setAttribute("role", "button");
        head.tabIndex = 0;
        head.onkeydown = (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                select("module", m.id);
                focusName();
            }
        };
        el(head, "span", "⠿", "dim");
        el(head, "strong", m.name).title = m.name;
        drag(head, m, node);
        const state = el(node, "div", null, "mw-status");
        state.onclick = () => select("module", m.id);
        for (const p of m.ports) {
            const link = g.wires.find((w) => w.from === p.id || w.to === p.id);
            const other = link && byPort.get(link.from === p.id ? link.to : link.from);
            const right = p.kind === "out" || (p.kind === "signal" && (other ? m.x < other.x : m.x < 300));
            const row = el(node, "div", null, "mw-port" + (right ? " right" : ""));
            row.style.setProperty("--wire", p.kind === "signal" ? "var(--signal)" : "var(--power)");
            const btn = button(row, "", () => connect(p.id), "mw-contact" + (link ? " linked" : ""));
            contacts.set(p.id, btn);
            btn.title = `${m.name} · ${p.name} · ${kinds[p.kind]} · ${p.type}`;
            btn.setAttribute("aria-label", btn.title);
            el(btn, "i", null, "mw-dot");
            el(btn, "span", p.name);
            el(btn, "small", p.kind === "signal" ? p.type : kinds[p.kind] + (p.type === p.name ? "" : " · " + p.type));
            button(row, "✎", () => select("port", p.id), "mw-pencil").setAttribute("aria-label", "编辑 " + p.name);
        }
        button(
            node,
            "＋ 接口",
            () => {
                select("new", m.id);
                focusName();
            },
            "mw-new-port",
        );
    }
    for (const w of g.wires) {
        const desc = describe(g, w),
            signal = endpoint(g, w.from).p.kind === "signal";
        const color = signal ? "var(--signal)" : "var(--power)";
        const curve = document.createElementNS("http://www.w3.org/2000/svg", "path");
        svg.append(curve);
        curve.setAttribute("fill", "none");
        curve.setAttribute("stroke-width", "2.5");
        curve.style.stroke = color;
        const badge = button(
            world,
            w.number,
            () => {
                select("wire", w.id);
                focusName();
            },
            "mw-number",
        );
        badge.style.setProperty("--wire", color);
        badge.title = `线号 ${w.number} · ${desc.from} — ${desc.to} · ${desc.type}`;
        badge.curve = curve;
        badges.set(w.id, badge);
    }
    highlight();
    inspect();
    controls();
    updateLive();
    decorateTable();
    layout();
}
const states = { online: "在线", offline: "离线", unseen: "未观测", active: "有反馈", errors: "有收发错误", "bus-off": "Bus-Off", "no-feedback": "无在线反馈" };
function updateLive() {
    const warning = new Set();
    for (const item of feedback(g, last.result, last.mode === "live")) {
        const badge = blocks.get(item.id)?.querySelector(".mw-status");
        if (!badge) continue;
        const warn = ["offline", "errors", "bus-off", "no-feedback"].includes(item.state) || item.alerts.length > 0;
        if (warn) item.wires.forEach((n) => warning.add(n));
        const text = !item.binding ? "未关联诊断" : last.mode === "stale" ? "采样停滞" : (states[item.state] ?? "未观测");
        badge.className = "mw-status " + (warn ? "warn" : ["online", "active"].includes(item.state) ? "good" : "dim");
        badge.textContent = text + (item.hz != null ? ` · ${item.hz.toFixed(1)} Hz` : "") + (item.alerts.length ? " · " + item.alerts.join("、") : "");
        if (selection?.id === item.id && $("#mw-detail")) $("#mw-detail").textContent = [badge.textContent, item.advice].filter(Boolean).join(" · ");
    }
    for (const w of g.wires) {
        const badge = badges.get(w.id);
        if (!badge) continue;
        badge.classList.toggle("alert", warning.has(w.number));
        badge.curve.setAttribute("stroke-dasharray", warning.has(w.number) ? "6 4" : "none");
    }
    layout();
}
function decorateTable() {
    for (const el of document.querySelectorAll("#content .mw-jump")) el.remove();
    if (!last.result) return;
    const rows = [...last.result.motors.map((x) => ["motors", x]), ...last.result.devices.map((x) => ["devices", x])];
    document.querySelectorAll("#content tbody tr").forEach((tr, i) => {
        if (!rows[i]) return;
        const [group, row] = rows[i];
        const binding = group + ":" + row.slot;
        const m = g.modules.find((m) => m.binding === binding && m.identity === entries.find((t) => t.key === binding)?.identity);
        if (!m) return;
        const cell = tr.cells[3],
            links = cables(g, m);
        if (cell.textContent === "—") cell.replaceChildren();
        const jump = (kind, id) => {
            show(true);
            select(kind, id);
            center(blocks.get(m.id));
        };
        button(cell, "查看 " + m.name, () => jump("module", m.id), "mw-jump");
        for (const w of links) button(cell, "#" + w.number, () => jump("wire", w.id), "mw-jump");
    });
}
$("#mw-add").onclick = () => {
    let i = g.modules.length + 1;
    while (g.modules.some((m) => m.name === "模块 " + i)) i++;
    if (change("add", ["模块 " + i], {}, () => ({ kind: "module", id: g.modules.at(-1).id }))) {
        center(blocks.get(selection.id));
        focusName();
    }
};
$("#mw-pick").onclick = () => vscode.postMessage({ type: "wiring.pick", file, revision });
$("#mw-import").onclick = () => {
    if (change("import")) {
        fit();
        note("已导入未绑定设备，实际接线请按实物连接");
    }
};
$("#mw-undo").onclick = () => travel(history, future);
$("#mw-redo").onclick = () => travel(future, history);
$("#mw-check").onclick = () => {
    select();
    const warnings = check(g, entries);
    side.replaceChildren();
    el(side, "h2", "连接检查");
    el(side, "p", warnings.length ? warnings.length + " 项待核对" : "没有发现未接接口或失效的绑定");
    for (const w of warnings) el(side, "p", w, "warn");
    el(side, "p", "仅检查图中配置，不能确认实体通断或电压是否匹配。", "dim");
};
$("#mw-reload").onclick = () => vscode.postMessage({ type: "wiring.ready" });
$("#mw-fit").onclick = () => fit(true);
$("#mw-plus").onclick = () => zoom(1.2);
$("#mw-minus").onclick = () => zoom(1 / 1.2);
board.onwheel = (e) => {
    if (e.ctrlKey) {
        e.preventDefault();
        zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    }
};
board.onpointerdown = (e) => {
    if (e.target.closest(".mw-module,.mw-number") || e.button !== 0) return;
    select();
    board.setPointerCapture(e.pointerId);
    const x = board.scrollLeft,
        y = board.scrollTop;
    board.onpointermove = (f) => board.scrollTo(x + e.clientX - f.clientX, y + e.clientY - f.clientY);
    board.onlostpointercapture = () => {
        board.onpointermove = null;
    };
};
window.addEventListener("keydown", (e) => {
    if (editor.hidden) return;
    if (e.key === "Escape") select();
    if (e.target.matches("input,select,textarea")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        (e.shiftKey ? $("#mw-redo") : $("#mw-undo")).click();
    }
});
window.addEventListener("message", ({ data }) => {
    if (data.type === "wiring.picked") {
        if (blocked || dirty || pending || data.file !== file || data.revision !== revision)
            return note("工程、车辆或线束图已变化，请重新导入", true);
        future = [];
        travel([data.graph], history);
        fit();
        return note("已导入线束图，可撤销。请检查设备绑定。");
    }
    if (data.type === "wiring.show") return show(data.show);
    if (data.type === "wiring.load") {
        if (file === data.file && (pending || dirty) && !blocked) return;
        if (file === data.file && revision === data.revision && !blocked) {
            entries = data.entries;
            inspect();
            updateLive();
            decorateTable();
            if (data.show) show(true);
            return;
        }
        file = data.file;
        revision = data.revision;
        g = data.graph;
        entries = data.entries;
        blocked = dirty = false;
        pending = selection = armed = null;
        history = [];
        future = [];
        fitPending = true;
        render();
        if (data.show) show(true);
        else if (!editor.hidden) fit();
        note(data.warning || "拖动模块标题移动，点击两个接口连线", !!data.warning);
    } else if (data.type === "wiring.saved" && data.token === pending) {
        pending = null;
        revision = data.revision;
        flush();
        controls();
    } else if (data.type === "wiring.error") {
        if (data.token && data.token !== pending) return;
        if (data.blocked) {
            g = emptyWiring();
            file = "";
            entries = [];
            selection = armed = null;
        }
        blocked = true;
        pending = null;
        dirty = false;
        render();
        note(data.error, true);
        if (data.show) show(true);
    } else if (data.mode) {
        last = data;
        updateLive();
        decorateTable();
    }
});
new ResizeObserver(() => layout()).observe(board);
show(false);
controls();
vscode.postMessage({ type: "wiring.ready" });
