// どのブランチで作業していて、どこから切ったものかを git から読む。
const { spawnSync } = require("node:child_process");

const lines = (v) => (v || "").split("\n").filter(Boolean);

function readPlace(cwd) {
  const git = (...a) => {
    const r = spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  if (git("rev-parse", "--show-toplevel") === null) return null;
  const branch = git("branch", "--show-current");
  if (!branch) return { branch: null };
  // 手元のブランチは古いことがあるので、origin 側があれば両方見る
  const refsOf = (name) => [`refs/heads/${name}`, `refs/remotes/origin/${name}`].filter((r) => git("rev-parse", "--verify", "--quiet", r) !== null);
  const recorded = fromReflog(git, branch);
  const known = recorded && refsOf(recorded).length ? recorded : null;
  const from = known || nearest(git, branch);
  if (!from) return { branch };
  // 分かれた所がいちばん近い側を使う
  const cut = refsOf(from)
    .map((ref) => git("merge-base", ref, "HEAD"))
    .filter(Boolean)
    .map((id) => ({ id, ahead: Number(git("rev-list", "--count", `${id}..HEAD`)) }))
    .sort((a, b) => a.ahead - b.ahead)[0];
  if (!cut) return { branch, from, guessed: !known };
  const [month, day] = git("log", "-1", "--format=%cd", "--date=format:%m/%d", cut.id).split("/").map(Number);
  return { branch, from, guessed: !known, commit: cut.id.slice(0, 7), date: `${month}/${day}`, ahead: cut.ahead };
}

// 切ったときの記録が残っていれば、それが確か
function fromReflog(git, branch) {
  const created = /^branch: Created from (.+)$/.exec(lines(git("reflog", "show", "--format=%gs", branch, "--")).at(-1) || "")?.[1];
  if (!created) return null;
  const head = "checkout: moving from ";
  const tail = ` to ${branch}`;
  // 新しい順に並ぶので、最後のものがブランチを切ったときの移動
  const moves = lines(git("reflog", "show", "--format=%gs", "HEAD", "--")).filter((x) => x.startsWith(head) && x.endsWith(tail) && x !== `${head}${branch}${tail}`);
  const source = created === "HEAD" ? moves.at(-1)?.slice(head.length, -tail.length) : created;
  const name = source?.replace(/^refs\/heads\//, "").replace(/^(?:refs\/remotes\/)?origin\//, "");
  return name && name !== branch ? name : null;
}

// 記録が無ければ、分かれた所がいちばん近いブランチとみなす。並んだら main などを選ぶ
function nearest(git, branch) {
  const mains = ["main", "master", "develop"];
  if (mains.includes(branch)) return null;
  return lines(git("for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"))
    .map((ref) => ({ ref, name: ref.replace(/^refs\/(?:heads|remotes\/origin)\//, "") }))
    .filter((x) => x.name !== branch && x.name !== "HEAD")
    .map((x) => ({ ...x, distance: Number(git("rev-list", "--count", `${x.ref}..HEAD`) ?? Infinity), rank: mains.includes(x.name) ? 0 : 1 }))
    .sort((a, b) => a.distance - b.distance || a.rank - b.rank)[0]?.name || null;
}

module.exports = { readPlace };
