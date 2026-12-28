#!/usr/bin/env node
// 評価用の見本（fixtures/*.json）を、決まったブランチ情報と時刻で描く。
//   node evals/render.cjs <出力フォルダ>
const fs = require("node:fs");
const path = require("node:path");
const { render } = require("../skills/visual-report/references/layout.cjs");

const from = path.join(__dirname, "fixtures");
const out = path.resolve(process.argv[2] || stop());
function stop() {
  console.error("使い方: node evals/render.cjs <出力フォルダ>");
  process.exit(1);
}
const base = { url: "https://github.com/example/app", pushed: true, dirty: false, unpushed: 0, fromPushed: true, guessed: false };
const long = { ...base, branch: "feature/318-migrate-login-to-new-auth-service", unpushed: 2, from: "release/2027-01", ahead: 27, date: "12/3" };
const PLACE = {
  typical: { ...base, branch: "feature/42-csv-export", from: "develop", ahead: 4, date: "12/20" },
  heavy: long,
  screens: long,
  small: { ...base, branch: "main" },
  next: { ...base, branch: "feature/42-csv-export", from: "develop", ahead: 4, date: "12/20", dirty: true },
  tall: { ...base, branch: "feature/bulk-delete", pushed: false, from: "main", ahead: 3, date: "12/24" },
  research: { ...base, branch: "research/88-slow-list", from: "main", guessed: true, dirty: true, ahead: 1, date: "12/20" },
};
const image = (p) => `data:image/png;base64,${fs.readFileSync(path.join(from, p)).toString("base64")}`;
fs.mkdirSync(out, { recursive: true });
for (const [name, place] of Object.entries(PLACE)) {
  const data = JSON.parse(fs.readFileSync(path.join(from, `${name}.json`), "utf8"));
  fs.writeFileSync(path.join(out, `${name}.html`), render({ data, place, now: new Date(2026, 11, 28, 20, 33), image }));
}
