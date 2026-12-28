const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const BUILD = path.join(__dirname, "../skills/visual-report/references/build.cjs");
const MIN = { project: "p", title: "t", issue: null, changes: [{ icon: "file", text: "c" }], checks: { ok: [{ text: "o", note: "n" }] }, done: "d" };

function build(more, args = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vr-build-"));
  fs.writeFileSync(path.join(dir, "r.json"), JSON.stringify(more === null ? null : { ...MIN, ...more }));
  const r = spawnSync("node", [BUILD, path.join(dir, "r.json"), "--repo", dir, "--out-dir", path.join(dir, "out"), ...args], { encoding: "utf8" });
  assert.doesNotMatch(r.stderr, /\n\s+at /, "例外の生の記録を出さない");
  const out = path.join(dir, "out");
  return { code: r.status, err: r.stderr, html: r.status === 0 ? fs.readFileSync(path.join(out, fs.readdirSync(out)[0]), "utf8") : "" };
}
const ng = (n) => ({ checks: { ng: Array.from({ length: n }, (_, i) => ({ text: `問題その${i}` })) }, done: undefined, next: "直す" });

test("最小の中身で作れる。無い欄の見出しは出ない", () => {
  const { code, html } = build({});
  assert.equal(code, 0);
  for (const x of ["残っている問題<", "決めてほしいこと<", "まだ確かめていない<", "目的<", 'class="flow']) assert.ok(!html.includes(x), x);
});
test("中身を HTML として解釈させない", () => {
  const { html } = build({ title: '<img src=x onerror="a">' });
  assert.ok(!html.includes("<img src=x"));
});
test("問題は何件あっても全部出る", () => {
  const { html } = build(ng(12));
  for (let i = 0; i < 12; i++) assert.ok(html.replaceAll("<wbr>", "").includes(`問題その${i}<`));
});
test("調べただけなら「分かったこと」、確認が無い会話でも作れる", () => {
  const { code, html } = build({ changes: undefined, findings: [{ icon: "db", text: "x" }], checks: {} });
  assert.equal(code, 0);
  assert.ok(html.includes("<h2>分かったこと") && !html.includes("<h2>変えたこと"));
});
test("書き間違えた項目は、黙って消さずに止まる", () => {
  for (const x of [{ checks: { NG: [{ text: "x" }] } }, { note: "x" }, { notes: "x" }]) assert.equal(build(x).code, 1);
});
test("問題や続きが残っているのに、終わったことにできない", () => {
  assert.equal(build({ ...ng(1), done: "d", next: undefined }).code, 1);
  assert.equal(build({ steps: [{ text: "a", state: "done" }, { text: "b", state: "todo" }] }).code, 1);
});
test("壊れた中身は、直す場所を伝えて止まる", () => {
  const side = (x) => ({ result: { before: { text: "a", ...x }, after: { text: "b" } } });
  for (const x of [null, { changes: "x" }, { steps: [null, null] }, side({ focus: "abcd" }), side({ image: 1 }), side({ image: "no.png" }), { decision: { question: "q", options: null }, done: undefined }]) {
    const { code, err } = build(x);
    assert.equal(code, 1);
    assert.ok(err.trim());
  }
});
test("1画面に収まらないおそれがあれば、作ったうえで知らせる", () => {
  const { code, err } = build({ title: "あ".repeat(30) });
  assert.equal(code, 0);
  assert.match(err, /title.*: 30字 → 24字以内/);
  assert.doesNotMatch(build({}).err, /収まらない/);
});
test("アイコンの名前と、問題の場所の書き間違いで止まる", () => {
  assert.equal(build({ changes: [{ text: "c" }] }).code, 1);
  assert.equal(build({ changes: [{ icon: "constructor", text: "c" }] }).code, 1);
  assert.equal(build({ checks: { ng: [{ text: "x", at: "無い場所" }] }, done: undefined, next: "n" }).code, 1);
});
test("見本が、1画面・明暗・文字の大きさの検査に合格する", (t) => {
  if (spawnSync("node", ["-e", 'require("playwright")'], { cwd: __dirname }).status !== 0) return t.skip("Playwright が無い");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vr-evals-"));
  const run = (f) => spawnSync("node", [path.join(__dirname, "../evals", f), dir], { encoding: "utf8" });
  assert.equal(run("render.cjs").status, 0);
  const { status, stdout, stderr } = run("check.cjs");
  assert.equal(status, 0, stdout + stderr);
});
test("未コミットの変更があっても、push 済みかどうかは消えない", () => {
  const { render } = require("../skills/visual-report/references/layout.cjs");
  const place = { url: null, branch: "b", pushed: true, unpushed: 0, dirty: true };
  const html = render({ data: MIN, place, now: new Date(), image: String });
  assert.ok(html.includes("push済み") && html.includes("未コミットの変更あり"));
});
