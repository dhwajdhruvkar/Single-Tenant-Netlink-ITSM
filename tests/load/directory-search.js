import http from "k6/http";
import { check, sleep } from "k6";
import { BASE, cookie, pick, tokens } from "./lib.js";

// NOTE: the product limits directory search to 30 requests a minute per person (IMPLEMENTATION_ROADMAP, Phase 4). At 4 requests a second most
// requests are therefore answered 429 by design. 429 is treated as an expected status here so the latency of both outcomes is still measured;
// check the 429 share in the summary and decide whether the limit or this scenario should change.
http.setResponseCallback(http.expectedStatuses(200, 429));

// 40 agents typing in the employee picker, about 4 requests a second each (debounced). Target: p95 < 300 ms on the local database path.
export const options = {
  scenarios: { typing: { executor: "constant-vus", vus: 40, duration: "1m" } },
  thresholds: { http_req_duration: ["p(95)<300"], http_req_failed: ["rate<0.01"] },
};
const WORDS = ["per", "pers", "person", "person 01", "surname1", "user12", "an"];
export default function scenario() {
  const t = tokens.agents[__VU % tokens.agents.length];
  const r = http.get(`${BASE}/api/directory/employees?q=${encodeURIComponent(pick(WORDS))}&limit=10`, { headers: cookie(t), tags: { name: "directory" } });
  check(r, { "200 or 429": (x) => x.status === 200 || x.status === 429 });
  sleep(0.25);
}
