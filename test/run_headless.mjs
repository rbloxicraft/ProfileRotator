// Lance le banc d'essai dans Chrome/Edge headless via le protocole DevTools,
// attend la fin du script (window.__done), récupère les erreurs console,
// le JSON de résultats et une capture pleine page.
// Usage : node test/run_headless.mjs [harness.html]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const [pageAndQuery, hash = ""] = (process.argv[2] ?? "harness.html").split("#");
const [pageFile, query = ""] = pageAndQuery.split("?");
const page = pathToFileURL(path.resolve(root, pageFile)).href + (query ? "?" + query : "") + (hash ? "#" + hash : "");
const tmp = path.join(process.env.LOCALAPPDATA ?? "", "Temp", "opencode");
fs.mkdirSync(tmp, { recursive: true });
const tag = (pageFile.replace(/\.html?$/i, "") + (query ? "-" + query.replace(/[^a-z0-9]+/gi, "-") : "") + (hash ? "-" + hash : "")).replace(/[^a-z0-9-]/gi, "");

const candidates = [
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`
];
const browser = candidates.find(p => fs.existsSync(p));
if (!browser) { console.error("Ni Chrome ni Edge introuvable"); process.exit(2); }

const port = 9300 + Math.floor(Math.random() * 500);
const profile = path.join(tmp, "pr-headless-profile-" + tag);
const child = spawn(browser, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--allow-file-access-from-files",
    "--window-size=1100,900", "about:blank"
], { stdio: "ignore" });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getWs() {
    for (let i = 0; i < 50; i++) {
        try {
            const r = await fetch(`http://127.0.0.1:${port}/json/list`);
            const list = await r.json();
            const t = list.find(x => x.type === "page");
            if (t) return t.webSocketDebuggerUrl;
        } catch { /* pas encore prêt */ }
        await sleep(200);
    }
    throw new Error("DevTools injoignable");
}

let status = 0;
try {
    const ws = new WebSocket(await getWs());
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = ev => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
        else if (msg.method) events.push(msg);
    };
    const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });

    await send("Runtime.enable");
    await send("Page.enable");
    await send("Page.navigate", { url: page });

    let done = false, preShot = false;
    for (let i = 0; i < 360 && !done; i++) { // jusqu'à 3 minutes : le banc d'essai s'est allongé
        await sleep(500);
        const r = await send("Runtime.evaluate", { expression: "!!window.__done", returnByValue: true });
        done = r.result?.result?.value === true;
        // pages en deux temps (aperçu avant validation) : capture dès que la page signale __pre, puis on la laisse continuer
        if (!preShot) {
            const p = await send("Runtime.evaluate", { expression: "!!window.__pre", returnByValue: true });
            if (p.result?.result?.value === true && !done) {
                preShot = true;
                const shot = await send("Page.captureScreenshot", { format: "png" });
                fs.writeFileSync(path.join(tmp, tag + "-pre.png"), Buffer.from(shot.result.data, "base64"));
                await send("Runtime.evaluate", { expression: "window.__pre = false; window.__go && window.__go(); true" });
            }
        }
    }
    const errors = events.filter(e => e.method === "Runtime.exceptionThrown" || (e.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(e.params.type)))
        .map(e => e.method === "Runtime.exceptionThrown"
            ? "EXCEPTION: " + (e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text)
            : `${e.params.type}: ` + e.params.args.map(a => a.value ?? a.description).join(" "));
    const out = await send("Runtime.evaluate", { expression: "document.getElementById('out').textContent", returnByValue: true });
    const json = out.result?.result?.value ?? "";
    fs.writeFileSync(path.join(tmp, tag + ".json"), json);
    fs.writeFileSync(path.join(tmp, tag + "-errors.txt"), errors.join("\n"));

    // capture pleine page
    const metrics = await send("Page.getLayoutMetrics");
    const h = Math.min(6000, Math.ceil(metrics.result.cssContentSize?.height ?? metrics.result.contentSize.height));
    await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: h, deviceScaleFactor: 1, mobile: false });
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    fs.writeFileSync(path.join(tmp, tag + ".png"), Buffer.from(shot.result.data, "base64"));

    console.log(`done=${done} screenshot=${path.join(tmp, tag + ".png")} (${h}px)`);
    console.log(`errors=${errors.length}`); errors.forEach(e => console.log("  " + e));
    const res = await send("Runtime.evaluate", { expression: "JSON.stringify(window.__result ?? null)", returnByValue: true });
    if (res.result?.result?.value && res.result.result.value !== "null") console.log(`result=${res.result.result.value}`);
    try {
        const o = JSON.parse(json);
        const fails = o.checks.filter(c => !c.ok);
        console.log(`checks=${o.checks.length} failed=${fails.length}`);
        fails.forEach(c => console.log(`  FAIL ${c.label} — ${c.detail}`));
        const expected = await send("Runtime.evaluate", { expression: "window.__expectedErrorCount ?? 0", returnByValue: true });
        const unexpectedErrors = errors.length - (expected.result?.result?.value ?? 0);
        status = fails.length || !done || unexpectedErrors ? 1 : 0;
    } catch { console.log("json indisponible: " + json.slice(0, 200)); status = 1; }
    ws.close();
} catch (e) {
    console.error(String(e)); status = 1;
} finally {
    child.kill();
}
process.exit(status);
