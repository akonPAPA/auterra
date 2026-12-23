/* AUTERRA Studio identity layer. Changes only browser presentation; n8n package is not modified. */
(function () {
  var BRAND = "AUTERRA Studio";
  var SKIP_SELECTOR = "script,style,noscript,textarea,input,select,option,code,pre,[contenteditable='true'],.cm-editor,.monaco-editor,.CodeMirror,.vue-flow__node,.vue-flow__edge,.vue-flow__edgelabel-renderer,[data-test-id='canvas'],[data-test-id*='code'],[data-test-id*='expression'],[data-test-id*='parameter'],[data-test-id*='prompt']";
  var PROMO_SELECTOR = "[data-test-id='n8n-logo'],.n8n-logo,img[src*='n8n-logo'],img[alt='n8n'],img[alt='n8n.io'],a[href*='n8n.io'],a[href*='community.n8n'],[data-test-id='version-updates-panel-button'],[data-test-id='whats-new-menu-item'],[data-test-id='banners'],[data-test-id*='upgrade'],[data-test-id*='trial'],[data-test-id*='upsell'],[href*='/settings/usage'],[href*='/settings/billing']";
  var lastSweep = 0;

  function fixTitle() {
    var t = document.title || "";
    var n = t.replace(/\bn8n(\.io)?\b/gi, BRAND).replace(/\s*-\s*Workflow Automation/i, "");
    if (n.indexOf(BRAND) < 0) n = n ? n + " — " + BRAND : BRAND;
    if (n !== t) document.title = n;
  }

  function replaceTextNode(node) {
    var value = node.nodeValue || "";
    if (!/n8n/i.test(value)) return;
    var next = value.replace(/n8n assistant/gi, "AUTERRA Assistant").replace(/n8n\.io/gi, BRAND).replace(/\bn8n\b/gi, BRAND);
    if (next !== value) node.nodeValue = next;
  }

  function sweepText(root) {
    if (!root || root.nodeType !== 1) return;
    try { if (root.matches(SKIP_SELECTOR) || root.closest(SKIP_SELECTOR)) return; } catch (e) { return; }
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentElement;
        if (!p || !/n8n/i.test(node.nodeValue || "")) return NodeFilter.FILTER_REJECT;
        try { if (p.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT; } catch (e) { return NodeFilter.FILTER_REJECT; }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var found = [];
    var n;
    while ((n = walker.nextNode())) { found.push(n); if (found.length > 200) break; }
    found.forEach(replaceTextNode);
  }

  function hidePromos(root) {
    var scope = root && root.querySelectorAll ? root : document;
    try {
      scope.querySelectorAll(PROMO_SELECTOR).forEach(function (el) { el.setAttribute("data-auterra-hidden", "1"); });
      if (document.body) document.body.querySelectorAll(PROMO_SELECTOR).forEach(function (el) { el.setAttribute("data-auterra-hidden", "1"); });
    } catch (e) {}
    try {
      document.querySelectorAll("[role='menuitem'],[role='option']").forEach(function (el) {
        var t = (el.textContent || "").toLowerCase();
        if (t.indexOf("enterprise") >= 0 || t.trim().indexOf("new project") === 0) el.setAttribute("data-auterra-hidden", "1");
      });
    } catch (e) {}
  }

  function hideN8nAssistantWelcome() {
    var bodyText = document.body && document.body.innerText;
    if (!bodyText || !(bodyText.indexOf("n8n Assistant") >= 0 || bodyText.indexOf("Build and debug faster") >= 0)) return;
    var candidates = document.querySelectorAll("h1,h2,h3,h4,p");
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      var text = (el.textContent || "").toLowerCase();
      if (text.indexOf("build and debug faster") < 0 && text.indexOf("n8n assistant") < 0) continue;
      var node = el;
      for (var depth = 0; depth < 7 && node && node.parentElement; depth++) {
        var parent = node.parentElement;
        if (parent === document.body || parent.id === "app") break;
        if (parent.querySelector && parent.querySelector("button")) { parent.setAttribute("data-auterra-hidden", "1"); return; }
        node = parent;
      }
    }
  }

  function sweep() {
    var now = Date.now();
    if (now - lastSweep < 180) return;
    lastSweep = now;
    fixTitle();
    hidePromos();
    hideN8nAssistantWelcome();
    sweepText(document.body);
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
  window.setInterval(sweep, 1800);
})();
