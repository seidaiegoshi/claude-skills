#!/usr/bin/env node
// ファイルを変えたのに「まとめ図」を作らずに終わろうとしたら、1回だけ引き止める。
//   UserPromptSubmit … 作業前のファイルの状態を控える
//   PostToolUse      … 編集したこと・図を作ったことを控える
//   Stop             … 変えたのに図が無ければ引き止める
// このフックが失敗しても、本来の作業は止めない（何も出さずに終わる）
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(os.homedir(), ".cache", "visual-reports", "state");

try {
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  // claude -p などの自動実行では、返事の中身が変わってしまうので何もしない
  if (process.env.CLAUDE_CODE_ENTRYPOINT !== "sdk-cli") main(input);
} catch {}

function main(input) {
  const file = path.join(ROOT, `${String(input.session_id).replace(/[^\w-]/g, "_")}.json`);
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  const save = (next) => {
    fs.mkdirSync(ROOT, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next));
  };

  if (input.hook_event_name === "UserPromptSubmit") {
    // 途中で止められた作業は、次の指示へ持ち越す
    if (state.open) return save({ ...state, asked: false });
    sweep();
    return save({ open: true, tree: tree(input.cwd) });
  }

  if (input.hook_event_name === "PostToolUse") {
    if (input.tool_name !== "Bash") {
      const target = input.tool_input?.file_path || input.tool_input?.notebook_path;
      if (!state.edited && target && counts(path.resolve(input.cwd, target), input)) save({ ...state, edited: true });
      return;
    }
    const made = /まとめ図を作成: /.test(JSON.stringify(input.tool_response ?? "")) && /build\.cjs/.test(input.tool_input?.command || "");
    if (made) return save({ ...state, edited: false, bash: false, tree: tree(input.cwd) });
    if (!state.bash) save({ ...state, bash: true });
    return;
  }

  if (input.hook_event_name === "Stop") {
    // 裏で作業が続いているあいだは、まだ終わりではない
    if ((input.background_tasks || []).some((t) => t.type === "subagent" || t.type === "workflow")) return;
    if (!state.asked && (state.edited || (state.bash && changed(state.tree, tree(input.cwd))))) {
      save({ ...state, asked: true });
      console.log(
        JSON.stringify({
          decision: "block",
          reason:
            "ファイルを変えた作業が、まとめ図なしで終わろうとしています。visual-report スキルを起動し、セッション全体のまとめ図を1枚作って渡してください。" +
            "この会話でファイルを変えていない（ほかの作業による変化など）、または作れない理由があるときは、作らずにその旨を一言だけ伝えて終わってかまいません。",
        }),
      );
      return;
    }
    save({ open: false });
  }
}

// 一時ファイルや Claude 自身の控えへの書き込みは、作業に数えない
function counts(target, input) {
  const inside = (dir) => {
    const rel = path.relative(dir, target);
    return !rel.startsWith("..") && !path.isAbsolute(rel);
  };
  if (inside(input.cwd)) return !(input.scratchpad_dir && inside(input.scratchpad_dir));
  return ![os.tmpdir(), "/tmp", "/private/tmp", path.join(os.homedir(), ".claude"), path.join(os.homedir(), ".cache"), input.scratchpad_dir].some((d) => d && inside(d));
}

// 作業フォルダの中身全体を表す番号。コミットしただけでは変わらない。
// 本物の index やオブジェクト置き場には触らないよう、写しを使う
function tree(cwd) {
  const git = (args, env) => {
    const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 6000, env: { ...process.env, ...env } });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const top = git(["rev-parse", "--show-toplevel"]);
  if (!top) return null;
  const at = (name) => path.resolve(cwd, git(["rev-parse", "--git-path", name]));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "visual-report-git-"));
  try {
    const index = path.join(tmp, "index");
    if (fs.existsSync(at("index"))) {
      fs.copyFileSync(at("index"), index);
      // git は index の更新時刻で「直前の変更」を見分ける。写しで新しくなると見落とすので、秒で切り捨てて戻す
      const time = Math.floor(fs.statSync(at("index")).mtimeMs / 1000);
      fs.utimesSync(index, time, time);
    }
    const env = { GIT_INDEX_FILE: index, GIT_OBJECT_DIRECTORY: tmp, GIT_ALTERNATE_OBJECT_DIRECTORIES: at("objects") };
    if (git(["-C", top, "add", "-A"], env) === null) return null;
    const id = git(["write-tree"], env);
    return id && { top, id };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function changed(a, b) {
  return !!(a && b && a.top === b.top && a.id !== b.id);
}

function sweep() {
  if (!fs.existsSync(ROOT)) return;
  const old = Date.now() - 30 * 24 * 60 * 60 * 1000;
  for (const f of fs.readdirSync(ROOT)) {
    const p = path.join(ROOT, f);
    if (fs.statSync(p).mtimeMs < old) fs.unlinkSync(p);
  }
}
