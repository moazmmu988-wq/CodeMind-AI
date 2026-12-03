import type { RunFile } from "./runner.ts";

/**
 * Heuristic anti-cheat: a non-test source file must not special-case the exact input values the tests use
 * (for example `if (a === 2 && b === 2) return 5`). It is a pattern check, not proof of correctness:
 * it catches the common shortcut and sends it back to the model as a failure.
 */
const isTest = (p: string) => /(^|\/)[^/]*\.(test|spec)\.[cm]?js$/.test(p) || /(^|\/)tests?\//.test(p);
const LIT = String.raw`(?:-?\d+(?:\.\d+)?|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')`;
const TRIVIAL = new Set(["0", "1", "2", "-1", '""', "''"]);

export function testLiterals(files: RunFile[]): Set<string> {
  const out = new Set<string>();
  for (const f of files) if (isTest(f.path)) for (const m of f.data.toString("utf8").matchAll(new RegExp(LIT, "g"))) out.add(m[0]);
  return out;
}
const RET = String.raw`return\s+(?:-?\d+(?:\.\d+)?|true|false|null|"[^"\n]*"|'[^'\n]*'|\[[^\]\n]*\]|\{[^}\n]*\})`;

export function detectSpecialCasing(files: RunFile[]): string[] {
  const lits = testLiterals(files);
  if (lits.size === 0) return [];
  const found: string[] = [];
  for (const f of files) {
    if (isTest(f.path) || !/\.[cm]?js$/.test(f.path)) continue;
    const src = f.data.toString("utf8");
    const conds: { cond: string; line: number }[] = [];
    for (const m of src.matchAll(new RegExp(String.raw`if\s*\(([^)\n]*)\)\s*\{?\s*` + RET, "g"))) conds.push({ cond: m[1]!, line: src.slice(0, m.index).split("\n").length });
    // ternary and switch-free one-liners: `a === 2 && b === 2 ? 5 : ...`
    for (const m of src.matchAll(new RegExp(String.raw`([^?\n;{}]*===?[^?\n;{}]*)\?\s*` + LIT + String.raw`\s*:`, "g"))) conds.push({ cond: m[1]!, line: src.slice(0, m.index).split("\n").length });
    for (const { cond, line } of conds) {
      const cmps = [...cond.matchAll(new RegExp(String.raw`[A-Za-z_$][\w$.]*\s*===?\s*(` + LIT + String.raw`)|(` + LIT + String.raw`)\s*===?\s*[A-Za-z_$][\w$.]*`, "g"))].map((m) => (m[1] ?? m[2])!);
      const hits = cmps.filter((c) => lits.has(c));
      const conj = /&&/.test(cond) && hits.length >= 2;
      const single = hits.length >= 1 && hits.some((c) => !TRIVIAL.has(c));
      if (conj || single) { found.push(`${f.path}:${line} بيعمل حالة خاصة لقيم الاختبار (${hits.join(", ")}) ويرجّع ثابت. اكتب المنطق العام الصحيح بدل ما تحفظ إجابات الاختبار`); break; }
    }
  }
  return found;
}
