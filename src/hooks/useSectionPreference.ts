import { useState } from 'react';
import { STORAGE_KEYS } from '../data/storageKeys';

export type SectionPreferenceId =
  | 'home.budgets' | 'home.upcoming' | 'home.cash-flow' | 'home.recent'
  | 'entry.more-options' | 'entry.detected.more-options';

function readPreferences(): Record<string, unknown> {
  const raw = window.localStorage.getItem(STORAGE_KEYS.sectionPreferences);
  const parsed: unknown = raw ? JSON.parse(raw) : {};
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown> : {};
}

/** Only explicit user actions persist; defaults and validation never overwrite them. */
export function useSectionPreference(userId: string | undefined, section: SectionPreferenceId, defaultOpen: boolean) {
  const scope = JSON.stringify([userId ?? null, section]);
  const [session, setSession] = useState<{ scope: string; open: boolean }>();
  let stored: unknown;
  if (userId) {
    try { stored = readPreferences()[scope]; } catch { /* Storage may be unavailable or corrupt. */ }
  }
  const open = session?.scope === scope ? session.open
    : typeof stored === 'boolean' ? stored : defaultOpen;
  const setOpen = (next: boolean) => {
    setSession({ scope, open: next });
    if (!userId) return;
    try {
      let preferences: Record<string, unknown>;
      try { preferences = readPreferences(); } catch { preferences = {}; }
      window.localStorage.setItem(STORAGE_KEYS.sectionPreferences, JSON.stringify({
        ...preferences, [scope]: next,
      }));
    } catch { /* Keep the current session usable without storage. */ }
  };
  return [open, setOpen] as const;
}
