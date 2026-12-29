#!/usr/bin/env node
// 報告に載せる本物の画面を WebP（軽い画像形式）で保存する。引数は書いた順に実行する。
//
//   node capture.cjs --base http://localhost:3000 --out-dir <フォルダ> [--storage-state auth.json] [--width 1280] \
//     --goto /invoices/14 --show '#pdf' --shot after --click '#pdf' --wait '.toast' --shot saved
//
//   --goto <パス>        開く
//   --show <セレクタ>    見える位置まで動かし、報告の click と focus に書く位置（%）を出す
//   --click <セレクタ>   押す
//   --fill <セレクタ> <文字>   入力する
//   --wait <セレクタ>    出るまで待つ
//   --pause <ミリ秒>     待つ（動きが終わるまで、など）
//   --shot <名前>        <名前>.webp に保存する
const fs = require("node:fs");
const path = require("node:path");

// build.cjs からも使う
function loadPlaywright() {
  const cwd = process.cwd();
  const paths = [cwd, path.join(cwd, "e2e"), path.join(cwd, "..", "e2e")];
  for (const name of ["playwright", "@playwright/test"]) {
    for (const find of [() => require.resolve(name, { paths }), () => require.resolve(name)]) {
      try {
        return require(find());
      } catch {}
    }
  }
  throw new Error(`playwright が見つからない。探した場所: ${paths.join(", ")}`);
}

// 報告が重いと、アプリの表示画面で開けない。文字が読める範囲で縮めて WebP にする
async function toWebp(context, bytes, { type = "image/png", width = 1600, quality = 0.8 } = {}) {
  const page = await context.newPage();
  try {
    const url = await page.evaluate(async ([src, width, quality]) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const scale = Math.min(1, width / img.width);
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/webp", quality);
    }, [`data:${type};base64,${bytes.toString("base64")}`, width, quality]);
    return Buffer.from(url.split(",")[1], "base64");
  } finally {
    await page.close();
  }
}

module.exports = { loadPlaywright, toWebp };
if (require.main === module) main();

function main() {
  const SETTING = ["base", "out-dir", "storage-state", "width", "height"];
  const STEP = { goto: 1, show: 1, click: 1, fill: 2, wait: 1, pause: 1, shot: 1 };
  const set = {};
  const steps = [];
  const argv = process.argv.slice(2);
  while (argv.length) {
    const key = argv.shift().replace(/^--/, "");
    if (SETTING.includes(key)) set[key] = argv.shift();
    else if (STEP[key]) steps.push([key, ...argv.splice(0, STEP[key])]);
    else {
      console.error(`不明な引数: ${key}`);
      process.exit(1);
    }
  }

  (async () => {
    if (!steps.some(([k]) => k === "shot")) throw new Error("--shot が1つも無い");
    const outDir = set["out-dir"];
    if (!outDir) throw new Error("--out-dir（プロジェクトの外のフォルダ）を渡す");
    fs.mkdirSync(outDir, { recursive: true });
    // 報告の画面枠が 16:9 なので、同じ比率で撮る
    const width = Number(set.width || 1280);
    const height = Number(set.height || Math.round((width * 9) / 16));
    const browser = await loadPlaywright().chromium.launch();
    try {
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 2,
        locale: "ja-JP",
        timezoneId: "Asia/Tokyo",
        storageState: set["storage-state"],
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      for (const [kind, a, b] of steps) {
        const el = () => page.locator(a).first();
        // networkidle では待たない（開発サーバーは通信をつなぎ続けるので終わらない）
        if (kind === "goto") await page.goto(set.base ? new URL(a, set.base).href : a, { waitUntil: "load" });
        if (kind === "click") await el().click();
        if (kind === "fill") await el().fill(b);
        if (kind === "wait") await el().waitFor({ state: "visible" });
        if (kind === "pause") await page.waitForTimeout(Number(a));
        if (kind === "show") {
          await el().scrollIntoViewIfNeeded();
          const r = await el().boundingBox();
          const x = (v) => Math.round((v / width) * 1000) / 10;
          const y = (v) => Math.round((v / height) * 1000) / 10;
          console.log(`${a}\t"click":[${x(r.x + r.width / 2)},${y(r.y + r.height / 2)}]\t"focus":[${x(r.x - 6)},${y(r.y - 6)},${x(r.width + 12)},${y(r.height + 12)}]`);
        }
        if (kind === "shot") {
          await page.waitForTimeout(600); // 表示の動きが落ち着くのを待つ
          const out = path.join(outDir, `${a}.webp`);
          fs.writeFileSync(out, await toWebp(context, await page.screenshot()));
          console.log(`${out}\t${Math.round(fs.statSync(out).size / 1024)}KB\t${page.url()}`);
        }
      }
    } finally {
      await browser.close();
    }
  })().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
