import http from "k6/http";
import { check, sleep } from "k6";
import { BASE, cookie, tokens } from "./lib.js";

// 150 users each polling their own ticket every 15 s. Target: p95 < 300 ms.
export const options = {
  scenarios: { poll: { executor: "constant-vus", vus: 150, duration: "2m" } },
  thresholds: { http_req_duration: ["p(95)<300"], http_req_failed: ["rate==0"] },
};
export default function scenario() {
  const e = tokens.employees[__VU % tokens.employees.length];
  const r = http.get(`${BASE}/api/tickets/${e.ref}`, { headers: cookie(e.token), tags: { name: "detail" } });
  check(r, { "200": (x) => x.status === 200 });
  sleep(15);
}
