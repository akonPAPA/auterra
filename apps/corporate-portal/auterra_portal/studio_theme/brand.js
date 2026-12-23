/* AUTERRA Studio white-label layer: original n8n design is preserved. */
(function () {
  var BRAND = "AUTERRA Studio";
  var SKIP = "script,style,noscript,textarea,input,select,option,code,pre,[contenteditable='true'],.cm-editor,.monaco-editor,.CodeMirror";
  var PROMO = "[data-test-id='n8n-logo'],.n8n-logo,img[src*='n8n-logo'],img[alt='n8n'],img[alt='n8n.io'],a[href*='n8n.io'],a[href*='community.n8n'],[data-test-id='version-updates-panel-button'],[data-test-id='whats-new-menu-item'],[data-test-id='banners'] .n8n-callout,[data-test-id*='upgrade'],[data-test-id*='trial'],[data-test-id*='upsell'],[data-test-id*='promo']";
  var last = 0;

  function fixTitle() {
    var t = document.title || "";
    var n = t.replace(/\bn8n(\.io)?\b/gi, BRAND).replace(/\bn8n Assistant\b/gi, "AUTERRA Assistant").replace(/\s*-\s*Workflow Automation/i, "");
    if (n.indexOf(BRAND) < 0) n = n ? n + " — " + BRAND : BRAND;
    if (n !== t) document.title = n;
  }

  function replaceNode(node) {
    var v = node.nodeValue || "";
    if (!/n8n/i.test(v)) return;
    var n = brand(v);
    if (n !== v) node.nodeValue = n;
  }

  function brand(value) {
    return value.replace(/n8n\.io/gi, BRAND).replace(/\bn8n Assistant\b/gi, "AUTERRA Assistant").replace(/\bn8n\b/gi, BRAND);
  }

  function fixAttributes(root) {
    if (!root || root.nodeType !== 1) return;
    var nodes = [root];
    try { nodes = nodes.concat(Array.prototype.slice.call(root.querySelectorAll("[title],[aria-label],[placeholder],[alt]"))); } catch (e) {}
    nodes.forEach(function (el) {
      ["title", "aria-label", "placeholder", "alt"].forEach(function (attr) {
        try {
          var value = el.getAttribute(attr);
          if (value && /n8n/i.test(value)) el.setAttribute(attr, brand(value));
        } catch (e) {}
      });
    });
  }

  function ensureFavicon() {
    try {
      var links = document.querySelectorAll("link[rel~='icon'],link[rel='manifest']");
      for (var i = 0; i < links.length; i++) if (links[i].getAttribute("rel") !== "icon" || !/studio-brand\/favicon\.svg/.test(links[i].getAttribute("href") || "")) links[i].remove();
      if (!document.querySelector("link[rel='icon'][href*='/studio-brand/favicon.svg']")) {
        var link = document.createElement("link");
        link.rel = "icon"; link.type = "image/svg+xml"; link.href = "/studio-brand/favicon.svg";
        document.head.appendChild(link);
      }
    } catch (e) {}
  }

  function sweepText() {
    try {
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          if (!/n8n/i.test(node.nodeValue || "")) return NodeFilter.FILTER_REJECT;
          var p = node.parentElement;
          if (!p) return NodeFilter.FILTER_REJECT;
          try { if (p.closest(SKIP)) return NodeFilter.FILTER_REJECT; } catch (e) { return NodeFilter.FILTER_REJECT; }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var nodes = [], n;
      while ((n = walker.nextNode())) { nodes.push(n); if (nodes.length > 400) break; }
      nodes.forEach(replaceNode);
    } catch (e) {}
  }

  function hidePromos() {
    try {
      document.querySelectorAll(PROMO).forEach(function (el) { el.setAttribute("data-auterra-hidden", "1"); });
      document.querySelectorAll("[role='menuitem'],[role='option']").forEach(function (el) {
        var t = (el.textContent || "").toLowerCase();
        if (t.indexOf("enterprise") >= 0 || t.trim().indexOf("new project") === 0) el.setAttribute("data-auterra-hidden", "1");
      });
      document.querySelectorAll("button,a,[role='button']").forEach(function (el) {
        var t = (el.textContent || "").trim().toLowerCase();
        if (t === "enterprise" || t.indexOf("upgrade to enterprise") === 0 || t.indexOf("start free trial") === 0 || t.indexOf("see plans") === 0 || t === "upgrade" || t === "upgrade now") el.setAttribute("data-auterra-hidden", "1");
      });
    } catch (e) {}
  }

  function sweep() {
    var now = Date.now();
    if (now - last < 160) return;
    last = now;
    fixTitle();
    fixAttributes(document.body);
    hidePromos();
    ensureFavicon();
    sweepText();
  }

  function schedule() {
    if (schedule.pending) return;
    schedule.pending = true;
    window.setTimeout(function () { schedule.pending = false; sweep(); }, 240);
  }
  schedule.pending = false;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sweep);
  else sweep();
  try {
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  } catch (e) {}
  window.setInterval(sweep, 1600);
})();
