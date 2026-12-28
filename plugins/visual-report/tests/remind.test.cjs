// 走らせ方: node --test plugins/visual-report/tests/remind.test.cjs
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");

const HOOK = path.join(__dirname, "../hooks/remind.cjs");

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "vr-home-"));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "vr-repo-"));
  const git = (...a) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" });
  git("init", "-q");
  fs.writeFileSync(path.join(cwd, "a.txt"), "1");
  git("add", ".");
  git("commit", "-qm", "1");
  const hook = (hook_event_name, more = {}, env = {}) => {
    const r = spawnSync("node", [HOOK], { input: JSON.stringify({ session_id: "s", cwd, hook_event_name, ...more }), encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_ENTRYPOINT: "cli", ...env } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    return r.stdout ? JSON.parse(r.stdout).decision : "allow";
  };
  return {
    cwd, git, hook,
    ask: () => hook("UserPromptSubmit"),
    stop: (more, env) => hook("Stop", more, env),
    edit: (f = path.join(cwd, "a.txt")) => hook("PostToolUse", { tool_name: "Edit", tool_input: { file_path: f } }),
    bash: (command = "x", stdout = "") => hook("PostToolUse", { tool_name: "Bash", tool_input: { command }, tool_response: { stdout } }),
    write: (v) => fs.writeFileSync(path.join(cwd, "a.txt"), v),
  };
}
const BUILT = ["node build.cjs r.json", "まとめ図を作成: /x.png（1KB）"];

test("何も変えていなければ引き止めない", () => {
  const t = setup();
  t.ask(); t.bash("ls");
  assert.equal(t.stop(), "allow");
});
test("編集したら1回だけ引き止め、次の質問だけの指示では止めない", () => {
  const t = setup();
  t.ask(); t.edit();
  assert.equal(t.stop(), "block");
  assert.equal(t.stop(), "allow");
  t.ask();
  assert.equal(t.stop(), "allow");
});
test("図を作れば引き止めない。作ったあとのコミットだけでも止めない", () => {
  const t = setup();
  t.ask(); t.write("2"); t.edit(); t.bash(...BUILT);
  t.git("commit", "-qam", "2"); t.bash("git commit");
  assert.equal(t.stop(), "allow");
});
test("図を作ったあとにまた変えたら引き止める", () => {
  const t = setup();
  t.ask(); t.edit(); t.bash(...BUILT); t.edit();
  assert.equal(t.stop(), "block");
});
test("コマンドで変えて、コミットまで済ませていても引き止める", () => {
  const t = setup();
  t.ask(); t.write("2"); t.git("commit", "-qam", "2"); t.bash("sed");
  assert.equal(t.stop(), "block");
});
test("コマンドを使っていないのに変わったもの（ほかのセッションなど）では止めない", () => {
  const t = setup();
  t.ask(); t.write("2");
  assert.equal(t.stop(), "allow");
});
test("リポジトリの状態を汚さない", () => {
  const t = setup();
  t.write("2"); fs.writeFileSync(path.join(t.cwd, "new.txt"), "n");
  const before = [t.git("status", "--porcelain"), t.git("count-objects")];
  t.ask();
  assert.deepEqual([t.git("status", "--porcelain"), t.git("count-objects")], before);
});
test("一時フォルダへの書き込みは数えない", () => {
  const t = setup();
  t.ask(); t.edit(path.join(os.tmpdir(), "report.json"));
  assert.equal(t.stop(), "allow");
});
test("裏の作業が残るあいだは待ち、終わってから引き止める", () => {
  const t = setup();
  t.ask(); t.edit();
  assert.equal(t.stop({ background_tasks: [{ type: "subagent" }] }), "allow");
  t.ask();
  assert.equal(t.stop({ background_tasks: [{ type: "shell" }] }), "block");
});
test("自動実行（claude -p）では何もしない", () => {
  const t = setup();
  t.ask(); t.edit();
  assert.equal(t.stop({}, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }), "allow");
});
