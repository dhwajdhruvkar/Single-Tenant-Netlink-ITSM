// Dependency-free load runner for machines without k6 (Node 22+). It exercises the same scenarios and targets as the k6 scripts, with shorter
// durations by default, and prints p50/p95/max, status counts and a pass/fail against the targets in docs/planning/TESTING_STRATEGY.md §7.
//
//   TOKENS=tokens.json BASE=http://localhost:3000 node tests/load/local-harness.mjs [queue|detail|spike|directory|all]
//   SECONDS=60 overrides the length of every scenario (the spike is 30 creates/min and 200 views/min for that long).
//
// Local or staging stack, synthetic data only. Never production.
import { readFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
const T = JSON.parse(readFileSync(process.env.TOKENS ?? "./tokens.json", "utf8"));
const SECS = Number(process.env.SECONDS ?? 60);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hdr = (t) => ({ Cookie: `authjs.session-token=${t}`, Origin: BASE, "Content-Type": "application/json" });
const pick = (a) => a[Math.floor(Math.random() * a.length)];

async function hit(stats, method, path, token, body, extra = {}) {
  const s = performance.now();
  let status = 0, text = "";
  try {
    const r = await fetch(BASE + path, { method, headers: { ...hdr(token), ...extra }, body });
    status = r.status; text = await r.text();
  } catch { status = 0; }
  stats.lat.push(performance.now() - s);
  stats.codes[status] = (stats.codes[status] ?? 0) + 1;
  return { status, text };
}
const newStats = () => ({ lat: [], codes: {} });
const q = (xs, p) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : NaN; };
function report(name, stats, targetMs, okCodes = [200, 201]) {
  const total = stats.lat.length, bad = Object.entries(stats.codes).filter(([c]) => !okCodes.includes(Number(c))).reduce((n, [, v]) => n + v, 0);
  const p95 = q(stats.lat, 95), pass = p95 < targetMs && bad === 0;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name.padEnd(34)} n=${String(total).padStart(5)}  p50=${q(stats.lat, 50).toFixed(0).padStart(4)}ms  p95=${p95.toFixed(0).padStart(4)}ms (target <${targetMs})  max=${Math.max(...stats.lat).toFixed(0)}ms  codes=${JSON.stringify(stats.codes)}`);
  return pass;
}

async function vus(n, seconds, fn) {
  const end = Date.now() + seconds * 1000;
  await Promise.all(Array.from({ length: n }, async (_, i) => { await sleep((i / n) * 1000); while (Date.now() < end) await fn(i); }));
}

const scenarios = {
  async queue() { // 40 agents, 5 s think time
    const s = newStats();
    const qs = ["view=groups", "view=assigned", "view=unassigned", "view=breaching", "view=groups&status=in_progress&priority=p1,p2", "view=groups&page=3", "view=assigned&sortBy=priority&sortDir=desc", "view=groups&q=printer"];
    await vus(40, SECS, async (i) => { await hit(s, "GET", `/api/tickets?${pick(qs)}&pageSize=25`, T.agents[i % T.agents.length]); await sleep(5000); });
    return report("agent queue (40 VUs, 5 s think)", s, 400, [200]);
  },
  async detail() { // 150 users poll every 15 s
    const s = newStats();
    await vus(150, Math.max(SECS, 30), async (i) => { const e = T.employees[i % T.employees.length]; await hit(s, "GET", `/api/tickets/${e.ref}`, e.token); await sleep(15000); });
    return report("ticket detail poll (150 VUs, 15 s)", s, 300, [200]);
  },
  async spike() { // 30 creates/min + 200 detail views/min
    const c = newStats(), v = newStats(), refs = [];
    const end = Date.now() + SECS * 1000, jobs = [];
    const every = (perMin, fn) => (async () => { const gap = 60_000 / perMin; let next = Date.now(); while (Date.now() < end) { jobs.push(fn()); next += gap; await sleep(Math.max(0, next - Date.now())); } })();
    await Promise.all([
      every(30, async () => {
        const e = pick(T.employees), body = JSON.stringify({ type: "incident", subject: `Load test ${Date.now()}`, description: "Synthetic ticket from the load test.", impact: "medium", urgency: "medium" });
        const r = await hit(c, "POST", "/api/tickets/self", e.token, body, { "Idempotency-Key": `lt-${Math.random().toString(36).slice(2)}` });
        if (r.status === 201) refs.push(JSON.parse(r.text).data.reference);
      }),
      every(200, async () => { const e = pick(T.employees); await hit(v, "GET", `/api/tickets/${e.ref}`, e.token); }),
    ]);
    await Promise.all(jobs);
    const unique = new Set(refs).size === refs.length;
    console.log(`      created ${refs.length}, references unique in responses: ${unique}`);
    const a = report("self-service create (outage spike)", c, 800, [201]);
    const b = report("detail views during spike", v, 800, [200]);
    return a && b && unique;
  },
  async directory() { // 40 agents typing, ~4 req/s each
    const s = newStats();
    const words = ["per", "pers", "person", "person 01", "surname1", "user12"];
    await vus(40, Math.min(SECS, 30), async (i) => { await hit(s, "GET", `/api/directory/employees?q=${encodeURIComponent(pick(words))}&limit=10`, T.agents[i % T.agents.length]); await sleep(250); });
    // 429 is the documented per-user limit (30/min); judge latency over everything and report the share separately.
    const ok = report("directory search (40 VUs, 4 req/s)", s, 300, [200, 429]);
    const share = ((s.codes[429] ?? 0) / s.lat.length) * 100;
    console.log(`      429 (rate limited, by design 30/min/person): ${share.toFixed(0)}% of requests; 200: ${s.codes[200] ?? 0}`);
    return ok;
  },
};

const which = process.argv[2] ?? "all";
const names = which === "all" ? Object.keys(scenarios) : [which];
let allPass = true;
for (const n of names) { console.log(`--- ${n} (${SECS}s)`); allPass = (await scenarios[n]()) && allPass; }
process.exit(allPass ? 0 : 1);
