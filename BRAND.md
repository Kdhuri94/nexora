# Nexora Brand

Approved by Kiran 2026-12-20: black + pale blue palette, **Logo A — Balanced N**.

## Meaning
Two equal vertical bars joined by a rising diagonal. The bars are Debit and Credit
in balance; the diagonal is flow and growth; together they form the N of Nexora
(nexus = connected modules). Flat, geometric, one colour — no glow, no gradient.

## Assets (`assets/`)
| File | Use |
|---|---|
| `logo-mark.svg` | Mark only, pale blue on transparent (dark backgrounds) |
| `logo-horizontal.svg` | Mark + NEXORA wordmark + "ERP Finance" tagline (dark) |
| `logo-mono-black.svg` | Single-colour black (light backgrounds, print) |
| `logo-mono-white.svg` | Single-colour white |
| `favicon.svg` / `favicon.ico` | Browser tab (ICO contains 16/32/48) |
| `app-icon-512.png` | PWA / app icon, 512x512, pale blue on #050709 |
| `apple-touch-icon.png` | iOS home screen, 180x180 |
| `social-preview.png` | Open Graph / social card, 1200x630 |

PNG/ICO are rendered from the same geometry as the SVG (supersampled, PIL — no
cairosvg/rsvg in this environment); regenerate from `logo-mark.svg` geometry if
the mark ever changes — do not hand-edit rasters.

## Colours
- Mark: pale blue `#BFE2FF` on near-black `#050709`
- Wordmark: `#F1F5F9`; tagline `#A7B3C0`
- Mono: pure black on white, or pure white on black
- Full token set: `design/tokens.css`, guide: `DESIGN_GUIDE.md`

## Clear space and minimum size
- Clear space on all sides: width of one bar (10/64 of the mark's width).
- Minimum size: 16px digital (favicon), 6mm print. Below that, mark only,
  never the horizontal lockup.
- Legibility verified by rendering at 16/32/64/512px (`design/logo-legibility.png`):
  bars and diagonal stay distinct at 16px.

## Wordmark
NEXORA in a geometric sans, semi-bold, wide letter-spacing (~0.2em), tagline
"ERP Finance" below in secondary text colour. Mark-only for collapsed sidebar.

## Do / Don't
- Do: flat token colours; keep proportions; place on `--bg`/`--surface` or white.
- Don't: glow, gradient, shadow, outline; stretch or rotate; recolour outside
  the palette; busy/photo backgrounds; redraw the diagonal.

Sanity check: plain geometric N from two bars and a diagonal; does not reproduce
any well-known logo's distinctive artwork known to us. Not a trademark search —
do one before commercial launch.
