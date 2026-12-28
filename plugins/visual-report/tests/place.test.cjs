const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { readPlace, webUrl } = require("../skills/visual-report/references/place.cjs");

function repo() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "vr-place-"));
  const git = (...a) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: "pipe" }).trim();
  const commit = () => git("commit", "-q", "--allow-empty", "-m", "x");
  git("init", "-q", "-b", "main");
  commit();
  return { cwd, git, commit };
}

test("切った元・分かれた所・コミット数が分かる", () => {
  const { cwd, git, commit } = repo();
  git("checkout", "-q", "-b", "develop"); commit();
  const start = git("rev-parse", "HEAD").slice(0, 7);
  git("checkout", "-q", "-b", "feature/14-pdf"); commit(); commit();
  const p = readPlace(cwd);
  assert.deepEqual([p.branch, p.from, p.guessed, p.commit, p.ahead], ["feature/14-pdf", "develop", false, start, 2]);
});
test("切った元が先に進んでも、分かれた所は変わらない", () => {
  const { cwd, git, commit } = repo();
  const start = git("rev-parse", "HEAD").slice(0, 7);
  git("checkout", "-q", "-b", "work"); commit();
  git("checkout", "-q", "main"); git("commit", "-q", "--allow-empty", "-m", "other"); git("checkout", "-q", "work");
  const p = readPlace(cwd);
  assert.deepEqual([p.from, p.commit, p.ahead], ["main", start, 1]);
});
test("記録が無ければ、近いブランチを推定と明示する", () => {
  const { cwd, git, commit } = repo();
  git("checkout", "-q", "-b", "work"); commit();
  git("reflog", "expire", "--expire=now", "--all");
  const p = readPlace(cwd);
  assert.deepEqual([p.from, p.guessed], ["main", true]);
});
test("main で直接作業しているときと、git の外", () => {
  assert.deepEqual(readPlace(repo().cwd), { url: null, branch: "main", pushed: false, dirty: false });
  assert.equal(readPlace(fs.mkdtempSync(path.join(os.tmpdir(), "vr-none-"))), null);
});
test("GitHub の URL を作り、認証情報は写さない", () => {
  for (const u of ["git@github.com:o/r.git", "https://github.com/o/r", "https://user:secret@github.com/o/r.git", "ssh://git@github.com/o/r.git", "http://local_proxy@127.0.0.1:1234/git/o/r"])
    assert.equal(webUrl(u), "https://github.com/o/r");
  assert.equal(webUrl("https://git.example.com/o/r.git"), null);
  assert.equal(webUrl(null), null);
});
test("自分から派生した子ブランチを、切った元と間違えない", () => {
  const { cwd, git, commit } = repo();
  git("checkout", "-q", "-b", "feat-a"); commit(); commit();
  git("checkout", "-q", "-b", "feat-b"); commit(); git("checkout", "-q", "feat-a");
  git("reflog", "expire", "--expire=now", "--all");
  const p = readPlace(cwd);
  assert.deepEqual([p.from, p.guessed, p.ahead], ["main", true, 2]);
});
test("途中で切った元を取り込んでも、分かれた所は変わらない", () => {
  const { cwd, git } = repo();
  const start = git("rev-parse", "HEAD").slice(0, 7);
  const add = (f) => { fs.writeFileSync(path.join(cwd, f), f); git("add", "."); git("commit", "-q", "-m", f); };
  git("checkout", "-q", "-b", "work"); add("a");
  git("checkout", "-q", "main"); add("b"); git("checkout", "-q", "work"); git("merge", "-q", "--no-edit", "main"); add("c");
  assert.deepEqual([readPlace(cwd).from, readPlace(cwd).commit], ["main", start]);
});
test("未コミットの変更が分かる", () => {
  const { cwd } = repo();
  fs.writeFileSync(path.join(cwd, "a"), "a");
  assert.equal(readPlace(cwd).dirty, true);
});
test("ブランチを開いていなくても、未コミットの変更が分かる", () => {
  const { cwd, git } = repo();
  git("checkout", "-q", "--detach");
  fs.writeFileSync(path.join(cwd, "a"), "a");
  assert.deepEqual([readPlace(cwd).branch, readPlace(cwd).dirty], [null, true]);
});
