/**
 * What gh prints when the merge check asks which checks a base requires (`REQUIRED_READS` in
 * `src/workflow/merge-check.ts`): the rulesets' rules hold `names`, classic protection holds none.
 * Undefined when `args` asks something else, so a fake gh can go on to its other answers.
 */
export function requiredAnswer(args: string[], names: string[] = ["ci"]): string | undefined {
  const path = args[0] === "api" ? (args[1] ?? "") : "";
  if (path.includes("/rules/branches/")) return JSON.stringify([2, names]);
  return path.includes("/branches/") ? "[1,[]]" : undefined;
}
