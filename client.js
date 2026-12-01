// dsh-autoharness — 浏览器半（深色极简风格，五阶段流水线 demo）。
// 设计语言：近黑 + emerald 强调 + 等宽数据（对齐 demo.html 设计稿）。

window.__ModuleLoader__.load({
  id: "dsh-autoharness",
  factory: function (require) {
    console.log("[dsh-autoharness] factory-begin");
    var React = require("react");
    var h = React.createElement;

    var NAME = "dsh-autoharness";
    var PANEL_ID = "autoharness";

    var CSS = [
      ".ah { --background:#0a0a12; --foreground:#f2f2f7; --card:#14141f; --border:#26263a; --border-strong:#3a3a58; --secondary:#1b1b28; --muted-foreground:#a0a0b8; --subtle-foreground:#7d7d95; --primary:#8b5cf6; --primary-2:#22d3ee; --primary-foreground:#0a0a12; --destructive:#fb7185; --ring:#6d5ce0; --radius:14px; --radius-sm:10px; --s1:var(--card); --s2:var(--secondary); --s3:#242434; --line:var(--border); --line2:var(--border-strong); --text:var(--foreground); --muted:var(--muted-foreground); --faint:var(--subtle-foreground); --accent:var(--primary); --accent-ink:var(--primary-foreground); --ok:#34d399; --fail:#fb7185; --warn:#fbbf24; --info:#7dd3fc; background:var(--background); color:var(--foreground); font-family:'Inter','PingFang SC','HarmonyOS Sans SC','Microsoft YaHei',system-ui,sans-serif; font-size:13px; line-height:1.55; color-scheme:dark; -webkit-font-smoothing:antialiased; min-width:0; max-width:100%; }",
      ".ah * { box-sizing:border-box; margin:0; }",
      ".ah .mono { font-family:'JetBrains Mono',ui-monospace,'SF Mono',Consolas,monospace; font-size:12px; font-variant-numeric:tabular-nums; letter-spacing:-.01em; overflow-wrap:anywhere; }",
      ".ah .h { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; row-gap:6px; min-width:0; }",
      ".ah .title { font-size:15px; font-weight:700; letter-spacing:-.01em; display:flex; align-items:center; gap:8px; color:var(--foreground); }",
      ".ah .title > svg:first-child { background:linear-gradient(135deg,var(--primary),var(--primary-2)); border-radius:7px; padding:3px; color:var(--primary-foreground); flex:none; }",
      ".ah .ver { font-family:'JetBrains Mono',ui-monospace,Consolas,monospace; font-size:12px; color:var(--subtle-foreground); white-space:nowrap; }",
      ".ah .stages { display:flex; gap:2px; margin-top:14px; padding:3px; background:var(--secondary); border-radius:var(--radius); overflow-x:auto; max-width:100%; min-width:0; }",
      ".ah .stage { flex:1; padding:6px 2px; text-align:center; font-size:12px; font-family:inherit; color:var(--muted-foreground); border-radius:var(--radius-sm); cursor:pointer; transition:background .12s,color .12s,border-color .12s; white-space:nowrap; border:1px solid transparent; background:transparent; min-width:0; overflow:hidden; text-overflow:ellipsis; }",
      ".ah .stage.on { background:var(--card); color:var(--foreground); font-weight:600; border-color:var(--border-strong); }",
      ".ah .stage.done { color:var(--muted-foreground); }",
      ".ah .card { margin-top:12px; padding:16px; background:var(--card); border:1px solid var(--border); border-radius:var(--radius); transition:transform .15s,border-color .15s,box-shadow .15s; min-width:0; max-width:100%; }",
      ".ah .card:hover { border-color:var(--border-strong); }",
      ".ah .card.accent { position:relative; overflow:hidden; border-color:transparent; background:linear-gradient(160deg,#191927,var(--card) 62%); }",
      ".ah .card.accent::before { content:''; position:absolute; inset:0; border-radius:var(--radius); padding:1px; background:linear-gradient(135deg,var(--primary),var(--primary-2)); -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; pointer-events:none; }",
      ".ah .card.accent::after { content:''; position:absolute; right:-70px; top:-70px; width:190px; height:190px; background:radial-gradient(circle, rgba(139,92,246,.38), transparent 70%); filter:blur(12px); pointer-events:none; }",
      ".ah .label { font-size:12px; color:var(--muted-foreground); font-weight:600; margin-bottom:8px; }",
      ".ah .kv { display:grid; grid-template-columns:44px 1fr; gap:9px 12px; align-items:center; }",
      ".ah .kv .k { color:var(--subtle-foreground); font-size:12px; }",
      ".ah .input, .ah .select, .ah .textarea { width:100%; background:var(--secondary); border:1px solid var(--border); border-radius:var(--radius-sm); padding:9px 11px; color:var(--foreground); font:inherit; font-size:13px; color-scheme:dark; transition:border-color .12s,box-shadow .12s; }",
      ".ah .input::placeholder, .ah .textarea::placeholder { color:var(--subtle-foreground); }",
      ".ah .input:focus, .ah .select:focus, .ah .textarea:focus { outline:none; border-color:var(--primary); box-shadow:0 0 0 3px rgba(139,92,246,.25); }",
      ".ah .textarea { resize:none; line-height:1.6; }",
      ".ah .btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:8px 14px; border-radius:var(--radius-sm); border:1px solid transparent; font:inherit; font-size:13px; font-weight:600; cursor:pointer; transition:background .12s,border-color .12s,opacity .12s,filter .12s; white-space:nowrap; }",
      ".ah .btn.p { background:linear-gradient(135deg,var(--primary),var(--primary-2)); color:var(--primary-foreground); }",
      ".ah .btn.p:hover { filter:brightness(1.08); }",
      ".ah .btn.g { background:var(--secondary); border-color:var(--border); color:var(--foreground); }",
      ".ah .btn.g:hover { border-color:var(--border-strong); background:var(--card); }",
      ".ah .btn[disabled] { opacity:.4; cursor:not-allowed; }",
      ".ah .row { display:flex; gap:8px; min-width:0; }",
      ".ah .row > * { flex:1; min-width:0; }",
      ".ah .pill { display:inline-flex; align-items:center; gap:5px; padding:2px 10px; border-radius:999px; font-size:12px; font-weight:600; line-height:1.7; white-space:nowrap; border:1px solid var(--border); background:var(--secondary); color:var(--muted-foreground); }",
      ".ah .dot { width:6px; height:6px; border-radius:50%; flex:none; }",
      ".ah .p-ok { background:rgba(52,211,153,.12); border-color:rgba(52,211,153,.3); color:#34d399; }",
      ".ah .p-fail { background:rgba(251,113,133,.12); border-color:rgba(251,113,133,.3); color:#fb7185; }",
      ".ah .p-run { background:rgba(125,211,252,.12); border-color:rgba(125,211,252,.3); color:#7dd3fc; }",
      ".ah .p-warn { background:rgba(251,191,36,.12); border-color:rgba(251,191,36,.3); color:#fbbf24; }",
      ".ah .p-q { background:var(--secondary); color:var(--subtle-foreground); }",
      ".ah .tree { display:flex; flex-direction:column; gap:2px; overflow-x:auto; max-width:100%; min-width:0; }",
      ".ah .trow { display:flex; align-items:flex-start; gap:7px; padding:7px 8px; border-radius:9px; cursor:pointer; transition:background .12s, box-shadow .12s; min-width:0; max-width:100%; }",
      ".ah .trow:hover { background:var(--secondary); }",
      ".ah .trow.sel { background:var(--secondary); box-shadow:inset 0 0 0 1px var(--accent); }",
      ".ah .trow.root { background:var(--secondary); cursor:default; }",
      ".ah .trow.root .ttext { font-weight:600; }",
      ".ah .chev { flex:none; width:12px; color:var(--faint); font-size:10px; line-height:18px; text-align:center; }",
      ".ah .tid { flex:none; font-family:'JetBrains Mono',ui-monospace,Consolas,monospace; font-weight:700; font-size:11px; line-height:18px; max-width:46%; overflow-wrap:anywhere; }",
      ".ah .ttext { flex:1; min-width:0; font-size:12px; line-height:1.5; word-break:break-word; overflow-wrap:anywhere; }",
      ".ah .tmeta { flex:none; display:flex; align-items:center; gap:6px; }",
      ".ah .tincs { margin-left:19px; border-left:1px solid var(--line); padding-left:11px; margin-top:2px; display:flex; flex-direction:column; gap:2px; }",
      ".ah .tbar { height:3px; border-radius:2px; background:var(--secondary); overflow:hidden; margin-top:5px; }",
      ".ah .tbar > i { display:block; height:100%; background:var(--ok); }",
      ".ah .pbar { height:6px; border-radius:999px; background:var(--secondary); overflow:hidden; }",
      ".ah .pbar > i { display:block; height:100%; border-radius:999px; background:linear-gradient(90deg,var(--primary),var(--primary-2)); transition:width .25s; }",
      ".ah .pleaf { display:flex; flex-wrap:wrap; gap:2px 12px; margin-top:8px; font-size:12px; }",
      ".ah .tdot { flex:none; width:7px; height:7px; border-radius:50%; margin-top:6px; }",
      ".ah .tgoal { flex:1; min-width:0; font-size:12px; line-height:1.45; max-height:35px; overflow:hidden; }",
      ".ah .mapstrip { display:flex; align-items:center; gap:5px; overflow-x:auto; padding:2px 0; max-width:100%; min-width:0; }",
      ".ah .mchip { flex:none; display:flex; align-items:center; gap:5px; padding:2px 8px; border:1px solid var(--border); border-radius:999px; background:var(--secondary); font-size:11px; white-space:nowrap; }",
      ".ah .mchip b { font-family:'JetBrains Mono',ui-monospace,Consolas,monospace; font-weight:600; color:var(--subtle-foreground); }",
      ".ah .mdot { width:6px; height:6px; border-radius:50%; flex:none; }",
      ".ah .marrow { color:var(--faint); font-size:10px; flex:none; }",
      ".ah .mapcanvas { margin-top:8px; max-height:300px; overflow:auto; max-width:100%; min-width:0; }",
      ".ah .mapcanvas svg { display:block; }",
      ".ah :focus-visible { outline:2px solid var(--ring); outline-offset:2px; }",
      ".ah .btn:focus-visible, .ah .stage:focus-visible, .ah .trow:focus-visible, .ah .node:focus-visible, .ah .card[role='button']:focus-visible, .ah g[role='button']:focus-visible { outline:2px solid var(--ring); outline-offset:2px; }",
      ".ah .ok { color:var(--ok); } .ah .fail { color:var(--fail); } .ah .info { color:var(--info); } .ah .muted { color:var(--muted-foreground); } .ah .faint { color:var(--subtle-foreground); }",
      ".ah .dag { display:flex; flex-direction:column; }",
      ".ah .layer { display:flex; align-items:center; gap:10px; }",
      ".ah .layer-label { width:32px; font-size:12px; color:var(--subtle-foreground); text-align:right; flex:none; }",
      ".ah .nodes { flex:1; display:flex; flex-direction:column; gap:5px; }",
      ".ah .node { display:flex; align-items:center; gap:8px; padding:8px 11px; border:1px solid var(--border); background:var(--card); border-radius:var(--radius-sm); cursor:pointer; transition:border-color .12s,background .12s; }",
      ".ah .node:hover { border-color:var(--border-strong); }",
      ".ah .node.sel { border-color:rgba(139,92,246,.6); background:rgba(139,92,246,.12); }",
      ".ah .node .id { font-family:'JetBrains Mono',ui-monospace,Consolas,monospace; font-size:12px; font-weight:700; color:var(--foreground); }",
      ".ah .node .goal { flex:1; font-size:12px; color:var(--muted-foreground); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }",
      ".ah .connector { height:12px; width:1px; background:var(--border); margin-left:36px; }",
      ".ah .log { margin-top:12px; border:1px solid var(--border); border-radius:var(--radius); background:var(--card); overflow:hidden; }",
      ".ah .log-head { display:flex; justify-content:space-between; padding:8px 14px; border-bottom:1px solid var(--border); font-size:12px; color:var(--muted-foreground); }",
      ".ah .log-body { padding:2px 14px; max-height:280px; overflow:auto; }",
      ".ah .log-row { display:flex; flex-direction:column; gap:3px; padding:9px 0; border-bottom:1px solid var(--border); }",
      ".ah .log-row:last-child { border-bottom:none; }",
      ".ah .log-row .top { display:flex; align-items:center; gap:8px; }",
      ".ah .log-row .who { font-weight:600; flex:1; font-size:12px; color:var(--foreground); }",
      ".ah .agent { display:inline-flex; align-items:center; gap:4px; padding:0 8px; border-radius:999px; font-size:12px; font-weight:600; line-height:1.7; white-space:nowrap; border:1px solid var(--border); }",
      ".ah .a-exec { background:rgba(125,211,252,.1); border-color:rgba(125,211,252,.25); color:#7dd3fc; }",
      ".ah .a-plan { background:rgba(45,212,191,.1); border-color:rgba(45,212,191,.28); color:#2dd4bf; }",
      ".ah .a-veri { background:rgba(251,191,36,.1); border-color:rgba(251,191,36,.25); color:#fbbf24; }",
      ".ah .a-refl { background:rgba(139,92,246,.12); border-color:rgba(139,92,246,.3); color:#a78bfa; }",
      ".ah .pulse { animation:ahp 1.2s ease-in-out infinite; }",
      "@keyframes ahp { 0%,100%{opacity:1} 50%{opacity:.45} }",
      ".ah .divider { height:1px; background:var(--border); margin:16px 0; }",
      ".ah .sec { font-size:12px; color:var(--subtle-foreground); text-transform:uppercase; letter-spacing:.06em; font-weight:600; margin:16px 0 8px; }",
      ".ah.ah-light { color-scheme:light; --background:#ffffff; --foreground:#16161f; --card:#ffffff; --border:#e6e6ef; --border-strong:#d4d4e0; --secondary:#f6f6fa; --muted-foreground:#6b6b80; --subtle-foreground:#6b6b80; --primary:#7c3aed; --primary-2:#0891b2; --primary-foreground:#ffffff; --ring:#a78bfa; --s3:#eeeef6; }",
      ".ah.ah-light .card.accent { background:linear-gradient(160deg,#f6f3ff,var(--card) 62%); }",
      ".ah.ah-light .p-ok { background:rgba(22,163,74,.1); border-color:rgba(22,163,74,.3); color:#16a34a; }",
      ".ah.ah-light .p-fail { background:rgba(220,38,38,.1); border-color:rgba(220,38,38,.3); color:#dc2626; }",
      ".ah.ah-light .p-run { background:rgba(8,145,178,.1); border-color:rgba(8,145,178,.3); color:#0891b2; }",
      ".ah.ah-light .p-warn { background:rgba(217,119,6,.1); border-color:rgba(217,119,6,.3); color:#b45309; }",
      ".ah.ah-light .p-q { background:var(--secondary); color:var(--subtle-foreground); }",
      ".ah.ah-light .ok { color:#16a34a; } .ah.ah-light .fail { color:#dc2626; } .ah.ah-light .info { color:#0891b2; }",
      ".ah.ah-light .a-exec { background:rgba(8,145,178,.08); border-color:rgba(8,145,178,.25); color:#0891b2; }",
      ".ah.ah-light .a-plan { background:rgba(13,148,136,.08); border-color:rgba(13,148,136,.25); color:#0d9488; }",
      ".ah.ah-light .a-veri { background:rgba(217,119,6,.08); border-color:rgba(217,119,6,.25); color:#d97706; }",
      ".ah.ah-light .a-refl { background:rgba(124,58,237,.08); border-color:rgba(124,58,237,.25); color:#7c3aed; }",
      "@media (prefers-reduced-motion: reduce) { .ah .pulse { animation:none; } }",
    ].join("\n");

    var TYPES = [
      { v: "code", l: "code 编程" }, { v: "doc", l: "doc 文档" }, { v: "research", l: "research 研究" },
      { v: "data", l: "data 数据" }, { v: "design", l: "design 设计" }, { v: "manual", l: "manual 人工" },
    ];

    var MODELS = [
      { v: "deepseek-v4-pro", l: "DeepSeek V4 Pro" },
      { v: "deepseek-v4-flash", l: "DeepSeek V4 Flash" },
      { v: "gpt-5.5", l: "GPT-5.5" },
      { v: "claude-sonnet", l: "Claude Sonnet" },
      { v: "minimax-m3", l: "MiniMax M3" },
    ];

    var RAW_NEED = "给小学初中高中生做一个背单词的微信小程序，能学单词、做题、看进度，最好能打卡";
    var REFINED = { goal: "小初高英语学习小程序", type: "code", acceptance: "三级学段词库 + 背单词 + 测验 + 进度统计\npnpm build:mp-weixin 成功\n逻辑层单测全绿", budget: "12 轮 · 60 min" };

    var LAYERS = [
      { label: "数据", nodes: [{ id: "A1", goal: "词库 schema + 校验", status: "done" }] },
      { label: "基础", nodes: [{ id: "A2", goal: "三级学段样例数据", status: "done" }, { id: "B1", goal: "SRS 记忆算法", status: "done" }] },
      { label: "核心", nodes: [{ id: "B2", goal: "测验判分", status: "pending" }, { id: "C1", goal: "工程壳编译", status: "done" }] },
      { label: "功能", nodes: [{ id: "D1", goal: "单词卡片 + 发音", status: "running" }, { id: "F1", goal: "进度 + 错题", status: "pending" }] },
      { label: "闭环", nodes: [{ id: "D2", goal: "SRS 调度接线", status: "pending" }, { id: "E1", goal: "三题型", status: "pending" }, { id: "G1", goal: "登录同步", status: "pending" }] },
    ];

    var NODE_DETAIL = {
      A1: { dep: "—", command: "pnpm check:data", produce: "src/data/schema.ts + 3 json", accept: "6 文件通过 schema 校验" },
      A2: { dep: "A1", command: "pnpm check:data", produce: "data/{primary,junior,senior}.json", accept: "三级学段各 2 单元" },
      B1: { dep: "A1", command: "pnpm test -- srs", produce: "src/core/srs.ts", accept: "interval(5)==15" },
      B2: { dep: "B1", command: "pnpm test -- quiz", produce: "src/core/quiz.ts", accept: "判分全绿" },
      C1: { dep: "A2", command: "tsc + build:mp-weixin", produce: "pages/{home,study,mine}", accept: "可打包" },
      D1: { dep: "B1,C1", command: "编译 + 截图 rubric", produce: "pages/study", accept: "卡片渲染 + 发音可点" },
      D2: { dep: "D1", command: "pnpm test + 编译", produce: "pages/study + srs", accept: "调度正确" },
      E1: { dep: "B2,D1", command: "pnpm test -- quiz*", produce: "components/quiz/*", accept: "三题型全绿" },
      F1: { dep: "B2", command: "pnpm test -- progress", produce: "src/core/progress.ts + pages/mine", accept: "正确率/打卡正确" },
      G1: { dep: "C1", command: "微信开发者工具人工", produce: "src/login", accept: "登录+同步可用" },
    };

    var STRATEGY = {
      A1: "data·schema", A2: "data·schema", B1: "code·单测", B2: "code·单测", C1: "code·编译",
      D1: "design·rubric", D2: "code·单测", E1: "code·单测", F1: "code·单测", G1: "manual·人工",
    };

    var EXEC = [
      { agent: "executor", label: "执行 A1", status: "done", detail: "词库 schema + 校验脚本 · 42s" },
      { agent: "verifier", label: "验证 A1", status: "done", detail: "pnpm check:data → 6 files valid" },
      { agent: "executor", label: "执行 B1", status: "done", detail: "SRS 记忆算法 · 38s" },
      { agent: "verifier", label: "验证 B1", status: "fail", detail: "interval(5)==15 得到 5" },
      { agent: "reflector", label: "反思", status: "done", detail: "回灌 failed，提示按艾宾浩斯封顶" },
      { agent: "executor", label: "修复 B1", status: "done", detail: "间隔表改 [0,1,2,4,7,15] · 21s" },
      { agent: "verifier", label: "验证 B1", status: "done", detail: "srs 3 passed" },
      { agent: "executor", label: "执行 C1", status: "done", detail: "uni-app 工程壳 · 55s" },
      { agent: "verifier", label: "验证 C1", status: "done", detail: "build:mp-weixin ok" },
      { agent: "executor", label: "执行 D1", status: "running", detail: "单词卡片 + TTS 发音 · 进行中" },
      { agent: "executor", label: "执行 F1", status: "queued", detail: "进度投影 + 错题本（等待 B2）" },
    ];

    var AGENT_META = {
      planner: { cls: "a-plan" },
      executor: { cls: "a-exec" },
      verifier: { cls: "a-veri" },
      reflector: { cls: "a-refl" },
    };

    function computeScheme() {
      try {
        var t = (document.documentElement.getAttribute("data-theme") || "").toLowerCase();
        if (/dark/.test(t)) return "dark";
        if (/light/.test(t)) return "light";
        var c = document.documentElement.className || "";
        if (/\bdark\b/i.test(c) && !/\blight\b/i.test(c)) return "dark";
      } catch (e) {}
      try { if (getComputedStyle(document.documentElement).colorScheme === "dark") return "dark"; } catch (e) {}
      try { if (window.matchMedia("(prefers-color-scheme: dark)").matches) return "dark"; } catch (e) {}
      return "light";
    }

    function useTheme() {
      var s = React.useState(computeScheme());
      var theme = s[0], set = s[1];
      React.useEffect(function () {
        var up = function () { set(computeScheme()); };
        var obs = new MutationObserver(up);
        obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
        var mql = window.matchMedia("(prefers-color-scheme: dark)");
        if (mql && mql.addEventListener) mql.addEventListener("change", up);
        return function () { obs.disconnect(); if (mql && mql.removeEventListener) mql.removeEventListener("change", up); };
      }, []);
      return theme;
    }

    function Icon() {
      return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", style: { display: "block" } },
        h("path", { d: "M21 12a9 9 0 1 1-2.64-6.36" }), h("path", { d: "M21 3v6h-6" }));
    }

    // 键盘激活：clickable 的 div / SVG 节点用 Enter / Space 触发，和原生 button 一致。
    // （原生 <button> 自带 Tab/Enter/Space，不需要这个；这里只给非 button 的语义元素用。）
    function keyActivate(fn) {
      return function (ev) {
        if (!ev || !ev.key) return;
        if (ev.key !== "Enter" && ev.key !== " " && ev.key !== "Spacebar") return;
        ev.preventDefault();
        fn(ev);
      };
    }

    function StageBar(cur, onPick) {
      var labels = ["需求", "优化", "计划", "执行", "交付"];
      return h("div", { className: "stages", role: "tablist", "aria-label": "任务五阶段" }, labels.map(function (lb, i) {
        return h("button", {
          type: "button",
          key: i,
          role: "tab",
          "aria-selected": i === cur ? "true" : "false",
          "aria-label": "步骤 " + (i + 1) + "：" + lb,
          className: "stage" + (i === cur ? " on" : (i < cur ? " done" : "")),
          style: onPick ? { cursor: "pointer" } : null,
          onClick: onPick ? function () { onPick(i); } : undefined,
        }, lb);
      }));
    }

    // 步骤/增量状态：done / fail / running / partial / pending
    function statusPill(status) {
      if (status === "done") return h("span", { className: "pill p-ok" }, h("span", { className: "dot", style: { background: "var(--ok)" } }), "通过");
      if (status === "fail") return h("span", { className: "pill p-fail" }, h("span", { className: "dot", style: { background: "var(--fail)" } }), "失败");
      if (status === "partial") return h("span", { className: "pill p-warn" }, h("span", { className: "dot", style: { background: "var(--warn)" } }), "部分");
      if (status === "running") return h("span", { className: "pill p-run pulse" }, h("span", { className: "dot", style: { background: "var(--info)" } }), "运行中");
      return h("span", { className: "pill p-q" }, h("span", { className: "dot", style: { background: "var(--faint)" } }), "排队");
    }

    // 整个 run / 阶段的状态（阶段还会出现 pending / fail）
    function runStatusMeta(st) {
      if (st === "done") return { cls: "p-ok", label: "已完成", dot: "var(--ok)" };
      if (st === "partial") return { cls: "p-warn", label: "部分完成", dot: "var(--warn)" };
      if (st === "paused") return { cls: "p-warn", label: "已暂停", dot: "var(--warn)" };
      if (st === "interrupted") return { cls: "p-warn", label: "已中断", dot: "var(--warn)" };
      if (st === "fail" || st === "error") return { cls: "p-fail", label: "失败", dot: "var(--fail)" };
      if (st === "running") return { cls: "p-run", label: "运行中", dot: "var(--info)", live: true };
      if (st === "executing") return { cls: "p-run", label: "执行中", dot: "var(--info)", live: true };
      if (st === "planning") return { cls: "p-run", label: "规划中", dot: "var(--info)", live: true };
      if (st === "pending") return { cls: "p-q", label: "等待", dot: "var(--faint)" };
      return { cls: "p-q", label: st || "未知", dot: "var(--faint)" };
    }

    function runPill(st) {
      var m = runStatusMeta(st);
      return h("span", { className: "pill " + m.cls + (m.live ? " pulse" : "") },
        h("span", { className: "dot", style: { background: m.dot } }), m.label);
    }

    function fmtTime(ts) {
      if (!ts) return "—";
      try { return new Date(ts).toLocaleString(); } catch (e) { return "—"; }
    }

    function fmtSpan(a, b) {
      if (!a || !b || b <= a) return "";
      var s = Math.round((b - a) / 1000);
      if (s < 60) return s + " 秒";
      var m = Math.floor(s / 60);
      return m + " 分 " + (s % 60) + " 秒";
    }

    // 叶子进度：优先用 /v1/runs 的汇总字段（leafTotal / leafDone / leafFail / leafPercent），
    // 老数据没有这些字段时回退 planCount，列表不会因为缺字段而空掉。
    function leafStatsOf(run) {
      var total = typeof run.leafTotal === "number"
        ? run.leafTotal
        : (run.planCount != null ? run.planCount : (run.plan || []).length);
      var done = typeof run.leafDone === "number" ? run.leafDone : 0;
      var fail = typeof run.leafFail === "number" ? run.leafFail : 0;
      var percent = typeof run.leafPercent === "number"
        ? run.leafPercent
        : (total ? Math.round((done / total) * 100) : 0);
      return { total: total, done: done, fail: fail, percent: percent };
    }

    // 运行时长：运行中按「最近一次更新」计时（列表 4s 刷新一次），结束后停在最终 updatedAt。
    function runDurationText(run) {
      var ms = typeof run.durationMs === "number"
        ? run.durationMs
        : (run.createdAt && run.updatedAt ? run.updatedAt - run.createdAt : 0);
      if (!ms || ms <= 0) {
        return run.status === "planning" || run.status === "executing" || run.status === "running" ? "进行中" : "—";
      }
      return fmtSpan(run.createdAt, run.createdAt + ms) || "—";
    }

    // run 级成本账本：调用数 / 硬上限 + 按角色分布。旧 run 没有 usage 时不渲染。
    function usageText(run) {
      var u = run && run.usage;
      if (!u || typeof u !== "object") return "";
      var cap = u.maxRunCalls || run.maxRunCalls || 180;
      var text = "调用 " + (u.calls || 0) + "/" + cap;
      var roles = [];
      var byRole = u.byRole || {};
      Object.keys(byRole).forEach(function (k) {
        if (byRole[k]) roles.push(k + " " + byRole[k]);
      });
      return text + (roles.length ? "（" + roles.join(" · ") + "）" : "");
    }

    // K2 指标：终态 / 暂停 / error 的 run 带 run.metrics（11 键）。这里展示
    // calls / byRole / elapsedMs / activeMs / leafDone / leafTotal / retryRate /
    // resumes / userCorrections，键名与工具输出、metrics.jsonl 完全一致，
    // 便于对账与 grep；旧 run 没有 metrics 时返回空串，面板不渲染这一行。
    function metricsText(run) {
      var m = run && run.metrics;
      if (!m || typeof m !== "object") return "";
      var roles = [];
      var byRole = m.byRole || {};
      Object.keys(byRole).forEach(function (k) {
        if (byRole[k]) roles.push(k + " " + byRole[k]);
      });
      var rate = typeof m.retryRate === "number" ? Math.round(m.retryRate * 1000) / 1000 : 0;
      return "指标 calls " + (m.calls || 0) +
        " · byRole " + (roles.length ? roles.join(" / ") : "—") +
        " · elapsedMs " + (m.elapsedMs || 0) + "ms" +
        " · activeMs " + (m.activeMs || 0) + "ms" +
        " · leafDone " + (m.leafDone || 0) + "/leafTotal " + (m.leafTotal || 0) +
        " · retryRate " + rate +
        " · resumes " + (m.resumes || 0) +
        " · userCorrections " + (m.userCorrections || 0);
    }

    // P6：计划质量总分 + 主要缺口（与 metrics / revisions 同源，都从 run 上读）。
    // gaps 可能是字符串，也可能是 {dimension, detail, type} 对象；只展示前 2 条。
    // 旧 run 没有 planQuality 时返回空串，面板不渲染这一行（保持原样）。
    function planQualityText(run) {
      var pq = run && run.planQuality;
      if (!pq || typeof pq !== "object") return "";
      var score = typeof pq.score === "number" && isFinite(pq.score) ? pq.score : null;
      if (score === null) return "";
      var round2 = function (n) { return Math.round(n * 100) / 100; };
      var text = "计划质量 " + round2(score);
      if (typeof pq.threshold === "number" && isFinite(pq.threshold)) {
        text += " · 阈值 " + round2(pq.threshold);
        if (pq.passed === false) text += "（未达阈值）";
      } else if (pq.passed === false) {
        text += " · 未达阈值";
      }
      if (pq.enforced === false) text += " · 未启用门禁";
      if (pq.qualityGap) text += " · 质量不足（本轮未执行低质量叶子）";
      var dims = pq.dimensions && typeof pq.dimensions === "object" ? pq.dimensions : null;
      if (dims) {
        var dimText = [];
        ["coverage", "granularity", "dependency", "verifiability"].forEach(function (k) {
          if (typeof dims[k] === "number" && isFinite(dims[k])) dimText.push(k + " " + round2(dims[k]));
        });
        if (dimText.length) text += " · 维度 " + dimText.join(" / ");
      }
      var gaps = Array.isArray(pq.gaps) ? pq.gaps : [];
      if (gaps.length) {
        var gapText = [];
        gaps.slice(0, 2).forEach(function (g) {
          if (g == null) return;
          if (typeof g === "string") { gapText.push(g); return; }
          if (typeof g === "number" || typeof g === "boolean") { gapText.push(String(g)); return; }
          if (typeof g !== "object") return;
          var detail = g.detail || g.message || g.type || "";
          gapText.push((g.dimension ? g.dimension + (detail ? "：" : "") : "") + detail);
        });
        gapText = gapText.filter(Boolean);
        if (gapText.length) text += " · 主要缺口 " + gapText.join("；");
        if (gaps.length > 2) text += "（另有 " + (gaps.length - 2) + " 条）";
      }
      return text;
    }

    // B3 / B4：当前生效预算 + 每叶成本除数（含除数来源）。旧 run 没有这两个字段时返回空串。
    function budgetText(run) {
      var b = run && run.budget;
      if (!b || typeof b !== "object") return "";
      var text = "预算 calls " + (b.maxCalls != null ? b.maxCalls : "—") +
        " · depth " + (b.maxDepth != null ? b.maxDepth : "—") +
        " · planBudget " + (b.planBudget != null ? b.planBudget : "—") +
        " · maxLeaves " + (b.maxLeaves != null ? b.maxLeaves : "—");
      var caps = [];
      if (run.finalLeafCap != null) caps.push("最终上限 " + run.finalLeafCap);
      if (run.dynamicLeafCap != null) caps.push("实测上限 " + run.dynamicLeafCap);
      if (caps.length) text += " · " + caps.join(" · ");
      var c = run.costModel;
      if (c && c.divisor != null) {
        text += " · 成本除数 " + c.divisor + "（" + (c.divisorSource || "default") + "）";
        if (c.samples != null) text += " · 样本 " + c.samples;
      }
      return text;
    }

    // P1-B：迭代重规划计数 + 最近原因（与 run.revisions / run.replans 同源）。
    // 旧 run 没有这两个字段时返回空串，面板不渲染这一行。
    function replanText(run) {
      var revs = run && Array.isArray(run.revisions) ? run.revisions : [];
      var rp = run && run.replans && typeof run.replans === "object" ? run.replans : null;
      if (!revs.length && !rp) return "";
      var text = "已重规划 " + revs.length + " 次";
      if (rp) {
        if (rp.checks != null) text += "（检查 " + (rp.checks || 0) + " 次）";
        if (rp.maxReplans != null) text += " · 上限 " + rp.maxReplans;
      }
      var last = revs.length ? revs[revs.length - 1] : null;
      var reason = (last && last.reason) || (rp && rp.lastReason) || "";
      if (reason) text += " · 最近原因：" + reason;
      if (run && run.replanExhausted) text += " · 重规划超限（本轮最多 partial）";
      return text;
    }

    // B2 / B5：叶子级诊断标记（解析失败降级 / 弱契约 / 契约不足未执行）。
    function leafFlagText(x) {
      if (!x || typeof x !== "object") return "";
      if (x.degraded === "parse-error") return "解析失败降级";
      if (x.contractGap) return "契约不足 · 未执行";
      if (x.weakContract) return "弱契约";
      return "";
    }

    // run 是否还在跑：只有这三种状态值得继续 /state 轮询，其余（done / partial / paused /
    // error / interrupted）都是终态，轮询应当停下。
    function isLiveStatus(st) {
      return st === "planning" || st === "executing" || st === "running";
    }

    // error / stack 可能是字符串，也可能是对象（老数据里存成了 "[object Object]"）
    function errText(x) {
      if (x === null || x === undefined) return "";
      if (typeof x === "string") return x;
      if (typeof x === "number" || typeof x === "boolean") return String(x);
      if (x && typeof x.message === "string") return x.message;
      try { return JSON.stringify(x); } catch (e) { return String(x); }
    }

    // 老 run 的 plan 项没有 status 字段，用执行轨迹里的「执行 A1 / 验证 A1」反推。
    function derivePlanStatuses(plan, steps) {
      var map = {};
      var locked = {};
      (plan || []).forEach(function (p) {
        if (!p || !p.id) return;
        map[p.id] = p.status || "pending";
        if (p.status && p.status !== "pending") locked[p.id] = true;
      });
      function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
      (steps || []).forEach(function (s) {
        var label = String(s.label || "");
        Object.keys(map).forEach(function (id) {
          if (locked[id]) return;
          var re = new RegExp("(^|[^A-Za-z0-9])" + escapeRe(id) + "($|[^0-9])");
          if (!re.test(label)) return;
          if (s.agent === "verifier") {
            if (s.status === "done") map[id] = "done";
            else if (s.status === "fail") map[id] = "fail";
          } else if (s.agent === "executor") {
            if (map[id] !== "done" && map[id] !== "fail") map[id] = "running";
          }
        });
      });
      return map;
    }

    function renderFlowchart(statuses, sel, setSel, title) {
      var CW = 380, ROW_H = 88, NW = 108, NH = 46;
      var SHORT = { A1: "词库 schema", A2: "样例数据", B1: "SRS 算法", B2: "测验判分", C1: "工程壳", D1: "单词卡片", D2: "SRS 接线", E1: "三题型", F1: "进度+错题", G1: "登录同步" };

      // 每层每个节点的中心坐标
      var pos = {};
      LAYERS.forEach(function (ly, li) {
        var n = ly.nodes.length;
        var y = li * ROW_H + 34;
        ly.nodes.forEach(function (nd, ni) {
          pos[nd.id] = { x: (ni + 0.5) * (CW / n), y: y };
        });
      });

      // 从 NODE_DETAIL 收集依赖边
      var edges = [];
      Object.keys(NODE_DETAIL).forEach(function (id) {
        var dep = NODE_DETAIL[id].dep;
        if (!dep || dep === "—") return;
        dep.split(",").forEach(function (d) {
          d = d.trim();
          if (d) edges.push([d, id]);
        });
      });

      // 连线（先画，在节点下面）
      var paths = edges.map(function (e, i) {
        var f = pos[e[0]], t = pos[e[1]];
        if (!f || !t) return null;
        var y1 = f.y + NH / 2, y2 = t.y - NH / 2, my = (y1 + y2) / 2;
        var d = "M" + f.x + "," + y1 + " V" + my + " H" + t.x + " V" + y2;
        return h("path", { key: "p" + i, d: d, markerEnd: "url(#ah-arrow)", style: { fill: "none", stroke: "var(--line2)", strokeWidth: 1.5 } });
      }).filter(Boolean);

      // 节点
      function nodeColor(status) {
        if (status === "done") return { stroke: "var(--ok)", fill: "rgba(52,211,153,.14)" };
        if (status === "fail") return { stroke: "var(--fail)", fill: "rgba(248,113,113,.14)" };
        if (status === "running") return { stroke: "var(--info)", fill: "rgba(96,165,250,.14)" };
        return { stroke: "var(--line2)", fill: "var(--s2)" };
      }
      var nodes = [];
      Object.keys(pos).forEach(function (id) {
        var p = pos[id];
        var st = statuses[id] || "pending";
        var c = nodeColor(st);
        var isSel = sel === id;
        nodes.push(h("g", { key: id, style: { cursor: "pointer" }, onClick: function () { setSel(isSel ? null : id); } },
          h("rect", { x: p.x - NW / 2, y: p.y - NH / 2, width: NW, height: NH, rx: 9, style: { fill: c.fill, stroke: isSel ? "var(--accent)" : c.stroke, strokeWidth: isSel ? 2 : 1.2 } }),
          h("text", { x: p.x, y: p.y - 1, textAnchor: "middle", style: { fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace", fontSize: 12, fontWeight: 700, fill: "var(--text)" } }, id),
          h("text", { x: p.x, y: p.y + 15, textAnchor: "middle", style: { fontSize: 10, fill: "var(--muted)" } }, SHORT[id] || id)));
      });

      var svg = h("svg", { width: CW, height: LAYERS.length * ROW_H + 12, style: { display: "block", margin: "0 auto" } },
        h("defs", null,
          h("marker", { id: "ah-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" },
            h("path", { d: "M 0 0 L 10 5 L 0 10 z", style: { fill: "var(--line2)" } }))),
        paths.concat(nodes));

      return h("div", { className: "card", style: { marginTop: 8, padding: "12px 10px 14px" } },
        h("div", { className: "h", style: { marginBottom: 2, padding: "0 4px" } },
          h("span", { className: "label", style: { margin: 0 } }, title),
          h("span", { className: "mono faint" }, "workflow-lite")),
        svg);
    }

    function deriveStatus(shown) {
      var map = {};
      Object.keys(NODE_DETAIL).forEach(function (id) { map[id] = "pending"; });
      shown.forEach(function (e) {
        var m = (e.label || "").match(/\b([A-G]\d)\b/);
        if (!m) return;
        var id = m[1];
        if (!map.hasOwnProperty(id)) return;
        if (e.agent === "verifier") {
          map[id] = e.status === "done" ? "done" : "fail";
        } else if (e.agent === "executor") {
          if (e.status === "running") map[id] = "running";
          else if (map[id] !== "fail") map[id] = "running";
        }
      });
      return map;
    }

    // 计划总览：默认一行紧凑的「需求 → 阶段」导图条；展开后是带增量的完整思维导图。
    function renderMindMap(run, stOf, open, setOpen, size, setSize, zoom, setZoom, sel, setSel) {
      var mode = size || "compact";
      var incsOn = mode !== "mini";
      var showGoal = mode === "full";
      var phases = run.phases || [];
      var plan = run.plan || [];
      var groups = phases.length
        ? phases.map(function (p) { return { id: p.id || "P", title: p.title || p.goal || "", status: p.status, items: p.increments || [] }; })
        : (plan.length ? [{ id: "计划", title: "全部增量", status: run.status, items: plan }] : []);
      if (!groups.length) {
        return h("div", { className: "card muted", style: { marginTop: 10, fontSize: 12 } },
          "还没有计划：planner 拆解后会在这里显示阶段和增量。");
      }

      var color = function (st) {
        if (st === "done") return "#34d399";
        if (st === "fail" || st === "error") return "#fb7185";
        if (st === "running" || st === "executing" || st === "planning") return "#7dd3fc";
        if (st === "partial") return "#fbbf24";
        return "#64748b";
      };
      var label = function (st) {
        return st === "done" ? "通过" : st === "fail" ? "失败" : st === "running" ? "运行中" : st === "partial" ? "部分" : "排队";
      };
      var cut = function (s, n) { s = s || ""; return s.length > n ? s.slice(0, n - 1) + "…" : s; };
      var phaseInfo = function (g) {
        var done = g.items.filter(function (x) { return stOf(x) === "done"; }).length;
        var st = "pending";
        if (g.items.some(function (x) { return stOf(x) === "running"; })) st = "running";
        else if (g.items.some(function (x) { return stOf(x) === "fail"; })) st = "fail";
        else if (g.items.length && done === g.items.length) st = "done";
        else if (g.status && g.status !== "pending") st = g.status;
        return { done: done, st: st };
      };
      // 每个增量最近一步的提炼：agent + 关键内容（verifier 只保留判定和一小段证据）
      var stepInfo = function (id) {
        var steps = run.steps || [];
        var hit = null;
        for (var i = steps.length - 1; i >= 0; i--) {
          var s = steps[i];
          if (s && s.label && String(s.label).indexOf(id) >= 0) { hit = s; break; }
        }
        if (!hit) return "";
        var d = String(hit.detail || "").replace(/\s+/g, " ").trim();
        if (hit.agent === "verifier") {
          var m = /VERDICT\s*[:：]\s*(PASS|FAIL)/i.exec(d);
          var rest = m ? d.slice(d.indexOf(m[0]) + m[0].length).replace(/^[\s—\-:：]+/, "").trim() : d;
          return "验证 " + (m ? m[1].toUpperCase() : "") + (rest ? " · " + (rest.length > 9 ? rest.slice(0, 8) + "…" : rest) : "");
        }
        var tag = hit.agent === "executor" ? "执行" : hit.agent === "reflector" ? "修复" : hit.agent === "planner" ? "拆解" : "";
        if (!d) return tag;
        return tag ? tag + " · " + (d.length > 11 ? d.slice(0, 10) + "…" : d) : d;
      };

      var flat = [];
      groups.forEach(function (g) { g.items.forEach(function (x) { flat.push(x); }); });
      var doneAll = flat.filter(function (x) { return stOf(x) === "done"; }).length;

      // 紧凑导图条：需求 → 阶段（始终可见，高度约一行）
      var chips = [h("span", { key: "root", className: "mchip" }, h("b", null, "需求"), h("span", null, doneAll + "/" + flat.length))];
      groups.forEach(function (g) {
        var pi = phaseInfo(g);
        chips.push(h("span", { key: "a-" + g.id, className: "marrow" }, "›"));
        chips.push(h("span", { key: "c-" + g.id, className: "mchip" },
          h("i", { className: "mdot", style: { background: color(pi.st) } }),
          h("span", null, g.id + " " + cut(g.title, 8)),
          h("b", null, pi.done + "/" + g.items.length)));
      });
      var strip = h("div", { className: "mapstrip" }, chips);

      // 展开后的完整导图
      var W = 364, PAD = 8;
      var RW = 74, RH = 38, PW = 96, PH = 38, IW = 132, IH = showGoal ? 50 : 36;
      var GX = 18, GY = 8, IS = 4;
      var x0 = PAD, x1 = x0 + RW + GX, x2 = x1 + PW + GX;

      var blocks = groups.map(function (g) {
        if (!incsOn) return { g: g, h: PH, incH: 0 };
        var incH = g.items.length ? g.items.length * IH + (g.items.length - 1) * IS : IH;
        return { g: g, h: Math.max(PH, incH), incH: incH };
      });
      var totalH = blocks.reduce(function (a, b) { return a + b.h; }, 0) + (blocks.length - 1) * GY;
      var H = Math.max(totalH, RH) + PAD * 2;
      var rootY = (H - RH) / 2;

      var y = PAD;
      blocks.forEach(function (b) {
        b.top = y;
        b.phaseY = b.top + (b.h - PH) / 2;
        b.incTop = b.top + (b.h - b.incH) / 2;
        y += b.h + GY;
      });

      var edges = [];
      var nodes = [];

      nodes.push(
        h("rect", { x: x0, y: rootY, width: RW, height: RH, rx: 9, fill: "var(--secondary)", stroke: "var(--border)" }),
        h("text", { x: x0 + RW / 2, y: rootY + 15, textAnchor: "middle", fill: "var(--muted-foreground)", fontSize: 9 }, "需求"),
        h("text", { x: x0 + RW / 2, y: rootY + 29, textAnchor: "middle", fill: "var(--foreground)", fontSize: 11, fontWeight: 700, fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace" }, doneAll + "/" + flat.length));

      blocks.forEach(function (b) {
        var g = b.g;
        var pi = phaseInfo(g);
        var pc = color(pi.st);
        var ey = b.phaseY + PH / 2;
        edges.push(h("path", {
          d: "M " + (x0 + RW) + " " + (rootY + RH / 2) + " C " + (x0 + RW + GX / 2) + " " + (rootY + RH / 2) + ", " + (x1 - GX / 2) + " " + ey + ", " + x1 + " " + ey,
          fill: "none", stroke: "var(--border-strong)", strokeWidth: 1,
        }));
        nodes.push(
          h("rect", { x: x1, y: b.phaseY, width: PW, height: PH, rx: 9, fill: pc + "1f", stroke: pc + "80" }),
          h("text", { x: x1 + 8, y: b.phaseY + 15, fill: pc, fontSize: 10, fontWeight: 700, fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace" }, g.id),
          h("text", { x: x1 + PW - 8, y: b.phaseY + 15, textAnchor: "end", fill: "var(--subtle-foreground)", fontSize: 8, fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace" }, pi.done + "/" + g.items.length),
          h("text", { x: x1 + 8, y: b.phaseY + 29, fill: "var(--muted-foreground)", fontSize: 8.5 }, cut(g.title, 10)));

        if (incsOn && !g.items.length) {
          var iy0 = b.incTop;
          edges.push(h("path", {
            d: "M " + (x1 + PW) + " " + ey + " C " + (x1 + PW + GX / 2) + " " + ey + ", " + (x2 - GX / 2) + " " + (iy0 + IH / 2) + ", " + x2 + " " + (iy0 + IH / 2),
            fill: "none", stroke: "var(--border-strong)", strokeWidth: 1,
          }));
          nodes.push(
            h("rect", { x: x2, y: iy0, width: IW, height: IH, rx: 7, fill: "var(--secondary)", stroke: "var(--border)", strokeDasharray: "3 3" }),
            h("text", { x: x2 + 9, y: iy0 + 20, fill: "var(--subtle-foreground)", fontSize: 8.5 }, "正在拆解…"));
        } else if (incsOn) {
          g.items.forEach(function (x, i) {
            var iy = b.incTop + i * (IH + IS);
            var st2 = stOf(x);
            var c2 = color(st2);
            edges.push(h("path", {
              d: "M " + (x1 + PW) + " " + ey + " C " + (x1 + PW + GX / 2) + " " + ey + ", " + (x2 - GX / 2) + " " + (iy + IH / 2) + ", " + x2 + " " + (iy + IH / 2),
              fill: "none", stroke: "var(--border-strong)", strokeWidth: 1,
            }));
            var info = stepInfo(x.nodeId || x.id);
            var infoLine = info || (st2 === "running" ? "执行中…" : "");
            var isSel = x.id === sel;
            nodes.push(h("g", { key: "n-" + x.id, role: "button", tabIndex: 0, "aria-label": "增量节点 " + x.id, style: { cursor: "pointer" }, onClick: function () { setSel(sel === x.id ? null : x.id); }, onKeyDown: keyActivate(function () { setSel(sel === x.id ? null : x.id); }) },
              h("rect", { x: x2, y: iy, width: IW, height: IH, rx: 7, fill: c2 + "1a", stroke: isSel ? c2 : c2 + "73", strokeWidth: isSel ? 2 : 1 }),
              h("circle", { cx: x2 + 9, cy: iy + 12, r: 2.5, fill: c2 }),
              h("text", { x: x2 + 16, y: iy + 12, fill: "var(--foreground)", fontSize: 8.5, fontWeight: 700, fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace" }, x.id),
              h("text", { x: x2 + IW - 6, y: iy + 12, textAnchor: "end", fill: "var(--subtle-foreground)", fontSize: 8 }, label(st2)),
              showGoal ? h("text", { x: x2 + 16, y: iy + 26, fill: "var(--muted-foreground)", fontSize: 8 }, cut(x.goal, 13)) : null,
              h("text", { x: x2 + 16, y: showGoal ? iy + 40 : iy + 26, fill: "var(--subtle-foreground)", fontSize: 8 }, cut(infoLine, 14))));
          });
        }
      });

      var selItem = null;
      flat.forEach(function (x) { if (x.id === sel) selItem = x; });
      var selNodeId = selItem ? (selItem.nodeId || selItem.id) : null;
      var chain = selNodeId ? (run.steps || []).filter(function (s) { return s && s.label && String(s.label).indexOf(selNodeId) >= 0; }) : [];
      var chainCard = open && selItem
        ? h("div", { style: { marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--line)" } },
            h("div", { className: "h", style: { marginBottom: 6 } },
              h("span", { className: "label", style: { margin: 0 } }, selItem.id + " · 执行链路"),
              statusPill(stOf(selItem))),
            h("div", { style: { fontSize: 12, lineHeight: 1.55, wordBreak: "break-word" } }, selItem.goal || ""),
            selItem.verify ? h("div", { className: "mono faint", style: { fontSize: 11.5, marginTop: 4, wordBreak: "break-word" } }, "验收：" + selItem.verify) : null,
            chain.length
              ? chain.map(function (s, i) {
                  var am = AGENT_META[s.agent] || { cls: "" };
                  return h("div", { key: i, className: "log-row", style: { marginTop: 4 } },
                    h("div", { className: "top" },
                      h("span", { className: "agent " + am.cls }, s.agent),
                      h("span", { className: "who" }, s.label),
                      statusPill(s.status)),
                    s.detail ? h("div", { className: "mono faint" }, cut(s.detail, 90)) : null);
                })
              : h("div", { className: "mono faint", style: { fontSize: 11.5, marginTop: 4 } }, "还没有执行记录"))
        : null;
      var modeLabel = mode === "mini" ? "迷你" : mode === "compact" ? "紧凑" : "标准";
      var sizeBtns = ["mini", "compact", "full"].map(function (k) {
        var lb = k === "mini" ? "迷你" : k === "compact" ? "紧凑" : "标准";
        return h("button", { type: "button", key: k, "aria-label": "导图大小：" + lb, className: "btn " + (mode === k ? "p" : "g"), style: { padding: "4px 12px", fontSize: 12 }, onClick: function () { setSize(k); } }, lb);
      });
      return h("div", { className: "card", style: { marginTop: 10, padding: "8px 10px 10px" } },
        h("div", { className: "h", style: { marginBottom: 6 } },
          h("span", { className: "label", style: { margin: 0 } }, "思维导图"),
          h("button", { type: "button", "aria-label": open ? "收起思维导图" : "展开思维导图", className: "btn g", style: { padding: "2px 8px", fontSize: 11 }, onClick: function () { setOpen(!open); } }, open ? "收起导图" : "展开导图")),
        strip,
        open ? h("div", { className: "mapcanvas" }, h("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "思维导图：需求到阶段与增量", style: { width: (zoom * 100) + "%", height: "auto", display: "block" } }, edges, nodes)) : null,
        chainCard,
        open ? h("div", { style: { marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--line)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
          h("span", { className: "mono faint", style: { fontSize: 11 } }, "大小"),
          sizeBtns,
          h("span", { className: "mono", style: { fontSize: 11, marginLeft: "auto", minWidth: 34, textAlign: "center" } }, Math.round(zoom * 100) + "%"),
          h("button", { type: "button", "aria-label": "缩小思维导图", className: "btn g", style: { padding: "3px 9px", fontSize: 13 }, onClick: function () { setZoom(Math.max(0.5, Math.round((zoom - 0.1) * 10) / 10)); } }, "－"),
          h("button", { type: "button", "aria-label": "放大思维导图", className: "btn g", style: { padding: "3px 9px", fontSize: 13 }, onClick: function () { setZoom(Math.min(1, Math.round((zoom + 0.1) * 10) / 10)); } }, "＋"),
          h("span", { className: "mono faint", style: { fontSize: 11 } }, "当前 " + modeLabel)) : null);
    }

    // 真实 run 的计划树：需求 → 阶段 → 增量，可逐层展开 / 收起；状态着色，执行时实时反映。
    function renderRunTree(run, stOf, sel, setSel, collapsed, toggle) {
      var phases = run.phases || [];
      var plan = run.plan || [];
      var groups = phases.length
        ? phases.map(function (p) {
            return { id: p.id || "P", title: p.title || p.goal || "", status: p.status, items: p.increments || [] };
          })
        : (plan.length ? [{ id: "计划", title: "全部增量", status: run.status, items: plan }] : []);

      var flat = [];
      groups.forEach(function (g) { g.items.forEach(function (x) { flat.push(x); }); });
      var has = function (id) { return id && flat.some(function (x) { return x.id === id; }); };
      // 顶层叶子阶段的展示增量 id 是 <叶子id>-A1，用 nodeId 找回当前执行项。
      var currentItem = null;
      flat.forEach(function (x) { if (x.nodeId && x.nodeId === run.current) currentItem = x; });
      var live = run.status === "planning" || run.status === "executing";
      var defaultFocus = live && has(run.current)
        ? run.current
        : (live && currentItem ? currentItem.id : (flat[0] ? flat[0].id : null));
      var focusId = sel || defaultFocus;
      var focusItem = null;
      flat.forEach(function (x) { if (x.id === focusId) focusItem = x; });
      var totalDone = flat.filter(function (x) { return stOf(x) === "done"; }).length;

      var stColor = function (st) {
        return st === "done" ? "var(--ok)" : st === "fail" ? "var(--fail)" : st === "running" ? "var(--info)" : st === "partial" ? "var(--warn)" : "var(--faint)";
      };

      var rows = [];
      groups.forEach(function (g) {
        var folded = !!collapsed[g.id];
        var done = g.items.filter(function (x) { return stOf(x) === "done"; }).length;
        var pct = g.items.length ? Math.round(done / g.items.length * 100) : 0;
        rows.push(h("div", { key: "p-" + g.id, className: "trow", role: "button", tabIndex: 0, "aria-expanded": folded ? "false" : "true", "aria-label": "阶段 " + g.id + " · " + g.title + (folded ? "（已收起）" : "（已展开）"), onClick: function () { toggle(g.id); }, onKeyDown: keyActivate(function () { toggle(g.id); }) },
          h("span", { className: "chev" }, folded ? "▸" : "▾"),
          h("span", { className: "tid" }, g.id),
          h("span", { className: "ttext" }, g.title,
            h("div", { className: "tbar" }, h("i", { style: { width: pct + "%" } }))),
          h("span", { className: "tmeta" },
            h("span", { className: "mono faint", style: { fontSize: 10.5 } }, done + "/" + g.items.length),
            runPill(g.status))));
        if (folded) return;
        if (!g.items.length) {
          rows.push(h("div", { key: "e-" + g.id, className: "tincs" },
            h("div", { className: "mono faint", style: { fontSize: 11.5, padding: "4px 0" } },
              live ? "planner 正在拆解这个阶段…" : "该阶段还没有拆出增量")));
          return;
        }
        rows.push(h("div", { key: "i-" + g.id, className: "tincs" }, g.items.map(function (x) {
          var st = stOf(x);
          var flag = leafFlagText(x);
          return h("div", { key: x.id, className: "trow" + (x.id === focusId ? " sel" : ""), role: "button", tabIndex: 0, "aria-label": "增量 " + x.id + " · " + (x.goal || "") + (flag ? "（" + flag + "）" : ""), onClick: function () { setSel(sel === x.id ? null : x.id); }, onKeyDown: keyActivate(function () { setSel(sel === x.id ? null : x.id); }) },
            h("span", { className: "tdot", style: { background: stColor(st) } }),
            h("span", { className: "tid" }, x.id),
            h("span", { className: "tgoal" }, x.goal || "",
              flag
                ? h("span", { className: "mono", style: { color: "var(--warn)", fontSize: 10.5, marginLeft: 6, whiteSpace: "nowrap" } }, "[" + flag + "]")
                : null),
            h("span", { className: "tmeta" }, statusPill(st)));
        })));
      });

      return h("div", { className: "card", style: { marginTop: 10 } },
        h("div", { className: "h", style: { marginBottom: 8 } },
          h("span", { className: "label", style: { margin: 0 } }, "计划与进度"),
          h("span", { className: "mono faint" }, "点阶段展开 / 收起")),
        h("div", { className: "tree", "aria-label": "计划与进度（阶段可展开 / 收起）" },
          h("div", { className: "trow root" },
            h("span", { className: "tid" }, "需求"),
            h("span", { className: "ttext" }, run.task || "(无任务描述)"),
            h("span", { className: "tmeta" },
              h("span", { className: "mono faint", style: { fontSize: 10.5 } }, totalDone + "/" + flat.length),
              runPill(run.status))),
          rows),
        focusItem
          ? h("div", { style: { marginTop: 8, padding: "8px 10px", background: "var(--secondary)", borderRadius: 8 } },
              h("div", { style: { fontSize: 12, lineHeight: 1.6, wordBreak: "break-word" } }, focusItem.goal || "",
                leafFlagText(focusItem)
                  ? h("span", { className: "mono", style: { color: "var(--warn)", fontSize: 11, marginLeft: 6 } }, "[" + leafFlagText(focusItem) + "]")
                  : null),
              h("div", { className: "mono faint", style: { marginTop: 4, fontSize: 11.5, wordBreak: "break-word" } }, "验收：" + (focusItem.verify || "—")))
          : null);
    }

    // 从 run 计算每个增量的展示状态：显式状态优先，pending 时用执行轨迹反推。
    function statusOfRun(run) {
      var steps = run.steps || [];
      var plan = run.plan || [];
      var phases = run.phases || [];
      var increments = [];
      phases.forEach(function (p) { (p.increments || []).forEach(function (x) { increments.push(x); }); });
      var map = derivePlanStatuses(plan.concat(increments), steps);
      return function (x) {
        if (!x) return "pending";
        var explicit = x.status;
        var derived = map[x.id];
        if (explicit && explicit !== "pending") return explicit;
        return derived || explicit || "pending";
      };
    }

    // 当前叶子的展示 id：面板视图里顶层叶子阶段的增量是 <id>-A1（nodeId 回指），
    // 详情/列表都显示展示 id；找不到映射时回退原始 id。
    function displayLeafId(run, id) {
      if (!run || !id) return id || null;
      var phases = run.phases || [];
      for (var i = 0; i < phases.length; i++) {
        var items = phases[i].increments || [];
        for (var j = 0; j < items.length; j++) {
          if (items[j].nodeId === id) return items[j].id;
        }
      }
      return id;
    }

    // 单个 run 的详情：和「新建任务」同一套五步（需求 / 优化 / 计划 / 执行 / 交付），真实数据驱动。
    function autoDetailStage(run) {
      if (!run) return 0;
      if (run.status === "planning") return 2;
      if (run.status === "executing") return 3;
      return 4;
    }

    var TYPE_HINT = {
      code: "跑命令 / 测试，断言真实通过",
      doc: "查结构、覆盖度和占位符",
      research: "抽查来源是否真实存在",
      data: "校验格式、字段、范围和缺失值",
      design: "对照要求检查布局与可见性",
      manual: "没有脚本，按最佳判断并标注不确定点",
    };

    // ---- 失败叶子 / 失败原因 / 续跑提示（P6）----
    // 这里只做展示与「复制 runId」，不触发任何自动 resume / retry：续跑必须由用户手动发起。
    // 执行轨迹里提到某个叶子 id 的步骤；id 按独立 token 匹配，避免 P1 命中 P10。
    function stepMentionsId(label, id) {
      var text = String(label || "");
      if (!id || text.indexOf(id) < 0) return false;
      var esc = String(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp("(^|[^A-Za-z0-9])" + esc + "($|[^0-9])").test(text);
    }

    // verifier 的 detail 形如「VERDICT: FAIL｜<理由>」，摘要只保留理由部分。
    function cleanVerdictDetail(detail) {
      return String(detail || "")
        .replace(/^\s*VERDICT\s*:\s*(?:PASS|FAIL)\s*[｜|]?\s*/i, "")
        .replace(/^[—–]\s*/, "")
        .replace(/\s+/g, " ")
        .trim();
    }

    // 一个失败叶子的原因：最后一次失败的「验证 <id>」→「反思 <id>」建议 →「放弃 <id>」。
    function failureReasonOf(run, leafId) {
      var steps = run.steps || [];
      var verify = null, reflect = null, gaveUp = null;
      steps.forEach(function (s) {
        if (!s || !stepMentionsId(s.label, leafId)) return;
        if (/放弃/.test(String(s.label || ""))) { gaveUp = s; return; }
        if (s.agent === "reflector") { reflect = s; return; }
        if (s.agent === "verifier" && s.status === "fail") verify = s;
      });
      return {
        reason: (verify ? cleanVerdictDetail(verify.detail) : "") || (gaveUp ? String(gaveUp.detail || "") : "") || "验证未通过（执行轨迹里没有记录具体原因）",
        suggestion: reflect ? String(reflect.detail || "") : "",
        gaveUp: gaveUp ? String(gaveUp.detail || "") : "",
      };
    }

    // 复制 runId：优先 navigator.clipboard；不可用时降级到临时 textarea + execCommand("copy")；
    // 两条路都失败返回 false，由按钮提示用户手动选中 runId。
    function copyTextToClipboard(text) {
      function legacyCopy() {
        try {
          if (typeof document === "undefined" || !document || typeof document.createElement !== "function") return false;
          var body = document.body;
          if (!body || typeof body.appendChild !== "function") return false;
          var ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.top = "-1000px";
          ta.style.opacity = "0";
          body.appendChild(ta);
          ta.focus();
          ta.select();
          if (typeof ta.setSelectionRange === "function") ta.setSelectionRange(0, String(text).length);
          var ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
          body.removeChild(ta);
          return !!ok;
        } catch (e) {
          return false;
        }
      }
      try {
        if (typeof navigator !== "undefined" && navigator && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          return Promise.resolve(navigator.clipboard.writeText(text)).then(
            function () { return true; },
            function () { return legacyCopy(); }
          );
        }
      } catch (e) {
        /* clipboard API 不可用 → 走 execCommand 降级 */
      }
      return Promise.resolve(legacyCopy());
    }

    function copyRunIdWithFeedback(runId, ev) {
      var btn = ev && ev.currentTarget ? ev.currentTarget : null;
      return copyTextToClipboard(runId).then(function (ok) {
        if (btn) btn.textContent = ok ? "已复制 runId" : "复制失败，请手动选择 runId";
        return ok;
      });
    }

    // 失败 / partial / error 的 run 详情：失败叶子列表 + 失败原因摘要 + 手动续跑说明。
    // 没有失败叶子也没有 pending 叶子、且 run 不是失败态时不渲染。
    function renderFailureResume(run, fallbackLeaves, stOf) {
      // plan 是叶子扁平视图（真实叶子 id + 状态）；旧 run 没有 plan 时退回详情里的增量列表。
      var leaves = run.plan && run.plan.length ? run.plan : (fallbackLeaves || []);
      var failed = leaves.filter(function (x) { return stOf(x) === "fail"; });
      var pending = leaves.filter(function (x) { return stOf(x) === "pending"; });
      var failedRun = run.status === "error" || run.status === "partial";
      if (!failed.length && !pending.length && !failedRun) return null;

      var reasons = failed.map(function (leaf) {
        return { id: leaf.id, goal: leaf.goal || "", verify: leaf.verify || "", info: failureReasonOf(run, leaf.id) };
      });
      var summary = reasons.slice(0, 3).map(function (r) { return r.id + "：" + r.info.reason; }).join("；");

      var resumeBlock = h("div", { style: { marginTop: 10, padding: 10, background: "var(--secondary)", borderRadius: 8 } },
        h("div", { className: "label", style: { marginBottom: 6 } }, "续跑（手动）"),
        h("div", { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
          h("code", { className: "mono", style: { flex: 1, minWidth: 0, padding: "6px 8px", background: "var(--card)", border: "1px solid var(--border-strong)", borderRadius: 6, wordBreak: "break-all", userSelect: "all" } }, run.runId),
          h("button", { className: "btn g", style: { flex: "none", padding: "5px 10px", fontSize: 12 }, "aria-label": "复制 runId", onClick: function (ev) { copyRunIdWithFeedback(run.runId, ev); } }, "复制 runId")),
        h("div", { className: "mono faint", style: { marginTop: 6, fontSize: 11.5, lineHeight: 1.7, wordBreak: "break-word" } },
          "在对话里说「续跑 " + run.runId + "」或「resume " + run.runId + "」，Agent 会调用 autoharness_run 并传 resume=\"" + run.runId + "\"：跳过已完成子树，只重跑失败和 pending 的叶子（新一轮预算，会清除 overCap 标记）。"),
        h("div", { className: "mono faint", style: { marginTop: 4, fontSize: 11.5, lineHeight: 1.7 } },
          "不会自动重试：终态后轮询已停止，页面不会自动 resume / retry；需要你手动发起续跑。"));

      return h("div", { className: "card", style: { marginTop: 10, borderColor: "var(--fail)" } },
        h("div", { className: "h", style: { marginBottom: 8 } },
          h("span", { className: "label", style: { margin: 0, color: "var(--fail)" } }, "失败叶子与续跑"),
          h("span", { className: "mono faint" }, "失败 " + failed.length + " · 未执行 " + pending.length)),
        failed.length
          ? h("div", null,
              h("div", { className: "mono", style: { fontSize: 12, lineHeight: 1.6, wordBreak: "break-word", color: "var(--fail)" } },
                "失败原因摘要：" + summary + (failed.length > 3 ? "；另有 " + (failed.length - 3) + " 个失败叶子" : "")),
              reasons.map(function (r) {
                return h("div", { key: "fail-" + r.id, style: { marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--line)" } },
                  h("div", { style: { display: "flex", alignItems: "center", gap: 8 } },
                    h("span", { className: "mono fail", style: { fontWeight: 700, flex: "none", minWidth: 44 } }, r.id),
                    h("span", { style: { flex: 1, minWidth: 0, fontSize: 12.5, wordBreak: "break-word" } }, r.goal || "(无目标描述)"),
                    h("span", { className: "pill p-fail" }, "失败")),
                  r.verify ? h("div", { className: "mono faint", style: { marginTop: 3, fontSize: 11.5, wordBreak: "break-word" } }, "验收：" + r.verify) : null,
                  h("div", { className: "mono fail", style: { marginTop: 3, fontSize: 11.5, lineHeight: 1.6, wordBreak: "break-word" } }, "原因：" + r.info.reason),
                  r.info.suggestion ? h("div", { className: "mono faint", style: { marginTop: 3, fontSize: 11.5, lineHeight: 1.6, wordBreak: "break-word" } }, "反思建议：" + r.info.suggestion) : null,
                  r.info.gaveUp ? h("div", { className: "mono faint", style: { marginTop: 2, fontSize: 11.5 } }, "结果：" + r.info.gaveUp) : null);
              }))
          : h("div", { className: "mono faint", style: { fontSize: 12, marginTop: 2 } }, "没有失败的叶子。"),
        pending.length
          ? h("div", { style: { marginTop: 8 } },
              h("div", { className: "label", style: { marginBottom: 4 } }, "未执行（pending）· " + pending.length),
              h("div", { className: "mono faint", style: { fontSize: 11.5, lineHeight: 1.6, wordBreak: "break-word" } },
                pending.slice(0, 8).map(function (x) { return x.id; }).join(" · ") + (pending.length > 8 ? " 等 " + pending.length + " 个" : "") + "（超限或预算耗尽，续跑会重新执行）"))
          : null,
        resumeBlock);
    }

    // ---- 暂停 / 继续（宿主路由 /autoharness/api/pause|resume）----
    // live 的 run 可以暂停；paused / error / partial / interrupted 且还有非 done 叶子时可以继续。
    function controlLeaves(run) {
      var leaves = (run.plan || []).slice();
      if (!leaves.length) {
        (run.phases || []).forEach(function (p) {
          (p.increments || []).forEach(function (x) { leaves.push(x); });
        });
      }
      return leaves;
    }

    function canResumeRun(run) {
      if (!run) return false;
      var st = run.status;
      if (st !== "paused" && st !== "error" && st !== "partial" && st !== "interrupted") return false;
      var leaves = controlLeaves(run);
      if (!leaves.length) return false;
      var stOf = statusOfRun(run);
      return leaves.some(function (x) { return stOf(x) !== "done"; });
    }

    // 控制卡：按钮是真 <button>，带 aria-label；反馈文案只由用户点击触发，绝不自动重试。
    function renderRunControls(run, opts) {
      var action = opts.action || null;
      var mine = action && action.runId === run.runId ? action : null;
      var busy = !!(mine && mine.busy);
      var live = run.status === "planning" || run.status === "executing" || run.status === "running";
      var resumable = canResumeRun(run);
      if (!live && !resumable && !mine) return null;
      // 租约接管提示：live run 的 updatedAt 超过 10 分钟没有前进，说明原执行进程很可能已经
      // 不在了（中断、崩溃或页面关掉）。此时不需要等一个已经停掉的进程：直接在对话里发起
      // 续跑，由服务端接管。这里只做提示，不自动 resume / retry。
      var LEASE_STALE_MS = 600000;
      var staleLease = live && typeof run.updatedAt === "number" && isFinite(run.updatedAt) &&
        Date.now() - run.updatedAt > LEASE_STALE_MS;
      var buttons = [];
      if (live) {
        buttons.push(
          h("button", {
            key: "pause",
            type: "button",
            className: "btn p",
            "aria-label": "暂停任务 " + run.runId,
            disabled: busy,
            onClick: function () {
              if (busy) return;
              if (opts.onPause) opts.onPause(run.runId);
            },
          }, "暂停")
        );
      }
      if (resumable) {
        buttons.push(
          h("button", {
            key: "resume",
            type: "button",
            className: "btn p",
            "aria-label": "继续任务 " + run.runId,
            disabled: busy,
            onClick: function () {
              if (busy) return;
              if (opts.onResume) opts.onResume(run.runId);
            },
          }, "继续")
        );
      }
      if (!buttons.length && !mine) return null;
      return h("div", { className: "card", style: { marginTop: 10, borderColor: "var(--border-strong)" } },
        h("div", { className: "h", style: { marginBottom: 6 } },
          h("span", { className: "label", style: { margin: 0 } }, resumable && !live ? "继续任务" : "任务控制"),
          busy ? h("span", { className: "mono faint" }, "请求中…") : null),
        buttons.length
          ? h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap" } }, buttons)
          : null,
        staleLease
          ? h("div", { className: "mono", style: { marginTop: 8, padding: 8, borderRadius: 6, background: "var(--secondary)", border: "1px solid var(--warn)", fontSize: 11.5, lineHeight: 1.7, color: "var(--warn)", wordBreak: "break-word" } },
              h("div", { style: { fontWeight: 700 } }, "租约过期 · 续跑接管"),
              h("div", null, "这条任务已经超过 10 分钟没有心跳（最近更新 " + fmtTime(run.updatedAt) + "），原执行进程可能已不在；无需等待执行进程，直接在对话里说「续跑 " + run.runId + "」，由服务端接管并继续跑未完成的叶子（已完成的不会重跑）。"))
          : null,
        mine && mine.text
          ? h("div", { className: "mono ok", style: { marginTop: 8, fontSize: 12, lineHeight: 1.6, wordBreak: "break-word" } }, mine.text)
          : null,
        mine && mine.error
          ? h("div", { className: "mono fail", style: { marginTop: 8, fontSize: 12, lineHeight: 1.6, wordBreak: "break-word" } }, mine.error)
          : null);
    }

    function renderRunDetail(run, opts) {
      var cls = opts.cls, pad = opts.pad, onBack = opts.onBack, onDelete = opts.onDelete;
      var confirmDelete = !!opts.confirmDelete;
      var onConfirmDelete = opts.onConfirmDelete, onCancelDelete = opts.onCancelDelete;
      var sel = opts.sel, setSel = opts.setSel;
      var steps = run.steps || [];
      var phases = run.phases || [];
      var plan = run.plan || [];

      var increments = [];
      phases.forEach(function (p) {
        (p.increments || []).forEach(function (x) { increments.push(x); });
      });
      var stOf = statusOfRun(run);
      var counted = increments.length ? increments : plan;
      var totalIncs = counted.length;
      var doneIncs = counted.filter(function (x) { return stOf(x) === "done"; }).length;
      var doneSteps = steps.filter(function (s) { return s.status === "done"; }).length;
      var failSteps = steps.filter(function (s) { return s.status === "fail"; }).length;
      var live = run.status === "planning" || run.status === "executing";
      var span = fmtSpan(run.createdAt, run.updatedAt);
      var cur = typeof opts.stage === "number" ? opts.stage : autoDetailStage(run);

      var head = opts.head; // 和「新建任务」共用同一个 AutoHarness 头部

      var stageBar = StageBar(cur, opts.setStage);

      // 每一步都保留任务上下文（标题 + 状态）
      var taskStrip = h("div", { style: { marginTop: 10, display: "flex", alignItems: "flex-start", gap: 8 } },
        h("span", { style: { flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, lineHeight: 1.6, wordBreak: "break-word", maxHeight: 42, overflow: "hidden" } }, run.task || "(无任务描述)"),
        h("span", { style: { flex: "none" } }, runPill(run.status)));

      var meta = h("div", { className: "mono faint", style: { marginTop: 10, fontSize: 12 } },
        (run.type || "code") + " · " + run.runId + " · 创建 " + fmtTime(run.createdAt) + (live ? "" : span ? " · 耗时 " + span : ""));
      var usageLine = usageText(run)
        ? h("div", { className: "mono faint", style: { marginTop: 6, fontSize: 12, wordBreak: "break-word" } }, usageText(run))
        : null;
      // K2：终态 run 的指标行（与工具输出同源：run.metrics）。
      var metricStr = metricsText(run);
      var metricsLine = metricStr
        ? h("div", { className: "mono faint", style: { marginTop: 6, fontSize: 12, wordBreak: "break-word" } }, metricStr)
        : null;
      // P6：计划质量总分 + 主要缺口（与 state.planQuality 同源）；旧 run 不渲染。
      var planQualityStr = planQualityText(run);
      var planQualityLine = planQualityStr
        ? h("div", { className: "mono faint", style: { marginTop: 6, fontSize: 12, wordBreak: "break-word" } }, planQualityStr)
        : null;
      // B3 / B4：当前生效预算 + 成本除数来源（与工具输出同源：run.budget / run.costModel）。
      var budgetStr = budgetText(run);
      var budgetLine = budgetStr
        ? h("div", { className: "mono faint", style: { marginTop: 6, fontSize: 12, wordBreak: "break-word" } }, budgetStr)
        : null;
      // P1-B：迭代重规划计数 + 最近原因（与 state.revisions 同源）。
      var replanStr = replanText(run);
      var replanLine = replanStr
        ? h("div", { className: "mono faint", style: { marginTop: 6, fontSize: 12, wordBreak: "break-word" } }, replanStr)
        : null;

      var currentDisplay = displayLeafId(run, run.current);
      var currentLine = live && run.current
        ? h("div", { className: "mono info", style: { marginTop: 8, fontSize: 12 } }, "当前增量 · " + currentDisplay)
        : null;

      // 非致命告警（叶子超限、预算耗尽等）：详情页始终可见，旧 run 没有 warnings 时不渲染。
      var warnings = run.warnings || [];
      var warningsCard = warnings.length
        ? h("div", { className: "card", style: { marginTop: 10, borderColor: "var(--warn)" } },
            h("div", { className: "h", style: { marginBottom: 6 } },
              h("span", { className: "label", style: { margin: 0, color: "var(--warn)" } }, "告警 · " + warnings.length + " 条"),
              h("span", { className: "mono faint" }, warnings.slice(0, 3).map(function (w) { return w.kind || ""; }).filter(Boolean).join(" · "))),
            warnings.slice(0, 3).map(function (w, i) {
              return h("div", { key: "w" + i, className: "mono faint", style: { fontSize: 11.5, lineHeight: 1.6, wordBreak: "break-word", marginTop: i ? 3 : 0 } }, (w.kind ? "[" + w.kind + "] " : "") + (w.message || ""));
            }),
            warnings.length > 3 ? h("div", { className: "mono faint", style: { fontSize: 11.5, marginTop: 3 } }, "还有 " + (warnings.length - 3) + " 条，见 /state") : null)
        : null;

      var statCard = function (value, label, color) {
        return h("div", { className: "card", style: { marginTop: 0, flex: 1, padding: 12, textAlign: "center" } },
          h("div", { className: "mono", style: { fontSize: 22, fontWeight: 700, color: color || "var(--foreground)" } }, value),
          h("div", { className: "mono faint", style: { fontSize: 12, marginTop: 2 } }, label));
      };
      // 叶子进度：已完成/总叶子数 · 百分比 · 当前叶子（展示 id）· 运行时长 · 失败数 · 告警数。
      // 失败数按叶子算（stOf 会把 pending 叶子用执行轨迹反推），和「步失败」是不同口径。
      var leafProgress = doneIncs + "/" + totalIncs;
      var leafPercent = totalIncs ? Math.round((doneIncs / totalIncs) * 100) : 0;
      var currentLeafId = currentDisplay || run.current || "—";
      var durationText = runDurationText(run);
      var failCount = counted.filter(function (x) { return stOf(x) === "fail"; }).length;
      var warnCount = warnings.length;
      // P1-B：重规划次数（详情进度行与重规划行同源）。
      var replanCount = (run.revisions || []).length;
      var progressCard = h("div", { className: "card", style: { marginTop: 12 } },
        h("div", { className: "h", style: { marginBottom: 8 } },
          h("span", { className: "label", style: { margin: 0 } }, "叶子进度"),
          h("span", { className: "mono", style: { fontSize: 13, fontWeight: 700 } }, leafPercent + "%")),
        h("div", { className: "pbar" }, h("i", { style: { width: leafPercent + "%" } })),
        h("div", { className: "pleaf mono faint" },
          h("span", null, "已完成 " + leafProgress + " 叶子"),
          h("span", null, "当前叶子 " + currentLeafId),
          h("span", null, "运行时长 " + durationText),
          h("span", { className: failCount ? "fail" : "" }, "失败 " + failCount),
          h("span", { style: { color: warnCount ? "var(--warn)" : undefined } }, "告警 " + warnCount),
          h("span", { style: { color: replanCount ? "var(--info)" : undefined } }, "重规划 " + replanCount)));
      var stats = h("div", { style: { display: "flex", gap: 10, marginTop: 12 } },
        statCard(doneIncs + "/" + totalIncs, "增量通过", doneIncs === totalIncs && totalIncs ? "var(--ok)" : "var(--foreground)"),
        statCard(doneSteps, "步完成", "var(--ok)"),
        statCard(failSteps, "步失败", failSteps ? "var(--fail)" : "var(--muted-foreground)"));

      var mindMap = renderMindMap(run, stOf, opts.mapOpen, opts.setMapOpen, opts.mapSize, opts.setMapSize, opts.mapZoom, opts.setMapZoom, sel, setSel);
      var flowCard = renderRunTree(run, stOf, sel, setSel, opts.collapsed || {}, opts.toggle || function () {});

      var stepsCard = h("div", { className: "card", style: { marginTop: 10 } },
        h("div", { className: "h", style: { marginBottom: 6 } },
          h("span", { className: "label", style: { margin: 0 } }, "执行轨迹"),
          h("span", { className: "mono faint" }, steps.length + " 条")),
        steps.length
          ? steps.map(function (s, i) {
              var am = AGENT_META[s.agent] || { cls: "" };
              return h("div", { key: i, className: "log-row" },
                h("div", { className: "top" },
                  h("span", { className: "agent " + am.cls }, s.agent),
                  h("span", { className: "who" }, s.label),
                  statusPill(s.status)),
                s.detail ? h("div", { className: "mono faint" }, s.detail) : null);
            })
          : h("div", { className: "muted", style: { fontSize: 12, padding: "8px 0" } }, "还没有执行记录"));

      // 失败 / partial / error：失败叶子列表 + 原因摘要 + 手动续跑（含 runId 与复制按钮）。
      // 只展示，不自动 resume / retry。
      var failResumeCard = renderFailureResume(run, counted, stOf);
      var controlsCard = renderRunControls(run, opts);

      var errorCard = run.error || run.stack
        ? h("div", { className: "card", style: { marginTop: 10, borderColor: "var(--fail)" } },
            h("div", { className: "label", style: { color: "var(--fail)" } }, "错误"),
            h("div", { className: "mono", style: { color: "var(--fail)", whiteSpace: "pre-wrap", fontSize: 12, wordBreak: "break-word" } }, errText(run.error)),
            run.stack ? h("div", { className: "mono faint", style: { marginTop: 8, whiteSpace: "pre-wrap", fontSize: 11.5 } }, errText(run.stack)) : null)
        : null;

      var tips = !phases.length && !plan.length && !steps.length
        ? h("div", { className: "card muted", style: { marginTop: 10, fontSize: 12 } }, "这条任务还没有执行记录。")
        : null;

      // ① 需求
      var demand = h("div", null,
        h("div", { className: "card accent", style: { marginTop: 12 } },
          meta,
          usageLine,
          metricsLine,
          planQualityLine,
          budgetLine,
          replanLine,
          currentLine,
          h("div", { style: { marginTop: 12 } },
            h("div", { className: "label", style: { marginBottom: 4 } }, "验收标准"),
            h("div", { className: "mono muted", style: { whiteSpace: "pre-wrap", fontSize: 12 } }, run.acceptance || "未指定（由 planner 按需求推断）"))));

      // ② 优化：真实 run 没有单独的优化调用，展示平台整理后的执行契约
      var kvRow = function (label, node) {
        return h("div", { style: { marginTop: 10 } },
          h("div", { className: "label", style: { marginBottom: 4 } }, label),
          node);
      };
      var optimize = h("div", null,
        h("div", { className: "card", style: { marginTop: 12 } },
          h("div", { className: "label", style: { marginBottom: 2 } }, "平台理解后的执行契约"),
          kvRow("任务类型", h("div", { className: "mono", style: { fontSize: 12 } }, (run.type || "code") + " · " + (TYPE_HINT[run.type] || ""))),
          kvRow("验收标准", h("div", { className: "mono muted", style: { whiteSpace: "pre-wrap", fontSize: 12 } }, run.acceptance || "未指定")),
          kvRow("执行链路", h("div", { className: "mono", style: { fontSize: 12 } }, "planner → executor → verifier → reflector")),
          kvRow("预算", h("div", { className: "mono", style: { fontSize: 12 } }, "最多 90 次子代理调用 / 1 小时"))),
        h("div", { className: "card muted", style: { marginTop: 10, fontSize: 12, lineHeight: 1.7 } },
          "这一步对应新建任务里的「AI 优化需求」。真实 run 没有单独的优化调用：平台按任务类型把需求整理成验收契约，再交给 planner 拆解。"));

      // ③ 计划：只看结构（阶段 / 增量 / 验收），不混入执行统计和轨迹
      var planNote = h("div", { className: "card muted", style: { marginTop: 10, fontSize: 12, lineHeight: 1.7 } },
        "计划来自 planner：共 " + (phases.length || (plan.length ? 1 : 0)) + " 个阶段、" + totalIncs + " 个增量，每个增量有独立验收。执行时会按增量逐个推进；点上方节点看该增量的目标和验收。");
      var planStep = h("div", null, mindMap, flowCard, planNote);

      // ④ 执行：当前增量 + 进度统计 + 执行轨迹（不再重复整棵计划树）
      var curInc = null;
      counted.forEach(function (x) { if (x.id === run.current || x.nodeId === run.current) curInc = x; });
      var currentCard = live && run.current
        ? h("div", { className: "card accent", style: { marginTop: 10 } },
            h("div", { className: "h", style: { marginBottom: 6 } },
              h("span", { className: "label", style: { margin: 0 } }, "当前增量 · " + currentDisplay),
              statusPill(stOf(curInc))),
            h("div", { style: { fontSize: 12.5, lineHeight: 1.6, wordBreak: "break-word" } }, curInc ? (curInc.goal || currentDisplay) : currentDisplay),
            curInc && curInc.verify
              ? h("div", { className: "mono faint", style: { marginTop: 4, fontSize: 11.5, wordBreak: "break-word" } }, "验收：" + curInc.verify)
              : null)
        : (!live
            ? h("div", { className: "card muted", style: { marginTop: 10, fontSize: 12 } }, "这次运行已经结束，下面保留完整执行轨迹。")
            : null);
      var execStep = h("div", null, mindMap, currentCard, progressCard, stats, stepsCard, tips);

      // ⑤ 交付
      var planReview = h("div", { className: "card", style: { marginTop: 10 } },
        h("div", { className: "h", style: { marginBottom: 6 } },
          h("span", { className: "label", style: { margin: 0 } }, "计划回顾"),
          h("span", { className: "mono faint" }, totalIncs + " 个增量")),
        counted.length
          ? counted.map(function (x) {
              var st = stOf(x);
              return h("div", { key: x.id, style: { padding: "7px 0", borderTop: "1px solid var(--line)" } },
                h("div", { style: { display: "flex", alignItems: "center", gap: 8 } },
                  h("span", { className: "mono", style: { fontWeight: 700, flex: "none", minWidth: 44 } }, x.id),
                  h("span", { style: { flex: 1, minWidth: 0, fontSize: 12.5, wordBreak: "break-word" } }, x.goal || ""),
                  statusPill(st)));
            })
          : h("div", { className: "mono faint", style: { fontSize: 12 } }, "还没有计划"));

      var deliverColor = run.status === "done" ? "var(--ok)"
        : run.status === "partial" || run.status === "paused" || live ? "var(--warn)"
        : "var(--fail)";

      var deliver = h("div", null,
        h("div", { className: "card", style: { marginTop: 12, borderColor: deliverColor } },
          h("div", { className: "h", style: { marginBottom: 8 } },
            h("span", { className: "label", style: { margin: 0 } }, "交付结果"),
            runPill(run.status)),
          h("div", { className: "mono", style: { fontSize: 12, lineHeight: 1.8 } },
            "增量 " + doneIncs + "/" + totalIncs + " 通过 · " + doneSteps + " 步完成 · " + failSteps + " 步失败"),
          h("div", { className: "mono faint", style: { fontSize: 12, marginTop: 4 } },
            live ? "创建 " + fmtTime(run.createdAt) + " · 更新 " + fmtTime(run.updatedAt)
                 : "创建 " + fmtTime(run.createdAt) + (span ? " · 耗时 " + span : ""))),
        progressCard,
        errorCard,
        failResumeCard,
        planReview,
        confirmDelete
          ? h("div", { className: "card", style: { marginTop: 14, borderColor: "var(--fail)" } },
              h("div", { className: "label", style: { color: "var(--fail)", margin: 0 } }, "确认删除任务？"),
              h("div", { className: "muted", style: { fontSize: 12, marginTop: 4, lineHeight: 1.6 } }, "删除后不可恢复；确认后会从任务列表移除。"),
              h("div", { className: "row", style: { marginTop: 10 } },
                h("button", { className: "btn p", "aria-label": "确认删除任务", onClick: onConfirmDelete }, "确认删除"),
                h("button", { className: "btn g", "aria-label": "取消删除任务", onClick: onCancelDelete }, "取消")))
          : onDelete
            ? h("button", { className: "btn g", "aria-label": "删除任务 " + run.runId, style: { width: "100%", marginTop: 14, color: "var(--fail)" }, onClick: onDelete }, "删除这个任务")
            : null);

      var body = cur === 0 ? demand : cur === 1 ? optimize : cur === 2 ? planStep : cur === 3 ? execStep : deliver;

      return h("div", { className: cls, style: pad },
        head,
        stageBar,
        taskStrip,
        controlsCard,
        warningsCard,
        body);
    }

    function Panel() {
      var theme = useTheme();
      var stageState = React.useState(0);
      var stage = stageState[0], setStage = stageState[1];
      var needState = React.useState(RAW_NEED);
      var need = needState[0], setNeed = needState[1];
      var roleModelsState = React.useState({ planner: "deepseek-v4-pro", executor: "deepseek-v4-pro", verifier: "deepseek-v4-flash", reflector: "deepseek-v4-flash" });
      var roleModels = roleModelsState[0], setRoleModels = roleModelsState[1];
      var guideState = React.useState(false);
      var showGuide = guideState[0], setShowGuide = guideState[1];
      var typeState = React.useState("code");
      var type = typeState[0], setType = typeState[1];
      var acceptState = React.useState("");
      var accept = acceptState[0], setAccept = acceptState[1];
      var selState = React.useState(null);
      var sel = selState[0], setSel = selState[1];
      var exState = React.useState(0);
      var ex = exState[0], setEx = exState[1];
      var pausedState = React.useState(false);
      var paused = pausedState[0], setPaused = pausedState[1];
      var realState = React.useState(null);
      var real = realState[0], setReal = realState[1];
      // 选中查看的那条 run：有值时轮询它（而不是永远轮询最新一条），否则轮询实时最新。
      var showRunState = React.useState(false);
      var showRun = showRunState[0], setShowRun = showRunState[1];
      var selRunState = React.useState(null);
      var selRunId = selRunState[0], setSelRunId = selRunState[1];
      var detailStageState = React.useState(null);
      var detailStage = detailStageState[0], setDetailStage = detailStageState[1];
      var collapsedState = React.useState({});
      var collapsed = collapsedState[0], setCollapsed = collapsedState[1];
      var mapOpenState = React.useState(false);
      var mapOpen = mapOpenState[0], setMapOpen = mapOpenState[1];
      var mapSizeState = React.useState("compact");
      var mapSize = mapSizeState[0], setMapSize = mapSizeState[1];
      var mapZoomState = React.useState(1);
      var mapZoom = mapZoomState[0], setMapZoom = mapZoomState[1];
      var submittingState = React.useState(false);
      var submitting = submittingState[0], setSubmitting = submittingState[1];
      var submitErrState = React.useState("");
      var submitErr = submitErrState[0], setSubmitErr = submitErrState[1];
      var pendingState = React.useState(null);
      var pendingTask = pendingState[0], setPendingTask = pendingState[1];
      // 需求输入框的本地校验错误（空任务不提交，就地提示，不发请求）。
      var needErrState = React.useState("");
      var needErr = needErrState[0], setNeedErr = needErrState[1];
      // 正在提交的同步锁：连点两下也不会发两次 start 请求（state 更新是异步的）。
      var inflightRef = React.useRef(false);
      // 列表首次加载 / 失败的重试与占位。
      var runsLoadingState = React.useState(true);
      var runsLoading = runsLoadingState[0], setRunsLoading = runsLoadingState[1];
      var runsErrState = React.useState("");
      var runsErr = runsErrState[0], setRunsErr = runsErrState[1];
      // 删除确认：先记下要删的 runId，用户点「确认删除」才真正发 delete。
      var delConfirmState = React.useState(null);
      var delConfirm = delConfirmState[0], setDelConfirm = delConfirmState[1];
      // 暂停 / 继续：反馈与在途状态都按 runId 归属，避免切换任务时串到别的 run 上。
      var actionState = React.useState(null);
      var action = actionState[0], setAction = actionState[1];
      // 继续提交后，run 会先停在 paused 等 agent 调工具；这段时间轮询不能停。
      var resumeWaitRef = React.useRef(null);

      function taskValidationError() {
        var task = String(need || "").trim();
        if (!task) return "任务不能为空（空任务不提交）：请先输入一句任务描述。";
        return "";
      }

      // 把 HTTP / 服务端错误翻译成面板里能直接看懂的中文提示。
      function submitErrorText(x) {
        var status = x && typeof x.status === "number" ? x.status : 0;
        var serverMsg = x && x.d && x.d.error ? String(x.d.error) : "";
        if (status === 409) {
          return "没有活跃会话（HTTP 409，无可用 agent）：请先在对话里发一条消息，再从面板提交。"
            + (serverMsg ? " 服务端：" + serverMsg : "");
        }
        if (status === 400) {
          return "任务无效（HTTP 400）：" + (serverMsg || "服务端拒绝了这次提交，请检查任务描述后重试。");
        }
        if (status >= 500) {
          return "服务端错误（HTTP " + status + "）：" + (serverMsg || "请稍后重试。");
        }
        return "提交失败（HTTP " + (status || "?") + "）：" + (serverMsg || "未知错误，请重试。");
      }

      function goOptimize() {
        var invalid = taskValidationError();
        if (invalid) { setNeedErr(invalid); setStage(0); return; }
        setNeedErr("");
        setStage(1);
      }

      function submitWizard() {
        // 防重复提交：同步锁 + 等待态双重兜底。
        if (inflightRef.current) return;
        var task = String(need || "").trim();
        var invalid = taskValidationError();
        if (invalid) { setNeedErr(invalid); setStage(0); return; }
        setNeedErr("");
        if (pendingTask) {
          setSubmitErr("任务已提交，正在等待开始；请勿重复提交。");
          return;
        }
        inflightRef.current = true;
        setSubmitting(true);
        setSubmitErr("");
        fetch("/autoharness/api/v2/start", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task: task, type: type, acceptance: accept }),
        })
          .then(function (r) {
            // 非 JSON 响应也转成可读错误，不把解析异常误报成网络错误。
            return r.json().catch(function () { return null; }).then(function (d) {
              return { ok: r.ok, status: r.status, d: d };
            });
          })
          .then(function (x) {
            setSubmitting(false);
            inflightRef.current = false;
            if (!x.ok) { setSubmitErr(submitErrorText(x)); return; }
            var pending = { task: task, at: Date.now() };
            pendingRef.current = pending;
            setPendingTask(pending);
            setSubmitErr("");
            if (pollCtl.current) pollCtl.current.start();
            setStage(3);
          })
          .catch(function (e) {
            setSubmitting(false);
            inflightRef.current = false;
            setSubmitErr("网络错误：无法连接 AutoHarness 服务（" + ((e && e.message) || e) + "）。请确认网络和 DSH 宿主正常后重试。");
          });
      }

      function requestDelete(runId) {
        setDelConfirm(runId || null);
      }
      function cancelDelete() {
        setDelConfirm(null);
      }
      function confirmDeleteRun() {
        var id = delConfirm;
        setDelConfirm(null);
        deleteRun(id);
      }

      // 暂停 / 继续失败时的可读提示；不自动重试，由用户自己决定是否再点。
      function controlErrorText(verb, x) {
        var status = x && typeof x.status === "number" ? x.status : 0;
        var serverMsg = x && x.d && x.d.error ? String(x.d.error) : "";
        if (status === 409) return "没有活跃会话（HTTP 409）：请先在对话里发一条消息，再从面板继续。";
        if (status === 404) return "这条任务不存在或已被删除（HTTP 404）。";
        if (status === 400) return "请求无效（HTTP 400）：" + (serverMsg || "缺少 runId。");
        if (status >= 500) return "服务端错误（HTTP " + status + "）：" + (serverMsg || "请稍后重试。");
        return verb + "失败（HTTP " + (status || "?") + "）：" + (serverMsg || "未知错误。");
      }

      function postControl(path, verb, runId, successText) {
        setAction({ kind: verb === "暂停" ? "pause" : "resume", runId: runId, busy: true, text: "", error: "" });
        fetch(path, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId: runId }),
        })
          .then(function (r) {
            return r.json().catch(function () { return null; }).then(function (d) {
              return { ok: r.ok, status: r.status, d: d };
            });
          })
          .then(function (x) {
            if (!x.ok) {
              setAction({ kind: verb === "暂停" ? "pause" : "resume", runId: runId, busy: false, text: "", error: controlErrorText(verb, x) });
              return;
            }
            if (verb === "继续") {
              // 续跑消息已交给会话 agent；等它调用工具把 run 从 paused 带出去。
              resumeWaitRef.current = { runId: runId, at: Date.now() };
              if (pollCtl.current) pollCtl.current.start();
            } else if (pollCtl.current) {
              // 暂停在下一个叶子边界生效：保持轮询，等 run 变成 paused 后自然停下。
              pollCtl.current.start();
            }
            setAction({ kind: verb === "暂停" ? "pause" : "resume", runId: runId, busy: false, text: successText, error: "" });
          })
          .catch(function (e) {
            var msg = "网络错误：无法连接 AutoHarness 服务（" + ((e && e.message) || e) + "）。";
            setAction({ kind: verb === "暂停" ? "pause" : "resume", runId: runId, busy: false, text: "", error: msg });
          });
      }

      function pauseRun(runId) {
        postControl("/autoharness/api/pause", "暂停", runId, "已请求暂停，当前叶子完成后停止");
      }
      function resumeRun(runId) {
        postControl("/autoharness/api/resume", "继续", runId, "已交给会话 agent，等待开始…");
      }

      // 提交后：等这条 run 出现在 /state 轮询里，再切到它的五步页
      React.useEffect(function () {
        if (!pendingTask || !real || !real.runId) return;
        if (real.task !== pendingTask.task) return;
        if ((real.createdAt || 0) + 5000 < pendingTask.at) return;
        pendingRef.current = null;
        setPendingTask(null);
        selRef.current = real.runId;
        setSelRunId(real.runId);
        setShowRun(true);
        setShowRuns(false);
        setShowHome(false);
        setShowGuide(false);
        setDetailStage(3);
      }, [pendingTask, real]);
      function togglePhase(id) {
        var next = {};
        Object.keys(collapsed).forEach(function (k) { next[k] = collapsed[k]; });
        next[id] = !next[id];
        setCollapsed(next);
      }
      var selRef = React.useRef(null);
      // /state 轮询控制：运行中的 run 沿用 2.5s 轮询；state 变成 done / partial / fail
      // 后停止轮询（清 timer）。提交新任务或切到运行中的 run 时再 start。
      var pollCtl = React.useRef(null);
      // 提交后等新 run 出现的窗口：此时即使读到旧 run 的终态也不能停轮询。
      var pendingRef = React.useRef(null);

      React.useEffect(function () {
        var alive = true;
        var timer = null;
        function stopPolling() {
          if (timer !== null) { clearInterval(timer); timer = null; }
        }
        function tick() {
          var id = selRef.current;
          var url = id ? "/autoharness/api/state?run=" + encodeURIComponent(id) : "/autoharness/api/state";
          fetch(url, { credentials: "same-origin", cache: "no-store" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
              if (!alive || !d || !d.runId) return;
              setReal(d);
              // 提交后最多等 60s 让新 run 出现；超过就不再拦着停止轮询。
              var waitingForNewRun = !!pendingRef.current && Date.now() - pendingRef.current.at < 60000;
              // 点了「继续」后 run 会先在 paused 等会话 agent 调工具；这 60s 内继续轮询，
              // 状态一离开 paused（executing / done / …）就按正常生命周期处理。
              if (resumeWaitRef.current && resumeWaitRef.current.runId === d.runId && d.status !== "paused") {
                resumeWaitRef.current = null;
              }
              var waitingForResume = !!resumeWaitRef.current &&
                resumeWaitRef.current.runId === d.runId &&
                Date.now() - resumeWaitRef.current.at < 60000;
              // running → 继续轮询；done / partial / paused 等 → 清掉 timer，不再自动刷新。
              if (!isLiveStatus(d.status) && !waitingForNewRun && !waitingForResume) stopPolling();
            })
            .catch(function () {});
        }
        function startPolling() {
          if (!alive) return;
          stopPolling();
          tick();
          timer = setInterval(tick, 2500);
        }
        pollCtl.current = {
          start: startPolling,
          stop: stopPolling,
          active: function () { return timer !== null; },
        };
        startPolling();
        return function () {
          alive = false;
          pollCtl.current = null;
          stopPolling();
        };
      }, []);

      var runsState = React.useState([]);
      var runsList = runsState[0], setRunsList = runsState[1];
      var showRunsState = React.useState(false);
      var showRuns = showRunsState[0], setShowRuns = showRunsState[1];
      var homeState = React.useState(true);
      var showHome = homeState[0], setShowHome = homeState[1];
      var lightState = React.useState(function () {
        try { return localStorage.getItem("autoharness-light") === "1"; } catch (e) { return false; }
      });
      var light = lightState[0], setLight = lightState[1];
      function toggleLight() {
        var next = !light;
        setLight(next);
        try { localStorage.setItem("autoharness-light", next ? "1" : "0"); } catch (e) {}
      }

      function refreshRuns() {
        function load(url) {
          return fetch(url, { credentials: "same-origin", cache: "no-store" })
            .then(function (r) { return r.ok ? r.json() : null; });
        }
        load("/autoharness/api/v2/runs")
          .then(function (d) { return d && d.runs ? d : load("/autoharness/api/v1/runs"); })
          .then(function (d) {
            setRunsLoading(false);
            if (!d || !d.runs) {
              setRunsErr("任务列表加载失败：服务端返回的数据缺少 runs 字段。");
              return;
            }
            setRunsErr("");
            setRunsList(d.runs);
            // 列表里出现运行中的 run（例如从对话里新起的）且当前没在轮询 → 重新接上 /state。
            var ctl = pollCtl.current;
            var hasLive = d.runs.some(function (r) { return isLiveStatus(r.status); });
            if (hasLive && ctl && !ctl.active() && !selRef.current) ctl.start();
          })
          .catch(function (e) {
            setRunsLoading(false);
            setRunsErr("任务列表加载失败：网络错误（" + ((e && e.message) || e) + "）。");
          });
      }
      React.useEffect(function () {
        refreshRuns();
        var t = setInterval(refreshRuns, 4000);
        return function () { clearInterval(t); };
      }, []);
      function selectRun(runId) {
        selRef.current = runId;
        setSelRunId(runId);
        setDetailStage(null);
        setDelConfirm(null);
        setShowRun(true);
        setShowRuns(false);
        setShowHome(false);
        setShowGuide(false);
        // 选中的 run 可能还在跑：把 /state 轮询接上（终态时第一次 tick 会自己停掉）。
        if (pollCtl.current) pollCtl.current.start();
        fetch("/autoharness/api/state?run=" + encodeURIComponent(runId), { credentials: "same-origin", cache: "no-store" })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) {
            if (d && d.runId) setReal(d);
            else {
              // 这条 run 已经不在了：回列表，不要卡在「读取中」
              selRef.current = null;
              setSelRunId(null);
              setShowRun(false);
              setShowRuns(true);
            }
          })
          .catch(function () {});
      }
      // 回到任务列表：解除选中，轮询恢复成「实时最新一条」
      function backToRuns() {
        selRef.current = null;
        setSelRunId(null);
        setDetailStage(null);
        setDelConfirm(null);
        setShowRun(false);
        setShowRuns(true);
        setShowHome(false);
        setShowGuide(false);
      }
      function goHome() {
        selRef.current = null;
        setSelRunId(null);
        setDelConfirm(null);
        setShowRun(false);
        setShowRuns(false);
        setShowHome(true);
        setShowGuide(false);
      }
      function deleteRun(runId) {
        fetch("/autoharness/api/delete", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: runId }) })
          .then(function () {
            refreshRuns();
            if (selRef.current === runId) backToRuns();
          })
          .catch(function () {});
      }

      React.useEffect(function () {
        if (stage !== 3 || ex >= EXEC.length || paused) return;
        var t = setTimeout(function () { setEx(ex + 1); }, 1000);
        return function () { clearTimeout(t); };
      }, [stage, ex, paused]);

      var cls = light ? "ah ah-light" : "ah";
      var pad = { padding: "16px 16px 28px", height: "100%", overflow: "auto" };
      var modelLabel = (MODELS.find(function (m) { return m.v === roleModels.executor; }) || {}).l || roleModels.executor;
      var modelShort = modelLabel.replace(/^DeepSeek\s*/, "");
      var realActive = real && real.status && real.status !== "idle";
      var realBadge = realActive ? runPill(real.status) : null;
      var head = h("div", { className: "h", style: { paddingBottom: 12, borderBottom: "1px solid var(--border)" } },
        h("span", { className: "title" }, Icon(), "AutoHarness"),
        h("span", { style: { display: "flex", alignItems: "center", gap: 4 } },
          realBadge,
          h("button", { className: "btn g", "aria-label": light ? "切换到深色主题" : "切换到浅色主题", style: { padding: "3px 7px", fontSize: 12 }, onClick: toggleLight }, light ? "☾" : "☀"),
          h("button", { className: "btn g", "aria-label": "返回首页", style: { padding: "3px 7px", fontSize: 12 }, onClick: goHome }, "首页"),
          h("button", { className: "btn g", "aria-label": "查看任务列表", style: { padding: "3px 7px", fontSize: 12 }, onClick: backToRuns }, "任务"),
          h("button", { className: "btn g", "aria-label": "查看使用指南", style: { padding: "3px 7px", fontSize: 12 }, onClick: function () { selRef.current = null; setSelRunId(null); setShowRun(false); setShowHome(false); setShowRuns(false); setShowGuide(true); } }, "指南")));

      if (showGuide) {
        var steps = [
          ["① 需求", "输入一句模糊需求"],
          ["② AI 优化", "AI 把需求结构化（目标 / 类型 / 验收 / 预算）"],
          ["③ 计划拆解", "拆成增量 DAG，每个节点带 verify 契约"],
          ["④ 执行跟踪", "多子 agent 迭代执行，失败自动反思修复"],
          ["⑤ 交付", "交付物清单 + AI 总结"],
        ];
        var concepts = [
          "可验证增量：每个任务拆成带「验收命令 + 产出 + 验收标准」的小块",
          "增量 DAG：小块之间有依赖，按拓扑顺序执行",
          "多子 agent：planner 拆解 · executor 实现 · verifier 独立验证 · reflector 反思",
          "失败自动修复：验证失败回灌失败队列，反思后重试直到通过",
        ];
        return h("div", { className: cls, style: pad },
          h("div", { className: "h" },
            h("span", { className: "title" }, Icon(), "用户指南"),
            h("button", { className: "btn g", "aria-label": "返回首页", style: { padding: "3px 10px", fontSize: 12 }, onClick: goHome }, "← 返回")),
          h("div", { className: "card" },
            h("div", { className: "label" }, "AutoHarness 是什么"),
            h("div", { className: "muted", style: { fontSize: 12.5, lineHeight: 1.7 } }, "通用自主任务引擎：给定一句需求，自动拆解成可验证增量、用多个子 agent 迭代执行，直到完成。对标论文 Harness-of-Harness。")),
          h("div", { className: "card" },
            h("div", { className: "label" }, "五阶段流程"),
            steps.map(function (s) {
              return h("div", { key: s[0], style: { display: "flex", gap: 10, padding: "6px 0" } },
                h("span", { style: { fontWeight: 600, fontSize: 12.5, flex: "none" } }, s[0]),
                h("span", { className: "muted", style: { fontSize: 12.5 } }, s[1]));
            })),
          h("div", { className: "card" },
            h("div", { className: "label" }, "核心概念"),
            concepts.map(function (c) {
              return h("div", { key: c, className: "muted", style: { fontSize: 12.5, lineHeight: 1.8 } }, "· " + c);
            }))
          );
      }

      if (showRuns) {
        var groups = [
          { key: "running", label: "运行中", cls: "p-run", dot: "var(--info)" },
          { key: "paused", label: "已暂停", cls: "p-warn", dot: "var(--warn)" },
          { key: "done", label: "已完成", cls: "p-ok", dot: "var(--ok)" },
          { key: "error", label: "失败 / 中断", cls: "p-fail", dot: "var(--fail)" },
        ];
        function bucketOf(st) {
          if (st === "planning" || st === "executing" || st === "running") return "running";
          if (st === "paused") return "paused";
          if (st === "done" || st === "partial") return "done";
          return "error";
        }
        var any = false;
        var groupEls = groups.map(function (g) {
          var items = runsList.filter(function (r) { return bucketOf(r.status) === g.key; });
          if (!items.length) return null;
          any = true;
          return h("div", { key: g.key, style: { marginTop: 12 } },
            h("div", { className: "label", style: { margin: "0 0 6px" } }, g.label + " · " + items.length),
            items.map(function (r) {
              var cur = selRunId === r.runId;
              var ls = leafStatsOf(r);
              var mt = metricsText(r);
              // P6：计划质量总分 + 主要缺口（与详情、state.planQuality 同源）。
              var pq = planQualityText(r);
              return h("div", { key: r.runId, className: "card" + (cur ? " accent" : ""), role: "button", tabIndex: 0, "aria-label": "打开任务 " + r.task, style: { marginTop: 8, cursor: "pointer" }, onClick: function () { selectRun(r.runId); }, onKeyDown: keyActivate(function () { selectRun(r.runId); }) },
                h("div", { className: "h", style: { marginBottom: 6 } },
                  h("span", { className: "dot", style: { background: g.dot, flex: "none" } }),
                  h("span", { style: { fontSize: 12.5, fontWeight: 600, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, r.task),
                  h("span", { style: { flex: "none" } }, runPill(r.status)),
                  r.warningCount && r.status !== "done" ? h("span", { className: "pill p-warn", style: { flex: "none" }, title: "告警 " + r.warningCount + " 条" }, "⚠ " + r.warningCount) : null,
                  h("button", { className: "btn g", "aria-label": "删除任务 " + r.runId, style: { padding: "2px 8px", fontSize: 12, flex: "none" }, onClick: function (e) { e.stopPropagation(); requestDelete(r.runId); } }, "删除")),
                h("div", { className: "mono faint", style: { fontSize: 12 } }, (r.type || "code") + " · " + (r.planCount || 0) + " 增量 · " + (r.stepCount || 0) + " 步" + ((r.currentDisplay || r.current) ? " · 当前 " + (r.currentDisplay || r.current) : "") + " · " + fmtTime(r.createdAt)),
                h("div", { className: "pbar", style: { marginTop: 8 } }, h("i", { style: { width: ls.percent + "%" } })),
                h("div", { className: "pleaf mono faint" },
                  h("span", null, "已完成 " + ls.done + "/" + ls.total + " 叶子 · " + ls.percent + "%"),
                  h("span", null, "运行时长 " + runDurationText(r)),
                  h("span", { className: ls.fail ? "fail" : "" }, "失败 " + ls.fail),
                  h("span", { style: { color: r.warningCount ? "var(--warn)" : undefined } }, "告警 " + (r.warningCount || 0))),
                mt ? h("div", { className: "mono faint", style: { marginTop: 2, fontSize: 12, wordBreak: "break-word" } }, mt) : null,
                pq ? h("div", { className: "mono faint", style: { marginTop: 2, fontSize: 12, wordBreak: "break-word" } }, pq) : null);
            }));
        });
        // 删除确认：先显示「确认删除任务？」，确认后才调 delete，避免误删。
        var delTarget = null;
        if (delConfirm) {
          runsList.forEach(function (r) { if (r.runId === delConfirm) delTarget = r; });
        }
        var deleteConfirmCard = delConfirm
          ? h("div", { className: "card", style: { marginTop: 12, borderColor: "var(--fail)" } },
              h("div", { className: "label", style: { color: "var(--fail)", margin: 0 } }, "确认删除任务？"),
              h("div", { style: { fontSize: 12.5, lineHeight: 1.6, marginTop: 6, wordBreak: "break-word" } }, delTarget ? delTarget.task : delConfirm),
              h("div", { className: "muted", style: { fontSize: 12, marginTop: 4 } }, "删除后不可恢复。"),
              h("div", { className: "row", style: { marginTop: 10 } },
                h("button", { className: "btn p", "aria-label": "确认删除任务", onClick: confirmDeleteRun }, "确认删除"),
                h("button", { className: "btn g", "aria-label": "取消删除任务", onClick: cancelDelete }, "取消")))
          : null;
        var listEmptyCard = runsLoading && !runsList.length
          ? h("div", { className: "card muted", style: { marginTop: 12 } }, "任务列表加载中…")
          : h("div", { className: "card muted", style: { marginTop: 12 } },
              h("div", null, "任务列表为空：还没有任何任务。点「新建任务」开始，或在对话里让 AutoHarness 跑一个任务。"),
              runsErr ? h("div", { className: "mono", style: { color: "var(--fail)", fontSize: 12, marginTop: 6, wordBreak: "break-word" } }, runsErr) : null,
              h("button", { className: "btn g", "aria-label": "重试加载任务列表", style: { marginTop: 10 }, onClick: function () { setRunsErr(""); setRunsLoading(true); refreshRuns(); } }, "重试"));
        return h("div", { className: cls, style: pad },
          h("div", { className: "h" },
            h("span", { className: "title" }, Icon(), "任务管理"),
            h("span", { style: { display: "flex", alignItems: "center", gap: 8 } },
              h("span", { className: "ver" }, runsList.length + " 个任务"),
              h("button", { className: "btn g", "aria-label": "返回首页", style: { padding: "3px 10px", fontSize: 12 }, onClick: goHome }, "← 返回"))),
          deleteConfirmCard,
          any ? groupEls : listEmptyCard);
      }

      // 任务详情：已完成 / 进行中 / 失败都能直接看，不再落到「新建任务」表单
      if (showRun) {
        if (real && real.runId === selRunId) {
          return renderRunDetail(real, {
            cls: cls,
            pad: pad,
            head: head,
            onBack: backToRuns,
            onDelete: function () { requestDelete(real.runId); },
            confirmDelete: delConfirm === real.runId,
            onConfirmDelete: confirmDeleteRun,
            onCancelDelete: cancelDelete,
            sel: sel,
            setSel: setSel,
            stage: detailStage,
            setStage: setDetailStage,
            collapsed: collapsed,
            toggle: togglePhase,
            mapOpen: mapOpen,
            setMapOpen: setMapOpen,
            mapSize: mapSize,
            setMapSize: setMapSize,
            mapZoom: mapZoom,
            setMapZoom: setMapZoom,
            action: action,
            onPause: pauseRun,
            onResume: resumeRun,
          });
        }
        return h("div", { className: cls, style: pad },
          h("div", { className: "h", style: { paddingBottom: 12, borderBottom: "1px solid var(--border)" } },
            h("span", { className: "title" }, Icon(), "任务详情"),
            h("button", { className: "btn g", "aria-label": "返回任务列表", style: { padding: "3px 9px", fontSize: 12 }, onClick: backToRuns }, "← 任务列表")),
          h("div", { className: "card muted", style: { marginTop: 12 } }, "正在读取任务信息…"));
      }

      if (showHome) {
        var total = runsList.length;
        var doneCount = runsList.filter(function (r) { return r.status === "done" || r.status === "partial"; }).length;
        var runCount = runsList.filter(function (r) { return r.status === "planning" || r.status === "executing"; }).length;
        var rate = total ? Math.round(doneCount / total * 100) : 0;
        var recent = runsList.slice(0, 4);
        var liveRun = real && (real.status === "planning" || real.status === "executing") ? real : null;
        var newTask = function () {
          selRef.current = null;
          setSelRunId(null);
          setShowRun(false);
          setShowHome(false);
          setShowRuns(false);
          setStage(0);
        };
        return h("div", { className: cls, style: pad },
          head,
          h("div", { className: "card accent", style: { marginTop: 12 } },
            h("div", { className: "label" }, "通用自主任务引擎"),
            h("div", { className: "muted", style: { fontSize: 12.5, lineHeight: 1.7 } }, "给定一句需求，自动拆成可验证增量，多子 agent 迭代执行，直到完成。"),
            h("div", { className: "mono faint", style: { fontSize: 12, marginTop: 8 } }, "当前模型 · " + modelShort),
            h("button", { className: "btn p", "aria-label": "新建任务", style: { width: "100%", marginTop: 12 }, onClick: newTask }, "＋ 新建任务")),
          liveRun
            ? h("div", { className: "card", style: { marginTop: 12, borderColor: "var(--info)" } },
                h("div", { className: "h", style: { marginBottom: 6 } },
                  h("span", { className: "dot", style: { background: "var(--info)", flex: "none" } }),
                  h("span", { style: { fontSize: 12, fontWeight: 600, flex: "none" } }, "正在执行"),
                  h("span", { className: "mono faint", style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, liveRun.runId)),
                h("div", { style: { fontSize: 12.5, fontWeight: 600, lineHeight: 1.5 } }, liveRun.task),
                liveRun.current ? h("div", { className: "mono info", style: { marginTop: 6, fontSize: 12 } }, "当前增量 · " + displayLeafId(liveRun, liveRun.current)) : null,
                h("button", { className: "btn g", "aria-label": "查看任务进度", style: { width: "100%", marginTop: 10 }, onClick: function () { selectRun(liveRun.runId); } }, "查看进度 →"))
            : null,
          h("div", { style: { display: "flex", gap: 10, marginTop: 12 } },
            h("div", { className: "card", style: { marginTop: 0, flex: 1, padding: 12, textAlign: "center" } },
              h("div", { className: "mono", style: { fontSize: 24, fontWeight: 700 } }, total),
              h("div", { className: "mono faint", style: { fontSize: 12, marginTop: 2 } }, "总任务")),
            h("div", { className: "card", style: { marginTop: 0, flex: 1, padding: 12, textAlign: "center" } },
              h("div", { className: "mono", style: { fontSize: 24, fontWeight: 700, color: "var(--ok)" } }, rate + "%"),
              h("div", { className: "mono faint", style: { fontSize: 12, marginTop: 2 } }, "成功率")),
            h("div", { className: "card", style: { marginTop: 0, flex: 1, padding: 12, textAlign: "center" } },
              h("div", { className: "mono", style: { fontSize: 24, fontWeight: 700, color: runCount ? "var(--info)" : "var(--muted)" } }, runCount),
              h("div", { className: "mono faint", style: { fontSize: 12, marginTop: 2 } }, "运行中"))),
          h("div", { className: "h", style: { marginTop: 16 } },
            h("span", { className: "label", style: { margin: 0 } }, "最近任务"),
            h("button", { className: "btn g", "aria-label": "查看全部任务", style: { padding: "3px 10px", fontSize: 12 }, onClick: backToRuns }, "全部 →")),
          recent.length ? recent.map(function (r) {
            var col = r.status === "done" || r.status === "partial" ? "var(--ok)" : r.status === "error" ? "var(--fail)" : "var(--info)";
            var ls = leafStatsOf(r);
            var mt = metricsText(r);
            return h("div", { key: r.runId, className: "card", role: "button", tabIndex: 0, "aria-label": "打开任务 " + r.task, style: { marginTop: 8, cursor: "pointer" }, onClick: function () { selectRun(r.runId); }, onKeyDown: keyActivate(function () { selectRun(r.runId); }) },
              h("div", { className: "h", style: { marginBottom: 4 } },
                h("span", { className: "dot", style: { background: col, flex: "none" } }),
                h("span", { style: { fontSize: 12.5, fontWeight: 600, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, r.task),
                h("span", { className: "mono faint", style: { flex: "none" } }, runStatusMeta(r.status).label)),
              h("div", { className: "mono faint", style: { fontSize: 12 } }, (r.type || "code") + " · " + (r.planCount || 0) + " 增量 · " + fmtTime(r.createdAt)),
              h("div", { className: "pleaf mono faint", style: { marginTop: 4 } },
                h("span", null, "已完成 " + ls.done + "/" + ls.total + " 叶子 · " + ls.percent + "%"),
                h("span", null, "运行时长 " + runDurationText(r)),
                h("span", { className: ls.fail ? "fail" : "" }, "失败 " + ls.fail),
                h("span", { style: { color: r.warningCount ? "var(--warn)" : undefined } }, "告警 " + (r.warningCount || 0))),
              mt ? h("div", { className: "mono faint", style: { marginTop: 2, fontSize: 12, wordBreak: "break-word" } }, mt) : null);
          }) : (runsLoading
            ? h("div", { className: "card muted", style: { marginTop: 8 } }, "任务列表加载中…")
            : h("div", { className: "card muted", style: { marginTop: 8 } }, "任务列表为空：还没有任务，点「新建任务」开始")),
          h("div", { style: { display: "flex", gap: 10, marginTop: 14 } },
            h("button", { className: "btn g", "aria-label": "任务管理", style: { flex: 1 }, onClick: backToRuns }, "任务管理"),
            h("button", { className: "btn g", "aria-label": "用户指南", style: { flex: 1 }, onClick: function () { setShowGuide(true); } }, "用户指南")));
      }

      if (stage === 0) {
        return h("div", { className: cls, style: pad },
          head, StageBar(stage, setStage),
          h("div", { className: "card" },
            h("div", { className: "label" }, "用一句话描述你想要什么"),
            h("textarea", { className: "textarea", rows: 4, value: need, onChange: function (e) { setNeed(e.target.value); if (needErr) setNeedErr(""); } }),
            needErr ? h("div", { className: "mono", style: { color: "var(--fail)", fontSize: 12, marginTop: 6, wordBreak: "break-word" } }, needErr) : null,
            h("div", { className: "muted", style: { marginTop: 8, fontSize: 12 } }, "例：给小学初中高中生做一个背单词的微信小程序…"),
            h("div", { className: "label", style: { marginTop: 12 } }, "任务类型"),
            h("select", { className: "select", value: type, onChange: function (e) { setType(e.target.value); } },
              TYPES.map(function (t) { return h("option", { key: t.v, value: t.v }, t.l); })),
            h("div", { className: "label", style: { marginTop: 12 } }, "验收标准（可选，一行一条）"),
            h("textarea", { className: "textarea", rows: 2, placeholder: "如：可打包运行 / 单测全绿", value: accept, onChange: function (e) { setAccept(e.target.value); } }),
            h("div", { className: "label", style: { marginTop: 12 } }, "角色模型"),
            [["planner", "planner 拆解"], ["executor", "executor 实现"], ["verifier", "verifier 验证"], ["reflector", "reflector 反思"]].map(function (r) {
              return h("div", { key: r[0], style: { display: "flex", alignItems: "center", gap: 8, marginTop: 6 } },
                h("span", { style: { flex: "none", width: 104, fontSize: 12, color: "var(--muted)" } }, r[1]),
                h("select", { className: "select", value: roleModels[r[0]], onChange: function (e) { var next = {}; Object.keys(roleModels).forEach(function (k) { next[k] = roleModels[k]; }); next[r[0]] = e.target.value; setRoleModels(next); } },
                  MODELS.map(function (m) { return h("option", { key: m.v, value: m.v }, m.l); })));
            }),
            h("button", { className: "btn p", "aria-label": "交给 AI 优化需求", style: { width: "100%", marginTop: 14 }, onClick: goOptimize }, "交给 AI 优化需求 →")),
          h("div", { className: "card", style: { background: "var(--s2)" } },
            h("span", { className: "mono faint" }, "流水线：需求 → AI 优化 → 计划拆解 → 执行跟踪 → 交付")));
      }

      if (stage === 1) {
        return h("div", { className: cls, style: pad },
          head, StageBar(stage, setStage),
          h("div", { style: { marginTop: 10 } },
            h("button", { className: "btn g", "aria-label": "返回修改需求", style: { padding: "3px 10px", fontSize: 12 }, onClick: function () { setStage(0); } }, "← 改需求")),
          h("div", { className: "card accent" },
            h("div", { className: "label" }, "AI 优化 · 已把需求结构化（可编辑）"),
            h("div", { className: "kv" },
              h("span", { className: "k" }, "目标"), h("input", { className: "input", defaultValue: REFINED.goal }),
              h("span", { className: "k" }, "类型"), h("select", { className: "select", defaultValue: REFINED.type }, TYPES.map(function (t) { return h("option", { key: t.v, value: t.v }, t.l); })),
              h("span", { className: "k" }, "验收"), h("textarea", { className: "textarea", rows: 3, defaultValue: REFINED.acceptance }),
              h("span", { className: "k" }, "预算"), h("input", { className: "input", defaultValue: REFINED.budget }))),
          h("div", { className: "row", style: { marginTop: 14 } },
            h("button", { className: "btn p", "aria-label": "确认并去拆解", onClick: function () {
              var invalid = taskValidationError();
              if (invalid) { setNeedErr(invalid); setStage(0); return; }
              setStage(2);
            } }, "确认，去拆解 →")));
      }

      if (stage === 2) {
        var submitLabel = submitting ? "提交中，请稍候…" : (pendingTask ? "已提交，等待开始…" : "提交并开始执行 →");
        if (real && ((real.phases && real.phases.length) || (real.plan && real.plan.length))) {
          return h("div", { className: cls, style: pad },
            head, StageBar(stage, setStage),
            h("div", { style: { marginTop: 10 } },
              h("button", { className: "btn g", "aria-label": "返回修改需求", style: { padding: "3px 10px", fontSize: 12 }, onClick: function () { setStage(1); } }, "← 改需求")),
            h("div", { className: "mono faint", style: { marginTop: 10, fontSize: 12 } }, "提交后会按这次需求重新拆解；下面是最近一次运行的计划结构，先看个样子："),
            renderMindMap(real, statusOfRun(real), mapOpen, setMapOpen, mapSize, setMapSize, mapZoom, setMapZoom, sel, setSel),
            renderRunTree(real, statusOfRun(real), sel, setSel, collapsed, togglePhase),
            h("div", { className: "row", style: { marginTop: 14 } },
              h("button", { className: "btn p", "aria-label": submitting ? "正在提交任务" : (pendingTask ? "任务已提交，等待开始" : "提交任务并开始执行"), disabled: submitting || !!pendingTask, onClick: submitWizard }, submitLabel)),
            submitErr ? h("div", { className: "mono", style: { color: "var(--fail)", fontSize: 12, marginTop: 8, wordBreak: "break-word" } }, submitErr) : null);
        }
        var planStatuses = {};
        LAYERS.forEach(function (ly) { ly.nodes.forEach(function (n) { planStatuses[n.id] = n.status; }); });
        var graph = renderFlowchart(planStatuses, sel, setSel, "计划预览 · 增量 DAG（示例）");
        var detail = sel ? NODE_DETAIL[sel] : null;
        var detailCard = detail ? h("div", { className: "card accent", style: { marginTop: 10 } },
          h("div", { className: "kv" },
            h("span", { className: "k" }, "依赖"), h("span", null, detail.dep),
            h("span", { className: "k" }, "验证"), h("span", { className: "mono" }, detail.command),
            h("span", { className: "k" }, "产出"), h("span", { className: "mono" }, detail.produce),
            h("span", { className: "k" }, "策略"), h("span", { className: "mono" }, STRATEGY[sel] || "—"),
            h("span", { className: "k" }, "验收"), h("span", null, detail.accept))) : null;
        return h("div", { className: cls, style: pad },
          head, StageBar(stage, setStage),
          h("div", { style: { marginTop: 10 } },
            h("button", { className: "btn g", "aria-label": "返回修改需求", style: { padding: "3px 10px", fontSize: 12 }, onClick: function () { setStage(1); } }, "← 改需求")),
          graph, detailCard,
          h("div", { className: "row", style: { marginTop: 14 } },
            h("button", { className: "btn p", "aria-label": submitting ? "正在提交任务" : (pendingTask ? "任务已提交，等待开始" : "提交任务并开始执行"), disabled: submitting || !!pendingTask, onClick: submitWizard }, submitLabel)),
          submitErr ? h("div", { className: "mono", style: { color: "var(--fail)", fontSize: 12, marginTop: 8, wordBreak: "break-word" } }, submitErr) : null);
      }

      if (stage === 3) {
        var shown = EXEC.slice(0, Math.min(ex + 1, EXEC.length));
        var done = EXEC.filter(function (e) { return e.status === "done"; }).length;
        var fail = EXEC.filter(function (e) { return e.status === "fail"; }).length;
        var running = EXEC.find(function (e) { return e.status === "running"; });
        var finished = ex >= EXEC.length;

        var active = finished ? h("div", { className: "card", style: { borderColor: "var(--ok)" } },
          h("div", { className: "h" },
            h("span", { className: "pill p-ok" }, h("span", { className: "dot", style: { background: "var(--ok)" } }), "✓ 任务完成"),
            h("span", { className: "mono faint" }, "head 2c9f4d3"))) :
          running ? h("div", { className: "card accent" },
            h("div", { className: "h" },
              h("span", { className: "dot", style: { background: "var(--info)" } }),
              h("span", { style: { fontWeight: 600 } }, "正在执行"),
              h("span", { className: "mono faint" }, running.label)),
            h("div", { className: "mono muted", style: { marginTop: 6 } }, running.detail)) : null;

        var hasRealPlan = realActive && (((real.phases || []).length) || ((real.plan || []).length));
        var progressChart = hasRealPlan
          ? renderRunTree(real, statusOfRun(real), sel, setSel, collapsed, togglePhase)
          : renderFlowchart(deriveStatus(shown), sel, setSel, "执行进展 · 实时");

        var realSteps = real && real.steps ? real.steps : [];
        var realCard = realActive && realSteps.length ? h("div", { className: "card", style: { borderColor: "var(--accent)" } },
          h("div", { className: "h", style: { marginBottom: 8 } },
            h("span", { className: "label", style: { margin: 0 } }, "真实运行 · " + real.runId),
            h("span", { className: "mono faint" }, real.status)),
          h("div", { className: "mono faint", style: { marginBottom: 8 } }, "计划：" + (real.plan || []).map(function (p) { return p.id + " " + p.goal; }).join(" · ")),
          realSteps.map(function (s, i) {
            var acls = AGENT_META[s.agent] ? AGENT_META[s.agent].cls : "";
            return h("div", { key: i, className: "log-row" },
              h("div", { className: "top" },
                h("span", { className: "agent " + acls }, s.agent),
                h("span", { className: "who" }, s.label),
                statusPill(s.status)),
              h("div", { className: "mono faint" }, s.detail || ""));
          })) : null;

        var statusMap = deriveStatus(shown);
        var pendingIds = Object.keys(statusMap).filter(function (id) { return statusMap[id] === "pending" || statusMap[id] === "running"; });
        var failedIds = Object.keys(statusMap).filter(function (id) { return statusMap[id] === "fail"; });
        var queueCard = h("div", { className: "card", style: { marginTop: 12 } },
          h("div", { className: "label" }, "双队列 · 增长 / 修复"),
          h("div", { style: { display: "flex", gap: 14 } },
            h("div", { style: { flex: 1, minWidth: 0 } },
              h("div", { className: "mono faint", style: { marginBottom: 5 } }, "增长队列（待办）"),
              h("div", { className: "mono", style: { color: "var(--muted)" } }, pendingIds.length ? pendingIds.join(" · ") : "空")),
            h("div", { style: { flex: 1, minWidth: 0 } },
              h("div", { className: "mono faint", style: { marginBottom: 5 } }, "修复队列（失败）"),
              h("div", { className: "mono", style: { color: failedIds.length ? "var(--fail)" : "var(--muted)" } }, failedIds.length ? failedIds.join(" · ") : "空"))));

        var agents = h("div", { className: "row", style: { marginTop: 12 } }, ["executor", "verifier", "reflector"].map(function (a) {
          var live = EXEC.filter(function (e) { return e.agent === a; }).length;
          return h("div", { key: a, className: "card", style: { marginTop: 0, padding: 12 } },
            h("div", { className: "h", style: { marginBottom: 6 } }, h("span", { className: "agent " + AGENT_META[a].cls }, a)),
            h("div", { className: "mono faint" }, live + " 次调用"));
        }));

        var logRows = shown.map(function (e, i) {
          var am = AGENT_META[e.agent];
          return h("div", { key: i, className: "log-row" },
            h("div", { className: "top" },
              h("span", { className: "agent " + am.cls }, e.agent),
              h("span", { className: "who" }, e.label),
              statusPill(e.status)),
            h("div", { className: "mono faint" }, e.detail));
        });

        return h("div", { className: cls, style: pad },
          head, StageBar(stage, setStage),
          h("div", { style: { marginTop: 10 } },
            h("button", { className: "btn g", "aria-label": "返回计划步骤", style: { padding: "3px 10px", fontSize: 12 }, onClick: function () { setStage(2); } }, "← 计划")),
          pendingTask
            ? h("div", { className: "card accent", style: { marginTop: 12 } },
                h("div", { className: "h" },
                  h("span", { className: "label", style: { margin: 0 } }, "已提交，等待开始"),
                  h("span", { className: "pill p-run pulse" }, h("span", { className: "dot", style: { background: "var(--info)" } }), "排队")),
                h("div", { style: { marginTop: 6, fontSize: 12, lineHeight: 1.6, wordBreak: "break-word" } }, pendingTask.task),
                h("div", { className: "mono faint", style: { marginTop: 6, fontSize: 11.5 } }, "提交成功，进入等待态；agent 收到消息后会调用 autoharness_run，run 出现时自动跳转到它的五步页（无需重复提交）。"))
            : null,
          realCard, active, realActive ? renderMindMap(real, statusOfRun(real), mapOpen, setMapOpen, mapSize, setMapSize, mapZoom, setMapZoom, sel, setSel) : null, progressChart, queueCard, agents,
          h("div", { className: "h", style: { marginTop: 14, fontSize: 12 } },
            h("span", { className: "mono faint" }, "事件 " + shown.length + "/" + EXEC.length),
            h("span", { className: "ok", style: { fontWeight: 600 } }, "完成 " + done),
            h("span", { className: "fail", style: { fontWeight: 600 } }, "失败 " + fail),
            h("span", { className: "mono faint" }, "耗时 " + (finished ? "8.2" : (shown.length * 0.7).toFixed(1)) + " min")),
          h("div", { className: "log" },
            h("div", { className: "log-head" }, h("span", null, "子代理跟踪"), h("span", { className: "mono" }, "live")),
            h("div", { className: "log-body" }, logRows.length ? logRows : h("div", { className: "muted", style: { padding: "10px 0" } }, "等待开始…"))),
          h("div", { className: "row", style: { marginTop: 14 } },
            h("button", { className: "btn g", "aria-label": paused ? "继续执行" : "暂停执行", onClick: function () { setPaused(!paused); } }, paused ? "▶ 继续" : "⏸ 暂停"),
            h("button", { className: "btn g", "aria-label": "中止任务", onClick: function () { setEx(EXEC.length); setPaused(false); } }, "■ 中止"),
            h("button", { className: "btn p", "aria-label": "查看交付结果", disabled: !finished, onClick: function () { setStage(4); } }, "交付 →")));
      }

      if (real && (real.status === "done" || real.status === "partial")) {
        var realDone = (real.steps || []).filter(function (s) { return s.status === "done"; }).length;
        var realFail = (real.steps || []).filter(function (s) { return s.status === "fail"; }).length;
        return h("div", { className: cls, style: pad },
          head, StageBar(stage, setStage),
          h("div", { className: "card", style: { borderColor: real.status === "done" ? "var(--ok)" : "var(--warn)" } },
            h("div", { className: "h" },
              h("span", { className: "pill " + (real.status === "done" ? "p-ok" : "p-fail") }, (real.status === "done" ? "✓ 已完成" : "⚠ 部分完成")),
              h("span", { style: { fontWeight: 700 } }, real.task),
              h("span", { className: "mono faint" }, real.runId)),
            h("div", { className: "h", style: { marginTop: 10, gap: 16, fontSize: 12 } },
              h("span", { className: "ok", style: { fontWeight: 600 } }, realDone + " 步完成"),
              h("span", { className: "fail", style: { fontWeight: 600 } }, realFail + " 步失败"),
              h("span", { className: "mono faint" }, (real.plan || []).length + " 个增量"))),
          h("div", { className: "card" },
            h("div", { className: "label" }, "真实计划"),
            (real.plan || []).map(function (p) { return h("div", { key: p.id, className: "mono faint", style: { marginTop: 6 } }, "· " + p.id + " " + p.goal); })),
          h("div", { className: "card" },
            h("div", { className: "label" }, "执行轨迹"),
            (real.steps || []).map(function (s, i) {
              return h("div", { key: i, className: "log-row" },
                h("div", { className: "top" },
                  h("span", { className: "agent " + (AGENT_META[s.agent] ? AGENT_META[s.agent].cls : "") }, s.agent),
                  h("span", { className: "who" }, s.label),
                  statusPill(s.status)),
                h("div", { className: "mono faint" }, s.detail || ""));
            })),
          h("button", { className: "btn p", "aria-label": "开始新任务", style: { width: "100%", marginTop: 14 }, onClick: function () { setStage(0); setEx(0); setSel(null); } }, "↻ 开始新任务"));
      }

      return h("div", { className: cls, style: pad },
        head, StageBar(stage, setStage),
        h("div", { className: "card", style: { borderColor: "var(--ok)" } },
          h("div", { className: "h" },
            h("span", { className: "pill p-ok" }, h("span", { className: "dot", style: { background: "var(--ok)" } }), "✓ 已完成"),
            h("span", { style: { fontWeight: 700 } }, "小初高英语学习小程序"),
            h("span", { className: "mono faint" }, "head 2c9f4d3")),
          h("div", { className: "h", style: { marginTop: 10, gap: 16, fontSize: 12 } },
            h("span", { className: "ok", style: { fontWeight: 600 } }, "4 通过"),
            h("span", { className: "fail", style: { fontWeight: 600 } }, "1 失败已修复"),
            h("span", { className: "mono faint" }, "11 轮 · 8.2 min"))),
        h("div", { className: "card" },
          h("div", { className: "label" }, "版本快照"),
          ["autoharness/iter-1 · A1 词库 schema", "autoharness/iter-2 · B1 SRS 算法", "autoharness/iter-3 · C1 工程壳", "autoharness/iter-4 · D1 单词卡片"].map(function (t) {
            return h("div", { key: t, className: "mono faint", style: { marginTop: 5 } }, "· " + t);
          })),
        h("div", { className: "card" },
          h("div", { className: "label" }, "交付物"),
          ["data/{primary,junior,senior}.json", "src/core/{srs,quiz,progress}.ts", "pages/{home,study,mine}", "components/quiz/*"].map(function (d) {
            return h("div", { key: d, className: "mono faint", style: { marginTop: 6 } }, "· " + d);
          })),
        h("div", { className: "card" },
          h("div", { className: "label" }, "AI 总结"),
          h("div", { className: "muted", style: { fontSize: 12.5, lineHeight: 1.7 } }, "完成三级学段词库与 SRS 背单词闭环，测验三题型通过单测，工程可打包。B1 的间隔算法曾在验证中失败，经 reflector 定位为艾宾浩斯间隔表错误后修复。")),
        h("button", { className: "btn p", "aria-label": "开始新任务", style: { width: "100%", marginTop: 14 }, onClick: function () { setStage(0); setEx(0); setSel(null); } }, "↻ 开始新任务"));
    }

    return {
      name: NAME,
      inject: ["slots"],
      apply: function (ctx) {
        console.log("[dsh-autoharness] apply-begin slots=" + (ctx && ctx.slots ? "yes" : "NO"));
        ctx.slots.inject("sidebar.panellist", function () {
          return ctx.slots.register({ name: "sidebar.panellist", id: PANEL_ID, order: 1, label: "AutoHarness" }, Icon);
        });
        ctx.slots.inject("main", function () {
          return ctx.slots.register({ name: "main", key: PANEL_ID }, Panel);
        });
        ctx.effect(function () {
          var style = document.createElement("style");
          style.setAttribute("data-ah", "1");
          style.textContent = CSS;
          if (!document.querySelector("style[data-ah]")) document.head.appendChild(style);
          return function () { if (style.parentNode) style.parentNode.removeChild(style); };
        });
      },
    };
  },
});
