export type ThemeMode = "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "gk_theme_preference";
export const DEFAULT_THEME_MODE: ThemeMode = "light";

/**
 * Normalizes any persisted or external value to one of the two supported modes ("light" | "dark").
 * Legacy "system" or unrecognized values always fall back to Light Mode.
 */
export function parseThemeMode(value: unknown): ThemeMode {
  if (value === "light" || value === "dark") {
    return value;
  }
  return DEFAULT_THEME_MODE;
}

/**
 * Resolves a ThemeMode directly to its concrete palette ("light" | "dark").
 */
export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  return mode === "dark" ? "dark" : "light";
}

/**
 * Reads the persisted theme preference without throwing in restricted storage environments.
 */
export function readStoredThemeMode(storage?: Pick<Storage, "getItem"> | null): ThemeMode {
  try {
    const store =
      storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    if (!store) return DEFAULT_THEME_MODE;
    return parseThemeMode(store.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME_MODE;
  }
}

/**
 * Persists the user's explicit theme mode safely without throwing in private/blocked storage.
 */
export function writeStoredThemeMode(
  mode: ThemeMode,
  storage?: Pick<Storage, "setItem"> | null,
): boolean {
  try {
    const store =
      storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    if (!store) return false;
    store.setItem(THEME_STORAGE_KEY, parseThemeMode(mode));
    return true;
  } catch {
    return false;
  }
}

/**
 * Applies the resolved theme consistently to <html> so attribute selectors,
 * Tailwind `.dark` variants, and browser native controls stay synchronized.
 */
export function applyResolvedThemeToRoot(resolved: ResolvedTheme, doc?: Document): void {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
  if (!targetDoc) return;
  const root = targetDoc.documentElement;
  if (!root) return;

  root.dataset.theme = resolved;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
}

/**
 * Resolves and applies the requested ThemeMode immediately to the document root.
 */
export function resolveAndApplyTheme(
  mode: ThemeMode,
  options?: { doc?: Document },
): ResolvedTheme {
  const resolved = resolveTheme(parseThemeMode(mode));
  applyResolvedThemeToRoot(resolved, options?.doc);
  return resolved;
}

/**
 * Generates the synchronous blocking script placed inside <head> to prevent
 * first-paint flashes and keep SSR/CSR attributes aligned to Light or Dark mode.
 */
export function buildThemeBootstrapScript(): string {
  return `(() => {
  var root = document.documentElement;
  var resolved = 'light';
  try {
    var stored = window.localStorage.getItem('${THEME_STORAGE_KEY}');
    if (stored === 'dark' || stored === 'light') {
      resolved = stored;
    }
  } catch (_) {}
  root.dataset.theme = resolved;
  if (resolved === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = resolved;
})();`;
}
