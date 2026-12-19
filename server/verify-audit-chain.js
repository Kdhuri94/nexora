"use strict";
/* Usage: node server/verify-audit-chain.js <audit-rows.json>
   Rows: GET /audit response .rows, or SELECT * FROM audit_log ORDER BY seq
   exported as JSON (map prev_hash->prevHash). Exit 1 if chain broken. */
const fs = require("node:fs");
const { verifyAuditChain } = require("./src/core");
const rows = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const list = (Array.isArray(rows) ? rows : rows.rows)
  .map((r) => ({ ...r, prevHash: r.prevHash ?? r.prev_hash }));
const result = verifyAuditChain(list);
console.log(JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
