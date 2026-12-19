# Nexora MCP remote — deploy runbook (free tier, Kiran does dashboard steps)
Do NOT deploy without Kiran approval. No paid plan/card without asking.
1. Render: New Web Service from repo, root mcp-server, build `npm install`,
   start `node http.js`, plan Free.
2. Env: MCP_ENABLED=true, MCP_PUBLIC_URL=https://<service>.onrender.com/mcp
   (exact, aud), AS_ISSUER=https://<service>.onrender.com,
   NEXORA_API_URL=https://nexora-api-9k5a.onrender.com,
   MCP_SERVICE_SECRET=<same strong secret set on nexora-api too>,
   AS_PRIVATE_KEY_PEM=<RS256 private key PEM>, MCP_ALLOWED_ORIGINS=https://claude.ai
   Also set MCP_SERVICE_SECRET on nexora-api service.
3. Warning: free instance sleeps; wake ~50s > Claude 10s OAuth limit.
   First connect may fail until warm. Test data only.
4. Connect: Claude custom connector URL = MCP_PUBLIC_URL (OAuth sign-in);
   Claude Code: `claude mcp add --transport http nexora <MCP_PUBLIC_URL>`;
   Desktop: Settings > Connectors > Add custom connector, same URL.
   Local stdio remains: see README.
5. Kill switch: MCP_ENABLED=false + redeploy. Revoke: POST /revoke.
