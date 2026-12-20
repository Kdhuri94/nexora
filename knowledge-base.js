/* Nexora Knowledge Hub content — structured articles. Generated content file; UI in knowledge-hub.js.
   Honesty rule: only shipped screens/routes are documented; server vs local badge per article. */
window.NEXORA_KB = [
 {
  "id": "quick-start",
  "module": "Get Started",
  "title": "Quick Start — first-time setup order",
  "routeHash": "#dashboard",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "guide",
  "summary": "Set up Nexora in the right order so postings, GST and approvals work from day one.\nMasters first, transactions later — never the reverse.",
  "navigation": "Sidebar → Control (Users, Company, Project) → Backup & Data (server login) → Purchase / Accounts",
  "flow": [
   {
    "label": "Company + Branch",
    "status": "Setup",
    "note": "GSTIN and state decide CGST+SGST vs IGST"
   },
   {
    "label": "Users & roles",
    "status": "Setup",
    "note": "Maker/Checker/Approver separation"
   },
   {
    "label": "Vendor + Item masters",
    "status": "Setup",
    "note": "Approved before PR/PO"
   },
   {
    "label": "PR → PO → GRN/SES",
    "status": "Transact",
    "note": "Linked chain, no shortcuts"
   },
   {
    "label": "Bill → Payment",
    "status": "Transact",
    "note": "3-way match before paying"
   }
  ],
  "steps": [
   "Create the Company (Control → Company Master) with correct GSTIN, state and framework (AS/Ind AS).",
   "Login to server books: Backup & Data → Server books → Login. Purchase (P2P) and AI Assistant need this login.",
   "Check Branches under Purchase — each branch has its own GSTIN/state for place-of-supply.",
   "Create/approve Vendor and Item masters (maker-checker: creator cannot approve).",
   "Raise PR → approve → PO from PR → GRN/SES → Bill (Simulate first) → Payment with Maker→Checker→Approver.",
   "Use Accounts/Finance/Reports for local vouchers; export a JSON backup regularly from Backup & Data."
  ],
  "fields": [
   {
    "name": "Company GSTIN",
    "required": "M",
    "meaning": "15-char GST registration",
    "example": "27ABCDE1234F1Z5",
    "rule": "Checksum + PAN + state must match"
   },
   {
    "name": "Branch state code",
    "required": "M",
    "meaning": "Drives place of supply",
    "example": "27 = Maharashtra",
    "rule": "Wrong state = wrong GST split"
   },
   {
    "name": "Server login",
    "required": "M",
    "meaning": "Session for P2P/AI",
    "example": "Backup & Data → Server books",
    "rule": "Without it Purchase tabs show login-required"
   }
  ],
  "dos": [
   "Follow master → transaction order",
   "Simulate Posting before every Bill post",
   "Keep one company/branch context while entering"
  ],
  "donts": [
   {
    "action": "Start with Bills before masters",
    "reason": "Vendor/item/branch drive tax and GL",
    "impact": "Wrong GST, blocked bills, rework"
   },
   {
    "action": "Share the Admin login with everyone",
    "reason": "Destroys maker-checker and audit trail",
    "impact": "Auditor cannot trust who did what"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "401 / login required",
    "message": "Server books login needed",
    "cause": "No/expired session",
    "fix": "Backup & Data → Server books → Login again"
   }
  ],
  "tags": [
   "start",
   "setup",
   "begin",
   "first",
   "onboarding",
   "how to use"
  ],
  "prevId": null,
  "nextId": "server-vs-local"
 },
 {
  "id": "server-vs-local",
  "module": "Get Started",
  "title": "Server Books vs Local Books",
  "routeHash": "#data",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "mixed",
  "summary": "Purchase (P2P), AI Assistant and MCP read/write server books in PostgreSQL.\nDashboard, Accounts, Finance, Ledgers and Reports currently read local browser data — check the badge on every screen.",
  "navigation": "Backup & Data → Server books (API) for login; sidebar note shows local-first status",
  "flow": [
   {
    "label": "Local books",
    "status": "Browser",
    "note": "localStorage: vouchers, ledgers, finance"
   },
   {
    "label": "Server books",
    "status": "PostgreSQL",
    "note": "P2P documents, audit chain, roles"
   },
   {
    "label": "AI / MCP",
    "status": "Read-only",
    "note": "Server data only, role-bound"
   }
  ],
  "steps": [
   "Login under Backup & Data → Server books before using Purchase or AI Assistant.",
   "Treat local Dashboard/Accounts figures as browser demo/local books, not the server ledger.",
   "Export JSON backup of local data regularly; server data is backed up on the server side.",
   "Never mix: a local voucher does not appear in server P2P reports, and vice versa."
  ],
  "fields": [
   {
    "name": "API URL",
    "required": "S",
    "meaning": "Backend endpoint",
    "example": "Prefilled Nexora API",
    "rule": "Do not change unless your admin says so"
   },
   {
    "name": "Email / Password",
    "required": "M",
    "meaning": "Your own server login",
    "example": "maker@company.in",
    "rule": "Never share; session is HttpOnly cookie"
   }
  ],
  "dos": [
   "Check the data-source badge before quoting a figure",
   "Logout on shared computers"
  ],
  "donts": [
   {
    "action": "Quote local dashboard numbers as audited books",
    "reason": "They are local and NOT AUDIT-READY",
    "impact": "Wrong decisions, audit qualification"
   },
   {
    "action": "Enter real client data in local demo books",
    "reason": "No server controls/backup",
    "impact": "Data loss and privacy risk"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "503",
    "message": "Module not migrated yet",
    "cause": "Server schema older than feature",
    "fix": "Ask admin to run migration, then retry"
   }
  ],
  "tags": [
   "server",
   "local",
   "localstorage",
   "books",
   "login",
   "api",
   "postgres"
  ],
  "prevId": "quick-start",
  "nextId": "roles-sod"
 },
 {
  "id": "roles-sod",
  "module": "Get Started",
  "title": "Roles & Segregation of Duties (SoD)",
  "routeHash": "#users",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "mixed",
  "summary": "Maker creates, Checker checks masters, Approver approves, Auditor only reads.\nThe same person can never approve their own document — even with delegation.",
  "navigation": "Control → Users; approvals happen inside each Purchase tab / Approvals dashboard",
  "flow": [
   {
    "label": "Maker / Buyer / Store / AP",
    "status": "Create",
    "note": "Draft and submit"
   },
   {
    "label": "Checker",
    "status": "Check",
    "note": "Masters + payment check"
   },
   {
    "label": "Approver",
    "status": "Approve",
    "note": "Cannot be creator/submitter"
   },
   {
    "label": "Auditor",
    "status": "Read-only",
    "note": "Reports, audit log, no writes"
   }
  ],
  "steps": [
   "Assign the smallest role that fits the job (Buyer: PR/PO, Store: GRN, AP: Bill/Payment).",
   "Creator submits; a different user approves. Blocked-bill release also needs a different Approver.",
   "Payments need Maker → Checker → Approver, all three different people.",
   "Delegation (Documents tab) never lets the creator approve via a delegate."
  ],
  "fields": [
   {
    "name": "Role",
    "required": "M",
    "meaning": "Permission set",
    "example": "Buyer / Store / AP / Approver",
    "rule": "Least privilege"
   },
   {
    "name": "Company access",
    "required": "M",
    "meaning": "Which companies user sees",
    "example": "HO + branches",
    "rule": "Other companies return 404, not data"
   }
  ],
  "dos": [
   "One login per person",
   "Review roles when staff change teams"
  ],
  "donts": [
   {
    "action": "Approve your own PR/PO/Bill",
    "reason": "SoD block by design",
    "impact": "Fraud risk, audit failure"
   },
   {
    "action": "Give everyone Admin",
    "reason": "Bypasses every control",
    "impact": "No accountability in audit log"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "403 SoD",
    "message": "Creator cannot approve own document",
    "cause": "Same user created and tried to approve",
    "fix": "Ask another Approver; check delegation scope"
   }
  ],
  "tags": [
   "roles",
   "sod",
   "maker",
   "checker",
   "approver",
   "auditor",
   "permission",
   "delegation"
  ],
  "prevId": "server-vs-local",
  "nextId": "shortcuts"
 },
 {
  "id": "shortcuts",
  "module": "Get Started",
  "title": "Keyboard & Navigation",
  "routeHash": "#dashboard",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "guide",
  "summary": "Nexora is mouse-first; a few keys speed up daily work.\nInside this Knowledge Hub, / focuses search and Esc closes.",
  "navigation": "Any screen → floating book icon (right edge) opens this hub for the current screen",
  "flow": [
   {
    "label": "Book icon",
    "status": "Help",
    "note": "Opens help for current screen"
   },
   {
    "label": "/ in hub",
    "status": "Search",
    "note": "Instant search"
   },
   {
    "label": "Esc",
    "status": "Close",
    "note": "Closes hub/dialogs"
   },
   {
    "label": "Tab / Shift+Tab",
    "status": "Move",
    "note": "Field to field in forms"
   }
  ],
  "steps": [
   "Click the floating book icon on any screen — help opens on that screen's article.",
   "Press / inside the hub to jump to search; arrow keys move through results, Enter opens.",
   "Use sidebar sections: Control, Workspace, Dashboards, Accounting, Procurement, Backup & Data.",
   "Create New (top right) lists all entry forms in one place."
  ],
  "fields": [
   {
    "name": "Search box",
    "required": "O",
    "meaning": "Find articles, fields, errors, don'ts",
    "example": "type: duplicate bill",
    "rule": "Multi-word = all words must match"
   }
  ],
  "dos": [
   "Search by error code (e.g. G10) when stuck",
   "Search by field name you see on the form"
  ],
  "donts": [
   {
    "action": "Guess a menu path from another ERP",
    "reason": "Nexora labels differ from SAP/Tally",
    "impact": "Wasted time; use search instead"
   }
  ],
  "glImpact": [],
  "errors": [],
  "tags": [
   "keyboard",
   "shortcut",
   "navigation",
   "search",
   "help"
  ],
  "prevId": "roles-sod",
  "nextId": "glossary"
 },
 {
  "id": "glossary",
  "module": "Get Started",
  "title": "Accounting Glossary",
  "routeHash": "#reports",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "guide",
  "summary": "Plain meanings of the terms used across Nexora screens and reports.\nGR/IR, ITC, RCM, LDC, CWIP, WDV, 3-way match and FY cut-off explained in one place.",
  "navigation": "Reports / Finance / Purchase — terms appear on forms, reports and this hub",
  "flow": [
   {
    "label": "GR/IR (GRNI)",
    "status": "Clearing",
    "note": "Goods received, invoice not yet"
   },
   {
    "label": "ITC",
    "status": "GST credit",
    "note": "Input tax you can set off"
   },
   {
    "label": "RCM",
    "status": "Reverse charge",
    "note": "Buyer pays GST, not vendor"
   },
   {
    "label": "3-way match",
    "status": "Control",
    "note": "PO vs GRN vs Bill must agree"
   }
  ],
  "steps": [
   "GR/IR: GRN credits GR/IR; Bill debits it. Open GR/IR ageing = received but not billed.",
   "ITC: GST on purchases you can claim, unless blocked under Section 17(5) — then it becomes cost.",
   "RCM: for GTA/unregistered etc., you pay GST to government and then claim ITC if eligible.",
   "LDC: lower-deduction certificate for TDS; system splits rate up to the certificate limit.",
   "CWIP: capital work in progress — asset under construction, not expense. WDV: written-down value depreciation.",
   "FY cut-off: vendor invoice date FY vs posting date FY can differ; both are stored."
  ],
  "fields": [
   {
    "name": "Term",
    "required": "S",
    "meaning": "Search this hub for the term",
    "example": "RCM",
    "rule": "Each term links to its screen article"
   }
  ],
  "dos": [
   "Use glossary words in narration for clean search later"
  ],
  "donts": [
   {
    "action": "Treat retention/TDS as expense",
    "reason": "They are deductions/liabilities, not cost",
    "impact": "Profit understated, payable mismatch"
   }
  ],
  "glImpact": [],
  "errors": [],
  "tags": [
   "glossary",
   "grir",
   "grni",
   "itc",
   "rcm",
   "ldc",
   "cwip",
   "wdv",
   "meaning"
  ],
  "prevId": "shortcuts",
  "nextId": "users"
 },
 {
  "id": "users",
  "module": "Control",
  "title": "Users & Roles",
  "routeHash": "#users",
  "roles": [
   "Admin"
  ],
  "dataSource": "local",
  "summary": "Create users with roles, form visibility and company/project access.\nLocal user master here; server login users are managed on the backend.",
  "navigation": "Control → Users → + New user",
  "flow": [
   {
    "label": "Create user",
    "status": "Draft",
    "note": "Login, name, role"
   },
   {
    "label": "Set access",
    "status": "Control",
    "note": "Companies/projects/forms"
   },
   {
    "label": "Activate",
    "status": "Live",
    "note": "User can sign in"
   }
  ],
  "steps": [
   "Click + New user; fill login, name, mobile, email and role/permission group.",
   "Set a strong password (8+ chars, upper, lower, number, special character).",
   "Restrict companies/projects and hide forms the user does not need.",
   "Deactivate (Active = No) instead of deleting when someone leaves."
  ],
  "fields": [
   {
    "name": "Login",
    "required": "M",
    "meaning": "Unique sign-in id",
    "example": "kiran.d",
    "rule": "Cannot duplicate"
   },
   {
    "name": "Role / Permission",
    "required": "M",
    "meaning": "Draft/HOD/Approval/View group",
    "example": "Approval",
    "rule": "Least privilege"
   },
   {
    "name": "Password",
    "required": "M",
    "meaning": "Sign-in secret",
    "example": "••••••••",
    "rule": "Never share or write in narration"
   }
  ],
  "dos": [
   "Review user list monthly",
   "Deactivate leavers same day"
  ],
  "donts": [
   {
    "action": "Share one login across the team",
    "reason": "Audit trail becomes useless",
    "impact": "No accountability"
   },
   {
    "action": "Give Approval group to entry users",
    "reason": "They can approve own work",
    "impact": "SoD failure"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "Password policy",
    "message": "Password too weak",
    "cause": "Missing character class",
    "fix": "Use upper+lower+digit+special, 8+ chars"
   }
  ],
  "tags": [
   "user",
   "role",
   "login",
   "password",
   "access",
   "permission"
  ],
  "prevId": "glossary",
  "nextId": "companies"
 },
 {
  "id": "companies",
  "module": "Control",
  "title": "Company Master",
  "routeHash": "#companies",
  "roles": [
   "Admin",
   "Approver"
  ],
  "dataSource": "local",
  "summary": "Company master holds legal name, GSTIN, state and framework for selections across vouchers and projects.\nBranch-level GSTIN/state for P2P lives under Purchase → Branches.",
  "navigation": "Control → Company Master → + New company",
  "flow": [
   {
    "label": "Create company",
    "status": "Master",
    "note": "Name, code, city/state, GSTIN"
   },
   {
    "label": "Use in vouchers",
    "status": "Select",
    "note": "Company filter everywhere"
   },
   {
    "label": "Branches (P2P)",
    "status": "Server",
    "note": "Per-branch GSTIN/POS"
   }
  ],
  "steps": [
   "Click + New company and fill name, code, city/state and GSTIN carefully.",
   "GSTIN first two digits must match the state; characters 3–12 are the PAN.",
   "Keep status Active only for companies in use.",
   "For P2P place-of-supply, maintain each branch under Purchase → Branches."
  ],
  "fields": [
   {
    "name": "GSTIN",
    "required": "M",
    "meaning": "15-char registration",
    "example": "27ABCDE1234F1Z5",
    "rule": "Checksum validated on server masters"
   },
   {
    "name": "State",
    "required": "M",
    "meaning": "Decides CGST+SGST vs IGST",
    "example": "Maharashtra (27)",
    "rule": "Wrong state = wrong tax split"
   },
   {
    "name": "Framework",
    "required": "O",
    "meaning": "AS or Ind AS presentation",
    "example": "AS (default)",
    "rule": "Verify with statutory auditor"
   }
  ],
  "dos": [
   "One master per legal entity",
   "Verify GSTIN on the GST portal before saving"
  ],
  "donts": [
   {
    "action": "Create duplicate company for a branch",
    "reason": "Splits books and reports",
    "impact": "TB/BS will not tie; use Branches"
   },
   {
    "action": "Edit GSTIN after transactions",
    "reason": "Historical tax becomes wrong",
    "impact": "Create correction via accountant/CA"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "GSTIN checksum",
    "message": "Invalid GSTIN",
    "cause": "Typo or wrong PAN/state inside GSTIN",
    "fix": "Re-check GST certificate and re-enter"
   }
  ],
  "tags": [
   "company",
   "gstin",
   "master",
   "branch",
   "state",
   "framework"
  ],
  "prevId": "users",
  "nextId": "projects"
 },
 {
  "id": "projects",
  "module": "Control",
  "title": "Project Master",
  "routeHash": "#projects",
  "roles": [
   "Admin",
   "Approver",
   "Buyer"
  ],
  "dataSource": "local",
  "summary": "Projects sit under a company and tag vouchers for project-wise tracking.\nP2P work orders/RA bills also need the project/WBS for WIP costing.",
  "navigation": "Control → Project Master → + New project",
  "flow": [
   {
    "label": "Create project",
    "status": "Master",
    "note": "Under one company"
   },
   {
    "label": "Tag vouchers",
    "status": "Entry",
    "note": "Project filter in reports"
   },
   {
    "label": "WO / RA bill",
    "status": "P2P",
    "note": "Cost lands in Project WIP"
   }
  ],
  "steps": [
   "Select the company first — project lists filter by company.",
   "Fill project name, code, client and With-GST flag.",
   "Use the same project code on PO/WO, SES/RA and vouchers so costing ties.",
   "Close (inactive) finished projects instead of deleting."
  ],
  "fields": [
   {
    "name": "Project code",
    "required": "M",
    "meaning": "Short unique code",
    "example": "CLS-01",
    "rule": "Keep stable; reports group by it"
   },
   {
    "name": "Client",
    "required": "O",
    "meaning": "Customer for the project",
    "example": "Hiranandani",
    "rule": "Helps RA/sale-bill tracking"
   },
   {
    "name": "With GST",
    "required": "O",
    "meaning": "Whether project billing carries GST",
    "example": "Yes",
    "rule": "Wrong flag misstates output GST"
   }
  ],
  "dos": [
   "One code per site/project",
   "Review open projects at month-end"
  ],
  "donts": [
   {
    "action": "Book project cost to general expense",
    "reason": "WIP and project profit distort",
    "impact": "P&L wrong, client billing mismatch"
   }
  ],
  "glImpact": [],
  "errors": [],
  "tags": [
   "project",
   "wbs",
   "site",
   "client",
   "wip"
  ],
  "prevId": "companies",
  "nextId": "dashboard"
 },
 {
  "id": "dashboard",
  "module": "Workspace & Dashboards",
  "title": "Dashboard",
  "routeHash": "#dashboard",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "local",
  "summary": "Home view: income, expenses, net profit, cash & bank, receivables, payables and monthly cash flow.\nFigures come from local books — use Company/Project/Period filters before quoting.",
  "navigation": "Workspace → Dashboard; filters at top (Company, Project, Period)",
  "flow": [
   {
    "label": "Filter",
    "status": "Select",
    "note": "Company/project/period"
   },
   {
    "label": "KPI cards",
    "status": "Read",
    "note": "Income/expense/profit/cash"
   },
   {
    "label": "Activity",
    "status": "Drill",
    "note": "Recent vouchers"
   }
  ],
  "steps": [
   "Set Company, Project and Period (All time / Current FY / Current month / As of date).",
   "Read KPI cards with the filter note — it states exactly what is included.",
   "GST & TDS summary card is a summary of entered tax, not a filed return.",
   "Use Create New for entry forms; module cards jump to each master/module."
  ],
  "fields": [
   {
    "name": "Period",
    "required": "O",
    "meaning": "Time window for KPIs",
    "example": "Current month",
    "rule": "As-of needs a date"
   },
   {
    "name": "Receivables",
    "required": "S",
    "meaning": "Sundry Debtors balance",
    "example": "₹50,000",
    "rule": "Negative means advance/credit balance — investigate"
   }
  ],
  "dos": [
   "Always state filter + date when sharing figures"
  ],
  "donts": [
   {
    "action": "Present dashboard profit as audited profit",
    "reason": "Local, NOT AUDIT-READY",
    "impact": "Misleading management/auditor"
   }
  ],
  "glImpact": [],
  "errors": [],
  "tags": [
   "dashboard",
   "kpi",
   "income",
   "profit",
   "cash",
   "filter"
  ],
  "prevId": "projects",
  "nextId": "executive"
 },
 {
  "id": "executive",
  "module": "Workspace & Dashboards",
  "title": "Executive Dashboard",
  "routeHash": "#executive",
  "roles": [
   "Admin",
   "Approver",
   "Auditor"
  ],
  "dataSource": "mixed",
  "summary": "Management KPIs: revenue, EBITDA (both views), PAT, margins, cash, working capital, ratios and trend.\nMaker/Checker cannot open restricted KPI reports — that is by design.",
  "navigation": "Dashboards → Executive (server login needed for live figures)",
  "flow": [
   {
    "label": "Login",
    "status": "Server",
    "note": "Role-checked"
   },
   {
    "label": "KPIs",
    "status": "Read",
    "note": "Formulas shown"
   },
   {
    "label": "Trend/ageing",
    "status": "Drill",
    "note": "To reports"
   }
  ],
  "steps": [
   "Login to server books first; without login you see demo/local fallback clearly labelled.",
   "Check both EBITDA figures: excluding and including other income — formulas are printed.",
   "Use comparative period to explain movement, not just the absolute number.",
   "Drill to Reports for ledger-level proof before acting on a KPI."
  ],
  "fields": [
   {
    "name": "EBITDA",
    "required": "S",
    "meaning": "Operating earnings proxy",
    "example": "Excl. other income",
    "rule": "Both views always shown"
   },
   {
    "name": "Current ratio",
    "required": "S",
    "meaning": "Current assets ÷ current liabilities",
    "example": "2.40",
    "rule": "Numerator/denominator ledgers listed"
   }
  ],
  "dos": [
   "Quote KPI with period + company + source badge"
  ],
  "donts": [
   {
    "action": "Compare KPI across different periods/filters",
    "reason": "Apples-to-oranges",
    "impact": "Wrong conclusions"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "403 restricted",
    "message": "Maker/Checker cannot view KPIs",
    "cause": "Role restriction",
    "fix": "Ask Approver/Auditor or use Ledger/Day Book"
   }
  ],
  "tags": [
   "executive",
   "ebitda",
   "kpi",
   "pat",
   "ratio",
   "trend"
  ],
  "prevId": "dashboard",
  "nextId": "controller"
 },
 {
  "id": "controller",
  "module": "Workspace & Dashboards",
  "title": "Finance Controller",
  "routeHash": "#controller",
  "roles": [
   "Admin",
   "Approver",
   "Auditor"
  ],
  "dataSource": "mixed",
  "summary": "Books-integrity view: trial balance, balance sheet check (A = L + E), control reconciliation and open findings.\nStatus stays NOT AUDIT-READY until findings close — never hide that badge.",
  "navigation": "Dashboards → Finance Controller",
  "flow": [
   {
    "label": "TB check",
    "status": "Verify",
    "note": "Dr = Cr"
   },
   {
    "label": "BS check",
    "status": "Verify",
    "note": "Assets = Liabilities + Equity"
   },
   {
    "label": "Controls",
    "status": "Reconcile",
    "note": "Sub-ledger vs GL"
   },
   {
    "label": "Findings",
    "status": "Open",
    "note": "F-series items"
   }
  ],
  "steps": [
   "Confirm TB Dr = Cr and BS A = L + E to the paisa.",
   "Review control reconciliation: GR/IR, payables, ITC, TDS vs GL — differences are shown, never forced.",
   "Read open findings before month-end close; note which are Phase-2/not enabled yet.",
   "Export/print only after tie-outs pass."
  ],
  "fields": [
   {
    "name": "Difference",
    "required": "S",
    "meaning": "Sub-ledger minus GL",
    "example": "₹0.00",
    "rule": "Non-zero must be explained, not adjusted blindly"
   }
  ],
  "dos": [
   "Reconcile controls weekly, not only at year-end"
  ],
  "donts": [
   {
    "action": "Post a plug journal to force tie-out",
    "reason": "Hides the real error",
    "impact": "Audit qualification, fraud risk"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "Control not verifiable",
    "message": "Component data missing",
    "cause": "Legacy/unlinked data",
    "fix": "Use Legacy Migration flags; reconcile manually"
   }
  ],
  "tags": [
   "controller",
   "trial balance",
   "balance sheet",
   "reconciliation",
   "audit ready",
   "control"
  ],
  "prevId": "executive",
  "nextId": "approvals"
 },
 {
  "id": "approvals",
  "module": "Workspace & Dashboards",
  "title": "Approvals / Audit",
  "routeHash": "#approvals",
  "roles": [
   "Admin",
   "Approver",
   "Auditor"
  ],
  "dataSource": "server",
  "summary": "Pending approvals where the API exposes them, plus hash-chained audit log and delegation visibility.\nAuditor view is read-only; every approve/reverse/login is audit-logged.",
  "navigation": "Dashboards → Approvals / Audit; delegations under Purchase → Documents",
  "flow": [
   {
    "label": "Pending",
    "status": "Review",
    "note": "Own docs excluded (SoD)"
   },
   {
    "label": "Approve/Return",
    "status": "Decide",
    "note": "Reason where required"
   },
   {
    "label": "Audit chain",
    "status": "Verify",
    "note": "Hash-linked, tamper-evident"
   }
  ],
  "steps": [
   "Open Approvals to see actionable items; your own documents are excluded by SoD.",
   "Approve or return with a clear reason — it lands in the audit log.",
   "Check audit chain status; a broken chain means stop and escalate to admin.",
   "Create delegations only in Documents, with doc types, actions and validity dates."
  ],
  "fields": [
   {
    "name": "Delegation scope",
    "required": "M",
    "meaning": "Doc types + actions + dates",
    "example": "PO, approve, till 31-Mar",
    "rule": "Creator can never be delegate-approver"
   }
  ],
  "dos": [
   "Review audit log for overrides weekly"
  ],
  "donts": [
   {
    "action": "Delegate to the document creator",
    "reason": "SoD still blocks approval",
    "impact": "Wasted cycle; pick independent approver"
   },
   {
    "action": "Delete audit rows",
    "reason": "Append-only by design",
    "impact": "Tamper evidence; never attempt"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "403 audit log",
    "message": "Auditor/Admin only for full log",
    "cause": "Role restriction",
    "fix": "Approvers see own activity; ask Auditor"
   }
  ],
  "tags": [
   "approvals",
   "audit",
   "hash chain",
   "delegation",
   "override",
   "sod log"
  ],
  "prevId": "controller",
  "nextId": "vouchers"
 },
 {
  "id": "vouchers",
  "module": "Accounting",
  "title": "Accounts — Vouchers (Receipt/Payment/Journal/Contra)",
  "routeHash": "#vouchers",
  "roles": [
   "Admin",
   "Maker",
   "Approver"
  ],
  "dataSource": "local",
  "summary": "Day-to-day accounting entries with GST/TDS fields; every voucher must balance Dr = Cr.\nPosted vouchers are corrected by reversal (REV), never edited or hard-deleted.",
  "navigation": "Accounting → Accounts → Receipt / Payment / Journal / Contra tab → + Create New",
  "flow": [
   {
    "label": "Create",
    "status": "Draft entry",
    "note": "Type, date, company, ledgers"
   },
   {
    "label": "Save",
    "status": "Posted (local)",
    "note": "Dr = Cr checked"
   },
   {
    "label": "Correct",
    "status": "Reverse",
    "note": "REV voucher + fresh entry"
   }
  ],
  "steps": [
   "Pick voucher type tab, then Create New; select company/project and Dr/Cr ledgers.",
   "Enter amount before GST/TDS; choose GST/TDS rates — net is calculated and shown.",
   "Receipt: Dr Cash/Bank + TDS Receivable, Cr Income + GST Payable. Payment is the mirror.",
   "Journal/Contra hide tax fields — use them for adjustments and cash↔bank transfers.",
   "Wrong entry? Reverse it (linked REV number) and post a fresh correct voucher."
  ],
  "fields": [
   {
    "name": "Voucher number",
    "required": "M",
    "meaning": "Unique per series",
    "example": "RV-001",
    "rule": "Duplicates rejected"
   },
   {
    "name": "Debit / Credit ledger",
    "required": "M",
    "meaning": "Two sides of entry",
    "example": "Bank Dr / Sales Cr",
    "rule": "Control ledgers blocked for manual journal"
   },
   {
    "name": "Amount before GST/TDS",
    "required": "M",
    "meaning": "Taxable base",
    "example": "₹1,00,000",
    "rule": "GST added, TDS deducted from net"
   },
   {
    "name": "Narration",
    "required": "O",
    "meaning": "Why this entry",
    "example": "Dec service income",
    "rule": "Write for the auditor, not yourself"
   }
  ],
  "dos": [
   "Narration with bill/party reference",
   "Reverse, never edit, posted entries"
  ],
  "donts": [
   {
    "action": "Edit/delete a posted voucher",
    "reason": "Breaks audit trail",
    "impact": "Books cannot be trusted"
   },
   {
    "action": "Manual journal to Payables/GRNI/GST control",
    "reason": "Sub-ledger and GL diverge",
    "impact": "Reconciliation failure"
   },
   {
    "action": "Enter GST-inclusive amount as base",
    "reason": "Tax double-counted",
    "impact": "GST payable wrong"
   }
  ],
  "glImpact": [
   {
    "debit": "Cash/Bank + TDS Receivable",
    "credit": "Income + GST Payable",
    "note": "Receipt with GST/TDS"
   },
   {
    "debit": "Expense + Input GST",
    "credit": "TDS Payable + Cash/Bank",
    "note": "Payment with GST/TDS"
   }
  ],
  "errors": [
   {
    "code": "Unbalanced",
    "message": "Dr ≠ Cr",
    "cause": "Amount/ledger mistake",
    "fix": "Fix amounts; residual ≤₹1 goes to Rounding Difference"
   },
   {
    "code": "Control ledger blocked",
    "message": "Manual journal to control account",
    "cause": "Payables/GRNI/GST/TDS/Inventory",
    "fix": "Post via P2P/Bill flow instead"
   }
  ],
  "tags": [
   "voucher",
   "receipt",
   "payment",
   "journal",
   "contra",
   "entry",
   "reverse",
   "dr cr"
  ],
  "prevId": "approvals",
  "nextId": "ledgers"
 },
 {
  "id": "ledgers",
  "module": "Accounting",
  "title": "Ledgers (Chart of Accounts master)",
  "routeHash": "#ledgers",
  "roles": [
   "Admin",
   "Maker",
   "Checker"
  ],
  "dataSource": "local",
  "summary": "Ledger master with groups and opening balances; balances update live from vouchers.\nGroup decides whether a ledger hits P&L or Balance Sheet — choose carefully.",
  "navigation": "Accounting → Ledgers → + New ledger",
  "flow": [
   {
    "label": "Create ledger",
    "status": "Master",
    "note": "Name + group"
   },
   {
    "label": "Opening balance",
    "status": "Setup",
    "note": "Dr/Cr at start"
   },
   {
    "label": "Balance",
    "status": "Live",
    "note": "From vouchers"
   }
  ],
  "steps": [
   "Create ledger with a clear name and the correct group (Income, Expenses, Assets, Liabilities…).",
   "Enter opening balance with Dr/Cr as per last audited TB.",
   "Salary Payable/employee payable → Current Liabilities; Salary Expense → Indirect Expenses.",
   "Soft-delete unused ledgers; never delete ledgers with transactions."
  ],
  "fields": [
   {
    "name": "Group",
    "required": "M",
    "meaning": "P&L vs BS classification",
    "example": "Current Liabilities",
    "rule": "Wrong group = wrong statements"
   },
   {
    "name": "Opening balance",
    "required": "O",
    "meaning": "Brought-forward amount",
    "example": "₹1,15,000 Dr",
    "rule": "Total opening Dr must equal Cr"
   }
  ],
  "dos": [
   "Match opening TB to audited TB before go-live"
  ],
  "donts": [
   {
    "action": "Create duplicate ledgers for same party",
    "reason": "Balances split, ageing wrong",
    "impact": "Use vendor/customer master instead"
   },
   {
    "action": "Put expense ledger under Assets",
    "reason": "Profit overstated",
    "impact": "Audit adjustment"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "Opening mismatch",
    "message": "Opening Dr ≠ Cr",
    "cause": "Missing ledger/balance",
    "fix": "Reconcile to audited TB"
   }
  ],
  "tags": [
   "ledger",
   "coa",
   "group",
   "opening balance",
   "chart of accounts"
  ],
  "prevId": "vouchers",
  "nextId": "finance"
 },
 {
  "id": "finance",
  "module": "Accounting",
  "title": "Finance — COA, Periods, Bank & BRS",
  "routeHash": "#finance",
  "roles": [
   "Admin",
   "Maker",
   "Approver"
  ],
  "dataSource": "local",
  "summary": "Finance tabs: Chart of Accounts, Periods, Bank & BRS, GST, TDS, Fixed Assets, Accruals, Year-End.\nPeriod locking protects closed months from back-dated postings.",
  "navigation": "Accounting → Finance → tab (Chart of Accounts / Periods / Bank & BRS / …)",
  "flow": [
   {
    "label": "COA",
    "status": "Structure",
    "note": "5 roots: A/L/E/I/Exp"
   },
   {
    "label": "Periods",
    "status": "Lock",
    "note": "Close month/FY"
   },
   {
    "label": "BRS",
    "status": "Reconcile",
    "note": "Bank vs books CSV match"
   }
  ],
  "steps": [
   "Review COA tree before creating ledgers — post to leaf ledgers only.",
   "Close/lock periods after month-end; reopen only with approver reason.",
   "BRS: import bank CSV, match entries, clear unmatched with narration — never force-match.",
   "Year-End transfers P&L to Retained Earnings after all adjustments."
  ],
  "fields": [
   {
    "name": "Period status",
    "required": "M",
    "meaning": "Open / Closed / Locked",
    "example": "Mar-2027 Locked",
    "rule": "Locked period rejects postings"
   },
   {
    "name": "Bank statement CSV",
    "required": "O",
    "meaning": "For BRS matching",
    "example": "HDFC-Mar.csv",
    "rule": "Duplicates must be flagged, not matched twice"
   }
  ],
  "dos": [
   "Lock periods monthly",
   "BRS every month, age unmatched items"
  ],
  "donts": [
   {
    "action": "Post into locked period by changing date",
    "reason": "Cut-off fraud risk",
    "impact": "Audit finding; use current period + narration"
   },
   {
    "action": "Force-match BRS differences",
    "reason": "Hides bank errors/charges",
    "impact": "Cash balance wrong"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "Period locked",
    "message": "Posting date in closed period",
    "cause": "Back-dated entry",
    "fix": "Post in open period or get reopen approval"
   }
  ],
  "tags": [
   "finance",
   "period",
   "lock",
   "brs",
   "bank reconciliation",
   "coa",
   "year end"
  ],
  "prevId": "ledgers",
  "nextId": "finance-tax-assets"
 },
 {
  "id": "finance-tax-assets",
  "module": "Accounting",
  "title": "Finance — GST, TDS, Fixed Assets, Accruals",
  "routeHash": "#finance",
  "roles": [
   "Admin",
   "Maker",
   "Approver"
  ],
  "dataSource": "local",
  "summary": "GST set-off summary, TDS challan/return data, fixed-asset depreciation (SLM/WDV) and accrual auto-reversal.\nSummaries support filing; Nexora does not file returns for you.",
  "navigation": "Accounting → Finance → GST / TDS / Fixed Assets / Accruals tabs",
  "flow": [
   {
    "label": "GST set-off",
    "status": "Compute",
    "note": "Input vs output by component"
   },
   {
    "label": "TDS",
    "status": "Deduct/pay",
    "note": "Challan + 26Q data"
   },
   {
    "label": "Assets",
    "status": "Depreciate",
    "note": "SLM/WDV, CWIP separate"
   },
   {
    "label": "Accruals",
    "status": "Reverse",
    "note": "Auto-reverse next period"
   }
  ],
  "steps": [
   "GST: check Input (CGST/SGST/IGST) vs Output; pay net via challan; blocked ITC stays in cost.",
   "TDS: deduct at credit/payment whichever earlier; deposit via challan; prepare 26Q data.",
   "Assets: capitalise to Fixed Assets/CWIP, set life/residual/method, run depreciation journal.",
   "Accruals: book month-end expense with auto-reversal so next month does not double-count."
  ],
  "fields": [
   {
    "name": "ITC eligibility",
    "required": "M",
    "meaning": "Eligible / partial / blocked 17(5)",
    "example": "Blocked → cost",
    "rule": "Wrong claim = reversal + interest"
   },
   {
    "name": "Depreciation method",
    "required": "M",
    "meaning": "SLM or WDV",
    "example": "WDV 15%",
    "rule": "Follow Schedule II / policy"
   },
   {
    "name": "TDS section",
    "required": "M",
    "meaning": "Rate + threshold from master",
    "example": "194J / 393(1)",
    "rule": "Never hard-code rates in narration"
   }
  ],
  "dos": [
   "Reconcile GST summary with GSTR-2B/3B",
   "Asset register ↔ GL every quarter"
  ],
  "donts": [
   {
    "action": "Claim blocked ITC (17(5))",
    "reason": "Statutory disallowance",
    "impact": "Reversal with interest/penalty"
   },
   {
    "action": "Expense a capital asset",
    "reason": "P&L and BS both wrong",
    "impact": "Depreciation and tax impact"
   }
  ],
  "glImpact": [
   {
    "debit": "Depreciation Expense",
    "credit": "Accumulated Depreciation",
    "note": "Monthly depreciation journal"
   },
   {
    "debit": "GST Payable",
    "credit": "Input GST + Cash (challan)",
    "note": "Set-off then pay balance"
   }
  ],
  "errors": [
   {
    "code": "GST mismatch",
    "message": "Books vs 2B difference",
    "cause": "Vendor not filed / wrong GSTIN",
    "fix": "Hold ITC till it reflects in 2B"
   }
  ],
  "tags": [
   "gst",
   "tds",
   "fixed assets",
   "depreciation",
   "accrual",
   "cwip",
   "itc",
   "set-off"
  ],
  "prevId": "finance",
  "nextId": "reports"
 },
 {
  "id": "reports",
  "module": "Accounting",
  "title": "Reports — TB, P&L, Balance Sheet, Cash Flow",
  "routeHash": "#reports",
  "roles": [
   "Admin",
   "Approver",
   "Auditor"
  ],
  "dataSource": "local",
  "summary": "Trial Balance, P&L, Balance Sheet, Cash Flow, Day Book, Group Summary and ledger statement with CSV export.\nCheck Dr = Cr and A = L + E before sharing any report.",
  "navigation": "Accounting → Reports → Print reports / Export TB/P&L/BS/Day Book CSV",
  "flow": [
   {
    "label": "TB",
    "status": "Verify",
    "note": "Opening+Period+Closing"
   },
   {
    "label": "P&L",
    "status": "Performance",
    "note": "Gross/Net profit"
   },
   {
    "label": "BS",
    "status": "Position",
    "note": "A = L + E"
   },
   {
    "label": "Cash Flow",
    "status": "Movement",
    "note": "Indirect method"
   }
  ],
  "steps": [
   "Pick company/project/period filters first; note them on the printout.",
   "TB: confirm Closing Dr = Cr. BS: confirm Assets = Liabilities + Equity.",
   "P&L should contain only income/expenses — no stock, CWIP, WIP or recoverable GST.",
   "Export CSV for auditor; keep the filter note with the file."
  ],
  "fields": [
   {
    "name": "As-of date",
    "required": "O",
    "meaning": "Report cut-off",
    "example": "31-Mar-2027",
    "rule": "Future dates distort ageing"
   }
  ],
  "dos": [
   "Tie sub-ledgers to GL before month-end sign-off"
  ],
  "donts": [
   {
    "action": "Share report without filter/date note",
    "reason": "Reader assumes full books",
    "impact": "Wrong decisions"
   },
   {
    "action": "Edit CSV then call it system report",
    "reason": "Breaks audit evidence",
    "impact": "Always regenerate from system"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "TB difference",
    "message": "Dr ≠ Cr",
    "cause": "Unbalanced/opening error",
    "fix": "Find voucher/opening causing difference"
   }
  ],
  "tags": [
   "reports",
   "trial balance",
   "p&l",
   "balance sheet",
   "cash flow",
   "day book",
   "export"
  ],
  "prevId": "finance-tax-assets",
  "nextId": "branches"
 },
 {
  "id": "branches",
  "module": "Purchase (P2P)",
  "title": "Branches (Plants)",
  "routeHash": "#purchase",
  "roles": [
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "Each branch/plant has its own GSTIN, state code and storage — this drives place-of-supply on every PO/Bill.\nOne default branch is auto-created; add branches before multi-state purchasing.",
  "navigation": "Purchase → Branches tab",
  "flow": [
   {
    "label": "Create branch",
    "status": "Master",
    "note": "Code, state, GSTIN"
   },
   {
    "label": "Default branch",
    "status": "Auto-select",
    "note": "Single-branch ease"
   },
   {
    "label": "PO ship-to",
    "status": "Transact",
    "note": "POS decides IGST vs CGST+SGST"
   }
  ],
  "steps": [
   "Create branch with code, name, address, state + state code, PIN and GSTIN.",
   "GSTIN must pass checksum, match company PAN and the branch state.",
   "Mark the main branch as default; PR/PO auto-select it when only one branch is active.",
   "Deactivate closed branches; never delete branches with documents."
  ],
  "fields": [
   {
    "name": "Branch code",
    "required": "M",
    "meaning": "Short plant code",
    "example": "MAIN / GJ01",
    "rule": "Used in document numbering"
   },
   {
    "name": "State code",
    "required": "M",
    "meaning": "2-digit GST state",
    "example": "27 / 24",
    "rule": "Wrong code flips GST type"
   },
   {
    "name": "GSTIN",
    "required": "M",
    "meaning": "Branch registration",
    "example": "24ABCDE1234F1Z5",
    "rule": "PAN part must match company"
   }
  ],
  "dos": [
   "Create branch before first PO for that state"
  ],
  "donts": [
   {
    "action": "Use HO GSTIN for another state delivery",
    "reason": "POS/ITC wrong",
    "impact": "GST notice, ITC denial"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "GSTIN state mismatch",
    "message": "GSTIN prefix ≠ state code",
    "cause": "Wrong GSTIN or state",
    "fix": "Correct master before transacting"
   }
  ],
  "tags": [
   "branch",
   "plant",
   "gstin",
   "place of supply",
   "pos",
   "state"
  ],
  "prevId": "reports",
  "nextId": "vendors"
 },
 {
  "id": "vendors",
  "module": "Purchase (P2P)",
  "title": "Vendor Master",
  "routeHash": "#purchase",
  "roles": [
   "Admin",
   "Buyer",
   "Store",
   "AP",
   "Approver",
   "Auditor"
  ],
  "dataSource": "server",
  "summary": "Vendor master with GSTIN/PAN validation, MSME, TDS/LDC, bank details (masked) and maker-checker approval.\nBank changes need higher approval and put payments on hold — fraud control.",
  "navigation": "Purchase → Vendors tab → create → Checker approves",
  "flow": [
   {
    "label": "Create",
    "status": "PendingApproval",
    "note": "Maker enters"
   },
   {
    "label": "Approve",
    "status": "Active",
    "note": "Checker/Admin, not creator"
   },
   {
    "label": "Use",
    "status": "PO/Bill",
    "note": "Approved vendors only"
   },
   {
    "label": "Bank change",
    "status": "Hold",
    "note": "Re-approval required"
   }
  ],
  "steps": [
   "Select vendor type: Regular, Composition, Unregistered, SEZ/Import/Foreign (country field; foreign needs no Indian PIN/GSTIN).",
   "Enter GSTIN — checksum, PAN (chars 3–12) and state (first 2) are validated; fix at source.",
   "Fill MSME/Udyam, payment terms, TDS section and LDC details if any.",
   "Enter bank account/IFSC — shown masked (****9012); duplicate bank account warns (V07).",
   "Submit for approval; creator cannot approve. Bank edit later needs Approver/Admin + payment hold."
  ],
  "fields": [
   {
    "name": "GSTIN",
    "required": "M*",
    "meaning": "Regular vendor registration",
    "example": "27ABCDE1234F1Z5",
    "rule": "*Not for unregistered/foreign"
   },
   {
    "name": "PAN",
    "required": "M*",
    "meaning": "Tax identity for TDS",
    "example": "ABCDE1234F",
    "rule": "No PAN = higher TDS + warning"
   },
   {
    "name": "MSME / Udyam",
    "required": "O",
    "meaning": "Drives 15/45-day due-date cap",
    "example": "UDYAM-MH-00-0000000",
    "rule": "Wrong flag breaks 43B(h) compliance"
   },
   {
    "name": "Bank account",
    "required": "M",
    "meaning": "Payment destination, masked",
    "example": "****9012",
    "rule": "Duplicate account → V07 warning"
   },
   {
    "name": "LDC",
    "required": "O",
    "meaning": "Lower TDS certificate + limit",
    "example": "0.5% up to ₹40,000",
    "rule": "Expired LDC warns at Bill"
   }
  ],
  "dos": [
   "Verify GSTIN + bank proof before approval",
   "Keep vendor documents attached (Documents tab)"
  ],
  "donts": [
   {
    "action": "Approve your own vendor",
    "reason": "Maker-checker block",
    "impact": "Fraud/duplicate vendor risk"
   },
   {
    "action": "Pay to changed bank without re-approval",
    "reason": "Classic payment fraud",
    "impact": "Payment hold exists for this reason"
   },
   {
    "action": "Create duplicate vendor for same GSTIN",
    "reason": "Split ageing, duplicate payments",
    "impact": "Search before creating"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "V02 GSTIN checksum",
    "message": "Invalid GSTIN",
    "cause": "Typo/PAN/state mismatch",
    "fix": "Re-enter from GST certificate"
   },
   {
    "code": "V07 duplicate bank",
    "message": "Same bank account on another vendor",
    "cause": "Possible duplicate/fraud",
    "fix": "Verify both vendors before approving"
   }
  ],
  "tags": [
   "vendor",
   "supplier",
   "gstin",
   "pan",
   "msme",
   "bank",
   "ldc",
   "duplicate"
  ],
  "prevId": "branches",
  "nextId": "items"
 },
 {
  "id": "items",
  "module": "Purchase (P2P)",
  "title": "Item Master",
  "routeHash": "#purchase",
  "roles": [
   "Admin",
   "Buyer",
   "Store",
   "AP",
   "Approver",
   "Auditor"
  ],
  "dataSource": "server",
  "summary": "Item master: type, UoM with decimal control, HSN/SAC, GST rate (effective-dated), ITC eligibility and GL mapping.\nITC blocked under 17(5) must be marked here so Bills post GST to cost, not Input GST.",
  "navigation": "Purchase → Items tab",
  "flow": [
   {
    "label": "Create item",
    "status": "Master",
    "note": "Type/UoM/HSN"
   },
   {
    "label": "Tax setup",
    "status": "Effective-dated",
    "note": "GST + ITC flag"
   },
   {
    "label": "Use",
    "status": "PR/PO",
    "note": "Price + GL from master"
   }
  ],
  "steps": [
   "Choose item type: Stock, Expense, Fixed Asset/CWIP or Service — it decides the GRN GL.",
   "Set UoM and decimals (NOS = 0 decimals; 10.5 NOS will block).",
   "Enter HSN/SAC and GST rate with effective date; mark ITC eligible/partial/blocked 17(5).",
   "Set valuation (MAP), storage location, reorder level and preferred vendor if used."
  ],
  "fields": [
   {
    "name": "UoM decimals",
    "required": "M",
    "meaning": "Qty precision",
    "example": "BAG 0, SQM 2",
    "rule": "Fractional NOS blocked"
   },
   {
    "name": "HSN/SAC",
    "required": "M",
    "meaning": "GST classification",
    "example": "2523 cement",
    "rule": "Wrong HSN = wrong rate/return"
   },
   {
    "name": "ITC flag",
    "required": "M",
    "meaning": "Eligible/partial/blocked",
    "example": "Blocked 17(5)",
    "rule": "Drives Bill GST posting"
   },
   {
    "name": "GL account",
    "required": "M",
    "meaning": "Stock/WIP/Expense/Asset",
    "example": "Inventory-Stock",
    "rule": "Wrong GL distorts BS/P&L"
   }
  ],
  "dos": [
   "One item code per material/spec",
   "Review GST rates when notifications change"
  ],
  "donts": [
   {
    "action": "Mark blocked-ITC item as eligible",
    "reason": "Wrong ITC claim",
    "impact": "Reversal + interest"
   },
   {
    "action": "Create same material in two UoMs without conversion",
    "reason": "Stock and MAP chaos",
    "impact": "Use UoM conversion in master"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "UoM decimal",
    "message": "Qty exceeds UoM decimals",
    "cause": "10.5 NOS entered",
    "fix": "Round qty or fix item UoM"
   }
  ],
  "tags": [
   "item",
   "material",
   "hsn",
   "sac",
   "uom",
   "itc",
   "17(5)",
   "map"
  ],
  "prevId": "vendors",
  "nextId": "pr"
 },
 {
  "id": "pr",
  "module": "Purchase (P2P)",
  "title": "Purchase Requisition (PR)",
  "routeHash": "#purchase",
  "roles": [
   "Buyer",
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "Internal demand document: what is needed, how much, for which branch/project and by when.\nApproved PR lines are the only clean source for PO — PO qty cannot exceed open PR qty.",
  "navigation": "Purchase → PR tab → create → Submit → Approver approves",
  "flow": [
   {
    "label": "Draft",
    "status": "TMP number",
    "note": "Maker creates"
   },
   {
    "label": "Submitted",
    "status": "PR/FY/00001",
    "note": "Number on first submit"
   },
   {
    "label": "Approved",
    "status": "Open qty",
    "note": "Available for PO"
   },
   {
    "label": "Consumed",
    "status": "PO linked",
    "note": "Open qty reduces"
   }
  ],
  "steps": [
   "Create PR: branch, project, item, qty, estimated rate, need-by date, account assignment.",
   "Stock items need storage location; cost centre/asset fields appear only when relevant.",
   "Submit — final PR number is allotted gaplessly per branch+FY on first submit.",
   "Approver (not creator) approves or returns with reason.",
   "Buyer picks open PR lines in PO; short-close/cancel releases qty back."
  ],
  "fields": [
   {
    "name": "Qty",
    "required": "M",
    "meaning": "Required quantity",
    "example": "200 BAG",
    "rule": "Respects UoM decimals"
   },
   {
    "name": "Estimated rate",
    "required": "O",
    "meaning": "Budget indication",
    "example": "₹400/BAG",
    "rule": "PO price can differ within tolerance"
   },
   {
    "name": "Need-by date",
    "required": "M",
    "meaning": "Delivery expectation",
    "example": "2026-12-28",
    "rule": "Past date warns"
   }
  ],
  "dos": [
   "One PR per project/branch need",
   "Attach justification for high-value PR"
  ],
  "donts": [
   {
    "action": "Raise PO without PR to save time",
    "reason": "No demand approval/budget check",
    "impact": "Unauthorised spend"
   },
   {
    "action": "Approve own PR",
    "reason": "SoD block",
    "impact": "Ask another Approver"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "403 SoD",
    "message": "Creator cannot approve PR",
    "cause": "Same user",
    "fix": "Different Approver must approve"
   }
  ],
  "tags": [
   "pr",
   "requisition",
   "demand",
   "indent",
   "approval"
  ],
  "prevId": "items",
  "nextId": "po"
 },
 {
  "id": "po",
  "module": "Purchase (P2P)",
  "title": "Purchase Order / Work Order (PO/WO)",
  "routeHash": "#purchase",
  "roles": [
   "Buyer",
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "Binding order to vendor: linked PR lines, price, GST by place-of-supply, header discount/freight, terms and approvals.\nApproved PO changes create a new version and need re-approval — never silent edits.",
  "navigation": "Purchase → PO tab → Select PR items → Submit → Approve → Send",
  "flow": [
   {
    "label": "Draft",
    "status": "From PR",
    "note": "Price/GST computed"
   },
   {
    "label": "Submitted",
    "status": "PO/FY/00001",
    "note": "Gapless number"
   },
   {
    "label": "Approved",
    "status": "Commitment",
    "note": "Budget consumed"
   },
   {
    "label": "Sent/Ack",
    "status": "Vendor",
    "note": "GRN can start"
   },
   {
    "label": "Short-close",
    "status": "Release",
    "note": "Open qty freed with reason"
   }
  ],
  "steps": [
   "Create PO, click Select PR items and pick open lines — hard link is stored.",
   "Check vendor, ship-to branch: same state = CGST+SGST, different = IGST. POS rule is shown.",
   "Enter net price, discount, freight; header discount apportions on item value only, paisa-exact.",
   "For WO: BOQ lines, retention %, mobilisation advance %, TDS, FIM terms.",
   "Submit → Approver approves (budget hard-stop if exceeded) → Send to vendor.",
   "Revision: edit creates version+1, status REVISION_PENDING, resubmit/reapprove. Billed line price cannot change — use DN/CN/SUB."
  ],
  "fields": [
   {
    "name": "Ship-to branch",
    "required": "M",
    "meaning": "Decides POS/GST type",
    "example": "GJ (24)",
    "rule": "Changing branch flips CGST+SGST↔IGST"
   },
   {
    "name": "Net price",
    "required": "M",
    "meaning": "Rate per UoM before GST",
    "example": "₹400/BAG",
    "rule": "Bill variance checked against this"
   },
   {
    "name": "Header discount",
    "required": "O",
    "meaning": "Apportioned to lines",
    "example": "₹1,000",
    "rule": "Not on freight; remainder paisa-split"
   },
   {
    "name": "Planned freight (GTA)",
    "required": "O",
    "meaning": "Freight clearing FR1",
    "example": "₹5,000",
    "rule": "Cleared by BILL-FRT with RCM"
   }
  ],
  "dos": [
   "Send PO only after approval",
   "Attach vendor quotation/terms in Documents"
  ],
  "donts": [
   {
    "action": "Change vendor after GRN/Bill",
    "reason": "Link integrity block (T049)",
    "impact": "Cancel/reverse downstream first"
   },
   {
    "action": "Reduce qty below received/invoiced",
    "reason": "T050 block",
    "impact": "Use returns/notes instead"
   },
   {
    "action": "GRN against draft PO",
    "reason": "T048 block",
    "impact": "Approve PO first"
   }
  ],
  "glImpact": [
   {
    "debit": "— (commitment only)",
    "credit": "—",
    "note": "No GL till GRN/SES; budget commitment recorded"
   }
  ],
  "errors": [
   {
    "code": "Budget exceeded",
    "message": "Approval hard-stop 422",
    "cause": "Commitment > budget",
    "fix": "Increase budget or reduce PO"
   },
   {
    "code": "P2P_CONFLICT_VERSION",
    "message": "Stale version 409",
    "cause": "Someone else updated",
    "fix": "Reload and re-apply change"
   }
  ],
  "tags": [
   "po",
   "purchase order",
   "work order",
   "wo",
   "boq",
   "variation",
   "short close",
   "version"
  ],
  "prevId": "pr",
  "nextId": "grn"
 },
 {
  "id": "grn",
  "module": "Purchase (P2P)",
  "title": "Goods Receipt Note (GRN)",
  "routeHash": "#purchase",
  "roles": [
   "Store",
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "Store confirms what physically arrived: challan qty, received, accepted and rejected with reason.\nOnly accepted qty hits stock and GR/IR — rejected qty never enters value.",
  "navigation": "Purchase → GRN tab → pick open PO item → Post",
  "flow": [
   {
    "label": "Draft",
    "status": "Against PO",
    "note": "One PO per GRN"
   },
   {
    "label": "Posted",
    "status": "Stock + GR/IR",
    "note": "Accepted qty only"
   },
   {
    "label": "Invoiced",
    "status": "Bill linked",
    "note": "Reversal blocked"
   },
   {
    "label": "Reversed",
    "status": "GRN-REV",
    "note": "Linked reversal voucher"
   }
  ],
  "steps": [
   "Pick open PO item; enter challan no/date, vehicle, LR, e-way bill and gate entry.",
   "Enter Received, Accepted, Rejected (Accepted + Rejected = Received) with rejection reason.",
   "Over-delivery beyond tolerance blocks; Approver override needs a reason.",
   "Post: Dr Inventory/WIP/Asset/Purchases, Cr GR/IR at PO value for accepted qty.",
   "Partial GRNs are fine; PO open qty updates (200 ordered, 150 accepted → 50 open)."
  ],
  "fields": [
   {
    "name": "Accepted qty",
    "required": "M",
    "meaning": "Good qty into stock",
    "example": "150 BAG",
    "rule": "Only this values GR/IR"
   },
   {
    "name": "Rejected qty + reason",
    "required": "M*",
    "meaning": "Damaged/short qty",
    "example": "10 — wet bags",
    "rule": "*Reason mandatory if rejected > 0"
   },
   {
    "name": "Challan no.",
    "required": "M",
    "meaning": "Vendor delivery document",
    "example": "CH-7781",
    "rule": "Duplicate challan warns"
   }
  ],
  "dos": [
   "Count physically, never copy PO qty",
   "Photo/attach damaged goods evidence"
  ],
  "donts": [
   {
    "action": "Accept full challan qty without counting",
    "reason": "Pay for goods not received",
    "impact": "Stock + payable both wrong"
   },
   {
    "action": "Reverse invoiced GRN",
    "reason": "G10 block",
    "impact": "Use DN-RET/returns flow"
   },
   {
    "action": "Post GRN without PO",
    "reason": "No price/approval control",
    "impact": "Create PO first (except approved NPO cases)"
   }
  ],
  "glImpact": [
   {
    "debit": "Inventory / WIP / CWIP",
    "credit": "GR/IR Clearing",
    "note": "Accepted qty × PO rate"
   }
  ],
  "errors": [
   {
    "code": "G10",
    "message": "Cannot reverse invoiced GRN",
    "cause": "Bill already posted",
    "fix": "Reverse bill first or use DN-RET"
   },
   {
    "code": "Over-delivery 422",
    "message": "Qty beyond tolerance",
    "cause": "Excess receipt",
    "fix": "Approver override with reason or return excess"
   }
  ],
  "tags": [
   "grn",
   "goods receipt",
   "accepted",
   "rejected",
   "challan",
   "stock",
   "grir",
   "over delivery"
  ],
  "prevId": "po",
  "nextId": "ses"
 },
 {
  "id": "ses",
  "module": "Purchase (P2P)",
  "title": "Service Entry / RA Bill (SES-RA)",
  "routeHash": "#purchase",
  "roles": [
   "Store",
   "Buyer",
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "Service/work confirmation: measurement book (MB) quantities, cumulative BOQ and FIM reconciliation.\nCertifier and accepter must differ from creator — site SoD.",
  "navigation": "Purchase → SES / RA tab → Submit → Certify → Accept → Post",
  "flow": [
   {
    "label": "Draft",
    "status": "MB entry",
    "note": "L×B×H qty"
   },
   {
    "label": "Submitted",
    "status": "Certify",
    "note": "Site engineer"
   },
   {
    "label": "Certified",
    "status": "Accept",
    "note": "Approver"
   },
   {
    "label": "Posted",
    "status": "WIP + GR/IR",
    "note": "Bill can follow"
   }
  ],
  "steps": [
   "Pick PO/WO line; enter service period and MB reference (mandatory for RA).",
   "Enter measurements (Nos × L × B × H); check Contract | Prev | This | Up-to-date | Balance.",
   "Record FIM issued/returned/wastage; excess wastage is recoverable.",
   "Submit → Certify (not creator) → Accept (not certifier) → Post: Dr Project WIP, Cr GR/IR.",
   "Variation needed beyond BOQ? Approve PO variation first, then certify extra qty."
  ],
  "fields": [
   {
    "name": "MB reference",
    "required": "M",
    "meaning": "Measurement book page/ref",
    "example": "MB-12 p.44",
    "rule": "No MB = no RA certification"
   },
   {
    "name": "This-bill qty",
    "required": "M",
    "meaning": "Current measurement",
    "example": "200 sq.m.",
    "rule": "Cumulative cannot exceed BOQ+variation"
   },
   {
    "name": "FIM wastage %",
    "required": "O",
    "meaning": "Allowed consumption loss",
    "example": "2%",
    "rule": "Excess recovered in Bill"
   }
  ],
  "dos": [
   "Joint measurement with client/contractor sign",
   "Attach MB scan in Documents"
  ],
  "donts": [
   {
    "action": "Certify own SES",
    "reason": "SoD block",
    "impact": "Independent certifier required"
   },
   {
    "action": "Bill beyond BOQ without variation",
    "reason": "Cap block",
    "impact": "Approve PO-VAR first"
   },
   {
    "action": "Book WIP directly to expense",
    "reason": "Project profit/P&L distort",
    "impact": "WIP stays on Balance Sheet"
   }
  ],
  "glImpact": [
   {
    "debit": "Project WIP",
    "credit": "GR/IR Clearing",
    "note": "Certified value"
   }
  ],
  "errors": [
   {
    "code": "BOQ cap",
    "message": "Cumulative qty exceeds contract",
    "cause": "Over-measurement",
    "fix": "Variation order or correct MB"
   }
  ],
  "tags": [
   "ses",
   "ra bill",
   "measurement",
   "mb",
   "jmr",
   "boq",
   "fim",
   "wip",
   "subcontract"
  ],
  "prevId": "grn",
  "nextId": "bills"
 },
 {
  "id": "bills",
  "module": "Purchase (P2P)",
  "title": "Vendor Bill — 3-Way Match",
  "routeHash": "#purchase",
  "roles": [
   "AP",
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "AP posts vendor invoice against GRN/SES with 3-way match (PO vs receipt vs bill), GST/RCM, TDS, retention and recoveries.\nAlways Simulate Posting first; tolerance breach posts as POSTED_BLOCKED, not payable.",
  "navigation": "Purchase → Bills tab → pick GRN/SES → Simulate Posting → Post",
  "flow": [
   {
    "label": "Draft",
    "status": "Simulate",
    "note": "Preview Dr/Cr + will_block"
   },
   {
    "label": "Posted",
    "status": "Payable",
    "note": "Within tolerance"
   },
   {
    "label": "POSTED_BLOCKED",
    "status": "Held",
    "note": "Price/amount/date breach"
   },
   {
    "label": "Released",
    "status": "Payable",
    "note": "Approver + reason, not poster"
   },
   {
    "label": "Paid",
    "status": "Closed",
    "note": "Via Payments"
   }
  ],
  "steps": [
   "Pick open GRN/SES item; enter vendor invoice no/date/IRN and rate.",
   "Click Simulate Posting: verify taxable, CGST/SGST or IGST, TDS, retention, net payable, will_block.",
   "Post. Clean example: 150×₹403, GST ₹5,440.50+₹5,440.50, total ₹71,331, variance ₹450 within tolerance.",
   "Blocked example: variance ₹750 > min(2%,₹500) → POSTED_BLOCKED (PRICE); payment is barred till release.",
   "Release: Approver (not poster) with mandatory reason; hold/unhold for disputes.",
   "Duplicate invoice (same vendor+number+FY) and duplicate IRN are blocked; reverse unpaid bill to re-enter."
  ],
  "fields": [
   {
    "name": "Vendor invoice no.",
    "required": "M",
    "meaning": "Vendor's bill number",
    "example": "INV-001",
    "rule": "Normalised duplicate check"
   },
   {
    "name": "Rate",
    "required": "M",
    "meaning": "Billed rate vs PO rate",
    "example": "₹403 vs ₹400",
    "rule": "Variance vs tolerance master"
   },
   {
    "name": "TDS section/LDC",
    "required": "M",
    "meaning": "From vendor/master",
    "example": "2% / LDC 0.5%",
    "rule": "Base excludes advance already taxed"
   },
   {
    "name": "Retention %",
    "required": "O",
    "meaning": "Held till DLP/release",
    "example": "5%",
    "rule": "Liability, not expense"
   },
   {
    "name": "Advance recovery",
    "required": "O",
    "meaning": "Adjust mobilisation advance",
    "example": "10% of RA",
    "rule": "Do not also PAY-ADV-ADJ same amount"
   }
  ],
  "dos": [
   "Simulate before every post",
   "Attach vendor invoice + e-invoice IRN"
  ],
  "donts": [
   {
    "action": "Pay a blocked/held bill",
    "reason": "Payment form blocks (Y02)",
    "impact": "Release first with reason"
   },
   {
    "action": "Enter GST on composition vendor bill",
    "reason": "Bill of Supply only, no ITC",
    "impact": "Remove GST; system blocks"
   },
   {
    "action": "Double-count advance recovery",
    "reason": "Bill deduction + PAY-ADV-ADJ",
    "impact": "Payable understated; pick one route"
   },
   {
    "action": "Ignore RCM on GTA/unregistered",
    "reason": "GST liability missed",
    "impact": "Use RCM bill type; pay via cash ledger"
   }
  ],
  "glImpact": [
   {
    "debit": "GR/IR + Price Variance + Input GST",
    "credit": "Trade Payables (net) + TDS + Retention + Advance recovery",
    "note": "3-way matched bill"
   }
  ],
  "errors": [
   {
    "code": "B03 qty",
    "message": "Bill qty > accepted−invoiced",
    "cause": "Over-billing",
    "fix": "Bill only received/certified balance"
   },
   {
    "code": "Duplicate 409",
    "message": "Same invoice/IRN exists",
    "cause": "Double entry",
    "fix": "Find original; reverse it first if wrong"
   },
   {
    "code": "POSTED_BLOCKED PRICE",
    "message": "Variance beyond tolerance",
    "cause": "Rate hike without PO revision",
    "fix": "Approver release or DN/CN correction"
   }
  ],
  "tags": [
   "bill",
   "invoice",
   "miro",
   "3-way match",
   "blocked",
   "simulate",
   "gst",
   "rcm",
   "tds",
   "retention",
   "duplicate"
  ],
  "prevId": "ses",
  "nextId": "notes"
 },
 {
  "id": "notes",
  "module": "Purchase (P2P)",
  "title": "Debit/Credit Notes & Returns",
  "routeHash": "#purchase",
  "roles": [
   "AP",
   "Store",
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "Correct billed value/qty without editing posted bills: DN/CN, SUB-DR/SUB-CR and GRN returns.\nNotes need approval (creator ≠ approver) and vendor note references for GST.",
  "navigation": "Purchase → Notes (DN/CN) tab; returns via GRN-RET on GRN",
  "flow": [
   {
    "label": "Draft note",
    "status": "Reason mandatory",
    "note": "Qty/price/return"
   },
   {
    "label": "Approved",
    "status": "Approver",
    "note": "SoD"
   },
   {
    "label": "Posted",
    "status": "Payable adjusts",
    "note": "GST/TDS reversed as applicable"
   }
  ],
  "steps": [
   "Pre-bill return: GRN-RET reduces stock and GR/IR; only balance remains billable.",
   "Post-bill return: DN-RET with vendor credit-note no/date/IRN; GST reverses proportionally.",
   "Price correction: DN-PRICE/CN-PRICE; subsequent debit SUB-DR for rate hike (invoiced qty unchanged).",
   "Submit → Approver approves → Post; check bill net payable and paid status refresh."
  ],
  "fields": [
   {
    "name": "Reason",
    "required": "M",
    "meaning": "Why note is raised",
    "example": "Rate difference",
    "rule": "Audit trail"
   },
   {
    "name": "Vendor CN no/date/IRN",
    "required": "M*",
    "meaning": "GST credit note reference",
    "example": "CN-55 / IRN…",
    "rule": "*For DN-RET GST reversal"
   },
   {
    "name": "Qty",
    "required": "M*",
    "meaning": "Return qty cap",
    "example": "≤ billed net of prior notes",
    "rule": "Over-return blocks"
   }
  ],
  "dos": [
   "Reference original bill/GRN on every note"
  ],
  "donts": [
   {
    "action": "Edit posted bill instead of note",
    "reason": "Immutability violation",
    "impact": "Use DN/CN/SUB"
   },
   {
    "action": "Return more than stock/billed",
    "reason": "Negative stock block",
    "impact": "Physical count first"
   }
  ],
  "glImpact": [
   {
    "debit": "Trade Payables (+ TDS Payable)",
    "credit": "Price Variance / Inventory + Input GST reversal",
    "note": "Debit note effect"
   }
  ],
  "errors": [
   {
    "code": "N01 qty cap",
    "message": "Return exceeds accepted−invoiced−prior",
    "cause": "Over-return",
    "fix": "Correct qty or use DN-RET"
   }
  ],
  "tags": [
   "debit note",
   "credit note",
   "dn",
   "cn",
   "sub-dr",
   "return",
   "grn-ret",
   "dn-ret"
  ],
  "prevId": "bills",
  "nextId": "payments"
 },
 {
  "id": "payments",
  "module": "Purchase (P2P)",
  "title": "Payments & Advances",
  "routeHash": "#purchase",
  "roles": [
   "AP",
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "Pay bills and advances with Maker → Checker → Approver, allocation caps and duplicate instrument checks.\nPAY-ADV-ADJ clears advance against bill with zero cash — no bank ledger needed.",
  "navigation": "Purchase → Payments tab → open bill/advance picker → Submit → Check → Approve → Post → Clear",
  "flow": [
   {
    "label": "Draft",
    "status": "Allocate",
    "note": "Open bills/advances"
   },
   {
    "label": "Submitted",
    "status": "Checker",
    "note": "Different user"
   },
   {
    "label": "Checked",
    "status": "Approver",
    "note": "Third person"
   },
   {
    "label": "Posted",
    "status": "Bank/TDS",
    "note": "Bill PAID/part-paid"
   },
   {
    "label": "Cleared",
    "status": "Bank matched",
    "note": "UTR recorded"
   }
  ],
  "steps": [
   "Choose type: PAY-BILL, PAY-ADV (advance), PAY-ONACC, PAY-ADV-ADJ (zero-cash clearing).",
   "Allocate to open bills only — blocked/held/paid bills cannot be allocated (Y02).",
   "Advance: TDS deducted at payment stage; net bank = advance − TDS.",
   "Enter mode/instrument/UTR — duplicate UTR blocks (Y03); future posting date barred.",
   "Maker submits, Checker checks, Approver approves (all different), then Post and Clear on bank debit.",
   "Retention release: Approver, partial allowed, Dr Retention Payable Cr Bank/Payables."
  ],
  "fields": [
   {
    "name": "Allocation amount",
    "required": "M",
    "meaning": "≤ open amount",
    "example": "₹50,000 part-pay",
    "rule": "Bill becomes PARTIALLY_PAID"
   },
   {
    "name": "UTR / instrument",
    "required": "M*",
    "meaning": "Bank reference",
    "example": "UTR123456",
    "rule": "*Duplicate blocked"
   },
   {
    "name": "TDS on advance",
    "required": "O",
    "meaning": "Earlier of credit/payment",
    "example": "2% of ₹1,00,000",
    "rule": "Base tracked so Bill does not re-tax"
   }
  ],
  "dos": [
   "Pay only released, due bills; check MSME due dates",
   "Record UTR same day"
  ],
  "donts": [
   {
    "action": "Pay blocked bill",
    "reason": "Y02 block",
    "impact": "Release bill first"
   },
   {
    "action": "Same person maker+checker+approver",
    "reason": "SoD Y05 block",
    "impact": "Three different users"
   },
   {
    "action": "Pay advance without TDS check",
    "reason": "Statutory default",
    "impact": "Verify section/threshold/LDC"
   }
  ],
  "glImpact": [
   {
    "debit": "Trade Payables",
    "credit": "Bank + TDS Payable",
    "note": "Bill payment"
   },
   {
    "debit": "Vendor Advance",
    "credit": "Bank + TDS Payable",
    "note": "Advance payment"
   },
   {
    "debit": "Trade Payables",
    "credit": "Vendor Advance",
    "note": "PAY-ADV-ADJ zero-cash"
   }
  ],
  "errors": [
   {
    "code": "Y02",
    "message": "Blocked/held/paid bill allocation",
    "cause": "Bill not payable",
    "fix": "Release/unhold or pick open bill"
   },
   {
    "code": "Y03 duplicate UTR",
    "message": "Instrument already used",
    "cause": "Double payment risk",
    "fix": "Verify bank statement"
   }
  ],
  "tags": [
   "payment",
   "advance",
   "pay-adv",
   "zero cash",
   "utr",
   "retention release",
   "partial payment"
  ],
  "prevId": "notes",
  "nextId": "p2p-reports"
 },
 {
  "id": "p2p-reports",
  "module": "Purchase (P2P)",
  "title": "P2P Reports, Worklists & Document Flow",
  "routeHash": "#purchase",
  "roles": [
   "Admin",
   "Buyer",
   "Store",
   "AP",
   "Approver",
   "Auditor"
  ],
  "dataSource": "server",
  "summary": "17 P2P reports with GL tie-outs, role worklists and full document-flow chain PR→PO→GRN/SES→Bill→Payment.\nTie-out differences are shown honestly — never forced to zero.",
  "navigation": "Purchase → P2P Dashboard / P2P Reports (17) / P2P Worklists tabs",
  "flow": [
   {
    "label": "Dashboard",
    "status": "Funnel",
    "note": "Counts + amounts"
   },
   {
    "label": "Reports",
    "status": "17 reports",
    "note": "CSV export"
   },
   {
    "label": "Worklists",
    "status": "My queue",
    "note": "Own docs excluded"
   },
   {
    "label": "Flow",
    "status": "Chain view",
    "note": "Open balances"
   }
  ],
  "steps": [
   "Start at P2P Dashboard for funnel and alerts (blocked, overdue, MSME, Rule 37).",
   "Run reports with branch/vendor/date filters; check tied flag vs GL (GR/IR, payables, ITC, TDS).",
   "Worklists show actionable items for your role; your own docs are excluded by SoD.",
   "Open Document Flow from a PO/Bill to see the whole chain with qty/value/open balance."
  ],
  "fields": [
   {
    "name": "As-of date",
    "required": "O",
    "meaning": "Ageing cut-off",
    "example": "Today",
    "rule": "Ageing buckets depend on it"
   },
   {
    "name": "CSV export",
    "required": "O",
    "meaning": "Formula-guarded export",
    "example": "Purchase register",
    "rule": "Cap applies; filter first"
   }
  ],
  "dos": [
   "Review blocked-invoice + GR/IR ageing weekly",
   "MSME/43B(h) and Rule 37 reports before month-end"
  ],
  "donts": [
   {
    "action": "Ignore untied report difference",
    "reason": "GL vs sub-ledger break",
    "impact": "Reconcile before close/audit"
   }
  ],
  "glImpact": [],
  "errors": [],
  "tags": [
   "reports",
   "ageing",
   "grir ageing",
   "msme",
   "rule 37",
   "document flow",
   "worklist",
   "dashboard"
  ],
  "prevId": "payments",
  "nextId": "documents"
 },
 {
  "id": "documents",
  "module": "Purchase (P2P)",
  "title": "Documents — Attachments, PDFs, Delegations, Language",
  "routeHash": "#purchase",
  "roles": [
   "Admin",
   "Buyer",
   "Store",
   "AP",
   "Approver",
   "Auditor"
  ],
  "dataSource": "server",
  "summary": "Attach evidence (PDF/PNG/JPEG/XLSX, 10 MB), download PO/GRN/Bill/Payment PDFs, manage delegations and UI language.\nFake files are rejected by magic-byte check; posted-doc attachments cannot be deleted.",
  "navigation": "Purchase → Documents tab",
  "flow": [
   {
    "label": "Upload",
    "status": "Validate",
    "note": "Magic bytes + size"
   },
   {
    "label": "PDF",
    "status": "Generate",
    "note": "Number/version/totals"
   },
   {
    "label": "Delegation",
    "status": "Scoped",
    "note": "Doc types/actions/dates"
   }
  ],
  "steps": [
   "Upload: choose doc type + document ID, attach file (max 10 MB; XLSX zip-bomb guard).",
   "PDF: select type (PO/GRN/Bill/Payment) + ID, download; check number, totals, Page X of Y.",
   "Delegation: delegate user, doc types, actions, validity — creator still cannot approve via delegate.",
   "Language: switch English/Marathi/Hindi labels for P2P screens."
  ],
  "fields": [
   {
    "name": "File type",
    "required": "M",
    "meaning": "PDF/PNG/JPEG/XLSX only",
    "example": "invoice.pdf",
    "rule": "Renamed .txt rejected"
   },
   {
    "name": "Document ID",
    "required": "M",
    "meaning": "Exact document to attach",
    "example": "PO id",
    "rule": "Wrong ID = evidence on wrong doc"
   }
  ],
  "dos": [
   "Attach invoice/challan/MB at entry time, not month-end"
  ],
  "donts": [
   {
    "action": "Delete attachment on posted doc",
    "reason": "Blocked — audit evidence",
    "impact": "Attach correction as new file"
   },
   {
    "action": "Upload password/secret screenshots",
    "reason": "Security risk",
    "impact": "Never attach credentials"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "Fake PDF rejected",
    "message": "Magic bytes mismatch",
    "cause": "Renamed file",
    "fix": "Upload genuine PDF/image"
   },
   {
    "code": "10 MB cap",
    "message": "File too large",
    "cause": "Scan too big",
    "fix": "Compress and re-upload"
   }
  ],
  "tags": [
   "documents",
   "attachment",
   "pdf",
   "delegation",
   "upload",
   "language",
   "marathi",
   "hindi"
  ],
  "prevId": "p2p-reports",
  "nextId": "legacy"
 },
 {
  "id": "legacy",
  "module": "Purchase (P2P)",
  "title": "Legacy Migration",
  "routeHash": "#purchase",
  "roles": [
   "Admin"
  ],
  "dataSource": "server",
  "summary": "One-time import of old local P2P masters/documents as clearly-flagged LEGACY / UNLINKED records.\nNo GL posting and no invented links — auditors must never mistake legacy for 3-way matched bills.",
  "navigation": "Purchase → Legacy Migration tab (Admin only)",
  "flow": [
   {
    "label": "Dry-run",
    "status": "Preview",
    "note": "Counts + warnings"
   },
   {
    "label": "Import",
    "status": "Idempotent",
    "note": "Hash-checked"
   },
   {
    "label": "Badge",
    "status": "LEGACY",
    "note": "PendingApproval masters"
   }
  ],
  "steps": [
   "Download backup JSON first.",
   "Run dry-run; review counts/warnings; fix source data if needed.",
   "Import once — same payload re-import is idempotent, changed payload conflicts (409).",
   "Approve legacy vendors through normal maker-checker before use."
  ],
  "fields": [
   {
    "name": "Dry-run",
    "required": "M",
    "meaning": "Preview without writing",
    "example": "Counts/warnings",
    "rule": "Always before import"
   }
  ],
  "dos": [
   "Migrate masters first, documents second",
   "Keep backup of pre-migration state"
  ],
  "donts": [
   {
    "action": "Treat legacy bill as matched/payable",
    "reason": "Unlinked, no GL",
    "impact": "Verify manually before paying"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "409 payload mismatch",
    "message": "Import file changed",
    "cause": "Re-run with new file",
    "fix": "Review diff; do not force"
   }
  ],
  "tags": [
   "legacy",
   "migration",
   "import",
   "unlinked",
   "old data"
  ],
  "prevId": "documents",
  "nextId": "p2p-config"
 },
 {
  "id": "p2p-config",
  "module": "Purchase (P2P)",
  "title": "P2P Config — Tolerances, Approvals, Numbering",
  "routeHash": "#purchase",
  "roles": [
   "Admin",
   "Approver"
  ],
  "dataSource": "server",
  "summary": "Editable masters behind P2P controls: price/amount/date tolerances, approval slabs, numbering series and TDS sections.\nRates/thresholds live here with effective dates — never hard-coded in entries.",
  "navigation": "Purchase → P2P Config tab",
  "flow": [
   {
    "label": "Tolerances",
    "status": "Control",
    "note": "Block vs allow"
   },
   {
    "label": "Approval rules",
    "status": "Slabs",
    "note": "Who approves what"
   },
   {
    "label": "Numbering",
    "status": "Gapless",
    "note": "Per branch+FY"
   },
   {
    "label": "TDS sections",
    "status": "Effective-dated",
    "note": "Rate/threshold/LDC"
   }
  ],
  "steps": [
   "Review tolerances: PRICE_VAR stricter of % and absolute cap; date variance for late invoices.",
   "Set approval slabs by doc type/value; keep SoD intact.",
   "Numbering is gapless per company+branch+doc type+FY and cannot move backwards.",
   "Update TDS/GST masters on statutory change with effective date; verify with CA."
  ],
  "fields": [
   {
    "name": "Price tolerance",
    "required": "M",
    "meaning": "Bill vs PO variance limit",
    "example": "min(2%, ₹500)",
    "rule": "Breach = POSTED_BLOCKED"
   },
   {
    "name": "Approval slab",
    "required": "M",
    "meaning": "Value → approver role",
    "example": "PO > ₹5L → Approver",
    "rule": "No self-approval at any slab"
   }
  ],
  "dos": [
   "Change config with approval + audit note",
   "Test tolerance change on Simulate first"
  ],
  "donts": [
   {
    "action": "Loosen tolerance to clear one blocked bill",
    "reason": "Control bypass",
    "impact": "Release that bill with reason instead"
   },
   {
    "action": "Edit TDS rate retrospectively",
    "reason": "Past bills misstated",
    "impact": "Use effective-dated new row"
   }
  ],
  "glImpact": [],
  "errors": [],
  "tags": [
   "config",
   "tolerance",
   "approval rule",
   "numbering",
   "tds section",
   "master"
  ],
  "prevId": "legacy",
  "nextId": "ai-ask"
 },
 {
  "id": "ai-ask",
  "module": "AI Assistant & MCP",
  "title": "Ask Nexora (AI Assistant)",
  "routeHash": "#ai",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "server",
  "summary": "Ask questions in English/Marathi/Hindi and get dashboard/table answers from server books — read-only.\nNumbers come only from books/tools; unavailable data is stated honestly, never invented.",
  "navigation": "AI Assistant → Ask Nexora tab (server login required)",
  "flow": [
   {
    "label": "Ask",
    "status": "Question",
    "note": "Chips or free text"
   },
   {
    "label": "Answer",
    "status": "Blocks",
    "note": "KPI/table/chart + source"
   },
   {
    "label": "Copy/Retry",
    "status": "Actions",
    "note": "Cancel long runs"
   }
  ],
  "steps": [
   "Login to server books, open AI Assistant → Ask Nexora.",
   "Try chips: Cashflow this month, Trend dashboard, Open POs, Blocked bills — or type your question.",
   "Check company/period/source badge on the answer before quoting figures.",
   "Maker/Checker get restricted answers (no P&L/BS/KPI) — same rules as reports."
  ],
  "fields": [
   {
    "name": "Question",
    "required": "M",
    "meaning": "Plain language",
    "example": "ya mahinyacha EBITDA kiti?",
    "rule": "Period words understood (this/last month, FY)"
   }
  ],
  "dos": [
   "Ask with period + company for precise answers"
  ],
  "donts": [
   {
    "action": "Treat AI answer as audit evidence",
    "reason": "Management information only",
    "impact": "Verify in Reports/GL"
   },
   {
    "action": "Ask AI to post/approve/delete",
    "reason": "Read-only by design",
    "impact": "Use the actual form with SoD"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "Login required",
    "message": "No server session",
    "cause": "Session expired",
    "fix": "Backup & Data → Server books → Login"
   },
   {
    "code": "Samajle nahi",
    "message": "Question not understood",
    "cause": "Unknown intent",
    "fix": "Pick a suggested chip / rephrase"
   }
  ],
  "tags": [
   "ai",
   "ask",
   "assistant",
   "chatbot",
   "ebitda",
   "cashflow question",
   "marathi"
  ],
  "prevId": "p2p-config",
  "nextId": "mcp"
 },
 {
  "id": "mcp",
  "module": "AI Assistant & MCP",
  "title": "MCP Connector — External AI Access",
  "routeHash": "#ai",
  "roles": [
   "Admin",
   "Approver",
   "Auditor"
  ],
  "dataSource": "server",
  "summary": "Connect Claude/Cursor to Nexora read-only tools via MCP with your own role-bound token or OAuth sign-in.\nToken is shown once, stored hashed, and can be rotated/revoked instantly.",
  "navigation": "AI Assistant → MCP Connector tab",
  "flow": [
   {
    "label": "Status",
    "status": "Online check",
    "note": "Test button"
   },
   {
    "label": "Token",
    "status": "Generate",
    "note": "Shown once, masked after"
   },
   {
    "label": "Setup",
    "status": "Snippet",
    "note": "Claude/Code/Cursor"
   },
   {
    "label": "Activity",
    "status": "Audit",
    "note": "Last 10 calls"
   }
  ],
  "steps": [
   "Open MCP Connector tab; check Online status and copy the endpoint.",
   "Generate token — copy it immediately; only masked last-4 is shown later.",
   "Use Quick Setup snippet for Claude / Claude Code / Cursor; or OAuth sign-in for Claude connector.",
   "Rotate on staff change/suspicion; Revoke to kill access immediately.",
   "Review Recent MCP Activity for unexpected calls."
  ],
  "fields": [
   {
    "name": "Access token",
    "required": "S",
    "meaning": "Read-only, user+company bound",
    "example": "nxr_mcp_••••9f2a",
    "rule": "Never paste in chat/screenshots"
   },
   {
    "name": "Tools",
    "required": "S",
    "meaning": "25 read-only tools",
    "example": "get_trial_balance",
    "rule": "No write/SQL tool exists"
   }
  ],
  "dos": [
   "One token per person/tool",
   "Revoke tokens of leavers same day"
  ],
  "donts": [
   {
    "action": "Share token in WhatsApp/email",
    "reason": "Full read access to books",
    "impact": "Rotate immediately if leaked"
   },
   {
    "action": "Use MCP on real client data without consent",
    "reason": "Privacy/policy risk",
    "impact": "Dummy data until policy approved"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "401",
    "message": "Invalid/revoked token",
    "cause": "Rotated or expired",
    "fix": "Generate fresh token and update client"
   }
  ],
  "tags": [
   "mcp",
   "claude",
   "connector",
   "token",
   "cursor",
   "api",
   "external ai"
  ],
  "prevId": "ai-ask",
  "nextId": "backup-data"
 },
 {
  "id": "backup-data",
  "module": "Backup & Data",
  "title": "Backup, Restore & Server Login",
  "routeHash": "#data",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "mixed",
  "summary": "Download JSON backup of local books, restore with all-or-nothing validation, and login to server books.\nRestore never partially applies — unbalanced/orphan data is rejected with an error report.",
  "navigation": "Backup & Data (sidebar bottom)",
  "flow": [
   {
    "label": "Backup",
    "status": "Download JSON",
    "note": "Local books"
   },
   {
    "label": "Restore",
    "status": "Validate",
    "note": "All-or-nothing"
   },
   {
    "label": "Server login",
    "status": "Session",
    "note": "For P2P/AI"
   },
   {
    "label": "Reset",
    "status": "Danger",
    "note": "Wipes local data"
   }
  ],
  "steps": [
   "Download JSON backup before restore, reset, browser change or month-end.",
   "Restore: choose file; validation checks balance, orphans, duplicates — fix errors, never force.",
   "Server books: enter API URL (prefilled), email, password → Login; check status line.",
   "Reset all data only with a fresh backup and admin approval."
  ],
  "fields": [
   {
    "name": "Backup file",
    "required": "M",
    "meaning": "JSON export",
    "example": "nexora-backup.json",
    "rule": "Store outside the browser"
   },
   {
    "name": "Password",
    "required": "M",
    "meaning": "Server login secret",
    "example": "••••••••",
    "rule": "Change bootstrap password after first login"
   }
  ],
  "dos": [
   "Backup weekly + before big imports",
   "Test restore on a spare browser profile"
  ],
  "donts": [
   {
    "action": "Reset without backup",
    "reason": "Local books lost forever",
    "impact": "Backup first, verify file size"
   },
   {
    "action": "Restore old backup over new books",
    "reason": "Recent entries lost",
    "impact": "Check backup date first"
   }
  ],
  "glImpact": [],
  "errors": [
   {
    "code": "Restore rejected",
    "message": "Validation failed",
    "cause": "Unbalanced/orphan rows",
    "fix": "Fix source file; nothing was partially applied"
   }
  ],
  "tags": [
   "backup",
   "restore",
   "export",
   "json",
   "reset",
   "server login",
   "data"
  ],
  "prevId": "mcp",
  "nextId": "donts-cheatsheet"
 },
 {
  "id": "donts-cheatsheet",
  "module": "Get Started",
  "title": "What NOT to Do — Cheat Sheet",
  "routeHash": "#dashboard",
  "roles": [
   "Admin",
   "Maker",
   "Checker",
   "Approver",
   "Auditor"
  ],
  "dataSource": "guide",
  "summary": "The 28 critical operational and accounting mistakes in Nexora, with the rule and impact of each.\nPrint this for buyers, store, AP and accountants; search any line from this hub.",
  "navigation": "Floating book icon → search “cheat” or “not to do”",
  "flow": [
   {
    "label": "Before entry",
    "status": "Check",
    "note": "Master/branch/period"
   },
   {
    "label": "Before post",
    "status": "Simulate",
    "note": "Bill preview"
   },
   {
    "label": "Before pay",
    "status": "Verify",
    "note": "Released + due + bank"
   },
   {
    "label": "Before share",
    "status": "Badge",
    "note": "Source + period"
   }
  ],
  "steps": [
   "Read the Don'ts list below before your first week on Nexora.",
   "When a block appears, search its code (G10, Y02, V07…) in this hub for cause and fix.",
   "If a control blocks you, do not work around it — escalate with the document number."
  ],
  "fields": [
   {
    "name": "Error code",
    "required": "O",
    "meaning": "Search key",
    "example": "G10 / Y02 / V07",
    "rule": "Code → cause → fix in each article"
   }
  ],
  "dos": [
   "Simulate before post",
   "Different approver, always",
   "Backup before restore/reset"
  ],
  "donts": [
   {
    "action": "Approve your own document",
    "reason": "SoD block; fraud risk",
    "impact": "PR/PO/Bill/Payment — always a different approver"
   },
   {
    "action": "Pay blocked/held bill",
    "reason": "Y02 block; price not agreed",
    "impact": "Release by Approver with reason first"
   },
   {
    "action": "Edit/delete posted voucher, GRN, Bill, Payment",
    "reason": "Audit trail breaks",
    "impact": "Reverse (REV) + fresh entry, or DN/CN note"
   },
   {
    "action": "Manual journal to control ledgers",
    "reason": "GL vs sub-ledger diverge",
    "impact": "Payables/GRNI/GST/TDS only via P2P flow"
   },
   {
    "action": "Accept GRN qty without counting",
    "reason": "Pay for missing goods",
    "impact": "Count accepted vs rejected with reason"
   },
   {
    "action": "Reverse invoiced GRN",
    "reason": "G10 block",
    "impact": "Reverse bill first or DN-RET"
   },
   {
    "action": "Bill qty > accepted/certified",
    "reason": "B03 over-billing block",
    "impact": "Bill only open received qty"
   },
   {
    "action": "Duplicate vendor invoice/IRN",
    "reason": "409 duplicate block",
    "impact": "Find original; reverse before re-entry"
   },
   {
    "action": "GST on composition vendor",
    "reason": "No ITC; Bill of Supply only",
    "impact": "Remove GST from bill"
   },
   {
    "action": "Claim blocked ITC 17(5)",
    "reason": "Reversal + interest",
    "impact": "Mark item blocked; GST to cost"
   },
   {
    "action": "Skip RCM (GTA/unregistered)",
    "reason": "GST liability + interest",
    "impact": "RCM bill, pay via cash ledger, then ITC"
   },
   {
    "action": "Wrong branch/state on PO",
    "reason": "IGST vs CGST+SGST flip",
    "impact": "Check ship-to branch POS before submit"
   },
   {
    "action": "Change vendor after GRN/Bill",
    "reason": "T049 link block",
    "impact": "Reverse downstream or new PO"
   },
   {
    "action": "Reduce PO qty below received",
    "reason": "T050 block",
    "impact": "Returns/notes instead"
   },
   {
    "action": "GRN on draft PO",
    "reason": "T048 block",
    "impact": "Approve PO first"
   },
   {
    "action": "Double advance recovery",
    "reason": "Payable understated",
    "impact": "Bill deduction XOR PAY-ADV-ADJ"
   },
   {
    "action": "TDS on full RA ignoring advance taxed",
    "reason": "Double TDS",
    "impact": "Base = RA − advance recovery already taxed"
   },
   {
    "action": "Ignore LDC limit/expiry",
    "reason": "Wrong TDS split",
    "impact": "System splits; verify certificate validity"
   },
   {
    "action": "Pay changed bank without re-approval",
    "reason": "Payment fraud",
    "impact": "Bank change = hold + Approver"
   },
   {
    "action": "Duplicate bank account vendor (V07)",
    "reason": "Duplicate/fraud vendor",
    "impact": "Verify before approving"
   },
   {
    "action": "Same person Maker+Checker+Approver",
    "reason": "Y05 SoD block",
    "impact": "Three different users for payment"
   },
   {
    "action": "Duplicate UTR/instrument",
    "reason": "Y03 double-payment block",
    "impact": "Verify bank statement"
   },
   {
    "action": "Post into locked period / future date",
    "reason": "Cut-off violation",
    "impact": "Open period + narration; approval to reopen"
   },
   {
    "action": "Loosen tolerance to clear blocked bill",
    "reason": "Control bypass",
    "impact": "Release single bill with reason"
   },
   {
    "action": "Share Admin login / MCP token",
    "reason": "No accountability; data leak",
    "impact": "One login/token per person; rotate on leak"
   },
   {
    "action": "Quote local/NOT AUDIT-READY figures as audited",
    "reason": "Misleading",
    "impact": "State source, filter, period; verify in GL"
   },
   {
    "action": "Reset/restore without backup",
    "reason": "Data loss",
    "impact": "JSON backup first, check date"
   },
   {
    "action": "Attach fake/renamed files",
    "reason": "Magic-byte rejection",
    "impact": "Genuine PDF/PNG/JPEG/XLSX ≤10 MB"
   }
  ],
  "glImpact": [],
  "errors": [],
  "tags": [
   "cheat sheet",
   "donts",
   "mistakes",
   "not to do",
   "rules",
   "controls"
  ],
  "prevId": "backup-data",
  "nextId": null
 }
];
