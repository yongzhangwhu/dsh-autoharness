// judgeVerdict 回归测试。
//
// 背景：旧实现用全文正则扫退出码（`exit 1`），verifier 做负向测试（删文件 → 预期失败
// → exit 1）时会把已经 PASS 的增量一票否决成 FAIL。这里锁定正确口径：
//   - VERDICT 行决定结论；
//   - 只有单独声明的 MAIN_EXIT（主验证命令退出码）能改判；
//   - 反例/负向测试的 exit 1 只写进理由，不影响判定。

import assert from "node:assert/strict";
import { judgeVerdict } from "../index.js";

const cases = [
  {
    name: "PASS + 负向测试 exit 1 不再误判（回归）",
    text: [
      "VERDICT: PASS",
      "- 真实执行 python crawler/check_release.py → 6/6 全部通过，MAIN_EXIT: 0",
      "- 负向测试：删除 privacy.wxml 后脚本 exit 1（预期失败，符合预期）",
      "- 负向测试：把路由改坏后脚本 exit 2（预期失败，符合预期）",
    ].join("\n"),
    type: "code",
    want: true,
  },
  {
    name: "PASS 但 MAIN_EXIT 非零 → FAIL",
    text: "VERDICT: PASS\n- 6/6\nMAIN_EXIT: 2",
    type: "code",
    want: false,
  },
  {
    name: "PASS + 「主命令 exit code」非零 → FAIL",
    text: "VERDICT: PASS\n主命令 exit code: 1",
    type: "code",
    want: false,
  },
  {
    name: "FAIL 即使负向测试 exit 1 → 仍 FAIL",
    text: "VERDICT: FAIL\n反例 exit 1；正向命令 exit code: 0",
    type: "code",
    want: false,
  },
  {
    name: "PASS 无 MAIN_EXIT → PASS",
    text: "VERDICT: PASS\n- 文件齐全、路由一致",
    type: "code",
    want: true,
  },
  {
    name: "非 code 类型不读退出码",
    text: "结论：PASS\n备注：旧接口 exit 1",
    type: "doc",
    want: true,
  },
  {
    name: "无 VERDICT 时按末段关键词兜底（通过）",
    text: "检查完成，全部通过",
    type: "code",
    want: true,
  },
  {
    name: "无 VERDICT 时按末段关键词兜底（不通过）",
    text: "检查完成，有一项不通过",
    type: "code",
    want: false,
  },
  {
    name: "空文本 → FAIL",
    text: "",
    type: "code",
    want: false,
  },
  {
    name: "首行 VERDICT: FAIL 优先于后文的 PASS",
    text: "VERDICT: FAIL\n后面写 PASS 不算数",
    type: "code",
    want: false,
  },
  {
    name: "小写/全角冒号也认",
    text: "verdict：PASS",
    type: "code",
    want: true,
  },
];

let failed = 0;
for (const c of cases) {
  const got = judgeVerdict(c.text, c.type);
  const ok = got === c.want;
  console.log(`${ok ? "PASS" : "FAIL"}  ${c.name}  (want=${c.want} got=${got})`);
  if (!ok) failed++;
}

assert.equal(failed, 0, `${failed} 个 verdict 用例失败`);
console.log(`\n全部 ${cases.length} 个 verdict 用例通过`);
