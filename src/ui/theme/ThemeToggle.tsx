"use client";

import { useCallback, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, type Theme } from "./theme";

// Client side of the theme: the source of truth is the data-theme attribute on <html>, which the server set from the cookie (or the
// pre-paint script set from the system preference). useSyncExternalStore keeps hydration exact: the server snapshot is what the server
// rendered, and React re-renders once with the real value if they differ.

const listeners = new Set<() => void>();
let systemWatch: MediaQueryList | null = null;

function current(): Theme {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function hasCookie(): boolean {
  return document.cookie.split("; ").some((c) => c.startsWith(`${THEME_COOKIE}=`));
}

function apply(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.style.colorScheme = theme;
  listeners.forEach((l) => l());
}

function onSystemChange(e: MediaQueryListEvent) {
  if (!hasCookie()) apply(e.matches ? "dark" : "light"); // follow the system until the person picks a theme
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!systemWatch && typeof window.matchMedia === "function") {
    systemWatch = window.matchMedia("(prefers-color-scheme: dark)");
    systemWatch.addEventListener("change", onSystemChange);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && systemWatch) {
      systemWatch.removeEventListener("change", onSystemChange);
      systemWatch = null;
    }
  };
}

const noopSubscribe = () => () => {};

export function useTheme(serverTheme: Theme = "light") {
  const theme = useSyncExternalStore(subscribe, current, () => serverTheme);
  const setTheme = useCallback((next: Theme) => {
    document.cookie = `${THEME_COOKIE}=${next}; Max-Age=${THEME_COOKIE_MAX_AGE}; Path=/; SameSite=Lax`;
    apply(next);
  }, []);
  const toggle = useCallback(() => setTheme(current() === "dark" ? "light" : "dark"), [setTheme]);
  return { theme, setTheme, toggle };
}

/** True after hydration; the server and the first client render both see false. */
export function useHydrated(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

export function ThemeToggle({ size = 38 }: { size?: number }) {
  const { theme, toggle } = useTheme();
  const hydrated = useHydrated();
  if (!hydrated) return <div aria-hidden style={{ width: size, height: size, flexShrink: 0 }} />;
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={toggle}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      style={{ width: size, height: size }}
    >
      {theme === "dark" ? <Sun size={18} strokeWidth={1.9} aria-hidden /> : <Moon size={18} strokeWidth={1.9} aria-hidden />}
    </button>
  );
}
