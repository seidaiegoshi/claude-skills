// 「手渡しの指示書」: 上半分＝いまの状況と決めてほしいこと、下半分＝アイコンで引く早見表
// 書き出しの縦線は1本だけ（左のアイコン列 --rail の右）。どの段もこの線にそろえる
const fs = require("node:fs");
const path = require("node:path");
const { icon, kind } = require("./icons.cjs");

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[x]);
const list = (v) => (Array.isArray(v) ? v : []);
// 全角を1とした、おおよその幅
const size = (v) => [...String(v ?? "")].reduce((s, c) => s + (/[A-Z]/.test(c) ? 0.72 : /[\x20-\x7e]/.test(c) ? 0.58 : 1), 0);

// 文節の切れ目だけで折り返す。Safari でも効くよう、auto-phrase ではなく <wbr> を入れて keep-all と組み合わせる
const words = new Intl.Segmenter("ja", { granularity: "word" });
const ph = (v) => {
  const w = [...words.segment(String(v ?? ""))].map((x) => x.segment);
  let run = 0; // 前の切れ目からの長さ。切れ目の無い長い語が、句読点の直前などで切られるのを防ぐ
  return w
    .map((x, n) => {
      const p = w[n - 1];
      const can = p && !/^[、。，．！？!?）」』】・…ー)\]％%\s]/.test(x) && !/[（「『【(\[]$/.test(p);
      const verb = /^[一-龠][ぁ-ん]$/.test(p) && /^[一-龠][ぁ-ん]/.test(x); // 「切り戻し」のような語は割らない
      const kana = /^[ぁ-ん]/.test(x);
      const cut = can && !verb && (/[、。！？!?・）」』]$/.test(p) || (/[ぁ-ん]$/.test(p) && !kana) || (run >= 4 && !kana) || (run >= 7 && x.length > 1));
      run = (cut ? 0 : run) + size(x);
      return (cut ? "<wbr>" : "") + esc(x);
    })
    .join("");
};

// 大きな文は句読点で行を分け、いちばん長い行が紙面の幅に合う大きさにする（--em はその行の長さ）
const big = (v, one) => {
  const parts = String(v ?? "").match(/[^、。]+[、。]*|[、。]+/g) || [];
  const em = size(v) <= one ? size(v) : Math.max(1, ...parts.map(size));
  return { em: `style="--em:${em.toFixed(1)}"`, html: parts.map((x) => `<span>${ph(x)}</span>`).join("") };
};

const sheet = (id, title, body, cls = "") =>
  `<div popover id="${id}" class="sheet ${cls}"><div class="bar"><h2>${title}</h2><button popovertarget="${id}" popovertargetaction="hide" aria-label="閉じる">${icon("close")}</button></div>${body}</div>`;
const more = (id, label) => `<button class="more" popovertarget="${id}">${label}${icon("plus")}</button>`;
const note = (v) => (v ? ` <span class="n">${ph(v)}</span>` : "");
const row = (ic, x) => `<li>${ic}<div><span class="t">${ph(x.text)}</span>${note(x.note)}</div></li>`;

function render({ data, place, now, image }) {
  const url = /^https:\/\//.test(place?.url || "") ? place.url : null;
  const link = (to, inner) => (url ? `<a href="${esc(url + to)}">${inner}</a>` : inner);
  const c = data.checks || {};
  const [ng, ok, yet, notes, steps, flow] = [c.ng, c.ok, c.yet, data.notes, data.steps, data.flow].map(list);
  const d = data.decision;
  const rest = list(d?.rest);
  const r = data.result;
  const items = list(data.changes || data.findings);
  const tight = ng.length > 1; // 問題が重なるときは、短い補足を横に並べる

  // ---- 上半分: いまの状況 ----
  const two = (n) => String(n).padStart(2, "0");
  const stamp = `<span class="stamp">${data.pr ? link(`/pull/${encodeURIComponent(data.pr)}`, `PR #${esc(data.pr)}`) : ""}<time>${now.getMonth() + 1}/${now.getDate()} ${two(now.getHours())}:${two(now.getMinutes())} 時点</time></span>`;
  const issue = data.issue ? `<p class="issue">${link(`/issues/${encodeURIComponent(data.issue.number)}`, `Issue #${esc(data.issue.number)}`)} ${ph(data.issue.title)}</p>` : '<p class="issue">Issue なし</p>';

  const at = steps.findIndex((x) => x.state === "now");
  const fin = steps.filter((x) => x.state === "done").length;
  const pos = at === -1 ? fin : at + 1;
  const todo = steps.find((x) => !["done", "now"].includes(x.state));
  const dot = (x) => `<i class="${["done", "now"].includes(x.state) ? x.state : "todo"}"></i>`;
  const progress = steps.length
    ? `<button class="steps" popovertarget="s-steps"><span class="track" style="--p:${((100 * Math.max(0, pos - 1)) / Math.max(1, steps.length - 1)).toFixed(1)}%">${steps.map(dot).join("")}</span><span class="here"><b class="pos">${pos}<small>/${steps.length}</small></b><span><b>${
        at !== -1 ? `<em>いま</em>${ph(steps[at].text)}` : todo ? "ここまで完了" : "すべて完了"
      }</b>${todo ? `<span class="then"><em>次</em>${ph(todo.text)}</span>` : ""}</span><span class="more">全体${icon("plus")}</span></span></button>${sheet(
        "s-steps",
        "進み具合",
        `<ol class="stepper">${steps.map((x) => `<li class="${esc(x.state)}">${dot(x)}<span>${ph(x.text)}</span></li>`).join("")}</ol>`,
        "inline",
      )}`
    : "";
  const p = data.purpose;
  const why = (k, v, cls) => (v ? `<div${cls}><dt>${k}</dt><dd>${ph(v)}</dd></div>` : "");
  const title = big(data.title, 13);
  const top = `<header><p class="id"><b>${esc(data.project)}</b>${stamp}</p><h1 ${title.em}>${title.html}</h1>${issue}${p?.problem || p?.goal ? `<dl class="why">${why("課題", p.problem, "")}${why("目的", p.goal, ' class="goal"')}</dl>` : ""}${progress}</header>`;

  const problems = ng.length
    ? `<section class="ng"><h2>残っている問題<b>${ng.length}件</b></h2><ul>${ng
        .map((x) => `<li>${icon("alert")}<div><span class="t" data-must>${ph(x.text)}</span>${note(x.note)}</div></li>`)
        .join("")}</ul></section>`
    : d || data.next
      ? '<p class="none">いま分かっている問題はありません</p>'
      : "";

  // ---- 決めること ----
  const restList = `<ul class="rest">${rest.map((x) => `<li>${ph(x)}</li>`).join("")}</ul>`;
  const call = big(d ? d.question : data.done || data.next, d ? 19.5 : 15);
  const act = d
    ? `<section class="act ask" aria-label="決めてほしいこと"><h2>決めてほしいこと</h2><p class="q" data-must ${call.em}>${call.html}</p><ol>${list(d.options)
        .map(
          (x, n) =>
            `<li${x.recommended ? ' class="rec"' : ""}><i>${n + 1}</i><div><span class="t"><span data-must>${ph(x.label)}</span>${x.recommended ? "<em>おすすめ</em>" : ""}</span>${note(x.effect)}</div></li>`,
        )
        .join("")}</ol>${rest.length ? `<div class="after"><h3>このあと聞くこと</h3>${restList}</div>` : ""}<div class="foot"><span>番号で返事できます</span>${
        rest.length ? more("s-rest", `このあと聞くこと ${rest.length}つ`) + sheet("s-rest", "このあと聞くこと", restList) : ""
      }</div></section>`
    : data.done || data.next
      ? `<section class="act calm">${icon(data.done ? "done" : "next", "mark")}<div><h2>${data.done ? "完了。対応は不要です" : "判断は不要です。次はこれを進めます"}</h2><p class="q" ${call.em}>${call.html}</p></div></section>`
      : "";

  // ---- 下半分: しくみと変えたこと ----
  const upright = flow.length > 4 || flow.some((x) => size(x.text) > 12 || size(x.note) > 12);
  const hit = (x) => (ng.some((n) => n.at && n.at === x.text) ? icon("alert", "hit") : ""); // 問題の起きる場所（ng[].at）が分かるときだけ印を付ける
  const chain = flow.length
    ? `<ol class="flow${upright ? " up" : ""}" style="--n:${flow.length}">${flow
        .map((x, n) => `<li${x.changed ? ' class="chg"' : ""}>${n ? icon("tip", "tip") : ""}<span class="tile">${kind(x.icon)}${hit(x)}</span><div><span class="t">${ph(x.text)}</span>${note(x.note)}</div></li>`)
        .join("")}</ol>`
    : "";
  // 小さいままでも変えた所が分かるよう、前と後の同じ範囲へ寄せる。変えた所が画面の大半なら全体を見せる
  const near = r?.after?.focus || r?.before?.focus;
  const zoom = (() => {
    const wide = near ? Math.max(near[2] + 12, near[3] + 12, 45) : 100;
    if (wide > 65) return [100, 0];
    const left = Math.min(100 - wide, Math.max(0, near[0] + near[2] / 2 - wide / 2));
    return [wide, left];
  })();
  // 縦の位置は、画像の縦横比が分からないので、枠の高さ（cqh）を基準に CSS で決める
  const view = `width:${(10000 / zoom[0]).toFixed(1)}%;transform:translate(-${zoom[1].toFixed(1)}%,${near ? `min(0px,max(100cqh - 100%,50cqh - ${(near[1] + near[3] / 2).toFixed(1)}%))` : "0"})`;
  const pics = [r?.before, r?.after].some((v) => v?.image || v?.missing);
  const beside = pics && [r?.before, r?.after].every((v) => v && size(v.text) <= 12 && (v.image || v.missing) && size(v.missing) <= 16);
  const side = (k, name) => {
    const v = r[k];
    if (!v) return "";
    const [x, y, w, h] = list(v.focus).map(Number);
    const pic = v.image
      ? `<details name="shot"><summary aria-label="${name}の画面を拡大"><span class="pic"><span style="${view}"><img alt="${esc(v.text)}" src="${esc(image(v.image))}">${v.focus ? `<u style="left:${x}%;top:${y}%;width:${Math.min(w, 100 - x)}%;height:${Math.min(h, 100 - y)}%"></u>` : ""}</span></span>${icon("zoom")}</summary></details>`
      : "";
    return `<figure>${pic || (v.missing ? `<p class="miss">画面なし<span>${ph(v.missing)}</span></p>` : "")}<figcaption><b>${name}</b><span>${ph(v.text)}</span></figcaption></figure>`;
  };
  const shots = r ? `<div class="shots${beside ? " beside" : pics ? "" : " words"}">${side("before", "前")}${r.before && r.after ? icon("tip", "tip") : ""}${side("after", "後")}</div>` : "";
  const what =
    items.length || chain || shots
      ? `<section class="what"><h2>${data.findings && !data.changes ? "分かったこと" : items.length || r ? "変えたこと" : "しくみ"}${flow.some((x) => x.changed) ? '<span class="key"><i></i>今回変えた所</span>' : ""}</h2>${chain}${items.length ? `<ul class="rows">${items.map((x) => row(kind(x.icon), x)).join("")}</ul>` : ""}${shots}</section>`
      : "";

  const lines = (v, k) => `<ul>${v.map((x) => row(icon(k), x)).join("")}</ul>`;
  const fold = Boolean(d) && ok.length > 1 && ok.some((x) => x.note); // 判断があるスマホでは、確かめ方を畳む
  const proof =
    ok.length || yet.length
      ? `<section class="proof${fold ? " fold" : ""}${ok.length && yet.length ? " both" : ""}">${
          ok.length ? `<div class="ok"><h2>確かめた${fold ? more("s-ok", "確かめ方") : ""}</h2>${lines(ok, "ok")}</div>` : ""
        }${yet.length ? `<div class="yet"><h2>まだ確かめていない</h2>${lines(yet, "yet")}</div>` : ""}${fold ? sheet("s-ok", "確かめ方", lines(ok, "ok")) : ""}</section>`
      : "";
  const memo = notes.length ? `<ul class="memo">${notes.map((x) => row(icon("info"), { text: x })).join("")}</ul>` : "";

  // ---- ブランチ: 切った元から枝が分かれる図 ----
  const ref = (v, pushed) => {
    const label = esc(v).replace(/([/_-])/g, "$1<wbr>");
    return `<span class="ref">${pushed ? link(`/tree/${String(v).split("/").map(encodeURIComponent).join("/")}`, label) : label}</span>`;
  };
  const hold = place && [!place.pushed && place.branch && "未push", place.pushed && place.unpushed && `未push ${esc(place.unpushed)}件`, place.behind && `手元が${esc(place.behind)}件古い`, place.dirty && "未コミットの変更あり"].filter(Boolean);
  const state = place && (place.pushed && !place.unpushed ? "<span>push済み</span>" : "") + hold.map((x) => `<b>${x}</b>`).join("");
  const forked = place?.from && place.from !== place.branch;
  const where = place
    ? `<footer aria-label="ブランチ">${
        forked
          ? `<p class="from"><i></i><span>${ref(place.from, place.fromPushed)} から${place.date ? `${esc(place.date)}に` : ""}分岐${place.guessed ? "（推定）" : ""}</span>${place.ahead ? `<span>${esc(place.ahead)}コミット</span>` : ""}${state}</p>`
          : ""
      }<p class="tip-of"><i></i>${place.branch ? ref(place.branch, place.pushed && !place.elsewhere) : "ブランチなし（特定のコミットを直接開いている）"}${forked ? "" : state}</p></footer>`
    : "";

  const css = fs.readFileSync(path.join(__dirname, "style.css"), "utf8");
  // 判断待ちでなく、量も少ないときは、ゆったり見せる
  const amount = [items, flow, ng, ok, yet, notes].reduce((s, v) => s + v.length, steps.length ? 1 : 0);
  const mode = [tight ? "tight" : "loose", d ? "" : "free", !d && !tight && !r && amount <= 7 ? "airy" : ""].filter(Boolean).join(" ");
  const lower = [proof, memo, where].join("");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark"><title>${esc(`まとめ図｜${data.project}｜${data.title}`)}</title><style>${css}</style></head>
<body><main class="${mode}"><div class="lead">${top}${problems}</div>${act}<div class="guide${what && lower ? "" : " solo"}">${what}${lower ? `<div class="side">${lower}</div>` : ""}</div></main></body></html>
`;
}
module.exports = { render, size };
