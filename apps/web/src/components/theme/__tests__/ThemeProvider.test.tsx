import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildThemeBootstrapScript,
  parseThemeMode,
  readStoredThemeMode,
  resolveTheme,
  writeStoredThemeMode,
} from "@/lib/theme";
import { ThemeBootstrapScript } from "../ThemeBootstrapScript";
import { ThemeProvider, THEME_STORAGE_KEY, useTheme } from "../ThemeProvider";

function Probe() {
  const { mode, resolvedTheme, mounted, setMode } = useTheme();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="resolved">{resolvedTheme}</span>
      <span data-testid="mounted">{String(mounted)}</span>
      <button type="button" onClick={() => setMode("light")}>light</button>
      <button type="button" onClick={() => setMode("dark")}>dark</button>
    </div>
  );
}

describe("theme resolver & storage helpers (Light/Dark only)", () => {
  it("parses valid Light/Dark modes and converts legacy system or invalid values to light", () => {
    expect(parseThemeMode("light")).toBe("light");
    expect(parseThemeMode("dark")).toBe("dark");
    expect(parseThemeMode("system")).toBe("light");
    expect(parseThemeMode("DARK")).toBe("light");
    expect(parseThemeMode("invalid")).toBe("light");
    expect(parseThemeMode(null)).toBe("light");
    expect(parseThemeMode(undefined)).toBe("light");
    expect(parseThemeMode(123)).toBe("light");
  });

  it("resolves theme modes deterministically without OS system inference", () => {
    expect(resolveTheme("light")).toBe("light");
    expect(resolveTheme("dark")).toBe("dark");
  });

  it("handles blocked or throwing storage gracefully without crashing", () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readStoredThemeMode(throwingStorage)).toBe("light");
    expect(writeStoredThemeMode("dark", throwingStorage)).toBe(false);
  });
});

describe("ThemeProvider & ThemeBootstrapScript", () => {
  let systemMatches = false;

  beforeEach(() => {
    localStorage.clear();
    systemMatches = false;
    document.documentElement.dataset.theme = "";
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";

    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        get matches() {
          return systemMatches;
        },
        media: "(prefers-color-scheme: dark)",
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to light mode regardless of OS dark preference and persists explicit choices", () => {
    systemMatches = true;
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    );

    expect(screen.getByTestId("mode").textContent).toBe("light");
    expect(screen.getByTestId("resolved").textContent).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");

    fireEvent.click(screen.getByRole("button", { name: "dark" }));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");

    fireEvent.click(screen.getByRole("button", { name: "light" }));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("restores saved preference on mount and maps legacy system or invalid values to light", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const { unmount } = render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    );
    expect(screen.getByTestId("mode").textContent).toBe("dark");
    expect(screen.getByTestId("resolved").textContent).toBe("dark");
    unmount();

    localStorage.setItem(THEME_STORAGE_KEY, "system");
    const { unmount: unmountSystem } = render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    );
    expect(screen.getByTestId("mode").textContent).toBe("light");
    expect(screen.getByTestId("resolved").textContent).toBe("light");
    unmountSystem();

    localStorage.setItem(THEME_STORAGE_KEY, "neon-purple");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    );
    expect(screen.getByTestId("mode").textContent).toBe("light");
    expect(screen.getByTestId("resolved").textContent).toBe("light");
  });

  it("syncs theme preference across tabs via window storage events", () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    );
    expect(screen.getByTestId("mode").textContent).toBe("light");

    act(() => {
      localStorage.setItem(THEME_STORAGE_KEY, "dark");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: THEME_STORAGE_KEY,
          newValue: "dark",
        })
      );
    });

    expect(screen.getByTestId("mode").textContent).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "unrelated_key",
          newValue: "light",
        })
      );
    });
    expect(screen.getByTestId("mode").textContent).toBe("dark");
  });

  it("prevents SSR hydration mismatch by keeping server and initial client markup deterministic", () => {
    systemMatches = true;
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const ssrHtml = renderToString(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    );
    expect(ssrHtml).toContain('data-testid="mode">light<');
    expect(ssrHtml).toContain('data-testid="resolved">light<');
    expect(ssrHtml).toContain('data-testid="mounted">false<');
  });

  it("bootstrap script honors stored preference only and never auto-switches from OS dark preference", () => {
    const runScript = (opts: { stored?: string | null; throwStorage?: boolean; osDark?: boolean }) => {
      const removed: string[] = [];
      const added: string[] = [];
      const root = {
        dataset: {} as Record<string, string>,
        style: { colorScheme: "" },
        classList: {
          add: (c: string) => added.push(c),
          remove: (c: string) => removed.push(c),
        },
      };
      const fakeDoc = { documentElement: root };
      const fakeWin = {
        localStorage: {
          getItem: () => {
            if (opts.throwStorage) throw new Error("SecurityError");
            return opts.stored ?? null;
          },
        },
        matchMedia: () => ({ matches: Boolean(opts.osDark) }),
      };
      const fn = new Function("document", "window", "localStorage", buildThemeBootstrapScript());
      fn(fakeDoc, fakeWin, fakeWin.localStorage);
      return { root, added, removed };
    };

    const storedDark = runScript({ stored: "dark", osDark: false });
    expect(storedDark.root.dataset.theme).toBe("dark");
    expect(storedDark.root.style.colorScheme).toBe("dark");
    expect(storedDark.added).toContain("dark");

    const legacySystemWithOsDark = runScript({ stored: "system", osDark: true });
    expect(legacySystemWithOsDark.root.dataset.theme).toBe("light");
    expect(legacySystemWithOsDark.root.style.colorScheme).toBe("light");
    expect(legacySystemWithOsDark.removed).toContain("dark");

    const blockedStorageOsDark = runScript({ throwStorage: true, osDark: true });
    expect(blockedStorageOsDark.root.dataset.theme).toBe("light");
    expect(blockedStorageOsDark.removed).toContain("dark");

    const { container } = render(<ThemeBootstrapScript />);
    const scriptTag = container.querySelector("script");
    expect(scriptTag?.textContent).toContain(THEME_STORAGE_KEY);
    expect(scriptTag?.textContent).not.toContain("prefers-color-scheme");
  });
});
