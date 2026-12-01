// Content-Security-Policy builder (pure, so it is unit-tested and usable from the edge proxy).
//
// Scripts run only with the per-request nonce ('strict-dynamic' lets Next's own bootstrap load its chunks). No inline event handlers, no eval in
// production, no plugins, no framing by other sites, forms can post only to this app and to Microsoft sign-in (Chrome applies form-action to the
// redirect chain of the Entra sign-in POST). Inline `style=` attributes are allowed because the charts size their bars that way; inline <style>
// elements need the nonce.

export interface CspOptions {
  /** Next's dev server needs eval for React refresh; never enabled in production. */
  dev?: boolean;
  /** Adds upgrade-insecure-requests; off for plain-http localhost. */
  https?: boolean;
}

export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function buildCsp(nonce: string, opts: CspOptions = {}): string {
  const directives: string[] = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'${opts.dev ? " 'unsafe-inline'" : ""}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'none'",
    "object-src 'none'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'self' https://login.microsoftonline.com",
    "frame-ancestors 'self'",
  ];
  if (opts.https) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}
