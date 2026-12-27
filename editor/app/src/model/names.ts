// Command and event names as people type them. The robot binds a command by its exact name, so "Intake" or "intkae" beside
// "intake" would be a second command with nothing bound to it.

/** What a name is compared by: "Intake", "in take" and "in_take" are all one name. */
const key = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, "");

/** "intakeDown2" as intake, down, 2. */
const words = (name: string) => (name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? []).map((w) => w.toLowerCase());

/** How many letters are missing, extra, wrong, or swapped with the next one. */
function edits(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2]![j - 2]! + 1 : Infinity;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), swap);
    }
  }
  return d[a.length]![b.length]!;
}

/** Names meant to differ by a number or a letter: shoot and shoot2, closeA and closeB. */
function numbered(a: string, b: string): boolean {
  if (a.replace(/\D+/g, " ").trim() !== b.replace(/\D+/g, " ").trim()) return true;
  const [x, y] = [words(a), words(b)];
  return x.length === y.length && x.some((w, i) => w !== y[i] && w.length === 1 && y[i]!.length === 1);
}

/** The name to use, or the one it is likely a misspelling of, to ask about. */
export type NameMatch = { readonly use: string } | { readonly ask: string };

/**
 * A typed name against the project's others. One that differs only in capitals, spaces, _ or - is the one there is. One
 * a letter off (two, from 6 letters) is asked about. `current` is the name being changed, which is never suggested back.
 */
export function matchName(names: readonly string[], typed: string, current?: string): NameMatch {
  const name = typed.trim().replace(/\s+/g, " ");
  if (names.includes(name)) return { use: name };
  const k = key(name);
  const same = names.find((n) => key(n) === k);
  if (same !== undefined) return { use: same };
  const near = names
    .filter((n) => n !== current && Math.min(k.length, key(n).length) >= 4 && !numbered(n, name))
    .map((n) => ({ n, off: edits(k, key(n)), allowed: Math.max(k.length, key(n).length) >= 6 ? 2 : 1 }))
    .filter((c) => c.off <= c.allowed)
    .sort((a, b) => a.off - b.off)[0];
  return near ? { ask: near.n } : { use: name };
}
