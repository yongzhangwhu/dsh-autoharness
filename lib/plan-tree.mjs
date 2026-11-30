// lib/plan-tree.mjs — AutoHarness 递归计划树。
//
// 这里只放纯逻辑：解析 planner 输出、判定「继续拆 / 当叶子」、建节点、
// 状态上卷、叶子展开、旧格式迁移，以及可注入 spawn 的递归拆解入口 planTree。
// 刻意不 import 任何 DSH 包，方便用脚本化的假 planner 做单元测试。
//
// 节点契约（面板/状态里会原样出现）：
//   { id, title, goal, verify, leaf, status, children[], increments[], deps[] }
// - root = 整体任务，root.children 就是 state.phases（旧面板靠它渲染）；
// - increments 由子树派生（该节点下所有叶子），面板不用改也能显示；
// - 只有 leaf=true 的节点执行闭环，分支节点只负责聚合子节点状态。

export const DEFAULT_VERIFY =
  "给出可核对证据：列出可复核的命令输出 / 文件路径 / 关键断言，并说明如何复核";

// ===================== B2 / B5：契约可执行性判定 =====================
// 占位符：goal/verify 是省略号、空串、「占位 / 占位符 / 待定 / TODO / N/A」等
// 没有信息量的内容。规划输出被判定为占位时视为「契约不足」，不能直接执行。
const PLACEHOLDER_VALUES =
  /^(?:\.+|…+|·+|一句话目标|可执行的验收方式|完成|做好|todo|tbd|n\/a|na|占位|占位符|placeholder|待定|未知|xxx+|\?+|？+|-+|—+|_+)$/i;

export function isPlaceholderText(s) {
  var t = String(s == null ? "" : s).trim().replace(/\s+/g, " ");
  if (!t) return true;
  if (/^[.\u2026·…\s\-—_]+$/.test(t)) return true;
  return PLACEHOLDER_VALUES.test(t);
}

// 「可执行命令或可核对产物迹象」：命令名 / 反引号命令 / 退出码 / 断言 / 文件路径 /
// 常见产物扩展名 / 管道重定向。命中任意一项即认为契约可核对。
const EXEC_HINT_RE =
  /(?:^|[\s`])(?:node|npm|pnpm|yarn|npx|deno|bun|pytest|python\d?|pip|go|cargo|make|git|curl|wget|bash|sh|tsc|eslint|vitest|jest|mocha|dotnet|java|mvn|gradle)\b|`[^`]+`|exit\s*(?:code|码)?\s*[:=]?\s*-?\d|退出码|断言|命令|文件|路径|产物|目录|截图|清单|记录|链接|来源|\.(?:js|mjs|cjs|jsx|ts|tsx|json|md|py|sh|txt|html|css|yml|yaml|toml|xml|csv|sql)\b|[|&>]/i;

export function hasExecutableHint(text) {
  var s = String(text == null ? "" : text).trim();
  if (s.length < 2) return false;
  return EXEC_HINT_RE.test(s);
}

// 深度到限时把当前节点当叶子：如果 goal/verify 还是占位、或 verify 看不出
// 可执行命令 / 可核对产物，标 weakContract（只记 warning，不改变执行）。
export function isWeakContractLeaf(goal, verify) {
  if (isPlaceholderText(goal)) return true;
  if (isPlaceholderText(verify)) return true;
  if (!hasExecutableHint(verify)) return true;
  return false;
}

const CHILD_KEYS = ["children", "subtasks", "subgoals", "items", "increments", "phases", "steps"];
const GOAL_KEYS = ["goal", "objective", "task", "summary", "title"];
const TITLE_KEYS = ["title", "goal", "objective", "task", "summary"];
const VERIFY_KEYS = ["verify", "accept", "acceptance", "check", "verification", "criteria", "validation"];

function str(v) {
  if (v == null) return "";
  return typeof v === "string" ? v.trim() : String(v).trim();
}

function toNum(v, dflt) {
  var n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : dflt;
}

function pickField(obj, keys) {
  if (!obj || typeof obj !== "object") return "";
  for (var i = 0; i < keys.length; i++) {
    var v = obj[keys[i]];
    if (v == null || v === "") continue;
    if (Array.isArray(v) || typeof v === "object") continue;
    return v;
  }
  return "";
}

// 从文本中截出一段括号配平、且引号/转义正确的 JSON。
function balancedSlice(text, start) {
  var open = text[start];
  var close = open === "{" ? "}" : "]";
  var depth = 0;
  var inStr = false;
  var esc = false;
  for (var i = start; i < text.length; i++) {
    var ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function extractJsonValue(text) {
  try {
    return JSON.parse(text);
  } catch (_) {
    /* 文本里可能夹着解释，继续找 */
  }
  for (var i = 0; i < text.length; i++) {
    var ch = text[i];
    if (ch !== "{" && ch !== "[") continue;
    var slice = balancedSlice(text, i);
    if (!slice) continue;
    try {
      return JSON.parse(slice);
    } catch (_) {
      /* 换下一个候选起点 */
    }
  }
  return null;
}

function readLeafFlag(obj) {
  if (!obj || typeof obj !== "object") return undefined;
  var keys = ["leaf", "isLeaf", "is_leaf", "isAtomic", "atomic"];
  for (var i = 0; i < keys.length; i++) {
    if (typeof obj[keys[i]] === "boolean") return obj[keys[i]];
  }
  var splitKeys = ["splittable", "canSplit", "can_split"];
  for (var j = 0; j < splitKeys.length; j++) {
    if (typeof obj[splitKeys[j]] === "boolean") return !obj[splitKeys[j]];
  }
  return undefined;
}

function findChildren(obj) {
  if (!obj || typeof obj !== "object") return null;
  for (var i = 0; i < CHILD_KEYS.length; i++) {
    var v = obj[CHILD_KEYS[i]];
    if (Array.isArray(v) && v.length) return v;
  }
  return null;
}

function normalizeChild(raw) {
  if (raw == null) return null;
  if (typeof raw === "string") {
    var s = raw.trim();
    if (!s) return null;
    return { title: s, goal: s, verify: "", leaf: true, deps: [] };
  }
  if (typeof raw !== "object") return null;
  var goal = str(pickField(raw, GOAL_KEYS));
  var title = str(pickField(raw, TITLE_KEYS));
  var verify = str(pickField(raw, VERIFY_KEYS));
  var kids = findChildren(raw);
  var flag = readLeafFlag(raw);
  var leaf = flag === undefined ? (kids ? false : true) : flag;
  if (kids) leaf = false;
  if (!goal && !title && !verify) return null;
  return {
    title: title || goal,
    goal: goal || title,
    verify: verify,
    leaf: leaf,
    deps: Array.isArray(raw.deps) ? raw.deps.slice() : [],
  };
}

function normalizePlanValue(value) {
  if (Array.isArray(value)) {
    var list = value.map(normalizeChild).filter(Boolean);
    if (!list.length) return null;
    return { leaf: false, children: list };
  }
  if (!value || typeof value !== "object") return null;
  var flag = readLeafFlag(value);
  var kids = findChildren(value);
  var goal = str(pickField(value, GOAL_KEYS));
  var title = str(pickField(value, TITLE_KEYS));
  var verify = str(pickField(value, VERIFY_KEYS));

  if (flag === true) {
    if (!goal && !title && !verify) return null;
    return { leaf: true, goal: goal || title, verify: verify };
  }
  if (kids) {
    var children = kids.map(normalizeChild).filter(Boolean);
    if (children.length) return { leaf: false, children: children };
    // 空数组：没有可拆的子项，按叶子处理
  }
  if (flag === false && !kids) return { leaf: false, children: [] };
  if (!goal && !title && !verify) return null;
  return { leaf: true, goal: goal || title, verify: verify };
}

/**
 * 解析 planner 的一次输出（带失败原因）。容错处理同 parseNodePlan，但失败时
 * 不返回裸 null，而是 {ok:false, reason:'parse-error', detail} —— 宿主据此记
 * warning + planner step，面板标记「解析失败降级」，不再静默当合法叶子。
 *
 * @returns {{ok:true, reason:null, plan:object, raw:string}
 *          |{ok:false, reason:'parse-error', detail:string, plan:null, raw:string}}
 */
export function parseNodePlanResult(text) {
  var raw = String(text == null ? "" : text).trim();
  if (!raw) {
    return { ok: false, reason: "parse-error", detail: "empty-output", plan: null, raw: "" };
  }
  var fenced = raw.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenced && fenced[1] && fenced[1].trim()) raw = fenced[1].trim();
  var value = extractJsonValue(raw);
  if (value == null) {
    return { ok: false, reason: "parse-error", detail: "no-json", plan: null, raw: raw };
  }
  var plan = normalizePlanValue(value);
  if (!plan) {
    return { ok: false, reason: "parse-error", detail: "invalid-shape", plan: null, raw: raw };
  }
  return { ok: true, reason: null, plan: plan, raw: raw };
}

/**
 * 解析 planner 的一次输出。容错处理：
 * - ```json 代码围栏、JSON 前后夹解释文字；
 * - 根是数组（旧式增量清单）→ 当作 children；
 * - 字段别名：goal/objective/task/title、verify/accept/acceptance/check…、
 *   leaf/isLeaf/atomic/splittable、children/subtasks/items/increments…
 *
 * 失败时返回 null；需要失败原因用 parseNodePlanResult。
 *
 * @returns {{leaf:true,goal:string,verify:string}|{leaf:false,children:Array}|null}
 */
export function parseNodePlan(text) {
  return parseNodePlanResult(text).plan;
}

/**
 * 判定这个节点是继续拆还是当叶子。
 * 规划深度或规划调用数到限时一律当叶子（用当前 goal/verify，缺 verify 后续补默认）。
 */
export function decideNode(node, parsed, ctx) {
  var c = ctx || {};
  var depth = toNum(c.depth, 0);
  var maxDepth = toNum(c.maxDepth, Infinity);
  var planCalls = toNum(c.planCalls, 0);
  var planBudget = toNum(c.planBudget, Infinity);
  if (!parsed || parsed.leaf !== false) return { kind: "leaf" };
  if (!Array.isArray(parsed.children) || parsed.children.length === 0) return { kind: "leaf" };
  if (depth >= maxDepth) return { kind: "leaf" };
  if (planCalls >= planBudget) return { kind: "leaf" };
  return { kind: "split" };
}

function childId(parent, index) {
  var pid = str(parent && parent.id) || "root";
  if (pid === "root") return "P" + index;
  return pid + "." + index;
}

function makeNode(fields) {
  return {
    id: str(fields.id),
    title: str(fields.title),
    goal: str(fields.goal),
    verify: str(fields.verify),
    leaf: !!fields.leaf,
    overCap: !!fields.overCap,
    // B2 / B5 诊断标记：随树落库，续跑 / 面板都能看到叶子为什么被降级或标契约不足。
    degraded: str(fields.degraded),
    weakContract: !!fields.weakContract,
    contractGap: !!fields.contractGap,
    status: str(fields.status) || "pending",
    children: Array.isArray(fields.children) ? fields.children : [],
    increments: Array.isArray(fields.increments) ? fields.increments : [],
    deps: Array.isArray(fields.deps) ? fields.deps.slice() : [],
  };
}

/**
 * 把 parsed.children 变成节点数组。id 用路径式（P1、P1.1…）：
 * root 的子节点是 P1…，其余父节点的子节点是 <父 id>.<序号>。
 * 叶子缺 verify 时补默认验收；不截断数量。
 */
export function buildChildren(parent, kids) {
  var p = parent || { id: "root", children: [] };
  var offset = Array.isArray(p.children) ? p.children.length : 0;
  var list = Array.isArray(kids) ? kids : [];
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var spec = list[i];
    if (spec == null) continue;
    if (typeof spec !== "object") spec = { goal: String(spec), title: String(spec), leaf: true };
    var leaf = spec.leaf === true;
    var verify = str(spec.verify);
    if (leaf && !verify) verify = DEFAULT_VERIFY;
    out.push(
      makeNode({
        id: childId(p, offset + i + 1),
        title: str(spec.title) || str(spec.goal) || "节点 " + (offset + i + 1),
        goal: str(spec.goal) || str(spec.title),
        verify: verify,
        leaf: leaf,
        // overCap 只由 planTree/宿主按预算计算，planner 输出不能注入。
        overCap: false,
        status: spec.status,
        deps: spec.deps,
      })
    );
  }
  return out;
}

/**
 * 按 id 找节点（深度优先）。用于 plan gate 重拆时定位契约不足的叶子。
 */
export function findNodeById(root, id) {
  var target = null;
  (function walk(n) {
    if (!n || target) return;
    if (str(n.id) === str(id)) {
      target = n;
      return;
    }
    (n.children || []).forEach(walk);
  })(root);
  return target;
}

/**
 * 把一棵子树接到 parent 上（plan gate 重拆成功时用）：parent 从叶子变成分支，
 * 子树 id 递归重写成 <parent.id>.<序号>，保证全树 id 唯一、面板路径式展示。
 * 叶子的缺省 verify 在这里补齐；状态保持 pending（重拆出的叶子从没执行过）。
 */
export function graftChildren(parent, kids) {
  var p = parent || { id: "root", children: [] };
  var list = Array.isArray(kids) ? kids : [];
  function relabel(node, newId) {
    node.id = newId;
    var children = node.children || [];
    if (node.leaf || !children.length) {
      node.leaf = true;
      node.children = [];
      if (!node.goal) node.goal = node.title || "";
      if (!node.verify) node.verify = DEFAULT_VERIFY;
    }
    children.forEach(function (kid, i) {
      relabel(kid, newId + "." + (i + 1));
    });
    return node;
  }
  p.leaf = false;
  p.overCap = false;
  p.degraded = "";
  p.weakContract = false;
  p.contractGap = false;
  p.increments = [];
  p.children = list.map(function (kid, i) {
    return relabel(kid, str(p.id) + "." + (i + 1));
  });
  return p.children;
}

/**
 * 状态上卷：子节点全 done → done；全失败 → fail；其余（部分完成/未完成）→ partial。
 */
export function rollup(node) {
  var kids = (node && node.children) || [];
  if (!kids.length) {
    if (node && node.status === "done") return "done";
    if (node && node.status === "fail") return "fail";
    return "partial";
  }
  var done = 0;
  var fail = 0;
  for (var i = 0; i < kids.length; i++) {
    if (kids[i].status === "done") done++;
    else if (kids[i].status === "fail") fail++;
  }
  if (done === kids.length) return "done";
  if (fail === kids.length) return "fail";
  return "partial";
}

/**
 * 该节点下所有叶子（深度优先、按执行顺序）。叶子节点返回自身。
 */
export function flattenLeaves(node) {
  var out = [];
  function walk(n) {
    if (!n) return;
    var kids = n.children || [];
    if (n.leaf || !kids.length) {
      out.push(n);
      return;
    }
    for (var i = 0; i < kids.length; i++) walk(kids[i]);
  }
  walk(node);
  return out;
}

/** 长 id 列表的预览：前 limit 个 + 「共 N 个」，避免 step/warning 撑大 state。 */
export function previewIds(ids, limit) {
  var list = (ids || []).map(function (x) { return String(x); });
  var n = typeof limit === "number" && limit > 0 ? limit : 10;
  var shown = list.slice(0, n);
  return {
    shown: shown,
    total: list.length,
    text: shown.join("、") + (list.length > n ? " 共 " + list.length + " 个" : ""),
  };
}

/**
 * 执行预算耗尽时，把 pending 叶子拆成「非超限（本次预算真正欠下的）」和
 * 「overCap（本轮本来就不执行，已有 leaf-cap-skipped 告警）」两类，避免重复计数。
 */
export function budgetPendingSummary(root) {
  var pending = flattenLeaves(root).filter(function (leaf) {
    return leaf.status === "pending";
  });
  var overCap = pending.filter(function (leaf) { return !!leaf.overCap; });
  return { pending: pending.length - overCap.length, overCap: overCap.length, total: pending.length };
}

/**
 * 派生 increments（该节点下所有叶子），给面板用。原地刷新整棵子树。
 * 叶子本身不重复出现在自己的 increments 里：叶子返回 []，由
 * panelPhasesFromTree 给面板视图生成一个独立 id 的子项。
 */
export function refreshTree(node) {
  if (!node) return node;
  var kids = node.children || [];
  for (var i = 0; i < kids.length; i++) refreshTree(kids[i]);
  node.increments =
    node.leaf || !kids.length
      ? []
      : flattenLeaves(node).map(function (leaf) {
          return {
            id: leaf.id,
            nodeId: leaf.id,
            goal: leaf.goal,
            verify: leaf.verify,
            status: leaf.status,
            leaf: true,
            degraded: leaf.degraded || "",
            weakContract: !!leaf.weakContract,
            contractGap: !!leaf.contractGap,
          };
        });
  return node;
}

/**
 * 面板视图：state.phases 用这个生成，不直接复用树节点。
 * 顶层叶子阶段在面板里有两个展示层（阶段行 + 一个增量行），所以给它的
 * increments 生成一个独立 id（<id>-A1，带 nodeId 指回叶子），避免面板把
 * 同一个 id 渲染两遍；分支阶段仍然展开成它下面的所有叶子。
 */
export function panelPhasesFromTree(root) {
  var phases = (root && root.children) || [];
  return phases.map(function (phase) {
    var kids = phase.children || [];
    var leaf = !!phase.leaf || !kids.length;
    var view = makeNode({
      id: phase.id,
      title: phase.title,
      goal: phase.goal,
      verify: phase.verify,
      leaf: leaf,
      overCap: phase.overCap,
      degraded: phase.degraded,
      weakContract: phase.weakContract,
      contractGap: phase.contractGap,
      status: phase.status,
      deps: phase.deps,
      children: kids,
    });
    if (leaf) {
      view.increments = [
        {
          id: phase.id + "-A1",
          nodeId: phase.id,
          goal: phase.goal,
          verify: phase.verify,
          status: phase.status,
          overCap: !!phase.overCap,
          degraded: phase.degraded || "",
          weakContract: !!phase.weakContract,
          contractGap: !!phase.contractGap,
          leaf: true,
        },
      ];
    } else {
      view.increments = flattenLeaves(phase).map(function (leafNode) {
        return {
          id: leafNode.id,
          nodeId: leafNode.id,
          goal: leafNode.goal,
          verify: leafNode.verify,
          status: leafNode.status,
          overCap: !!leafNode.overCap,
          degraded: leafNode.degraded || "",
          weakContract: !!leafNode.weakContract,
          contractGap: !!leafNode.contractGap,
          leaf: true,
        };
      });
    }
    return view;
  });
}

function normalizeOne(node, fallbackId) {
  if (!node || typeof node !== "object") return null;
  var id = str(node.id) || fallbackId;
  if (!id) return null;
  var kidsIn = Array.isArray(node.children) ? node.children : null;
  var incs = Array.isArray(node.increments) ? node.increments : [];
  var base = makeNode({
    id: id,
    title: str(node.title) || str(node.goal) || id,
    goal: str(node.goal) || str(node.title),
    verify: str(node.verify),
    leaf: !!node.leaf,
    overCap: node.overCap,
    degraded: node.degraded,
    weakContract: node.weakContract,
    contractGap: node.contractGap,
    status: node.status,
    deps: node.deps,
  });

  if (kidsIn && kidsIn.length) {
    base.children = kidsIn.map(function (c, i) {
      return normalizeOne(c, id + "." + (i + 1));
    }).filter(Boolean);
    base.leaf = false;
    base.status = rollup(base);
    return base;
  }

  // 旧格式：phase.increments → 叶子 children（保留旧 id，续跑时能对上）
  if (node.leaf !== true && incs.length) {
    base.children = incs.map(function (x, i) {
      var inc = x && typeof x === "object" ? x : { goal: x };
      var cid = str(inc.id) || id + "-A" + (i + 1);
      var goal = str(inc.goal) || str(inc.title) || cid;
      return makeNode({
        id: cid,
        title: str(inc.title) || goal,
        goal: goal,
        verify: str(inc.verify) || DEFAULT_VERIFY,
        leaf: true,
        status: inc.status,
        deps: inc.deps,
      });
    });
    base.leaf = false;
    base.status = rollup(base);
    return base;
  }

  base.leaf = true;
  if (!base.verify) base.verify = DEFAULT_VERIFY;
  if (!base.goal) base.goal = base.title;
  return base;
}

/**
 * 旧 run / 旧节点迁移成递归树。传入 run（有 phases[]）返回 root；
 * 传入节点返回规范化后的节点副本。对已是新格式的树可重复调用（幂等）。
 */
export function normalizeNode(input) {
  if (!input || typeof input !== "object") return input;
  var root;
  if (Array.isArray(input.phases)) {
    root = makeNode({
      id: "root",
      title: str(input.task) || "任务",
      goal: str(input.task) || "任务",
      verify: str(input.acceptance),
      leaf: false,
      status: "pending",
    });
    root.children = input.phases.map(function (p, i) {
      return normalizeOne(p, "P" + (i + 1));
    }).filter(Boolean);
  } else {
    root = normalizeOne(input, "root");
  }
  if (!root) return root;
  refreshTree(root);
  return root;
}

function defaultPrompt(node, depth, info, task, type, acceptance, verifyHint) {
  return [
    "你是 AutoHarness 的递归 planner。判断当前节点是否已经小到可以一次执行 + 验收；能拆就拆。",
    "",
    "【整体任务】" + String(task || "").slice(0, 1500),
    "【类型】" + type,
    "【整体验收】" + String(acceptance || "（未给出，按需求合理推断）").slice(0, 600),
    "【类型适配】" + (verifyHint || ""),
    "",
    "【当前节点】" + node.title,
    "【目标】" + node.goal,
    "【节点验收】" + (node.verify || "（未给出）"),
    "【当前深度】" + depth + " / " + info.maxDepth,
    "",
    "【拆解规则】",
    "1. 只输出一个 JSON 对象；不要解释、不要 Markdown 代码围栏。",
    "2. 二选一：",
    '   - 已经可以直接执行并验证：{"leaf": true, "goal": "一句话目标", "verify": "可执行的验收方式"}',
    '   - 还需要拆：{"leaf": false, "children": [{"title": "子项标题", "goal": "子项目标", "verify": "子项验收", "leaf": true}, ...]}',
    "3. 子项 leaf:true 表示它已是可执行叶子，不会再拆；leaf:false 表示还需要继续拆。",
    "4. 每个 verify 必须可执行/可核对（命令、断言、文件检查点、证据清单），禁止『完成 XX』『做好 XX』。",
    "5. 按依赖顺序排列；数量按实际需要，不要为凑数硬拆，也不要该拆不拆。",
    "6. 子项合起来要覆盖当前节点的目标，不要重复父节点目标。",
  ].join("\n");
}

/**
 * 递归拆解入口（注入 spawn，可测试）。
 *
 * @param {object} opts
 * @param {string} opts.task 整体任务
 * @param {string} [opts.type]
 * @param {string} [opts.acceptance]
 * @param {(role:string, prompt:string)=>Promise<string>} opts.spawn 注入的规划器调用
 * @param {number} [opts.maxDepth=5]
 * @param {number} [opts.planBudget=36]
 * @param {number} [opts.maxLeaves] 执行预算估算的叶子上限；达到后停止下钻，
 *        超出的叶子保留为 pending 并触发 leafcap 事件（不静默丢弃）
 * @param {(node:object, depth:number, info:object)=>string} [opts.promptFor] 自定义 planner prompt
 * @param {(event:object)=>void} [opts.onStep] 拆解事件（call/split/leaf/limit/leafcap/warning/wrap，均带 root）
 * @returns {Promise<object>} root 节点；root.children 非空
 */
export async function planTree(opts) {
  var o = opts || {};
  if (typeof o.spawn !== "function") throw new Error("planTree 需要注入 spawn(role, prompt)");
  var task = str(o.task) || "任务";
  var acceptance = str(o.acceptance);
  var type = str(o.type) || "code";
  var maxDepth = toNum(o.maxDepth, 5);
  var planBudget = toNum(o.planBudget, 36);
  var maxLeaves = toNum(o.maxLeaves, Infinity);
  var notify = typeof o.onStep === "function" ? o.onStep : function () {};
  var planCalls = 0;
  var leafCount = 0;

  var root = makeNode({
    id: "root",
    title: task,
    goal: task,
    verify: acceptance,
    leaf: false,
    status: "pending",
  });

  function emit(ev) {
    ev.root = root;
    notify(ev);
  }

  function addLeaf(node) {
    leafCount++;
    if (leafCount > maxLeaves) {
      // 超出估算容量：保留节点，标 pending + overCap；本轮不执行，resume 时重新给预算。
      node.status = "pending";
      node.overCap = true;
    } else {
      node.overCap = false;
    }
  }

  function makeLeaf(node, parsed, limitReason) {
    node.leaf = true;
    node.children = [];
    node.increments = [];
    if (parsed && parsed.leaf === true) {
      if (parsed.goal) node.goal = parsed.goal;
      if (parsed.verify) node.verify = parsed.verify;
    }
    // B5：深度到限被迫当叶子时，用「原始 goal/verify」判断契约是否可执行；
    // 补 DEFAULT_VERIFY 之后的文本不能反过来证明契约充分。
    var rawGoal = node.goal;
    var rawVerify = node.verify;
    node.degraded = "";
    if (limitReason === "max-depth") {
      node.weakContract = isWeakContractLeaf(rawGoal, rawVerify);
    } else {
      node.weakContract = false;
    }
    if (!node.goal) node.goal = node.title || task;
    if (!node.verify) node.verify = DEFAULT_VERIFY;
    addLeaf(node);
  }

  async function grow(node, depth) {
    if (depth >= maxDepth) {
      makeLeaf(node, null, "max-depth");
      emit({ event: "limit", node: node, depth: depth, reason: "max-depth" });
      if (node.weakContract) {
        emit({
          event: "weak-contract",
          node: node,
          depth: depth,
          reason: "depth-leaf-weak",
          goal: node.goal,
          verify: node.verify,
        });
      }
      return;
    }
    if (planCalls >= planBudget) {
      makeLeaf(node, null, "plan-budget");
      emit({ event: "limit", node: node, depth: depth, reason: "plan-budget" });
      return;
    }
    if (leafCount >= maxLeaves) {
      // 叶子数已到执行预算估算上限：停止下钻，当前节点按叶子保留。
      makeLeaf(node, null, "max-leaves");
      emit({ event: "limit", node: node, depth: depth, reason: "max-leaves" });
      return;
    }
    planCalls++;
    var info = { planCalls: planCalls, planBudget: planBudget, maxDepth: maxDepth, depth: depth, maxLeaves: maxLeaves };
    emit({ event: "call", node: node, depth: depth, planCalls: planCalls });
    var prompt =
      typeof o.promptFor === "function"
        ? o.promptFor(node, depth, info)
        : defaultPrompt(node, depth, info, task, type, acceptance, o.verifyHint);
    var text = await o.spawn("planner", prompt);
    // B2：解析失败不再静默当叶子 —— 返回 reason:'parse-error'，宿主记 warning +
    // planner step；节点仍降级为叶子（保证计划树非空），但带 degraded 标记，
    // plan gate 会把它视为契约不足（run 最多 partial）。
    var parseResult = parseNodePlanResult(text);
    var parsed = parseResult.plan;
    if (!parsed) {
      makeLeaf(node, null);
      node.degraded = "parse-error";
      emit({
        event: "parse-error",
        node: node,
        depth: depth,
        reason: "parse-error",
        detail: parseResult.detail,
      });
      return;
    }
    // 传给 decideNode 的是「本次调用之前」的规划调用数：
    // 预算内的最后一次 planner 输出仍然采用，不被自己的调用数反超。
    var decision = decideNode(node, parsed, {
      depth: depth,
      maxDepth: maxDepth,
      planCalls: Math.max(0, planCalls - 1),
      planBudget: planBudget,
    });
    if (decision.kind === "leaf") {
      makeLeaf(node, parsed);
      emit({ event: "leaf", node: node, depth: depth, planCalls: planCalls });
      return;
    }
    var kids = buildChildren(node, parsed.children);
    node.children = kids;
    node.leaf = false;
    emit({ event: "split", node: node, depth: depth, count: kids.length, planCalls: planCalls });
    if (kids.length > 8) emit({ event: "warning", node: node, count: kids.length });
    for (var i = 0; i < kids.length; i++) {
      var kid = kids[i];
      if (kid.leaf) {
        makeLeaf(kid, null);
        continue;
      }
      await grow(kid, depth + 1);
    }
  }

  await grow(root, 0);

  // root 永远是容器：planner 把整个任务判成叶子时，包一层单叶子阶段，
  // 保持 state.phases 非空、面板有东西可显示。
  if (root.leaf || !root.children.length) {
    var goal = root.goal || task;
    var verify = root.verify || acceptance || DEFAULT_VERIFY;
    root.leaf = false;
    root.status = "pending";
    root.children = [
      makeNode({
        id: "P1",
        title: task,
        goal: goal,
        verify: verify,
        leaf: true,
        status: "pending",
        // 解析失败降级 / 弱契约的标记要跟着包装后的叶子走，否则面板与 plan gate 看不到。
        degraded: root.degraded,
        weakContract: root.weakContract,
        overCap: root.overCap,
      }),
    ];
    emit({ event: "wrap", node: root, depth: 0, degraded: root.degraded || "" });
  }

  if (leafCount > maxLeaves) {
    emit({
      event: "leafcap",
      node: root,
      leafCount: leafCount,
      maxLeaves: maxLeaves,
      extra: leafCount - maxLeaves,
    });
  }

  // 给宿主按「剩余预算 / 2」重新计算最终叶子上限用。
  root.planCalls = planCalls;
  refreshTree(root);
  return root;
}
