/* Nexora Help & Knowledge Hub — two-pane searchable help. Content: knowledge-base.js.
   No business logic: read-only rendering, search and deep-links only. */
(function () {
  "use strict";
  var KB = window.NEXORA_KB || [];
  var byId = {}; KB.forEach(function (a) { byId[a.id] = a; });
  var ROUTE_ARTICLE = { dashboard: "dashboard", executive: "executive", controller: "controller",
    approvals: "approvals", companies: "companies", projects: "projects", users: "users",
    vouchers: "vouchers", finance: "finance", ledgers: "ledgers", reports: "reports",
    purchase: "p2p-reports", ai: "ai-ask", data: "backup-data" };
  var TAB_ARTICLE = { "P2P Dashboard": "p2p-reports", "P2P Reports (17)": "p2p-reports",
    "P2P Worklists": "p2p-reports", "Branches": "branches", "Vendors": "vendors", "Items": "items",
    "PR": "pr", "PO": "po", "GRN": "grn", "SES / RA": "ses", "Bills": "bills",
    "Notes (DN/CN)": "notes", "Payments": "payments", "Documents": "documents",
    "Legacy Migration": "legacy", "P2P Config": "p2p-config",
    "Chart of Accounts": "finance", "Periods": "finance", "Bank & BRS": "finance",
    "GST": "finance-tax-assets", "TDS": "finance-tax-assets", "Fixed Assets": "finance-tax-assets",
    "Accruals": "finance-tax-assets", "Year-End": "finance" };
  var DS = { server: "Server books", local: "Local books", mixed: "Mixed server/local", guide: "Guide" };
  var state = { id: "quick-start", filter: "All", query: "", results: [], active: -1, lastFocus: null };
  var root, els = {};

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function hl(text, terms) {
    var out = esc(text);
    terms.forEach(function (t) {
      if (!t) return;
      out = out.replace(new RegExp("(" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig"), "<mark>$1</mark>");
    });
    return out;
  }
  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls;
    if (html != null) n.innerHTML = html; return n; }

  function build() {
    root = el("div", "kh-backdrop"); root.id = "knowledgeHub"; root.hidden = true;
    root.innerHTML =
      '<div class="kh-modal" role="dialog" aria-modal="true" aria-label="Help and Knowledge Hub">' +
      '<header class="kh-head"><div class="kh-title"><strong>Help &amp; Knowledge Hub</strong>' +
      '<span class="kh-context" id="khContext" hidden>Showing help for your current screen</span></div>' +
      '<div class="kh-search"><input id="khSearch" type="search" aria-label="Search help" ' +
      'placeholder="Search articles, fields, error codes, don\'ts…  ( / )">' +
      '<button type="button" id="khClear" aria-label="Clear search" hidden>×</button></div>' +
      '<div class="kh-chips" role="tablist" aria-label="Search filter">' +
      ["All", "Articles", "Fields", "Errors", "Don'ts"].map(function (f) {
        return '<button type="button" role="tab" data-filter="' + f + '"' +
          (f === "All" ? ' class="active" aria-selected="true"' : ' aria-selected="false"') + ">" + f + "</button>";
      }).join("") + "</div>" +
      '<button type="button" class="kh-menu" id="khMenu" aria-label="Toggle article list">☰ Articles</button>' +
      '<button type="button" class="kh-close" id="khClose" aria-label="Close help">×</button></header>' +
      '<div class="kh-body"><aside class="kh-side" id="khSide" aria-label="Help articles">' +
      '<div id="khResults" role="listbox" aria-label="Search results"></div>' +
      '<nav id="khNav"></nav></aside>' +
      '<article class="kh-article" id="khArticle" tabindex="-1"></article></div></div>';
    document.body.appendChild(root);
    ["khSearch", "khClear", "khClose", "khMenu", "khSide", "khNav", "khResults", "khArticle", "khContext"]
      .forEach(function (id) { els[id] = root.querySelector("#" + id); });
    renderNav(); renderArticle(state.id);
    var timer = null;
    els.khSearch.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(function () { state.query = els.khSearch.value.trim(); runSearch(); }, 120);
    });
    els.khSearch.addEventListener("keydown", onSearchKey);
    els.khClear.addEventListener("click", function () {
      els.khSearch.value = ""; state.query = ""; runSearch(); els.khSearch.focus(); });
    els.khClose.addEventListener("click", close);
    els.khMenu.addEventListener("click", function () { els.khSide.classList.toggle("open"); });
    root.addEventListener("click", function (e) { if (e.target === root) close(); });
    root.querySelectorAll("[data-filter]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.filter = b.getAttribute("data-filter");
        root.querySelectorAll("[data-filter]").forEach(function (x) {
          x.classList.toggle("active", x === b); x.setAttribute("aria-selected", x === b ? "true" : "false"); });
        runSearch();
      });
    });
    document.addEventListener("keydown", function (e) {
      if (root.hidden) return;
      if (e.key === "Escape") close();
      if (e.key === "/" && document.activeElement !== els.khSearch &&
          !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        e.preventDefault(); els.khSearch.focus(); }
      if (e.key === "Tab") trap(e);
    });
  }
  function trap(e) {
    var f = root.querySelectorAll("button,input,a[href],[tabindex]:not([tabindex='-1'])");
    f = Array.prototype.filter.call(f, function (n) { return !n.hidden && n.offsetParent !== null; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function renderNav() {
    var mods = [], seen = {};
    KB.forEach(function (a) { if (!seen[a.module]) { seen[a.module] = 1; mods.push(a.module); } });
    els.khNav.innerHTML = mods.map(function (m) {
      return '<p class="kh-mod">' + esc(m) + "</p>" + KB.filter(function (a) { return a.module === m; })
        .map(function (a) { return '<button type="button" class="kh-link' + (a.id === state.id ? " active" : "") +
          '" data-id="' + a.id + '">' + esc(a.title) + "</button>"; }).join("");
    }).join("");
    els.khNav.querySelectorAll("[data-id]").forEach(function (b) {
      b.addEventListener("click", function () { open(b.getAttribute("data-id")); }); });
  }
  function section(id, title, inner) {
    return inner ? '<section class="kh-sec" id="kh-' + id + '"><h3>' + title + "</h3>" + inner + "</section>" : "";
  }
  function renderArticle(id, scrollTo) {
    var a = byId[id] || KB[0]; if (!a) return;
    state.id = a.id;
    var tabs = [["overview", "Overview"], ["flow", "Flow"], ["steps", "Steps"], ["fields", "Fields"],
      ["donts", "Do's & Don'ts"], ["gl", "GL & Errors"]]
      .filter(function (t) { return t[0] === "overview" ||
        (t[0] === "flow" && a.flow.length) || (t[0] === "steps" && a.steps.length) ||
        (t[0] === "fields" && a.fields.length) ||
        (t[0] === "donts" && (a.dos.length || a.donts.length)) ||
        (t[0] === "gl" && (a.glImpact.length || a.errors.length)); });
    var h = '<p class="kh-crumb">' + esc(a.module) + " → " + esc(a.title) + "</p><h2>" + esc(a.title) + "</h2>" +
      '<div class="kh-badges"><span class="kh-badge ds-' + a.dataSource + '">' + DS[a.dataSource] + "</span>" +
      a.roles.map(function (r) { return '<span class="kh-badge">' + esc(r) + "</span>"; }).join("") +
      '<a class="kh-open" href="' + esc(a.routeHash) + '" data-open-screen>Open screen →</a></div>' +
      '<nav class="kh-jump" aria-label="Article sections">' + tabs.map(function (t) {
        return '<button type="button" data-jump="kh-' + t[0] + '">' + t[1] + "</button>"; }).join("") + "</nav>";
    h += section("overview", "Overview",
      a.summary.split("\n").map(function (p) { return "<p>" + esc(p) + "</p>"; }).join("") +
      '<p class="kh-nav-path"><strong>Navigation:</strong> ' + esc(a.navigation) + "</p>");
    h += section("flow", "Flow", '<div class="kh-flow">' + a.flow.map(function (f, i) {
      return (i ? '<span class="kh-arrow" aria-hidden="true">→</span>' : "") +
        '<div class="kh-flow-card"><strong>' + esc(f.label) + '</strong><span class="kh-status">' +
        esc(f.status) + "</span><small>" + esc(f.note) + "</small></div>"; }).join("") + "</div>");
    h += section("steps", "Steps", "<ol>" + a.steps.map(function (s) {
      return "<li>" + esc(s) + "</li>"; }).join("") + "</ol>");
    if (a.fields.length) {
      h += section("fields", "Fields",
        (a.fields.length > 6 ? '<input class="kh-field-filter" type="search" aria-label="Filter fields" placeholder="Filter fields…">' : "") +
        '<div class="kh-table-wrap"><table class="kh-table"><thead><tr><th>Field</th><th></th><th>Meaning</th><th>Example</th><th>Rule</th></tr></thead><tbody>' +
        a.fields.map(function (f) { return '<tr data-field="' + esc(f.name.toLowerCase()) + '"><td><strong>' +
          esc(f.name) + '</strong></td><td><span class="kh-req req-' + f.required + '" title="' +
          ({ M: "Mandatory", O: "Optional", S: "System/Auto" }[f.required] || f.required) + '">' + f.required +
          "</span></td><td>" + esc(f.meaning) + "</td><td>" + esc(f.example) + "</td><td>" + esc(f.rule) + "</td></tr>"; })
          .join("") + "</tbody></table></div>" +
        '<p class="kh-legend">M = Mandatory · O = Optional · S = System/Auto</p>');
    }
    if (a.dos.length || a.donts.length) {
      h += section("donts", "Do's & Don'ts", '<div class="kh-dd">' +
        '<div class="kh-do"><h4>✓ Do</h4><ul>' + a.dos.map(function (d) {
          return "<li>" + esc(d) + "</li>"; }).join("") + "</ul></div>" +
        '<div class="kh-dont"><h4>✕ Don\'t</h4>' + a.donts.map(function (d) {
          return '<div class="kh-dont-item" data-dont="' + esc(d.action.toLowerCase()) + '"><strong>✕ ' +
            esc(d.action) + "</strong><p>" + esc(d.reason) + "</p><p class=\"kh-impact\">Impact: " +
            esc(d.impact) + "</p></div>"; }).join("") + "</div></div>");
    }
    var gl = "";
    if (a.glImpact.length) gl += '<div class="kh-table-wrap"><table class="kh-table"><thead><tr><th>Debit (Dr)</th><th>Credit (Cr)</th><th>Note</th></tr></thead><tbody>' +
      a.glImpact.map(function (g) { return "<tr><td>" + esc(g.debit) + "</td><td>" + esc(g.credit) +
        "</td><td>" + esc(g.note) + "</td></tr>"; }).join("") + "</tbody></table></div>";
    if (a.errors.length) gl += a.errors.map(function (e) {
      return '<div class="kh-error" data-error="' + esc(e.code.toLowerCase()) + '"><strong>' + esc(e.code) +
        " — " + esc(e.message) + "</strong><p>Cause: " + esc(e.cause) + "</p><p>Fix: " + esc(e.fix) + "</p></div>";
    }).join("");
    h += section("gl", "GL Impact & Errors", gl);
    var prev = byId[a.prevId], next = byId[a.nextId];
    h += '<footer class="kh-foot"><div>' +
      (prev ? '<button type="button" data-nav-id="' + prev.id + '">← ' + esc(prev.title) + "</button>" : "") +
      (next ? '<button type="button" data-nav-id="' + next.id + '">' + esc(next.title) + " →</button>" : "") +
      '</div><p class="kh-note">Operational guide only; verify statutory tax &amp; accounting rules with your Chartered Accountant.</p></footer>';
    els.khArticle.innerHTML = h;
    els.khArticle.scrollTop = 0;
    els.khArticle.querySelectorAll("[data-jump]").forEach(function (b) {
      b.addEventListener("click", function () { jump(b.getAttribute("data-jump")); }); });
    els.khArticle.querySelectorAll("[data-nav-id]").forEach(function (b) {
      b.addEventListener("click", function () { open(b.getAttribute("data-nav-id")); }); });
    var openLink = els.khArticle.querySelector("[data-open-screen]");
    if (openLink) openLink.addEventListener("click", close);
    var ff = els.khArticle.querySelector(".kh-field-filter");
    if (ff) ff.addEventListener("input", function () {
      var q = ff.value.toLowerCase();
      els.khArticle.querySelectorAll("[data-field]").forEach(function (r) {
        r.hidden = q && r.getAttribute("data-field").indexOf(q) < 0; }); });
    renderNav();
    if (scrollTo) jump(scrollTo);
  }
  function jump(id) {
    var n = null;
    try { n = els.khArticle.querySelector("#" + CSS.escape(id)); } catch (e) { /* fall through */ }
    if (!n) ["data-field", "data-error", "data-dont"].forEach(function (attr) {
      if (n) return;
      els.khArticle.querySelectorAll("[" + attr + "]").forEach(function (c) {
        if (!n && c.getAttribute(attr).indexOf(id) >= 0) n = c; });
    });
    if (n) n.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function open(id, scrollTo) {
    renderArticle(id, scrollTo);
    els.khSide.classList.remove("open");
  }
  function searchIndex() {
    var items = [];
    KB.forEach(function (a) {
      items.push({ kind: "Articles", id: a.id, where: "Article", title: a.title,
        text: [a.title, a.summary, a.navigation, a.tags.join(" "), a.steps.join(" ")].join(" "),
        snippet: a.summary.split("\n")[0], scroll: "kh-overview", rank: 3 });
      a.fields.forEach(function (f) { items.push({ kind: "Fields", id: a.id,
        where: "Field in " + a.title, title: f.name + " — " + a.title,
        text: [f.name, f.meaning, f.example, f.rule, a.title].join(" "),
        snippet: f.meaning + " · " + f.rule, scroll: f.name.toLowerCase(), rank: 2 }); });
      a.errors.forEach(function (e) { items.push({ kind: "Errors", id: a.id,
        where: "Error in " + a.title, title: e.code + " — " + e.message,
        text: [e.code, e.message, e.cause, e.fix, a.title].join(" "),
        snippet: "Fix: " + e.fix, scroll: e.code.toLowerCase(), rank: 1 }); });
      a.donts.forEach(function (d) { items.push({ kind: "Don'ts", id: a.id,
        where: "Don't in " + a.title, title: d.action,
        text: [d.action, d.reason, d.impact, a.title].join(" "),
        snippet: d.impact, scroll: d.action.toLowerCase().slice(0, 24), rank: 2 }); });
    });
    return items;
  }
  var INDEX = null;
  function runSearch() {
    if (!INDEX) INDEX = searchIndex();
    var q = state.query.toLowerCase();
    els.khClear.hidden = !q;
    if (!q) { state.results = []; els.khResults.innerHTML = ""; els.khNav.hidden = false; return; }
    var terms = q.split(/\s+/).filter(Boolean);
    state.results = INDEX.filter(function (it) {
      if (state.filter !== "All" && it.kind !== state.filter) return false;
      var hay = it.text.toLowerCase();
      return terms.every(function (t) { return hay.indexOf(t) >= 0; });
    }).map(function (it) {
      var score = it.rank;
      terms.forEach(function (t) {
        if (it.title.toLowerCase().indexOf(t) >= 0) score -= 2; });
      return { it: it, score: score };
    }).sort(function (x, y) { return x.score - y.score; }).slice(0, 40).map(function (x) { return x.it; });
    state.active = state.results.length ? 0 : -1;
    els.khNav.hidden = true;
    els.khResults.innerHTML = state.results.length ? state.results.map(function (r, i) {
      return '<button type="button" role="option" class="kh-result' + (i === state.active ? " active" : "") +
        '" data-i="' + i + '" aria-selected="' + (i === state.active) + '"><span class="kh-where">' +
        esc(r.where) + "</span><strong>" + hl(r.title, terms) + "</strong><small>" +
        hl(r.snippet, terms) + "</small></button>";
    }).join("") : '<div class="kh-empty"><p>No matches for “' + esc(state.query) + '”.</p>' +
      "<p>Popular: <button type=\"button\" data-pop=\"blocked bill\">blocked bill</button> " +
      "<button type=\"button\" data-pop=\"duplicate\">duplicate</button> " +
      "<button type=\"button\" data-pop=\"rcm\">RCM</button> " +
      "<button type=\"button\" data-pop=\"cheat\">cheat sheet</button></p></div>";
    els.khResults.querySelectorAll("[data-i]").forEach(function (b) {
      b.addEventListener("click", function () { pick(+b.getAttribute("data-i")); }); });
    els.khResults.querySelectorAll("[data-pop]").forEach(function (b) {
      b.addEventListener("click", function () {
        els.khSearch.value = b.getAttribute("data-pop");
        state.query = els.khSearch.value; runSearch(); }); });
  }
  function pick(i) { var r = state.results[i]; if (r) open(r.id, r.scroll); }
  function onSearchKey(e) {
    if (!state.results.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      state.active = (state.active + (e.key === "ArrowDown" ? 1 : -1) + state.results.length) % state.results.length;
      els.khResults.querySelectorAll("[data-i]").forEach(function (b, i) {
        b.classList.toggle("active", i === state.active);
        b.setAttribute("aria-selected", i === state.active ? "true" : "false"); });
    } else if (e.key === "Enter") { e.preventDefault(); pick(state.active); }
  }
  function contextArticle() {
    var hash = (window.location.hash || "#dashboard").replace(/^#/, "");
    if (hash === "purchase" || hash === "finance") {
      var tab = document.querySelector(".p2p-tab.active");
      if (tab && TAB_ARTICLE[tab.textContent.trim()]) return TAB_ARTICLE[tab.textContent.trim()];
    }
    if (hash === "ai") {
      var mcp = document.getElementById("aiPanelMcp");
      if (mcp && !mcp.hidden) return "mcp";
    }
    return ROUTE_ARTICLE[hash] || "quick-start";
  }
  function show(id, contextual) {
    if (!root) build();
    state.lastFocus = document.activeElement;
    root.hidden = false;
    els.khContext.hidden = !contextual;
    open(id || contextArticle());
    els.khSearch.focus();
  }
  function close() {
    if (!root) return;
    root.hidden = true;
    if (state.lastFocus && state.lastFocus.focus) state.lastFocus.focus();
  }
  window.openKnowledgeHub = function (id) { show(id, !id); };
  window.closeKnowledgeHub = close;
})();
