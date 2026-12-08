# UI parity matrix — Netlink Support → Netlink ITSM

Reference: `ticket-management-integration` `main` (read-only; copied under the app-shell / design-system allow-list in `FEATURE_REUSE_MATRIX.md`).

## Design system

| Original | Netlink ITSM | Status |
|---|---|---|
| `src/app/globals.css` (tokens, light/dark, rail, top bar, panels, badges, buttons, inputs, tables, motion) | `src/app/globals.css` — copied verbatim, then an "ITSM additions" section (Tailwind `@theme inline` colour aliases, sign-in styles lifted from the original's styled-jsx, form/notification helpers) | Match |
| Inter via `next/font/google` | `src/app/layout.tsx` — Inter, `--font-sans` | Match |
| Theme: cookie + pre-paint script, toggle | `src/ui/theme/*` — `itsm_theme` cookie, nonce'd pre-paint script (strict CSP), `useSyncExternalStore` toggle | Match (CSP-safe) |
| `components/ui/primitives.tsx` (Modal, Drawer, PromptDialog, EmptyState, useConfirm) | `src/ui/ds/overlays.tsx`; `EmptyState` in `src/ui/ds/display.tsx` (server-safe) | Ported; lint fixes only |
| Toast, InfoHint, Skeleton, motion, overlayBehavior | `src/ui/ds/*` | Verbatim |
| Badge, StatCard, PanelHeader, Donut/PieChart, Avatar | `src/ui/ds/display.tsx` | Match |
| Status / priority / SLA badges | `src/ui/tickets/badges.tsx`, `SlaBadge.tsx` | Match (ITSM statuses) |
| Icons: `lucide-react` | `lucide-react` | Match |

## Shell

| Original | Netlink ITSM | Status |
|---|---|---|
| Icon rail 234px / 64px collapsed, groups, create button, footer theme row | `src/ui/shell/ShellFrame.tsx` (`IconRail`) | Match; collapse pinned via `itsm_rail` cookie |
| Mobile drawer (<768px) | `ShellFrame` drawer, Escape / route change closes | Match |
| Top bar: breadcrumbs, search, + New, notifications, profile menu | `TopBar`, `NotificationBell`, `ProfileMenu` | Match |
| Role-aware nav | `src/ui/shell/nav.ts` `buildNav` — only existing routes (unit-tested), feature flags respected, server still enforces every permission | Match (ITSM routes) |

## Pages

Home, desk queue, my tickets, ticket detail (agent + requester), sign-in, admin landing, forbidden / access-denied: rebuilt on the original's layouts (`page-title`, `panel`, `grid-2col`, `dash-grid`, `req-grid`, `data-table`).
KB, changes, admin sub-pages, reports, intake, approvals: restyled onto the same tokens/classes by codemod (inputs, buttons, tables, panels, headings).

## Deliberate differences

- Product name stays **Netlink ITSM** (title); rail brand reads "Netlink Support" as in the original.
- No persona switching or multi-tenant UI. Demo sign-in keeps ITSM's local-only gate; personas are radio cards.
- No nav entries for modules that do not exist here (Settings, Problems, Assets, Audit).
- Sign-in copy adapted: no AI or certification claims.
- Original mobile bug fixed: breadcrumb title overlapped the search at ≤640px.
- Existing inline confirmations kept; ported `Modal`/`useConfirm` available but not yet adopted.
- Codemod-restyled pages match tokens and components but were not hand-rebuilt to the original's exact compositions.
- No automated pixel-diff against the original (the original was not run locally); parity was checked visually at 1440, 1024 and 375 px in light and dark.
