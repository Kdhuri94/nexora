"use strict";
/* Nexora API (node:http, no deps). Every route except /health and
   /auth/login requires a Bearer JWT; permission checked per endpoint;
   company access checked per request (IDOR guard). */
const http = require("node:http");
const crypto = require("node:crypto");
const { HttpError, POLICY, PERMISSIONS, normalizeFramework, frameworkFooter,
  uid, validatePassword, hashPassword,
  verifyPassword, signJwt, verifyJwt, postJournal, reverseVoucher, reports,
  verifyAuditChain } = require("./core");
const { migrateExport } = require("./migrate");
const reportLib = require("./reports");
const searchLib = require("./search");
const assistantLib = require("./assistant");
const p2pLib = require("./p2p");
const p2pReports = require("./p2p-reports");
const wave2 = require("./p2p-wave2");

function createUser(store, actor, { email, name, password, role, companyIds = [], mustChangePassword = false }) {
  validatePassword(password);
  if (store.users.some((u) => u.email === email)) throw new HttpError(409, "Email already exists");
  const user = { id: uid(), email, name, passwordHash: hashPassword(password),
    role, companyIds, failedLogins: 0, lockedUntil: null, active: true, mustChangePassword };
  store.users.push(user);
  store.audit(actor, "user.create", "user", user.id, null, { email, role });
  return user;
}
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || process.env.CORS_ORIGIN || "https://kdhuri94.github.io";
function createApp(store, { secret = process.env.JWT_SECRET, persist = null, pool = null, mcpServiceSecret = process.env.MCP_SERVICE_SECRET } = {}) {
  if (!secret) throw new Error("JWT_SECRET env var is required (never hard-code secrets)");
  let corsHeaders = {};
  const flushedReqs = new WeakSet();
  const flush = async (req) => { if (persist && ["POST","PATCH","DELETE"].includes(req.method) && !flushedReqs.has(req)) { flushedReqs.add(req); await persist({ userId: req._nexoraUser && req._nexoraUser.id }); } };
  const send = async (req, res, status, body, extra = {}) => { await flush(req); res.writeHead(status,
    { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff",
      "X-Request-Id": String(req.headers["x-request-id"] || uid()).slice(0, 128),
      ...corsHeaders, ...extra });
    res.end(JSON.stringify(body)); };
  const readBody = (req) => new Promise((resolve, reject) => {
    let data = ""; req.on("data", (c) => { data += c;
      if (data.length > 16_000_000) reject(new HttpError(413, "Body too large")); });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new HttpError(400, "Invalid JSON")); } }); });
  function auth(req, permission) {
    const cookie = (req.headers.cookie || "").match(/(?:^|;\s*)nexora_session=([^;]+)/);
    const token = cookie ? decodeURIComponent(cookie[1])
      : (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!token) throw new HttpError(401, "Authentication required");
    let payload;
    try { payload = verifyJwt(token, secret); }
    catch (e) { /* OBO token: HMAC with MCP service secret, aud/scope bound */
      if (!mcpServiceSecret) throw e;
      payload = verifyJwt(token, mcpServiceSecret);
      if (payload.act !== "mcp" || payload.aud !== "nexora-api" || payload.scope !== "reports:read")
        throw new HttpError(401, "Invalid OBO token audience/scope");
      const pth = new URL(req.url, "http://x").pathname;
      const allowed = req.method === "GET" && (/^\/api\/(reports|search)\//.test(pth)
        || pth === "/companies" || pth === "/periods");
      if (!allowed) throw new HttpError(403, "OBO token is read-only (GET reports/search only)");
    }
    if (payload.jti && store.revokedTokens && store.revokedTokens.has(payload.jti))
      throw new HttpError(401, "Session logged out");
    const user = store.users.find((u) => u.id === payload.sub && u.active);
    if (!user) throw new HttpError(401, "User not found or inactive");
    if (permission && !(PERMISSIONS[permission] || []).includes(user.role))
      throw new HttpError(403, `Role ${user.role} cannot ${permission}`);
    req._nexoraUser = user;
    return user;
  }
  const companyAccess = (user, companyId) => {
    if (user.role !== "Admin" && !user.companyIds.includes(companyId))
      throw new HttpError(404, "Not found");        // IDOR: do not leak existence
  };
  return http.createServer(async (req, res) => {
    try {
      const origin = req.headers.origin;
      corsHeaders = {};
      if (origin) {
        if (origin !== ALLOWED_ORIGIN) throw new HttpError(403, "CORS: origin not allowed");
        corsHeaders = { "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
          "Access-Control-Allow-Credentials": "true", "Vary": "Origin",
          "Access-Control-Allow-Headers": "Content-Type, X-CSRF-Token, Idempotency-Key, If-Match, X-Request-Id",
          "Access-Control-Expose-Headers": "X-Request-Id",
          "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS" };
      }
      if (req.method === "OPTIONS") { res.writeHead(204, corsHeaders); return res.end(); }
      const url = new URL(req.url, "http://x"), path = url.pathname;
      store._requestId = String(req.headers["x-request-id"] || uid()).slice(0, 128);
      const body = ["POST","PATCH"].includes(req.method) ? await readBody(req) : {};
      if (body && body.expectedVersion === undefined && req.headers["if-match"])
        body.expectedVersion = String(req.headers["if-match"]).replace(/^W\//, "").replace(/^"|"$/g, "");
      // CSRF (double-submit): SameSite=None cross-site cookie => every
      // mutating cookie-authenticated request must echo the nexora_csrf
      // cookie value in X-CSRF-Token. Bearer-only clients are exempt
      // (no ambient cookie authority to abuse).
      if (["POST","PATCH","DELETE"].includes(req.method) && path !== "/auth/login") {
        const cookies = Object.fromEntries((req.headers.cookie || "").split(";")
          .map((c) => c.trim().split(/=(.*)/s).slice(0, 2)).filter((c) => c[0]));
        if (cookies.nexora_session) {
          const sent = req.headers["x-csrf-token"] || "";
          const expected = cookies.nexora_csrf ? decodeURIComponent(cookies.nexora_csrf) : "";
          const a = Buffer.from(sent), b = Buffer.from(expected);
          if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b))
            throw new HttpError(403, "CSRF token missing or invalid");
        }
      }
      if (path === "/health") return send(req, res, 200, { ok: true, service: "nexora-server" });
      if (path === "/auth/login" && req.method === "POST") {
        const user = store.users.find((u) => u.email === body.email && u.active);
        if (user && user.lockedUntil && Date.parse(user.lockedUntil) > Date.now()) {
          store.audit(user, "auth.login.locked", "user", user.id, null, null);
          throw new HttpError(423, "Account locked; try again later"); }
        if (!user || !verifyPassword(body.password || "", user.passwordHash)) {
          if (user) { user.failedLogins += 1;
            if (user.failedLogins >= POLICY.lockoutFails)
              user.lockedUntil = new Date(Date.now() + POLICY.lockoutMinutes * 60000).toISOString();
            store.audit(user, "auth.login.failed", "user", user.id, null,
              { failedLogins: user.failedLogins }); }
          throw new HttpError(401, "Invalid email or password"); }
        user.failedLogins = 0; user.lockedUntil = null;
        store.audit(user, "auth.login", "user", user.id, null, null);
        const token = signJwt({ sub: user.id, role: user.role, jti: uid() }, secret);
        const csrf = crypto.randomBytes(32).toString("hex");
        // Session ONLY in HttpOnly+Secure+SameSite cookie, never localStorage.
        // CSRF cookie is readable by JS by design (double-submit pattern).
        return send(req, res, 200, { user: { id: user.id, email: user.email, role: user.role,
            mustChangePassword: !!user.mustChangePassword }, csrfToken: csrf },
          { "Set-Cookie": [
            `nexora_session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${POLICY.sessionHours * 3600}`,
            `nexora_csrf=${csrf}; Secure; SameSite=None; Path=/; Max-Age=${POLICY.sessionHours * 3600}`] });
      }
      if (path === "/auth/logout" && req.method === "POST") {
        const user = auth(req);
        const cookie = (req.headers.cookie || "").match(/(?:^|;\s*)nexora_session=([^;]+)/);
        const tok = cookie ? decodeURIComponent(cookie[1])
          : (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
        try { const p = verifyJwt(tok, secret);
          if (p.jti) { store.revokedTokens = store.revokedTokens || new Set();
            store.revokedTokens.add(p.jti); } } catch (_) {}
        store.audit(user, "auth.logout", "user", user.id, null, null);
        return send(req, res, 200, { ok: true }, { "Set-Cookie": [
          "nexora_session=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0",
          "nexora_csrf=; Secure; SameSite=None; Path=/; Max-Age=0"] });
      }
      if (path === "/auth/change-password" && req.method === "POST") {
        const user = auth(req);
        if (!verifyPassword(body.currentPassword || "", user.passwordHash))
          throw new HttpError(401, "Current password incorrect");
        validatePassword(body.newPassword);
        user.passwordHash = hashPassword(body.newPassword);
        user.mustChangePassword = false;
        store.audit(user, "auth.password.change", "user", user.id, null, null);
        return send(req, res, 200, { ok: true });
      }
      if (path.startsWith("/internal/mcp/") && req.method === "POST") {
        const given = Buffer.from(req.headers["x-mcp-service-secret"] || "");
        const expect = Buffer.from(mcpServiceSecret || "");
        if (!mcpServiceSecret || given.length !== expect.length || !crypto.timingSafeEqual(given, expect))
          throw new HttpError(401, "Invalid MCP service credential");
        if (path === "/internal/mcp/token/verify") {
          const raw = String(body.token || "");
          const hash = crypto.createHash("sha256").update(raw).digest("hex");
          const rec = (store.masters || []).find((m) => m.entity === "mcp_token"
            && m.data && m.data.hash === hash && !m.data.revokedAt);
          if (!raw.startsWith("nxr_mcp_") || !rec)
            throw new HttpError(401, "Invalid or revoked MCP token");
          const owner = store.users.find((u) => u.id === rec.entityId && u.active);
          if (!owner) throw new HttpError(401, "Token owner inactive");
          rec.data.lastUsedAt = new Date().toISOString();
          return send(req, res, 200, { userId: owner.id, role: owner.role,
            companyId: rec.companyId, scope: "mcp:read" });
        }
        const user = store.users.find((u) => u.id === body.userId && u.active);
        if (!user) throw new HttpError(404, "User not found or inactive");
        if (path === "/internal/mcp/obo") {
          const token = signJwt({ sub: user.id, role: user.role, jti: uid(),
            aud: "nexora-api", scope: "reports:read", act: "mcp",
            tool: String(body.tool || "").slice(0, 64) }, mcpServiceSecret, 5 / 60);
          return send(req, res, 200, { token, expiresIn: 300 });
        }
        if (path === "/internal/mcp/audit") {
          store.audit(user, "mcp.call", "mcp", String(body.tool || "unknown").slice(0, 64),
            null, { status: body.status, rows: body.rows, durationMs: body.durationMs,
              paramsHash: String(body.paramsHash || "").slice(0, 64) });
          return send(req, res, 200, { ok: true, chain: verifyAuditChain(store.auditLog) });
        }
        throw new HttpError(404, "Route not found");
      }
      if (path === "/vouchers" && req.method === "POST") {
        const user = auth(req, "voucher:create"); companyAccess(user, body.companyId);
        const v = postJournal(store, user, { ...body, status: "Draft", source: "manual" });
        return send(req, res, 201, { voucher: v });
      }
      const approve = path.match(/^\/vouchers\/([^/]+)\/approve$/);
      if (approve && req.method === "POST") {
        const user = auth(req, "voucher:approve");
        const v = store.vouchers.find((x) => x.id === approve[1]);
        if (!v) throw new HttpError(404, "Not found");
        companyAccess(user, v.companyId);
        if (v.createdBy === user.id)
          throw new HttpError(403, "Segregation of duties: creator cannot approve own voucher");
        if (v.status !== "Draft") throw new HttpError(409, "Voucher is not Draft");
        v.status = "Posted"; v.approvedBy = user.id;
        store.audit(user, "voucher.approve", "voucher", v.id, { status: "Draft" }, { status: "Posted" });
        return send(req, res, 200, { voucher: v });
      }
      const reverse = path.match(/^\/vouchers\/([^/]+)\/reverse$/);
      if (reverse && req.method === "POST") {
        const user = auth(req, "voucher:reverse");
        const v = store.vouchers.find((x) => x.id === reverse[1]);
        if (!v) throw new HttpError(404, "Not found");
        companyAccess(user, v.companyId);
        return send(req, res, 201, { reversal: reverseVoucher(store, user, v.id, body.date) });
      }
      const getVoucher = path.match(/^\/vouchers\/([^/]+)$/);
      if (getVoucher && req.method === "GET") {
        const user = auth(req, "voucher:read");
        const v = store.vouchers.find((x) => x.id === getVoucher[1]);
        if (!v) throw new HttpError(404, "Not found");
        companyAccess(user, v.companyId);
        return send(req, res, 200, { voucher: v,
          lines: store.journalLines.filter((l) => l.voucherId === v.id) });
      }
      if (path === "/companies" && req.method === "GET") {
        const user = auth(req, "report:read");
        return send(req, res, 200, { companies: store.companies.filter(
          (c) => user.role === "Admin" || user.companyIds.includes(c.id)) });
      }
      if (path === "/periods" && req.method === "GET") {
        const user = auth(req, "report:read");
        const companyId = url.searchParams.get("companyId");
        if (!companyId) throw new HttpError(400, "companyId is required");
        companyAccess(user, companyId);
        return send(req, res, 200, { periods: store.periods
          .filter((p) => p.companyId === companyId)
          .map((p) => ({ id: p.id, companyId: p.companyId, fy: p.fy,
            periodStart: p.periodStart, periodEnd: p.periodEnd, status: p.status })) });
      }
      if (path === "/ledgers" && req.method === "GET") {
        const user = auth(req, "report:read");
        const companyId = url.searchParams.get("companyId");
        companyAccess(user, companyId);
        return send(req, res, 200, { ledgers: store.ledgers.filter((l) => l.companyId === companyId) });
      }
      const reportMatch = path.match(/^\/api\/reports\/([a-z0-9-]+)$/);
      if ((reportMatch || path === "/reports/trial-balance") && req.method === "GET") {
        const name = reportMatch ? reportMatch[1] : "trial-balance";
        const build = reportLib.REPORTS[name];
        if (!build) throw new HttpError(404, "Report not found");
        const basic = reportLib.BASIC_REPORTS.includes(name);
        const user = auth(req, basic ? "report:basic" : "report:restricted");
        const companyId = url.searchParams.get("companyId");
        if (!companyId) throw new HttpError(400, "companyId is required");
        companyAccess(user, companyId);
        const filters = reportLib.parseFilters(Object.fromEntries(url.searchParams));
        const ds = pool
          ? await reportLib.fetchDataset(pool, companyId, { audit: name === "verify" })
          : reportLib.datasetFromStore(store, companyId);
        ds.viewer = { id: user.id, role: user.role };
        if (name === "p2p-summary") { try { p2pLib.ensureP2P(store); ds.p2pDashboard = p2pReports.dashboard(store, companyId, {}); } catch (_) {} }
        const result = build(ds, filters);
        const framework = normalizeFramework(ds.framework);
        const meta = { report: name, companyId, source: ds.source,
          framework, footerNote: frameworkFooter(framework),
          indAsOnlyItems: framework === "Ind AS" ? reportLib.IND_AS_ONLY_ITEMS : [],
          from: filters.from, to: filters.to, fy: filters.fy,
          generatedAt: new Date().toISOString(), generatedBy: user.email };
        if (!reportMatch)   // legacy shape for existing frontend panel
          return send(req, res, 200, { ...meta,
            trialBalance: { rows: result.rows.map((r) => ({ ledger: r.ledger,
                group: r.group, root: r.root, balancePaise: r.balancePaise })),
              totalDebitPaise: result.totals.totalDebitPaise,
              totalCreditPaise: result.totals.totalCreditPaise } });
        return send(req, res, 200, { ...meta, ...result, framework: meta.framework,
          footerNote: meta.footerNote, indAsOnlyItems: meta.indAsOnlyItems });
      }
      /* M4 read-only search: fixed filters, pagination caps, Maker/Checker
         own vouchers only, PII masked, narration flagged untrusted. */
      const searchMatch = path.match(/^\/api\/search\/(vouchers|ledgers|parties|find-amount|audit-log)$/);
      const searchVoucher = path.match(/^\/api\/search\/vouchers\/([^/]+)$/);
      if ((searchMatch || searchVoucher) && req.method === "GET") {
        const kind = searchVoucher ? "voucher" : searchMatch[1];
        const user = auth(req, kind === "audit-log" ? "audit:read" : "voucher:read");
        const companyId = url.searchParams.get("companyId");
        if (!companyId) throw new HttpError(400, "companyId is required");
        companyAccess(user, companyId);
        const f = searchLib.parseSearch(Object.fromEntries(url.searchParams));
        const ds = pool
          ? await reportLib.fetchDataset(pool, companyId,
              { audit: kind === "audit-log" || kind === "voucher" })
          : reportLib.datasetFromStore(store, companyId);
        if (!pool) ds.auditLog = store.auditLog;
        ds.viewer = { id: user.id, role: user.role };
        const result = kind === "vouchers" ? searchLib.searchVouchers(ds, f)
          : kind === "voucher" ? searchLib.getVoucher(ds, decodeURIComponent(searchVoucher[1]))
          : kind === "ledgers" ? searchLib.searchLedgers(ds, f)
          : kind === "parties" ? searchLib.searchParties(ds, f)
          : kind === "find-amount" ? searchLib.findAmount(ds, f)
          : searchLib.auditLog(ds, f);
        const framework = normalizeFramework(ds.framework);
        return send(req, res, 200, { search: kind, companyId, source: ds.source,
          framework, footerNote: frameworkFooter(framework),
          generatedAt: new Date().toISOString(), generatedBy: user.email, ...result });
      }
      /* Personal MCP access token (read-only): raw token shown ONCE at
         generate/rotate; only SHA-256 hash + last4 stored (masters table,
         persisted). Bound to user + company; role read live at verify. */
      if (path === "/api/mcp/token" && req.method === "GET") {
        const user = auth(req, "report:read");
        const rec = (store.masters || []).find((m) => m.entity === "mcp_token" && m.entityId === user.id);
        if (!rec || rec.data.revokedAt) return send(req, res, 200, { token: null, role: user.role });
        const co = store.companies.find((c) => c.id === rec.companyId);
        return send(req, res, 200, { token: { masked: "nxr_mcp_••••••••••••" + rec.data.last4,
          last4: rec.data.last4, createdAt: rec.data.createdAt,
          lastUsedAt: rec.data.lastUsedAt || null, companyId: rec.companyId,
          companyName: co ? co.name : null, role: user.role, scope: "mcp:read" } });
      }
      if (path === "/api/mcp/token" && req.method === "POST") {
        const user = auth(req, "report:read");
        const companyId = body.companyId || (user.companyIds && user.companyIds[0])
          || (user.role === "Admin" && store.companies[0] && store.companies[0].id);
        if (!companyId) throw new HttpError(400, "companyId is required");
        companyAccess(user, companyId);
        const raw = "nxr_mcp_" + crypto.randomBytes(24).toString("base64url");
        const data = { hash: crypto.createHash("sha256").update(raw).digest("hex"),
          last4: raw.slice(-4), createdAt: new Date().toISOString(),
          lastUsedAt: null, revokedAt: null, scope: "mcp:read" };
        store.masters = store.masters || [];
        let rec = store.masters.find((m) => m.entity === "mcp_token" && m.entityId === user.id);
        const rotated = !!(rec && !rec.data.revokedAt);
        if (!rec) { rec = { companyId, entity: "mcp_token", entityId: user.id, data };
          store.masters.push(rec); }
        else { rec.companyId = companyId; rec.data = data; }
        store.audit(user, rotated ? "mcp.token.rotate" : "mcp.token.generate",
          "mcp_token", user.id, null, { last4: data.last4, companyId });
        return send(req, res, 201, { token: raw, masked: "nxr_mcp_••••••••••••" + data.last4,
          last4: data.last4, companyId, role: user.role, scope: "mcp:read",
          note: "Shown once — copy it now. Only its hash is stored." });
      }
      if (path === "/api/mcp/token/revoke" && req.method === "POST") {
        const user = auth(req, "report:read");
        const rec = (store.masters || []).find((m) => m.entity === "mcp_token" && m.entityId === user.id);
        if (rec && !rec.data.revokedAt) { rec.data.revokedAt = new Date().toISOString();
          rec.data.hash = null;
          store.audit(user, "mcp.token.revoke", "mcp_token", user.id, null, { last4: rec.data.last4 }); }
        return send(req, res, 200, { ok: true, token: null });
      }
      if (path === "/api/mcp/activity" && req.method === "GET") {
        const user = auth(req, "report:read");
        const rows = (store.auditLog || [])
          .filter((a) => a.action === "mcp.call" && (user.role === "Admin" || a.userId === user.id))
          .slice(-10).reverse()
          .map((a) => ({ at: a.at, user: a.userEmail, tool: a.entityId,
            status: a.newValue ? a.newValue.status : null,
            durationMs: a.newValue ? a.newValue.durationMs : null }));
        return send(req, res, 200, { rows });
      }
      if (path === "/api/assistant/ask" && req.method === "POST") {
        if (process.env.ASSISTANT_ENABLED === "false") throw new HttpError(503, "Assistant disabled");
        const user = auth(req, "report:read");
        const nowMs = Date.now();
        store._assistantHits = store._assistantHits || new Map();
        const hits = (store._assistantHits.get(user.id) || []).filter(t => nowMs - t < 60000);
        if (hits.length >= 30) throw new HttpError(429, "Rate limit: try again in a minute");
        hits.push(nowMs); store._assistantHits.set(user.id, hits);
        const companyId = body.companyId || (user.companyIds && user.companyIds[0]);
        if (!companyId) throw new HttpError(400, "companyId is required");
        companyAccess(user, companyId);
        const ds = pool ? await reportLib.fetchDataset(pool, companyId, {}) : reportLib.datasetFromStore(store, companyId);
        if (!pool) ds.auditLog = store.auditLog;
        ds.viewer = { id: user.id, role: user.role };
        try { p2pLib.ensureP2P(store); ds.p2pDashboard = p2pReports.dashboard(store, companyId, {}); } catch (_) {}
        const result = assistantLib.ask(ds, user, String(body.question || ""));
        store.audit(user, "assistant.ask", "assistant", companyId, null, { intent: result.intent, source: result.source });
        return send(req, res, result.status || 200, result);
      }

      /* P2: server P2P masters + config. Multiple plants/branches.
         Schema v4 required in PostgreSQL; before MIGRATE env step the
         endpoints answer 503 instead of silently using local data. */
      if (path.startsWith("/api/p2p/")) {
        p2pLib.ensureP2P(store);
        const needCompany = (cid) => {
          if (!cid) throw new HttpError(400, "companyId is required");
          companyAccess(user, cid); return cid; };
        let user;
        const isWrite = ["POST", "PATCH", "DELETE"].includes(req.method);
        if (isWrite) {
          const nowMs = Date.now();
          store._p2pHits = store._p2pHits || new Map();
          /* Hash the full credential: a cookie prefix is identical across
             users (JWT header), which made the limit effectively global. */
          const key = crypto.createHash("sha256")
            .update(req.headers.authorization || req.headers.cookie || "anon").digest("hex");
          const hits = (store._p2pHits.get(key) || []).filter((t) => nowMs - t < 60000);
          if (hits.length >= 120) throw new HttpError(429, "Rate limit: try again in a minute");
          hits.push(nowMs); store._p2pHits.set(key, hits);
        }
        const schemaGate = () => {
          if (pool && store.p2pSchemaReady === false)
            throw new HttpError(503, "P2P schema v5 (PR/PO documents) not migrated yet: MIGRATE_DATABASE_URL (owner) + APP_DB_PASSWORD in Render, deploy once, then remove both");
        };
        let m;
        if (path === "/api/p2p/migration/import-legacy" && req.method === "POST") {
          user = auth(req, "p2p:config:write"); const cid = needCompany(body.companyId);
          schemaGate();
          const dryRun = url.searchParams.get("dryRun") === "true" || body.dryRun === true;
          const out = p2pLib.importLegacy(store, user, cid, body.data || body,
            { dryRun, secret, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, dryRun || out.idempotent ? 200 : 201, out);
        }
        if (path === "/api/p2p/branches" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          schemaGate();
          const rows = store.p2pBranches.filter((b) => b.companyId === cid && !b.isDeleted);
          return send(req, res, 200, p2pLib.listPage(rows, Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/branches" && req.method === "POST") {
          user = auth(req, "p2p:config:write"); const cid = needCompany(body.companyId);
          schemaGate();
          const out = p2pLib.createBranch(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/branches\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); schemaGate();
          const row = store.p2pBranches.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { branch: row });
        }
        if ((m = path.match(/^\/api\/p2p\/branches\/([^/]+)$/)) && req.method === "PATCH") {
          user = auth(req, "p2p:config:write"); schemaGate();
          const row = store.p2pBranches.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.updateBranch(store, user, row.companyId, row.id, body));
        }
        if (path === "/api/p2p/vendors" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          schemaGate();
          const q = (url.searchParams.get("q") || "").toLowerCase();
          const status = url.searchParams.get("status");
          const branchId = url.searchParams.get("branchId");
          const rows = store.p2pVendors.filter((v) => v.companyId === cid && !v.isDeleted
            && (!branchId || v.branchId === branchId || v.plant === branchId.toUpperCase())
            && (!status || v.approvalStatus === status || v.status === status)
            && (!q || [v.code, v.name, v.gstin, v.pan].join(" ").toLowerCase().includes(q)))
            .map(p2pLib.publicVendor);
          return send(req, res, 200, { plants: store.p2pBranches.filter((b) => b.companyId === cid && !b.isDeleted).map((b) => b.code), ...p2pLib.listPage(rows, Object.fromEntries(url.searchParams)) });
        }
        if (path === "/api/p2p/vendors" && req.method === "POST") {
          user = auth(req, "p2p:master:create"); const cid = needCompany(body.companyId);
          schemaGate();
          const out = p2pLib.createVendor(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] }, secret);
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/vendors\/([^/]+)\/approve$/)) && req.method === "POST") {
          user = auth(req);
          const v = store.p2pVendors.find((x) => x.id === m[1]);
          if (!v) throw new HttpError(404, "Not found");
          needCompany(v.companyId); schemaGate();
          return send(req, res, 200, { vendor: p2pLib.approveVendor(store, user, v.companyId, v.id, body) });
        }
        if ((m = path.match(/^\/api\/p2p\/(vendors|items)\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); schemaGate();
          const coll = m[1] === "vendors" ? store.p2pVendors : store.p2pItems;
          const row = coll.find((x) => x.id === m[2] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, m[1] === "vendors"
            ? { vendor: p2pLib.publicVendor(row) } : { item: row });
        }
        if ((m = path.match(/^\/api\/p2p\/(vendors|items)\/([^/]+)$/)) && req.method === "PATCH") {
          user = auth(req, "p2p:master:create"); schemaGate();
          const coll = m[1] === "vendors" ? store.p2pVendors : store.p2pItems;
          const row = coll.find((x) => x.id === m[2] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          const cr = p2pLib.requestChange(store, user, row.companyId,
            m[1] === "vendors" ? "vendor" : "item", row.id,
            { ...(body.changes || body), ...(body.expectedVersion !== undefined ? { expectedVersion: body.expectedVersion } : {}) });
          return send(req, res, 201, { changeRequest: cr });
        }
        if (path === "/api/p2p/items" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          schemaGate();
          const q = (url.searchParams.get("q") || "").toLowerCase();
          const branchId = url.searchParams.get("branchId");
          const rows = store.p2pItems.filter((i) => i.companyId === cid && !i.isDeleted
            && (!branchId || i.branchId === branchId || i.plant === branchId.toUpperCase())
            && (!q || [i.code, i.name, i.hsnSac, i.materialGroup].join(" ").toLowerCase().includes(q)));
          return send(req, res, 200, { plants: store.p2pBranches.filter((b) => b.companyId === cid && !b.isDeleted).map((b) => b.code), ...p2pLib.listPage(rows, Object.fromEntries(url.searchParams)) });
        }
        if (path === "/api/p2p/items" && req.method === "POST") {
          user = auth(req, "p2p:master:create"); const cid = needCompany(body.companyId);
          schemaGate();
          const out = p2pLib.createItem(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if (path === "/api/p2p/change-requests" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          schemaGate();
          const rows = store.p2pMasterChanges.filter((c) => c.companyId === cid)
            .map((c) => ({ ...c, changes: Object.fromEntries(Object.entries(c.changes || {})
              .map(([k, v]) => [k, k === "bankAccount" ? "****" + String(v).slice(-4) : v])) }));
          return send(req, res, 200, p2pLib.listPage(rows, Object.fromEntries(url.searchParams)));
        }
        if ((m = path.match(/^\/api\/p2p\/change-requests\/([^/]+)\/(approve|reject)$/)) && req.method === "POST") {
          user = auth(req, "p2p:master:approve"); schemaGate();
          const cr = store.p2pMasterChanges.find((x) => x.id === m[1]);
          if (!cr) throw new HttpError(404, "Not found");
          needCompany(cr.companyId);
          return send(req, res, 200, p2pLib.decideChange(store, user, cr.id, m[2] === "approve", secret));
        }
        if (path === "/api/p2p/config" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          schemaGate();
          return send(req, res, 200, { plants: store.p2pBranches.filter((b) => b.companyId === cid && !b.isDeleted).map((b) => b.code),
            branches: store.p2pBranches.filter((b) => b.companyId === cid && !b.isDeleted), companyId: cid,
            numbering: store.p2pNumbering.filter((x) => x.companyId === cid),
            tolerances: store.p2pTolerances.filter((x) => x.companyId === cid),
            approvalRules: store.p2pApprovalRules.filter((x) => x.companyId === cid) });
        }
        if (path === "/api/p2p/config/seed-defaults" && req.method === "POST") {
          user = auth(req, "p2p:config:write"); const cid = needCompany(body.companyId);
          schemaGate();
          return send(req, res, 200, { created: p2pLib.seedDefaults(store, user, cid) });
        }
        if ((m = path.match(/^\/api\/p2p\/config\/(numbering|tolerances|approval-rules)$/)) && req.method === "POST") {
          user = auth(req, "p2p:config:write"); const cid = needCompany(body.companyId);
          schemaGate();
          return send(req, res, 200, { row: p2pLib.upsertConfig(store, user, cid, m[1], body) });
        }

        if (path === "/api/p2p/config/tds-sections" && req.method === "POST") {
          user = auth(req, "p2p:config:write"); const cid = needCompany(body.companyId);
          schemaGate();
          return send(req, res, 200, { row: p2pLib.upsertTdsSection(store, user, cid, body) });
        }
        if (path === "/api/p2p/config/tds-sections" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          schemaGate();
          return send(req, res, 200, p2pLib.listPage(
            store.p2pTdsSections.filter((x) => x.companyId === cid && !x.isDeleted),
            Object.fromEntries(url.searchParams)));
        }

        /* P3: PR & PO linked documents */
        const docGate = () => { schemaGate();
          if (pool && store.p2pDocSchemaReady === false)
            throw new HttpError(503, "P2P schema v5 (PR/PO) not migrated yet: MIGRATE_DATABASE_URL (owner) + APP_DB_PASSWORD in Render, deploy once, then remove both"); };
        if (path === "/api/p2p/budgets" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          docGate();
          return send(req, res, 200, p2pLib.listPage(
            store.p2pBudgets.filter((b) => b.companyId === cid && !b.isDeleted),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/budgets" && req.method === "POST") {
          user = auth(req, "p2p:config:write"); const cid = needCompany(body.companyId);
          docGate();
          return send(req, res, 201, { budget: p2pLib.upsertBudget(store, user, cid, body) });
        }
        if (path === "/api/p2p/pr/open-items" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          docGate();
          return send(req, res, 200, p2pLib.listPage(
            p2pLib.openPrItems(store, cid, Object.fromEntries(url.searchParams)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/po/open-items" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          docGate();
          return send(req, res, 200, p2pLib.listPage(
            p2pLib.openPoItems(store, cid, Object.fromEntries(url.searchParams)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/pr" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          docGate();
          const status = url.searchParams.get("status");
          const rows = store.p2pPrs.filter((x) => x.companyId === cid && !x.isDeleted
            && (!status || x.status === status)).map((x) => p2pLib.prView(store, x));
          return send(req, res, 200, p2pLib.listPage(rows, Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/pr" && req.method === "POST") {
          user = auth(req, "p2p:pr:create"); const cid = needCompany(body.companyId);
          docGate();
          const out = p2pLib.createPR(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/pr\/([^/]+)\/(submit|approve|reject|return|cancel)$/)) && req.method === "POST") {
          user = ["submit","cancel"].includes(m[2]) ? auth(req, "p2p:pr:create") : auth(req);
          docGate();
          const row = store.p2pPrs.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.transitionPR(store, user, row.id, m[2], body));
        }
        if ((m = path.match(/^\/api\/p2p\/pr\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); docGate();
          const row = store.p2pPrs.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { pr: p2pLib.prView(store, row) });
        }
        if (path === "/api/p2p/po" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          docGate();
          const status = url.searchParams.get("status");
          const rows = store.p2pPos.filter((x) => x.companyId === cid && !x.isDeleted
            && (!status || x.status === status)).map((x) => p2pLib.poView(store, x));
          return send(req, res, 200, p2pLib.listPage(rows, Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/po" && req.method === "POST") {
          user = auth(req, "p2p:po:create"); const cid = needCompany(body.companyId);
          docGate();
          const out = p2pLib.createPO(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/po\/([^/]+)\/(submit|approve|reject|return|send|acknowledge|short-close|cancel)$/)) && req.method === "POST") {
          user = ["submit", "send", "acknowledge", "cancel"].includes(m[2])
            ? auth(req, "p2p:po:create") : auth(req);
          docGate();
          const row = store.p2pPos.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.transitionPO(store, user, row.id, m[2], body));
        }
        if ((m = path.match(/^\/api\/p2p\/po\/([^/]+)\/versions$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); docGate();
          const row = store.p2pPos.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { rows: store.p2pPoVersions
            .filter((v) => v.poId === row.id)
            .map((v) => ({ ...v, snapshot: typeof v.snapshot === "string" ? JSON.parse(v.snapshot || "{}") : (v.snapshot || {}) })) });
        }
        if ((m = path.match(/^\/api\/p2p\/po\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); docGate();
          const row = store.p2pPos.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { po: p2pLib.poView(store, row) });
        }
        if ((m = path.match(/^\/api\/p2p\/po\/([^/]+)$/)) && req.method === "PATCH") {
          user = auth(req, "p2p:po:create"); docGate();
          const row = store.p2pPos.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.updatePO(store, user, row.id, body));
        }


        /* Purchase Flow Phase 1 (education): RFQ + Comparative */
        const rfqGate = () => { docGate();
          if (pool && store.p2pRfqSchemaReady === false)
            throw new HttpError(503, "P2P schema v12 (RFQ/Comparative) not migrated yet: owner migration on deploy, then remove MIGRATE env vars"); };
        if (path === "/api/p2p/rfq/open-pr-items" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          rfqGate();
          return send(req, res, 200, p2pLib.listPage(
            p2pLib.openRfqPrItems(store, cid, Object.fromEntries(url.searchParams)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/rfq" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          rfqGate();
          const status = url.searchParams.get("status");
          const rows = (store.p2pRfqs || []).filter((x) => x.companyId === cid && !x.isDeleted
            && (!status || x.status === status)).map((x) => p2pLib.rfqView(store, x));
          return send(req, res, 200, p2pLib.listPage(rows, Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/rfq" && req.method === "POST") {
          user = auth(req, "p2p:po:create"); const cid = needCompany(body.companyId);
          rfqGate();
          const out = p2pLib.createRFQ(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/rfq\/([^/]+)\/(submit|approve|reject|return|cancel)$/)) && req.method === "POST") {
          user = ["submit", "cancel"].includes(m[2]) ? auth(req, "p2p:po:create") : auth(req);
          rfqGate();
          const row = (store.p2pRfqs || []).find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.transitionRFQ(store, user, row.id, m[2], body));
        }
        if ((m = path.match(/^\/api\/p2p\/rfq\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); rfqGate();
          const row = (store.p2pRfqs || []).find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { rfq: p2pLib.rfqView(store, row) });
        }
        if (path === "/api/p2p/comparative" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          rfqGate();
          const status = url.searchParams.get("status");
          const rows = (store.p2pComparatives || []).filter((x) => x.companyId === cid && !x.isDeleted
            && (!status || x.status === status)).map((x) => p2pLib.comparativeView(store, x));
          return send(req, res, 200, p2pLib.listPage(rows, Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/comparative" && req.method === "POST") {
          user = auth(req, "p2p:po:create"); const cid = needCompany(body.companyId);
          rfqGate();
          const out = p2pLib.createComparative(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/comparative\/([^/]+)\/create-po$/)) && req.method === "POST") {
          user = auth(req, "p2p:po:create"); rfqGate();
          const row = (store.p2pComparatives || []).find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          const out = p2pLib.createPoFromComparative(store, user, row.id,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/comparative\/([^/]+)\/(select|submit|approve|reject|return|cancel)$/)) && req.method === "POST") {
          user = ["select", "submit", "cancel"].includes(m[2]) ? auth(req, "p2p:po:create") : auth(req);
          rfqGate();
          const row = (store.p2pComparatives || []).find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.transitionComparative(store, user, row.id, m[2], body));
        }
        if ((m = path.match(/^\/api\/p2p\/comparative\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); rfqGate();
          const row = (store.p2pComparatives || []).find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { comparative: p2pLib.comparativeView(store, row) });
        }

        /* P4: GRN / SES-RA / inventory */
        const grnGate = () => { docGate();
          if (pool && store.p2pGrnSchemaReady === false)
            throw new HttpError(503, "P2P schema v6 (GRN/SES) not migrated yet: MIGRATE_DATABASE_URL (owner) + APP_DB_PASSWORD in Render, deploy once, then remove both"); };
        if (path === "/api/p2p/inventory" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          grnGate();
          return send(req, res, 200, p2pLib.listPage(
            store.p2pInventory.filter((x) => x.companyId === cid && !x.isDeleted),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/inventory/issue" && req.method === "POST") {
          user = auth(req, "p2p:grn:create");
          const cid = needCompany(body.companyId); grnGate();
          return send(req, res, 200, p2pLib.issueStock(store, user, cid, body));
        }
        if (path === "/api/p2p/grn" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          grnGate();
          const status = url.searchParams.get("status");
          return send(req, res, 200, p2pLib.listPage(
            store.p2pGrns.filter((x) => x.companyId === cid && !x.isDeleted
              && (!status || x.status === status)).map((x) => p2pLib.grnView(store, x)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/grn" && req.method === "POST") {
          user = auth(req, "p2p:grn:create"); const cid = needCompany(body.companyId);
          grnGate();
          const out = p2pLib.createGRN(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/grn\/([^/]+)\/(post|reverse)$/)) && req.method === "POST") {
          user = auth(req, m[2] === "reverse" ? "p2p:doc:approve" : "p2p:grn:create");
          grnGate();
          const row = store.p2pGrns.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, m[2] === "post"
            ? p2pLib.postGRN(store, user, row.id, body)
            : p2pLib.reverseGRN(store, user, row.id, body));
        }
        if ((m = path.match(/^\/api\/p2p\/grn\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); grnGate();
          const row = store.p2pGrns.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { grn: p2pLib.grnView(store, row) });
        }
        if (path === "/api/p2p/ses" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          grnGate();
          const status = url.searchParams.get("status");
          return send(req, res, 200, p2pLib.listPage(
            store.p2pSes.filter((x) => x.companyId === cid && !x.isDeleted
              && (!status || x.status === status)).map((x) => p2pLib.sesView(store, x)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/ses" && req.method === "POST") {
          user = auth(req, "p2p:ses:create"); const cid = needCompany(body.companyId);
          grnGate();
          const out = p2pLib.createSES(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/ses\/([^/]+)\/(submit|certify|accept|post|reverse)$/)) && req.method === "POST") {
          user = ["submit", "post"].includes(m[2]) ? auth(req, "p2p:ses:create")
            : m[2] === "reverse" ? auth(req, "p2p:doc:approve") : auth(req);
          grnGate();
          const row = store.p2pSes.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.transitionSES(store, user, row.id, m[2], body));
        }
        if ((m = path.match(/^\/api\/p2p\/ses\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); grnGate();
          const row = store.p2pSes.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { ses: p2pLib.sesView(store, row) });
        }
        if ((m = path.match(/^\/api\/p2p\/po\/([^/]+)\/fim-reconciliation$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); grnGate();
          const cid = needCompany(url.searchParams.get("companyId"));
          return send(req, res, 200, p2pLib.fimReconciliation(store, cid, m[1]));
        }

        /* P5: Vendor Bill / 3-way match */
        const billGate = () => { grnGate();
          if (pool && store.p2pBillSchemaReady === false)
            throw new HttpError(503, "P2P schema v7 (Vendor Bill) not migrated yet: MIGRATE_DATABASE_URL (owner) + APP_DB_PASSWORD in Render, deploy once, then remove both"); };
        if (path === "/api/p2p/bills/open-items" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          billGate();
          return send(req, res, 200, p2pLib.listPage(
            p2pLib.openBillableItems(store, cid, Object.fromEntries(url.searchParams)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/bills/open-for-payment" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          billGate();
          const rows = store.p2pBills.filter((x) => x.companyId === cid && !x.isDeleted
            && ["POSTED","RELEASED","PARTIALLY_PAID"].includes(x.status) && !x.paymentHold)
            .map((x) => p2pLib.billView(store, x));
          return send(req, res, 200, p2pLib.listPage(rows, Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/bills/simulate" && req.method === "POST") {
          user = auth(req, "p2p:read"); const cid = needCompany(body.companyId);
          billGate();
          return send(req, res, 200, p2pLib.simulateBill(store, cid, body));
        }
        if (path === "/api/p2p/bills" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          billGate();
          const status = url.searchParams.get("status");
          return send(req, res, 200, p2pLib.listPage(
            store.p2pBills.filter((x) => x.companyId === cid && !x.isDeleted
              && (!status || x.status === status)).map((x) => p2pLib.billView(store, x)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/bills" && req.method === "POST") {
          user = auth(req, "p2p:bill:create"); const cid = needCompany(body.companyId);
          billGate();
          const out = p2pLib.createBill(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/bills\/([^/]+)\/simulate$/)) && req.method === "POST") {
          user = auth(req, "p2p:read"); billGate();
          const row = store.p2pBills.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.simulateBill(store, row.companyId,
            { ...(row.input || {}), ...body, vendorId: row.vendorId, branchId: row.branchId }, row.id));
        }
        if ((m = path.match(/^\/api\/p2p\/bills\/([^/]+)\/(post|release|hold|unhold|reverse)$/)) && req.method === "POST") {
          user = m[2] === "post" ? auth(req, "p2p:bill:create")
            : ["hold","unhold"].includes(m[2]) ? auth(req, "p2p:doc:approve") : auth(req);
          billGate();
          const row = store.p2pBills.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, m[2] === "post"
            ? p2pLib.postBill(store, user, row.id, body)
            : p2pLib.transitionBill(store, user, row.id, m[2], body));
        }
        if ((m = path.match(/^\/api\/p2p\/bills\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); billGate();
          const row = store.p2pBills.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { bill: p2pLib.billView(store, row) });
        }
        if (path === "/api/p2p/retention" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          billGate();
          return send(req, res, 200, p2pLib.listPage(
            store.p2pRetentionLedger.filter((x) => x.companyId === cid && !x.isDeleted),
            Object.fromEntries(url.searchParams)));
        }
        /* P6: Returns / Notes / Payments / Retention release */
        const payGate = () => { billGate();
          if (pool && store.p2pPaySchemaReady === false)
            throw new HttpError(503, "P2P schema v8 (Notes/Payments) not migrated yet: MIGRATE_DATABASE_URL (owner) + APP_DB_PASSWORD in Render, deploy once, then remove both"); };
        if (path === "/api/p2p/returns" && req.method === "POST") {
          user = auth(req, "p2p:grn:create"); const cid = needCompany(body.companyId);
          payGate();
          const out = p2pLib.createReturn(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/returns\/([^/]+)\/post$/)) && req.method === "POST") {
          user = auth(req, "p2p:grn:create"); payGate();
          const row = store.p2pGrns.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.postReturn(store, user, row.id, body));
        }
        if (path === "/api/p2p/notes" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          const status = url.searchParams.get("status");
          return send(req, res, 200, p2pLib.listPage(
            store.p2pNotes.filter((x) => x.companyId === cid && !x.isDeleted
              && (!status || x.status === status)).map((x) => p2pLib.noteView(store, x)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/notes" && req.method === "POST") {
          user = auth(req, "p2p:note:create"); const cid = needCompany(body.companyId);
          payGate();
          const out = p2pLib.createNote(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/notes\/([^/]+)\/(submit|approve|post|reverse)$/)) && req.method === "POST") {
          user = ["submit","post"].includes(m[2]) ? auth(req, "p2p:note:create")
            : m[2] === "reverse" ? auth(req, "p2p:doc:approve") : auth(req);
          payGate();
          const row = store.p2pNotes.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.transitionNote(store, user, row.id, m[2], body));
        }
        if ((m = path.match(/^\/api\/p2p\/notes\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); payGate();
          const row = store.p2pNotes.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { note: p2pLib.noteView(store, row) });
        }
        if (path === "/api/p2p/payments/open-advances" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          return send(req, res, 200, p2pLib.listPage(
            p2pLib.openAdvances(store, cid, Object.fromEntries(url.searchParams)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/payments" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          const status = url.searchParams.get("status");
          return send(req, res, 200, p2pLib.listPage(
            store.p2pPayments.filter((x) => x.companyId === cid && !x.isDeleted
              && (!status || x.status === status)).map((x) => p2pLib.paymentView(store, x)),
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/payments" && req.method === "POST") {
          user = auth(req, "p2p:payment:create"); const cid = needCompany(body.companyId);
          payGate();
          const out = p2pLib.createPayment(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if ((m = path.match(/^\/api\/p2p\/payments\/([^/]+)\/(submit|check|approve|post|clear|reverse)$/)) && req.method === "POST") {
          user = ["submit","post","clear"].includes(m[2]) ? auth(req, "p2p:payment:create") : auth(req);
          payGate();
          const row = store.p2pPayments.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.transitionPayment(store, user, row.id, m[2], body));
        }
        if ((m = path.match(/^\/api\/p2p\/payments\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); payGate();
          const row = store.p2pPayments.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, { payment: p2pLib.paymentView(store, row) });
        }
        if ((m = path.match(/^\/api\/p2p\/retention\/([^/]+)\/release$/)) && req.method === "POST") {
          user = auth(req, "p2p:doc:approve"); payGate();
          const row = store.p2pRetentionLedger.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, p2pLib.releaseRetention(store, user, row.id, body));
        }

        /* QA Wave 2: attachments / delegations / PDFs / bank reveal / i18n */
        if ((m = path.match(/^\/api\/p2p\/i18n\/(en|mr|hi)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read");
          return send(req, res, 200, { lang: m[1], messages: wave2.i18nBundle(m[1]) });
        }
        if (path === "/api/p2p/attachments" && req.method === "POST") {
          user = auth(req, "p2p:attachment:create"); const cid = needCompany(body.companyId);
          payGate();
          const out = wave2.createAttachment(store, user, cid,
            { ...body, idempotencyKey: body.idempotencyKey || req.headers["idempotency-key"] });
          return send(req, res, out.idempotent ? 200 : 201, out);
        }
        if (path === "/api/p2p/attachments" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          const rows = store.p2pAttachments.filter((x) => x.companyId === cid && !x.isDeleted
            && (!url.searchParams.get("docType") || x.docType === url.searchParams.get("docType"))
            && (!url.searchParams.get("docId") || x.docId === url.searchParams.get("docId")))
            .map(wave2.publicAttachment);
          return send(req, res, 200, p2pLib.listPage(rows, Object.fromEntries(url.searchParams)));
        }
        if ((m = path.match(/^\/api\/p2p\/attachments\/([^/]+)\/download$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); payGate();
          const cid = needCompany(url.searchParams.get("companyId"));
          const row = wave2.getAttachment(store, cid, m[1]);
          await flush(req);
          res.writeHead(200, { "Content-Type": row.mimeType,
            "Content-Disposition": `attachment; filename="${wave2.safeFilename(row.filename)}"`,
            "X-Content-Type-Options": "nosniff", "X-Request-Id": store._requestId, ...corsHeaders });
          return res.end(Buffer.from(row.contentBase64, "base64"));
        }
        if ((m = path.match(/^\/api\/p2p\/attachments\/([^/]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); payGate();
          const cid = needCompany(url.searchParams.get("companyId"));
          return send(req, res, 200, { attachment: wave2.publicAttachment(wave2.getAttachment(store, cid, m[1])) });
        }
        if ((m = path.match(/^\/api\/p2p\/attachments\/([^/]+)$/)) && req.method === "DELETE") {
          user = auth(req, "p2p:attachment:create"); payGate();
          const cid = needCompany(url.searchParams.get("companyId"));
          return send(req, res, 200, wave2.deleteAttachment(store, user, cid, m[1]));
        }
        if (path === "/api/p2p/delegations" && req.method === "POST") {
          user = auth(req); const cid = needCompany(body.companyId); payGate();
          const out = wave2.createDelegation(store, user, cid, body);
          return send(req, res, 201, out);
        }
        if (path === "/api/p2p/delegations" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          return send(req, res, 200, p2pLib.listPage(
            store.p2pDelegations.filter((x) => x.companyId === cid && !x.isDeleted),
            Object.fromEntries(url.searchParams)));
        }
        if ((m = path.match(/^\/api\/p2p\/delegations\/([^/]+)\/revoke$/)) && req.method === "POST") {
          user = auth(req); payGate();
          const row = store.p2pDelegations.find((x) => x.id === m[1] && !x.isDeleted);
          if (!row) throw new HttpError(404, "Not found");
          needCompany(row.companyId);
          return send(req, res, 200, wave2.revokeDelegation(store, user, row.companyId, row.id));
        }
        if ((m = path.match(/^\/api\/p2p\/documents\/(PO|GRN|BILL|PAYMENT)\/([^/]+)\/pdf$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); payGate();
          const cid = needCompany(url.searchParams.get("companyId"));
          const out = wave2.documentPdf(store, user, cid, m[1], m[2]);
          await flush(req);
          res.writeHead(200, { "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="${out.filename}"`,
            "X-Content-Type-Options": "nosniff", "X-Request-Id": store._requestId, ...corsHeaders });
          return res.end(out.buffer);
        }
        if ((m = path.match(/^\/api\/p2p\/vendors\/([^/]+)\/bank-reveal$/)) && req.method === "POST") {
          user = auth(req, "p2p:bank:reveal"); payGate();
          const v = store.p2pVendors.find((x) => x.id === m[1] && !x.isDeleted);
          if (!v) throw new HttpError(404, "Not found");
          needCompany(v.companyId);
          return send(req, res, 200, p2pLib.revealVendorBank(store, user, v.companyId, v.id, body, secret));
        }
        /* P7: 17 reports + worklists + dashboard + full doc flow */
        if (path === "/api/p2p/reports" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          return send(req, res, 200, { available: true, companyId: cid,
            reports: p2pReports.REPORTS.map(([key, title]) => ({ key, title,
              url: `/api/p2p/reports/${key}?companyId=${cid}` })) });
        }
        if ((m = path.match(/^\/api\/p2p\/reports\/([a-z0-9-]+)$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          const q = Object.fromEntries(url.searchParams);
          if (q.format === "csv") {
            const csv = p2pReports.reportCsv(store, cid, m[1], q);
            res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": `attachment; filename="p2p-${m[1]}.csv"`,
              "X-Content-Type-Options": "nosniff", ...corsHeaders });
            return res.end(csv);
          }
          return send(req, res, 200, p2pReports.report(store, cid, m[1], q));
        }
        if (path === "/api/p2p/worklists" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          return send(req, res, 200, p2pReports.worklists(store, cid, user,
            Object.fromEntries(url.searchParams)));
        }
        if (path === "/api/p2p/dashboard" && req.method === "GET") {
          user = auth(req, "p2p:read"); const cid = needCompany(url.searchParams.get("companyId"));
          payGate();
          return send(req, res, 200, p2pReports.dashboard(store, cid,
            Object.fromEntries(url.searchParams)));
        }
        if ((m = path.match(/^\/api\/p2p\/documents\/(PR|PO|GRN|SES|BILL|NOTE|PAYMENT)\/([^/]+)\/flow$/)) && req.method === "GET") {
          user = auth(req, "p2p:read"); payGate();
          const cid = needCompany(url.searchParams.get("companyId"));
          return send(req, res, 200, p2pReports.docFlowFull(store, cid, m[1], m[2]));
        }
        throw new HttpError(404, "Route not found");
      }
      if (path === "/masters/change-request" && req.method === "POST") {
        const user = auth(req, "master:request"); companyAccess(user, body.companyId);
        if (!["vendor", "bank"].includes(body.entity)) throw new HttpError(400, "entity must be vendor|bank");
        const cr = { id: uid(), companyId: body.companyId, entity: body.entity,
          entityId: String(body.entityId), changes: body.changes || {},
          status: "Pending", requestedBy: user.id, decidedBy: null };
        store.changeRequests.push(cr);
        store.audit(user, "master.change.request", body.entity, cr.entityId, null, cr.changes);
        return send(req, res, 201, { changeRequest: cr });
      }
      const crApprove = path.match(/^\/masters\/change-request\/([^/]+)\/approve$/);
      if (crApprove && req.method === "POST") {
        const user = auth(req, "master:approve");
        const cr = store.changeRequests.find((x) => x.id === crApprove[1]);
        if (!cr) throw new HttpError(404, "Not found");
        companyAccess(user, cr.companyId);
        if (cr.requestedBy === user.id)
          throw new HttpError(403, "Maker-checker: requester cannot approve own master change");
        if (cr.status !== "Pending") throw new HttpError(409, "Change request already decided");
        let master = store.masters.find((m) => m.companyId === cr.companyId
          && m.entity === cr.entity && m.entityId === cr.entityId);
        const old = master ? { ...master.data } : null;
        if (!master) { master = { companyId: cr.companyId, entity: cr.entity,
          entityId: cr.entityId, data: {} }; store.masters.push(master); }
        Object.assign(master.data, cr.changes);
        cr.status = "Approved"; cr.decidedBy = user.id;
        store.audit(user, "master.change.approve", cr.entity, cr.entityId, old, master.data);
        return send(req, res, 200, { changeRequest: cr, master });
      }
      if (path === "/audit" && req.method === "GET") {
        auth(req, "audit:read");
        return send(req, res, 200, { rows: store.auditLog, chain: verifyAuditChain(store.auditLog) });
      }
      if (path === "/import" && req.method === "POST") {
        const user = auth(req, "import");
        const result = migrateExport(store, user, body.state || body);
        return send(req, res, 200, { diff: result.diff, before: result.before, after: result.after });
      }
      if (path === "/admin/reset" && req.method === "POST") {
        const user = auth(req, "admin:reset");
        if (body.confirm !== "RESET") throw new HttpError(400, 'Send {"confirm":"RESET"}');
        if (persist) throw new HttpError(409, "Reset disabled with PostgreSQL persistence: books are append-only; use reversal vouchers");
        store.vouchers = []; store.journalLines = []; store.changeRequests = [];
        store.audit(user, "admin.reset", "books", null, null, { kept: "users+audit" });
        return send(req, res, 200, { ok: true });
      }
      throw new HttpError(404, "Route not found");
    } catch (e) {
      try { await flush(req); } catch (_) { /* keep original error */ }
      /* 5xx: never echo internal error text (may carry secrets/DSNs). */
      if (!e.status || e.status >= 500) send(req, res, 500, { error: "Internal error" });
      else send(req, res, e.status, { error: e.message, code: e.code || undefined, errors: e.errors || undefined });
    }
  });
}
module.exports = { createApp, createUser };
