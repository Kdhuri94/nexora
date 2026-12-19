# Nexora MCP M5 — Remote Auth Design (Step 1 finding, STOP before build)

Status: **PROPOSED, awaiting Kiran approval. No M5 code built.**
Checked 2026-12-20 against current docs (below). Dummy/test data only;
real client data only after client consent + data-handling policy.

## 1. What the current specs/docs require

### MCP Authorization specification (2025-11-25)
Source: https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization

- Authorization is optional in MCP, but HTTP transports SHOULD conform;
  STDIO should not (env credentials instead — our M2–M4 mode stays valid).
- Roles: MCP server = **OAuth 2.1 resource server** (validates tokens,
  never issues them); MCP client = OAuth client; a separate
  **authorization server (AS)** signs users in and issues tokens. AS may be
  co-hosted but is a distinct role.
- MCP server MUST serve **Protected Resource Metadata (RFC 9728)** with
  `authorization_servers` (≥1), via `WWW-Authenticate: Bearer
  resource_metadata="…", scope="…"` on 401 and/or
  `/.well-known/oauth-protected-resource[/mcp]`.
- AS MUST serve RFC 8414 or OIDC discovery metadata, including
  `code_challenge_methods_supported` (PKCE **S256** mandatory; clients must
  refuse if absent).
- Client registration priority: pre-registered > **CIMD** (Client ID
  Metadata Documents, SHOULD) > **DCR** (RFC 7591, MAY, backwards compat).
- Client MUST send RFC 8707 `resource=<canonical MCP URL>` in authorization
  AND token requests. Server MUST validate token audience = itself,
  MUST NOT accept or transit tokens issued for other resources
  (**token passthrough forbidden** — this is exactly Kiran's rule).
- Access token only in `Authorization: Bearer` header, on every request;
  **never in query string**. Invalid/expired → 401; insufficient scope →
  403 `insufficient_scope` + scope challenge.
- AS endpoints HTTPS only; redirect URIs HTTPS or localhost, exact-match;
  short-lived access tokens SHOULD; refresh tokens for public clients MUST
  rotate (or be sender-constrained).
- Confused-deputy warning for MCP servers proxying third-party APIs
  (our downstream Nexora API calls — see §3 OBO design).

### Claude connector authentication docs (updated 2026-12-16)
Source: https://claude.com/docs/connectors/building/authentication
Custom connectors: https://claude.com/docs/connectors/custom/add-unlisted

- Three ways in: **OAuth 2.0 per-user sign-in**, static credential header,
  or no auth. Same infra for claude.ai/Desktop/mobile/Code/Cowork.
- Supported types: `oauth_dcr`, `oauth_cimd`, `oauth_anthropic_creds`
  (directory listings), `custom_connection` (contact Anthropic),
  `static_headers`, `none`. **No `client_credentials` grant.**
- Static headers: available on Free/Pro/Max/Ultra/Team/Enterprise custom
  connectors, but Anthropic explicitly warns: do not use to identify the
  user (shared on Team/Enterprise) — **rejected for Nexora** (per-user RBAC
  is the whole point). No-auth also rejected.
- Claude specifics: 401 required to start sign-in (WWW-Authenticate on 200
  ignored); only **first** `authorization_servers` entry used; `resource`
  in PRM must match the entered MCP URL exactly incl. path; PKCE S256 on
  every authorization request; Claude appends `offline_access` if AS
  advertises it (refresh token); refresh reactive on 401 + proactive ≤5 min
  before expiry; invalid refresh must return `invalid_grant`; rotate
  refresh tokens for public clients; token endpoint must accept
  `application/x-www-form-urlencoded`.
- Redirect URIs to register: hosted Claude apps
  `https://claude.ai/api/mcp/auth_callback`; Claude Code loopback
  `http://localhost/callback` + `http://127.0.0.1/callback`, port-agnostic.
- **Latency limits: 10 s** for discovery/registration/token endpoints,
  30 s refresh. ⚠️ Render free-tier sleep wake-up (~50 s) will break OAuth
  discovery/token calls. Free deploy = test only, expect first-connect
  failures until warm; paid instance decision is Kiran's (ask first).
- Custom connectors by URL: Free (1 connector), Pro, Max, Ultra, Team,
  Enterprise (Owner adds for org, members connect with own account).
  Server must be reachable from Anthropic infrastructure on port 443;
  localhost URLs do not work for hosted Claude.

## 2. Proposed architecture

```
Claude (client) --OAuth 2.1 + PKCE, resource=https://nexora-mcp.onrender.com/mcp-->
Authorization Server (Nexora Auth, co-hosted with books API process? NO —
  separate module/service boundary, own signing keys, own tables)
        | issues access token aud=https://nexora-mcp.onrender.com/mcp, scope=mcp:read
        v
nexora-mcp (separate Render service, Streamable HTTP, resource server)
  - validates iss/aud/exp/scope/signature (JWKS), revocation denylist
  - NEVER forwards client token downstream
  - exchanges identity -> short-lived OBO token (see §3)
        v
nexora-api (existing) -- GET allow-list only, RBAC/company/Maker-own enforced
```

Authorization server choice (decision for Kiran):
- **Option A (recommended for free/dummy): build minimal AS into Nexora**
  reusing existing user accounts/passwords/lockout. Must implement:
  RFC 8414 metadata, /authorize (login+consent, PKCE S256, exact redirect
  match, resource param), /token (form-urlencoded, code+refresh grants,
  rotation), CIMD client fetch+validate (SSRF-guarded) and/or DCR
  /register, JWKS, revocation. This is real security-critical code —
  budget M5 as the biggest step; test list in §6.
- Option B: external IdP (e.g. Keycloak/Auth0 free tier). Less code, but
  user accounts split from Nexora users, free-tier limits/ToS, another
  vendor holding identities; audience mapping often needs custom config.
  Revisit if real clients onboard.

## 3. Token & downstream (OBO) design — Kiran's rules applied

- Access token: JWT, `aud` = canonical MCP URL exactly, `iss` = Nexora AS,
  `sub` = Nexora user id, `scope=mcp:read`, `exp` **60 min** (spec:
  short-lived; Kiran's 8 h becomes the absolute session/refresh cap —
  decision point D1). Refresh token: rotating, reuse = revoke family,
  absolute expiry 8 h, `offline_access` only.
- At rest: refresh tokens + authorization codes stored **hashed** (SHA-256),
  codes single-use ≤5 min, PKCE verifier checked, redirect exact-match.
- Revoke: `/revoke` endpoint + admin "revoke all" (denylist by `jti`/
  token-family, checked on every MCP request); kill switch
  `MCP_ENABLED=false` rejects all tools instantly (503) regardless of token.
- Downstream OBO: MCP service authenticates to Nexora API with its own
  service credential (env secret, rotated; mTLS if platform allows) and
  requests a **5-minute, single-user, read-only** API token
  (`aud=nexora-api`, `sub=<user>`, `scope=reports:read`, `act=mcp`,
  `tool=<tool name>`). API enforces RBAC/company IDOR/Maker-own exactly as
  stdio mode and writes the hash-chained audit row for the call
  (user/tool/params-hash/rows/duration/status) — solving the M2 per-call
  audit gap without MCP holding DB credentials. No shared admin account;
  service credential alone can mint nothing without a validated user token
  presented in the exchange (API verifies AS signature + aud + exp itself).
- Route allow-list in MCP: only the 25 read tools → only existing
  `GET /api/reports/*`, `GET /api/search/*`, `GET /companies|/periods`.
  No generic proxy; POST/PUT/DELETE unreachable by construction.
- Never tokens in query string (reject if present); never log tokens,
  Authorization headers, or bodies; log-redaction test with fake token.

## 4. Transport / network hardening

- Streamable HTTP, HTTPS only (Render TLS), stateless mode preferred;
  if sessions used, session id bound to token `sub`+`jti` — parallel-user
  isolation test mandatory.
- **Origin validation** on every request (DNS-rebinding): if `Origin`
  present and not in allow-list → 403. Host header must match canonical
  host. (Server-side Claude calls may send no Origin — allow absent,
  reject mismatched.)
- Rate limit per user + per IP (429 + audit), request timeout,
  response-size cap with truncation note, row caps as M4 (200/1000).
- CORS: no browser CORS needed for Claude server-side calls; do not enable
  wildcard CORS. PRM document is public config only.

## 5. Deploy (free tier, Kiran performs dashboard steps)

- New Render web service `nexora-mcp` (free), env: `MCP_ENABLED`,
  `MCP_PUBLIC_URL` (canonical, must match PRM `resource` + token `aud`),
  `NEXORA_API_URL`, `MCP_SERVICE_SECRET`, `AS_ISSUER`, `AS_JWKS_URL`.
  No DB credentials, no owner role, no card, no paid plan without asking.
- AS endpoints on existing `nexora-api` service (free) or third service —
  decision D2; either way OAuth endpoint latency vs free sleep (§1) applies.
- Connection guide (M5 deliverable): Claude custom connector URL steps,
  Claude Code `claude mcp add --transport http nexora <url>`, Desktop
  custom connector; stdio config remains for local use.

## 6. M5 test list (from Kiran prompt, unchanged)

No/expired/revoked/wrong-audience token = 401; wrong Origin = 403;
kill switch; rate limit 429; role-matrix parity remote vs stdio (25 tools);
parallel-session isolation; prompt-injection voucher remote; write-path
unreachable; log redaction fake token; audit rows + chain verify;
HTTPS; truncation; whole-DB Dr=Cr and A=L+E unchanged; PKCE downgrade
refused; code replay refused; refresh reuse revokes family; redirect-URI
mismatch refused; CIMD SSRF (private IP client_id) refused.

## 7. Decisions needed from Kiran before build

- D1: access token 60 min + refresh cap 8 h (proposed) vs flat 8 h access.
- D2: AS co-hosted on nexora-api service vs separate free service.
- D3: Option A own AS (recommended) vs Option B external IdP.
- D4: CIMD + DCR both, or CIMD only (Claude falls back to DCR unless AS
  advertises both CIMD values — implement both for compatibility).

Figures are management information from books that are not yet audit-ready; statutory sign-off requires the company's statutory auditor.
