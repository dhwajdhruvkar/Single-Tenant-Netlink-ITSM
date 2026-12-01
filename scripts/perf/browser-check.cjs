/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS so the globally installed Playwright resolves through NODE_PATH */
// Real-browser check of the production build (Playwright's bundled Chromium): for each role it opens its pages and reports Content-Security-Policy
// violations, console/page errors, whether client components hydrate (the notification bell toggles), and whether stored <script>/<img onerror>
// payloads stay inert. Usage: NODE_PATH=$(npm root -g) node scripts/perf/browser-check.cjs tokens.json   (tokens: {emp,agent,adm,t1} as printed by scripts/verify seed)
const { chromium } = require("playwright");
const T = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const [who, paths] of Object.entries({ emp: ["/my/tickets", `/my/tickets/${T.t1}`, "/my/tickets/new"], agent: ["/desk", "/desk/dashboard", `/desk/tickets/${T.t1}`], adm: ["/admin", "/admin/reports", "/admin/groups"] })) {
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: "authjs.session-token", value: T[who], url: "http://localhost:3133" }]);
    for (const p of paths) {
      const page = await ctx.newPage();
      const problems = [];
      let dialog = false;
      page.on("dialog", (d) => { dialog = true; d.dismiss(); });
      page.on("console", (m) => { if (m.type() === "error") problems.push("console: " + m.text().slice(0, 160)); });
      page.on("pageerror", (e) => problems.push("pageerror: " + e.message.slice(0, 160)));
      await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => (window.__csp = (window.__csp || []).concat(e.violatedDirective + " " + e.blockedURI))));
      const resp = await page.goto("http://localhost:3133" + p, { waitUntil: "networkidle" });
      const csp = await page.evaluate(() => window.__csp || []);
      // hydration proof: the notification bell is a client component; clicking it must toggle its popup
      let hydrated = "n/a";
      const bell = page.getByRole("button", { name: /notification/i }).first();
      if (await bell.count()) { await bell.click(); await page.waitForTimeout(300); hydrated = (await bell.getAttribute("aria-expanded")) === "true" ? "yes" : "NO"; }
      const body = await page.locator("main").innerText().catch(() => "");
      results.push({ who, p, status: resp.status(), csp, problems, hydrated, dialog, scriptTextShown: body.includes("<script>alert(1)</script>"), imgInjected: await page.locator("main img[src='x']").count() });
      await page.close();
    }
    await ctx.close();
  }
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
})();
