# Knowledge base (Release 2, 15.1)

## What exists
- **Reading** (everyone signed in): `/kb` (list and search), `/kb/<slug>`, `GET /api/kb`, `GET /api/kb/<slug>`. Employees see published articles meant for everyone; agents and above also see agents-only ones.
- **Suggestions on the new-ticket form:** as an employee types the subject, up to three published articles are offered ("These articles might help"; opens in a new tab, never blocks submitting). `GET /api/kb/suggest`, limited to 60 requests a minute per person. Matching is on any significant word of the subject (3+ letters, common filler removed), best match first.
- **Authoring** (agents and above): `/desk/kb` (list/filter), `/desk/kb/new`, `/desk/kb/<id>` (edit, status buttons, version history). API under `/api/kb/manage`.
- **Search** is Postgres full-text (`simple` configuration, word prefixes, ranked); no embeddings and no data leaves the database. Migration `0006_knowledge_base` adds a generated, indexed `search` column (as `Ticket.search`).

## Defaults to confirm `[OPEN]` (the company's review process is unconfirmed)
| Question | Default |
|---|---|
| Who writes | agents and above (`kb.write`) write drafts and may submit them for review |
| Who publishes | managers and admins (`kb.publish`) publish, archive, restore, and edit live or archived articles; agents cannot edit a published article |
| States and moves | draft ⇄ in review; draft/in review → published; published → archived; archived → draft. Anything else is a 422 |
| Audiences | "everyone" or "agents only"; to anybody else an agents-only article simply does not exist (404, also in search) |
| Format | **plain text.** Nothing is interpreted as markup, so an article cannot carry script or links; paragraphs come from blank lines. Markdown/HTML is a later decision |
| Versions | each change to title or body keeps a numbered version (author and time); metadata changes (audience, category) do not |
| Concurrency | edits and status changes carry the version they started from; a stale one is a 409 and nothing is lost (tested with two simultaneous saves) |
| Review comments, feedback ("was this helpful"), attachments in articles, expiry/review dates | not built |

## Safety properties (tested)
- Drafts, articles in review and archived ones are 404 to readers, including by direct slug, API and search.
- Search input is reduced to letters and digits before it reaches the database query; operators cannot be injected.
- Audit rows (`kb.create`, `kb.update`, `kb.status`) record what changed; for the text only that it changed, never the wording.
- Malformed ids are 404, not a database error. Slugs are unique (`-2`, `-3` suffixes) and the words `manage`, `suggest`, `new`, `search` are reserved.
- Permissions `kb.write` and `kb.publish` are in the permission matrix test; the new routes are covered by the route inventory and strict-schema suites.
- Tests: `tests/integration/knowledge.test.ts` (15), `tests/component/kbSuggestions.test.tsx`, `tests/e2e/knowledge.spec.ts` (agent drafts and submits, manager publishes, employee searches, reads and is offered the article, markup stays text, agent-only article hidden).
