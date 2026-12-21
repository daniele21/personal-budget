import type { Transaction } from '../types';

/** Explicit local shortcuts; never change the draft automatically. */
export function getEntrySuggestions(
  transactions: readonly Transaction[], activeCategories: readonly string[],
  type: Transaction['type'], title: string,
): { categories: string[]; titles: string[]; titleHint: string } {
  const active = new Set(activeCategories);
  const recent = transactions.filter((tx) => tx.type === type && !tx.sourceRecurringId && active.has(tx.category))
    .sort((a, b) => b.date.localeCompare(a.date));
  const categories = [...new Set(recent.map((tx) => tx.category))].slice(0, 3);
  const query = title.trim().toLocaleLowerCase();
  const titles: string[] = [];
  const seen = new Set<string>();
  if (query.length >= 2) {
    for (const tx of recent) {
      const candidate = tx.title.trim();
      const key = candidate.toLocaleLowerCase();
      if (!key.startsWith(query) || key === query || seen.has(key)) continue;
      seen.add(key);
      titles.push(candidate);
      if (titles.length === 3) break;
    }
  }
  const titleHint = recent.find(tx => tx.title.trim())?.title.trim() ?? '';
  return { categories, titles, titleHint };
}
