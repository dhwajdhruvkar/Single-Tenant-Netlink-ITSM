// Light / dark theme, shared by the server layout and the client toggle.
//
// The server renders <html data-theme> from the cookie, so a returning visitor never sees the wrong theme. A first-time visitor has no
// cookie: the small inline script below (run before paint, with the request's CSP nonce) follows the operating-system preference.
// Toggling writes the cookie. No localStorage.

export type Theme = "light" | "dark";

export const THEME_COOKIE = "itsm_theme";
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function parseTheme(value: string | undefined | null): Theme | undefined {
  return value === "dark" || value === "light" ? value : undefined;
}

export const SYSTEM_THEME_SCRIPT = `(function(){try{if(document.cookie.split("; ").some(function(c){return c.indexOf("${THEME_COOKIE}=")===0}))return;if(window.matchMedia("(prefers-color-scheme: dark)").matches){var d=document.documentElement;d.setAttribute("data-theme","dark");d.style.colorScheme="dark";}}catch(e){}})();`;
