// 手元の Chrome を画面なしで動かし、HTML を PNG に撮る。Playwright が無くても動く。
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

function findChrome() {
  const home = os.homedir();
  const env = process.env;
  const found = [env.CHROME_PATH];
  for (const root of ["/Applications", path.join(home, "Applications")])
    for (const app of ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"])
      found.push(path.join(root, `${app}.app`, "Contents", "MacOS", app));
  for (const root of [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean))
    found.push(path.join(root, "Google/Chrome/Application/chrome.exe"), path.join(root, "Microsoft/Edge/Application/msedge.exe"));
  for (const dir of (env.PATH || "").split(path.delimiter).filter(Boolean))
    for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"])
      found.push(path.join(dir, name));
  // Playwright が入れたもの
  found.push("/opt/pw-browsers/chromium");
  for (const root of [env.PLAYWRIGHT_BROWSERS_PATH, path.join(home, ".cache/ms-playwright"), path.join(home, "Library/Caches/ms-playwright"), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "ms-playwright")]) {
    if (!root || !fs.existsSync(root)) continue;
    for (const d of fs.readdirSync(root).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse())
      for (const sub of fs.readdirSync(path.join(root, d)).filter((x) => x.startsWith("chrome-")))
        for (const exe of ["chrome", "chrome.exe", "Chromium.app/Contents/MacOS/Chromium", "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"])
          found.push(path.join(root, d, sub, exe));
  }
  return found.find((f) => f && fs.existsSync(f) && fs.statSync(f).isFile());
}

async function shoot(html, width) {
  const exe = findChrome();
  if (!exe) throw new Error("Chrome が見つからない（場所が特別なら環境変数 CHROME_PATH に書く）");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "visual-report-chrome-"));
  const args = ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "--hide-scrollbars", "--disable-background-networking", "--disable-component-update", "--disable-sync"];
  if (process.platform === "linux" && process.getuid() === 0) args.push("--no-sandbox");
  const chrome = spawn(exe, args, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const waiting = new Map();
  let id = 0;
  let rest = "";
  let dead;
  const fail = (e) => {
    dead ||= e;
    for (const w of waiting.values()) w.reject(dead);
    waiting.clear();
  };
  const closed = new Promise((r) => chrome.once("close", r));
  chrome.on("error", fail);
  chrome.on("exit", () => fail(new Error("Chrome が途中で終わった")));
  chrome.stdio[3].on("error", fail);
  chrome.stdio[4].setEncoding("utf8").on("data", (d) => {
    const parts = (rest + d).split("\0");
    rest = parts.pop();
    for (const p of parts) {
      const m = JSON.parse(p);
      const w = waiting.get(m.id);
      if (!w) continue;
      waiting.delete(m.id);
      m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result);
    }
  });
  const timer = setTimeout(() => fail(new Error("Chrome が60秒以内に応えなかった")), 60000);
  let sessionId;
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (dead) return reject(dead);
      waiting.set(++id, { resolve, reject });
      chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }) + "\0");
    });
  try {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
    await send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 2, mobile: false });
    const { frameTree } = await send("Page.getFrameTree");
    await send("Page.setDocumentContent", { frameId: frameTree.frame.id, html });
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      awaitPromise: true,
      returnByValue: true,
      expression: "(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()));return Math.ceil(document.querySelector('main').getBoundingClientRect().height)})()",
    });
    if (exceptionDetails) throw new Error("画像を読み込めなかった（壊れているか、対応していない形式）");
    const height = result.value;
    const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    return { png: Buffer.from(data, "base64"), height };
  } finally {
    clearTimeout(timer);
    if (chrome.exitCode === null && chrome.pid) {
      chrome.kill();
      await Promise.race([closed, new Promise((r) => setTimeout(r, 3000))]);
      if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill("SIGKILL");
    }
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {} // 一時フォルダの消し残りで、できた画像を捨てない
  }
}

module.exports = { shoot };
