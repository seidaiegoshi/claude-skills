#!/usr/bin/env node
// 報告の中身（JSON）をひな形に流し込み、画像ごと1つの HTML にしてブラウザで開く。
// 使い方: node build.cjs <中身.json> [--out-dir <フォルダ>] [--no-open]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, spawn } = require("node:child_process");

const argv = process.argv.slice(2);
const src = argv[0];
const i = argv.indexOf("--out-dir");
const outDir = path.resolve(i === -1 ? path.join(os.homedir(), ".cache", "visual-reports") : argv[i + 1] || "");
const stop = (lines) => {
  console.error([].concat(lines).join("\n"));
  process.exit(1);
};
if (!src || src.startsWith("--")) stop("使い方: node build.cjs <中身.json> [--out-dir <フォルダ>] [--no-open]");

const base = path.dirname(path.resolve(src));
const data = JSON.parse(fs.readFileSync(src, "utf8"));
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

const errors = [];
const need = (ok, msg) => ok || errors.push(`- ${msg}`);
const text = (v) => typeof v === "string" && v.trim() !== "";
const pcts = (v, n) => Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && x >= 0 && x <= 100);
const image = (v, at) => {
  if (!text(v)) return need(false, `${at}: image が無い`);
  need(MIME[path.extname(v).toLowerCase()], `${at}: 使える画像は jpg・png・webp（${v}）`);
  need(fs.existsSync(path.resolve(base, v)), `${at}: 画像が見つからない（${v}）`);
};
const list = (v) => (Array.isArray(v) ? v : []);

const CHECK = {
  background(s, at) {
    need(text(s.problem?.text), `${at}: problem.text（困っていたこと）が無い`);
    need(text(s.goal?.text), `${at}: goal.text（目指したこと）が無い`);
    if (s.situation) need(text(s.situation.text), `${at}: situation.text が無い`);
  },
  notes(s, at) {
    const n = list(s.items);
    need(n.length >= 1 && n.length <= 6 && n.every((x) => text(x.text)), `${at}: items は text のある1〜6個（多ければ画面を分ける）`);
  },
  can(s, at) {
    need(text(s.action), `${at}: action が無い`);
    need(text(s.result?.label), `${at}: result.label が無い`);
  },
  compare(s, at) {
    for (const k of ["before", "after"]) {
      const d = s[k] || {};
      need(text(d.text), `${at}: ${k}.text が無い`);
      const kinds = ["image", "steps", "missing"].filter((x) => d[x]);
      need(kinds.length === 1, `${at}: ${k} は image・steps・missing（撮れなかった理由）のどれか1つ`);
      if (d.image) image(d.image, `${at} ${k}`);
      if (d.steps) need(list(d.steps).length >= 1 && list(d.steps).length <= 5 && list(d.steps).every(text), `${at}: ${k}.steps は1〜5個の文`);
      if (d.focus) need(pcts(d.focus, 4), `${at}: ${k}.focus は [左, 上, 幅, 高さ] の%`);
    }
  },
  demo(s, at) {
    need(list(s.frames).length >= 1 && list(s.frames).length <= 4, `${at}: frames は1〜4枚`);
    list(s.frames).forEach((f, n) => {
      need(text(f.text), `${at}: ${n + 1}枚目の text が無い`);
      image(f.image, `${at} ${n + 1}枚目`);
      if (f.click) need(pcts(f.click, 2), `${at}: ${n + 1}枚目の click は [横, 縦] の%`);
    });
  },
  flow(s, at) {
    need(list(s.nodes).length >= 2 && list(s.nodes).length <= 4, `${at}: nodes は2〜4個`);
    need(list(s.nodes).every((n) => text(n.label)), `${at}: nodes の label が無い`);
    need(list(s.nodes).some((n) => n.changed), `${at}: 今回変えた場所（changed）が1つも無い`);
  },
  checks(s, at) {
    const all = ["ok", "ng", "yet"].flatMap((k) => list(s[k]));
    need(all.length > 0 && all.every((x) => text(x.text)), `${at}: ok・ng・yet に text のある項目が要る`);
    need(list(s.ok).every((x) => text(x.note)), `${at}: ok の各項目には、何を実行して何を見たかを note に書く`);
  },
  decision(s, at) {
    const o = list(s.options);
    need(o.length === 2 || o.length === 3, `${at}: options は2〜3個`);
    need(o.every((x) => text(x.label) && text(x.effect)), `${at}: options には label と effect が要る`);
    need(o.filter((x) => x.recommended).length === 1, `${at}: recommended は1つだけ`);
    need(s.rest === undefined || (Number.isInteger(s.rest) && s.rest >= 0), `${at}: rest は件数（整数）`);
  },
  done() {},
};

need(text(data.project), "project（どの作業場所の報告か）が無い");
need(text(data.title), "title（何の作業か）が無い");
const scenes = list(data.scenes);
need(scenes.length > 0, "scenes が無い");
scenes.forEach((s, n) => {
  const at = `${n + 1}画面目 ${s.type}`;
  need(text(s.title), `${at}: title（結論の1文）が無い`);
  if (!Object.hasOwn(CHECK, s.type)) return need(false, `${at}: type は ${Object.keys(CHECK).join("・")} のどれか`);
  CHECK[s.type](s, at);
  if (n < scenes.length - 1) need(s.type !== "decision" && s.type !== "done", `${at}: decision と done は最後の1画面だけ`);
});
need(["decision", "done"].includes(scenes.at(-1)?.type), "最後の画面は decision か done");
need(scenes.some((s) => s.type === "checks"), "checks（確認済み・未確認）は省けない");
if (errors.length) stop(["報告の中身を直してください:", ...errors]);

const hasNg = scenes.some((s) => list(s.ng).length);
if (hasNg && scenes.at(-1).type === "done") console.warn("注意: 失敗・注意があるのに「対応不要」で終わっています。本当に不要か確かめてください");

// 報告には画面の写しが入る。うっかりコミットされる場所には置かない
let near = outDir;
while (!fs.existsSync(near)) near = path.dirname(near);
const git = (...a) => spawnSync("git", ["-C", near, ...a], { encoding: "utf8" });
const now = new Date();
const two = (n) => String(n).padStart(2, "0");
const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
const name = `${stamp}-${data.project}-${data.title}`.replace(/[\\/:*?"<>|\s\u0000-\u001f]+/g, "_").slice(0, 70);
const out = path.join(outDir, `${name}.html`);
if (git("rev-parse", "--is-inside-work-tree").stdout?.trim() === "true" && git("check-ignore", "-q", out).status !== 0)
  stop(`出力先が git の管理対象に入っています: ${outDir}\n--out-dir で別の場所を指定してください`);

fs.mkdirSync(outDir, { recursive: true });
// 同じ画像は1回だけ埋め込み、各画面からは番号で指す
const files = [];
const refer = (v) => {
  const file = path.resolve(base, v);
  if (!files.includes(file)) files.push(file);
  return files.indexOf(file);
};
const body = JSON.parse(JSON.stringify(data, (k, v) => (k === "image" && v ? refer(v) : v)));
const template = fs.readFileSync(path.join(__dirname, "template.html"), "utf8");
// Claude アプリの表示画面は重い HTML を開けない（約710KBは開けて、約1MBは開けなかった）。
// 自分のブラウザで開くときは制限が無いので、縮めるのはブラウザを開けない環境だけ
const LIMIT = 700 * 1000;
const noScreen = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const render = (images) => {
  body.images = images.map((x) => `data:${x.type};base64,${x.bytes.toString("base64")}`);
  return template.replace("/*REPORT*/", () => JSON.stringify(body).replace(/</g, "\\u003c"));
};

// 重すぎるときは、収まるまで画像を段階的に縮める（元の画像から作り直すので、劣化は重ならない）
async function fit() {
  const originals = files.map((f) => ({ type: MIME[path.extname(f).toLowerCase()], bytes: fs.readFileSync(f) }));
  let html = render(originals);
  if (!noScreen || Buffer.byteLength(html) <= LIMIT) return html;
  let browser;
  try {
    const { loadPlaywright, toWebp } = require("./capture.cjs");
    browser = await loadPlaywright().chromium.launch();
    const context = await browser.newContext();
    for (const [width, quality] of [[1600, 0.8], [1280, 0.7], [1000, 0.6], [800, 0.5]]) {
      const images = [];
      for (const x of originals) {
        const bytes = await toWebp(context, x.bytes, { type: x.type, width, quality });
        images.push(bytes.length < x.bytes.length ? { type: "image/webp", bytes } : x);
      }
      html = render(images);
      if (Buffer.byteLength(html) <= LIMIT) {
        console.log(`画像を幅${width}に縮めて 700KB 以内に収めました`);
        return html;
      }
    }
  } catch (e) {
    console.warn(`画像を縮められませんでした（${e.message}）`);
  } finally {
    await browser?.close();
  }
  console.warn("注意: 700KB を超えています。アプリの表示画面では開けないことがあります。画像を減らすか、報告を2つに分けてください");
  return html;
}

fit().then((html) => {
  fs.writeFileSync(out, html, { mode: 0o600 });
  console.log(`作成: ${out}（${Math.round(fs.statSync(out).size / 1024)}KB）`);
  open();
});

function open() {
  if (argv.includes("--no-open")) process.exit(0);
  const [cmd, args] =
    process.platform === "darwin" ? ["open", [out]] : process.platform === "win32" ? ["explorer.exe", [out]] : ["xdg-open", [out]];
  const failed = (why) => {
    console.log(`ブラウザは開けていません（${why}）。上のファイルをユーザーに渡してください`);
    process.exit(0);
  };
  if (noScreen) failed("画面の無い環境");
  const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
  child.on("error", (e) => failed(e.message));
  // Windows の explorer は成功でも 0 以外を返すので、終了コードを見ない
  child.on("exit", (code) => {
    if (code && process.platform !== "win32") failed(`${cmd} が ${code} で終了`);
    console.log("ブラウザで開く指示を出しました");
    process.exit(0);
  });
  setTimeout(() => {
    child.unref();
    console.log("ブラウザで開く指示を出しました");
    process.exit(0);
  }, 3000);
}
