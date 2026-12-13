/** Shared by server-side record search and client-side navigation and actions. */
export function fuzzyScore(value: string, query: string): number {
  const text = value.toLocaleLowerCase();
  const term = query.trim().toLocaleLowerCase();
  if (!term) return 1;
  const position = text.indexOf(term);
  if (position !== -1) return 1000 - Math.min(position, 200) + (text === term ? 500 : 0);
  let index = 0;
  let first = -1;
  let last = -1;
  for (const char of term) {
    index = text.indexOf(char, index);
    if (index === -1) return 0;
    if (first === -1) first = index;
    last = index++;
  }
  return Math.max(1, 500 - first - (last - first - term.length + 1));
}

export function rankByName<T extends { name: string }>(items: T[], term: string): T[] {
  return items.map(item => ({ item, score: fuzzyScore(item.name, term) }))
    .filter(result => result.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .map(result => result.item);
}
