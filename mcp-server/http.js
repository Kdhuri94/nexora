"use strict";
/* Nexora MCP remote (M5): Streamable HTTP resource server + minimal
   OAuth 2.1 AS (own AS per M5_AUTH_DESIGN defaults). Read-only.
   - Access token JWT RS256, aud = canonical MCP URL, 60 min.
   - Refresh rotating, hashed at rest, absolute cap 8 h, reuse revokes family.
   - Codes hashed, single-use, PKCE S256 only. CIMD + DCR.
   - Client token NEVER forwarded downstream; per-call 5-min OBO token
     minted via Nexora API internal endpoint (service secret), API
     enforces RBAC/company/Maker-own and audits into hash chain.
   - Store: in-memory with persistence interface (createStore); prod
     must back it with DB so revocation/refresh survive restart.
   Secrets env only, never logged. Tokens header-only. */
const http = require("node:http");
const crypto = require("node:crypto");
const dns = require("node:dns").promises;
const { StreamableHTTPServerTransport } =
  require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { buildServer } = require("./index");

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const b64u = (b) => Buffer.from(b).toString("base64url");
const rand = () => crypto.randomBytes(32).toString("base64url");
const nowS = () => Math.floor(Date.now() / 1000);

function createStore() { /* persistence interface: swap Maps for DB in prod */
  return { clients: new Map(), codes: new Map(), refresh: new Map(),
    revokedJti: new Set(), revokedFamilies: new Set(), revokedUsers: new Set() };
}

function createHttpServer(opts = {}) {
  const cfg = {
    apiUrl: (opts.apiUrl || process.env.NEXORA_API_URL || "http://127.0.0.1:3000").replace(/\/$/, ""),
    publicUrl: (opts.publicUrl || process.env.MCP_PUBLIC_URL || "http://127.0.0.1:3100/mcp").replace(/\/$/, ""),
    issuer: opts.issuer || process.env.AS_ISSUER || null,
    serviceSecret: opts.serviceSecret || process.env.MCP_SERVICE_SECRET,
    enabled: opts.enabled !== undefined ? opts.enabled : process.env.MCP_ENABLED !== "false",
    rateLimit: opts.rateLimit || Number(process.env.MCP_RATE_LIMIT || 120),
    maxResponseBytes: opts.maxResponseBytes || Number(process.env.MCP_MAX_RESPONSE_BYTES || 200000),
    allowedOrigins: opts.allowedOrigins || (process.env.MCP_ALLOWED_ORIGINS || "https://claude.ai").split(","),
    allowPrivateCimd: !!opts.allowPrivateCimd,
    logger: opts.logger || ((m) => console.error(m)),
  };
  cfg.issuer = (cfg.issuer || cfg.publicUrl.replace(/\/mcp$/, "")).replace(/\/$/, "");
  const store = opts.store || createStore();
  /* RS256 keys: env PEM in prod; ephemeral locally (tokens die on restart). */
  let priv, pub;
  if (process.env.AS_PRIVATE_KEY_PEM) {
    priv = crypto.createPrivateKey(process.env.AS_PRIVATE_KEY_PEM);
    pub = crypto.createPublicKey(priv);
  } else {
    ({ privateKey: priv, publicKey: pub } =
      crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }));
    cfg.logger("nexora-mcp: ephemeral AS key (set AS_PRIVATE_KEY_PEM in prod)");
  }
  const kid = sha(pub.export({ type: "spki", format: "der" })).slice(0, 16);
  const signAccess = (userId, family, ttl = 3600) => {
    const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
    const body = b64u(JSON.stringify({ iss: cfg.issuer, aud: cfg.publicUrl,
      sub: userId, scope: "mcp:read", jti: crypto.randomUUID(), fam: family,
      iat: nowS(), exp: nowS() + ttl }));
    const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), priv);
    return `${head}.${body}.${b64u(sig)}`;
  };
  function verifyAccess(token) {
    const [h, b, s] = String(token || "").split(".");
    if (!h || !b || !s) throw err(401, "invalid_token");
    let head, p;
    try { head = JSON.parse(Buffer.from(h, "base64url")); p = JSON.parse(Buffer.from(b, "base64url")); }
    catch { throw err(401, "invalid_token"); }
    if (head.alg !== "RS256" ||
        !crypto.verify("RSA-SHA256", Buffer.from(`${h}.${b}`), pub, Buffer.from(s, "base64url")))
      throw err(401, "invalid_token");
    if (p.iss !== cfg.issuer || p.aud !== cfg.publicUrl) throw err(401, "invalid_token: wrong audience");
    if (p.exp < nowS()) throw err(401, "invalid_token: expired");
    if (!String(p.scope || "").split(" ").includes("mcp:read")) throw err(403, "insufficient_scope");
    if (store.revokedJti.has(p.jti) || store.revokedFamilies.has(p.fam) || store.revokedUsers.has(p.sub))
      throw err(401, "invalid_token: revoked");
    return p;
  }
  const err = (status, msg) => { const e = new Error(msg); e.status = status; return e; };
  const issueTokens = (userId, family, familyExp) => {
    const refresh = rand();
    store.refresh.set(sha(refresh), { userId, family, familyExp, used: false });
    return { access_token: signAccess(userId, family), token_type: "Bearer",
      expires_in: 3600, refresh_token: refresh, scope: "mcp:read" };
  };

  async function resolveClient(clientId) {
    if (store.clients.has(clientId)) return store.clients.get(clientId);
    if (/^https:\/\//.test(clientId)) { /* CIMD, SSRF-guarded */
      const u = new URL(clientId);
      if (!cfg.allowPrivateCimd) {
        const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
        const privIp = (a) => /^(10\.|127\.|192\.168\.|169\.254\.|::1|fc|fd)/.test(a) ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(a);
        if (!addrs.length || addrs.some((a) => privIp(a.address)))
          throw err(400, "CIMD client_id resolves to private address");
      }
      const r = await fetch(clientId, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw err(400, "CIMD fetch failed");
      const doc = await r.json();
      if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris))
        throw err(400, "Invalid CIMD document");
      const c = { client_id: clientId, redirect_uris: doc.redirect_uris };
      store.clients.set(clientId, c); return c;
    }
    throw err(400, "Unknown client_id (register via DCR or use CIMD URL)");
  }
  const redirectOk = (client, uri) => client.redirect_uris.some((r) => {
    if (r === uri) return true;
    try { const a = new URL(r), b = new URL(uri); /* Claude Code loopback port-agnostic */
      return ["localhost", "127.0.0.1"].includes(a.hostname) && a.hostname === b.hostname
        && a.pathname === b.pathname && b.protocol === "http:"; } catch { return false; }
  });

  const rate = new Map();
  function rateCheck(key) {
    const t = Date.now(), w = (rate.get(key) || []).filter((x) => t - x < 60000);
    w.push(t); rate.set(key, w);
    if (w.length > cfg.rateLimit) throw err(429, "Rate limit exceeded");
  }

  /* Downstream: GET allow-list only, OBO token, audit per call. */
  async function downstream(userId, path) {
    if (!/^\/api\/(reports|search)\//.test(path) && path !== "/companies" &&
        !path.startsWith("/periods"))
      throw err(403, "Downstream route not in GET allow-list");
    if (!cfg.serviceSecret) throw err(500, "MCP_SERVICE_SECRET not configured");
    const tool = path.split("?")[0].slice(0, 64), t0 = Date.now();
    const mint = await fetch(`${cfg.apiUrl}/internal/mcp/obo`, { method: "POST",
      headers: { "Content-Type": "application/json", "x-mcp-service-secret": cfg.serviceSecret },
      body: JSON.stringify({ userId, tool }), signal: AbortSignal.timeout(10000) });
    const mintBody = await mint.json().catch(() => ({}));
    if (!mint.ok) throw err(mint.status, mintBody.error || "OBO mint failed");
    let status = 0, rows = 0;
    try {
      const res = await fetch(`${cfg.apiUrl}${path}`, {
        headers: { Authorization: `Bearer ${mintBody.token}` },
        signal: AbortSignal.timeout(30000) });
      status = res.status;
      const body = await res.json().catch(() => ({}));
      rows = Array.isArray(body.rows) ? body.rows.length : 1;
      if (!res.ok) throw err(res.status, body.error || `Nexora API ${res.status}`);
      if (JSON.stringify(body).length > cfg.maxResponseBytes) {
        const out = JSON.parse(JSON.stringify(body));
        const arrays = [];
        (function walk(o) { if (Array.isArray(o)) { arrays.push(o); o.forEach(walk); }
          else if (o && typeof o === "object") Object.values(o).forEach(walk); })(out);
        arrays.sort((a, b) => b.length - a.length);
        for (const a of arrays) { while (a.length && JSON.stringify(out).length > cfg.maxResponseBytes) a.pop(); }
        out.truncated = true;
        out.note = "Response truncated; use filters or pagination";
        return out;
      }
      return body;
    } finally {
      fetch(`${cfg.apiUrl}/internal/mcp/audit`, { method: "POST",
        headers: { "Content-Type": "application/json", "x-mcp-service-secret": cfg.serviceSecret },
        body: JSON.stringify({ userId, tool, status, rows,
          durationMs: Date.now() - t0, paramsHash: sha(path) }) }).catch(() => {});
    }
  }

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff", ...headers });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  const readBody = (req) => new Promise((resolve) => {
    let d = ""; req.on("data", (c) => { d += c; if (d.length > 1_000_000) req.destroy(); });
    req.on("end", () => resolve(d));
  });
  const prm = () => ({ resource: cfg.publicUrl, authorization_servers: [cfg.issuer],
    scopes_supported: ["mcp:read"], bearer_methods_supported: ["header"] });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x"), path = url.pathname;
      if (url.searchParams.has("access_token") || url.searchParams.has("token"))
        return send(res, 400, { error: "invalid_request",
          error_description: "Tokens must not be in URL query string" });
      const origin = req.headers.origin;
      const issuerOrigin = new URL(cfg.issuer).origin;
      if (origin && path !== "/health" && origin !== issuerOrigin && !cfg.allowedOrigins.includes(origin))
        return send(res, 403, { error: "Origin not allowed" });
      if (path === "/health") return send(res, 200, { ok: true, service: "nexora-mcp", enabled: cfg.enabled }, { "Access-Control-Allow-Origin": "*" });
      if (path === "/.well-known/oauth-protected-resource" ||
          path === "/.well-known/oauth-protected-resource/mcp") return send(res, 200, prm());
      if (path === "/.well-known/oauth-authorization-server" ||
          path === "/.well-known/openid-configuration")
        return send(res, 200, { issuer: cfg.issuer,
          authorization_endpoint: `${cfg.issuer}/authorize`,
          token_endpoint: `${cfg.issuer}/token`,
          registration_endpoint: `${cfg.issuer}/register`,
          revocation_endpoint: `${cfg.issuer}/revoke`,
          jwks_uri: `${cfg.issuer}/jwks`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
          scopes_supported: ["mcp:read", "offline_access"],
          client_id_metadata_document_supported: true });
      if (path === "/jwks") {
        const j = pub.export({ format: "jwk" });
        return send(res, 200, { keys: [{ ...j, kid, alg: "RS256", use: "sig" }] });
      }
      if (path === "/register" && req.method === "POST") { /* DCR */
        const body = JSON.parse(await readBody(req) || "{}");
        if (!Array.isArray(body.redirect_uris) || !body.redirect_uris.length)
          return send(res, 400, { error: "invalid_redirect_uri" });
        for (const u of body.redirect_uris) {
          const x = new URL(u);
          if (x.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(x.hostname))
            return send(res, 400, { error: "invalid_redirect_uri" });
        }
        const client = { client_id: crypto.randomUUID(), redirect_uris: body.redirect_uris,
          client_name: String(body.client_name || "").slice(0, 80) };
        store.clients.set(client.client_id, client);
        return send(res, 201, { ...client, token_endpoint_auth_method: "none" });
      }
      if (path === "/authorize" && req.method === "GET") {
        const q = Object.fromEntries(url.searchParams);
        const client = await resolveClient(q.client_id || "");
        if (q.response_type !== "code" || !redirectOk(client, q.redirect_uri || ""))
          return send(res, 400, { error: "invalid_request" });
        if (q.code_challenge_method !== "S256" || !q.code_challenge)
          return send(res, 400, { error: "invalid_request",
            error_description: "PKCE S256 required" });
        if (q.resource && q.resource !== cfg.publicUrl)
          return send(res, 400, { error: "invalid_target" });
        const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
          ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
        const hidden = ["client_id", "redirect_uri", "state", "code_challenge",
          "code_challenge_method", "resource", "scope"]
          .map((k) => `<input type="hidden" name="${k}" value="${esc(q[k] || "")}">`).join("");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(`<!doctype html><title>Nexora sign in</title>
          <form method="POST" action="/authorize">${hidden}
          <h1>Nexora</h1><p>Read-only access to your books (mcp:read).</p>
          <label>Email <input name="email" type="email" required></label>
          <label>Password <input name="password" type="password" required></label>
          <button>Sign in and approve</button></form>`);
      }
      if (path === "/authorize" && req.method === "POST") {
        const q = Object.fromEntries(new URLSearchParams(await readBody(req)));
        const client = await resolveClient(q.client_id || "");
        if (!redirectOk(client, q.redirect_uri || "") || q.code_challenge_method !== "S256")
          return send(res, 400, { error: "invalid_request" });
        const login = await fetch(`${cfg.apiUrl}/auth/login`, { method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: q.email, password: q.password }) });
        const lb = await login.json().catch(() => ({}));
        if (!login.ok || !lb.user) return send(res, 401, { error: "access_denied" });
        const code = rand();
        store.codes.set(sha(code), { userId: lb.user.id, clientId: q.client_id,
          redirectUri: q.redirect_uri, challenge: q.code_challenge,
          resource: q.resource || cfg.publicUrl, exp: nowS() + 300 });
        const back = new URL(q.redirect_uri);
        back.searchParams.set("code", code);
        if (q.state) back.searchParams.set("state", q.state);
        res.writeHead(302, { Location: back.toString() }); return res.end();
      }
      if (path === "/token" && req.method === "POST") {
        const q = Object.fromEntries(new URLSearchParams(await readBody(req)));
        if (q.resource && q.resource !== cfg.publicUrl)
          return send(res, 400, { error: "invalid_target" });
        if (q.grant_type === "authorization_code") {
          const rec = store.codes.get(sha(q.code || ""));
          store.codes.delete(sha(q.code || "")); /* single-use, even on failure */
          if (!rec || rec.exp < nowS() || rec.clientId !== q.client_id ||
              rec.redirectUri !== q.redirect_uri ||
              b64u(crypto.createHash("sha256").update(q.code_verifier || "").digest()) !== rec.challenge)
            return send(res, 400, { error: "invalid_grant" });
          return send(res, 200, issueTokens(rec.userId, crypto.randomUUID(), nowS() + 8 * 3600));
        }
        if (q.grant_type === "refresh_token") {
          const rec = store.refresh.get(sha(q.refresh_token || ""));
          if (!rec) return send(res, 400, { error: "invalid_grant" });
          if (rec.used) { store.revokedFamilies.add(rec.family);
            return send(res, 400, { error: "invalid_grant" }); }
          if (rec.familyExp < nowS()) return send(res, 400, { error: "invalid_grant" });
          rec.used = true; /* rotation */
          return send(res, 200, issueTokens(rec.userId, rec.family, rec.familyExp));
        }
        return send(res, 400, { error: "unsupported_grant_type" });
      }
      if (path === "/revoke" && req.method === "POST") {
        const q = Object.fromEntries(new URLSearchParams(await readBody(req)));
        if (q.token) {
          const rec = store.refresh.get(sha(q.token));
          if (rec) store.revokedFamilies.add(rec.family);
          try { const p = verifyAccess(q.token); store.revokedJti.add(p.jti); } catch (_) {}
        }
        if (q.revoke_all_for_user) store.revokedUsers.add(q.revoke_all_for_user);
        return send(res, 200, { ok: true });
      }
      if (path === "/mcp") {
        if (!cfg.enabled) return send(res, 503, { error: "MCP disabled by kill switch" });
        const authz = req.headers.authorization || "";
        if (!/^Bearer\s+/i.test(authz))
          return send(res, 401, { error: "invalid_token" },
            { "WWW-Authenticate": `Bearer resource_metadata="${cfg.issuer}/.well-known/oauth-protected-resource/mcp", scope="mcp:read"` });
        let claims;
        const bearer = authz.replace(/^Bearer\s+/i, "");
        try {
          if (bearer.startsWith("nxr_mcp_")) {
            /* Personal read-only token: verified by Nexora API (hash at
               rest there); never forwarded downstream — OBO still minted. */
            if (!cfg.serviceSecret) throw err(500, "MCP_SERVICE_SECRET not configured");
            const vr = await fetch(`${cfg.apiUrl}/internal/mcp/token/verify`, {
              method: "POST", headers: { "Content-Type": "application/json",
                "x-mcp-service-secret": cfg.serviceSecret },
              body: JSON.stringify({ token: bearer }),
              signal: AbortSignal.timeout(10000) });
            const vb = await vr.json().catch(() => ({}));
            if (!vr.ok) throw err(401, vb.error || "invalid_token");
            claims = { sub: vb.userId, scope: "mcp:read" };
          } else claims = verifyAccess(bearer);
        }
        catch (e) { return send(res, e.status || 401, { error: e.message },
          { "WWW-Authenticate": `Bearer resource_metadata="${cfg.issuer}/.well-known/oauth-protected-resource/mcp", scope="mcp:read"` }); }
        try { rateCheck(`${claims.sub}|${req.socket.remoteAddress}`); }
        catch (e) { return send(res, 429, { error: e.message }); }
        const mcp = buildServer((p) => downstream(claims.sub, p));
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => { transport.close().catch(() => {}); mcp.close().catch(() => {}); });
        await mcp.connect(transport);
        return transport.handleRequest(req, res);
      }
      return send(res, 404, { error: "Not found" });
    } catch (e) {
      cfg.logger(`nexora-mcp error status=${e.status || 500}`); /* no secrets/bodies */
      if (!res.headersSent) send(res, e.status || 500,
        { error: e.status ? e.message : "Internal error" });
    }
  });
  server._cfg = cfg; server._store = store;
  server._signAccess = signAccess; /* test hook */
  return server;
}
if (require.main === module) {
  const port = Number(process.env.PORT || 3100);
  createHttpServer().listen(port, () =>
    console.error(`nexora-mcp http listening on ${port} (read-only)`));
}
module.exports = { createHttpServer, createStore };
