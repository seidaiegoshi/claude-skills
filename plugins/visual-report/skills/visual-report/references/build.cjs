#!/usr/bin/env node
// 中身（JSON）から、セッションの「まとめ図」を1つの HTML にする。外部への通信はしない。
// 使い方: node build.cjs <中身.json> [--repo <作業しているリポジトリ>] [--out-dir <フォルダ>]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");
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

str(data.project, "project（どの作業場所か）", 30);
str(data.title, "title（いまどうなったかの1文）", 45);
need(data.issue !== undefined, "issue が無い（対応する Issue が無ければ null と書く）");
if (data.issue) {
  need(Number.isInteger(data.issue.number), "issue.number は番号（整数）");
  str(data.issue.title, "issue.title", 40);
}
if (data.flow !== undefined) {
  need(list(data.flow).length >= 2, "flow は2〜6個");
  items(data.flow, "flow", 6);
  if (data.changes) need(list(data.flow).some((x) => x?.changed), "flow に、今回変えた所（changed）が1つも無い");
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
const main = data.changes ? "changes" : "findings";
need(!!data.changes !== !!data.findings, "changes（変えたこと）か findings（調べて分かったこと）の、どちらか1つを書く");
need(list(data[main]).length >= 1, `${main} が無い（1〜6個）`);
items(data[main], main, 6);
const r = data.result;
if (r) {
  for (const k of ["before", "after"]) {
    const d = r[k] || {};
    str(d.text, `result.${k}.text`, 50);
    need(!(d.image && d.missing), `result.${k} は image と missing（撮れなかった理由）のどちらか1つ`);
    if (d.missing) str(d.missing, `result.${k}.missing`, 50);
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
items(c.ok, "checks.ok", 4, true);
items(c.ng, "checks.ng", Infinity); // 失敗は数を理由に省かせない
items(c.yet, "checks.yet", 4);
need(data.notes === undefined || Array.isArray(data.notes), "notes は配列で書く");
need(list(data.notes).length <= 3, "notes は3個まで");
list(data.notes).forEach((x, n) => str(x, `notes[${n}]`, 60));
need([data.decision, data.done, data.next].filter(Boolean).length === 1, "decision（決めてほしいこと）・done（全部終わった）・next（判断は不要だが続きがある）の、どれか1つ");
if (data.next) str(data.next, "next（次に何をするか）", 50);
if (data.done) {
  str(data.done, "done", 50);
  need(!list(c.ng).length, "問題が残っているのに done になっている。続きがあるなら next、任せるなら decision にする");
  need(list(data.steps).every((x) => x?.state === "done"), "steps に終わっていないものがあるのに done になっている。next か decision にする");
}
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
  need(d.rest === undefined || Array.isArray(d.rest), "decision.rest は、残りの質問文の配列");
  list(d.rest).forEach((x, n) => str(x, `decision.rest[${n}]`, 50));
}
if (errors.length) stop(["まとめ図の中身を直してください:", ...errors]);

// ---- 図を組む ----
const SHAPE = {
  alert: '<path d="M12 3 1.8 21h20.4z"/><path d="M12 10v5M12 18v.01"/>',
  yet: '<circle cx="12" cy="12" r="9.5" stroke-dasharray="4 3.5"/>',
  check: '<path d="m4 12.5 5.5 5.5L20 6.5"/>',
};
const esc = (v) => String(v).replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x]);
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${SHAPE[k]}</svg>`;
const small = (v) => (v ? `<small>${esc(v)}</small>` : "");
const place = readPlace(repo);
if (!place) console.warn("注意: git の外なので、ブランチとリンクは出ません");
const link = (to, inner) => (place?.url ? `<a href="${esc(place.url + to)}">${inner}</a>` : inner);
// 長いブランチ名は区切りで折り返せるようにする。まだ push していないブランチは開けないので、リンクにしない
const branchName = (name, pushed) => {
  const label = esc(name).replace(/([/_-])/g, "$1<wbr>");
  return pushed ? link(`/tree/${name.split("/").map(encodeURIComponent).join("/")}`, label) : label;
};
const marked = (v, k) => `<ul class="mark">${v.map((x) => `<li>${icon(k)}<div>${esc(x.text)}${small(x.note)}</div></li>`).join("")}</ul>`;
const block = (title, inner, { cls = "", extra = "" } = {}) => (inner ? `<section class="block ${cls}"><h2>${title}${extra}</h2>${inner}</section>` : "");

const branch = () => {
  if (!place) return "";
  if (!place.branch) return "<span>ブランチなし（特定のコミットを直接開いている）</span>";
  const state = [place.ahead && `${place.ahead}コミット`, place.dirty && "未コミットの変更あり", place.unpushed && `未push ${place.unpushed}`, !place.pushed && place.ahead && "未push"].filter(Boolean).join("・");
  const from = place.from && `分岐元 ${branchName(place.from, place.fromPushed)}${place.guessed ? "（推定）" : ""}${place.date ? ` ${place.date}から` : ""}`;
  return `<span>ブランチ ${branchName(place.branch, place.pushed)}</span>${from || state ? `<br><span>${[from, state].filter(Boolean).join("・")}</span>` : ""}`;
};
const now = new Date();
const two = (n) => String(n).padStart(2, "0");
const header = `<header><p class="top"><b>${esc(data.project)}</b><span>${data.pr ? link(`/pull/${data.pr}`, `PR #${data.pr}`) + "　" : ""}${now.getMonth() + 1}/${now.getDate()} ${two(now.getHours())}:${two(now.getMinutes())}</span></p><h1>${esc(data.title)}</h1>${
  data.done ? `<p class="fin">${icon("check")}${esc(data.done)}</p>` : data.next ? `<p class="next">判断は不要です。続き: ${esc(data.next)}</p>` : ""
}<p class="meta"><span>${data.issue ? `Issue ${link(`/issues/${data.issue.number}`, `#${data.issue.number}`)} ${esc(data.issue.title)}` : "Issue なし"}</span>${place ? "<br>" : ""}${branch()}</p></header>`;

const progress = () => {
  const s = list(data.steps);
  if (!s.length) return "";
  const at = s.findIndex((x) => x.state === "now");
  const done = s.filter((x) => x.state === "done").length;
  const next = s.find((x) => x.state === "todo");
  const here = at !== -1 ? `<b>いま ${at + 1}/${s.length}　${esc(s[at].text)}</b>` : next ? `<b>${done}/${s.length} まで済み</b>` : `<b>${s.length}段階すべて済み</b>`;
  return `<div class="prog"><ol>${s.map((x) => `<li class="${x.state}"><span>${esc(x.text)}</span></li>`).join("")}</ol><p>${here}${next ? `<span>次: ${esc(next.text)}</span>` : ""}</p></div>`;
};
const why = (data.purpose ? `<dl><dt>目的</dt><dd>${esc(data.purpose.goal)}</dd><dt>課題</dt><dd>${esc(data.purpose.problem)}</dd></dl>` : "") + progress();
const ng = list(c.ng);
const many = ng.length > 3;
const problems = ng.length ? `<section class="ng${many ? " many" : ""}"><h2>残っている問題<span>${ng.length}件</span></h2>${marked(ng, "alert")}</section>` : "";
const d = data.decision;
const ask = d
  ? `<section class="ask"><h2>決めてほしいこと<span>番号で返事できます</span></h2><p class="q">${esc(d.question)}</p><ol>${d.options
      .map((x, n) => `<li${x.recommended ? ' class="rec"' : ""}><b>${n + 1}</b><div>${esc(x.label)}${x.recommended ? "<i>おすすめ</i>" : ""}${small(x.effect)}</div></li>`)
      .join("")}</ol>${list(d.rest).length ? `<div class="rest"><b>このあと聞くこと</b><ul>${d.rest.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}</section>`
  : "";
const yet = list(c.yet).length ? `<section class="yet"><h2>まだ確かめていないこと<span>${c.yet.length}件</span></h2>${marked(c.yet, "yet")}</section>` : "";
const side = (k, name) => {
  const v = r[k];
  const [x, y, w, h] = v.focus || [];
  const pic =
    v.image &&
    `<details><summary><span class="pic"><img alt="${esc(v.text)}" src="data:${MIME[path.extname(v.image).toLowerCase()]};base64,${fs.readFileSync(path.resolve(base, v.image)).toString("base64")}">${
      v.focus ? `<u style="left:${x}%;top:${y}%;width:${Math.min(w, 100 - x)}%;height:${Math.min(h, 100 - y)}%"></u>` : ""
    }</span><small>拡大</small></summary></details>`;
  return `<div class="shot ${k}"><p><b>${name}</b>${esc(v.text)}</p>${pic || ""}${v.missing ? small(`画面は撮れず: ${v.missing}`) : ""}</div>`;
};
const what =
  block(main === "changes" ? "変えたこと" : "分かったこと", `<ul class="items">${data[main].map((x) => `<li>${esc(x.text)}${small(x.note)}</li>`).join("")}</ul>`) +
  block("しくみ", data.flow && `<ol class="flow">${data.flow.map((x) => `<li${x.changed ? ' class="chg"' : ""}>${esc(x.text)}${small(x.note)}</li>`).join("")}</ol>`, { extra: list(data.flow).some((x) => x.changed) ? "<span>今回変えた所</span>" : "" }) +
  block("前と後", r && `<div class="shots">${side("before", "前")}${side("after", "後")}</div>`);
// スマホでは項目名だけを並べ、確かめ方は押して開く。PC では最初から全部見せる
const ok = list(c.ok);
const okBody =
  ok.length > 1
    ? `<details class="more"><summary><ul class="mark">${ok.map((x) => `<li>${icon("check")}<div>${esc(x.text)}</div></li>`).join("")}</ul><span>確かめ方を見る</span></summary>${marked(ok, "check")}</details>`
    : ok.length && marked(ok, "check");
const tail =
  block("確かめたこと", okBody, { cls: "ok" }) +
  block("知っておいてほしいこと", list(data.notes).length && `<ul class="notes">${data.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`);

// 右の段に置くものが少ない小さな作業は、PC でも1段にする
const wide = problems || ask || yet;
const css = fs.readFileSync(path.join(__dirname, "style.css"), "utf8");
const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(`まとめ図｜${data.project}｜${data.title}`)}</title><style>${css}</style></head>
<body><main${wide ? ' class="two"' : ""}>${header}${many ? problems : ""}<div class="col left">${why && `<section class="why">${why}</section>`}<div class="what">${what}</div></div><div class="col right">${many ? "" : problems}${ask}${yet}<div class="tail">${tail}</div></div></main></body></html>
`;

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
const size = Buffer.byteLength(html);
console.log(`まとめ図を作成: ${out}（${Math.round(size / 1024)}KB）`);
// Claude アプリの表示画面は、約710KBは開けて約1MBは開けなかった
if (size > 700 * 1000) console.warn("注意: 700KB を超えています。アプリの中で開けないことがあります。画像を減らすか、--width を小さくして撮り直してください");
// 丸括弧はそのままだと Markdown のリンクが途中で切れる
console.log(`リンク: [まとめ図を開く](${pathToFileURL(out).href.replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
