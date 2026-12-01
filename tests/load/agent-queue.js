import http from "k6/http";
import { check, sleep } from "k6";
import { BASE, cookie, pick, tokens } from "./lib.js";

// 40 agents, 5 s think time, queue list with filters. Target: p95 < 400 ms, 0 errors.
export const options = {
  scenarios: { queue: { executor: "constant-vus", vus: 40, duration: "2m" } },
  thresholds: { http_req_duration: ["p(95)<400"], http_req_failed: ["rate==0"] },
};
const VIEWS = ["groups", "assigned", "unassigned", "breaching", "visible"];
export default function scenario() {
  const t = tokens.agents[__VU % tokens.agents.length];
  const q = pick([`view=${pick(VIEWS)}`, "view=groups&status=in_progress&priority=p1,p2", "view=groups&page=3", "view=assigned&sortBy=priority&sortDir=desc", "view=groups&q=printer"]);
  const r = http.get(`${BASE}/api/tickets?${q}&pageSize=25`, { headers: cookie(t), tags: { name: "queue" } });
  check(r, { "200": (x) => x.status === 200 });
  sleep(5);
}
