#!/usr/bin/env node
// 中身（JSON）から、セッションの「まとめ図」を1枚の PNG にする。
// 使い方: node build.cjs <中身.json> [--repo <作業しているリポジトリ>] [--out-dir <フォルダ>]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");
const { shoot } = require("./browser.cjs");
const { readPlace } = require("./place.cjs");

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
const base = path.dirname(path.resolve(src));
let data;
try {
  data = JSON.parse(fs.readFileSync(src, "utf8"));
} catch (e) {
  stop(`中身の JSON を読めません: ${e.message}`);
}

// ---- 中身の確認 ----
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const ICONS = {
  file: '<path d="M6 2h8l4 4v16H6z"/><path d="M14 2v5h4M9 12h6M9 16h6"/>',
  screen: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m3 6 9 7 9-7"/>',
  user: '<circle cx="12" cy="7" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  gear: '<circle cx="12" cy="12" r="3.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2 19 19M19 5l-2.8 2.8M7.8 16.2 5 19"/>',
  check: '<path d="m4 12.5 5.5 5.5L20 6.5"/>',
  arrow: '<path d="M3 12h17M13 5l7 7-7 7"/>',
};
const errors = [];
const need = (ok, msg) => ok || errors.push(`- ${msg}`);
const text = (v) => typeof v === "string" && v.trim() !== "";
const list = (v) => (Array.isArray(v) ? v : []);
const str = (v, at, max) => {
  if (!text(v)) return need(false, `${at} が無い`);
  need([...v].length <= max, `${at} が長い（${[...v].length}字。${max}字以内に）`);
};
const items = (v, at, max, noteNeeded) => {
  need(v === undefined || Array.isArray(v), `${at} は配列で書く`);
  need(list(v).length <= max, `${at} は${max}個まで（似たものは1つにまとめる）`);
  list(v).forEach((x, n) => {
    str(x?.text, `${at}[${n}].text`, 40);
    if (noteNeeded || x?.note !== undefined) str(x?.note, `${at}[${n}].note${noteNeeded ? "（何を実行して何を見たか）" : ""}`, 60);
  });
};

str(data.project, "project（どの作業場所か）", 30);
str(data.title, "title（いまどうなったかの1文）", 45);
need(data.issue !== undefined, "issue が無い（対応する Issue が無ければ null と書く）");
if (data.issue) {
  need(Number.isInteger(data.issue.number), "issue.number は番号（整数）");
  str(data.issue.title, "issue.title", 40);
}
need(data.pr === undefined || Number.isInteger(data.pr), "pr は番号（整数）");
if (data.purpose) {
  str(data.purpose.problem, "purpose.problem（課題）", 50);
  str(data.purpose.goal, "purpose.goal（目的）", 50);
}
if (data.steps !== undefined) {
  const s = list(data.steps);
  need(s.length >= 2 && s.length <= 6, "steps は2〜6個（多ければ古いものをまとめる）");
  s.forEach((x, n) => {
    str(x?.text, `steps[${n}].text`, 16);
    need(["done", "now", "todo"].includes(x?.state), `steps[${n}].state は done・now・todo のどれか`);
  });
  need(s.filter((x) => x?.state === "now").length <= 1, "steps の now は1つまで");
  const order = s.map((x) => ["done", "now", "todo"].indexOf(x?.state));
  need(order.every((x, n) => !n || x >= order[n - 1]), "steps は done → now → todo の順に並べる");
}
need(list(data.changes).length >= 1, "changes（変更内容）が無い（1〜6個）");
items(data.changes, "changes", 6);
list(data.changes).forEach((x, n) => need(Object.hasOwn(ICONS, x?.icon || "check"), `changes[${n}].icon は ${Object.keys(ICONS).join("・")} のどれか`));
const r = data.result;
if (r) {
  for (const k of ["before", "after"]) {
    const d = r[k] || {};
    str(d.text, `result.${k}.text`, 50);
    need(!(d.image && d.missing), `result.${k} は image と missing（撮れなかった理由）のどちらか1つ`);
    if (d.missing) str(d.missing, `result.${k}.missing`, 50);
    if (d.image) {
      need(MIME[path.extname(d.image).toLowerCase()], `result.${k}.image に使えるのは jpg・png・webp`);
      need(fs.existsSync(path.resolve(base, d.image)), `result.${k}.image が見つからない（${d.image}）`);
    }
    if (d.focus) need(d.focus.length === 4 && d.focus.every((x) => typeof x === "number"), `result.${k}.focus は [左, 上, 幅, 高さ] の%`);
  }
}
const c = data.checks || {};
need(["ok", "ng", "yet"].some((k) => list(c[k]).length), "checks（確認済み ok・失敗と注意 ng・未確認 yet）は省けない");
items(c.ok, "checks.ok", 4, true);
items(c.ng, "checks.ng", Infinity); // 失敗は数を理由に省かせない
items(c.yet, "checks.yet", 4);
need(list(data.notes).length <= 3, "notes は3個まで");
list(data.notes).forEach((x, n) => str(x, `notes[${n}]`, 60));
need(!!data.decision !== !!data.done, "最後は decision（決めてほしいこと）か done（対応不要の一言）の、どちらか1つ");
if (data.done) str(data.done, "done", 50);
if (data.decision) {
  const d = data.decision;
  str(d.question, "decision.question", 50);
  const o = list(d.options);
  need(o.length === 2 || o.length === 3, "decision.options は2〜3個");
  o.forEach((x, n) => {
    str(x?.label, `decision.options[${n}].label`, 24);
    str(x?.effect, `decision.options[${n}].effect（選ぶとどうなるか）`, 50);
  });
  need(o.filter((x) => x?.recommended).length === 1, "decision.options の recommended は1つだけ");
  need(d.rest === undefined || (Number.isInteger(d.rest) && d.rest >= 0), "decision.rest は件数（整数）");
}
if (errors.length) stop(["まとめ図の中身を直してください:", ...errors]);
if (list(c.ng).length && data.done) console.warn("注意: 失敗・注意があるのに「対応不要」で終わっています。本当に不要か確かめてください");

// ---- 図を組む ----
const esc = (v) => String(v).replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x]);
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;
const small = (v) => (v ? `<small>${esc(v)}</small>` : "");
const side = (k, name) => {
  const d = r[k];
  const img = d.image && `data:${MIME[path.extname(d.image).toLowerCase()]};base64,${fs.readFileSync(path.resolve(base, d.image)).toString("base64")}`;
  const [x, y, w, h] = d.focus || [];
  const box = d.focus ? `<u style="left:${x}%;top:${y}%;width:${w}%;height:${h}%"></u>` : "";
  return `<div class="side ${k}"><em>${name}</em><p>${esc(d.text)}</p>${img ? `<div class="shot"><img src="${img}">${box}</div>` : ""}${d.missing ? small(`画面は撮れず: ${d.missing}`) : ""}</div>`;
};
const check = (k, name) =>
  list(c[k]).length ? `<div class="${k}"><h3>${name} ${c[k].length}</h3><ul>${c[k].map((x) => `<li>${esc(x.text)}${small(x.note)}</li>`).join("")}</ul></div>` : "";
// 切った元 → いまのブランチ
const branchRow = () => {
  const p = readPlace(repo);
  if (!p) return null;
  if (!p.branch) return "なし（特定のコミットを直接開いている）";
  const here = `<div>${esc(p.branch)}${p.ahead === undefined ? "" : small(`ここまで ${p.ahead} コミット`)}</div>`;
  if (!p.from) return here;
  return `<div class="cut"><div>${esc(p.from)}${p.guessed ? "（推定）" : ""}${p.commit ? small(`${p.date} の ${p.commit} から`) : ""}</div>${icon("arrow")}${here}</div>`;
};
const now = new Date();
const two = (n) => String(n).padStart(2, "0");
const place = [
  ["プロジェクト", esc(data.project)],
  ["Issue", data.issue ? `#${data.issue.number} ${esc(data.issue.title)}` : "なし"],
  ["ブランチ", branchRow()],
  ["PR", data.pr && `#${data.pr}`],
];
const sections = [
  ["目的と課題", data.purpose && `<dl class="pair"><dt>目的</dt><dd>${esc(data.purpose.goal)}</dd><dt>課題</dt><dd>${esc(data.purpose.problem)}</dd></dl>`],
  ["ここまでの流れ", data.steps && `<ol class="steps">${data.steps.map((x, n) => `<li class="${x.state}"><i>${x.state === "done" ? icon("check") : n + 1}</i>${esc(x.text)}</li>`).join("")}</ol>`],
  ["変更内容", `<ul class="changes">${data.changes.map((x) => `<li>${icon(x.icon || "check")}<div>${esc(x.text)}${small(x.note)}</div></li>`).join("")}</ul>`],
  ["前と後", r && `<div class="cmp">${side("before", "前")}${icon("arrow")}${side("after", "後")}</div>`],
  ["確認の状況", `<div class="checks">${check("ng", "失敗・注意")}${check("ok", "確認済み")}${check("yet", "未確認")}</div>`],
  ["知っておいてほしいこと", list(data.notes).length && `<ul class="notes">${data.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`],
  [
    "決めてほしいこと",
    data.decision
      ? `<div class="ask"><p>${esc(data.decision.question)}</p><ol>${data.decision.options
          .map((x) => `<li${x.recommended ? ' class="rec"' : ""}>${esc(x.label)}${x.recommended ? "<em>おすすめ</em>" : ""}${small(x.effect)}</li>`)
          .join("")}</ol>${data.decision.rest ? small(`ほかに ${data.decision.rest} 件。返事のあとに1つずつ聞きます`) : ""}</div>`
      : `<strong>なし（対応は不要です）</strong>${small(data.done)}`,
  ],
].filter(([, inner]) => inner);
const body = [
  `<header><span>まとめ図</span><span>${now.getMonth() + 1}/${now.getDate()} ${two(now.getHours())}:${two(now.getMinutes())} 時点</span></header><h1>${esc(data.title)}</h1>`,
  `<dl class="place">${place.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`,
  ...sections.map(([title, inner], n) => `<section class="item"><h2><b>${n + 1}</b>${title}</h2><div>${inner}</div></section>`),
].join("");
const css = fs.readFileSync(path.join(__dirname, "style.css"), "utf8");
const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><style>${css}</style><body><main>${body}</main></body></html>`;

// ---- 保存 ----
// 画面の写しが入ることがある。うっかりコミットされる場所には置かない
let near = outDir;
while (!fs.existsSync(near)) near = path.dirname(near);
const git = (...a) => spawnSync("git", ["-C", near, ...a], { encoding: "utf8" });
const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
const name = [...`${stamp}-${data.project}-${data.title}`.replace(/[\\/:*?"<>|\s\u0000-\u001f]+/g, "_")].slice(0, 60).join("");
const out = path.join(outDir, `${name}.png`);
if (git("rev-parse", "--is-inside-work-tree").stdout?.trim() === "true" && git("check-ignore", "-q", out).status !== 0)
  stop(`出力先が git の管理対象に入っています: ${outDir}\n--out-dir で別の場所を指定してください`);

shoot(html, 1080).then(
  ({ png, height }) => {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(out, png, { mode: 0o600 });
    if (height > 2400) console.warn(`注意: 縦に長く（${height}）、縮むと読みにくくなります。文を短くするか、済んだことをまとめてください。失敗は省かないこと`);
    // この行は hooks/remind.cjs が「作った」の目印にしている
    console.log(`まとめ図を作成: ${out}（${Math.round(png.length / 1024)}KB）`);
    // 丸括弧はそのままだと Markdown のリンクが途中で切れる
    console.log(`リンク: [まとめ図を開く](${pathToFileURL(out).href.replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
  },
  (e) => stop(`まとめ図を作れませんでした: ${e.message}`),
);
