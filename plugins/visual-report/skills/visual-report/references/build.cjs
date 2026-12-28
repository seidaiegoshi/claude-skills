#!/usr/bin/env node
// 中身（JSON）から、セッションの「まとめ図」を1つの HTML にする。外部への通信はしない。
// 使い方: node build.cjs <中身.json> [--repo <作業しているリポジトリ>] [--out-dir <フォルダ>]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");
const { readPlace } = require("./place.cjs");
const { render, size } = require("./layout.cjs");
const { kinds } = require("./icons.cjs");

const argv = process.argv.slice(2);
const src = argv[0];
const stop = (lines) => {
  console.error([].concat(lines).join("\n"));
  process.exit(1);
};
const option = (name, otherwise) => {
  const at = argv.indexOf(name);
  if (at !== -1 && !argv[at + 1]) stop(`${name} の値が無い`);
  return path.resolve(at === -1 ? otherwise : argv[at + 1]);
};
if (!src || src.startsWith("--")) stop("使い方: node build.cjs <中身.json> [--repo <フォルダ>] [--out-dir <フォルダ>]");
const outDir = option("--out-dir", path.join(os.homedir(), ".cache", "visual-reports"));
const repo = option("--repo", ".");
if (!fs.statSync(repo, { throwIfNoEntry: false })?.isDirectory()) stop(`--repo のフォルダが無い: ${repo}`);
const base = path.dirname(path.resolve(src));
let data;
try {
  data = JSON.parse(fs.readFileSync(src, "utf8"));
} catch (e) {
  stop(`中身の JSON を読めません: ${e.message}`);
}

if (!data || typeof data !== "object" || Array.isArray(data)) stop("中身は { } で書く");

// ---- 中身の確認 ----
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const errors = [];
const need = (ok, msg) => ok || errors.push(`- ${msg}`);
const text = (v) => typeof v === "string" && v.trim() !== "";
const list = (v) => (Array.isArray(v) ? v : []);
// good は、スマホの1画面に収まる長さの目安（全角の字数。英数字は約0.6字）
const long = [];
const str = (v, at, max, good) => {
  if (!text(v)) return need(false, `${at} が無い`);
  if (good && size(v) > good) long.push(`- ${at}: ${Math.ceil(size(v))}字 → ${good}字以内`);
  need([...v].length <= max, `${at} が長い（${[...v].length}字。${max}字以内に）`);
};
const items = (v, at, max, { note, icon, keys = [], good = [] } = {}) => {
  need(v === undefined || Array.isArray(v), `${at} は配列で書く`);
  need(list(v).length <= max, `${at} は${max}個まで（似たものは1つにまとめる）`);
  list(v).forEach((x, n) => {
    only(x, `${at}[${n}]`, ["text", "note", ...(icon ? ["icon"] : []), ...keys]);
    str(x?.text, `${at}[${n}].text`, 30, good[0]);
    if (note || x?.note !== undefined) str(x?.note, `${at}[${n}].note${note ? "（何を実行して何を見たか）" : ""}`, 50, good[1]);
    if (icon) need(kinds.includes(x?.icon), `${at}[${n}].icon は次から選ぶ: ${kinds.join("・")}`);
  });
};

// 本文と補足が1行に並ぶ欄は、合わせた長さで見る
const pair = (v, at) => list(v).forEach((x, n) => {
  const sum = Math.ceil(size(x?.text) + size(x?.note));
  if (sum > 25) long.push(`- ${at}[${n}]: 本文と補足で${sum}字 → 24字以内`);
});

// 書き間違えた項目が、黙って図から消えるのを防ぐ
const only = (v, at, keys) => {
  if (v === undefined || v === null) return;
  if (typeof v !== "object" || Array.isArray(v)) return need(false, `${at || "中身"} は { } で書く`);
  for (const k of Object.keys(v)) need(keys.includes(k), `${at ? `${at}.` : ""}${k} という項目は無い（使えるのは ${keys.join("・")}）`);
};
only(data, "", ["project", "title", "issue", "pr", "purpose", "steps", "changes", "findings", "flow", "result", "checks", "notes", "decision", "done", "next"]);
only(data.issue, "issue", ["number", "title"]);
only(data.purpose, "purpose", ["goal", "problem"]);
only(data.result, "result", ["before", "after"]);
only(data.result?.before, "result.before", ["text", "image", "missing", "focus"]);
only(data.result?.after, "result.after", ["text", "image", "missing", "focus"]);
only(data.checks, "checks", ["ng", "ok", "yet"]);
only(data.decision, "decision", ["question", "options", "rest"]);
list(data.decision?.options).forEach((x, n) => only(x, `decision.options[${n}]`, ["label", "effect", "recommended"]));
list(data.steps).forEach((x, n) => only(x, `steps[${n}]`, ["text", "state"]));

str(data.project, "project（どの作業場所か）", 24, 12);
str(data.title, "title（いまどうなったかの1文）", 36, 24);
need(data.issue !== undefined, "issue が無い（対応する Issue が無ければ null と書く）");
if (data.issue) {
  need(Number.isInteger(data.issue.number), "issue.number は番号（整数）");
  str(data.issue.title, "issue.title", 60, 24);
}
if (data.flow !== undefined) {
  need(list(data.flow).length >= 2, "flow は2〜6個");
  items(data.flow, "flow", 6, { icon: true, keys: ["changed"], good: [7.5, 7.5] });
  if (data.changes) need(list(data.flow).some((x) => x?.changed), "flow に、今回変えた所（changed）が1つも無い");
}
need(data.pr == null || Number.isInteger(data.pr), "pr は番号（整数）");
if (data.purpose) {
  str(data.purpose.problem, "purpose.problem（課題）", 36, 20);
  str(data.purpose.goal, "purpose.goal（目的）", 36, 20);
}
if (data.steps !== undefined) {
  const s = list(data.steps);
  need(s.length >= 2 && s.length <= 6, "steps は2〜6個（多ければ古いものをまとめる）");
  s.forEach((x, n) => {
    str(x?.text, `steps[${n}].text`, 14, 10);
    need(["done", "now", "todo"].includes(x?.state), `steps[${n}].state は done・now・todo のどれか`);
  });
  need(s.filter((x) => x?.state === "now").length <= 1, "steps の now は1つまで");
  const order = s.map((x) => ["done", "now", "todo"].indexOf(x?.state));
  need(order.every((x, n) => !n || x >= order[n - 1]), "steps は done → now → todo の順に並べる");
}
const main = data.changes ? "changes" : "findings";
need(!!data.changes !== !!data.findings, "changes（変えたこと）か findings（調べて分かったこと）の、どちらか1つを書く");
need(list(data[main]).length >= 1, `${main} が無い（1〜6個）`);
items(data[main], main, 6, { icon: true });
pair(data[main], main);
const r = data.result;
if (r) {
  for (const k of ["before", "after"]) {
    const d = r[k] || {};
    str(d.text, `result.${k}.text`, 30, 12);
    need(!(d.image && d.missing), `result.${k} は image と missing（撮れなかった理由）のどちらか1つ`);
    if (d.missing) str(d.missing, `result.${k}.missing`, 50, 16);
    if (d.image !== undefined && !text(d.image)) need(false, `result.${k}.image は文字で書く`);
    else if (d.image) {
      need(MIME[path.extname(d.image).toLowerCase()], `result.${k}.image に使えるのは jpg・png・webp`);
      need(fs.statSync(path.resolve(base, d.image), { throwIfNoEntry: false })?.isFile(), `result.${k}.image が見つからない（${d.image}）`);
    }
    if (d.focus) need(Array.isArray(d.focus) && d.focus.length === 4 && d.focus.every((x) => typeof x === "number" && x >= 0 && x <= 100), `result.${k}.focus は [左, 上, 幅, 高さ] の%`);
  }
}
const c = data.checks || {};
need(!!data.checks, "checks（残っている問題 ng・確認済み ok・未確認 yet）は省けない。確かめることが無い会話なら {} と書く");
if (data.changes && !["ok", "ng", "yet"].some((k) => list(c[k]).length)) console.warn("注意: 変えたことがあるのに、確認が1つも書かれていません");
items(c.ok, "checks.ok", 4, { note: true, good: data.decision ? [11] : [11, 12] });
items(c.ng, "checks.ng", Infinity, { keys: ["at"], good: list(c.ng).length > 1 ? [] : [20, 20] }); // 失敗は数を理由に省かせない
if (list(c.ng).length > 1) pair(c.ng, "checks.ng");
for (const x of list(c.ng)) need(!x?.at || list(data.flow).some((f) => f?.text === x.at), `checks.ng の at「${x?.at}」は、flow の text に無い`);
items(c.yet, "checks.yet", 4, { good: [11, 12] });
need(data.notes === undefined || Array.isArray(data.notes), "notes は配列で書く");
need(list(data.notes).length <= 3, "notes は3個まで");
list(data.notes).forEach((x, n) => str(x, `notes[${n}]`, 50, 24));
need([data.decision, data.done, data.next].filter(Boolean).length === 1, "decision（決めてほしいこと）・done（全部終わった）・next（判断は不要だが続きがある）の、どれか1つ");
if (data.next) str(data.next, "next（次に何をするか）", 36, 20);
if (data.done) {
  str(data.done, "done", 36, 20);
  need(!list(c.ng).length, "問題が残っているのに done になっている。続きがあるなら next、任せるなら decision にする");
  need(list(data.steps).every((x) => x?.state === "done"), "steps に終わっていないものがあるのに done になっている。next か decision にする");
}
if (data.decision) {
  const d = data.decision;
  str(d.question, "decision.question", 36, 20);
  const o = list(d.options);
  need(o.length === 2 || o.length === 3, "decision.options は2〜3個");
  o.forEach((x, n) => {
    str(x?.label, `decision.options[${n}].label`, 18, 14);
    str(x?.effect, `decision.options[${n}].effect（選ぶとどうなるか）`, 36, 18);
  });
  need(o.filter((x) => x?.recommended).length === 1, "decision.options の recommended は1つだけ");
  need(d.rest === undefined || Array.isArray(d.rest), "decision.rest は、残りの質問文の配列");
  list(d.rest).forEach((x, n) => str(x, `decision.rest[${n}]`, 50));
}
if (errors.length) stop(["まとめ図の中身を直してください:", ...errors]);
// 1画面に収まらないおそれがあるものを知らせる。作るのは止めない（問題を削らせないため）
const crowd = [["changes", data[main], 4], ["flow", data.flow, 4], ["checks.ng", c.ng, 3], ["notes", data.notes, 1], ["checks.yet", c.yet, 2]].filter(([, v, n]) => list(v).length > n).map(([k, v, n]) => `- ${k}: ${v.length}個（目安は${n}個まで）`);
if (long.length + crowd.length) console.warn(["注意: スマホの1画面に収まらないかもしれません。問題・未確認・判断は削らずに、(1) 似た変更をまとめる (2) 言い換えだけの補足を消す (3) 言葉を短くする (4) flow を省く、の順に減らしてください", ...long, ...crowd].join("\n"));

// ---- 図を組む ----
const place = readPlace(repo);
if (!place) console.warn("注意: git の外なので、ブランチとリンクは出ません");
const now = new Date();
const two = (n) => String(n).padStart(2, "0");
const image = (p) => `data:${MIME[path.extname(p).toLowerCase()]};base64,${fs.readFileSync(path.resolve(base, p)).toString("base64")}`;
const html = render({ data, place, now, image });

// ---- 保存 ----
// 画面の写しが入ることがある。うっかりコミットされる場所には置かない
let near = outDir;
while (!fs.existsSync(near)) near = path.dirname(near);
const git = (...a) => spawnSync("git", ["-C", near, ...a], { encoding: "utf8" });
const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
const name = [...`${stamp}-${data.project}-${data.title}`.replace(/[\\/:*?"<>|\s\u0000-\u001f]+/g, "_")].slice(0, 60).join("");
const out = path.join(outDir, `${name}.html`);
if (git("rev-parse", "--is-inside-work-tree").stdout?.trim() === "true" && git("check-ignore", "-q", out).status !== 0)
  stop(`出力先が git の管理対象に入っています: ${outDir}\n--out-dir で別の場所を指定してください`);

try {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(out, html, { mode: 0o600 });
} catch (e) {
  stop(`保存できませんでした: ${e.message}`);
}
const bytes = Buffer.byteLength(html);
console.log(`まとめ図を作成: ${out}（${Math.round(bytes / 1024)}KB）`);
// Claude アプリの表示画面は、約710KBは開けて約1MBは開けなかった
if (bytes > 700 * 1000) console.warn("注意: 700KB を超えています。アプリの中で開けないことがあります。画像を減らすか、--width を小さくして撮り直してください");
// 丸括弧はそのままだと Markdown のリンクが途中で切れる
console.log(`リンク: [まとめ図を開く](${pathToFileURL(out).href.replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
