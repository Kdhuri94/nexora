## v13.1.1 — Backend deploy-blocker fix (2026-12-22)

- Live check found frontend v13.1 live but backend still pre-Phase-1
  (RFQ/Comparative routes 404, health + old PR route OK): Render
  deploys were failing and the old version kept serving.
- Bug 1: boot/migration check still expected schema v11
  (`EXPECTED_SCHEMA_VERSION`); now v13, with v11/v12 booting in
  degraded mode (newer steps disabled) instead of crashing.
- Bug 2: `p2p_sync_row` allowlist (v11 definition) missing the v12
  RFQ/comparative tables; schema.sql now redefines it with
  rfq_header/rfq_item/rfq_supplier/comparative_header/comparative_item
  plus guard triggers on those tables. Runs on every migrate, so
  databases already at v13 pick it up. app-role.sql re-grants
  EXECUTE on the redefined function.
- render.yaml: `autoDeploy: true` made explicit.
- Tests: P2P 252 passed 0 failed (2 new deploy-blocker regressions);
  server 36, wave2 41, reports 69, assistant 14 — 0 failed.
- Phase 3 NOT built (awaiting deploy verification first).

## v13.1 — Purchase Flow education Phase 2: PR/PO/GRN field controls (2026-12-22)

- PR: Activity Code, Brand, Est/Extra Received/Extra Adjust/Close PR
  Qty, Lead Period, Required Date, Secondary Unit/Qty, Estimated Rate.
  Ind Qty = sum(previous PR Qty + Extra Adjust − Close PR) same
  activity+item (cancelled/rejected/current excluded); Bal Qty =
  Est − Ind − Extra Adjust − Qty + Close PR (Est 0 => Bal = Qty).
  Duplicate PR line (Activity+Item+Required Date+Brand) blocked.
- PO: Activity Code, Estimated Rate (from PR), Previous Rate (last
  approved PO), Open Y/N with PO Open Till Date mandatory for Y
  (GRN cutoff date, not unlimited qty), Due On, Purchase Category
  Material/Asset, Close PO Qty. Cur PO Qty = Approved − GRN Received
  − Close PO Qty shown in PO list/API/open-items.
- GRN: Form Type GRN/QC, E-Way Bill No/Date, Gate Pass No/DateTime,
  Transporter, Vehicle Measure (Height mandatory if Yes) with Volume
  Brass = (L/12 x B/12 x H/12)/100, Weight In/Out/Net/Avg, Weight
  Difference, Allow Wt Difference (default 0.050), Net Wt Difference,
  Secondary Qty weight adjustment. Item: Challan Qty, Balance
  Quantity Allowed (Open Y = Challan Qty; Open N = (100+Tolerance%)
  x GRN Balance/100, received above allowed blocked), QC fields
  editable only on QC form, Bin/Godown, Expiry Date mandatory for
  expiry items, Test Report No, Direct Issue Y => GRN Stock 0 and
  value debited to Material Consumption (stock unchanged, GRNI same).
  GRN after PO Open Till Date blocked; open-items selection applies
  balance >= 0.0005 or Open Y, till date and PO date filters.
- Item master: Tolerance Limit %, Lead Period Days, Expiry Item flag.
- Schema v13 idempotent columns; also corrected v12 FK names
  item_master/vendor_master -> p2p_items/p2p_vendors (v12 migration
  could not apply on PG with wrong names).
- Tests: P2P 250 passed 0 failed (22 new Phase 2); server 36,
  wave2 41, reports 69, assistant 14 — 0 failed.
  Live Render PG schema v13 migration NOT VERIFIED.

## v13.0 — Purchase Flow education Phase 1: RFQ + Comparative (2026-12-22)

- New Purchase tabs RFQ and Comparative. RFQ from open PR balance
  (PR Qty − Close PR − already quoted + PO Close, balance > 0 only),
  process types RFQ / Project Transfer / Direct PO / Amend PO with
  type-wise mandatory fields, supplier list, submit/approve with SoD.
- Comparative Statement from approved RFQ: supplier rates, discount,
  freight/loading/other, GST, total, effective rate, payment/delivery
  days, vendor selection with reason, approval SoD, and Create PO
  carrying selected rates/payment days with RFQ/Comparative links.
  Existing direct PR->PO flow unchanged.
- Schema v12 tables rfq_header/item/supplier +
  comparative_header/item (education/dummy data only).
- Tests: P2P 228 passed 0 failed; server 36, wave2 41, reports 69,
  assistant 14 — 0 failed. Live PG v12 migration NOT VERIFIED yet.

## v12.2 — Dashboard numbers audit fixes (2026-12-21)

- Top ledgers now use actual Dr+Cr entry movement (was net incl.
  GST/TDS on income/expense ledgers; tax and multi-line ledgers were
  missing). Cash-flow trend/bar chart now use real cash/bank entry
  movement and respect the period filter. Business footprint respects
  company/project filter and excludes deleted masters. Voucher mix
  counts all voucher types present. Margin ring shows — when income
  is zero instead of a misleading 0.0%.
- Audit evidence: screenshot figures (6M net Rs 2.79L, margin 51.8%,
  top project Rs 6.12L, mix 6/5/1/1) recomputed exactly from the
  13 local vouchers; only Top ledgers values change (e.g. Service
  Income Rs 2.45L -> Rs 2.27L true credits).

## v12.1 — Bento charts on top of dashboard (2026-12-20)

- Moved the bento finance-overview section (cash-flow trend, top projects, profit margin, footprint, voucher mix, top ledgers) above the KPI cards, directly below the dashboard filters.
- No data, accounting, API or route changes.

## v12.0 — Clean modern dark bento dashboard (2026-12-20)
- Bento grid matching black & white theme: KPI cards with
  sparklines, cash-flow trend area chart (6M net), top projects
  and top ledgers ranked bars, profit-margin target ring,
  voucher-mix share bars, business-footprint dotted card
  (honest: no geo data tracked, no fake map pins).
- All figures computed from real local books and dashboard
  filters; monthly bar chart, GST/TDS, modules and recent
  transactions retained below. Responsive 4/2/1 columns.
- Tests: assistant 14, log-redaction 10, MCP token 16 -
  0 failed. Screenshot-verified headless.

## v11.9 — Dashboard greeting, black & white design, visible charts (2026-12-20)
- Greeting follows IST clock (morning/afternoon/evening/night),
  name from signed-in session only; date pill is live IST date.
- Dashboard monochrome dark: black bg, #111 cards, white/grey
  text, white Create New pill, SVG bell (no emoji).
- Monthly cash-flow bars now visible: white receipts, grey
  payments, gridlines (bars previously matched card background).
  Sparklines white/grey.
- Rail icons uniform/centred, text+pills hidden in rail, focus
  rings; routes unchanged. Tests: assistant 14, log-redaction
  10, MCP token 16 - 0 failed. Screenshot-verified headless.

## v11.8 — v11.6 icon rail restored as default (2026-12-20)
- Default view is again the v11.6 Muse-style 72px black icon rail
  (white outline icons, grey circle active, hairline group dividers,
  tooltips). New preference key so it shows first even if expanded
  was chosen before.
- Toggle expands to the v11.7 272px labelled sidebar (search, company
  switcher, real-state badges); choice persists. Mobile drawer
  unchanged. No route/API/accounting logic changed.

## v11.7 — Premium fintech sidebar (obsidian glass) (2026-12-20)
- Sidebar per full spec: expanded 272px by default (supersedes
  rail-only default), 68px collapsed icon rail with tooltips and
  persisted UI preference, mobile/tablet slide-over drawer with
  backdrop blur, outside-click and Esc close.
- Obsidian-navy gradient (#0b101b -> #0e1525), ambient teal/indigo
  glow behind the 40px gradient-N tile, hairline borders, 37px rows,
  10.5px uppercase section headers, 13.5px items, Lucide-style SVG
  icons; active item glass pill with teal border, glow and 3px left
  accent bar. Light-theme parity tokens.
- Order: Overview / Procurement / Accounting / Intelligence /
  Administration; all 14 routes kept. Search filters modules,
  Ctrl/Cmd+K focuses (keycap label adapts to OS), Enter opens first
  match.
- Real-state badges only: company/branch switcher (no chevron when
  single), Approvals "N Pending" only when local draft vouchers > 0,
  Purchase "Live" only when server books connected, MCP
  Connected/Waking/Offline from live /health, footer user/role from
  session, storage Hybrid (tooltip "P2P on Server - Other books
  Local") or amber Local, FY pill computed. Nothing hard-coded.
- Tests: server 36, reports 69, assistant 14, log-redaction 10,
  MCP token 16 - 0 failed. Headless Chromium verified expanded
  272 / collapsed 68 / 360px drawer / Esc / search / Cmd+K,
  0 page errors, no label wrap.

## v11.6 — Muse dark interface: black bg + icon rail (2026-12-20)
- Full background flat near-black (#0a0a0a), full-bleed shell (inset
  frame removed); content surfaces flattened to Muse greys
  (#111 panels, #171717 inputs, #262626 borders, no navy gradients).
- Left menu is now the Muse-style narrow icon rail by default:
  72px black rail, white outline icons, active item in a #262626
  circle, hairline dividers between groups, N in a grey circle,
  account avatar at the bottom, hover tooltips. Expand button (or
  Ctrl/Cmd+K) opens the labelled 240px dark sidebar with search,
  company selector and real-state badges; choice persists.
- Right floating AI / Knowledge icons restyled flat black + white.
- All 14 routes unchanged. Tests: server 36, reports 69, assistant
  14, log-redaction 10, MCP token 16 — 0 failed. Screenshot-verified
  headless Chromium (#vouchers, 1366x900).

## v11.5 — Muse-interface sidebar colours (2026-12-20)
- Sidebar recoloured like the Muse interface at Kiran's request:
  warm cream panel (#faf9f5 → #f0eee6), warm-grey text, soft
  #ece9df hover / #e8e4d8 active pill (no glow), terracotta
  (#d97757 → #9c4a2f) N logo + active icon, white search box with
  terracotta focus ring, cream company/storage/FY pills, soft-green
  Pending/MCP pills. Compact 240px size, order, badges and real
  state from v11.4 unchanged; main app stays dark.
- Screenshot-verified headless Chromium (#purchase, 1366x900).

## v11.4 — Compact sidebar (2026-12-20)
- Left sidebar shrunk 336px → 240px at Kiran's request ("left menu
  khup motha vatato"): smaller logo tile (40px), brand/search/nav
  fonts (12.5px), 30px rows, tighter section spacing, footer user +
  storage/FY pills wrap to a second line. Same reference order, glow,
  pills and real-state badges; collapsed rail 60px, mobile drawer
  min(260px,86vw). Height fitted inside body padding so footer pills
  are never clipped; all 14 items fit without scrolling at 900px.
- Screenshot-verified headless Chromium (#purchase, 1366x900):
  sidebar rect 240x800, nav scrollHeight == clientHeight.

## v11.3 — Sidebar matched to reference image (2026-12-20)
- Exact reference order: OVERVIEW (Dashboard, Executive, Finance
  Controller, Approvals & Audit) → PROCUREMENT Purchase (P2P) › →
  ACCOUNTING (Accounts, Finance, Ledgers, Reports) → INTELLIGENCE
  AI Assistant (glowing active row) → ADMINISTRATION (Company Master,
  Project Master, Users & Roles, Backup & Data).
- Floating rounded obsidian panel, big gradient N tile, branch/company
  pill under ERP Finance, Search modules/bills box with ⌘K (filters
  modules, Enter opens first match, Cmd/Ctrl+K focuses), footer user
  with presence dot + storage pill + FY 2026-27 pill. Theme toggle
  moved to Backup & Data.
- Real state only: Approvals "N Pending" only when draft vouchers
  exist (hidden at 0), Purchase Live only when server books connected
  (else Local), MCP Connected/Offline from live /health, Server/Local
  + presence from /companies probe, real company/user/FY.
- Screenshot-compared against reference (headless Chromium, #ai);
  CDP checks: route order, search filter, Enter nav, Cmd+K focus,
  badges, 0 page errors. Tests: server 36, reports 69, assistant 14,
  log-redaction 10, MCP token 16 — 0 failed.

## v11.2 — Premium sidebar redesign (2026-12-20)
- Obsidian-glass sidebar (272px, hairline border, ambient teal/indigo
  glow, light-theme parity), unified Lucide-style SVG icons, 37px rows,
  pinned header/footer, hover-only thin scrollbar, no neon scrollbar.
- Real state only, nothing hard-coded: company selector (server
  companies when signed in, else local companies; syncs dashboard/D3
  filters), live FY pill, storage pill (Local / Server + Local from
  /companies probe), Approvals badge = real local draft-voucher count
  (hidden at 0; server pending queue is not exposed, not fabricated),
  MCP Online/Waking/Offline pill from live /health check, user card
  from server session or honest "Not signed in / Local books".
- Collapsed 68px icon rail with tooltips + persisted UI preference;
  mobile/tablet slide-over drawer with backdrop blur, Esc/outside
  close, floating menu button. Theme toggle in sidebar footer.
- All 14 routes unchanged; no API/accounting/business-logic changes.
- Tests: node --check OK; server 36, reports 69, assistant 14,
  log-redaction 10, MCP token 16 — 0 failed. Headless Chromium:
  desktop/collapsed/mobile-drawer screenshots verified, route active
  state, Esc close, 0 page exceptions (network errors only from
  sandbox-blocked Render calls, honest Local/Offline fallbacks shown).

## v11.1 — AI Ask structured answers (2026-12-20)
- Fix: Ask answers no longer dump raw JSON. Executive/dashboard,
  cashflow, trend, ageing, trial balance, GST/TDS, books status and
  P2P blocks render as KPI cards, tables and monthly bar charts.
- New typo-tolerant monthly receivable/payable intent:
  "create dashboard for monthly receivalbe" (also recievable,
  debtors, dashbord, mothly) returns total + ageing-bucket cards,
  12-month trend chart/table and party ageing table.
- GST/TDS intent checked before payable ageing ("GST payable" chip).
- Tests: assistant 14 (incl. typo + monthly receivable), server 36,
  reports 69, log-redaction 10, MCP token 16 — 0 failed. Playwright
  smoke of 8 questions: cards/tables/bars present, 0 <pre>, no raw
  JSON keys, 0 page errors.

## v11.0 — Help & Knowledge Hub (2026-12-20)
- Floating book icon / ? button open a wide two-pane searchable
  Knowledge Hub (1120px, 85vh; mobile drawer at 360px), context-aware
  to the current route/Purchase/Finance tab.
- Structured content in knowledge-base.js: 35 articles, 85 fields,
  95 don'ts, 37 error codes; honest Server/Local data-source badges;
  flow diagrams, steps, M/O/S field tables, Do/Don't cards, GL tables.
- Instant search (All/Articles/Fields/Errors/Don'ts) with highlighted
  snippets, where-matched badges, arrow-key + Enter, / shortcut, Esc.
- No accounting/API/migration/business-form changes. Tests: node
  --check x3, route/prev-next validation 0 dead links, Playwright
  browser smoke (context GRN, search, filters, mobile) 0 page errors,
  server 36, reports 69, assistant 10, log-redaction 10 — 0 failed.

## v10.9 — AI Assistant tabs + MCP Connector panel (2026-12-20)
- Ask Nexora / MCP Connector tabs; context badge (company + FY + role);
  chips Cashflow/Trend/Open POs/Blocked bills; loading spinner, Cancel
  (AbortController), Copy, Retry.
- MCP panel: live status + latency, Test, endpoint copy, Quick Setup
  snippets (Claude / Claude Code / Cursor JSON) with copy, 25 read-only
  tools list, Recent MCP Activity (last 10, own calls; Admin all).
- Personal MCP token: server generate/rotate/revoke, raw shown once,
  SHA-256 hash + last4 only stored (masters, persisted), bound to user +
  company, role read live; MCP server accepts Bearer nxr_mcp_ via API
  internal verify (service secret), OBO still minted, never forwarded.
- Tests: MCP token 16, server 36, reports 69, assistant 10,
  log-redaction 10, MCP 69, MCP HTTP 25 — 0 failed.

## v10.5 — QA Wave 1 security/integrity/fixtures (2026-12-20)

## v10.6 — QA Wave 2 (2026-12-20)
- Attachments security, approval delegations with SoD, PO/GRN/Bill/
  Payment PDFs, bank HMAC blind index + audited reveal, X-Request-Id
  audit propagation, CSV mid-cell formula guard.
- i18n en/mr/hi (128 keys parity), Documents tab, FIELD_SPEC/coverage,
  full OpenAPI (95 paths/114 ops), schema v11.
- Tests: Wave2 41, P2P 202, PG probe 23 — 0 failed.

- Schema v10: app_user SELECT/INSERT only on P2P tables; SECURITY DEFINER
  p2p_sync_row with session/company checks; 30 posted-immutability guard
  triggers; ON DELETE RESTRICT FKs; partial unique UTR; T099 indexes.
- QA-03 idempotency request-hash mismatch 409; QA-04 optimistic locking
  (expectedVersion/If-Match) 409; QA-07 Buyer/Store/AP roles; QA-08 legacy
  local P2P engine removed; QA-12 Legacy Migration tab wired.
- Fixtures J.1c MAP split, J.3 returns, J.6 planned freight/RCM, J.7 FX;
  E2E T048-T050/T056/T057/T060-T062/T064/T065/T069/T075/T078/T023/T087.
- Tests: P2P 202, server 36, reports 69, assistant 10, log-redaction 10,
  MCP 69, MCP HTTP 22, real-PG probe 21 — 0 failed. STOP before Wave 2.

## v10.0 — P5 Vendor Bill / 3-way match (2026-12-20)
- Server Bills: GRN/SES-linked bill, tolerance block/release, GST ITC/RCM, TDS retro/incremental + LDC, retention, simulate, schema v7. Fixtures J.1a/J.1b/J.2 verified. Tests P2P 115/115. STOP before P6.

## v9.9 — P4 GRN / SES-RA / inventory MAP (2026-12-20)
- Server GRN linked PO (accepted/rejected, tolerance, reversal), inventory MAP, SES/RA with MB + FIM basic, GL Dr Inventory/WIP Cr GRNI via central engine, schema v6, Server GRN + Server SES/RA tabs.

# Nexora Changelog

## P2P P3 — server PR & PO linked documents — 2026-12-20
Schema v5 budgets + pr/po header-item (pr_item_id link) + po_versions.
Number on Submit, approval slabs + SoD, pricing/GST POS, budget
hard-stop, versioning REVISION_PENDING, open-items pickers, doc flow,
Purchase Server PR/PO tabs (v9.8). Tests P2P 60/60. Migration on
deploy (MIGRATE env still set); delete MIGRATE vars after v5 logs.
STOP before P4 (GRN/SES).

## P2P P1–P2 update — multiple plants/branches — 2026-12-20
Schema v4 `p2p_branches` (branch GSTIN/state), branch_id on
vendors/items/numbering/tolerances/approval rules, branch APIs + Server
Branches tab, branch select/filter (v9.7). Migration idempotent on deploy
(MIGRATE env still set); delete MIGRATE_DATABASE_URL + APP_DB_PASSWORD
after logs show schema_migrations v4.

## P2P P2 — server Vendor/Item masters + config — 2026-12-20
Single plant MAIN. Schema v3 tables, numbering/tolerance/approval masters,
maker-checker vendor approval, bank-change Approver-only, masked encrypted
bank account, Purchase tabs Server Vendors/Items/P2P Config (v9.6).
Live DB migration pending Kiran MIGRATE env step; until then /api/p2p = 503.

## D3 dashboards — Executive / Controller / Approvals-Audit — 2026-12-20

Frontend only (`index.html`, `app.js`, `styles.css`); no server/report
calculation changes. API-first via `/api/reports/dashboard|kpis|trend|verify`
and `/api/search/audit-log` with the existing cookie session; Maker/Checker
see a 403 gate (no KPI fetch). Not logged in = clearly labelled demo/local
fallback. NOT AUDIT-READY banner + framework footer on all three.
Approvals pending queue stays honest `available:false` (draft vouchers are
not exposed by the read-only API). No P2P/Statutory/Project dashboards
(F-29/F-30/F-31). Calm black + pale-blue tokens only, Logo A unchanged.

## Visual redesign V1–V5 (black + pale blue, calm UI) — 2026-12-20

Cosmetic only. No accounting logic, API contracts, auth, database, posting
engine, report calculations, roles or audit trail changed. Supersedes the
earlier D2 indigo/violet colourful palette. Not yet pushed/deployed at time
of writing.

### V1 — Tokens, palette, logo concepts (approved by Kiran)
- `design/tokens.css`: dark (default) `--bg #050709`, `--surface #0C1015`,
  `--accent #BFE2FF` (very light blue, one accent hue) + neutrals and muted
  semantic colours; light theme tokens; radius 8/14/999; type scale
  12/14/16/20/28/40; tabular numbers; reduced-motion; focus ring.
- `design/v1-approval.html`: swatch sheet (dark+light), KPI-row + sidebar
  mock, three logo concepts at 16/32/64/512px.
- Logo concepts: A Balanced N (two equal bars = Debit/Credit + rising
  diagonal), B Ledger N, C Nexus N. **Kiran approved palette + Logo A.**
- `DESIGN_GUIDE.md` with computed WCAG contrast table; `BRAND.md` draft.

### V2 — Shell and components
- Tokens embedded at top of `styles.css`; every component colour tokenised;
  V2 override layer for sidebar, topbar, buttons, inputs, tables, cards,
  modals, chips, toasts, P2P tabs.
- Removed: all glows, neon outlines, coloured shadows, gradient headline,
  blue gradient cards, pill-everything shape language. Flat `--surface`,
  1px `--border`, active nav `--accent-tint` + 2px accent bar, primary
  button `--accent`/`--on-accent`.
- Logo A installed in sidebar + favicon; wordmark NEXORA / ERP Finance.
- Removals: topbar "Add user" pill, music-note notifications button;
  "Load sample data" hidden unless `?demo=1` or UI pref `nexora-demo=1`.

### V3 — Layout and hierarchy
- Deleted "Welcome to Nexora" hero + marketing paragraph; compact header
  (Dashboard, period · company · project · as-of subtitle).
- Filter bar: Company, Project, real Period selector (All time / Current FY
  Apr–Mar / Current month / As of date) filtering KPIs, GST/TDS, chart and
  recent vouchers by voucher date. Default All time preserves prior figures.
- KPI row first: Total income, Total expenses, Net profit (+margin %),
  Cash & bank — lakh/crore short form, exact Indian-format detail, delta vs
  previous period with ▲/▼, 6-month sparkline. Second row: Receivables,
  Payables, Vouchers.
- GST & TDS as a normal flat card with the honest "summarises what you
  enter; does not file returns" note.
- Sidebar groups Workspace / Accounting / Procurement / Control, Backup &
  Data below a divider; topbar breadcrumbs left, search + user menu right;
  breadcrumb hard-coded date removed.

### V4 — Logo integration
- `assets/`: logo-mark, logo-horizontal, logo-mono-black, logo-mono-white
  (SVG), favicon.svg + favicon.ico (16/32/48), app-icon-512.png,
  apple-touch-icon.png (180), social-preview.png (1200×630).
- `index.html`: favicon SVG+ICO, apple-touch, theme-color `#050709`,
  Open Graph/Twitter card; new `manifest.webmanifest`.
- `BRAND.md` finalised (meaning, colours, clear-space, min size, do/don't).
- Note: approved geometry's rising diagonal reads as a reversed-N form;
  kept exactly as approved, not altered.

### V5 — QA proof (section 8)

| # | Check | Result |
|---|---|---|
| 1 | Full test suite, same pass count, failing tests listed | **PASS** — `server/test.js` 36 passed/0 failed; `server/test-reports.js` 56/0; `server/test-log-redaction.js` 10/0; `server/test-reports-pg.js` 18/0 on real PostgreSQL 16. Failing tests: **none**. |
| 2 | TB/P&L/BS/cash identical before/after | **PASS** — report suites unchanged (56 + 18 PG tie-outs incl. BS A=L+E, CF closing = BS cash = raw SQL cash); cosmetic diff only. |
| 3 | Contrast report, every token pair | **PASS** — recomputed independently in V5 and matches `DESIGN_GUIDE.md`: dark text/bg 18.42:1, text/surface 17.42:1, text-3/surface 6.10:1, accent/bg 14.93:1, on-accent/accent 14.00:1, positive 10.57:1, negative 8.36:1, warning 11.64:1; light text/bg 18.45:1, accent-text/surface 5.65:1, positive 5.36:1. Only borders (1.25:1 dark, 1.30:1 light) are below 4.5:1 — decorative dividers, never text/icons. |
| 4 | Screenshots 360/768/1280, dark+light (dashboard, vouchers, form, ledger, report, login) | **NOT VERIFIED** — no chromium/firefox/playwright in this environment. Commands below. |
| 5 | Colour-blind simulation screenshot | **NOT VERIFIED** — same tooling gap. Mitigation in design: ▲/▼ + signs + labels, colour never the only signal. |
| 6 | Keyboard-only walkthrough | **NOT VERIFIED** — needs a browser. Focus ring token + `:focus-visible` present in CSS. |
| 7 | Favicon/logo legibility 16/32/64/512 | **PASS** — favicon.ico verified sizes 16/32/48; app-icon 512×512, apple-touch 180×180, social 1200×630 (dimensions re-opened and checked); legibility strip visually inspected in V4 (`design/logo-legibility.png`). |
| 8 | "Load sample data" not visible in production / normal roles | **PASS (static/DOM check)** — both buttons `hidden data-demo-only` in `index.html`; `app.js` unhides only with `?demo=1` or `nexora-demo=1` UI pref. Live role check NOT VERIFIED (no browser/login session here). |
| 9 | No hard-coded colours in components (grep) | **PASS** — 0 hex colours in `app.js`; 0 hex/rgba in `styles.css` outside the token block (lines 43+). |
| 10 | Lighthouse accessibility before/after | **NOT VERIFIED** — no browser/Lighthouse tooling. Command below. |

Commands to close the NOT VERIFIED items once browser tooling exists:

```bash
cd erp-finance-dashboard && python3 -m http.server 8000 &
npx playwright screenshot --viewport-size=1280,900 http://localhost:8000/#dashboard shot-1280.png
npx playwright screenshot --viewport-size=768,1024 http://localhost:8000/#dashboard shot-768.png
npx playwright screenshot --viewport-size=360,740  http://localhost:8000/#dashboard shot-360.png
npx lighthouse http://localhost:8000/ --only-categories=accessibility --output=json
# colour-blind: Chrome DevTools > Rendering > Emulate vision deficiencies
# keyboard: Tab through login, New voucher form, Reports with no mouse
```

## v10.2 — P7 P2P reports/dashboard/worklists
- 17 server P2P reports with GL tie-outs (GRNI, payables, ITC, TDS, retention/advances), CSV export.
- P2P dashboard funnel/KPIs/alerts, role worklists (SoD own-doc exclusion), full document-flow viewer.
- AI assistant + reports p2p-summary: P2P available:true (server-side).

## v10.3 — P8 final: legacy migration + server-only Purchase
- Legacy migration wizard (Admin, dry-run, idempotent import, backup JSON);
  masters flagged isLegacy, documents unlinked legacy, no GL posting.
- Old localStorage P2P forms removed from Purchase tabs (server-only).
- Schema v9 p2p_migration_batches; perf script server/test-perf-p2p.js;
  openapi/p2p.yaml; FIELD_COVERAGE final; TEST_REPORT P8.
