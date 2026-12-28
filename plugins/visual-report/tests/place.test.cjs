const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { readPlace } = require("../skills/visual-report/references/place.cjs");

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
  assert.deepEqual(readPlace(repo().cwd), { branch: "main" });
  assert.equal(readPlace(fs.mkdtempSync(path.join(os.tmpdir(), "vr-none-"))), null);
});
