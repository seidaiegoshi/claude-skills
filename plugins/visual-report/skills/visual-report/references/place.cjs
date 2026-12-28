// どのブランチで作業していて、どこから切ったものかと、GitHub の URL を git から読む。
const { spawnSync } = require("node:child_process");

const lines = (v) => (v || "").split("\n").filter(Boolean);

function readPlace(cwd) {
  const git = (...a) => {
    const r = spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  if (git("rev-parse", "--show-toplevel") === null) return null;
  const url = webUrl(git("remote", "get-url", "origin"));
  const branch = git("branch", "--show-current");
  const dirty = !!git("status", "--porcelain");
  if (!branch) return { url, branch: null, dirty };
  const refsOf = (name) => [`refs/heads/${name}`, `refs/remotes/origin/${name}`].filter((r) => git("rev-parse", "--verify", "--quiet", r) !== null);
  const isPushed = (name) => git("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`) !== null;
  const count = (range) => Number(git("rev-list", "--count", range) ?? 0);
  const here = { url, branch, pushed: isPushed(branch), dirty };
  const compare = (remote) => Object.assign(here, { pushed: true, unpushed: count(`${remote}..HEAD`), behind: count(`HEAD..${remote}`) });
  if (here.pushed) compare(`refs/remotes/origin/${branch}`);
  const recorded = fromReflog(git, branch);
  const known = recorded && refsOf(recorded).length ? recorded : null;
  const from = known || nearest(git, branch);
  // 別の名前や別のリモートへ push していることがある。切った元を指しているだけなら、push 済みとはみなさない
  const upstream = here.pushed ? null : git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}");
  if (upstream && ![from, "main", "master", "develop"].some((x) => x && upstream.endsWith(`/${x}`))) Object.assign(compare(upstream), { elsewhere: true });
  if (!from) return here;
  const start = { ...here, from, fromPushed: isPushed(from), guessed: !known };
  // 手元の控えは古いことがあるので、手元と origin の両方に無いコミットだけを、このブランチの分とみなす
  const not = refsOf(from).map((ref) => `^${ref}`);
  const ahead = Number(git("rev-list", "--count", "HEAD", ...not));
  // まだコミットが無いか、もう取り込まれている。どこで分かれたかは決められない
  if (!ahead) return start;
  // 自分の最初のコミットの親が、分かれた所。途中で切った元を取り込んでいても変わらない
  const first = lines(git("rev-list", "--first-parent", "HEAD", ...not)).at(-1);
  const cut = git("rev-parse", "--verify", "--quiet", `${first}^`);
  if (!cut) return { ...start, ahead };
  const [month, day] = git("log", "-1", "--format=%cd", "--date=format:%m/%d", cut).split("/").map(Number);
  return { ...start, ahead, commit: cut.slice(0, 7), date: `${month}/${day}` };
}

// リモートの URL から、ブラウザで開ける GitHub の URL を作る。URL に埋まった認証情報は写さない
function webUrl(remote) {
  const m =
    /^(?:https?:\/\/(?:[^@/]*@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(remote || "") ||
    // クラウドのセッションでは、手元の中継を通すので形が違う
    /^https?:\/\/(?:[^@/]*@)?(?:127\.0\.0\.1|localhost)(?::\d+)?\/git\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(remote || "");
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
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
  const all = lines(git("for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"))
    .map((ref) => ({ ref, name: ref.replace(/^refs\/(?:heads|remotes\/origin)\//, "") }))
    .filter((x) => x.name !== branch && x.name !== "HEAD")
    .map((x) => ({ ...x, distance: Number(git("rev-list", "--count", `${x.ref}..HEAD`) ?? Infinity), rank: mains.includes(x.name) ? 0 : 1 }))
    .sort((a, b) => a.distance - b.distance || a.rank - b.rank);
  // 距離が 0 のブランチは、ここから派生した子か、同じ所の控え。main などのほかは元とみなさない
  return all.find((x) => x.distance > 0 || x.rank === 0)?.name || null;
}

module.exports = { readPlace, webUrl };
