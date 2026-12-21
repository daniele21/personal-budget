import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../data/storageKeys';
import { useSectionPreference } from '../useSectionPreference';

describe('section preferences', () => {
  beforeEach(() => localStorage.removeItem(STORAGE_KEYS.sectionPreferences));

  it('restores explicit choices after remount and isolates users and sections', () => {
    const first = renderHook(() => useSectionPreference('alice', 'home.budgets', true));
    expect(first.result.current[0]).toBe(true);
    act(() => first.result.current[1](false));
    first.unmount();
    const restored = renderHook(() => useSectionPreference('alice', 'home.budgets', true));
    expect(restored.result.current[0]).toBe(false);
    expect(renderHook(() => useSectionPreference('bob', 'home.budgets', true)).result.current[0]).toBe(true);
    expect(renderHook(() => useSectionPreference('alice', 'home.recent', true)).result.current[0]).toBe(true);
    act(() => restored.result.current[1](true));
    restored.unmount();
    expect(renderHook(() => useSectionPreference('alice', 'home.budgets', false)).result.current[0]).toBe(true);
  });

  it('never writes defaults and tolerates malformed or unavailable storage', () => {
    localStorage.setItem(STORAGE_KEYS.sectionPreferences, '{bad');
    const { result } = renderHook(() => useSectionPreference('alice', 'home.upcoming', false));
    expect(result.current[0]).toBe(false);
    expect(localStorage.getItem(STORAGE_KEYS.sectionPreferences)).toBe('{bad');
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      act(() => result.current[1](true));
      expect(result.current[0]).toBe(true);
    } finally { write.mockRestore(); }
  });

  it('does not persist anonymous choices', () => {
    const { result } = renderHook(() => useSectionPreference(undefined, 'entry.more-options', false));
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(localStorage.getItem(STORAGE_KEYS.sectionPreferences)).toBeNull();
  });
});
