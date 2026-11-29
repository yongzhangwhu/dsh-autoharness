// P8：面板窄屏（375px）与键盘可访问性回归。
//
// 1) 用现有 test/render-preview.mjs 生成真实静态页（detail / list / home / wizard），
//    不复制渲染逻辑，也不启动额外服务。
// 2) 纯 Node 静态断言：步骤条 / 计划树 / 导图容器的 overflow、:focus-visible 规则、
//    按钮 aria-label、markup 可聚焦性、生成 HTML 中没有固定超宽元素。
// 3) 本机有 Chrome / Edge / Chromium 时，通过 --remote-debugging-pipe 走 CDP
//    （不装任何依赖、不新开 npm 包）把视口精确设成 375×900，真实测量
//    scrollWidth <= clientWidth，并用 Tab / focus() 验证焦点可见与树行可聚焦。
//
// 没有可用浏览器时：静态断言照跑，浏览器测量标记 SKIP，不误报。
//
// 用法：node test/responsive-a11y.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const clientFile = path.join(root, "client.js");
const pkgFile = path.join(root, "package.json");
const renderPreview = path.join(here, "render-preview.mjs");
const outDir = path.join(here, "out", "p8-a11y");
fs.mkdirSync(outDir, { recursive: true });

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

// ---------- 1. 用 render-preview 生成四个视图 ----------
const baseEnv = { ...process.env };
for (const k of ["AH_VIEW", "AH_STAGE", "AH_MAP", "AH_RUN", "AH_MAPSIZE", "AH_LIGHT", "AH_RUNS"]) delete baseEnv[k];

const views = [
  { id: "detail", env: { AH_STAGE: "2", AH_MAP: "1" } }, // 计划步：步骤条 + 计划树 + 已展开导图
  { id: "list", env: { AH_VIEW: "list" } },
  { id: "home", env: { AH_VIEW: "home" } },
  { id: "wizard", env: { AH_VIEW: "wizard" } },
];
const pages = {};
for (const v of views) {
  const out = path.join(outDir, v.id + ".html");
  const r = spawnSync(process.execPath, [renderPreview, out], {
    cwd: root,
    env: { ...baseEnv, ...v.env },
    encoding: "utf8",
  });
  const ok = r.status === 0 && fs.existsSync(out);
  const tail = ((r.stdout || "") + (r.stderr || "")).trim().split(/\r?\n/).filter(Boolean).pop() || "";
  check("render-preview 生成 " + v.id + " 视图", ok, ok ? path.basename(out) : tail);
  if (ok) pages[v.id] = fs.readFileSync(out, "utf8");
}

const detail = pages.detail || "";
if (!detail) {
  console.log("FAIL 没有 detail 页，后续断言无法执行");
  process.exitCode = 1;
} else {
  // ---------- 2. 静态断言 ----------
  const styleMatch = /<style>([\s\S]*?)<\/style>/.exec(detail);
  const css = styleMatch ? styleMatch[1] : "";
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const cssRule = (sel) => {
    const m = new RegExp(escRe(sel) + "\\s*\\{([^}]*)\\}").exec(css);
    return m ? m[1] : "";
  };
  const scrollable = (sel) => /overflow-x\s*:\s*(auto|scroll)/.test(cssRule(sel));

  const stagesRule = cssRule(".ah .stages");
  const treeRule = cssRule(".ah .tree");
  const stripRule = cssRule(".ah .mapstrip");
  const canvasRule = cssRule(".ah .mapcanvas");
  check("步骤条容器可滚动（.stages overflow-x:auto）", scrollable(".ah .stages"), stagesRule.trim());
  check("计划树容器可滚动（.tree overflow-x:auto）", scrollable(".ah .tree"), treeRule.trim());
  check("导图条容器可滚动（.mapstrip overflow-x:auto）", scrollable(".ah .mapstrip"), stripRule.trim());
  check("展开导图容器可滚动（.mapcanvas overflow:auto）", /overflow\s*:\s*(auto|scroll)/.test(canvasRule), canvasRule.trim());

  const focusRule = /:focus-visible[^{}]*\{[^{}]*outline\s*:[^;}]*\b(solid|auto|dashed|double)\b/.test(css);
  check("面板 CSS 含 :focus-visible 焦点可见规则", focusRule, (/:focus-visible[^\n]{0,120}/.exec(css) || [""])[0].trim());

  // 步骤条：必须是原生 button（Tab / Enter 原生可用），并带 tab 语义。
  const stageTags = [...detail.matchAll(/<button\b[^>]*class="[^"]*\bstage\b[^"]*"[^>]*>/g)].map((m) => m[0]);
  check("步骤条 5 步都是原生 <button>（Tab/Enter 可操作）", stageTags.length === 5, "count=" + stageTags.length);
  check(
    "步骤条带 role=tab + aria-selected + aria-label",
    stageTags.length === 5 &&
      stageTags.every((t) => /role="tab"/.test(t) && /aria-selected="/.test(t) && /aria-label="[^"]+"/.test(t)),
    stageTags[0] ? stageTags[0].slice(0, 90) + "…" : "缺步骤条",
  );

  // 计划树行：div 不可原生聚焦，必须 role=button + tabindex=0（配合 onKeyDown Enter/Space）。
  const treeRows = [...detail.matchAll(/<div\b[^>]*class="trow[^"]*"[^>]*>/g)].map((m) => m[0]);
  const focusableTreeRows = treeRows.filter((t) => /role="button"/.test(t) && /tabindex="0"/.test(t));
  check("计划树行可聚焦（role=button + tabindex=0）", focusableTreeRows.length >= 3, focusableTreeRows.length + " 行");

  const mapCanvas = /class="mapcanvas"/.test(detail);
  const mapSvgLabel = /<svg\b[^>]*role="img"[^>]*aria-label="[^"]+"/.test(detail);
  check("展开导图容器与导图语义（.mapcanvas + svg role=img）", mapCanvas && mapSvgLabel, mapCanvas ? "canvas yes" : "缺 .mapcanvas");

  // 所有 <button> 都必须有非空 aria-label（生成页不含 React 事件，纯结构检查）。
  const allPages = Object.entries(pages);
  let btnTotal = 0;
  const unlabeled = [];
  for (const [id, html] of allPages) {
    for (const m of html.matchAll(/<button\b[^>]*>/g)) {
      btnTotal++;
      if (!/aria-label="[^"]+"/.test(m[0])) unlabeled.push(id + ": " + m[0].slice(0, 80));
    }
  }
  check("关键按钮 aria-label 非空（覆盖全部视图）", btnTotal > 0 && unlabeled.length === 0, btnTotal + " 个按钮" + (unlabeled.length ? "，缺 " + unlabeled.length : ""));
  if (unlabeled.length) console.log("      " + unlabeled.slice(0, 5).join("\n      "));

  const union = allPages.map(([, h]) => h).join("\n");
  // 这四个视图真正渲染出来的关键控件（未渲染的状态如「确认删除」由下面的源码级断言覆盖）。
  const keyLabels = [
    "切换到浅色主题", "返回首页", "查看任务列表", "查看使用指南",
    "展开思维导图", "收起思维导图", "缩小思维导图", "放大思维导图",
    "新建任务", "查看全部任务", "任务管理", "用户指南",
    "返回修改需求", "提交任务并开始执行",
  ];
  const missingKey = keyLabels.filter((l) => !union.includes('aria-label="' + l + '"'));
  const dynamicDelete = /aria-label="删除任务 [^"]+"/.test(union);
  check(
    "关键操作按钮都带可读 aria-label",
    missingKey.length === 0 && dynamicDelete,
    missingKey.length ? "缺：" + missingKey.slice(0, 6).join("、") : "含删除任务（动态 runId）",
  );

  // 源码级：每个 h("button", {...}) 都必须声明 aria-label（覆盖只在特定状态出现的按钮）。
  const srcForButtons = fs.readFileSync(clientFile, "utf8");
  const buttonsWithoutLabel = [];
  let btnTotalInSource = 0;
  {
    let i = 0;
    while ((i = srcForButtons.indexOf('h("button"', i)) >= 0) {
      const start = srcForButtons.indexOf("{", i);
      let k = start;
      let depth = 0;
      let inStr = null;
      for (; k < srcForButtons.length; k++) {
        const ch = srcForButtons[k];
        if (inStr) {
          if (ch === "\\") k++;
          else if (ch === inStr) inStr = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") { inStr = ch; continue; }
        if (ch === "{") depth++;
        else if (ch === "}") { depth--; if (depth === 0) break; }
      }
      btnTotalInSource++;
      const props = srcForButtons.slice(start, k + 1);
      if (!/"aria-label"\s*:/.test(props)) buttonsWithoutLabel.push(srcForButtons.slice(i, i + 70));
      i = k + 1;
    }
  }
  check(
    "源码级：所有 <button> 都声明了 aria-label（含未渲染状态）",
    btnTotalInSource > 30 && buttonsWithoutLabel.length === 0,
    btnTotalInSource + " 个 button" + (buttonsWithoutLabel.length ? "，缺 " + buttonsWithoutLabel.length + "：" + buttonsWithoutLabel[0] : ""),
  );

  // 生成 HTML 中没有固定超宽元素（>375px 的 width / min-width；max-width 不算）。
  function overWide(html) {
    const bad = [];
    for (const m of html.matchAll(/(?<![-a-z])(?:width|min-width)\s*:\s*(\d+(?:\.\d+)?)px/g)) {
      if (Number(m[1]) > 375) bad.push(m[0]);
    }
    return bad;
  }
  const wide = Object.entries(pages).flatMap(([id, html]) => overWide(html).map((w) => id + ":" + w));
  check("render-preview 产出的 HTML 无固定超宽元素（>375px）", wide.length === 0, wide.length ? wide.slice(0, 5).join(", ") : "0 处");

  // 源码层：非 button 的交互元素必须真的绑了 Enter/Space 键盘处理。
  const src = fs.readFileSync(clientFile, "utf8");
  const keyHelper = /function keyActivate\(fn\)[\s\S]{0,400}?ev\.key !== "Enter"[\s\S]{0,120}?ev\.key !== " "/.test(src);
  const keyBindings = (src.match(/onKeyDown:\s*keyActivate\(/g) || []).length;
  check("源码：keyActivate 支持 Enter / Space", keyHelper);
  check("源码：计划树行 / 可点卡片绑定 Enter/Space 键盘处理", keyBindings >= 3, keyBindings + " 处 keyActivate");
  check("源码：StageBar 用原生 button + role=tab", /function StageBar[\s\S]{0,800}?role:\s*"tab"/.test(src));

  let scriptsTest = "";
  try {
    scriptsTest = JSON.parse(fs.readFileSync(pkgFile, "utf8")).scripts.test || "";
  } catch (e) {
    scriptsTest = "";
  }
  check("package.json 的 scripts.test 已包含本脚本", /responsive-a11y\.mjs/.test(scriptsTest), scriptsTest);

  // ---------- 3. 真实 375×900 视口测量（有浏览器才跑） ----------
  const chrome = findChrome();
  if (!chrome) {
    console.log("SKIP 浏览器 375px 布局测量（未找到 Chrome/Edge/Chromium；静态断言已覆盖结构与样式）");
  } else {
    let browser = null;
    try {
      browser = await openBrowser(chrome);
      for (const v of views) {
        const page = path.join(outDir, v.id + ".html");
        const data = await browser.measure(pathToFileURL(page).href);
        const tag = "[" + v.id + "] ";
        check(tag + "375px 视口精确生效", data.innerWidth === 375, "innerWidth=" + data.innerWidth);
        check(
          tag + "375px 下 scrollWidth<=clientWidth（页面无横向溢出）",
          data.docSW <= data.docCW,
          "scrollWidth=" + data.docSW + " clientWidth=" + data.docCW,
        );
        check(
          tag + "面板容器无横向溢出（scrollWidth<=clientWidth）",
          data.panelSW <= data.panelCW + 1,
          "panel " + data.panelSW + "/" + data.panelCW,
        );
        check(tag + "预览画布宽度不超过 375px 且无内部横向滚动", data.sheetW <= 375.5 && data.sheetSW <= data.sheetCW + 1, "sheet " + Math.round(data.sheetW) + "px, " + data.sheetSW + "/" + data.sheetCW);
        check(tag + "所有 <button> 的 aria-label 非空", data.buttonCount > 0 && data.unlabeledButtons.length === 0, data.buttonCount + " 个按钮");

        if (v.id === "detail") {
          const names = data.containers.map((c) => c.sel);
          const allFound = data.containers.every((c) => c.found);
          const allScroll = data.containers.every((c) => /^(auto|scroll)$/.test(c.overflowX));
          check("[detail] 步骤条 / 计划树 / 导图条 / 展开导图容器都存在", allFound, names.join(" "));
          check("[detail] 四个容器 computed overflow 可滚动", allScroll, data.containers.map((c) => c.sel + ":" + c.overflowX).join(" "));
          check("[detail] 步骤条 5 个原生 button + tab 语义", data.stageTags.length === 5 && data.stageTags.every((t) => t === "BUTTON") && data.stageRoleTabs === 5, data.stageTags.join(","));
          check("[detail] 计划树行是 0 或正 tabindex 的可聚焦元素", data.treeRowsFocusable >= 3, data.treeRowsFocusable + " 行");

          // Tab 逐格走：每一步都必须命中 :focus-visible 且 outline 可见。
          const stops = await browser.tabStops(8);
          const visible = stops.filter((s) => s.fv && s.outlineWidth >= 1);
          check("[detail] Tab 可依次聚焦面板控件", stops.length >= 5, stops.length + " 个焦点停靠点");
          check(
            "[detail] 键盘焦点可见（:focus-visible 命中 + outline ≥1px）",
            stops.length > 0 && visible.length === stops.length,
            stops.map((s) => s.label || s.tag).slice(0, 6).join(" → "),
          );
          check("[detail] Tab 能走到步骤条（role=tab）", stops.some((s) => s.role === "tab"), stops.map((s) => s.role || s.tag).join(","));
          const rowFocus = await browser.focusTreeRow();
          check("[detail] 计划树行可被程序聚焦（tabindex=0）", rowFocus.active && rowFocus.tabIndex >= 0, "tabIndex=" + rowFocus.tabIndex);
        }
      }
    } catch (e) {
      check("375px 浏览器布局测量执行", false, String((e && e.message) || e));
    } finally {
      if (browser) await browser.close();
    }
  }

  finish();
}

// ---------- 工具 ----------
function finish() {
  const failed = results.filter((r) => !r.ok);
  console.log("");
  console.log("P8 窄屏与可访问性：全部 " + results.length + " 项" + (failed.length ? "，失败 " + failed.length + " 项" : "通过"));
  if (failed.length) {
    console.log("失败项：");
    for (const f of failed) console.log("  - " + f.name + (f.detail ? " — " + f.detail : ""));
  }
  process.exitCode = failed.length ? 1 : 0;
}

function findChrome() {
  const envPath = process.env.CHROME_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;
  const candidates = {
    win32: [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
      path.join(process.env.LOCALAPPDATA || "", "Microsoft\\Edge\\Application\\msedge.exe"),
    ],
    darwin: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ],
    linux: [
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
    ],
  }[process.platform] || [];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  const which = process.platform === "win32" ? "where.exe" : "which";
  for (const name of ["google-chrome", "google-chrome-stable", "chrome", "chromium", "chromium-browser", "msedge"]) {
    const r = spawnSync(which, [name], { encoding: "utf8" });
    if (r.status === 0) {
      const line = (r.stdout || "").split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (line && fs.existsSync(line)) return line;
    }
  }
  return null;
}

// 最小 CDP 客户端：Chrome --remote-debugging-pipe，fd3 收命令、fd4 回消息，NUL 分隔 JSON。
async function openBrowser(chromePath) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ah-p8-chrome-"));
  const child = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--hide-scrollbars",
      "--remote-debugging-pipe",
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
  );
  let stderr = "";
  if (child.stderr) child.stderr.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
  const cmdIn = child.stdio[3];
  const out = child.stdio[4];
  if (!cmdIn || !out) throw new Error("Chrome 未提供 CDP 管道");

  let buf = "";
  let nextId = 1;
  const pending = new Map();
  const events = [];
  out.setEncoding("utf8");
  out.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\0")) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (!raw.trim()) continue;
      let msg;
      try { msg = JSON.parse(raw); } catch (e) { continue; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
      } else if (msg.method) {
        events.push(msg);
      }
    }
  });

  function send(method, params = {}, sessionId) {
    if (child.exitCode !== null) return Promise.reject(new Error("Chrome 已退出：" + stderr.trim().slice(0, 300)));
    const id = nextId++;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    cmdIn.write(JSON.stringify(msg) + "\0");
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error("CDP 超时：" + method));
        }
      }, 15000).unref?.();
    });
  }

  async function waitEvent(method, sessionId, timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const i = events.findIndex((e) => e.method === method && (!sessionId || e.sessionId === sessionId));
      if (i >= 0) return events.splice(i, 1)[0];
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("等待事件超时：" + method);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let targetId = null;
  let sessionId = null;
  async function init() {
    const created = await send("Target.createTarget", { url: "about:blank" });
    targetId = created.targetId;
    const attached = await send("Target.attachToTarget", { targetId, flatten: true });
    sessionId = attached.sessionId;
    await send("Page.enable", {}, sessionId);
    await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  }

  async function goto(url) {
    const loaded = waitEvent("Page.loadEventFired", sessionId);
    await send("Page.navigate", { url }, sessionId);
    await loaded;
    await sleep(120);
  }

  const MEASURE = `(() => {
    const q = (s) => document.querySelector(s);
    const root = q(".ah");
    const sheet = q(".sheet");
    const buttons = [...document.querySelectorAll(".ah button")];
    return {
      innerWidth: window.innerWidth,
      docSW: document.documentElement.scrollWidth,
      docCW: document.documentElement.clientWidth,
      sheetW: sheet ? sheet.getBoundingClientRect().width : 0,
      sheetSW: sheet ? sheet.scrollWidth : 0,
      sheetCW: sheet ? sheet.clientWidth : 0,
      panelSW: root ? root.scrollWidth : 0,
      panelCW: root ? root.clientWidth : 0,
      containers: [".stages", ".tree", ".mapstrip", ".mapcanvas"].map((sel) => {
        const el = q(sel);
        return { sel, found: !!el, overflowX: el ? getComputedStyle(el).overflowX : null };
      }),
      buttonCount: buttons.length,
      unlabeledButtons: buttons.filter((b) => !((b.getAttribute("aria-label") || "").trim())).map((b) => (b.textContent || "").trim().slice(0, 20)),
      stageTags: [...document.querySelectorAll(".stages .stage")].map((e) => e.tagName),
      stageRoleTabs: document.querySelectorAll('.stages .stage[role="tab"]').length,
      treeRowsFocusable: [...document.querySelectorAll('.tree .trow[role="button"]')].filter((e) => e.tabIndex >= 0).length
    };
  })()`;

  async function measure(url) {
    await goto(url);
    const r = await send("Runtime.evaluate", { expression: MEASURE, returnByValue: true }, sessionId);
    return r.result.value;
  }

  async function tabStops(limit) {
    const stops = [];
    for (let i = 0; i < limit; i++) {
      await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 }, sessionId);
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 }, sessionId);
      await sleep(30);
      const r = await send("Runtime.evaluate", {
        expression: `(() => {
          const el = document.activeElement;
          if (!el || !document.querySelector(".ah") || !document.querySelector(".ah").contains(el)) return null;
          const cs = getComputedStyle(el);
          return { tag: el.tagName, role: el.getAttribute("role"), label: el.getAttribute("aria-label"), fv: el.matches(":focus-visible"), outlineWidth: parseFloat(cs.outlineWidth) || 0 };
        })()`,
        returnByValue: true,
      }, sessionId);
      if (r.result.value) stops.push(r.result.value);
      else break; // Tab 已离开面板
    }
    return stops;
  }

  async function focusTreeRow() {
    const r = await send("Runtime.evaluate", {
      expression: `(() => {
        const row = document.querySelector('.tree .trow[role="button"]');
        if (!row) return { active: false, tabIndex: -1 };
        row.focus();
        return { active: document.activeElement === row, tabIndex: row.tabIndex };
      })()`,
      returnByValue: true,
    }, sessionId);
    return r.result.value;
  }

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    try { await Promise.race([send("Browser.close", {}), sleep(800)]); } catch (e) { /* 已退出 */ }
    if (child.exitCode === null) {
      await Promise.race([new Promise((resolve) => child.once("exit", resolve)), sleep(1500)]);
    }
    try { child.kill(); } catch (e) { /* ignore */ }
    // Windows 上 Chrome 退出后文件句柄还会短暂占用 user-data-dir，删不掉就重试几次。
    for (let i = 0; i < 4; i++) {
      try {
        fs.rmSync(profile, { recursive: true, force: true });
        break;
      } catch (e) {
        await sleep(250);
      }
    }
  }

  try {
    await init();
  } catch (e) {
    await close();
    throw e;
  }
  return { measure, tabStops, focusTreeRow, close };
}
