# V2 shell — black + pale blue (Logo A Balanced N approved)

Cosmetic only. No accounting/API/auth/DB logic changed. Not pushed.

## Applied
- `design/tokens.css` embedded at top of `styles.css`; legacy layout kept, all component colours tokenised, V2 override layer for sidebar/topbar/buttons/inputs/tables/cards/modals/chips/toasts.
- Removed: all gradients, glows/coloured shadows (box-shadow only `none`, modal `--shadow-modal`, active-nav inset 2px accent bar), gradient headline (solid `--text`, page-title size), pill shapes (radius 8 inputs/buttons, 14 cards; 999 only chips/avatars/dots).
- Logo A Balanced N: `assets/logo.svg` + `assets/favicon.svg`; wordmark NEXORA / ERP Finance.
- Chart bars use `--chart-1` / `--chart-neutral-2` via CSS classes (no colours in app.js).

## Removals / hidden (listed per working rules)
- Topbar "Add user" member pill — removed (user management stays in Users view).
- Topbar music-note (♩) notifications button + its click handler — removed (no real notifications).
- "Load sample data" (both buttons) — hidden by default; shown only with `?demo=1` or localStorage UI pref `nexora-demo=1`. Function intact.

## Proof
- Grep outside token block: 0 hex/rgba/gradient in styles.css; 0 hex colours in app.js.
- Tests before: test.js 36 passed, test-reports.js 56 passed. After: same 36 + 56, 0 failed.
- Screenshots NOT VERIFIED: no chromium/firefox/playwright in environment. Command once available:
  `npx playwright screenshot --viewport-size=1280,900 http://localhost:8000/ design/screenshots-v2/dashboard-1280-dark.png` (serve via `python3 -m http.server 8000`), repeat 360,768.
