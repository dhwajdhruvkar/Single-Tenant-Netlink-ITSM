import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";
import { BASE, cookie, tokens } from "./lib.js";

// Outage spike: 30 self-service creates per minute for 10 minutes plus 200 detail views per minute.
// Target: p95 < 800 ms, no 5xx, every reference unique. (Each employee is limited to 10 creates a minute, so the load is spread over many accounts.)
export const options = {
  scenarios: {
    creates: { executor: "constant-arrival-rate", exec: "create", rate: 30, timeUnit: "1m", duration: "10m", preAllocatedVUs: 20 },
    views: { executor: "constant-arrival-rate", exec: "view", rate: 200, timeUnit: "1m", duration: "10m", preAllocatedVUs: 20 },
  },
  thresholds: { "http_req_duration{name:create}": ["p(95)<800"], "http_req_duration{name:view}": ["p(95)<800"], server_errors: ["count==0"], duplicate_references: ["count==0"] },
};
const serverErrors = new Counter("server_errors");
const dupes = new Counter("duplicate_references");
const seen = {}; // per VU only; the harness cross-checks uniqueness in the database afterwards
export function create() {
  const e = tokens.employees[Math.floor(Math.random() * tokens.employees.length)];
  const body = JSON.stringify({ type: "incident", subject: `Load test ${Date.now()}`, description: "Synthetic ticket from the load test.", impact: "medium", urgency: "medium" });
  const r = http.post(`${BASE}/api/tickets/self`, body, { headers: { ...cookie(e.token), "Idempotency-Key": `${__VU}-${__ITER}-${Date.now()}` }, tags: { name: "create" } });
  if (r.status >= 500) serverErrors.add(1);
  if (check(r, { "created": (x) => x.status === 201 })) {
    const ref = r.json("data.reference");
    if (seen[ref]) dupes.add(1);
    seen[ref] = true;
  }
}
export function view() {
  const e = tokens.employees[Math.floor(Math.random() * tokens.employees.length)];
  const r = http.get(`${BASE}/api/tickets/${e.ref}`, { headers: cookie(e.token), tags: { name: "view" } });
  if (r.status >= 500) serverErrors.add(1);
  check(r, { "200": (x) => x.status === 200 });
}
