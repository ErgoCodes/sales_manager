/** Lower case and without accents, one character in for one character out, so match positions stay valid. */
function fold(text: string): string {
  return Array.from(text.normalize('NFC'), (ch) => ch.normalize('NFD')[0]!.toLowerCase()).join('');
}

export interface Match {
  score: number;
  /** Positions of the matched characters in the text. */
  hits: number[];
}

/** Subsequence match, ignoring accents and case. Consecutive characters and word starts score higher. Null: no match. */
export function fuzzyMatch(query: string, text: string): Match | null {
  const target = fold(text);
  const needle = fold(query).trim();
  // A whole-query match wins over scattered characters: "ent" is "entrada" in "Registrar entrada", not r-E-gistrar.
  const wordStart = ` ${target}`.indexOf(` ${needle}`);
  const whole = wordStart === -1 ? target.indexOf(needle) : wordStart;
  if (needle && whole !== -1) {
    const hits = Array.from(needle, (_, i) => whole + i);
    return { score: needle.length * 6 + (wordStart === -1 ? 0 : 4) - target.length * 0.05, hits };
  }
  const hits: number[] = [];
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const ch of needle) {
    if (ch === ' ') continue;
    const found = target.indexOf(ch, from);
    if (found === -1) return null;
    hits.push(found);
    score += found === previous + 1 ? 6 : 1;
    if (found === 0 || target[found - 1] === ' ') score += 4;
    previous = found;
    from = found + 1;
  }
  return { score: hits.length === 0 ? 0 : score - target.length * 0.05, hits };
}

export interface CommandItem {
  href: string;
  label: string;
  group: string;
}

export interface CommandGroup {
  name: string;
  rows: { item: CommandItem; hits: number[]; index: number }[];
}

/** Matching commands, best first inside each group; `index` is the position in the flat keyboard order. */
export function searchCommands(items: readonly CommandItem[], query: string): CommandGroup[] {
  const matches = items.flatMap((item) => {
    const match = fuzzyMatch(query, item.label);
    return match ? [{ item, ...match }] : [];
  });
  matches.sort((a, b) => b.score - a.score); // stable: without a query the given order is kept
  const groups = new Map<string, CommandGroup>();
  for (const { item, hits } of matches) {
    const group = groups.get(item.group) ?? { name: item.group, rows: [] };
    group.rows.push({ item, hits, index: 0 });
    groups.set(item.group, group);
  }
  let index = 0;
  for (const group of groups.values()) for (const row of group.rows) row.index = index++;
  return [...groups.values()];
}
