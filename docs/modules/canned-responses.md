# Canned responses (Release 2, 15.6)

Named reply texts that an agent can insert into the reply box.

- **Using them:** agents (and above) get an "Insert a canned response" list under the reply box. Choosing one appends its text to what is already typed; the agent reads and edits it, then sends as usual. **Nothing is ever sent automatically.** Employees never see the list (`GET /api/canned-responses` is 403 for them).
- **Who sees which:** responses with no group are available to every agent; a response for a group is available to that group's members. Managers and admins see all active ones. Inactive ones are hidden from the picker.
- **Managing them:** admins only (`config.manage`) at `/admin/canned-responses` and `/api/admin/canned-responses`. Names are unique ignoring case; text is 1-5,000 characters; a group must be active. Responses are deactivated, not deleted. A group with canned responses cannot be deleted.
- **Audit:** create and update write audit rows; for the text only the fact that it changed is recorded, not the wording.
- **Defaults to confirm `[OPEN]`:** admins-only management (could be widened to managers); no placeholders or merge fields (the text is inserted exactly as written); no per-ticket-type or per-category filtering; no usage statistics.
- New permission `canned.use` (agent and above), added to the permission matrix test. Migration `0005_canned_responses`.
- Tests: `tests/integration/cannedResponses.test.ts` (permissions, audit, uniqueness, visibility), `tests/component/cannedPicker.test.tsx`, `tests/e2e/canned.spec.ts`, and the route-inventory and strict-schema suites pick up the new routes automatically.
