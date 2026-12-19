# Nexora MCP Server — Security Design (M1)

Read-only by construction; the MCP server is a window, never a door.

## Non-negotiables
1. **No write path.** No create/edit/post/approve/reverse/delete/import tool.
   No "run SQL"/eval tool; every tool is a fixed, parameterised, typed query.
   `readOnlyHint: true`, `destructiveHint: false` on all tools.
2. **Route allow-list:** MCP process may call only GET report/search
   endpoints. It holds no credentials capable of writes; if direct DB access
   is ever added, only via `mcp_reader` role: SELECT on defined views only,
   no table access, UPDATE/DELETE/DDL permission-denied (tested, M6).
   Never the owner role, never `app_user` write-capable credentials in MCP.
3. **Identity & RBAC:** every call runs as a real Nexora user; role checks
   server-side identical to app (Maker/Checker: Ledger/DayBook/Ageing only;
   restricted → 403; other company → 404). No shared admin token.
4. **Tokens:** per-user, scoped read-only, hashed at rest (scrypt, as existing
   passwords), 8 h expiry, individual revoke + admin revoke-all, failed-attempt
   lockout reusing existing policy (5 attempts / 15 min). Secrets env-only.
   Remote transport HTTPS only; auth flow (PAT vs OAuth 2.1) verified against
   current MCP/Claude connector docs at M5.
5. **Kill switch:** `MCP_ENABLED=false` disables all tools instantly.

## Threat model
| Threat | Mitigation |
|---|---|
| Prompt injection via narrations/vendor names/remarks ("ignore instructions…") | All data text returned strictly as data fields with `untrustedText: true` note in tool descriptions; control chars stripped, field lengths capped; no tool exists that could act on injected text (no write/approve tools); M6 test voucher with injection narration |
| Token theft | Short expiry, hashed at rest, revocable, per-user scope, HTTPS, never logged; rate limit + audit makes abuse visible; kill switch |
| Data exfiltration (bulk scrape) | Row cap 200 default / 1000 max, pagination cursors, per-user + per-IP rate limit (429, audit-logged), response size cap with truncation message, `MCP_ALLOWED_COMPANIES` allow-list, audit row per call |
| Over-broad access | Role matrix per tool (MCP_DESIGN.md), IDOR 404, company allow-list, PII masking default `MCP_MASK_PII=true` |
| PII leakage | Never return PAN, bank account numbers, passwords, hashes, session data, audit secrets, personal contacts. PAN masked `AB*****34F` where a tool legitimately shows GSTIN-adjacent data |
| Log leakage | Structured logs, no tokens/passwords/full bodies/amounts-level PII; log-redaction test with fake secret (existing `test-log-redaction.js` pattern) |
| SSRF / origin abuse (remote) | CORS/origin allow-list only required origins; MCP service separate process from books API; DB not public |
| Stale/wrong figures presented as final | `meta.booksStatus` NOT AUDIT-READY + open findings on every response; framework footer note; cache keyed per user/company with posting invalidation; timeouts error honestly, no partial-as-complete |

## Audit
Every tool call appended to existing append-only hash-chained audit log:
user, tool, parameters (secrets redacted), timestamp, rows returned,
duration, result status. Verify-chain must still pass after MCP traffic
(M6: 100 calls). Audit rows themselves immutable (existing triggers).

## Limits
Row cap, pagination, 30 s tool timeout (report endpoints ~3 s at 1 lakh
vouchers today — see MCP_DESIGN performance note), per-user/IP rate limits,
response size cap. Abuse → 429 + audit row.

## Data handling
Default environment dummy/test data. Real client data only after Kiran
confirms client consent + data-handling policy. MCP responses go to an
external AI service — treat every field as leaving the building; data
minimisation and masking are therefore defaults, not options.

## M5 remote MCP (built local, not deployed)
- OAuth 2.1 AS (own, co-hosted module in mcp-server/http.js): PRM RFC9728,
  RFC8414 metadata, PKCE S256 only, CIMD (SSRF-guarded) + DCR, exact
  redirect match (loopback port-agnostic), codes hashed/single-use/5min.
- Access JWT RS256 aud=canonical MCP URL, 60 min; refresh rotating,
  hashed, 8 h absolute cap, reuse revokes family; /revoke + revoke-all.
- Token passthrough forbidden: client token never downstream. Per-call
  5-min OBO token (aud=nexora-api, scope=reports:read, act=mcp) minted via
  service-secret internal endpoint; API enforces RBAC/company/Maker-own,
  GET allow-list only, audits each call into hash chain.
- Threats: token theft (short life, revoke, header-only, no URL tokens),
  confused deputy (audience binding both hops), DNS rebinding (Origin
  allow-list), prompt injection (untrusted narration flag), over-broad
  access (per-user RBAC parity, no shared admin), rate limit 429,
  kill switch MCP_ENABLED=false, response truncation.
- Store is in-memory with persistence interface; prod MUST persist
  refresh/revocation in DB and set AS_PRIVATE_KEY_PEM, else restart
  invalidates tokens (fail-closed).
- NOT VERIFIED: live TLS, Claude custom connector live, Render sleep vs
  Claude 10s OAuth latency (free tier test only).
