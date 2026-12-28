#!/usr/bin/env node
// まとめ図の機械検査。1枚で完結するか、読めるかを測り、だめなら終了コード1で終わる。
//   node evals/check.cjs <html か、html の入ったフォルダ>... [--shots <画像の保存先>]
// 合格の基準（高さは中身の下端。題材の名前が small・typical・research・next なら「ふつう」、それ以外は「重い」）
const LIMIT = { phone: { normal: 760, heavy: 844 }, pc: { normal: 640, heavy: 700 }, font: 12, gap: 12, contrast: 4.5, large: 3 };
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const argv = process.argv.slice(2);
const at = argv.indexOf("--shots");
const shots = at === -1 ? null : path.resolve(argv.splice(at, 2)[1]);
const files = argv.flatMap((f) => (fs.statSync(f).isDirectory() ? fs.readdirSync(f).filter((x) => x.endsWith(".html")).map((x) => path.join(f, x)) : [f])).map((f) => path.resolve(f));
const VIEWS = [["phone", 390, 760], ["narrow", 320, 640], ["mid600", 600, 800], ["mid768", 768, 1024], ["mid959", 959, 700], ["mid960", 960, 700], ["pc", 1100, 640]];

// ブラウザの中で動かす。文字どうしが重なっている所を返す
function overlaps() {
  const boxes = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode()); ) {
    if (!n.data.trim() || n.parentElement.closest("style,script") || !n.parentElement.checkVisibility()) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.width > 1) boxes.push([n, r]);
  }
  const bad = [];
  boxes.forEach(([a, r], i) => {
    for (const [b, q] of boxes.slice(i + 1))
      if (a !== b && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1.5 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 6) bad.push(`文字が重なる「${a.data.trim().slice(0, 8)}」と「${b.data.trim().slice(0, 8)}」`);
  });
  return bad;
}

// 押すと出るものを開き、画面内に収まるか、外側を押すと閉じるか、下のリンクが反応しないかを見る
async function press(page, moves) {
  const bad = [];
  const { width, height } = page.viewportSize();
  const inside = (r) => r && r.x >= -1 && r.y >= -1 && r.x + r.width <= width + 1 && r.y + r.height <= height + 1;
  for (const b of await page.locator("button[popovertarget]:not([popovertargetaction]):visible").elementHandles()) {
    const id = await b.getAttribute("popovertarget");
    // 外側を押す場所は、リンクの真上を選ぶ
    await b.click();
    if (!inside(await page.locator(`#${id}`).boundingBox())) bad.push(`開いた面が画面の外に出る（${id}）`);
    await page.evaluate(() => scrollTo(0, 0));
    const spot = await page.locator("header a").first().boundingBox().catch(() => null);
    await page.mouse.click(spot ? spot.x + 5 : 5, spot ? spot.y + 5 : 5);
    await page.waitForTimeout(30);
    if (moves.splice(0).length) bad.push("外側を押すと、下のリンクへ移動する");
    const left = await page.evaluate(() => [...document.querySelectorAll(":popover-open")].map((e) => (e.hidePopover(), e.id)));
    if (left.length) bad.push(`外側を押しても閉じないか、別の面が開く（${id}）`);
  }
  for (const s of await page.locator("summary:visible").elementHandles()) {
    await s.click();
    if (!inside(await (await s.$(".pic")).boundingBox())) bad.push("拡大した画像が画面の外に出る");
    await page.mouse.click(5, 5);
    if (await page.evaluate(() => [...document.querySelectorAll("details[open]")].map((e) => (e.open = false)).length)) bad.push("拡大した画像の外側を押しても閉じない");
  }
  return bad;
}

// ブラウザの中で動かす
function measure(limit) {
  const main = document.querySelector("main") || document.body;
  const bad = [];
  const rgba = (v) => {
    const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    c.fillStyle = v;
    c.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3])).concat(1);
  const lum = (c) => [0.2126, 0.7152, 0.0722].reduce((s, k, i) => { const v = c[i] / 255; return s + k * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
  const back = (el) => {
    const stack = [];
    for (let e = el; e; e = e.parentElement) stack.push(rgba(getComputedStyle(e).backgroundColor));
    return stack.reverse().reduce((u, t) => over(t, u), rgba(getComputedStyle(document.documentElement).colorScheme.includes("dark") && matchMedia("(prefers-color-scheme:dark)").matches ? "#121212" : "#fff"));
  };
  let min = 99, low = 99;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode()); ) {
    const s = n.textContent.trim();
    const el = n.parentElement;
    if (!s || el.closest("style,script,title") || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const st = getComputedStyle(el);
    const size = parseFloat(st.fontSize);
    min = Math.min(min, size);
    if (size < limit.font) bad.push(`文字が小さい ${size}px「${s.slice(0, 14)}」`);
    const bg = back(el), fg = over(rgba(st.color), bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    low = Math.min(low, ratio);
    const need = size >= 24 || (size >= 18.66 && st.fontWeight >= 700) ? limit.large : limit.contrast;
    if (ratio < need) bad.push(`読みにくい色 ${ratio.toFixed(1)}「${s.slice(0, 14)}」`);
    if (r.right > innerWidth + 1 || r.left < -1) bad.push(`横にはみ出し「${s.slice(0, 14)}」`);
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const o = getComputedStyle(e);
      if (o.overflow === "visible") continue;
      const b = e.getBoundingClientRect();
      if (r.right > b.right + 1.5 || r.bottom > b.bottom + 1.5) bad.push(`切れている「${s.slice(0, 14)}」`);
    }
  }
  // 大きな文の最後の行に、1〜2文字だけ取り残されていないか
  for (const el of document.querySelectorAll("h1, .q")) {
    const range = document.createRange();
    const rows = new Map();
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = texts.nextNode()); )
      for (let i = 0; i < n.length; i++) {
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const y = Math.round(range.getBoundingClientRect().top);
        rows.set(y, (rows.get(y) || "") + n.data[i]);
      }
    const last = [...rows.values()].at(-1);
    if (rows.size > 1 && [...last].length <= 2) bad.push(`最後の行に「${last}」だけ残っている`);
  }
  // 隣り合う列の文字が近すぎて、続きに見えないか
  const edges = (el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return [...r.getClientRects()].filter((x) => x.width > 1);
  };
  for (const box of document.querySelectorAll(".both")) {
    const [a, b] = [box.querySelectorAll(".ok .t, .ok .n, .ok .more"), box.querySelectorAll(".yet h2, .yet li")].map((v) => [...v].flatMap(edges));
    if (!a.length || !b.length) continue;
    const gap = Math.min(...b.map((x) => x.left)) - Math.max(...a.map((x) => x.right));
    if (gap < limit.gap) bad.push(`左右の列が近い ${gap.toFixed(0)}px`);
  }
  bad.push(...overlaps());
  for (const mark of document.querySelectorAll(".pic u")) {
    const [m, p] = [mark, mark.closest(".pic")].map((e) => e.getBoundingClientRect());
    const seen = (a, b, c, d) => (Math.min(b, d) - Math.max(a, c)) / (b - a);
    if (seen(m.left, m.right, p.left, p.right) < 0.8 || seen(m.top, m.bottom, p.top, p.bottom) < 0.8) bad.push("画像の変えた所が、枠の外に出ている");
  }
  if (document.documentElement.scrollWidth > innerWidth) bad.push("横スクロールが出る");
  const shown = [...document.querySelectorAll("[data-must]")].filter((e) => !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })).map((e) => e.textContent.slice(0, 14));
  if (shown.length) bad.push(`隠れている問題・判断: ${shown.join("、")}`);
  return { height: Math.ceil(main.getBoundingClientRect().bottom + scrollY), min, low, bad: [...new Set(bad)] };
}

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  await Promise.all(files.map(async (f) => {
    const name = path.basename(f, ".html");
    const kind = /^(small|typical|research|next)/.test(name) ? "normal" : "heavy";
    const rows = [];
    for (const [view, width, height] of VIEWS)
      for (const scheme of ["light", "dark"]) {
        const page = await browser.newPage({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 2 });
        page.setDefaultTimeout(3000);
        const outside = [];
        const moves = [];
        // 外へは出さず、出ようとしたことだけを記録する
        await page.route(/^https?:/, (route) => {
          (route.request().isNavigationRequest() ? moves : outside).push(route.request().url());
          return route.fulfill({ status: 204 }); // ページを移らせない
        });
        await page.goto(`file://${f}`);
        await page.addScriptTag({ content: overlaps.toString() });
        const m = await page.evaluate(measure, LIMIT);
        const max = LIMIT[view]?.[kind];
        if (max && m.height > max) m.bad.unshift(`1枚に収まらない ${m.height}px（上限 ${max}px）`);
        if (outside.length) m.bad.push(`外部へ通信している ${outside[0]}`);
        if (shots && ["phone", "pc"].includes(view)) await page.screenshot({ path: path.join(shots, `${name}-${view}-${scheme}.png`), fullPage: true });
        if (scheme === "light" && ["phone", "narrow", "pc"].includes(view)) m.late = await press(page, moves).catch((e) => [`押す操作の途中で止まった: ${e.message.split("\n")[0]}`]);
        if (scheme === "light" && view === "phone") {
          await page.evaluate(() => { for (const [e, v] of [...document.querySelectorAll("main *")].map((e) => [e, parseFloat(getComputedStyle(e).fontSize)])) Object.assign(e.style, { fontSize: `${v * 1.3}px`, lineHeight: "1.4" }); });
          await page.addScriptTag({ content: overlaps.toString() });
          m.late.push(...(await page.evaluate(() => overlaps())).map((x) => `文字を1.3倍にすると、${x}`));
        }
        m.bad.push(...new Set(m.late || []));
        if (m.bad.length) failed++;
        rows.push(`${m.bad.length ? "×" : "○"} ${name} ${view} ${scheme}  高さ${m.height}${max ? `/${max}` : ""} 最小文字${m.min}px 最低コントラスト${m.low.toFixed(1)}${m.bad.map((x) => `\n    - ${x}`).join("")}`);
        await page.close();
      }
    console.log(rows.join("\n"));
  }));
  await browser.close();
  console.log(failed ? `\n不合格 ${failed} 件` : "\nすべて合格");
  process.exit(failed ? 1 : 0);
})();
