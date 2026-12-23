/* AUTERRA Studio identity layer. Changes only browser presentation; n8n package is not modified. */
(function () {
  var BRAND = "AUTERRA Studio";
  var SKIP_SELECTOR = "script,style,noscript,textarea,input,select,option,code,pre,[contenteditable='true'],.cm-editor,.monaco-editor,.CodeMirror,.vue-flow__node,.vue-flow__edge,.vue-flow__edgelabel-renderer,[data-test-id='canvas'],[data-test-id*='code'],[data-test-id*='expression'],[data-test-id*='parameter'],[data-test-id*='prompt']";
  var PROMO_SELECTOR = "[data-test-id='n8n-logo'],.n8n-logo,img[src*='n8n-logo'],img[alt='n8n'],img[alt='n8n.io'],a[href*='n8n.io'],a[href*='community.n8n'],[data-test-id='version-updates-panel-button'],[data-test-id='whats-new-menu-item'],[data-test-id='banners'],[data-test-id*='upgrade'],[data-test-id*='trial'],[data-test-id*='upsell'],[href*='/settings/usage'],[href*='/settings/billing']";
  var EXACT = {
    "Personal": "AUTERRA",
    "Publish": "Опубликовать",
    "Published": "Опубликовано",
    "Unpublish": "Снять с публикации",
    "Logs": "Логи",
    "New workflow": "Новый сценарий",
    "New credential": "Новый доступ",
    "New folder": "Новая папка",
    "New data table": "Новая таблица данных",
    "New AI chat": "Новый AI-чат",
    "Add first step...": "Добавить первый шаг…",
    "Add first step": "Добавить первый шаг",
    "Get started": "Начать",
    "Set up later in Settings": "Настроить позже в Настройках",
    "Build and debug faster with the n8n Assistant": "Быстрее создавайте и отлаживайте сценарии с AUTERRA Assistant",
    "Build and debug faster with the AUTERRA Assistant": "Быстрее создавайте и отлаживайте сценарии с AUTERRA Assistant"
  };
  var CANVAS_EXACT = { "Add first step...": "Добавить первый шаг…", "Add first step": "Добавить первый шаг" };
  var lastSweep = 0;
  var creatingWorkflow = false;

  function fixTitle() {
    var t = document.title || "";
    var n = t.replace(/\bn8n(\.io)?\b/gi, BRAND).replace(/\s*-\s*Workflow Automation/i, "");
    if (n.indexOf(BRAND) < 0) n = n ? n + " — " + BRAND : BRAND;
    if (n !== t) document.title = n;
  }

  function translated(value) {
    var trimmed = value.trim();
    if (!trimmed) return null;
    var mapped = EXACT[trimmed];
    if (mapped === undefined) return null;
    var start = value.indexOf(trimmed);
    return value.slice(0, start) + mapped + value.slice(start + trimmed.length);
  }

  function replaceTextNode(node) {
    var value = node.nodeValue || "";
    var next = translated(value);
    if (next === null) {
      if (!/n8n/i.test(value)) return;
      next = value.replace(/n8n assistant/gi, "AUTERRA Assistant").replace(/n8n\.io/gi, BRAND).replace(/\bn8n\b/gi, BRAND);
    }
    if (next !== value) node.nodeValue = next;
  }

  function sweepText(root) {
    if (!root || root.nodeType !== 1) return;
    var rootInCanvas = false;
    try { rootInCanvas = !!root.closest("[data-test-id='canvas']"); if (!rootInCanvas && (root.matches(SKIP_SELECTOR) || root.closest(SKIP_SELECTOR))) return; } catch (e) { return; }
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentElement;
        var value = (node.nodeValue || "").trim();
        if (!p || !value) return NodeFilter.FILTER_REJECT;
        var inCanvas = false;
        try { inCanvas = !!p.closest("[data-test-id='canvas']"); } catch (e) { return NodeFilter.FILTER_REJECT; }
        if (CANVAS_EXACT[value] !== undefined) return NodeFilter.FILTER_ACCEPT;
        if (inCanvas) {
          if (rootInCanvas || p.closest("[data-test-id='canvas']")) return CANVAS_EXACT[value] === undefined ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        }
        try { if (p.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT; } catch (e) { return NodeFilter.FILTER_REJECT; }
        if (EXACT[value] === undefined && !/n8n/i.test(value)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var found = [];
    var n;
    while ((n = walker.nextNode())) { found.push(n); if (found.length > 300) break; }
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
        if (t.indexOf("enterprise") >= 0 || t.trim().indexOf("new project") === 0 || t.indexOf("проект auterra") === 0) el.setAttribute("data-auterra-hidden", "1");
      });
    } catch (e) {}
  }

  function markRail() {
    try {
      var h = window.innerHeight || 900;
      document.querySelectorAll("div,aside,nav").forEach(function (el) {
        if (el.classList && el.classList.contains("auterra-rail")) return;
        var r = el.getBoundingClientRect();
        if (r.left <= 2 && r.top <= 2 && r.height >= h * 0.82 && r.width >= 54 && r.width <= 150) {
          el.classList.add("auterra-rail");
          el.style.setProperty("background", "linear-gradient(180deg, #0e1729 0%, #0b1220 100%)", "important");
          el.style.setProperty("border-right", "1px solid rgba(148,163,184,.16)", "important");
        }
      });
    } catch (e) {}
  }

  function hideTopEditorSwitch() {
    try {
      var limit = (window.innerHeight || 900) * 0.35;
      document.querySelectorAll("[role='tab'],button").forEach(function (el) {
        var text = (el.textContent || "").trim();
        if (text !== "Editor" && text !== "Assistant") return;
        if (el.getBoundingClientRect().top > limit) return;
        var strip = el.closest("[role='tablist']") || el.parentElement;
        if (strip && !strip.closest("[data-auterra-welcome]")) strip.setAttribute("data-auterra-hidden", "1");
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

  function createWorkflow() {
    if (creatingWorkflow) return;
    var card = document.querySelector("[data-auterra-welcome] .auterra-welcome-card");
    if (!card) return;
    var button = card.querySelector(".auterra-welcome-primary");
    var error = card.querySelector(".auterra-welcome-error");
    creatingWorkflow = true;
    if (button) { button.disabled = true; button.textContent = "Создаём…"; }
    if (error) error.textContent = "";
    fetch("/studio/rest/workflows", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ name: "Новый сценарий", nodes: [], connections: {}, settings: {} })
    }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    }).then(function (payload) {
      var data = payload && payload.data ? payload.data : payload;
      if (!data || !data.id) throw new Error("Workflow id is missing");
      window.location.href = "/studio/workflow/" + encodeURIComponent(data.id);
    }).catch(function (err) {
      creatingWorkflow = false;
      if (button) { button.disabled = false; button.textContent = "Создать сценарий"; }
      if (error) error.textContent = "Не удалось создать сценарий. Попробуйте ещё раз или обновите страницу.";
    });
  }

  function mountWelcome() {
    var current = window.location.pathname.replace(/\/+$/, "");
    var home = current === "/studio" || current === "/studio/home" || current === "/studio/home/workflows" || current === "/studio/assistant";
    var existing = document.querySelector("[data-auterra-welcome]");
    if (!home) { if (existing) existing.remove(); return; }
    if (existing) return;
    var wrap = document.createElement("div");
    wrap.setAttribute("data-auterra-welcome", "1");
    wrap.innerHTML = '<div class="auterra-welcome-card"><div class="auterra-welcome-mark">A</div><h1>AUTERRA Studio</h1><p>Сценарии, агенты и интеграции в одном рабочем пространстве. Соберите первый сценарий из готовых узлов или откройте центр автоматизации, чтобы управлять запусками и согласованиями.</p><div class="auterra-welcome-actions"><button type="button" class="auterra-welcome-primary">Создать сценарий</button><a class="auterra-welcome-secondary" href="/app/automation">Центр автоматизации →</a></div><p class="auterra-welcome-error"></p></div>';
    document.body.appendChild(wrap);
    var primary = wrap.querySelector(".auterra-welcome-primary");
    if (primary) primary.addEventListener("click", createWorkflow);
  }

  function sweep() {
    var now = Date.now();
    if (now - lastSweep < 140) return;
    lastSweep = now;
    fixTitle();
    hidePromos();
    markRail();
    hideTopEditorSwitch();
    hideN8nAssistantWelcome();
    mountWelcome();
    sweepText(document.body);
  }

  function schedule() {
    if (schedule.pending) return;
    schedule.pending = true;
    window.setTimeout(function () { schedule.pending = false; sweep(); }, 220);
  }
  schedule.pending = false;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sweep);
  else sweep();
  try {
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  } catch (e) {}
  window.setInterval(sweep, 1600);
})();
