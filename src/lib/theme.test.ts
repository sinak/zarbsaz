import { describe, expect, it } from 'vitest';
import { computeToggledPreference, resolveTheme } from './theme';

describe('theme preference toggling', () => {
  it('follows system theme when preference is system', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', 'light')).toBe('light');
  });

  it('overrides to opposite theme when toggling from system, then reverts to system when toggled back', () => {
    // Device is in dark mode
    const first = computeToggledPreference('system', 'dark');
    expect(first).toBe('light');
    expect(resolveTheme(first, 'dark')).toBe('light');

    const second = computeToggledPreference(first, 'dark');
    expect(second).toBe('system');
    expect(resolveTheme(second, 'dark')).toBe('dark');
  });

  it('handles light device preference symmetrically', () => {
    const first = computeToggledPreference('system', 'light');
    expect(first).toBe('dark');

    const second = computeToggledPreference(first, 'light');
    expect(second).toBe('system');
  });
});
