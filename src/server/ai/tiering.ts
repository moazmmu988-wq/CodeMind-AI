// Per-task model choice: the cheapest model that fits, "pro" only when the user asks for deep work.
export type Tier = "lite" | "standard" | "pro";
export type Step = "review" | "tests" | "fix";
export interface Models { lite: string; standard: string; pro: string }

export function tierFor(step: Step, o: { deep: boolean; contextChars: number }): Tier {
  if (step === "tests") return "lite";
  if (step === "fix") return o.deep ? "pro" : "standard";
  return o.contextChars < 2000 ? "lite" : "standard"; // review of a tiny project does not need the bigger model
}
/**
 * Models to try in order. By default exactly one: the pinned model for the tier, no silent substitution.
 * Only when fallback is switched on explicitly and pro differs from standard may pro fall back to standard.
 */
export function modelsFor(tier: Tier, m: Models, allowFallback = false): string[] {
  return allowFallback && tier === "pro" && m.pro !== m.standard ? [m.pro, m.standard] : [m[tier]];
}
