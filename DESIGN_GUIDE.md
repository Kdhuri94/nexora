# Nexora Design Guide (V1 — black + pale blue, awaiting Kiran approval)

Supersedes the D2 indigo/violet palette. Tokens: `design/tokens.css`.
Approval page: `design/v1-approval.html` (standalone, no CDN).
Direction: calm, precise, premium. ONE accent hue (very light blue) + neutrals.
No glows, no gradient cards/headlines, radius 8px inputs / 14px cards / 999px chips only.
Numbers tabular, Indian format (₹3,44,000.00; tiles ₹3.44 L). Colour never the only signal.

## Contrast ratios (WCAG relative luminance, computed)
### Dark (default)
| Pair | Ratio | Verdict |
|---|---|---|
| text #F1F5F9 / bg #050709 | 18.42:1 | pass |
| text / surface #0C1015 | 17.42:1 | pass |
| text-2 #A7B3C0 / surface | 8.95:1 | pass |
| text-3 #8793A1 / surface | 6.10:1 | pass |
| text-3 / bg | 6.46:1 | pass |
| accent #BFE2FF / bg | 14.93:1 | pass |
| accent / surface | 14.12:1 | pass |
| accent-strong #8CC8FF / surface | 10.74:1 | pass |
| on-accent #05121C / accent | 14.00:1 | pass |
| positive #5ED6A5 / surface | 10.57:1 | pass |
| negative #FF8A80 / surface | 8.36:1 | pass |
| warning #F5C26B / surface | 11.64:1 | pass |
| border #1E2630 / surface | 1.25:1 | **below 4.5:1 — decorative divider only, never text/icon** |
### Light
| Pair | Ratio | Verdict |
|---|---|---|
| text #0B0E12 / bg #F7FAFC | 18.45:1 | pass |
| text / surface #FFFFFF | 19.34:1 | pass |
| text-2 #44505C / surface | 8.24:1 | pass |
| accent-text #1A6AAE / surface | 5.65:1 | pass |
| accent-text / bg | 5.39:1 | pass |
| text / accent-fill #DCEEFF | 16.32:1 | pass |
| positive #0E7A4F / surface | 5.36:1 | pass |
| negative #B3261E / surface | 6.54:1 | pass |
| warning #8A5A00 / surface | 5.93:1 | pass |
| border #D9E3EE / surface | 1.30:1 | **below 4.5:1 — decorative divider only** |

All text/semantic pairs pass 4.5:1 in both themes. Only borders are below,
by design (1px dividers); focus ring uses accent-strong (10.74:1 dark).
