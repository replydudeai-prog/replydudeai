let appConfig = {};    // user settings from backend
let personaMde = null; // EasyMDE instance for persona editor
let localSettings = {}; // browser settings from local-settings.json
let currentUserId = null;
const profileInfoMap = new Map();

function displayUserId(id) {
  if (!id) return "";
  if (/^0x[a-fA-F0-9]{20,}$/.test(id)) return `${id.slice(0, 6)}...${id.slice(-4)}`;
  return id;
}

/* ── Theme toggle ──────────────────────────────────────────────── */
function applyTheme(theme) {
  const isLight = theme === "light";
  document.documentElement.classList.toggle("light", isLight);
  const dark = document.getElementById("themeIconDark");
  const light = document.getElementById("themeIconLight");
  if (dark) dark.style.display = isLight ? "none" : "block";
  if (light) light.style.display = isLight ? "block" : "none";
}
function toggleTheme() {
  const isLight = document.documentElement.classList.contains("light");
  const next = isLight ? "dark" : "light";
  try { localStorage.setItem("rd-theme", next); } catch(e) {}
  applyTheme(next);
}
// Apply saved theme instantly from localStorage (works before login)
try { applyTheme(localStorage.getItem("rd-theme") || "dark"); } catch(e) {}

/* ── Skeleton helpers ──────────────────────────────────────────── */
function skeletonCard() {
  return `<div class="skeleton-card">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
      <div class="skeleton skeleton-circle" style="width:28px;height:28px;flex-shrink:0;"></div>
      <div style="flex:1"><div class="skeleton skeleton-line" style="width:40%;"></div></div>
      <div class="skeleton skeleton-line-sm skeleton-line" style="width:50px;"></div>
    </div>
    <div class="skeleton skeleton-line" style="width:100%;margin-bottom:6px;"></div>
    <div class="skeleton skeleton-line" style="width:90%;margin-bottom:10px;"></div>
    <div class="skeleton skeleton-line skeleton-line-sm" style="width:70%;"></div>
  </div>`;
}
function skeletonStats() {
  return `<div style="padding:14px;">
    <div style="display:flex;gap:16px;margin-bottom:14px;">
      ${Array(4).fill('<div style="flex:1"><div class="skeleton skeleton-line-lg" style="width:60%;margin-bottom:6px;"></div><div class="skeleton skeleton-line-sm" style="width:80%;"></div></div>').join('')}
    </div>
    <div class="skeleton skeleton-line" style="width:100%;height:80px;border-radius:8px;"></div>
  </div>`;
}
function skeletonRows(n) {
  return Array(n).fill(`<div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);">
    <div class="skeleton skeleton-line" style="width:120px;"></div>
    <div class="skeleton skeleton-line" style="flex:1;"></div>
    <div class="skeleton skeleton-line" style="width:60px;"></div>
  </div>`).join('');
}

/** Stable key: one profile per (userDataDir, dir). Option values use this so two "Default" roots do not collide. */
function makeProfileKey(p) {
  return encodeURIComponent(JSON.stringify({ u: p.userDataDir, d: p.dir }));
}

function profilesMatch(saved, p) {
  return Boolean(saved?.userDataDir && saved?.dir && saved.userDataDir === p.userDataDir && saved.dir === p.dir);
}

/** Escape for HTML attribute and text content in option templates. */
function escHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

const els = Object.fromEntries(
  [
    "status",
    "ppBrowser",
    "profilesStatus",
    "profileX",
    "profileInstagram",
    "xSearchEnabled",
    "instaSearchEnabled",
    "xKeywordsList",
    "instaKeywordsList",
    "addXKeywordBtn",
    "addInstaKeywordBtn",
    "xHandle",
    "instaHandle",
    "personaInput",
    "platformX",
    "platformInstagram",
    "accounts",
    "instaAccounts",
    "instaAccountsEmpty",
    "addInstaAccountBtn",
    "addInstaAccountBtn2",
    "startBtn",
    "stopBtn",
    "addAccountBtn",
    "addAccountBtn2",
    "accountsEmpty",
    "loginOverlay",
    "loginUsername",
    "loginPassword",
    "loginError",
    "loginBtn",
    "loginRemember",
    "loginBackendUrl",
    "userBadge",
    "logoutBtn",
    "refreshActivityBtn",
    "activityFeed",
    "activityEmpty",
    "botLog",
    "clearBotLogBtn",
  ].map((id) => [id, document.getElementById(id)])
);

function initTabs() {
  const tabs = Array.from(document.querySelectorAll(".tab"));
  const pages = Array.from(document.querySelectorAll(".tabpage"));
  const activate = (name) => {
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
    pages.forEach((p) => p.classList.toggle("active", p.dataset.tabpage === name));
  };
  tabs.forEach((t) =>
    t.addEventListener("click", () => {
      activate(t.dataset.tab);
      if (t.dataset.tab === "activity") renderActivity();
      if (t.dataset.tab === "campaigns") { loadCampaigns(); loadPersonas(); }
    })
  );
  activate("activity");
}

function initCampaignsNav() {
  const items = Array.from(document.querySelectorAll(".cmp-nav-item"));
  const panels = Array.from(document.querySelectorAll(".cmp-panel"));
  const activate = (name) => {
    items.forEach(i => i.classList.toggle("active", i.dataset.cmp === name));
    panels.forEach(p => p.classList.toggle("active", p.dataset.cmp === name));
    if (name === "personas") loadPersonas();
    if (name === "campaigns-list") loadCampaigns();
  };
  items.forEach(i => i.addEventListener("click", () => activate(i.dataset.cmp)));
}

function initSettingsNav() {
  const items = Array.from(document.querySelectorAll(".settings-nav-item"));
  const panels = Array.from(document.querySelectorAll(".settings-panel"));
  const activate = (name) => {
    items.forEach((i) => i.classList.toggle("active", i.dataset.setting === name));
    panels.forEach((p) => p.classList.toggle("active", p.dataset.setting === name));
  };
  items.forEach((i) => i.addEventListener("click", () => {
    activate(i.dataset.setting);
    if (i.dataset.setting === "account") loadAccountSettings();
  }));
}

function initPlatformSubTabs() {
  document.querySelectorAll(".settings-panel").forEach((panel) => {
    const tabs = Array.from(panel.querySelectorAll(".platform-subtab"));
    const pages = Array.from(panel.querySelectorAll(".platform-subpage"));
    if (!tabs.length) return;
    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        tabs.forEach((t) => t.classList.toggle("active", t === tab));
        pages.forEach((p) => p.classList.toggle("active", p.dataset.ptabpage === tab.dataset.ptab));
      });
    });
  });
}

function updateLogsTabVisibility() {
  const logsTab = document.getElementById("logsTab");
  if (logsTab) logsTab.style.display = appConfig.showLiveLogsInClient ? "" : "none";
}

function updateDebugTabVisibility() {
  const debugTab = document.getElementById("debugTab");
  if (debugTab) debugTab.style.display = appConfig.debugEnabled ? "" : "none";
  document.querySelectorAll(".debug-only").forEach(el => {
    el.style.display = appConfig.debugEnabled ? "" : "none";
  });
}

function populateDebugForm() {
  const platform = document.getElementById("debugPlatform")?.value ?? "instagram";
  const accounts = platform === "instagram" ? (appConfig.instagramAccounts ?? []) : (appConfig.xAccounts ?? []);
  const keywords = platform === "instagram" ? (appConfig.instagramKeywords ?? []) : (appConfig.xKeywords ?? []);

  const fillSelect = (id, items, labelFn) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = items.map(i => `<option value="${labelFn(i)}">${labelFn(i)}</option>`).join("");
  };

  fillSelect("debugAccountHandle", accounts.filter(a => a.enabled !== false), a => a.handle);
  fillSelect("debugKeyword", keywords.filter(k => k.enabled !== false), k => k.term);
}

function initDebugTab() {
  const sourceEl = document.getElementById("debugSource");
  const platformEl = document.getElementById("debugPlatform");
  const runBtn = document.getElementById("debugRunBtn");

  const updateVisibility = () => {
    const src = sourceEl?.value ?? "account";
    document.getElementById("debugAccountFields").style.display = src === "account" ? "" : "none";
    document.getElementById("debugKeywordFields").style.display = src === "keyword" ? "" : "none";
    document.getElementById("debugMentionFields").style.display = src === "mention" ? "" : "none";
  };

  sourceEl?.addEventListener("change", updateVisibility);
  platformEl?.addEventListener("change", () => populateDebugForm());
  updateVisibility();

  let unsubDebugLog = null;

  runBtn?.addEventListener("click", async () => {
    const source = document.getElementById("debugSource")?.value ?? "account";
    const platform = document.getElementById("debugPlatform")?.value ?? "instagram";
    const postUrl = document.getElementById("debugPostUrl")?.value?.trim() ?? "";
    if (!postUrl) { document.getElementById("debugRunStatus").textContent = "Post URL required."; return; }

    // Gather source-specific params
    let accountHandle = "", accountInstructions = [], keyword = "", keywordInstructions = [], notifierHandle = "";
    if (source === "account") {
      accountHandle = document.getElementById("debugAccountHandle")?.value ?? "";
      const accts = platform === "instagram" ? (appConfig.instagramAccounts ?? []) : (appConfig.xAccounts ?? []);
      const acct = accts.find(a => a.handle === accountHandle);
      accountInstructions = acct?.instructions ?? [];
    } else if (source === "keyword") {
      keyword = document.getElementById("debugKeyword")?.value ?? "";
      const kws = platform === "instagram" ? (appConfig.instagramKeywords ?? []) : (appConfig.xKeywords ?? []);
      const kw = kws.find(k => k.term === keyword);
      keywordInstructions = kw?.instructions ?? [];
    } else {
      notifierHandle = document.getElementById("debugNotifierHandle")?.value?.trim() ?? "";
    }

    // Reset UI
    const logEl = document.getElementById("debugLog");
    const resultEl = document.getElementById("debugResult");
    const resultTextEl = document.getElementById("debugResultText");
    const statusEl = document.getElementById("debugRunStatus");
    if (logEl) logEl.innerHTML = "";
    if (resultEl) resultEl.style.display = "none";
    statusEl.textContent = "Running…";
    runBtn.disabled = true;

    // Subscribe to streaming logs
    if (unsubDebugLog) { unsubDebugLog(); unsubDebugLog = null; }
    unsubDebugLog = window.xauto.onDebugLog?.((data) => {
      if (!logEl) return;
      const line = document.createElement("div");
      line.className = `log-line log-level-${data.level ?? "info"}`;
      line.textContent = data.message ?? "";
      logEl.appendChild(line);
      logEl.scrollTop = logEl.scrollHeight;
    });

    try {
      const res = await window.xauto.runDebug({
        source, platform, postUrl,
        accountHandle, accountInstructions,
        keyword, keywordInstructions,
        notifierHandle,
      });

      if (res.ok) {
        if (resultEl) resultEl.style.display = "";
        if (resultTextEl) resultTextEl.textContent = res.skipped ? "⚠ Skipped — already replied in this thread." : (res.comment ?? "(empty)");
        statusEl.textContent = res.skipped ? "Skipped." : "Done.";
      } else {
        statusEl.textContent = `Error: ${res.error ?? "Unknown"}`;
      }
    } catch (e) {
      statusEl.textContent = `Error: ${e?.message ?? e}`;
    } finally {
      runBtn.disabled = false;
      if (unsubDebugLog) { unsubDebugLog(); unsubDebugLog = null; }
    }
  });
}

function setStatus(text) {
  els.status.textContent = `Status: ${text}`;
}

function setStartButtonsDisabled(disabled) {
  if (els.startBtn) els.startBtn.disabled = disabled;
  const schedBtn = document.getElementById("scheduleBtn");
  if (schedBtn) schedBtn.disabled = disabled;
}

function ensureAppConfigShape(c) {
  c = c ?? {};
  c.platforms ??= { x: true, instagram: false };
  c.xHandle ??= "";
  c.instagramHandle ??= "";
  c.xSearchEnabled ??= false;
  c.instagramSearchEnabled ??= false;
  c.searchOnlyWithinLookback ??= true;
  c.searchLookbackHours ??= 24;
  c.searchMaxCommentsPerSession ??= 5;
  c.xAccounts ??= [];
  c.instagramAccounts ??= [];
  c.xKeywords ??= [];
  c.instagramKeywords ??= [];
  c.persona ??= "";
  return c;
}

function renderPlatformButtons() {
  const p = appConfig.platforms ?? { x: true, instagram: false };
  const set = (el, on) => el && el.classList.toggle("active", Boolean(on));
  set(els.platformX, p.x);
  set(els.platformInstagram, p.instagram);

  const anySelected = Boolean(p.x || p.instagram);
  // If bot is already running, keep Start disabled regardless.
  const running = Boolean(els.stopBtn && !els.stopBtn.disabled);
  setStartButtonsDisabled(running || !anySelected);
  if (!anySelected) {
    setStatus("select at least one platform");
  }
}

function updateTabCount(id, count) {
  const el = document.getElementById(id);
  if (el) el.textContent = count > 0 ? String(count) : "";
}

function renderKeywordRows(containerEl, emptyEl, tableEl, countId, keywords, platform) {
  if (!containerEl) return;
  containerEl.innerHTML = "";
  const count = keywords.length;
  if (emptyEl) emptyEl.style.display = count === 0 ? "block" : "none";
  if (tableEl) tableEl.style.display = count === 0 ? "none" : "block";
  updateTabCount(countId, count);

  keywords.forEach((kw, idx) => {
    const row = document.createElement("div");
    row.className = "acct-tr";
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-label", `View keyword ${kw.term}`);

    const enabled = kw.enabled !== false;

    const tdTerm = document.createElement("div");
    tdTerm.className = "acct-td acct-td-handle";
    const dot = document.createElement("span");
    dot.className = `acct-dot ${enabled ? "acct-dot-active" : "acct-dot-inactive"}`;
    const termText = document.createElement("span");
    termText.className = "acct-handle-text";
    termText.textContent = kw.term || "(untitled)";
    tdTerm.append(dot, termText);

    const tdInstr = document.createElement("div");
    tdInstr.className = "acct-td acct-td-instructions";
    const instrs = kw.instructions ?? [];
    const preview = document.createElement("span");
    preview.className = "acct-instr-preview";
    if (instrs.length === 0) {
      preview.textContent = "No instructions";
      preview.classList.add("acct-instr-empty");
    } else {
      preview.textContent = instrs[0] + (instrs.length > 1 ? `  +${instrs.length - 1} more` : "");
    }
    tdInstr.append(preview);

    const tdStatus = document.createElement("div");
    tdStatus.className = "acct-td acct-td-status";
    const badge = document.createElement("span");
    badge.className = `acct-status-badge ${enabled ? "acct-status-active" : "acct-status-inactive"}`;
    badge.textContent = enabled ? "Active" : "Disabled";
    tdStatus.append(badge);

    row.append(tdTerm, tdInstr, tdStatus);

    const open = () => openKeywordModal(platform, "view", idx);
    row.addEventListener("click", open);
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });

    containerEl.append(row);
  });
}

function renderXKeywords() {
  renderKeywordRows(
    els.xKeywordsList,
    document.getElementById("xKeywordsEmpty"),
    document.getElementById("xKeywordsTable"),
    "xKeywordsCount",
    appConfig.xKeywords ?? [],
    "x"
  );
}

function renderInstaKeywords() {
  renderKeywordRows(
    els.instaKeywordsList,
    document.getElementById("instaKeywordsEmpty"),
    document.getElementById("instaKeywordsTable"),
    "instaKeywordsCount",
    appConfig.instagramKeywords ?? [],
    "instagram"
  );
}

// ── Keyword modal ─────────────────────────────────────────────────────────────
let _kwCtx = null; // { platform, idx, mode }

// Store original instructions before AI modifications for revert capability
let _originalInstructions = {};

async function deleteChipFromConfig(attr, value) {
  const isAccount = attr === "xacct" || attr === "igacct";
  const platform = attr.startsWith("x") ? "x" : "instagram";
  const label = isAccount ? `@${value}` : `"${value}"`;
  if (!confirm(`Remove ${label}?`)) return;

  if (isAccount) {
    const key = platform === "x" ? "xAccounts" : "instagramAccounts";
    appConfig[key] = (appConfig[key] ?? []).filter(a => a.handle.replace(/^@/, "").toLowerCase() !== value.replace(/^@/, "").toLowerCase());
  } else {
    const key = platform === "x" ? "xKeywords" : "instagramKeywords";
    appConfig[key] = (appConfig[key] ?? []).filter(k => k.term.toLowerCase() !== value.toLowerCase());
  }

  try {
    const updateKey = isAccount
      ? (platform === "x" ? "xAccounts" : "instagramAccounts")
      : (platform === "x" ? "xKeywords" : "instagramKeywords");
    await window.xauto.apiPut("/api/state/app-config", { [updateKey]: appConfig[updateKey] });
    showToast(`Removed ${label}`);
    // Refresh chips
    const from = document.getElementById("campaignRatingFrom")?.value ?? "";
    const to = document.getElementById("campaignRatingTo")?.value ?? "";
    _campaignRefreshChips?.(from, to);
    // Refresh main panels
    if (isAccount) { if (platform === "x") renderAccounts(); else renderInstaAccounts(); }
    else { if (platform === "x") renderXKeywords(); else renderInstaKeywords(); }
  } catch (e) {
    showToast(e.message || "Failed to delete");
  }
}

function openChipEditModal(attr, value) {
  const isAccount = attr === "xacct" || attr === "igacct";
  const platform = attr.startsWith("x") ? "x" : "instagram";
  const handle = value.replace(/^@/, "").toLowerCase();
  const status = window._getChipStatus?.(attr, value) ?? null;
  const origKey = isAccount ? `${attr}:${handle}` : `${attr}:${value.toLowerCase()}`;
  const origInstr = _originalInstructions[origKey];

  if (isAccount) {
    if (platform === "x" && !appConfig.xAccounts) appConfig.xAccounts = [];
    if (platform === "instagram" && !appConfig.instagramAccounts) appConfig.instagramAccounts = [];
    const list = getAccountList(platform);
    let idx = list.findIndex(a => a.handle.replace(/^@/, "").toLowerCase() === handle);
    if (idx < 0 && _pendingAiConfig) {
      const aiList = platform === "x" ? (_pendingAiConfig.xAccounts ?? []) : (_pendingAiConfig.instagramAccounts ?? []);
      const aiItem = aiList.find(a => a.handle.replace(/^@/, "").toLowerCase() === handle);
      if (aiItem) {
        list.push({ handle: aiItem.handle, instructions: aiItem.instructions ?? [], enabled: true });
        idx = list.length - 1;
      }
    }
    if (idx >= 0) {
      _campaignQuickAddPending = true;
      // For MODIFIED items, temporarily show AI's new instructions in the modal
      let savedOriginal = null;
      if (status === "modified" && _pendingAiConfig) {
        const aiList = platform === "x" ? (_pendingAiConfig.xAccounts ?? []) : (_pendingAiConfig.instagramAccounts ?? []);
        const aiItem = aiList.find(a => a.handle.replace(/^@/, "").toLowerCase() === handle);
        if (aiItem) {
          savedOriginal = [...(list[idx].instructions ?? [])];
          list[idx].instructions = aiItem.instructions ?? [];
        }
      }
      openAccountModal(platform, "view", idx);
      const diffEl = document.getElementById("accountModalDiff");
      if (diffEl) {
        if (status === "modified" && origInstr !== undefined) {
          diffEl.style.display = "";
          document.getElementById("accountModalOrigInstructions").textContent = origInstr || "(none)";
          document.getElementById("accountModalRevertBtn").onclick = () => {
            list[idx].instructions = savedOriginal ?? origInstr.split("\n").filter(Boolean);
            const aiList2 = platform === "x" ? (_pendingAiConfig?.xAccounts ?? []) : (_pendingAiConfig?.instagramAccounts ?? []);
            const aiIdx = aiList2.findIndex(a => a.handle.replace(/^@/, "").toLowerCase() === handle);
            if (aiIdx >= 0) aiList2[aiIdx].instructions = list[idx].instructions;
            closeAccountModal();
            showToast("Reverted to original instructions");
          };
        } else {
          diffEl.style.display = "none";
        }
      }
    }
  } else {
    if (platform === "x" && !appConfig.xKeywords) appConfig.xKeywords = [];
    if (platform === "instagram" && !appConfig.instagramKeywords) appConfig.instagramKeywords = [];
    const list = getKeywordList(platform);
    let idx = list.findIndex(k => k.term.toLowerCase() === value.toLowerCase());
    if (idx < 0 && _pendingAiConfig) {
      const aiList = platform === "x" ? (_pendingAiConfig.xKeywords ?? []) : (_pendingAiConfig.instagramKeywords ?? []);
      const aiItem = aiList.find(k => k.term.toLowerCase() === value.toLowerCase());
      if (aiItem) {
        list.push({ term: aiItem.term, instructions: aiItem.instructions ?? [], enabled: true });
        idx = list.length - 1;
      }
    }
    if (idx >= 0) {
      _campaignQuickAddPending = true;
      let savedOriginal = null;
      if (status === "modified" && _pendingAiConfig) {
        const aiList = platform === "x" ? (_pendingAiConfig.xKeywords ?? []) : (_pendingAiConfig.instagramKeywords ?? []);
        const aiItem = aiList.find(k => k.term.toLowerCase() === value.toLowerCase());
        if (aiItem) {
          savedOriginal = [...(list[idx].instructions ?? [])];
          list[idx].instructions = aiItem.instructions ?? [];
        }
      }
      openKeywordModal(platform, "view", idx);
      const diffEl = document.getElementById("kwModalDiff");
      if (diffEl) {
        if (status === "modified" && origInstr !== undefined) {
          diffEl.style.display = "";
          document.getElementById("kwModalOrigInstructions").textContent = origInstr || "(none)";
          document.getElementById("kwModalRevertBtn").onclick = () => {
            list[idx].instructions = savedOriginal ?? origInstr.split("\n").filter(Boolean);
            const aiList2 = platform === "x" ? (_pendingAiConfig?.xKeywords ?? []) : (_pendingAiConfig?.instagramKeywords ?? []);
            const aiIdx = aiList2.findIndex(k => k.term.toLowerCase() === value.toLowerCase());
            if (aiIdx >= 0) aiList2[aiIdx].instructions = list[idx].instructions;
            closeKeywordModal();
            showToast("Reverted to original instructions");
          };
        } else {
          diffEl.style.display = "none";
        }
      }
    }
  }
}


function getKeywordList(platform) {
  return platform === "x" ? appConfig.xKeywords : appConfig.instagramKeywords;
}

function openKeywordModal(platform, mode, idx = -1) {
  _kwCtx = { platform, idx, mode };

  const kws = getKeywordList(platform);
  const kw = idx >= 0 ? kws[idx] : null;
  const platformLabel = platform === "x" ? "X / Twitter" : "Instagram";

  const $ = (id) => document.getElementById(id);
  const title = $("kwModalTitle");
  const subtitle = $("kwModalSubtitle");
  const viewEl = $("kwModalView");
  const editEl = $("kwModalEdit");
  const footerView = $("kwModalFooterView");
  const footerEdit = $("kwModalFooterEdit");

  footerView.style.display = "none";
  footerEdit.style.display = "none";

  if (mode === "add") {
    title.textContent = `New ${platformLabel} Keyword`;
    subtitle.textContent = "";
    viewEl.style.display = "none";
    editEl.style.display = "block";
    footerEdit.style.display = "flex";
    $("kwModalTerm").value = "";
    $("kwModalInstructions").value = "";
    $("kwModalEnabled").checked = true;
    setTimeout(() => $("kwModalTerm").focus(), 50);

  } else if (mode === "view") {
    title.textContent = kw.term || "(untitled)";
    subtitle.textContent = platformLabel;
    viewEl.style.display = "block";
    editEl.style.display = "none";
    footerView.style.display = "flex";

    $("kwModalViewTerm").textContent = kw.term;

    const statusEl = $("kwModalViewStatus");
    const enabled = kw.enabled !== false;
    statusEl.innerHTML = enabled
      ? '<span class="acct-status-badge acct-status-active">Active</span>'
      : '<span class="acct-status-badge acct-status-inactive">Disabled</span>';

    const instrEl = $("kwModalViewInstructions");
    const instrs = kw.instructions ?? [];
    if (instrs.length === 0) {
      instrEl.textContent = "None";
      instrEl.style.color = "var(--muted)";
    } else {
      instrEl.textContent = instrs.join("\n");
      instrEl.style.color = "";
    }

  } else if (mode === "edit") {
    title.textContent = `Edit "${kw.term}"`;
    subtitle.textContent = platformLabel;
    viewEl.style.display = "none";
    editEl.style.display = "block";
    footerEdit.style.display = "flex";
    $("kwModalTerm").value = kw.term ?? "";
    $("kwModalInstructions").value = (kw.instructions ?? []).join("\n");
    $("kwModalEnabled").checked = kw.enabled !== false;
    setTimeout(() => $("kwModalTerm").focus(), 50);
  }

  $("kwModal").style.display = "flex";
}

function closeKeywordModal() {
  const modal = document.getElementById("kwModal");
  if (modal) modal.style.display = "none";
  _kwCtx = null;
  _campaignQuickAddPending = false;
}

function saveKeywordModal() {
  if (!_kwCtx) return;
  const { platform, idx, mode } = _kwCtx;

  const termInput = document.getElementById("kwModalTerm");
  const instrInput = document.getElementById("kwModalInstructions");
  const enabledInput = document.getElementById("kwModalEnabled");

  const term = (termInput?.value ?? "").trim();
  if (!term) {
    termInput?.classList.add("input-error");
    termInput?.focus();
    setTimeout(() => termInput?.classList.remove("input-error"), 1200);
    return;
  }

  const instructions = (instrInput?.value ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  const enabled = enabledInput?.checked !== false;
  const kw = { term, instructions, enabled };

  const kws = getKeywordList(platform);
  if (mode === "add") kws.push(kw);
  else kws[idx] = kw;

  if (platform === "x") renderXKeywords();
  else renderInstaKeywords();

  closeKeywordModal();

  // Save to backend and refresh campaign chips if modal is open
  if (_campaignQuickAddPending) _campaignQuickAddPending = false;
  window.xauto.apiPut("/api/state/app-config", {
    xKeywords: appConfig.xKeywords,
    instagramKeywords: appConfig.instagramKeywords,
  }).then(() => {
    const from = document.getElementById("campaignRatingFrom")?.value ?? "";
    const to = document.getElementById("campaignRatingTo")?.value ?? "";
    _campaignRefreshChips?.(from, to);
  });
}

function renderAccountRows(containerEl, emptyEl, tableEl, countId, accts, platform) {
  if (!containerEl) return;
  containerEl.innerHTML = "";
  const count = accts.length;
  if (emptyEl) emptyEl.style.display = count === 0 ? "block" : "none";
  if (tableEl) tableEl.style.display = count === 0 ? "none" : "block";
  updateTabCount(countId, count);

  accts.forEach((acct, idx) => {
    const row = document.createElement("div");
    row.className = "acct-tr";
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-label", `View ${acct.handle}`);

    // Handle cell
    const tdHandle = document.createElement("div");
    tdHandle.className = "acct-td acct-td-handle";
    const dot = document.createElement("span");
    dot.className = `acct-dot ${acct.enabled !== false ? "acct-dot-active" : "acct-dot-inactive"}`;
    const handleText = document.createElement("span");
    handleText.className = "acct-handle-text";
    handleText.textContent = `@${acct.handle}`;
    tdHandle.append(dot, handleText);

    // Instructions preview cell
    const tdInstr = document.createElement("div");
    tdInstr.className = "acct-td acct-td-instructions";
    const instrs = acct.instructions ?? [];
    const preview = document.createElement("span");
    preview.className = "acct-instr-preview";
    if (instrs.length === 0) {
      preview.textContent = "No instructions";
      preview.classList.add("acct-instr-empty");
    } else {
      preview.textContent = instrs[0] + (instrs.length > 1 ? `  +${instrs.length - 1} more` : "");
    }
    tdInstr.append(preview);

    // Status cell
    const tdStatus = document.createElement("div");
    tdStatus.className = "acct-td acct-td-status";
    const badge = document.createElement("span");
    badge.className = `acct-status-badge ${acct.enabled !== false ? "acct-status-active" : "acct-status-inactive"}`;
    badge.textContent = acct.enabled !== false ? "Active" : "Disabled";
    tdStatus.append(badge);

    row.append(tdHandle, tdInstr, tdStatus);

    const open = () => openAccountModal(platform, "view", idx);
    row.addEventListener("click", open);
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });

    containerEl.append(row);
  });
}

function renderAccounts() {
  renderAccountRows(
    els.accounts,
    els.accountsEmpty,
    document.getElementById("xAccountsTable"),
    "xAccountsCount",
    appConfig.xAccounts ?? [],
    "x"
  );
}

function renderInstaAccounts() {
  renderAccountRows(
    els.instaAccounts,
    els.instaAccountsEmpty,
    document.getElementById("instaAccountsTable"),
    "instaAccountsCount",
    appConfig.instagramAccounts ?? [],
    "instagram"
  );
}

// ── Account modal ─────────────────────────────────────────────────────────────
let _acctCtx = null; // { platform, idx, mode }

function getAccountList(platform) {
  return platform === "x" ? appConfig.xAccounts : appConfig.instagramAccounts;
}

function openAccountModal(platform, mode, idx = -1) {
  _acctCtx = { platform, idx, mode };

  const accts = getAccountList(platform);
  const acct = idx >= 0 ? accts[idx] : null;
  const platformLabel = platform === "x" ? "X / Twitter" : "Instagram";

  const $ = (id) => document.getElementById(id);
  const title = $("accountModalTitle");
  const subtitle = $("accountModalSubtitle");
  const viewEl = $("accountModalView");
  const editEl = $("accountModalEdit");
  const footerView = $("accountModalFooterView");
  const footerEdit = $("accountModalFooterEdit");

  // Reset footer visibility
  footerView.style.display = "none";
  footerEdit.style.display = "none";

  if (mode === "add") {
    title.textContent = `New ${platformLabel} Account`;
    subtitle.textContent = "";
    viewEl.style.display = "none";
    editEl.style.display = "block";
    footerEdit.style.display = "flex";
    $("accountModalHandle").value = "";
    $("accountModalInstructions").value = "";
    $("accountModalEnabled").checked = true;
    setTimeout(() => $("accountModalHandle").focus(), 50);

  } else if (mode === "view") {
    title.textContent = `@${acct.handle}`;
    subtitle.textContent = platformLabel;
    viewEl.style.display = "block";
    editEl.style.display = "none";
    footerView.style.display = "flex";

    $("accountModalViewHandle").textContent = `@${acct.handle}`;

    const statusEl = $("accountModalViewStatus");
    const enabled = acct.enabled !== false;
    statusEl.innerHTML = enabled
      ? '<span class="acct-status-badge acct-status-active">Active</span>'
      : '<span class="acct-status-badge acct-status-inactive">Disabled</span>';

    const instrEl = $("accountModalViewInstructions");
    const instrs = acct.instructions ?? [];
    if (instrs.length === 0) {
      instrEl.textContent = "None";
      instrEl.style.color = "var(--muted)";
    } else {
      instrEl.textContent = instrs.join("\n");
      instrEl.style.color = "";
    }

  } else if (mode === "edit") {
    title.textContent = `Edit @${acct.handle}`;
    subtitle.textContent = platformLabel;
    viewEl.style.display = "none";
    editEl.style.display = "block";
    footerEdit.style.display = "flex";
    $("accountModalHandle").value = acct.handle ?? "";
    $("accountModalInstructions").value = (acct.instructions ?? []).join("\n");
    $("accountModalEnabled").checked = acct.enabled !== false;
    setTimeout(() => $("accountModalHandle").focus(), 50);
  }

  $("accountModal").style.display = "flex";
}

function closeAccountModal() {
  const modal = document.getElementById("accountModal");
  if (modal) modal.style.display = "none";
  _acctCtx = null;
  _campaignQuickAddPending = false;
}

function saveAccountModal() {
  if (!_acctCtx) return;
  const { platform, idx, mode } = _acctCtx;

  const handleInput = document.getElementById("accountModalHandle");
  const instrInput = document.getElementById("accountModalInstructions");
  const enabledInput = document.getElementById("accountModalEnabled");

  const handle = (handleInput?.value ?? "").trim().replace(/^@/, "");
  if (!handle) {
    handleInput?.classList.add("input-error");
    handleInput?.focus();
    setTimeout(() => handleInput?.classList.remove("input-error"), 1200);
    return;
  }

  const instructions = (instrInput?.value ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  const enabled = enabledInput?.checked !== false;
  const acct = { handle, instructions, enabled };

  const accts = getAccountList(platform);
  if (mode === "add") {
    accts.push(acct);
  } else {
    accts[idx] = acct;
  }

  if (platform === "x") renderAccounts();
  else renderInstaAccounts();

  closeAccountModal();

  // Save to backend and refresh campaign chips if modal is open
  if (_campaignQuickAddPending) _campaignQuickAddPending = false;
  window.xauto.apiPut("/api/state/app-config", {
    xAccounts: appConfig.xAccounts,
    instagramAccounts: appConfig.instagramAccounts,
  }).then(() => {
    const from = document.getElementById("campaignRatingFrom")?.value ?? "";
    const to = document.getElementById("campaignRatingTo")?.value ?? "";
    _campaignRefreshChips?.(from, to);
  });
}

let activityItems = [];
let activityFilter = "all";
let activitySort = "newest";
let _activityPage = 1;

function changeActivitySort(value) {
  activitySort = value;
  _activityPage = 1;
  renderActivity();
}

function getPlatformFromPostId(postId) {
  // postId format: "{userId}:{platform}:{nativeId}"
  const parts = String(postId ?? "").split(":");
  return parts[1] ?? "unknown";
}

function relativeTime(date) {
  if (!date) return "";
  const s = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(date).toLocaleDateString();
}

function extractHandleFromUrl(url, platform) {
  if (!url) return null;
  if (platform === "x") return url.match(/x\.com\/([^/?#]+)\/status\//)?.[1] ?? null;
  if (platform === "instagram") {
    // IG post URLs are /p/CODE/ or /reel/CODE/ — username isn't in the URL
    const m = url.match(/instagram\.com\/([^/?#]+)\//);
    if (m && m[1] !== "p" && m[1] !== "reel" && m[1] !== "stories") return m[1];
    return null;
  }
  return null;
}

function renderActivityItems() {
  if (!els.activityFeed) return;
  els.activityFeed.innerHTML = "";

  const filtered = activityItems; // filtering is done server-side now

  if (els.activityEmpty) els.activityEmpty.style.display = filtered.length === 0 ? "block" : "none";

  for (const item of filtered) {
    const platform = getPlatformFromPostId(item.postId);
    const targetHandle = extractHandleFromUrl(item.postUrl, platform) || item.postAuthor || null;

    const card = document.createElement("div");
    card.className = `ac-card ac-card-${platform}`;

    // ── Header ──────────────────────────────────────────────────
    const header = document.createElement("div");
    header.className = "ac-header";

    const left = document.createElement("div");
    left.className = "ac-header-left";

    const platformBadge = document.createElement("span");
    platformBadge.className = `ac-platform ac-platform-${platform}`;
    platformBadge.innerHTML = platform === "x"
      ? '<svg width="11" height="11" style="vertical-align:-1px"><use href="#icon-x"/></svg>'
      : platform === "instagram"
      ? '<svg width="11" height="11" style="vertical-align:-1px"><use href="#icon-instagram"/></svg>'
      : escHtml(platform);

    const handleEl = document.createElement("span");
    handleEl.className = "ac-handle";
    handleEl.textContent = targetHandle ? `@${targetHandle}` : "";

    // Source chip
    if (item.source) {
      const src = document.createElement("span");
      src.className = `ac-source ac-source-${item.source}`;
      src.textContent = item.source === "account"
        ? (item.accountHandle ? `↑ ${item.accountHandle}` : "account")
        : (item.searchTerm ? `# ${item.searchTerm}` : "search");
      left.append(platformBadge, handleEl, src);
    } else {
      left.append(platformBadge, handleEl);
    }

    const timeEl = document.createElement("span");
    timeEl.className = "ac-time";
    timeEl.textContent = relativeTime(item.commentedAt);
    timeEl.title = item.commentedAt ? new Date(item.commentedAt).toLocaleString() : "";

    header.append(left, timeEl);

    // ── URL row ─────────────────────────────────────────────────
    const urlRow = document.createElement("div");
    urlRow.className = "ac-url-row";

    const urlText = document.createElement("span");
    urlText.className = "ac-url-text";
    urlText.textContent = item.postUrl ?? item.postId ?? "";

    const copyBtn = document.createElement("button");
    copyBtn.className = "ac-copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.title = "Copy post URL";
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(item.postUrl ?? "");
        copyBtn.textContent = "Copied!";
        setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
      } catch { /* ignore */ }
    });

    urlRow.append(urlText, copyBtn);

    // ── Comment text ─────────────────────────────────────────────
    const commentEl = document.createElement("div");
    commentEl.className = "ac-comment";
    commentEl.textContent = item.commentText ?? "(no text)";

    card.append(header, urlRow, commentEl);

    // ── Engagement stats ────────────────────────────────────────
    const engRow = document.createElement("div");
    engRow.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:4px;padding-top:4px;border-top:1px solid var(--border)";

    if (item.engagement && Object.keys(item.engagement).length) {
      const engHtml = buildCommentEngagementInline(item.engagement, item.platform ?? platform);
      if (engHtml) engRow.innerHTML = engHtml;
    }

    if (appConfig.debugEnabled) {
      const refetchBtn = document.createElement("button");
      refetchBtn.textContent = "↻ Refetch";
      refetchBtn.style.cssText = "font-size:10px;padding:2px 6px;background:none;border:1px solid var(--border,#333);border-radius:3px;color:var(--muted,#888);cursor:pointer;margin-left:auto;";
      refetchBtn.addEventListener("click", async () => {
        btnLoading(refetchBtn, true);
        try {
          const res = await window.xauto.refetchEngagement(item.postId);
          if (res.ok) {
            showToast("Engagement refetched");
            await renderActivity();
          } else {
            showToast(`Error: ${res.error}`);
          }
        } catch (e) {
          showToast(`Error: ${e.message}`);
        }
        btnLoading(refetchBtn, false);
      });
      engRow.appendChild(refetchBtn);
    }

    if (engRow.childNodes.length) card.appendChild(engRow);

    els.activityFeed.append(card);
  }

  // Remove old load-more button if exists
  const oldBtn = document.getElementById("activityLoadMore");
  if (oldBtn) oldBtn.remove();

  // Add "Load more" button if there are more items
  if (_activityHasMore) {
    const loadMoreBtn = document.createElement("button");
    loadMoreBtn.id = "activityLoadMore";
    loadMoreBtn.className = "btn";
    loadMoreBtn.style.cssText = "width:100%;margin-top:12px;padding:8px;font-size:12px;";
    loadMoreBtn.textContent = "Load more";
    loadMoreBtn.addEventListener("click", async () => {
      loadMoreBtn.disabled = true;
      loadMoreBtn.innerHTML = '<span class="analysis-spinner"></span> Loading';
      const isEngSort = ["engagement", "likes", "views"].includes(activitySort);
      if (isEngSort) _activityPage++;
      await renderActivity(!isEngSort);
    });
    els.activityFeed.append(loadMoreBtn);
  }
}

let _activityNextCursor = null;
let _activityHasMore = false;
let _activityLoading = false;

async function renderActivity(loadMore = false) {
  if (!els.activityFeed) return;
  if (_activityLoading) return;
  _activityLoading = true;

  if (!loadMore) {
    els.activityFeed.innerHTML = skeletonCard() + skeletonCard() + skeletonCard();
    if (els.activityEmpty) els.activityEmpty.style.display = "none";
    activityItems = [];
    _activityNextCursor = null;
  }

  try {
    const isEngSort = ["engagement", "likes", "views"].includes(activitySort);
    let url = `/api/state/activity?limit=50&sort=${activitySort}&platform=${activityFilter}`;
    if (isEngSort) {
      url += `&page=${_activityPage}`;
    } else if (loadMore && _activityNextCursor) {
      url += `&before=${encodeURIComponent(_activityNextCursor)}`;
    }
    const res = await window.xauto.apiGet(url);
    if (!res.ok) { if (!loadMore) els.activityFeed.textContent = `Error: ${res.error ?? "unknown"}`; return; }
    const newItems = res.data?.activity ?? [];
    _activityHasMore = res.data?.hasMore ?? false;
    _activityNextCursor = res.data?.nextCursor ?? null;
    activityItems = (loadMore && !isEngSort) ? [...activityItems, ...newItems] : newItems;
    renderActivityItems();
  } catch (e) {
    if (!loadMore && els.activityFeed) els.activityFeed.textContent = `Error: ${e?.message ?? e}`;
  } finally {
    _activityLoading = false;
  }
}

function render() {
  if (els.xSearchEnabled) els.xSearchEnabled.checked = Boolean(appConfig.xSearchEnabled ?? false);
  if (els.instaSearchEnabled) els.instaSearchEnabled.checked = Boolean(appConfig.instagramSearchEnabled ?? false);

  if (els.ppBrowser) els.ppBrowser.value = localSettings.browser ?? "opera-gx";

  if (els.xHandle) els.xHandle.value = appConfig.xHandle ?? "";
  if (els.instaHandle) els.instaHandle.value = appConfig.instagramHandle ?? "";
  if (personaMde) personaMde.value(appConfig.persona ?? "");
  else if (els.personaInput) els.personaInput.value = appConfig.persona ?? "";

  const ei = appConfig.engagementIntervals ?? [60, 1440, 10080];
  const e1 = document.getElementById("engInt1");
  const e2 = document.getElementById("engInt2");
  const e3 = document.getElementById("engInt3");
  if (e1) e1.value = String(ei[0]);
  if (e2) e2.value = String(ei[1]);
  if (e3) e3.value = String(ei[2]);

  const trh = document.getElementById("trendingRefreshHours");
  if (trh) trh.value = String(appConfig.trendingRefreshHours ?? 6);
  loadTrendingDisplay();

  const cc = appConfig.flowSettings?.scrollBetweenCommentsSec ?? { min: 180, max: 360 };
  const ccMin = document.getElementById("commentCooldownMin");
  const ccMax = document.getElementById("commentCooldownMax");
  if (ccMin) ccMin.value = String(cc.min);
  if (ccMax) ccMax.value = String(cc.max);

  renderPlatformButtons();
  renderAccounts();
  renderInstaAccounts();
  renderXKeywords();
  renderInstaKeywords();
}

function readInputsIntoAppConfig() {
  readGeneralInputs();
  readXInputs();
  readInstaInputs();
  readBrowserInputs();
}

let _userBalance = null; // null = unlimited, number = balance in user-dollars
let _creditMarkup = 2;
let _balanceTxns = []; // recent transactions from backend

function updateBalanceBadge(bal) {
  _userBalance = bal;
  const badge = document.getElementById("balanceBadge");
  const display = document.getElementById("balanceDisplay");
  if (badge) {
    if (bal === null || bal === undefined) {
      badge.style.display = "none";
    } else {
      badge.style.display = "";
      badge.style.color = bal <= 0 ? "var(--danger)" : "var(--muted)";
      badge.textContent = `$${parseFloat(bal).toFixed(4)}`;
    }
  }
  if (display) {
    display.textContent = bal !== null && bal !== undefined ? `$${parseFloat(bal).toFixed(4)}` : "—";
    display.style.color = (bal !== null && bal <= 0) ? "var(--danger)" : "var(--text)";
  }
}

async function loadBalance() {
  try {
    const data = await apiCall("GET", "/api/state/balance");
    updateBalanceBadge(data.balance ?? null);
    if (data.markup) _creditMarkup = data.markup;
    if (data.transactions) _balanceTxns = data.transactions;
  } catch { /* ignore */ }
}

function renderBalancePanel() {
  const list = document.getElementById("balanceTxnList");
  if (!list) return;
  if (!_balanceTxns.length) {
    list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--muted,#888);font-size:12px">No transactions yet</div>';
    return;
  }
  list.innerHTML = _balanceTxns.map(t => {
    const isCredit = t.amount > 0;
    const amt = isCredit ? `+$${parseFloat(t.amount).toFixed(4)}` : `-$${Math.abs(t.amount).toFixed(4)}`;
    const color = isCredit ? "var(--success,#4ade80)" : "var(--danger,#e55)";
    const date = new Date(t.ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const time = new Date(t.ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    const rawDesc = t.description || (isCredit ? "Credit" : "Usage");
    const desc = rawDesc.replace(/\s*\([^)]*\)\s*$/, ""); // strip "(model-name)" suffix
    return `<div style="padding:8px 14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px">
      <div style="min-width:0;flex:1">
        <div style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(desc)}</div>
        <div style="font-size:10px;color:var(--muted,#888)">${date}, ${time}</div>
      </div>
      <div style="font-size:13px;font-weight:600;color:${color};white-space:nowrap">${amt}</div>
    </div>`;
  }).join("");
}

function renderBalanceSkeleton() {
  const list = document.getElementById("balanceTxnList");
  if (!list) return;
  list.innerHTML = Array.from({ length: 4 }, () =>
    `<div style="padding:8px 14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px">
      <div style="flex:1">
        <div style="height:12px;width:${60 + Math.random() * 30}%;background:var(--border);border-radius:4px;animation:skeleton-pulse 1.2s ease-in-out infinite"></div>
        <div style="height:10px;width:35%;background:var(--border);border-radius:4px;margin-top:6px;animation:skeleton-pulse 1.2s ease-in-out infinite"></div>
      </div>
      <div style="height:13px;width:50px;background:var(--border);border-radius:4px;animation:skeleton-pulse 1.2s ease-in-out infinite"></div>
    </div>`
  ).join("");
}

function toggleAccountPanel() {
  const panel = document.getElementById("accountPanel");
  if (!panel) return;
  if (panel.style.display === "none") {
    panel.style.display = "";
    renderBalanceSkeleton();
    void loadBalance().then(() => { renderBalancePanel(); });
  } else {
    panel.style.display = "none";
  }
}

const _updateNotes = {
  "7.2.5": [
    "Login fix — clicking Resolved now refreshes the saved browser session from your main browser, so re-logins actually stick",
  ],
  "7.2.3": [
    "Fixed balance race condition — concurrent AI requests can no longer overspend your balance",
    "Split bot state files per platform — X and Instagram no longer overwrite each other's cooldowns on restart",
  ],
  "7.2.0": [
    "Buy Credits — purchase credits with USDT on Solana directly from the app",
    "On-chain payments — Solana smart contract handles all payment processing securely",
    "Transaction history — skeleton loading and scrollable list in the account panel",
    "Wallet sign-in fix — Phantom and other wallets now connect reliably on desktop",
    "Admin contract panel — view contract stats, treasury balance, and manage payments",
  ],
  "7.0.1": [
    "Smarter browsing — one browser per platform, behaves like a real user scrolling and checking notifications",
    "Comment rate limits — set max comments per time window for X and Instagram separately",
    "Search filters — skip posts from small accounts or old posts automatically (configurable per campaign)",
    "Repost detection — only comments on original posts, skips retweets",
    "Resume on restart — bot picks up where it left off, no lost progress",
    "Live status — see per-platform countdown timers and comment count in real time",
    "Wallet auto-login — stay signed in across app restarts",
    "Advanced campaign settings — organized by platform with clear sections",
    "Better anti-detection — improved browser fingerprinting to look more natural",
  ],
  "7.0.0": [
    "Connect Wallet — sign in with MetaMask, Solflare, Phantom, Trust Wallet, or any EVM/Solana wallet",
    "Public signup is now available",
    "Link multiple wallets to your account in Settings",
    "Account settings — change password, manage wallets, delete account",
  ],
  "6.0.30": [
    "Activity feed sorting now works correctly for views, likes, and engagement",
  ],
  "6.0.29": [
    "New look — cleaner dark theme and a new light theme you can switch anytime",
    "Campaign creation simplified — describe what you want, AI builds it",
    "Comment stats load faster and you can sort/filter them",
    "Everything feels snappier — buttons give instant feedback, loading uses placeholders instead of blank screens",
  ],
  "6.0.28": [
    "Reset engagement — re-check all comment stats in one click",
    "Per-comment engagement recheck button",
  ],
  "6.0.27": [
    "Paginated activity feed for faster startup",
  ],
  "6.0.26": [
    "Stability improvements and bug fixes",
  ],
  "6.0.24": [
    "Windows browser profile copying fixes (Opera GX, Chrome)",
    "Profile copied once at startup — no repeated popups",
  ],
  "6.0.23": [
    "Faster browser launches with cached profiles",
    "Windows auto-update fixed",
  ],
  "6.0.22": [
    "Trending topics integrated more naturally into comments",
  ],
  "6.0.21": [
    "X trending scraper — auto-feeds trending topics to comment AI",
  ],
  "6.0.20": [
    "Follower count tracking per campaign with growth indicators",
  ],
  "6.0.19": [
    "Auto follow + bell notification for X accounts before bot starts",
    "Smarter profile visits and notification monitoring",
  ],
  "6.0.18": [
    "Smarter comment generation — better identity handling for keyword searches",
    "AI analysis learns from top and worst performing comments",
  ],
};

async function loadVersion() {
  const v = await window.xauto.getVersion?.();
  if (v && document.getElementById("appVersion")) {
    document.getElementById("appVersion").textContent = `v${v}`;
  }
}

function showUpdateNotes() {
  const existing = document.getElementById("updateNotesOverlay");
  if (existing) { existing.remove(); return; }

  const overlay = document.createElement("div");
  overlay.id = "updateNotesOverlay";
  overlay.className = "modal-overlay";
  overlay.style.zIndex = "9000";
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  const allEntries = Object.entries(_updateNotes);
  const entries = allEntries.map(([ver, notes], i) =>
    `<div class="un-entry${i === 0 ? " un-latest" : ""}">
      <div class="un-header">
        <span class="un-version">v${escHtml(ver)}</span>
        ${i === 0 ? '<span class="un-badge">Latest</span>' : ""}
      </div>
      <ul class="un-list">
        ${notes.map(n => `<li>${escHtml(n)}</li>`).join("")}
      </ul>
    </div>`
  ).join("");

  overlay.innerHTML = `
    <div class="un-modal">
      <div class="un-modal-header">
        <div style="font-size:15px;font-weight:700;color:var(--text);">What's new</div>
        <button onclick="document.getElementById('updateNotesOverlay').remove()" class="header-icon-btn" style="width:28px;height:28px;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
      </div>
      <div class="un-modal-body">${entries}</div>
    </div>`;
  document.body.appendChild(overlay);
}

async function loadAppConfig() {
  // Fetch user settings from backend
  const res = await window.xauto.apiGet("/api/state/app-config");
  if (res.ok) {
    appConfig = ensureAppConfigShape(res.data);
    appConfig._loaded = true;
  }
  // Load browser settings from local-settings
  const ls = await window.xauto.loadLocalSettings();
  if (ls.ok) localSettings = ls.data ?? {};
  // Filter browser dropdown to only show installed browsers
  const available = await window.xauto.getAvailableBrowsers?.() ?? ["opera-gx", "chrome", "bundled-chromium"];
  const browserLabels = { "opera-gx": "Opera GX", "chrome": "Chrome / Chromium", "bundled-chromium": "Bundled Chromium" };
  if (els.ppBrowser) {
    els.ppBrowser.innerHTML = available
      .map(b => `<option value="${b}">${browserLabels[b]}</option>`)
      .join("");
  }

  // Default to first available browser if saved one is no longer present
  if (!localSettings.browser || !available.includes(localSettings.browser)) {
    localSettings.browser = available[0] ?? "chrome";
  }

  render();
  loadProfiles();
  setStatus("loaded");
}

async function loadProfiles() {
  const browser = els.ppBrowser?.value;
  if (!browser || browser === "bundled-chromium") {
    if (els.profilesStatus) els.profilesStatus.textContent = "No profiles with bundled Chromium";
    profileInfoMap.clear();
    for (const el of [els.profileX, els.profileInstagram]) {
      if (el) el.innerHTML = '<option value="Default">Default</option>';
    }
    return;
  }
  if (els.profilesStatus) els.profilesStatus.textContent = "Detecting profiles…";
  const result = await window.xauto.listProfiles(browser);
  if (!result.ok || !result.profiles.length) {
    if (els.profilesStatus) els.profilesStatus.textContent = "No profiles found";
    profileInfoMap.clear();
    for (const el of [els.profileX, els.profileInstagram]) {
      if (el) el.innerHTML = '<option value="Default">Default</option>';
    }
    return;
  }
  if (els.profilesStatus) els.profilesStatus.textContent = `${result.profiles.length} profile(s) found`;

  profileInfoMap.clear();
  for (const p of result.profiles) {
    profileInfoMap.set(makeProfileKey(p), p);
  }

  const selects = [
    { el: els.profileX,         key: "x" },
    { el: els.profileInstagram, key: "instagram" },
  ];

  const savedProfiles = localSettings?.platformProfiles ?? {};

  // Profiles are saved when the user clicks Save — readBrowserInputs() handles it

  for (const { el, key } of selects) {
    const saved = savedProfiles[key];
    const matched = saved && result.profiles.find((p) => profilesMatch(saved, p));
    const selectedKey = matched
      ? makeProfileKey(matched)
      : makeProfileKey(result.profiles[0]);
    el.innerHTML = result.profiles
      .map((p) => {
        const pk = makeProfileKey(p);
        const sel = pk === selectedKey ? " selected" : "";
        return `<option value="${escHtml(pk)}"${sel}>${escHtml(p.name)} (${escHtml(p.dir)})</option>`;
      })
      .join("");
    // no auto-save — saved via Save button
  }
}

function showToast(msg, durationMs = 2000) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add("toast-show"));
  setTimeout(() => {
    t.classList.remove("toast-show");
    t.addEventListener("transitionend", () => t.remove(), { once: true });
  }, durationMs);
}

function copyToClipboard(text) {
  navigator.clipboard.writeText(text).then(() => showToast("Copied")).catch(() => showToast("Failed to copy"));
}

function cleanAccounts(arr) {
  return (arr || [])
    .map((a) => ({
      handle: String(a.handle || "").trim().replace(/^@/, ""),
      enabled: a.enabled !== false,
      instructions: Array.isArray(a.instructions) ? a.instructions : [],
    }))
    .filter((a) => a.handle.length > 0);
}

function readGeneralInputs() {
  appConfig.platforms ??= { x: true, instagram: false };
  appConfig.persona = (personaMde ? personaMde.value() : (els.personaInput?.value ?? "")).trim();
  const e1 = document.getElementById("engInt1");
  const e2 = document.getElementById("engInt2");
  const e3 = document.getElementById("engInt3");
  if (e1 && e2 && e3) {
    appConfig.engagementIntervals = [
      Number(e1.value) || 60,
      Number(e2.value) || 1440,
      Number(e3.value) || 10080,
    ];
  }
  const trhVal = document.getElementById("trendingRefreshHours");
  if (trhVal) appConfig.trendingRefreshHours = Number(trhVal.value) || 6;

  const ccMin = document.getElementById("commentCooldownMin");
  const ccMax = document.getElementById("commentCooldownMax");
  if (ccMin && ccMax) {
    appConfig.flowSettings = {
      ...(appConfig.flowSettings ?? {}),
      scrollBetweenCommentsSec: { min: Number(ccMin.value) || 180, max: Number(ccMax.value) || 360 },
    };
  }
}

function readXInputs() {
  appConfig.xHandle = (els.xHandle?.value ?? "").trim().replace(/^@/, "");
  appConfig.xSearchEnabled = Boolean(els.xSearchEnabled?.checked);
  appConfig.xAccounts = cleanAccounts(appConfig.xAccounts);
}

function readInstaInputs() {
  appConfig.instagramHandle = (els.instaHandle?.value ?? "").trim().replace(/^@/, "");
  appConfig.instagramSearchEnabled = Boolean(els.instaSearchEnabled?.checked);
  appConfig.instagramAccounts = cleanAccounts(appConfig.instagramAccounts);
}

function readBrowserInputs() {
  localSettings.browser = els.ppBrowser?.value ?? "opera-gx";
  localSettings.platformProfiles = {
    x:         { ...(profileInfoMap.get(els.profileX.value)         ?? { dir: "Default" }) },
    instagram: { ...(profileInfoMap.get(els.profileInstagram.value) ?? { dir: "Default" }) },
  };
}

async function saveGeneral() {
  readGeneralInputs();
  readBrowserInputs();
  await Promise.all([
    window.xauto.apiPut("/api/state/app-config", {
      platforms: appConfig.platforms,
      persona: appConfig.persona,
      engagementIntervals: appConfig.engagementIntervals,
      flowSettings: appConfig.flowSettings,
      trendingRefreshHours: appConfig.trendingRefreshHours,
    }),
    window.xauto.saveLocalSettings(localSettings),
  ]);
  showToast("General saved");
}

async function saveX() {
  readXInputs();
  await window.xauto.apiPut("/api/state/app-config", {
    xHandle: appConfig.xHandle,
    xSearchEnabled: appConfig.xSearchEnabled,
    xAccounts: appConfig.xAccounts,
    xKeywords: appConfig.xKeywords,
  });
  showToast("X / Twitter saved");
}

async function saveInstagram() {
  readInstaInputs();
  await window.xauto.apiPut("/api/state/app-config", {
    instagramHandle: appConfig.instagramHandle,
    instagramSearchEnabled: appConfig.instagramSearchEnabled,
    instagramAccounts: appConfig.instagramAccounts,
    instagramKeywords: appConfig.instagramKeywords,
  });
  showToast("Instagram saved");
}

async function saveAll() {
  // Safety: never save if config wasn't loaded from backend (prevents wiping data on crash/error)
  if (!appConfig._loaded) {
    console.warn("[saveAll] Skipping — config was never loaded from backend");
    return;
  }
  readGeneralInputs();
  readXInputs();
  readInstaInputs();
  readBrowserInputs();
  await Promise.all([
    window.xauto.apiPut("/api/state/app-config", appConfig),
    window.xauto.saveLocalSettings(localSettings),
  ]);
}

async function doLogin() {
  const overlay = els.loginOverlay;
  const errEl = els.loginError;

  window.xauto.getBackendUrl().then((url) => {
    if (els.loginBackendUrl) els.loginBackendUrl.textContent = `Backend: ${url}`;
  });

  // Auto-login: try saved credentials first, then saved token (wallet login)
  (async () => {
    // 1. Try saved username/password
    const saved = await window.xauto.loadCredentials();
    if (saved.ok && saved.username && saved.password) {
      els.loginUsername.value = saved.username;
      els.loginPassword.value = saved.password;
      els.loginRemember.checked = true;
      els.loginBtn.disabled = true;
      els.loginBtn.textContent = "Signing in…";
      const res = await window.xauto.login(saved.username, saved.password);
      if (res.ok) {
        overlay.classList.add("hidden");
        currentUserId = res.userId;
        if (els.userBadge) els.userBadge.textContent = `@${displayUserId(res.userId)}`;
        void loadBalance();
        if (window._autoStartAfterUpdate) {
          window._autoStartAfterUpdate = false;
          setTimeout(async () => {
            await saveAll();
            await window.xauto.startBot();
            setStartButtonsDisabled(true);
            els.stopBtn.disabled = false;
            setStatus("starting…");
          }, 2000);
        }
        return;
      }
      els.loginBtn.disabled = false;
      els.loginBtn.textContent = "Sign in";
    }

    // 2. Try saved wallet token
    const savedToken = await window.xauto.loadToken();
    if (savedToken.ok && savedToken.token && savedToken.userId) {
      els.loginBtn.disabled = true;
      els.loginBtn.textContent = "Restoring session…";
      const res = await window.xauto.loginWithToken(savedToken.token, savedToken.userId);
      if (res.ok) {
        overlay.classList.add("hidden");
        currentUserId = res.userId;
        if (els.userBadge) els.userBadge.textContent = `@${displayUserId(res.userId)}`;
        void loadBalance();
        if (window._autoStartAfterUpdate) {
          window._autoStartAfterUpdate = false;
          setTimeout(async () => {
            await saveAll();
            await window.xauto.startBot();
            setStartButtonsDisabled(true);
            els.stopBtn.disabled = false;
            setStatus("starting…");
          }, 2000);
        }
        return;
      }
      // Token expired — clear it
      window.xauto.clearCredentials();
      els.loginBtn.disabled = false;
      els.loginBtn.textContent = "Sign in";
      errEl.textContent = "Session expired — please sign in again.";
    }
  })();

  let _isRegisterMode = false;

  window.toggleAuthMode = () => {
    _isRegisterMode = !_isRegisterMode;
    const subtitle = document.getElementById("loginSubtitle");
    const toggleText = document.getElementById("loginToggleText");
    const toggleBtn = document.getElementById("loginToggleBtn");
    const rememberRow = document.getElementById("loginRememberRow");
    if (_isRegisterMode) {
      els.loginBtn.textContent = "Create account";
      if (subtitle) subtitle.textContent = "Create your account";
      if (toggleText) toggleText.textContent = "Already have an account?";
      if (toggleBtn) toggleBtn.textContent = "Sign in";
      if (rememberRow) rememberRow.style.display = "none";
    } else {
      els.loginBtn.textContent = "Sign in";
      if (subtitle) subtitle.textContent = "Sign in to continue";
      if (toggleText) toggleText.textContent = "Don't have an account?";
      if (toggleBtn) toggleBtn.textContent = "Create one";
      if (rememberRow) rememberRow.style.display = "";
    }
    errEl.textContent = "";
    els.loginUsername.focus();
  };

  const attempt = async () => {
    const username = els.loginUsername.value.trim();
    const password = els.loginPassword.value;
    if (!username || !password) { errEl.textContent = "Enter username and password."; return; }
    els.loginBtn.disabled = true;
    errEl.textContent = "";

    if (_isRegisterMode) {
      els.loginBtn.textContent = "Creating account…";
      const res = await window.xauto.publicPost("/api/auth/register", { username, password });
      if (res.ok && res.data?.ok) {
        // Auto-login after registration
        window.xauto.saveCredentials(username, password);
        const loginRes = await window.xauto.login(username, password);
        if (loginRes.ok) {
          overlay.classList.add("hidden");
          currentUserId = loginRes.userId;
          if (els.userBadge) els.userBadge.textContent = `@${displayUserId(loginRes.userId)}`;
          void loadBalance();
          return;
        }
      }
      errEl.textContent = res.data?.error ?? res.error ?? "Registration failed.";
      els.loginBtn.disabled = false;
      els.loginBtn.textContent = "Create account";
    } else {
      els.loginBtn.textContent = "Signing in…";
      const res = await window.xauto.login(username, password);
      if (res.ok) {
        if (els.loginRemember.checked) {
          window.xauto.saveCredentials(username, password);
        } else {
          window.xauto.clearCredentials();
        }
        overlay.classList.add("hidden");
        currentUserId = res.userId;
        if (els.userBadge) els.userBadge.textContent = `@${displayUserId(res.userId)}`;
        void loadBalance();
      } else {
        errEl.textContent = res.error ?? "Login failed.";
        els.loginBtn.disabled = false;
        els.loginBtn.textContent = "Sign in";
        els.loginPassword.value = "";
        els.loginPassword.focus();
      }
    }
  };

  els.loginBtn.addEventListener("click", attempt);
  els.loginPassword.addEventListener("keydown", (e) => { if (e.key === "Enter") attempt(); });
  els.loginUsername.focus();

  // Wait until the overlay is hidden (login succeeded)
  await new Promise((resolve) => {
    const obs = new MutationObserver(() => {
      if (overlay.classList.contains("hidden")) { obs.disconnect(); resolve(); }
    });
    obs.observe(overlay, { attributes: true, attributeFilter: ["class"] });
  });
}

const LOG_PLATFORM_CLS = { x: "lb-dim", instagram: "lb-purple", system: "lb-yellow", ai: "lb-green" };
const LOG_CONTEXT_CLS  = { session: "lb-yellow", auth: "lb-purple", account: "lb-green", mentions: "lb-dim", search: "lb-dim", scroll: "lb-dim", ai: "lb-green" };
const LOG_LEVEL_COLOR  = { warn: "#f59e0b", error: "#ff6b6b" };

let _logLevelFilter = "all";
let _logPlatformFilter = "all";

const _contextFilters = new Set(["ai", "engagement", "notification", "campaign-ai", "prepare", "idle", "search"]);

function applyLogFilters() {
  if (!els.botLog) return;
  els.botLog.querySelectorAll(".log-line[data-level]").forEach(line => {
    const levelOk = _logLevelFilter === "all" || line.dataset.level === _logLevelFilter;
    let platOk;
    if (_logPlatformFilter === "all") platOk = true;
    else if (_contextFilters.has(_logPlatformFilter)) platOk = line.dataset.context === _logPlatformFilter;
    else platOk = line.dataset.platform === _logPlatformFilter;
    line.style.display = (levelOk && platOk) ? "" : "none";
  });
}

// ── Inline markdown (bold / italic / code) ────────────────────────────────────
function inlineMd(text) {
  const frag = document.createDocumentFragment();
  const re = /(\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`)/g;
  let last = 0, m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    if (m[2])      { const el = document.createElement("strong"); el.textContent = m[2]; frag.appendChild(el); }
    else if (m[3]) { const el = document.createElement("em"); el.textContent = m[3]; frag.appendChild(el); }
    else if (m[4]) { const el = document.createElement("code"); el.textContent = m[4]; el.style.cssText = "background:var(--input-bg);padding:1px 5px;border-radius:4px;font-size:11px"; frag.appendChild(el); }
    last = m.index + m[0].length;
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
  return frag;
}

function renderMarkdown(text) {
  const wrap = document.createElement("div");
  const lines = text.split("\n");
  let bullets = [];
  function flushBullets() {
    if (!bullets.length) return;
    const ul = document.createElement("ul");
    ul.style.cssText = "margin:4px 0 8px 18px;padding:0";
    bullets.forEach(b => { const li = document.createElement("li"); li.style.marginBottom = "3px"; li.appendChild(inlineMd(b)); ul.appendChild(li); });
    wrap.appendChild(ul);
    bullets = [];
  }
  lines.forEach((raw) => {
    const line = raw.trimEnd();
    const hm = line.match(/^(#{1,4})\s+(.*)/);
    if (hm) { flushBullets(); const el = document.createElement("div"); el.style.cssText = `font-weight:700;font-size:${[18,16,14,13][hm[1].length-1]??13}px;margin-top:12px;margin-bottom:4px`; el.appendChild(inlineMd(hm[2])); wrap.appendChild(el); return; }
    const bm = line.match(/^[*\-]\s+(.*)/);
    if (bm) { bullets.push(bm[1]); return; }
    flushBullets();
    if (!line) { const sp = document.createElement("div"); sp.style.height = "8px"; wrap.appendChild(sp); return; }
    const p = document.createElement("p");
    p.style.cssText = "margin:3px 0;line-height:1.65";
    p.appendChild(inlineMd(line));
    wrap.appendChild(p);
  });
  flushBullets();
  return wrap;
}

function renderMarkdownHtml(text) {
  const el = renderMarkdown(text);
  return el.innerHTML;
}

// ── Payload viewer (mirrors admin PayloadViewer) ──────────────────────────────
function _plSection(title, content) {
  const wrap = document.createElement("div"); wrap.style.marginBottom = "16px";
  const lbl = document.createElement("div");
  lbl.style.cssText = "font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin-bottom:6px";
  lbl.textContent = title;
  wrap.append(lbl, content);
  return wrap;
}
function _plChip(label, value) {
  const chip = document.createElement("div");
  chip.style.cssText = "display:flex;flex-direction:column;background:var(--btn-bg);border:1px solid var(--border);border-radius:8px;padding:6px 10px;min-width:80px";
  const l = document.createElement("span"); l.style.cssText = "font-size:10px;color:var(--muted);margin-bottom:2px"; l.textContent = label;
  const v = document.createElement("span"); v.style.cssText = "font-size:13px;font-weight:600"; v.textContent = String(value);
  chip.append(l, v); return chip;
}
function _plTextBlock(text) {
  const el = document.createElement("div");
  el.style.cssText = "background:var(--panel2);border-radius:8px;padding:12px 16px;font-size:13px;line-height:1.65;color:var(--text);border:1px solid var(--border)";
  el.appendChild(renderMarkdown(text));
  return el;
}
function _plHeader(icon, title, sub) {
  const wrap = document.createElement("div"); wrap.style.cssText = "display:flex;align-items:center;gap:12px;margin-bottom:18px";
  const ic = document.createElement("span"); ic.style.fontSize = "28px"; ic.textContent = icon;
  const txt = document.createElement("div");
  const t = document.createElement("div"); t.style.cssText = "font-weight:700;font-size:15px"; t.textContent = title;
  const s = document.createElement("div"); s.style.cssText = "color:var(--muted);font-size:12px;margin-top:2px"; s.textContent = sub;
  txt.append(t, s); wrap.append(ic, txt); return wrap;
}
function _plLink(href) {
  const a = document.createElement("a"); a.href = href; a.textContent = href;
  a.style.cssText = "color:var(--primary,#2563eb);word-break:break-all;font-size:12px"; a.target = "_blank"; return a;
}

function renderPayload(payload) {
  const root = document.createElement("div");
  root.style.cssText = "font-size:13px;color:var(--text);line-height:1.6";

  // Usage / cost breakdown
  if (payload && typeof payload === "object" && "totalCostUsd" in payload) {
    root.appendChild(_plHeader("💰", "Cost Breakdown", ""));
    const chips = document.createElement("div"); chips.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px";
    if (payload.inputCostUsd != null)  chips.appendChild(_plChip("Input cost",  `$${payload.inputCostUsd.toFixed(6)}`));
    if (payload.outputCostUsd != null) chips.appendChild(_plChip("Output cost", `$${payload.outputCostUsd.toFixed(6)}`));
    if (payload.cacheWriteCostUsd != null) chips.appendChild(_plChip("Cache write cost", `$${payload.cacheWriteCostUsd.toFixed(6)}`));
    if (payload.cacheReadCostUsd  != null) chips.appendChild(_plChip("Cache read cost",  `$${payload.cacheReadCostUsd.toFixed(6)}`));
    chips.appendChild(_plChip("Total cost", `$${(payload.totalCostUsd ?? 0).toFixed(6)}`));
    root.appendChild(chips);
    return root;
  }

  // AI prompt
  if (payload && typeof payload === "object" && "system" in payload && "user" in payload) {
    root.appendChild(_plHeader("🤖", "AI Request", "Context sent to generate a reply."));
    if (payload.mediaUrl) root.appendChild(_plSection("Media URL", _plLink(payload.mediaUrl)));
    root.appendChild(_plSection("System prompt — bot persona & rules", _plTextBlock(payload.system)));
    root.appendChild(_plSection("User prompt — full context sent to AI", _plTextBlock(payload.user)));
    return root;
  }

  // Gemini description
  if (payload && typeof payload === "object" && "description" in payload && !("system" in payload)) {
    root.appendChild(_plHeader("👁️", "Media description", "What the AI saw in the image / video."));
    root.appendChild(_plTextBlock(payload.description));
    return root;
  }

  // Media
  if (payload && typeof payload === "object" && "type" in payload && "url" in payload) {
    const isVid = payload.type === "video";
    root.appendChild(_plHeader(isVid ? "🎬" : "🖼️", `${isVid ? "Video" : "Image"} detected`, "This media will be analysed before generating a reply."));
    root.appendChild(_plSection("Media URL", _plLink(payload.url)));
    return root;
  }

  // yt-dlp
  if (payload && typeof payload === "object" && "videoUrl" in payload) {
    root.appendChild(_plHeader("⬇️", "Extracted video stream", "Direct stream URL for media analysis."));
    root.appendChild(_plSection("Stream URL", _plLink(payload.videoUrl)));
    return root;
  }

  // Fallback JSON
  const pre = document.createElement("pre");
  pre.style.cssText = "margin:0;font-size:12px;white-space:pre-wrap;word-break:break-word;color:var(--text)";
  pre.textContent = JSON.stringify(payload, null, 2);
  root.appendChild(pre);
  return root;
}

function openPayloadModal(payload) {
  const modal = document.getElementById("payloadModal");
  const body = document.getElementById("payloadModalBody");
  if (!modal || !body) return;
  body.innerHTML = "";
  body.appendChild(renderPayload(payload));
  modal.style.display = "flex";
}
function closePayloadModal() {
  const modal = document.getElementById("payloadModal");
  if (modal) modal.style.display = "none";
}

function _sanitizeLogForUser(entry) {
  // Strip token counts from messages and apply markup to costs
  if (!entry || typeof entry !== "object") return entry;
  const e = { ...entry };
  const mk = _creditMarkup || 2;

  // Sanitize message text: strip tokens/model info, show only markup-applied cost
  if (typeof e.message === "string") {
    // Any line with "$X.XXXXXX" — extract the cost, apply markup, strip everything else
    e.message = e.message.replace(
      /usage:.*?\$([0-9.]+)(?:\s*\[.*?\])?/,
      (_m, cost) => `usage: cost $${(parseFloat(cost) * mk).toFixed(6)}`
    );
    e.message = e.message.replace(
      /gemini media:.*?\$([0-9.]+)/,
      (_m, cost) => `media analysis: cost $${(parseFloat(cost) * mk).toFixed(6)}`
    );
    // Strip all AI provider/model references from messages
    e.message = e.message.replace(/\(grok[^)]*\)/gi, "");
    e.message = e.message.replace(/\(gemini[^)]*\)/gi, "");
    e.message = e.message.replace(/\(claude[^)]*\)/gi, "");
    e.message = e.message.replace(/\(gpt[^)]*\)/gi, "");
    e.message = e.message.replace(/\bgemini\s*:?\s*/gi, "");
    e.message = e.message.replace(/\bgrok\s*:?\s*/gi, "");
    e.message = e.message.replace(/\bclaude\s*:?\s*/gi, "");
    e.message = e.message.replace(/\bgpt-?\S*\s*/gi, "");
    e.message = e.message.replace(/\bxai\b\s*/gi, "");
    e.message = e.message.replace(/\banthropic\b\s*/gi, "");
    e.message = e.message.replace(/\bopenai\b\s*/gi, "");
    e.message = e.message.replace(/\s{2,}/g, " ").trim();
  }

  // Sanitize payload: remove tokens/rates/model info, apply markup to costs
  if (e.payload && typeof e.payload === "object") {
    const p = { ...e.payload };
    delete p.inputTokens;
    delete p.outputTokens;
    delete p.cacheWriteTokens;
    delete p.cacheReadTokens;
    delete p.rateInput;
    delete p.rateOutput;
    delete p.provider;
    delete p.model;
    delete p.temperature;
    delete p.maxOutputTokens;
    // Mark cost payloads so we can hide the payload button
    if ("totalCostUsd" in p) p._isCostPayload = true;
    delete p.inputCostUsd;
    delete p.outputCostUsd;
    delete p.totalCostUsd;
    delete p.cacheWriteCostUsd;
    delete p.cacheReadCostUsd;
    e.payload = p;
  }
  return e;
}

function appendBotLog(rawEntry) {
  if (!els.botLog) return;
  const entry = typeof rawEntry === "object" ? _sanitizeLogForUser(rawEntry) : rawEntry;
  const line = document.createElement("div");
  line.className = "log-line";

  if (typeof entry === "string") {
    line.textContent = entry;
  } else {
    line.dataset.level    = entry.level ?? "info";
    line.dataset.platform = entry.platform ?? "system";
    line.dataset.context  = entry.context ?? "session";

    // Apply current filters immediately
    const levelOk = _logLevelFilter === "all" || line.dataset.level === _logLevelFilter;
    const platOk  = _logPlatformFilter === "all"
      ? true
      : _contextFilters.has(_logPlatformFilter)
        ? line.dataset.context === _logPlatformFilter
        : line.dataset.platform === _logPlatformFilter;
    if (!levelOk || !platOk) line.style.display = "none";

    const ts = document.createElement("span");
    ts.className = "ll-ts";
    ts.textContent = new Date(entry.ts ?? Date.now()).toLocaleTimeString();

    const plat = document.createElement("span");
    plat.className = `ll-badge ${LOG_PLATFORM_CLS[entry.platform] ?? "lb-dim"}`;
    plat.textContent = entry.platform ?? "system";

    const ctx = document.createElement("span");
    ctx.className = `ll-badge ${LOG_CONTEXT_CLS[entry.context] ?? "lb-dim"}`;
    ctx.textContent = entry.context ?? "session";

    const msg = document.createElement("span");
    msg.className = "ll-msg";
    msg.style.color = LOG_LEVEL_COLOR[entry.level] ?? "";
    msg.textContent = entry.message ?? "";

    line.append(ts, plat, ctx, msg);

    if (entry.payload !== undefined && !(entry.payload?._isCostPayload)) {
      const btn = document.createElement("button");
      btn.className = "ll-payload-btn";
      btn.textContent = "payload";
      btn.addEventListener("click", () => openPayloadModal(entry.payload));
      line.appendChild(btn);
    }
  }

  els.botLog.appendChild(line);
  els.botLog.scrollTop = els.botLog.scrollHeight;
}

async function init() {
  // In rare cases (especially during dev reloads), the preload bridge can race.
  // Retry briefly before showing a hard failure.
  for (let i = 0; i < 15; i++) {
    if (window.xauto) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!window.xauto) {
    console.error("xauto bridge missing after retries. Preload likely failed to load.");
    document.body.innerHTML =
      '<div style="padding:18px;font-family:system-ui;color:var(--text);background:var(--bg)">GUI bridge not available. Please restart the app.</div>';
    return;
  }

  await doLogin();

  initTabs();
  initSettingsNav();
  initCampaignsNav();
  initPlatformSubTabs();
  initCampaignModals();

  // Initialize EasyMDE persona editor
  if (els.personaInput && typeof EasyMDE !== "undefined") {
    personaMde = new EasyMDE({
      element: els.personaInput,
      placeholder: "Describe the AI's personality in detail.\n\nExample:\n## Tone\nCasual, confident, slightly witty. Never preachy.\n\n## Avoid\n- Hashtags\n- Overly promotional language\n- Starting with 'I'\n\n## Example replies\n- 'honestly this is the move'\n- 'been saying this for months'\n- 'yeah no this slaps'",
      spellChecker: false,
      toolbar: [
        "bold", "italic", "strikethrough", "|",
        "heading-2", "heading-3", "|",
        "unordered-list", "ordered-list", "|",
        "side-by-side", "preview",
      ],
      sideBySideFullscreen: false,
      minHeight: "200px",
      status: false,
      renderingConfig: { singleLineBreaks: false },
    });
  }

  // Platforms toggles
  const togglePlatform = (key) => {
    appConfig.platforms ??= { x: true, instagram: false };
    appConfig.platforms[key] = !appConfig.platforms[key];
    renderPlatformButtons();
  };
  if (els.platformX) els.platformX.addEventListener("click", () => togglePlatform("x"));
  if (els.platformInstagram) els.platformInstagram.addEventListener("click", () => togglePlatform("instagram"));

  window.xauto.onAutoStartAfterUpdate?.(() => {
    window._autoStartAfterUpdate = true;
    // If already logged in, start now
    if (currentUserId) {
      window._autoStartAfterUpdate = false;
      setTimeout(async () => {
        await saveAll();
        await window.xauto.startBot();
        setStartButtonsDisabled(true);
        els.stopBtn.disabled = false;
        setStatus("starting…");
      }, 1000);
    }
  });

  window.xauto.onAlert?.((msg) => {
    const isLoginIssue = /not logged in|login|auth/i.test(msg);
    if (isLoginIssue) {
      const banner = document.getElementById("loginExpiredBanner");
      const text = document.getElementById("loginExpiredText");
      if (banner && text) {
        text.textContent = msg + " — Log in to your browser and click Resolved.";
        banner.style.display = "flex";
        setStartButtonsDisabled(true);
      }
    } else {
      showToast(msg);
    }
  });
  window.xauto.onLoginExpired?.((msg) => {
    const banner = document.getElementById("loginExpiredBanner");
    const text = document.getElementById("loginExpiredText");
    if (banner && text) {
      text.textContent = msg + " — Log in to your browser and click Resolved.";
      banner.style.display = "flex";
      // Disable start buttons
      setStartButtonsDisabled(true);
    }
  });

  document.getElementById("loginExpiredResolveBtn")?.addEventListener("click", async () => {
    const banner = document.getElementById("loginExpiredBanner");
    const btn = document.getElementById("loginExpiredResolveBtn");
    const text = document.getElementById("loginExpiredText");
    const originalBtnText = btn?.textContent ?? "Resolved";
    const originalBannerText = text?.textContent ?? "";
    if (btn) { btn.disabled = true; btn.textContent = "Refreshing…"; }
    if (text) text.textContent = "Copying fresh login from your browser — this may briefly close it.";
    try {
      const res = await window.xauto.refreshMasterProfile?.();
      if (res && res.ok === false) throw new Error(res.error || "Failed to refresh login");
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = originalBtnText; }
      if (text) text.textContent = originalBannerText;
      showToast?.("Failed to refresh login: " + (err?.message ?? err));
      return;
    }
    if (btn) { btn.disabled = false; btn.textContent = originalBtnText; }
    if (banner) banner.style.display = "none";
    const p = appConfig?.platforms ?? { x: true, instagram: false };
    setStartButtonsDisabled(!(p.x || p.instagram));
  });

  const idlePhrases = [
    "Touching grass",
    "Pretending to be human",
    "Definitely not a bot",
    "Taking a coffee break",
    "Blending in",
    "Skill issue: cooling down",
    "Going incognito",
    "Off the grid momentarily",
  ];

  let countdownInterval = null;
  let isScheduled = false;

  function clearCountdown() {
    isScheduled = false;
    if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
    if (els.nextRunEl) els.nextRunEl.textContent = "";
  }

  let _botSessionActive = false;

  function startCountdown(nextRunAt) {
    clearCountdown();
    isScheduled = true;
    if (!nextRunAt) return;
    const phrase = idlePhrases[Math.floor(Math.random() * idlePhrases.length)];
    setStartButtonsDisabled(true);
    els.stopBtn.disabled = false;
    function tick() {
      const secs = Math.max(0, Math.round((nextRunAt - Date.now()) / 1000));
      const m = Math.floor(secs / 60), s = secs % 60;
      const countdown = `${m}:${String(s).padStart(2, "0")}`;
      const label = _botSessionActive ? "break" : "waiting";
      setStatus(`${label} — ${phrase}… next session in ${countdown}`);
      if (els.nextRunEl) els.nextRunEl.textContent = "";
      if (secs === 0) clearCountdown();
    }
    tick();
    countdownInterval = setInterval(tick, 1000);
  }

  window.xauto.onScheduled?.((data) => {
    if (data?.nextRunAt) startCountdown(data.nextRunAt);
    else clearCountdown();
  });

  window.xauto.onStatus((s) => {
    if (s?.running) {
      _botSessionActive = true;
      // Don't clear countdown — idle mode sends scheduled event while running
      if (!isScheduled) setStatus("running");
      setStartButtonsDisabled(true);
      els.stopBtn.disabled = false;
      // Set up auto-stop if configured
      if (window._autoStopAt) {
        const remaining = window._autoStopAt - Date.now();
        if (remaining > 0) {
          const stopTime = new Date(window._autoStopAt).toLocaleTimeString();
          setStatus(`running — auto-stop at ${stopTime}`);
          window._autoStopTimer = setTimeout(async () => {
            window._autoStopAt = null;
            window._autoStopTimer = null;
            await window.xauto.stopBot();
            showToast("Auto-stopped at scheduled time");
          }, remaining);
        } else {
          window._autoStopAt = null;
        }
      }
    } else if (!isScheduled) {
      _botSessionActive = false;
      setStatus("stopped");
      if (window._autoStopTimer) { clearTimeout(window._autoStopTimer); window._autoStopTimer = null; }
      window._autoStopAt = null;
      const p = appConfig?.platforms ?? { x: true, instagram: false };
      setStartButtonsDisabled(!(p.x || p.instagram));
      els.stopBtn.disabled = true;
    }
  });

  // Per-platform status indicators with idle countdowns and rate limits
  const _platformStates = { x: { state: "", idleUntil: 0 }, instagram: { state: "", idleUntil: 0 } };
  const _platformRateLimits = { x: { used: 0, max: 0 }, instagram: { used: 0, max: 0 } };
  const platformStatusEl = document.getElementById("platformStatus");
  let _platformTickInterval = null;

  function renderPlatformStatus() {
    if (!platformStatusEl) return;
    const cards = [];

    for (const [name, label, icon] of [["x", "X", '<svg width="11" height="11" style="vertical-align:-1px"><use href="#icon-x"/></svg>'], ["instagram", "IG", '<svg width="11" height="11" style="vertical-align:-1px;color:#E1306C"><use href="#icon-instagram"/></svg>']]) {
      const ps = _platformStates[name];
      if (!ps.state) continue;

      const isRunning = ps.state === "running";
      const isIdle = ps.state === "idle";
      const isError = ps.state === "error";
      const dotColor = isRunning ? "#3b82f6" : isError ? "var(--danger)" : "var(--muted)";
      const rl = _platformRateLimits[name];

      // State label
      let stateText = ps.state;
      if (isIdle && ps.idleUntil > Date.now()) {
        const secs = Math.max(0, Math.round((ps.idleUntil - Date.now()) / 1000));
        const m = Math.floor(secs / 60), s = secs % 60;
        stateText = `break ${m}:${String(s).padStart(2, "0")}`;
      }

      // Rate limit badge
      let rlBadge = "";
      if (rl.max > 0) {
        const full = rl.used >= rl.max;
        const color = full ? "#22c55e" : "#3b82f6";
        const bg = full ? "rgba(34,197,94,0.1)" : "rgba(59,130,246,0.1)";
        rlBadge = `<span style="font-size:10px;font-weight:600;color:${color};background:${bg};padding:1px 5px;border-radius:4px;margin-left:4px;">${rl.used}/${rl.max}</span>`;
      }

      cards.push(`<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:6px;border:1px solid var(--border);background:var(--input-bg);">
        <span style="width:6px;height:6px;border-radius:50%;background:${dotColor};flex-shrink:0;${isRunning ? "animation:pulse-dot 1.5s infinite;" : ""}"></span>
        ${icon} <span style="color:var(--text);font-weight:500;">${stateText}</span>${rlBadge}
      </span>`);
    }

    platformStatusEl.innerHTML = cards.join("");
    platformStatusEl.style.display = cards.length ? "flex" : "none";

    const hasCountdown = Object.values(_platformStates).some(ps => ps.state === "idle" && ps.idleUntil > Date.now());
    if (hasCountdown && !_platformTickInterval) {
      _platformTickInterval = setInterval(renderPlatformStatus, 1000);
    } else if (!hasCountdown && _platformTickInterval) {
      clearInterval(_platformTickInterval);
      _platformTickInterval = null;
    }
  }

  window.xauto.onPlatformStatus?.((data) => {
    if (data?.platform === "x" || data?.platform === "instagram") {
      _platformStates[data.platform] = { state: data.state, idleUntil: data.idleUntil || 0 };
      renderPlatformStatus();
    }
  });
  window.xauto.onRateLimit?.((data) => {
    if (data?.platform === "x" || data?.platform === "instagram") {
      _platformRateLimits[data.platform] = { used: data.used, max: data.max };
      renderPlatformStatus();
    }
  });
  // Clear platform status when bot stops
  window.xauto.onStatus((s) => {
    if (!s?.running) {
      _platformStates.x = { state: "", idleUntil: 0 };
      _platformStates.instagram = { state: "", idleUntil: 0 };
      _platformRateLimits.x = { used: 0, max: 0 };
      _platformRateLimits.instagram = { used: 0, max: 0 };
      if (_platformTickInterval) { clearInterval(_platformTickInterval); _platformTickInterval = null; }
      renderPlatformStatus();
    }
  });

  document.getElementById("saveGeneralBtn")?.addEventListener("click", () => saveGeneral());

  // Auto-save handles on blur
  els.xHandle?.addEventListener("blur", async () => {
    const val = (els.xHandle.value ?? "").trim().replace(/^@/, "");
    appConfig.xHandle = val;
    await window.xauto.apiPut("/api/state/app-config", { xHandle: val });
    showToast("Handle saved");
  });
  els.instaHandle?.addEventListener("blur", async () => {
    const val = (els.instaHandle.value ?? "").trim().replace(/^@/, "");
    appConfig.instagramHandle = val;
    await window.xauto.apiPut("/api/state/app-config", { instagramHandle: val });
    showToast("Handle saved");
  });

  // Auto-save search enable toggles on change
  els.xSearchEnabled?.addEventListener("change", async () => {
    const val = Boolean(els.xSearchEnabled.checked);
    appConfig.xSearchEnabled = val;
    await window.xauto.apiPut("/api/state/app-config", { xSearchEnabled: val });
  });
  els.instaSearchEnabled?.addEventListener("change", async () => {
    const val = Boolean(els.instaSearchEnabled.checked);
    appConfig.instagramSearchEnabled = val;
    await window.xauto.apiPut("/api/state/app-config", { instagramSearchEnabled: val });
  });

  // ── Account modal wiring ────────────────────────────────────────────────
  document.getElementById("accountModalClose")?.addEventListener("click", closeAccountModal);
  document.getElementById("accountModal")?.addEventListener("click", (e) => {
    if (e.target.id === "accountModal") closeAccountModal();
  });
  document.getElementById("accountModalCancelBtn")?.addEventListener("click", () => {
    if (_acctCtx?.mode === "edit") openAccountModal(_acctCtx.platform, "view", _acctCtx.idx);
    else closeAccountModal();
  });
  document.getElementById("accountModalSaveBtn")?.addEventListener("click", saveAccountModal);
  document.getElementById("accountModalEditBtn")?.addEventListener("click", () => {
    if (_acctCtx) openAccountModal(_acctCtx.platform, "edit", _acctCtx.idx);
  });
  document.getElementById("accountModalDeleteBtn")?.addEventListener("click", () => {
    if (!_acctCtx) return;
    const { platform, idx } = _acctCtx;
    const accts = getAccountList(platform);
    const handle = accts[idx]?.handle ?? "this account";
    if (confirm(`Remove @${handle}? This cannot be undone.`)) {
      accts.splice(idx, 1);
      if (platform === "x") renderAccounts();
      else renderInstaAccounts();
      closeAccountModal();
    }
  });
  // ── Keyword modal wiring ─────────────────────────────────────────────────
  document.getElementById("kwModalClose")?.addEventListener("click", closeKeywordModal);
  document.getElementById("kwModal")?.addEventListener("click", (e) => {
    if (e.target.id === "kwModal") closeKeywordModal();
  });
  document.getElementById("kwModalCancelBtn")?.addEventListener("click", () => {
    if (_kwCtx?.mode === "edit") openKeywordModal(_kwCtx.platform, "view", _kwCtx.idx);
    else closeKeywordModal();
  });
  document.getElementById("kwModalSaveBtn")?.addEventListener("click", saveKeywordModal);
  document.getElementById("kwModalEditBtn")?.addEventListener("click", () => {
    if (_kwCtx) openKeywordModal(_kwCtx.platform, "edit", _kwCtx.idx);
  });
  document.getElementById("kwModalDeleteBtn")?.addEventListener("click", () => {
    if (!_kwCtx) return;
    const { platform, idx } = _kwCtx;
    const kws = getKeywordList(platform);
    const term = kws[idx]?.term ?? "this keyword";
    if (confirm(`Remove "${term}"? This cannot be undone.`)) {
      kws.splice(idx, 1);
      if (platform === "x") renderXKeywords();
      else renderInstaKeywords();
      closeKeywordModal();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (_acctCtx) closeAccountModal();
      if (_kwCtx) closeKeywordModal();
    }
    if (e.key === "Enter" && e.ctrlKey) {
      if (_acctCtx?.mode !== "view") saveAccountModal();
      if (_kwCtx?.mode !== "view") saveKeywordModal();
    }
  });

  els.ppBrowser.addEventListener("change", () => {
    loadProfiles(); // refresh profile options for the new browser, but don't save yet
  });

  // Shared: show start options popup (used by both Start and ⏰ buttons)
  function showStartPopup(mode) {
    const existing = document.getElementById("schedulePopup");
    if (existing) { existing.remove(); return; }

    const popup = document.createElement("div");
    popup.id = "schedulePopup";
    popup.style.cssText = "position:absolute;top:calc(100% + 8px);right:0;background:var(--panel);border:1px solid var(--border,#333);border-radius:8px;padding:12px;z-index:9000;box-shadow:0 8px 24px rgba(0,0,0,.4);display:flex;flex-direction:column;gap:8px;min-width:240px;";

    const showSchedule = mode === "schedule";
    const def = new Date();
    const localISO = new Date(def.getTime() - def.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

    popup.innerHTML = `
      ${showSchedule ? `
        <div style="font-size:11px;font-weight:600;color:var(--muted,#888);">Start at</div>
        <input type="datetime-local" id="scheduleTimeInput" value="${localISO}" style="font-size:12px;padding:4px 8px;background:var(--panel,#101a2e);border:1px solid var(--border,#333);border-radius:4px;color:inherit;" />
      ` : ""}
      <div style="font-size:11px;font-weight:600;color:var(--muted,#888);">Auto-stop at <span style="font-weight:400;color:var(--muted,#555);">(optional)</span></div>
      <input type="datetime-local" id="stopTimeInput" style="font-size:12px;padding:4px 8px;background:var(--panel,#101a2e);border:1px solid var(--border,#333);border-radius:4px;color:inherit;" />
      <div style="display:flex;gap:6px;">
        <button id="scheduleConfirmBtn" class="btn success" style="flex:1;font-size:11px;padding:4px 8px;">${showSchedule ? "Schedule" : "Start"}</button>
        <button class="btn" style="font-size:11px;padding:4px 8px;" onclick="document.getElementById('schedulePopup')?.remove()">Cancel</button>
      </div>
    `;
    document.getElementById("startBtn").parentElement.style.position = "relative";
    document.getElementById("startBtn").parentElement.appendChild(popup);

    document.getElementById("scheduleConfirmBtn").addEventListener("click", async () => {
      const confirmBtn = document.getElementById("scheduleConfirmBtn");
      if (confirmBtn.disabled) return;
      confirmBtn.disabled = true;
      // Validate
      const banner = document.getElementById("loginExpiredBanner");
      if (banner) banner.style.display = "none";

      await loadBalance();
      if (_userBalance === null || _userBalance <= 0) {
        showToast("Insufficient balance");
        return;
      }
      const p = appConfig?.platforms ?? {};
      const missing = [];
      if (p.x && !appConfig.xHandle?.trim()) missing.push("X handle");
      if (p.instagram && !appConfig.instagramHandle?.trim()) missing.push("Instagram handle");
      if (missing.length) { showToast(`Fill in ${missing.join(" and ")} first`); return; }

      // Get stop time if set
      const stopVal = document.getElementById("stopTimeInput").value;
      const stopAt = stopVal ? new Date(stopVal).getTime() : null;

      // Validate times before doing anything
      if (showSchedule) {
        const startVal = document.getElementById("scheduleTimeInput").value;
        if (!startVal) { showToast("Pick a start time"); return; }
        const startAt = new Date(startVal).getTime();
        if (startAt < Date.now() + 5000) { showToast("Pick a future time"); return; }
        if (stopAt && stopAt <= startAt) { showToast("Stop time must be after start time"); return; }
      } else {
        if (stopAt && stopAt <= Date.now()) { showToast("Stop time must be in the future"); return; }
      }

      // Close popup, prepare, check follow/bell FIRST
      popup.remove();
      setStartButtonsDisabled(true);
      els.stopBtn.disabled = false;
      setStatus("preparing…");
      await saveAll();
      console.log("[start] Running follow/bell check...");
      await runFollowBellCheck();
      console.log("[start] Follow/bell check complete");

      if (showSchedule) {
        const startAt = new Date(document.getElementById("scheduleTimeInput").value).getTime();
        if (stopAt) window._autoStopAt = stopAt;
        await window.xauto.scheduleBot(startAt);
        setStatus("scheduled");
        showToast(`Scheduled: ${new Date(startAt).toLocaleTimeString()}${stopAt ? " → " + new Date(stopAt).toLocaleTimeString() : ""}`);
      } else {
        setStatus("starting…");
        if (stopAt) window._autoStopAt = stopAt;
        await window.xauto.startBot();
      }
    });
  }

  els.startBtn.addEventListener("click", () => showStartPopup("now"));
  document.getElementById("scheduleBtn")?.addEventListener("click", () => showStartPopup("schedule"));

  els.logoutBtn?.addEventListener("click", async () => {
    await window.xauto.logout();
    await window.xauto.clearCredentials();
    // Reload page to show login screen again
    location.reload();
  });
  els.stopBtn.addEventListener("click", async () => {
    els.stopBtn.disabled = true;
    setStartButtonsDisabled(true);
    setStatus("stopping…");
    await window.xauto.stopBot();
  });

  els.addAccountBtn?.addEventListener("click", () => openAccountModal("x", "add"));
  els.addAccountBtn2?.addEventListener("click", () => openAccountModal("x", "add"));
  els.addInstaAccountBtn?.addEventListener("click", () => openAccountModal("instagram", "add"));
  els.addInstaAccountBtn2?.addEventListener("click", () => openAccountModal("instagram", "add"));

  els.addXKeywordBtn?.addEventListener("click", () => openKeywordModal("x", "add"));
  document.getElementById("addXKeywordBtn2")?.addEventListener("click", () => openKeywordModal("x", "add"));
  els.addInstaKeywordBtn?.addEventListener("click", () => openKeywordModal("instagram", "add"));
  document.getElementById("addInstaKeywordBtn2")?.addEventListener("click", () => openKeywordModal("instagram", "add"));

  const running = await window.xauto.isRunning();
  setStartButtonsDisabled(Boolean(running.running));
  els.stopBtn.disabled = !running.running;

  if (els.refreshActivityBtn) {
    els.refreshActivityBtn.addEventListener("click", async () => {
      btnLoading(els.refreshActivityBtn, true);
      await renderActivity();
      btnLoading(els.refreshActivityBtn, false);
    });
  }

  document.querySelectorAll(".activity-filter").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".activity-filter").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activityFilter = btn.dataset.filter;
      _activityPage = 1;
      renderActivity();
    });
  });

  loadVersion();

  // Auto-update UI — fully automatic, just show progress
  window.xauto.onUpdateAvailable?.((data) => {
    const banner = document.createElement("div");
    banner.id = "updateBanner";
    banner.style.cssText = "background:rgba(37,99,235,.12);color:var(--primary,#2563eb);padding:8px 20px;font-size:12px;border-bottom:1px solid rgba(37,99,235,.3);display:flex;align-items:center;gap:10px;";
    banner.innerHTML = `<span class="analysis-spinner"></span><span>Downloading update v${data.version}... <span id="updatePct">0%</span></span>`;
    document.querySelector(".app")?.prepend(banner);
    const statusEl = document.getElementById("updateStatus");
    if (statusEl) statusEl.textContent = `Downloading v${data.version}...`;
  });
  window.xauto.onUpdateProgress?.((data) => {
    const pct = document.getElementById("updatePct");
    if (pct) pct.textContent = data.percent + "%";
  });
  window.xauto.onUpdateProgress?.((data) => {
    const existing = document.getElementById("updateWaitBanner");
    if (existing) existing.remove(); // clear waiting banner if download resumes
  });
  window.xauto.onUpdateDownloaded?.(() => {
    const banner = document.getElementById("updateBanner");
    if (banner) {
      banner.style.background = "rgba(22,163,74,.1)";
      banner.style.borderColor = "#22c55e";
      banner.style.color = "var(--success,#16a34a)";
      banner.innerHTML = '<span>Update ready — restarting in 3s...</span>';
    }
  });
  // Deb update ready — show button for user to click (triggers native password dialog)
  window.xauto.onDebUpdateReady?.(() => {
    const banner = document.getElementById("updateBanner") || document.createElement("div");
    banner.id = "updateBanner";
    banner.style.cssText = "background:rgba(22,163,74,.1);color:var(--success,#16a34a);padding:8px 20px;font-size:12px;border-bottom:1px solid rgba(22,163,74,.3);display:flex;align-items:center;justify-content:space-between;";
    banner.innerHTML = '<span>Update downloaded</span><button id="debInstallBtn" style="font-size:11px;padding:4px 12px;background:rgba(22,163,74,.1);border:1px solid rgba(22,163,74,.3);border-radius:4px;color:var(--success,#16a34a);cursor:pointer;">Install update (requires password)</button>';
    if (!banner.parentElement) document.querySelector(".app")?.prepend(banner);
    document.getElementById("debInstallBtn")?.addEventListener("click", async () => {
      banner.innerHTML = '<span>Installing update...</span>';
      const res = await window.xauto.installDebUpdate();
      if (!res.ok) {
        banner.style.background = "#7f1d1d";
        banner.style.borderColor = "#ef4444";
        banner.style.color = "#fca5a5";
        banner.innerHTML = `<span>Update failed: ${res.error ?? "unknown error"}</span>`;
      }
    });
  });

  // Update waiting for bot to finish
  const _onUpdateWaiting = (_evt, data) => {
    if (document.getElementById("updateWaitBanner")) return;
    const banner = document.getElementById("updateBanner");
    if (banner) {
      banner.id = "updateWaitBanner";
      banner.style.background = "#422006";
      banner.style.borderColor = "#f59e0b";
      banner.style.color = "#fcd34d";
      banner.innerHTML = `<span>${data?.reason ?? "Update downloaded — waiting for bot to finish before installing"}</span>`;
    }
  };
  if (window.xauto.onUpdateWaiting) window.xauto.onUpdateWaiting(_onUpdateWaiting);

  await loadAppConfig();
  // Load verified follow+bell handles
  try {
    const vfb = await window.xauto.apiGet("/api/state/verified-follow-bell");
    if (Array.isArray(vfb.data)) vfb.data.forEach(h => _verifiedFollowBell.add(h));
    else if (Array.isArray(vfb)) vfb.forEach(h => _verifiedFollowBell.add(h));
  } catch { /* non-critical */ }
  updateLogsTabVisibility();
  updateDebugTabVisibility();
  populateDebugForm();
  initDebugTab();
  renderActivity(); // activity is the default tab
  upgradeAllSelects(); // convert native selects to custom dropdowns

  // Subscribe to live logs — raw stdout only shown when structured WebSocket logs aren't available
  window.xauto.onLog?.((msg) => {
    if (!appConfig.runOnServer && !appConfig.showLiveLogsInClient) return;
    // If structured WebSocket logs are active (showLiveLogsInClient), skip raw string stdout
    // to avoid duplicates — the structured logs already cover this output
    if (appConfig.showLiveLogsInClient && typeof msg === "string") return;
    appendBotLog(msg);
  });

  if (els.clearBotLogBtn) els.clearBotLogBtn.addEventListener("click", () => { if (els.botLog) els.botLog.innerHTML = ""; });

  // Log filter buttons
  document.querySelectorAll(".log-filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const type = btn.dataset.filterType;
      const val  = btn.dataset.filterVal;
      if (type === "level")    _logLevelFilter    = val;
      if (type === "platform") _logPlatformFilter = val;
      // Update active state within same group
      btn.closest(".log-filter-group").querySelectorAll(".log-filter-btn").forEach(b => b.classList.toggle("active", b === btn));
      applyLogFilters();
    });
  });

  // Payload modal close
  document.getElementById("payloadModalClose")?.addEventListener("click", closePayloadModal);
  document.getElementById("payloadModalCloseBtn")?.addEventListener("click", closePayloadModal);
  document.getElementById("payloadModal")?.addEventListener("click", e => { if (e.target === e.currentTarget) closePayloadModal(); });

  // Real-time sync via WebSocket
  try {
    const wsUrl = await window.xauto.getBackendWsUrl();
    let _ws = null;
    let _wsReconnectTimer = null;
    const connectWs = () => {
      if (_ws) { try { _ws.onclose = null; _ws.close(); } catch {} }
      if (_wsReconnectTimer) { clearTimeout(_wsReconnectTimer); _wsReconnectTimer = null; }
      const ws = new WebSocket(wsUrl);
      _ws = ws;
      ws.onopen = () => { if (currentUserId) ws.send(JSON.stringify({ userId: currentUserId })); };
      ws.onmessage = async (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.event === "config-updated" && msg.userId === currentUserId) {
            const res = await window.xauto.apiGet("/api/state/app-config");
            if (res.ok) {
              appConfig = ensureAppConfigShape(res.data); appConfig._loaded = true; render(); updateLogsTabVisibility(); updateDebugTabVisibility(); populateDebugForm();
              // Refresh campaign modal chips if open
              const from = document.getElementById("campaignRatingFrom")?.value ?? "";
              const to = document.getElementById("campaignRatingTo")?.value ?? "";
              _campaignRefreshChips?.(from, to);
            }
          }
          if (msg.event === "balance-updated" && msg.userId === currentUserId) {
            updateBalanceBadge(msg.data?.balance ?? null);
          }
          if (msg.event === "new-release") {
            console.log("[update] Backend notified new release:", msg.data?.version);
            window.xauto.checkForUpdate?.();
          }
          if (msg.event === "campaign-ai-progress" && msg.userId === currentUserId) {
            const pct = msg.data?.pct ?? 0;
            if (window._campaignAiProgressCallback) window._campaignAiProgressCallback(pct);
          }
          if (msg.event === "campaign-ai-result" && msg.userId === currentUserId) {
            if (window._campaignAiResultHandler) window._campaignAiResultHandler(msg.data);
          }
          if (msg.event === "campaign-ai-error" && msg.userId === currentUserId) {
            if (window._campaignAiErrorHandler) window._campaignAiErrorHandler(msg.data);
          }
          if (msg.event === "activity-log" && msg.userId === currentUserId) {
            const d = msg.data;
            if (d && appConfig.showLiveLogsInClient) appendBotLog(d);
          }
        } catch { /* ignore */ }
      };
      ws.onclose = () => { _wsReconnectTimer = setTimeout(connectWs, 3000); };
      ws.onerror = () => ws.close();
    };
    connectWs();

    // Refresh button — reconnects socket and reloads balance
    const refreshBtn = document.getElementById("refreshBalanceBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", async () => {
      btnLoading(refreshBtn, true);
      connectWs();
      await loadBalance();
      btnLoading(refreshBtn, false);
    });
  } catch { /* ignore if WS unavailable */ }

  // Account dropdown toggle
  document.getElementById("accountDropdownBtn")?.addEventListener("click", toggleAccountPanel);
  // Close dropdown on outside click
  document.addEventListener("click", (e) => {
    const panel = document.getElementById("accountPanel");
    const dropdown = document.getElementById("accountDropdown");
    if (panel && dropdown && panel.style.display !== "none" && !dropdown.contains(e.target)) {
      panel.style.display = "none";
    }
  });

  // Stat tooltip positioning
  const statTip = document.getElementById("statTooltip");
  document.addEventListener("mouseover", (e) => {
    const el = e.target.closest?.(".stat-info, .bar-tip");
    if (!el || !statTip) return;
    const tip = el.getAttribute("data-tip");
    if (!tip) return;
    const rect = el.getBoundingClientRect();
    if (el.classList.contains("bar-tip")) {
      statTip.innerHTML = tip;
    } else {
      statTip.textContent = tip;
    }
    statTip.style.display = "block";
    statTip.style.top = (rect.top - statTip.offsetHeight - 6) + "px";
    statTip.style.left = (rect.left + rect.width / 2 - statTip.offsetWidth / 2) + "px";
  });
  document.addEventListener("mouseout", (e) => {
    const el = e.target.closest?.(".stat-info, .bar-tip");
    if (el && statTip) statTip.style.display = "none";
  });
}

// ── Campaigns & Personas ─────────────────────────────────────────────────────

let _personas = [];
let _campaigns = [];
let _editingPersonaId = null;
let _editingCampaignId = null;
let _campaignQuickAddPending = false;
let _campaignRefreshChips = null;
let _pendingAiConfig = null; // AI-generated config waiting to be saved // set by openCampaignModal to allow external refresh
let _campaignFlowSteps = { x: [], instagram: [] }; // per-platform flow state
let _activeFlowTab = "x";
let _expandedCampaignStats = null; // id of campaign whose stats panel is open
let _editChipSelections = {}; // campId → Set of selected edit IDs
const _verifiedFollowBell = new Set(); // handles already verified as followed + belled
const _campaignStatsCache = {}; // id → stats data

async function apiCall(method, path, body) {
  let res;
  if (method === "GET") res = await window.xauto.apiGet(path);
  else if (method === "PUT") res = await window.xauto.apiPut(path, body);
  else if (method === "POST") res = await window.xauto.apiPost(path, body);
  else if (method === "DELETE") res = await window.xauto.apiDelete(path, body);
  if (!res.ok) throw new Error(res.data?.error ?? res.error ?? `${method} ${path} failed`);
  return res.data;
}

async function loadPersonas() {
  try {
    _personas = await apiCall("GET", "/api/personas");
    renderPersonas();
    // Refresh campaign modal persona dropdowns if modal is open
    const modalOpen = document.getElementById("campaignModal")?.style.display !== "none";
    if (modalOpen) {
      for (const selId of ["campaignXPersonaSelect", "campaignIGPersonaSelect"]) {
        const sel = document.getElementById(selId);
        if (!sel) continue;
        const cur = sel.value;
        const opts = '<option value="">— select —</option>' +
          _personas.map(p => `<option value="${escHtml(p._id)}"${cur === p._id ? " selected" : ""}>${escHtml(p.name)}</option>`).join("");
        // Keep AI pending option if present
        const aiOpt = sel.querySelector('option[value="__ai_pending__"]');
        sel.innerHTML = opts;
        if (aiOpt) { sel.appendChild(aiOpt); if (cur === "__ai_pending__") sel.value = "__ai_pending__"; }
        else sel.value = cur;
      }
    }
  } catch (e) {
    console.error("[campaigns] loadPersonas error:", e.message);
  }
}

async function loadCampaigns() {
  const cl = document.getElementById("campaignsList");
  const pl = document.getElementById("personasList");
  if (cl && !_campaigns.length) cl.innerHTML = skeletonCard() + skeletonCard();
  if (pl && !_personas.length) pl.innerHTML = skeletonCard();
  try {
    [_personas, _campaigns] = await Promise.all([
      apiCall("GET", "/api/personas"),
      apiCall("GET", "/api/campaigns"),
    ]);
    renderCampaigns();
  } catch (e) {
    console.error("[campaigns] loadCampaigns error:", e.message);
  }
}

function renderPersonas() {
  const container = document.getElementById("personasList");
  const empty = document.getElementById("personasEmpty");
  if (!container) return;
  if (!_personas.length) {
    container.innerHTML = "";
    if (empty) empty.style.display = "";
    return;
  }
  if (empty) empty.style.display = "none";
  const wordCount = (t) => t.split(/\s+/).filter(Boolean).length;
  container.innerHTML = _personas.map(p => {
    const preview = p.text.split("\n").slice(0, 3).join("\n");
    const isLong = p.text.length > 200;
    const wc = wordCount(p.text);
    return `
    <div class="persona-card" style="background:var(--panel-grad);border:1px solid var(--border);border-radius:12px;overflow:hidden;transition:border-color .2s,box-shadow .2s;"
      onmouseenter="this.style.borderColor='rgba(37,99,235,.35)';this.style.boxShadow='0 4px 20px rgba(37,99,235,.08)'"
      onmouseleave="this.style.borderColor='var(--border)';this.style.boxShadow='none'">
      <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid var(--border);">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,#2563eb,#3b82f6);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#fff;">${escHtml(p.name.charAt(0).toUpperCase())}</div>
          <div>
            <div style="font-weight:600;font-size:13px;">${escHtml(p.name)}</div>
            <div style="font-size:10px;color:var(--muted,#666);margin-top:1px;">${wc} words · ${p.text.length} chars</div>
          </div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn" style="font-size:11px;padding:4px 10px;background:rgba(37,99,235,.1);border:1px solid rgba(37,99,235,.25);color:var(--primary,#2563eb);" onclick="openPersonaModal('${escHtml(p._id)}')">Edit</button>
          <button class="btn" style="font-size:11px;padding:4px 10px;background:rgba(248,113,113,.06);border:1px solid rgba(248,113,113,.15);color:rgba(248,113,113,.7);" onclick="deletePersona('${escHtml(p._id)}','${escHtml(p.name)}')">Delete</button>
        </div>
      </div>
      <div style="padding:12px 16px;">
        <div id="persona_text_${escHtml(p._id)}" class="persona-preview" style="font-size:12px;color:var(--muted);word-break:break-word;line-height:1.6;max-height:80px;overflow:hidden;position:relative;">
          ${renderMarkdownHtml(isLong ? preview : p.text)}${isLong ? `<div style="position:absolute;bottom:0;left:0;right:0;height:30px;background:linear-gradient(transparent,var(--panel));"></div>` : ""}
        </div>
        ${isLong ? `<button data-persona-id="${escHtml(p._id)}" data-expanded="0" onclick="togglePersonaPreview(this)" style="background:none;border:none;color:var(--primary,#2563eb);cursor:pointer;font-size:11px;padding:6px 0 0;font-weight:500;">↓ Show more</button>` : ""}
      </div>
    </div>`;
  }).join("");
}

function togglePersonaPreview(btn) {
  const id = btn.dataset.personaId;
  const el = document.getElementById("persona_text_" + id);
  if (!el) return;
  const persona = _personas.find(p => p._id === id);
  if (!persona) return;
  const expanded = btn.dataset.expanded === "1";
  if (expanded) {
    const preview = persona.text.split("\n").slice(0, 3).join("\n");
    el.style.maxHeight = "80px";
    el.innerHTML = renderMarkdownHtml(preview) + '<div style="position:absolute;bottom:0;left:0;right:0;height:30px;background:linear-gradient(transparent,var(--panel));"></div>';
    btn.textContent = "↓ Show more";
    btn.dataset.expanded = "0";
  } else {
    el.style.maxHeight = "none";
    el.innerHTML = renderMarkdownHtml(persona.text);
    btn.textContent = "↑ Show less";
    btn.dataset.expanded = "1";
  }
}

function renderCampaigns() {
  const container = document.getElementById("campaignsList");
  const empty = document.getElementById("campaignsEmpty");
  if (!container) return;
  const personaMap = Object.fromEntries(_personas.map(p => [p._id, p.name]));
  if (!_campaigns.length) {
    container.innerHTML = "";
    if (empty) empty.style.display = "";
    return;
  }
  if (empty) empty.style.display = "none";
  container.innerHTML = _campaigns.map(c => {
    const isActive = c.status === "active";
    const isPaused = c.status === "paused";
    const statusDot = isActive ? "#3b82f6" : isPaused ? "#f59e0b" : "#555";
    const statusLabel = isActive ? "Selected" : isPaused ? "Paused" : "Draft";
    const borderGlow = isActive ? "rgba(59,130,246,.2)" : "var(--border,#1a1f35)";

    const xPersona = personaMap[c.xPersonaId ?? c.personaId] ?? null;
    const igPersona = personaMap[c.instagramPersonaId ?? c.personaId] ?? null;

    // Info pills
    const pills = [];
    if (xPersona) pills.push(`<span class="cmp-pill"><span class="cmp-pill-icon"><svg width="10" height="10" style="vertical-align:-1px"><use href="#icon-x"/></svg></span>${escHtml(xPersona)}</span>`);
    if (igPersona) pills.push(`<span class="cmp-pill"><span class="cmp-pill-icon" style="color:#E1306C;"><svg width="10" height="10" style="vertical-align:-1px"><use href="#icon-instagram"/></svg></span>${escHtml(igPersona)}</span>`);
    if (c.xAccounts?.length) pills.push(`<span class="cmp-pill">${c.xAccounts.length} X account${c.xAccounts.length > 1 ? "s" : ""}</span>`);
    if (c.instagramAccounts?.length) pills.push(`<span class="cmp-pill">${c.instagramAccounts.length} IG account${c.instagramAccounts.length > 1 ? "s" : ""}</span>`);
    if (c.xKeywords?.length) pills.push(`<span class="cmp-pill">${c.xKeywords.length} X keyword${c.xKeywords.length > 1 ? "s" : ""}</span>`);
    if (c.instagramKeywords?.length) pills.push(`<span class="cmp-pill">${c.instagramKeywords.length} IG keyword${c.instagramKeywords.length > 1 ? "s" : ""}</span>`);

    const statsOpen = _expandedCampaignStats === c._id;
    const stats = _campaignStatsCache[c._id];
    const statsHtml = statsOpen ? renderCampaignStatsHtml(c._id, stats) : "";

    return `
      <div class="campaign-card" style="border-color:${borderGlow};">
        <div class="campaign-card-header">
          <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
            <div style="width:8px;height:8px;border-radius:50%;background:${statusDot};flex-shrink:0;" title="${statusLabel}"></div>
            <div style="font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(c.name)}</div>
            <span class="campaign-status-label" style="color:${statusDot};">${statusLabel}</span>
          </div>
          <div class="campaign-card-actions">
            ${!isActive ? `<button class="btn" style="font-size:10px;padding:3px 10px;" onclick="setCampaignStatus('${escHtml(c._id)}','active')">Select</button>` : ""}
            ${isActive ? `<button class="btn" style="font-size:10px;padding:3px 10px;" onclick="setCampaignStatus('${escHtml(c._id)}','paused')">Deselect</button>` : ""}
            <button class="btn" style="font-size:10px;padding:3px 10px;" onclick="toggleCampaignStats('${escHtml(c._id)}')">${statsOpen ? "Hide" : "Stats"}</button>
            <button class="btn" style="font-size:10px;padding:3px 10px;" onclick="openCampaignModal('${escHtml(c._id)}')">Edit</button>
            <button class="btn danger" style="font-size:10px;padding:3px 10px;" onclick="deleteCampaign('${escHtml(c._id)}','${escHtml(c.name)}')">Delete</button>
          </div>
        </div>
        ${c.goal ? `<div class="campaign-goal">${escHtml(c.goal.length > 120 ? c.goal.slice(0, 120) + "..." : c.goal)}</div>` : ""}
        ${pills.length ? `<div class="campaign-pills">${pills.join("")}</div>` : ""}
        ${statsHtml ? `<div style="padding:0 16px 12px;">${statsHtml}</div>` : ""}
      </div>
    `;
  }).join("");

  // Draw line charts for expanded campaign stats
  requestAnimationFrame(() => drawAllCampaignCharts());
}

function drawAllCampaignCharts() {
  document.querySelectorAll("canvas[id^='chart_']").forEach(canvas => {
    const chartId = canvas.id;
    const id = chartId.replace("chart_", "");
    const stats = _campaignStatsCache[id];
    if (!stats) return;
    // Read which series are enabled from checkboxes
    const hidden = new Set();
    document.querySelectorAll(`.chart-toggle[data-chart-id="${chartId}"]`).forEach(cb => {
      if (!cb.checked) hidden.add(cb.dataset.series);
    });
    drawCampaignLineChart(canvas, stats, hidden);
  });
  // Attach toggle listeners
  document.querySelectorAll(".chart-toggle").forEach(cb => {
    if (cb._chartBound) return;
    cb._chartBound = true;
    cb.addEventListener("change", () => drawAllCampaignCharts());
  });
}

function drawCampaignLineChart(canvas, s, hidden = new Set()) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
  const W = rect.width, H = rect.height;
  const pad = { top: 10, right: 10, bottom: 20, left: 5 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const days7 = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const byDayEng = s.byDayEngagement ?? {};

  const series = [
    { key: "xComments", color: document.documentElement.classList.contains("light") ? "rgba(0,0,0,0.35)" : "rgba(255,255,255,0.4)", label: "X comments", data: days7.map(d => byDayEng[d]?.xComments ?? 0) },
    { key: "igComments", color: document.documentElement.classList.contains("light") ? "rgba(0,0,0,0.2)" : "rgba(255,255,255,0.2)", label: "IG comments", data: days7.map(d => byDayEng[d]?.igComments ?? 0) },
    { key: "xViews", color: "#60a5fa", label: "X views", data: days7.map(d => byDayEng[d]?.xViews ?? 0) },
    { key: "igLikes", color: "#f472b6", label: "IG likes", data: days7.map(d => byDayEng[d]?.igLikes ?? 0) },
    { key: "xLikes", color: "#34d399", label: "X likes", data: days7.map(d => byDayEng[d]?.xLikes ?? 0) },
    { key: "xReplies", color: "#fbbf24", label: "X replies", data: days7.map(d => byDayEng[d]?.xReplies ?? 0) },
    { key: "igReplies", color: "#c084fc", label: "IG replies", data: days7.map(d => byDayEng[d]?.igReplies ?? 0) },
  ];

  // Each series gets its own max so they all scale independently (0-100% of their own range)
  series.forEach(s => { s.max = Math.max(1, ...s.data); });

  // Grid lines
  const _isLight = document.documentElement.classList.contains("light");
  ctx.strokeStyle = _isLight ? "rgba(0,0,0,0.06)" : "rgba(255,255,255,0.04)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.top + plotH - (i / 4) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(W - pad.right, y);
    ctx.stroke();
  }

  // X-axis labels
  ctx.fillStyle = _isLight ? "rgba(0,0,0,0.4)" : "rgba(255,255,255,0.3)";
  ctx.font = "9px system-ui, sans-serif";
  ctx.textAlign = "center";
  days7.forEach((d, i) => {
    const x = pad.left + (i / 6) * plotW;
    ctx.fillText(d.slice(5), x, H - 4);
  });

  // Draw lines — each normalized to its own max, skip hidden
  series.forEach(s => {
    if (hidden.has(s.key)) return;
    if (s.data.every(v => v === 0)) return;
    ctx.beginPath();
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.key === "xViews" || s.key === "igLikes" ? 2.5 : 1.5;
    ctx.lineJoin = "round";
    s.data.forEach((v, i) => {
      const x = pad.left + (i / 6) * plotW;
      const y = pad.top + plotH - (v / s.max) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Dots on data points
    s.data.forEach((v, i) => {
      if (v === 0) return;
      const x = pad.left + (i / 6) * plotW;
      const y = pad.top + plotH - (v / s.max) * plotH;
      ctx.beginPath();
      ctx.arc(x, y, (s.key === "xViews" || s.key === "igLikes") ? 3 : 2, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
    });
  });

  // Hover tooltip
  const fmtNum = n => n >= 1000 ? (n / 1000).toFixed(1) + "K" : String(n);
  canvas.onmousemove = (e) => {
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const idx = Math.round(((mx - pad.left) / plotW) * 6);
    if (idx < 0 || idx > 6) { hideChartTooltip(); return; }
    const day = days7[idx];
    const eng = byDayEng[day] ?? {};
    const xCmt = eng.xComments ?? 0;
    const igCmt = eng.igComments ?? 0;
    const x = r.left + pad.left + (idx / 6) * plotW;
    const y = r.top + pad.top;

    const statItem = (color, label, value) => `<div style="display:flex;align-items:center;gap:6px;"><span style="width:6px;height:6px;border-radius:50%;background:${color};flex-shrink:0;"></span><span style="color:var(--muted);flex:1;">${label}</span><span style="font-weight:600;">${value}</span></div>`;

    let html = `<div style="font-size:12px;font-weight:600;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid var(--border);">${day.slice(5)}</div>`;
    const hasX = xCmt || eng.xViews || eng.xLikes || eng.xReplies || eng.xReposts;
    const hasIG = igCmt || eng.igLikes || eng.igReplies;
    if (hasX) {
      html += `<div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin-bottom:4px;">X / Twitter</div>`;
      html += `<div style="display:flex;flex-direction:column;gap:2px;margin-bottom:${hasIG ? "10" : "0"}px;">`;
      html += statItem("#60a5fa", "Views", fmtNum(eng.xViews ?? 0));
      html += statItem("#34d399", "Likes", eng.xLikes ?? 0);
      html += statItem("#fbbf24", "Replies", eng.xReplies ?? 0);
      if (eng.xReposts) html += statItem("var(--muted)", "Retweets", eng.xReposts);
      html += statItem(document.documentElement.classList.contains("light") ? "rgba(0,0,0,.3)" : "rgba(255,255,255,.3)", "Comments", xCmt);
      html += `</div>`;
    }
    if (hasIG) {
      html += `<div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin-bottom:4px;">Instagram</div>`;
      html += `<div style="display:flex;flex-direction:column;gap:2px;">`;
      html += statItem("#f472b6", "Likes", eng.igLikes ?? 0);
      html += statItem("#c084fc", "Replies", eng.igReplies ?? 0);
      html += statItem(document.documentElement.classList.contains("light") ? "rgba(0,0,0,.2)" : "rgba(255,255,255,.2)", "Comments", igCmt);
      html += `</div>`;
    }
    showChartTooltip(x, y, html);

    // Draw vertical hover line — pass hidden set to preserve filter
    const hoverHidden = new Set();
    document.querySelectorAll(`.chart-toggle[data-chart-id="${canvas.id}"]`).forEach(cb => {
      if (!cb.checked) hoverHidden.add(cb.dataset.series);
    });
    drawCampaignLineChart(canvas, s, hoverHidden);
    ctx.strokeStyle = document.documentElement.classList.contains("light") ? "rgba(0,0,0,0.15)" : "rgba(255,255,255,0.15)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(pad.left + (idx / 6) * plotW, pad.top);
    ctx.lineTo(pad.left + (idx / 6) * plotW, pad.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  canvas.onmouseleave = () => hideChartTooltip();
}

function showChartTooltip(x, y, html) {
  const tip = document.getElementById("statTooltip");
  if (!tip) return;
  tip.innerHTML = html;
  tip.style.display = "block";
  tip.style.left = (x - tip.offsetWidth / 2) + "px";
  tip.style.top = (y - tip.offsetHeight - 8) + "px";
}
function hideChartTooltip() {
  const tip = document.getElementById("statTooltip");
  if (tip) tip.style.display = "none";
}

async function loadTrendingDisplay() {
  const el = document.getElementById("trendingDisplay");
  if (!el) return;
  try {
    const res = await window.xauto.apiGet("/api/state/trending-latest");
    const snap = res.data ?? res;
    if (!snap || !snap.trends?.length) {
      el.innerHTML = `<span style="font-size:11px;color:var(--muted,#555);">No trending data yet</span>`;
      return;
    }
    const age = Date.now() - new Date(snap.scrapedAt).getTime();
    const ageStr = age < 3600000 ? `${Math.round(age / 60000)}min ago` : `${Math.round(age / 3600000)}h ago`;
    el.innerHTML = `
      <div style="font-size:10px;color:var(--muted,#666);margin-bottom:4px;">Last scraped: ${ageStr} · ${snap.trends.length} topics</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;max-height:120px;overflow-y:auto;">
        ${snap.trends.map(t =>
          `<span style="font-size:10px;padding:2px 8px;border-radius:12px;background:rgba(37,99,235,.08);border:1px solid rgba(37,99,235,.15);color:var(--primary,#2563eb);">
            <span style="font-weight:600;color:var(--muted,#666);margin-right:2px;">#${t.position}</span>${escHtml(t.term)}
          </span>`
        ).join("")}
      </div>`;
  } catch {
    el.innerHTML = `<span style="font-size:11px;color:var(--muted,#555);">Failed to load trending</span>`;
  }
}

async function ensureFreshTrending() {
  try {
    const res = await window.xauto.apiGet("/api/state/trending-latest");
    const snap = res.data ?? res;
    if (snap?.trends?.length) {
      const ageMs = Date.now() - new Date(snap.scrapedAt).getTime();
      if (ageMs < 24 * 60 * 60 * 1000) return; // fresh enough
    }
    // No fresh trending — scrape now
    showToast("Scraping X trending first...", 5000);
    await window.xauto.scrapeTrending();
  } catch { /* non-critical */ }
}

async function refreshTrending(btn) {
  btnLoading(btn, true);
  try {
    const res = await window.xauto.scrapeTrending();
    if (res.ok) {
      showToast(`Scraped ${res.count ?? 0} trending topics`);
      await loadTrendingDisplay();
    } else {
      showToast(res.error ?? "Failed");
    }
  } catch (e) {
    showToast(e.message ?? "Failed");
  } finally {
    btnLoading(btn, false);
  }
}

async function refreshFollowers(btn, campaignId) {
  btnLoading(btn, true);
  try {
    const res = await window.xauto.refreshFollowers(campaignId);
    if (res.ok) {
      const parts = [];
      if (res.x != null) parts.push(`X: ${res.x}`);
      if (res.instagram != null) parts.push(`IG: ${res.instagram}`);
      showToast(parts.length ? parts.join(", ") : "No counts found");
      await refreshCampaignStats(campaignId);
    } else {
      showToast(res.error ?? "Failed");
    }
  } catch (e) {
    showToast(e.message ?? "Failed");
  } finally {
    btnLoading(btn, false);
  }
}

async function backfillPostAuthors(btn) {
  btnLoading(btn, true);
  try {
    const res = await window.xauto.backfillPostAuthors();
    if (res.ok) {
      showToast(`Backfilled ${res.filled ?? 0} post authors`);
    } else {
      showToast(res.error ?? "Backfill failed");
    }
  } catch (e) {
    showToast(e.message ?? "Backfill failed");
  } finally {
    btnLoading(btn, false);
  }
}

async function refetchCommentEngagement(btn, postId) {
  btnLoading(btn, true);
  try {
    const res = await window.xauto.refetchEngagement(postId);
    if (res.ok) {
      showToast("Engagement refetched");
      await renderActivity();
    } else {
      showToast(`Error: ${res.error}`);
    }
  } catch (e) {
    showToast(`Error: ${e.message}`);
  }
  btnLoading(btn, false);
}

const _cmtState = {}; // { [campaignId]: { page, sort, platform, pages, total } }

async function loadCampaignComments(campaignId, opts = {}) {
  const state = _cmtState[campaignId] ?? { page: 1, sort: "engagement", platform: "all", pages: 1, total: 0 };
  if (opts.sort !== undefined) { state.sort = opts.sort; state.page = 1; }
  if (opts.platform !== undefined) { state.platform = opts.platform; state.page = 1; }
  if (opts.page !== undefined) state.page = opts.page;
  _cmtState[campaignId] = state;

  const list = document.getElementById("cmtList_" + campaignId);
  const info = document.getElementById("cmtInfo_" + campaignId);
  if (!list) return;

  // Get edit filter if active
  const chipContainer = document.getElementById("editChips_" + campaignId);
  let editParam = "";
  if (chipContainer) {
    const selected = Array.from(chipContainer.querySelectorAll(".edit-chip.selected")).map(el => el.dataset.editId).filter(Boolean);
    if (selected.length) editParam = `&editIds=${selected.join(",")}`;
  }

  list.innerHTML = skeletonCard() + skeletonCard();
  try {
    const url = `/api/campaigns/${encodeURIComponent(campaignId)}/comments?page=${state.page}&limit=20&sort=${state.sort}&platform=${state.platform}${editParam}`;
    const res = await apiCall("GET", url);
    state.pages = res.pages ?? 1;
    state.total = res.total ?? 0;
    _cmtState[campaignId] = state;

    if (!res.comments?.length) {
      list.innerHTML = '<div style="padding:12px;text-align:center;color:var(--muted);font-size:12px;">No comments found</div>';
    } else {
      list.innerHTML = res.comments.map(r => window._renderCommentCard?.(r) ?? "").join("");
    }

    // Update pagination info
    if (info) {
      info.innerHTML = state.pages > 1 ? `<div class="cs-pagination">
        <button class="cs-page-btn" ${state.page <= 1 ? "disabled" : ""} onclick="loadCampaignComments('${escHtml(campaignId)}',{page:${state.page - 1}})"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg></button>
        <span class="cs-page-label">${state.page} / ${state.pages}</span>
        <button class="cs-page-btn" ${state.page >= state.pages ? "disabled" : ""} onclick="loadCampaignComments('${escHtml(campaignId)}',{page:${state.page + 1}})"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18l6-6-6-6"/></svg></button>
        <span class="cs-page-total">${state.total} comments</span>
      </div>` : `<span style="font-size:10px;color:var(--muted);">${state.total} comments</span>`;
    }
  } catch (e) {
    list.innerHTML = `<div style="padding:12px;color:var(--danger);font-size:12px;">Error: ${escHtml(e.message)}</div>`;
  }
}

function sortCampaignComments(selectEl, campaignId) {
  loadCampaignComments(campaignId, { sort: selectEl.value });
}

function filterCampaignComments(btn, platform, campaignId) {
  const details = btn.closest("details");
  if (!details) return;
  details.querySelectorAll(".cmt-filter-btn").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  loadCampaignComments(campaignId, { platform });
}

function searchCampaignComments(input) {
  const details = input.closest("details");
  if (!details) return;
  const q = input.value.trim().toLowerCase();
  details.querySelectorAll("[data-cmt-platform]").forEach(row => {
    if (!q) { row.style.display = ""; return; }
    const text = row.textContent?.toLowerCase() ?? "";
    row.style.display = text.includes(q) ? "" : "none";
  });
}

async function refreshCampaignStats(id, btn) {
  if (btn) btnLoading(btn, true);
  try {
    const stats = await apiCall("GET", `/api/campaigns/${encodeURIComponent(id)}/stats`);
    _campaignStatsCache[id] = stats;
    renderCampaigns();
    showToast("Stats refreshed");
  } catch (e) {
    showToast(`Error: ${e.message}`);
  }
  if (btn) btnLoading(btn, false);
}

async function toggleEditChip(btn) {
  btn.classList.toggle("selected");
  const isSelected = btn.classList.contains("selected");
  btn.style.background = isSelected ? "rgba(37,99,235,.15)" : "transparent";
  btn.style.color = isSelected ? "var(--primary,#2563eb)" : "var(--muted)";
  btn.style.borderColor = isSelected ? "rgba(37,99,235,.4)" : "var(--border)";

  const campId = btn.dataset.campaignId;
  const container = document.getElementById("editChips_" + campId);
  if (!container) return;

  const selectedIds = Array.from(container.querySelectorAll(".edit-chip.selected"))
    .map(el => el.dataset.editId)
    .filter(Boolean);

  // Save selection state so renderCampaigns preserves it
  if (!_editChipSelections) _editChipSelections = {};
  _editChipSelections[campId] = new Set(selectedIds);

  // Refetch stats with edit filter
  try {
    const params = selectedIds.length ? `?editIds=${selectedIds.join(",")}` : "";
    const stats = await apiCall("GET", `/api/campaigns/${encodeURIComponent(campId)}/stats${params}`);
    _campaignStatsCache[campId] = stats;
    renderCampaigns();
  } catch (e) {
    showToast(`Error: ${e.message}`);
  }
}

async function resetCampaignEngagement(id) {
  if (!confirm("Reset all engagement checks for this campaign? They will be re-checked on the next engagement session.")) return;
  try {
    const res = await apiCall("POST", `/api/campaigns/${encodeURIComponent(id)}/reset-engagement`);
    showToast(`Reset: ${res.deleted} deleted, ${res.scheduled} rescheduled`);
    delete _campaignStatsCache[id];
    // Reload stats
    const stats = await apiCall("GET", `/api/campaigns/${encodeURIComponent(id)}/stats`);
    _campaignStatsCache[id] = stats;
    renderCampaigns();
  } catch (e) {
    showToast(`Error: ${e.message}`);
  }
}

async function toggleCampaignStats(id) {
  if (_expandedCampaignStats === id) {
    _expandedCampaignStats = null;
    renderCampaigns();
    return;
  }
  _expandedCampaignStats = id;
  renderCampaigns(); // show loading state
  try {
    const stats = await apiCall("GET", `/api/campaigns/${encodeURIComponent(id)}/stats`);
    _campaignStatsCache[id] = stats;
    renderCampaigns();
  } catch (e) {
    _campaignStatsCache[id] = { error: e.message };
    renderCampaigns();
  }
}

function buildCommentEngagementInline(eng, platform) {
  const isX = platform === "x";
  const parseMins = (s) => { const m = s.match(/^(\d+)(m|h|d)$/); if (!m) return 9999; return m[2] === "m" ? +m[1] : m[2] === "h" ? +m[1] * 60 : +m[1] * 1440; };
  const intervals = eng ? Object.keys(eng).sort((a, b) => parseMins(a) - parseMins(b)) : [];
  if (!intervals.length) return "";
  return intervals.map(t => {
    const e = eng[t];
    if (!e) return `<span style="font-size:10px;color:var(--muted,#888);">${escHtml(t)}: pending</span>`;
    const commentFound = e.commentFound;
    if (!commentFound) return `<span style="font-size:10px;color:var(--muted,#888);"><b>${escHtml(t)}</b> <span style="color:#e55;">not found</span></span>`;
    const parts = [`<span class="stat-info" data-tip="Likes" style="cursor:help;">♥${e.commentLikes}</span>`];
    if (isX && e.commentReposts) parts.push(`<span class="stat-info" data-tip="Retweets" style="cursor:help;">↺${e.commentReposts}</span>`);
    if (e.commentReplies) parts.push(`<span class="stat-info" data-tip="Replies" style="cursor:help;">💬${e.commentReplies}</span>`);
    if (isX && e.commentViews) parts.push(`<span class="stat-info" data-tip="Views" style="cursor:help;">👁${e.commentViews}</span>`);
    return `<span style="font-size:10px;color:var(--muted,#888);"><b style="color:var(--text,#fff);">${escHtml(t)}</b> ${parts.join(" ")}</span>`;
  }).join("&nbsp;&nbsp;");
}

function _statBox(value, label, tooltip) {
  return `<div class="cs-stat">
    <div class="cs-stat-value">${value}</div>
    <div class="cs-stat-label">${label}<span class="stat-info" data-tip="${escHtml(tooltip)}" style="cursor:help;margin-left:3px;display:inline-flex;"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="vertical-align:-1px;"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></span></div>
  </div>`;
}

function buildPlatformTotalsHtml(byPlatformTotals) {
  if (!byPlatformTotals || !Object.keys(byPlatformTotals).length) return "";
  return `<div class="cs-platforms">${Object.entries(byPlatformTotals).map(([plat, t]) => {
    const isX = plat === "x";
    const icon = isX ? '<svg width="12" height="12"><use href="#icon-x"/></svg>' : '<svg width="12" height="12"><use href="#icon-instagram"/></svg>';
    const stats = [
      _statBox(t.comments, "comments", "Total comments posted"),
      _statBox(t.commentLikes, "likes", "Total likes received"),
      isX ? _statBox(t.commentReposts, "retweets", "Total retweets") : "",
      _statBox(t.commentReplies ?? 0, "replies", "Total replies received"),
      isX ? _statBox(t.commentViews ?? 0, "views", "Total views") : "",
    ].filter(Boolean).join("");
    return `<div class="cs-platform-card">
      <div class="cs-platform-header">${icon} ${escHtml(plat === "x" ? "X / Twitter" : "Instagram")}</div>
      <div class="cs-stat-row">${stats}</div>
    </div>`;
  }).join("")}</div>`;
}

function buildEngagementAvgHtml(engagement, pending) {
  if (!engagement) return "";
  const rows = Object.keys(engagement).filter(t => engagement[t]).map(t => {
    const e = engagement[t];
    return `<tr>
      <td style="padding:3px 10px 3px 0;color:var(--muted,#888);">${escHtml(t)}</td>
      <td style="padding:3px 10px 3px 0;">${e.checks}</td>
      <td style="padding:3px 10px 3px 0;">${e.commentFoundPct}%</td>
      <td style="padding:3px 10px 3px 0;">${e.avgCommentLikes}</td>
      <td style="padding:3px 10px 3px 0;">${e.avgCommentReplies ?? 0}</td>
      <td style="padding:3px 0;">${e.avgCommentViews ?? 0}</td>
    </tr>`;
  }).join("");
  if (!rows && !pending) return "";
  return `<div style="margin-bottom:10px;">
    <div style="font-size:11px;color:var(--muted,#888);margin-bottom:4px;">Avg engagement by interval${pending ? ` — ${pending} pending` : ""}</div>
    ${rows ? `<table style="border-collapse:collapse;font-size:12px;">
      <tr style="color:var(--muted,#888);font-size:11px;">
        <th style="padding:2px 10px 2px 0;font-weight:normal;text-align:left;">Interval</th>
        <th style="padding:2px 10px 2px 0;font-weight:normal;text-align:left;">Checks</th>
        <th style="padding:2px 10px 2px 0;font-weight:normal;text-align:left;">Found</th>
        <th style="padding:2px 10px 2px 0;font-weight:normal;text-align:left;">Avg likes</th>
        <th style="padding:2px 10px 2px 0;font-weight:normal;text-align:left;">Avg replies</th>
        <th style="padding:2px 0;font-weight:normal;text-align:left;">Avg views</th>
      </tr>
      ${rows}
    </table>` : `<span style="font-size:12px;color:var(--muted,#888);">No completed checks yet.</span>`}
  </div>`;
}

function renderCampaignStatsHtml(_id, stats) {
  if (!stats) return skeletonStats();
  if (stats.error) return `<div style="font-size:12px;color:#e55;padding:8px 0;">Error: ${escHtml(stats.error)}</div>`;

  const s = stats;
  const totalComments = s.total ?? 0;

  function buildRatedTable(entries, prefix, ratingLabel) {
    return Object.entries(entries).sort((a, b) => (b[1].rating ?? 0) - (a[1].rating ?? 0)).slice(0, 8).map(([k, v]) =>
      `<tr><td style="padding:2px 8px 2px 0;">${prefix}${escHtml(k)}</td><td style="padding:2px 8px 2px 0;">${v.count}</td><td style="padding:2px 0;color:var(--primary);" title="${ratingLabel}">${v.rating ?? 0}</td></tr>`
    ).join("");
  }
  const xAccounts = Object.fromEntries(Object.entries(s.byAccount ?? {}).filter(([, v]) => v.platform === "x"));
  const igAccounts = Object.fromEntries(Object.entries(s.byAccount ?? {}).filter(([, v]) => v.platform === "instagram"));
  const xKeywords = Object.fromEntries(Object.entries(s.byKeyword ?? {}).filter(([, v]) => v.platform === "x"));
  const igKeywords = Object.fromEntries(Object.entries(s.byKeyword ?? {}).filter(([, v]) => v.platform === "instagram"));
  const xAcctRows = buildRatedTable(xAccounts, "@", "avg views");
  const igAcctRows = buildRatedTable(igAccounts, "@", "avg likes");
  const xKwRows = buildRatedTable(xKeywords, "", "avg views");
  const igKwRows = buildRatedTable(igKeywords, "", "avg likes");

  // Last 7 days — line graph: X impressions, IG likes, comments
  const today = new Date().toISOString().slice(0, 10);
  const days7 = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const byDay = s.byDay ?? {};
  const byDayEng = s.byDayEngagement ?? {};
  const fmtNum = n => n >= 1000 ? (n / 1000).toFixed(1) + "K" : String(n);

  const chartData = days7.map(d => ({
    label: d.slice(5),
    comments: byDay[d] ?? 0,
    xViews: byDayEng[d]?.xViews ?? 0,
    igLikes: byDayEng[d]?.igLikes ?? 0,
    xComments: byDayEng[d]?.xComments ?? 0,
    igComments: byDayEng[d]?.igComments ?? 0,
    xLikes: byDayEng[d]?.xLikes ?? 0,
    xReplies: byDayEng[d]?.xReplies ?? 0,
    xReposts: byDayEng[d]?.xReposts ?? 0,
    igReplies: byDayEng[d]?.igReplies ?? 0,
  }));

  const chartId = `chart_${_id}`;
  const seriesDefs = [
    { key: "xComments", color: document.documentElement.classList.contains("light") ? "rgba(0,0,0,0.35)" : "rgba(255,255,255,0.4)", label: "X comments" },
    { key: "igComments", color: document.documentElement.classList.contains("light") ? "rgba(0,0,0,0.2)" : "rgba(255,255,255,0.2)", label: "IG comments" },
    { key: "xViews", color: "#60a5fa", label: "X views" },
    { key: "igLikes", color: "#f472b6", label: "IG likes" },
    { key: "xLikes", color: "#34d399", label: "X likes" },
    { key: "xReplies", color: "#fbbf24", label: "X replies" },
    { key: "igReplies", color: "#c084fc", label: "IG replies" },
  ];
  const chartLegend = `<div style="display:flex;gap:8px;flex-wrap:wrap;font-size:10px;color:var(--muted,#999);">
    ${seriesDefs.map(s => `<label style="cursor:pointer;display:flex;align-items:center;gap:3px;">
      <input type="checkbox" checked class="chart-toggle" data-chart-id="${escHtml(chartId)}" data-series="${escHtml(s.key)}" style="accent-color:${s.color};width:12px;height:12px;" />
      <span style="display:inline-block;width:10px;height:2px;background:${s.color};border-radius:1px;"></span>${s.label}
    </label>`).join("")}
  </div>`;

  // Per-comment rows with inline engagement — sorted by platform metric
  const getBestEngagement = (r) => {
    const vals = Object.values(r.engagement ?? {}).filter(v => v && v.commentFound);
    if (!vals.length) return 0;
    if (r.platform === "x") {
      return Math.max(...vals.map(v => v.commentViews ?? 0));
    }
    return Math.max(...vals.map(v => v.commentLikes ?? 0));
  };
  const platforms = Object.keys(s.byPlatform ?? {}).filter(p => p !== "unknown");

  // Build comment card HTML
  function renderCommentCard(r) {
    const engHtml = buildCommentEngagementInline(r.engagement, r.platform);
    const bestEng = getBestEngagement(r);
    const platIcon = r.platform === "x"
      ? '<svg width="10" height="10"><use href="#icon-x"/></svg>'
      : r.platform === "instagram"
      ? '<svg width="10" height="10"><use href="#icon-instagram"/></svg>'
      : '';
    const target = r.accountHandle ? `@${escHtml(r.accountHandle)}` : r.searchTerm ? `"${escHtml(r.searchTerm)}"` : '';
    const author = r.postAuthor && r.source === "search" ? ` → @${escHtml(r.postAuthor)}` : '';

    return `<div data-cmt-platform="${escHtml(r.platform ?? "unknown")}" class="cs-comment-card">
      <div class="cs-comment-header">
        <div class="cs-comment-meta">
          <span class="cs-comment-platform">${platIcon}</span>
          <span class="cs-comment-date">${escHtml(r.commentedAt?.slice(0, 10) ?? "")}</span>
          ${target ? `<span class="cs-comment-target">${target}${author}</span>` : ""}
          ${r.source ? `<span class="cs-comment-source">${escHtml(r.source)}</span>` : ""}
        </div>
        ${bestEng ? `<span class="cs-comment-best">${r.platform === "x" ? fmtNum(bestEng) + " views" : bestEng + " likes"}</span>` : ""}
      </div>
      ${r.commentText ? `<div class="cs-comment-text">${escHtml(r.commentText.slice(0, 250))}${r.commentText.length > 250 ? "…" : ""}</div>` : ""}
      <div class="cs-comment-footer">
        <div class="cs-comment-eng">${engHtml || '<span style="color:var(--muted);font-size:10px;">No engagement data</span>'}</div>
        <div class="cs-comment-actions">
          ${r.postUrl ? `<button onclick="navigator.clipboard.writeText('${escHtml(r.postUrl)}').then(()=>showToast('Link copied'))" class="cs-comment-link-btn" title="${escHtml(r.postUrl)}"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></button>` : ""}
          ${r.postId ? `<button onclick="refetchCommentEngagement(this,'${escHtml(r.postId)}')" class="cs-comment-link-btn" title="Refetch engagement"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21.5 2v6h-6"/><path d="M2.5 22v-6h6"/><path d="M3.34 14A9 9 0 0 0 20.66 10"/><path d="M20.66 10A9 9 0 0 0 3.34 14"/></svg></button>` : ""}
        </div>
      </div>
    </div>`;
  }

  window._renderCommentCard = renderCommentCard;

  // Platform filter tabs (segmented control style)
  const filterTabs = platforms.length > 1
    ? `<div class="cs-filter-tabs">
        <button onclick="filterCampaignComments(this,'all','${escHtml(_id)}')" class="cmt-filter-btn active">All</button>
        ${platforms.map(p =>
          `<button onclick="filterCampaignComments(this,'${escHtml(p)}','${escHtml(_id)}')" class="cmt-filter-btn">${escHtml(p === "x" ? "X" : p === "instagram" ? "IG" : p)}</button>`
        ).join("")}
      </div>`
    : "";

  // Sort dropdown
  const sortSelect = `<select class="cs-sort-select" onchange="sortCampaignComments(this,'${escHtml(_id)}')">
    <option value="engagement" selected>Best engagement</option>
    <option value="newest">Newest first</option>
    <option value="oldest">Oldest first</option>
    <option value="likes">Most likes</option>
    <option value="views">Most views</option>
  </select>`;

  // Follower cards
  const followerHtml = s.followerGrowth && Object.keys(s.followerGrowth).length
    ? Object.entries(s.followerGrowth).map(([plat, fg]) => {
        const icon = plat === "x" ? '<svg width="11" height="11"><use href="#icon-x"/></svg>' : '<svg width="11" height="11"><use href="#icon-instagram"/></svg>';
        const growthHtml = fg.growth > 0 ? ` <span style="font-size:12px;font-weight:600;color:var(--success);">+${fg.growth.toLocaleString()}</span>` : "";
        return `<div class="cs-follower-card">
          <div class="cs-follower-label">${icon} Followers</div>
          <div class="cs-follower-value">${fg.latest.toLocaleString()}${growthHtml}</div>
        </div>`;
      }).join("") : "";

  // Rated tables
  function buildRatedSection(title, metricLabel, rows) {
    if (!rows) return "";
    return `<div class="cs-rated-section">
      <div class="cs-rated-title">${title} <span style="opacity:.5;font-size:9px;">(${metricLabel})</span></div>
      <table class="cs-rated-table">
        <tr><th>Name</th><th>Cmts</th><th>Rating</th></tr>
        ${rows}
      </table>
    </div>`;
  }

  return `
    <div class="cs-container">
      <!-- Header bar -->
      <div class="cs-header">
        <div class="cs-header-left">
          <span class="cs-total">${totalComments}</span>
          <span class="cs-total-label">comments</span>
          ${s.totalSpendUsd ? `<span class="cs-spend">$<span id="campaignSpendAmount">${(s.totalSpendUsd * (_creditMarkup || 2)).toFixed(4)}</span>${s.analysisSpendUsd ? ` <label class="cs-incl-analysis"><input type="checkbox" id="includeAnalysisCost" style="accent-color:var(--accent);" onchange="
            const amt = document.getElementById('campaignSpendAmount');
            const base = ${s.totalSpendUsd} * ${_creditMarkup || 2};
            const analysis = ${s.analysisSpendUsd} * ${_creditMarkup || 2};
            amt.textContent = this.checked ? (base + analysis).toFixed(4) : base.toFixed(4);
          "> incl. analysis</label>` : ""}</span>` : ""}
        </div>
        <div class="cs-header-actions">
          <button onclick="refreshCampaignStats('${escHtml(_id)}',this)" class="cs-action-btn" title="Refresh stats"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21.5 2v6h-6"/><path d="M2.5 22v-6h6"/><path d="M3.34 14A9 9 0 0 0 20.66 10"/><path d="M20.66 10A9 9 0 0 0 3.34 14"/></svg></button>
          <button onclick="resetCampaignEngagement('${escHtml(_id)}')" class="cs-action-btn" title="Reset engagement"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>
          <div class="cs-header-divider"></div>
          <label class="cs-analyze-check"><input type="checkbox" id="analyzeX_${escHtml(_id)}" checked style="accent-color:var(--accent);" onchange="toggleAnalyzeBtn('${escHtml(_id)}')"> X</label>
          <label class="cs-analyze-check"><input type="checkbox" id="analyzeIG_${escHtml(_id)}" checked style="accent-color:var(--accent);" onchange="toggleAnalyzeBtn('${escHtml(_id)}')"> IG</label>
          <button id="analyzeBtn_${escHtml(_id)}" onclick="analyzeCampaign('${escHtml(_id)}')" class="cs-analyze-btn">Analyze</button>
          <span class="stat-info" data-tip="How AI Analysis works" onclick="showAnalysisInfo()" style="cursor:pointer;color:var(--muted);display:inline-flex;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg></span>
        </div>
      </div>

      <!-- Version chips -->
      ${(s.edits?.length > 1) ? `<div id="editChips_${escHtml(_id)}" class="cs-versions">
        <span class="cs-versions-label">Versions</span>
        ${(s.edits ?? []).map(e => {
          const chipId = !e.id ? "_base" : e.id;
          const sel = _editChipSelections[_id];
          const isChipSelected = sel ? sel.has(chipId) : true;
          return `<button class="edit-chip cs-version-chip${isChipSelected ? " selected" : ""}" data-edit-id="${escHtml(chipId)}" data-campaign-id="${escHtml(_id)}" onclick="toggleEditChip(this)">${escHtml(e.name)}${e.ts ? ` <span class="cs-version-date">${new Date(e.ts).toLocaleDateString()}</span>` : ""}</button>`;
        }).join("")}
      </div>` : ""}

      <!-- Platform totals -->
      ${buildPlatformTotalsHtml(s.byPlatformTotals)}

      <!-- Followers -->
      ${followerHtml ? `<div class="cs-followers">${followerHtml}</div>` : ""}

      <!-- Rated tables -->
      <div class="cs-rated-grid">
        ${buildRatedSection("X accounts", "avg views", xAcctRows)}
        ${buildRatedSection("IG accounts", "avg likes", igAcctRows)}
        ${buildRatedSection("X keywords", "avg views", xKwRows)}
        ${buildRatedSection("IG keywords", "avg likes", igKwRows)}
      </div>

      <!-- Chart -->
      <div class="cs-chart-section">
        <div class="cs-chart-header">
          <span class="cs-section-label">Last 7 days</span>
          ${chartLegend}
        </div>
        <div style="position:relative;height:120px;">
          <canvas id="${escHtml(chartId)}" width="600" height="120" style="width:100%;height:120px;"></canvas>
        </div>
      </div>

      <!-- Engagement averages -->
      ${buildEngagementAvgHtml(s.engagement, s.engagementPending)}

      <!-- Comments -->
      ${totalComments ? `<details class="cs-comments-detail" ontoggle="if(this.open)loadCampaignComments('${escHtml(_id)}')"><summary class="cs-comments-summary">All comments (${totalComments})</summary>
        <div class="cs-comments-toolbar">
          ${filterTabs}
          <div style="display:flex;gap:6px;align-items:center;margin-left:auto;">
            <input type="text" placeholder="Search..." oninput="searchCampaignComments(this)" class="cs-search-input" style="width:160px;" />
            ${sortSelect}
          </div>
        </div>
        <div id="cmtList_${escHtml(_id)}" class="cs-comments-list"></div>
        <div id="cmtInfo_${escHtml(_id)}" style="padding:8px 0;"></div>
      </details>` : ""}

      <div id="analysisResult_${escHtml(_id)}" style="margin-top:10px;"></div>
    </div>`;
}

// ── Campaign AI Analysis ─────────────────────────────────────────────────────

function showAnalysisInfo() {
  const existing = document.getElementById("analysisInfoOverlay");
  if (existing) { existing.remove(); return; }

  const overlay = document.createElement("div");
  overlay.id = "analysisInfoOverlay";
  overlay.className = "modal-overlay";
  overlay.style.zIndex = "9000";
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.innerHTML = `
    <div style="background:linear-gradient(135deg,var(--modal-bg),var(--modal-bg2));border:1px solid rgba(37,99,235,.25);border-radius:14px;max-width:560px;width:100%;max-height:calc(100vh - 60px);overflow-y:auto;padding:24px;box-shadow:0 20px 60px var(--shadow-color);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
        <div style="font-size:15px;font-weight:700;color:var(--text);">How AI Campaign Analysis Works</div>
        <button onclick="document.getElementById('analysisInfoOverlay').remove()" style="background:none;border:none;color:var(--muted,#888);font-size:18px;cursor:pointer;padding:0 4px;">×</button>
      </div>

      <div style="font-size:12px;color:var(--muted);line-height:1.7;">

        <div style="font-weight:600;color:var(--primary);margin-bottom:4px;font-size:13px;">Step 1 — Gather Campaign Data</div>
        <p style="margin:0 0 12px 0;">Collects all comments with engagement stats, per-account and per-keyword performance ratings, your top and worst performing comments per platform, persona text, flow config, timing, and campaign goal.</p>

        <div style="font-weight:600;color:var(--primary);margin-bottom:4px;font-size:13px;">Step 2 — AI Chooses What to Research</div>
        <p style="margin:0 0 12px 0;">AI analyzes your niche and picks which data sources to query and what to search for. It chooses Google Trends keywords and Reddit subreddits specific to your campaign — nothing is hardcoded.</p>

        <div style="font-weight:600;color:var(--primary);margin-bottom:4px;font-size:13px;">Step 3 — Fetch Real-Time Trends</div>
        <p style="margin:0 0 4px 0;">AI picks from up to 10 live data sources based on your niche:</p>
        <ul style="margin:0 0 12px 12px;padding-left:8px;">
          <li><strong>Google Trends</strong> — trending searches filtered by AI-chosen keywords</li>
          <li><strong>Reddit</strong> — hot posts from AI-chosen subreddits</li>
          <li><strong>CoinGecko</strong> — trending coins and tokens</li>
          <li><strong>DeFi Llama</strong> — protocols with biggest TVL changes</li>
          <li><strong>DEX Screener</strong> — trending token profiles</li>
          <li><strong>Hacker News</strong> — top tech stories</li>
          <li><strong>GitHub</strong> — trending repositories</li>
          <li><strong>Dev.to</strong> — top developer articles</li>
          <li><strong>Product Hunt</strong> — today's top launches</li>
          <li><strong>Lobsters</strong> — top dev/tech articles</li>
        </ul>

        <div style="font-weight:600;color:var(--primary);margin-bottom:4px;font-size:13px;">Step 4 — Deep Analysis</div>
        <p style="margin:0 0 4px 0;">AI combines your data + live trends and performs a 10-point analysis:</p>
        <ul style="margin:0 0 12px 12px;padding-left:8px;">
          <li>Reads your best and worst comments — finds what actually works vs what flops</li>
          <li>Checks if your persona matches how successful comments sound</li>
          <li>Identifies zero-engagement accounts/keywords wasting money</li>
          <li>Cross-references trending topics with your niche for new opportunities</li>
          <li>Evaluates session timing and comment cooldown efficiency</li>
          <li>Reviews recent edit history to avoid changing things too early</li>
        </ul>

        <div style="font-weight:600;color:var(--primary);margin-bottom:4px;font-size:13px;">What You Get</div>
        <p style="margin:0 0 4px 0;">Actionable suggestions you can cherry-pick:</p>
        <ul style="margin:0 0 12px 12px;padding-left:8px;">
          <li><span style="color:#22c55e;">+ Add</span> new accounts or keywords with tailored instructions</li>
          <li><span style="color:#f87171;">- Remove</span> underperforming targets from this campaign</li>
          <li><span style="color:var(--primary);">Edit</span> instructions for existing accounts/keywords</li>
          <li>Rewrite persona based on what your best comments actually sound like</li>
          <li>Adjust flow steps, session timing, and comment cooldowns</li>
        </ul>
        <p style="margin:0;color:var(--muted);font-size:11px;">Each suggestion has a checkbox — you pick which to apply. Removals only affect this campaign. You can apply changes or create a new campaign with improvements.</p>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
}

let _lastAnalysis = null;
let _lastAnalysisCampaignId = null;

function analysisProgressHtml(pct, statusText) {
  return `<div style="padding:16px;">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
      <span class="analysis-spinner"></span>
      <span style="font-size:12px;color:var(--text);font-weight:600;">${escHtml(statusText)}</span>
    </div>
    <div style="background:var(--input-bg);border-radius:4px;height:6px;overflow:hidden;">
      <div style="height:100%;background:linear-gradient(90deg,#2563eb,#3b82f6);border-radius:4px;transition:width 0.3s ease;width:${pct}%;"></div>
    </div>
    <div style="font-size:10px;color:var(--muted,#666);margin-top:4px;text-align:right;">${pct}%</div>
  </div>`;
}

function toggleAnalyzeBtn(campaignId) {
  const x = document.getElementById("analyzeX_" + campaignId)?.checked;
  const ig = document.getElementById("analyzeIG_" + campaignId)?.checked;
  const btn = document.getElementById("analyzeBtn_" + campaignId);
  if (btn) btn.disabled = !x && !ig;
}

async function analyzeCampaign(campaignId) {
  const btn = document.getElementById("analyzeBtn_" + campaignId);
  const container = document.getElementById("analysisResult_" + campaignId);
  if (!container) return;

  const xChecked = document.getElementById("analyzeX_" + campaignId)?.checked !== false;
  const igChecked = document.getElementById("analyzeIG_" + campaignId)?.checked !== false;
  const analyzePlatforms = xChecked && igChecked ? "both" : xChecked ? "x" : "instagram";

  btn.disabled = true;
  btn.textContent = "✨ Preparing...";

  // Ensure fresh X trending before analysis
  await ensureFreshTrending();

  btn.textContent = "✨ Analyzing...";

  let currentPct = 0;
  let currentStatus = "Gathering campaign data...";
  const updateProgress = (pct, status) => {
    currentPct = pct;
    if (status) currentStatus = status;
    container.innerHTML = analysisProgressHtml(currentPct, currentStatus);
  };
  updateProgress(5, "Gathering campaign data...");

  // Listen for WS result/error/progress
  const cleanup = () => {
    window._campaignAiResultHandler = null;
    window._campaignAiErrorHandler = null;
    window._campaignAiProgressCallback = null;
    btn.disabled = false;
    btn.textContent = "✨ Analyze";
  };

  window._campaignAiProgressCallback = (pct) => {
    const mapped = 20 + Math.round(pct * 0.75);
    updateProgress(Math.min(95, mapped), "AI analyzing campaign...");
  };

  window._campaignAiResultHandler = (data) => {
    if (data.type !== "analyze") return;
    cleanup();
    updateProgress(100, `Analysis complete — cost: $${((data.costUsd ?? 0) * (_creditMarkup || 2)).toFixed(4)}`);
    setTimeout(() => {
      if (!data.analysis) {
        container.innerHTML += `<div style="padding:10px;color:#f87171;font-size:12px;">No analysis returned</div>`;
        return;
      }
      _lastAnalysis = data.analysis;
      _lastAnalysisCampaignId = campaignId;
      renderAnalysis(campaignId, data.analysis);
    }, 600);
  };

  window._campaignAiErrorHandler = (data) => {
    cleanup();
    const rawSnippet = data.raw ? `<details style="margin-top:6px;"><summary style="cursor:pointer;font-size:10px;color:var(--muted,#666);">View raw AI response</summary><pre style="font-size:10px;color:var(--muted,#888);white-space:pre-wrap;max-height:200px;overflow-y:auto;margin-top:4px;padding:8px;background:var(--input-bg);border-radius:4px;">${escHtml(String(data.raw).slice(0, 2000))}</pre></details>` : "";
    container.innerHTML = analysisProgressHtml(currentPct, "Failed") + `<div style="padding:10px 16px;color:#f87171;font-size:12px;border-top:1px solid rgba(248,113,113,.15);">Analysis failed: ${escHtml(data.error ?? "Unknown error")}${rawSnippet}</div>`;
  };

  try {
    // Step 1: Ask AI what to research (synchronous HTTP — fast)
    updateProgress(10, "Asking AI what trends to research...");
    const pass1 = await apiCall("POST", "/api/campaigns/" + campaignId + "/analyze-step1", { platforms: analyzePlatforms });
    if (pass1.error) throw new Error(pass1.error);

    const sourcesChosen = (pass1.sources ?? []).join(", ") || "default";
    updateProgress(20, `Fetching trends from ${sourcesChosen}...`);

    // Step 2: Fire and forget — result comes via WebSocket
    await apiCall("POST", "/api/campaigns/" + campaignId + "/analyze-step2", {
      googleKeywords: pass1.googleKeywords,
      redditSubs: pass1.redditSubs,
      sources: pass1.sources,
      platforms: analyzePlatforms,
    });
    // HTTP returns immediately with { accepted: true }
    // WS handlers above will receive the result
  } catch (e) {
    cleanup();
    container.innerHTML = analysisProgressHtml(currentPct, "Failed") + `<div style="padding:10px 16px;color:#f87171;font-size:12px;">Error: ${escHtml(e.message ?? String(e))}</div>`;
  }
}


function renderAnalysis(campaignId, analysis) {
  const container = document.getElementById("analysisResult_" + campaignId);
  if (!container) return;

  const typeIcon = { positive: "✅", negative: "⚠️", suggestion: "💡" };
  const typeColor = { positive: "#22c55e", negative: "#f59e0b", suggestion: "#60a5fa" };

  const insightsHtml = (analysis.insights ?? []).map(i => `
    <div style="display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-bottom:1px solid var(--border);">
      <span style="font-size:14px;flex-shrink:0;">${typeIcon[i.type] ?? "💡"}</span>
      <div>
        <div style="font-weight:600;color:${typeColor[i.type] ?? "#60a5fa"};font-size:11px;">${escHtml(i.label)}</div>
        <div style="font-size:11px;color:var(--muted,#888);margin-top:1px;">${escHtml(i.detail)}</div>
      </div>
    </div>
  `).join("");

  // Build detailed changes view with checkboxes
  const ch = analysis.changes ?? {};
  const changeSections = [];
  let changeIdx = 0;

  const isAccountSection = (section) => section.includes("Account");
  for (const [section, label] of [["xAccounts", "X Accounts"], ["instagramAccounts", "IG Accounts"], ["xKeywords", "X Keywords"], ["instagramKeywords", "IG Keywords"]]) {
    const s = ch[section];
    if (!s) continue;
    const items = [];
    const nameKey = isAccountSection(section) ? "handle" : "term";

    if (s.add?.length) {
      for (const entry of s.add) {
        const name = entry[nameKey] ?? "";
        const instr = (entry.instructions ?? []);
        const reason = entry.reason ?? "";
        const id = `analysis_chg_${changeIdx++}`;
        const infoTip = `Adds ${isAccountSection(section) ? "@" + name : "\\\"" + name + "\\\""} to this campaign and creates it in global settings with the instructions below.`;
        items.push(`<label for="${id}" style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);cursor:pointer;align-items:flex-start;">
          <input type="checkbox" id="${id}" checked data-change-section="${section}" data-change-type="add" data-change-key="${escHtml(name)}" style="margin-top:2px;accent-color:#22c55e;" />
          <div style="flex:1;">
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="color:#22c55e;font-weight:600;">+ ${escHtml(isAccountSection(section) ? "@" + name : name)}</span>
              <span class="stat-info" data-tip="${infoTip}" style="cursor:help;color:var(--muted,#555);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></span>
              ${reason ? `<span class="stat-info" data-tip="${escHtml(reason)}" style="cursor:help;color:var(--muted);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg></span>` : ""}
            </div>
            ${reason ? `<div style="font-size:10px;color:var(--muted,#777);margin-top:2px;font-style:italic;">${escHtml(reason)}</div>` : ""}
            ${instr.length ? `<div style="font-size:10px;color:var(--muted,#999);margin-top:3px;">${instr.map(i => `<div style="padding:1px 0;">• ${escHtml(i)}</div>`).join("")}</div>` : ""}
          </div>
        </label>`);
      }
    }
    if (s.remove?.length) {
      for (const entry of s.remove) {
        const name = typeof entry === "string" ? entry : (entry[nameKey] ?? "");
        const reason = typeof entry === "string" ? "" : (entry.reason ?? "");
        const id = `analysis_chg_${changeIdx++}`;
        const infoTip = `Removes ${isAccountSection(section) ? "@" + name : "\\\"" + name + "\\\""} from this campaign only. It stays in your global settings.`;
        items.push(`<label for="${id}" style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);cursor:pointer;align-items:flex-start;">
          <input type="checkbox" id="${id}" checked data-change-section="${section}" data-change-type="remove" data-change-key="${escHtml(name)}" style="margin-top:2px;accent-color:#f87171;" />
          <div style="flex:1;">
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="color:#f87171;font-weight:600;">− ${escHtml(isAccountSection(section) ? "@" + name : name)}</span>
              <span class="stat-info" data-tip="${infoTip}" style="cursor:help;color:var(--muted,#555);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></span>
              ${reason ? `<span class="stat-info" data-tip="${escHtml(reason)}" style="cursor:help;color:var(--muted);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg></span>` : ""}
            </div>
            ${reason ? `<div style="font-size:10px;color:var(--muted,#777);margin-top:2px;font-style:italic;">${escHtml(reason)}</div>` : ""}
          </div>
        </label>`);
      }
    }
    if (s.updateInstructions?.length) {
      for (const entry of s.updateInstructions) {
        const name = entry[nameKey] ?? "";
        const instr = (entry.instructions ?? []);
        const reason = entry.reason ?? "";
        const id = `analysis_chg_${changeIdx++}`;
        const infoTip = `Updates the instructions for ${isAccountSection(section) ? "@" + name : "\\\"" + name + "\\\""} in global settings. All campaigns using this ${isAccountSection(section) ? "account" : "keyword"} will use the new instructions.`;
        items.push(`<label for="${id}" style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);cursor:pointer;align-items:flex-start;">
          <input type="checkbox" id="${id}" checked data-change-section="${section}" data-change-type="updateInstructions" data-change-key="${escHtml(name)}" style="margin-top:2px;accent-color:var(--primary,#2563eb);" />
          <div style="flex:1;">
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="color:var(--primary,#2563eb);font-weight:600;">✏ ${escHtml(isAccountSection(section) ? "@" + name : name)}</span>
              <span class="stat-info" data-tip="${infoTip}" style="cursor:help;color:var(--muted,#555);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></span>
              ${reason ? `<span class="stat-info" data-tip="${escHtml(reason)}" style="cursor:help;color:var(--muted);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg></span>` : ""}
            </div>
            ${reason ? `<div style="font-size:10px;color:var(--muted,#777);margin-top:2px;font-style:italic;">${escHtml(reason)}</div>` : ""}
            ${instr.length ? `<div style="font-size:10px;color:var(--muted,#999);margin-top:3px;">${instr.map(i => `<div style="padding:1px 0;">• ${escHtml(i)}</div>`).join("")}</div>` : ""}
          </div>
        </label>`);
      }
    }

    if (items.length) {
      changeSections.push(`<div style="margin-bottom:10px;">
        <div style="font-size:10px;font-weight:700;color:var(--muted,#aaa);margin-bottom:4px;text-transform:uppercase;">${label}</div>
        ${items.join("")}
      </div>`);
    }
  }

  if (ch.sessionInterval) {
    const id = `analysis_chg_${changeIdx++}`;
    const siReason = ch.sessionInterval.reason ?? "";
    changeSections.push(`<div style="margin-bottom:10px;">
      <label for="${id}" style="display:flex;gap:8px;padding:6px 0;cursor:pointer;align-items:flex-start;">
        <input type="checkbox" id="${id}" checked data-change-section="sessionInterval" data-change-type="set" style="margin-top:2px;accent-color:var(--primary,#2563eb);" />
        <div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:10px;font-weight:700;color:var(--muted,#aaa);text-transform:uppercase;">SESSION INTERVAL</span>
            <span style="color:var(--primary,#2563eb);font-size:12px;">${ch.sessionInterval.min}–${ch.sessionInterval.max} min</span>
            ${siReason ? `<span class="stat-info" data-tip="${escHtml(siReason)}" style="cursor:help;color:var(--muted);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg></span>` : ""}
          </div>
          ${siReason ? `<div style="font-size:10px;color:var(--muted,#777);margin-top:2px;font-style:italic;">${escHtml(siReason)}</div>` : ""}
        </div>
      </label>
    </div>`);
  }
  if (ch.commentCooldown) {
    const id = `analysis_chg_${changeIdx++}`;
    const ccReason = ch.commentCooldown.reason ?? "";
    changeSections.push(`<div style="margin-bottom:10px;">
      <label for="${id}" style="display:flex;gap:8px;padding:6px 0;cursor:pointer;align-items:flex-start;">
        <input type="checkbox" id="${id}" checked data-change-section="commentCooldown" data-change-type="set" style="margin-top:2px;accent-color:var(--primary,#2563eb);" />
        <div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:10px;font-weight:700;color:var(--muted,#aaa);text-transform:uppercase;">COMMENT COOLDOWN</span>
            <span style="color:var(--primary,#2563eb);font-size:12px;">${ch.commentCooldown.min}–${ch.commentCooldown.max} sec</span>
            ${ccReason ? `<span class="stat-info" data-tip="${escHtml(ccReason)}" style="cursor:help;color:var(--muted);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg></span>` : ""}
          </div>
          ${ccReason ? `<div style="font-size:10px;color:var(--muted,#777);margin-top:2px;font-style:italic;">${escHtml(ccReason)}</div>` : ""}
        </div>
      </label>
    </div>`);
  }
  for (const [flowKey, flowLabel] of [["xFlow", "X FLOW"], ["instagramFlow", "IG FLOW"]]) {
    const flowData = ch[flowKey];
    if (!flowData?.steps?.length) continue;
    const id = `analysis_chg_${changeIdx++}`;
    const flowReason = flowData.reason ?? "";
    const formatFlow = (steps) => steps.map(s => {
      if (s.type === "scroll") return `scroll ${s.durationSecMin ?? 60}–${s.durationSecMax ?? 120}s`;
      return `${s.type}${s.count ? " ×" + s.count : ""}`;
    }).join(" → ");
    const flowDesc = formatFlow(flowData.steps);
    // Show current flow for comparison
    const camp = _campaigns?.find(c => c._id === campaignId);
    const currentSteps = camp?.[flowKey] ?? camp?.flow ?? [];
    const currentFlowDesc = currentSteps.length ? formatFlow(currentSteps) : "(no flow set)";
    const infoTip = flowKey === "xFlow"
      ? "Updates the X session flow. Note: account steps are skipped for X — accounts are monitored via notifications."
      : "Updates the Instagram session flow.";
    changeSections.push(`<div style="margin-bottom:10px;">
      <label for="${id}" style="display:flex;gap:8px;padding:6px 0;cursor:pointer;align-items:flex-start;">
        <input type="checkbox" id="${id}" checked data-change-section="${flowKey}" data-change-type="set" style="margin-top:2px;accent-color:var(--primary,#2563eb);" />
        <div style="flex:1;">
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:10px;font-weight:700;color:var(--muted,#aaa);text-transform:uppercase;">${flowLabel}</span>
            <span class="stat-info" data-tip="${infoTip}" style="cursor:help;color:var(--muted,#555);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></span>
            ${flowReason ? `<span class="stat-info" data-tip="${escHtml(flowReason)}" style="cursor:help;color:var(--muted);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg></span>` : ""}
          </div>
          <div style="font-size:10px;color:var(--muted,#666);margin-top:3px;font-family:monospace;">Current: ${escHtml(currentFlowDesc)}</div>
          <div style="font-size:11px;color:var(--primary,#2563eb);margin-top:2px;font-family:monospace;">New: ${escHtml(flowDesc)}</div>
          ${flowReason ? `<div style="font-size:10px;color:var(--muted,#777);margin-top:2px;font-style:italic;">${escHtml(flowReason)}</div>` : ""}
        </div>
      </label>
    </div>`);
  }
  // Per-platform persona changes
  for (const [pKey, pLabel] of [["xPersona", "X PERSONA"], ["instagramPersona", "IG PERSONA"]]) {
    const personaText = ch[pKey];
    const reasonKey = pKey + "Reason";
    const reason = ch[reasonKey] ?? "";
    if (personaText && personaText !== "null") {
      const id = `analysis_chg_${changeIdx++}`;
      changeSections.push(`<div style="margin-bottom:10px;">
        <label for="${id}" style="display:flex;gap:8px;padding:6px 0;cursor:pointer;align-items:flex-start;">
          <input type="checkbox" id="${id}" checked data-change-section="${pKey}" data-change-type="set" style="margin-top:2px;accent-color:var(--primary,#2563eb);" />
          <div style="flex:1;">
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="font-size:10px;font-weight:700;color:var(--muted,#aaa);text-transform:uppercase;">${pLabel}</span>
              <span style="color:var(--primary,#2563eb);font-size:11px;">updated</span>
              ${reason ? `<span class="stat-info" data-tip="${escHtml(reason)}" style="cursor:help;color:var(--muted);display:inline-flex;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="info-icon-svg"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg></span>` : ""}
            </div>
            ${reason ? `<div style="font-size:10px;color:var(--muted,#777);margin-top:2px;font-style:italic;">${escHtml(reason)}</div>` : ""}
            <details style="margin-top:4px;"><summary style="cursor:pointer;color:var(--muted,#888);font-size:10px;">View new persona</summary>
              <div style="font-size:11px;color:var(--muted,#bbb);white-space:pre-wrap;margin-top:4px;padding:8px;background:var(--input-bg);border-radius:4px;max-height:200px;overflow-y:auto;">${escHtml(personaText)}</div>
            </details>
          </div>
        </label>
      </div>`);
    }
  }
  // Legacy single persona fallback
  if (ch.persona && ch.persona !== "null" && !ch.xPersona && !ch.instagramPersona) {
    const id = `analysis_chg_${changeIdx++}`;
    const personaReason = ch.personaReason ?? "";
    changeSections.push(`<div style="margin-bottom:10px;">
      <label for="${id}" style="display:flex;gap:8px;padding:6px 0;cursor:pointer;align-items:flex-start;">
        <input type="checkbox" id="${id}" checked data-change-section="persona" data-change-type="set" style="margin-top:2px;accent-color:var(--primary,#2563eb);" />
        <div style="flex:1;">
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:10px;font-weight:700;color:var(--muted,#aaa);text-transform:uppercase;">PERSONA</span>
            <span style="color:var(--primary,#2563eb);font-size:11px;">updated</span>
          </div>
          ${personaReason ? `<div style="font-size:10px;color:var(--muted,#777);margin-top:2px;font-style:italic;">${escHtml(personaReason)}</div>` : ""}
          <details style="margin-top:4px;"><summary style="cursor:pointer;color:var(--muted,#888);font-size:10px;">View new persona</summary>
            <div style="font-size:11px;color:var(--muted,#bbb);white-space:pre-wrap;margin-top:4px;padding:8px;background:var(--input-bg);border-radius:4px;max-height:200px;overflow-y:auto;">${escHtml(ch.persona)}</div>
          </details>
        </div>
      </label>
    </div>`);
  }

  const hasChanges = changeSections.length > 0;

  container.innerHTML = `
    <div style="background:linear-gradient(135deg,rgba(37,99,235,.08),rgba(96,165,250,.06));border:1px solid rgba(37,99,235,.2);border-radius:10px;padding:14px;font-size:12px;">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
        <span style="font-size:16px;">✨</span>
        <span style="font-weight:700;font-size:13px;color:var(--text);">AI Analysis</span>
      </div>
      <div style="color:var(--muted,#bbb);line-height:1.5;margin-bottom:12px;">${escHtml(analysis.summary ?? "")}</div>
      ${insightsHtml ? `<div style="margin-bottom:12px;">${insightsHtml}</div>` : ""}
      ${hasChanges ? `
        <div style="border-top:1px solid var(--border);padding-top:10px;margin-bottom:10px;">
          <div style="font-weight:600;font-size:12px;color:var(--text);margin-bottom:8px;">Suggested Changes</div>
          ${changeSections.join("")}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input id="analysisEditName_${escHtml(campaignId)}" type="text" placeholder="Edit name (e.g. AI Edit 1)" value="AI Edit" style="font-size:11px;padding:4px 8px;width:140px;background:var(--surface2,#1e1e2e);border:1px solid var(--border,#333);border-radius:4px;color:inherit;" />
          <button onclick="implementAnalysis('${escHtml(campaignId)}', false)" style="font-size:11px;padding:6px 14px;background:linear-gradient(135deg,#2563eb,#3b82f6);border:none;border-radius:6px;color:#fff;cursor:pointer;font-weight:600;">Apply to this campaign</button>
          <button onclick="implementAnalysis('${escHtml(campaignId)}', true)" style="font-size:11px;padding:6px 14px;background:none;border:1px solid rgba(37,99,235,.4);border-radius:6px;color:var(--primary,#2563eb);cursor:pointer;">Create new campaign</button>
        </div>
      ` : `<div style="color:var(--muted,#888);font-size:11px;font-style:italic;">No changes suggested — campaign looks good!</div>`}
    </div>
  `;
}

function buildFilteredChanges(fullChanges) {
  // Read checkboxes to see what the user selected
  const checked = new Map();
  document.querySelectorAll("input[data-change-section]").forEach(cb => {
    const key = `${cb.dataset.changeSection}|${cb.dataset.changeType}|${cb.dataset.changeKey ?? ""}`;
    checked.set(key, cb.checked);
  });

  const filtered = {};
  const nameKey = (section) => section.includes("Account") ? "handle" : "term";

  for (const section of ["xAccounts", "instagramAccounts", "xKeywords", "instagramKeywords"]) {
    const s = fullChanges[section];
    if (!s) continue;
    const nk = nameKey(section);
    const out = {};
    if (s.add?.length) {
      out.add = s.add.filter(e => checked.get(`${section}|add|${e[nk]}`) !== false);
      if (!out.add.length) delete out.add;
    }
    if (s.remove?.length) {
      out.remove = s.remove.filter(entry => {
        const name = typeof entry === "string" ? entry : (entry[nk] ?? "");
        return checked.get(`${section}|remove|${name}`) !== false;
      });
      if (!out.remove.length) delete out.remove;
    }
    if (s.updateInstructions?.length) {
      out.updateInstructions = s.updateInstructions.filter(e => checked.get(`${section}|updateInstructions|${e[nk]}`) !== false);
      if (!out.updateInstructions.length) delete out.updateInstructions;
    }
    if (Object.keys(out).length) filtered[section] = out;
  }

  if (fullChanges.sessionInterval && checked.get("sessionInterval|set|") !== false) {
    filtered.sessionInterval = fullChanges.sessionInterval;
  }
  if (fullChanges.commentCooldown && checked.get("commentCooldown|set|") !== false) {
    filtered.commentCooldown = fullChanges.commentCooldown;
  }
  if (fullChanges.xFlow?.steps && checked.get("xFlow|set|") !== false) {
    filtered.xFlow = fullChanges.xFlow;
  }
  if (fullChanges.instagramFlow?.steps && checked.get("instagramFlow|set|") !== false) {
    filtered.instagramFlow = fullChanges.instagramFlow;
  }
  if (fullChanges.xPersona && fullChanges.xPersona !== "null" && checked.get("xPersona|set|") !== false) {
    filtered.xPersona = fullChanges.xPersona;
  }
  if (fullChanges.instagramPersona && fullChanges.instagramPersona !== "null" && checked.get("instagramPersona|set|") !== false) {
    filtered.instagramPersona = fullChanges.instagramPersona;
  }
  // Legacy single persona fallback
  if (fullChanges.persona && fullChanges.persona !== "null" && !fullChanges.xPersona && !fullChanges.instagramPersona && checked.get("persona|set|") !== false) {
    filtered.persona = fullChanges.persona;
  }

  return filtered;
}

async function implementAnalysis(campaignId, createNew) {
  if (!_lastAnalysis || _lastAnalysisCampaignId !== campaignId) {
    showToast("No analysis to implement — run Analyze first");
    return;
  }

  const filtered = buildFilteredChanges(_lastAnalysis.changes);
  if (!Object.keys(filtered).length) {
    showToast("No changes selected");
    return;
  }

  const container = document.getElementById("analysisResult_" + campaignId);
  try {
    const editNameEl = document.getElementById("analysisEditName_" + campaignId);
    const editName = editNameEl?.value?.trim() || "AI Edit";
    const body = { changes: filtered, createNew, editName };
    if (createNew) {
      const name = _campaigns.find(c => c._id === campaignId)?.name ?? "Campaign";
      body.newName = name + " (improved)";
    }
    const res = await apiCall("POST", "/api/campaigns/" + campaignId + "/implement", body);
    if (!res.ok) throw new Error(res.error ?? "Failed to implement");

    // Refresh app config (global accounts/keywords may have changed)
    const cfgRes = await window.xauto.apiGet("/api/state/app-config");
    if (cfgRes.ok) { appConfig = ensureAppConfigShape(cfgRes.data); appConfig._loaded = true; render(); }

    // Refresh campaigns list
    await loadCampaigns();
    renderCampaigns();

    if (container) {
      container.innerHTML = `<div style="padding:10px;color:#22c55e;font-size:12px;border:1px solid rgba(34,197,94,.2);border-radius:6px;">
        ${createNew ? "New campaign created" : "Changes applied"} successfully! ${createNew ? "Check your campaigns list." : "Refresh stats to see updates."}
      </div>`;
    }
    showToast(createNew ? "New improved campaign created!" : "Campaign updated with AI suggestions!");
    _lastAnalysis = null;
    _lastAnalysisCampaignId = null;
  } catch (e) {
    if (container) {
      container.innerHTML += `<div style="padding:8px;color:#f87171;font-size:11px;margin-top:6px;">Implementation failed: ${escHtml(e.message ?? String(e))}</div>`;
    }
  }
}

// ── Persona modal ─────────────────────────────────────────────────────────────

let _personaMde = null;

function viewSelectedPersona(platform) {
  const selId = platform === "x" ? "campaignXPersonaSelect" : "campaignIGPersonaSelect";
  const sel = document.getElementById(selId);
  const id = sel?.value;
  if (!id) { showToast("Select a persona first"); return; }

  const aiKey = platform === "x" ? "xPersona" : "instagramPersona";
  if (id === "__ai_pending__" && _pendingAiConfig?.[aiKey]) {
    // Show AI-generated persona in a read-only overlay
    const label = platform === "x" ? "X" : "Instagram";
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.style.zIndex = "9000";
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    overlay.innerHTML = `
      <div style="background:linear-gradient(135deg,var(--modal-bg),var(--modal-bg2));border:1px solid rgba(37,99,235,.25);border-radius:14px;max-width:560px;width:100%;max-height:calc(100vh - 60px);overflow-y:auto;padding:24px;box-shadow:0 20px 60px var(--shadow-color);">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <div>
            <div style="font-size:15px;font-weight:700;color:var(--text);">✨ ${escHtml((_pendingAiConfig.name ?? "AI") + " " + label + " Persona")}</div>
            <div style="font-size:11px;color:var(--muted,#888);margin-top:2px;">AI-generated — will be created when you save the campaign</div>
          </div>
          <button onclick="this.closest('.modal-overlay').remove()" style="background:none;border:none;color:var(--muted,#888);font-size:18px;cursor:pointer;padding:0 4px;">×</button>
        </div>
        <div style="font-size:13px;color:var(--muted,#bbb);white-space:pre-wrap;line-height:1.6;padding:12px;background:var(--input-bg);border-radius:8px;">${escHtml(_pendingAiConfig[aiKey])}</div>
      </div>`;
    document.body.appendChild(overlay);
    return;
  }

  openPersonaModal(id);
}

function openPersonaModal(id) {
  _editingPersonaId = id ?? null;
  const p = id ? _personas.find(x => x._id === id) : null;
  document.getElementById("personaModalTitle").textContent = p ? "Edit persona" : "New persona";
  document.getElementById("personaNameInput").value = p?.name ?? "";
  document.getElementById("personaModalError").style.display = "none";
  document.getElementById("personaModal").style.display = "";

  // Init EasyMDE for persona text
  if (_personaMde) { _personaMde.toTextArea(); _personaMde = null; }
  const el = document.getElementById("personaTextInput");
  el.value = p?.text ?? "";
  if (typeof EasyMDE !== "undefined") {
    _personaMde = new EasyMDE({
      element: el,
      placeholder: "Describe the persona, tone of voice, and how they engage…",
      spellChecker: false,
      toolbar: ["bold", "italic", "strikethrough", "|", "heading-2", "heading-3", "|", "unordered-list", "ordered-list", "|", "side-by-side", "preview"],
      sideBySideFullscreen: false,
      minHeight: "180px",
      status: false,
      renderingConfig: { singleLineBreaks: false },
    });
    _personaMde.value(p?.text ?? "");
  }
}

function closePersonaModal() {
  if (_personaMde) { _personaMde.toTextArea(); _personaMde = null; }
  document.getElementById("personaModal").style.display = "none";
  _editingPersonaId = null;
}

async function savePersona() {
  const name = document.getElementById("personaNameInput").value.trim();
  const text = (_personaMde ? _personaMde.value() : document.getElementById("personaTextInput").value).trim();
  const errEl = document.getElementById("personaModalError");
  errEl.style.display = "none";
  if (!name) { errEl.textContent = "Name is required"; errEl.style.display = ""; return; }
  if (!text) { errEl.textContent = "Text is required"; errEl.style.display = ""; return; }
  try {
    if (_editingPersonaId) {
      await apiCall("PUT", `/api/personas/${encodeURIComponent(_editingPersonaId)}`, { name, text });
    } else {
      await apiCall("POST", "/api/personas", { name, text });
    }
    closePersonaModal();
    await loadPersonas();
  } catch (e) {
    errEl.textContent = e.message;
    errEl.style.display = "";
  }
}

async function deletePersona(id, name) {
  if (!confirm(`Delete persona "${name}"?`)) return;
  try {
    await apiCall("DELETE", `/api/personas/${encodeURIComponent(id)}`);
    await loadPersonas();
  } catch (e) {
    alert(e.message);
  }
}

// ── Campaign modal ────────────────────────────────────────────────────────────

async function aiFillCampaign() {
  const goal = document.getElementById("campaignGoalInput").value.trim();
  if (!goal) { showToast("Enter a goal first"); document.getElementById("campaignGoalInput").focus(); return; }

  const btn = document.getElementById("campaignAiFillBtn");
  const status = document.getElementById("campaignAiFillStatus");
  btn.disabled = true;
  status.style.display = "";

  // Ensure fresh X trending before campaign creation
  await ensureFreshTrending();

  let genPct = 0;
  const updateGenProgress = (pct, text) => {
    genPct = pct;
    status.innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
      <span class="analysis-spinner"></span>
      <span style="font-size:11px;color:var(--text);">${escHtml(text)}</span>
    </div>
    <div style="background:var(--input-bg);border-radius:3px;height:4px;overflow:hidden;">
      <div style="height:100%;background:linear-gradient(90deg,#2563eb,#3b82f6);border-radius:3px;transition:width 0.3s ease;width:${pct}%;"></div>
    </div>
    <div style="font-size:9px;color:var(--muted,#555);margin-top:2px;text-align:right;">${pct}%</div>`;
  };
  updateGenProgress(5, "Analyzing brief...");

  try {
    // Listen for streaming progress
    window._campaignAiProgressCallback = (aiPct) => {
      const mapped = 20 + Math.round(aiPct * 0.55);
      updateGenProgress(Math.min(75, mapped), "AI generating campaign...");
    };

    const useExisting = document.getElementById("campaignUseExistingData")?.checked !== false;
    updateGenProgress(10, "Researching trends...");

    // Fire HTTP (returns immediately), wait for WS result
    const wsResult = await new Promise((resolve, reject) => {
      window._campaignAiResultHandler = (data) => {
        if (data.type !== "generate") return;
        window._campaignAiResultHandler = null;
        window._campaignAiErrorHandler = null;
        resolve(data);
      };
      window._campaignAiErrorHandler = (data) => {
        window._campaignAiResultHandler = null;
        window._campaignAiErrorHandler = null;
        reject(new Error(data.error ?? "Generation failed"));
      };
      apiCall("POST", "/api/campaigns/generate", { goal, useExistingData: useExisting }).catch(reject);
    });
    window._campaignAiProgressCallback = null;

    updateGenProgress(80, "Processing results...");

    const c = wsResult.config;

    // Verify accounts via Puppeteer
    updateGenProgress(85, "Verifying accounts exist...");
    const allToVerify = [
      ...(c.xAccounts ?? []).map(a => ({ handle: a.handle.replace(/^@/, ""), platform: "x" })),
      ...(c.instagramAccounts ?? []).map(a => ({ handle: a.handle.replace(/^@/, ""), platform: "instagram" })),
    ];
    if (allToVerify.length) {
      const verifyResults = await window.xauto.verifyAccounts(allToVerify);
      const failed = verifyResults.filter(r => !r.exists);
      if (failed.length) {
        const failedSet = new Set(failed.map(f => `${f.platform}:${f.handle.toLowerCase()}`));
        c.xAccounts = (c.xAccounts ?? []).filter(a => !failedSet.has(`x:${a.handle.replace(/^@/, "").toLowerCase()}`));
        c.instagramAccounts = (c.instagramAccounts ?? []).filter(a => !failedSet.has(`instagram:${a.handle.replace(/^@/, "").toLowerCase()}`));
        status.innerHTML = `<span style="color:#f59e0b;">Removed ${failed.length} non-existent: ${failed.map(f => "@" + f.handle + " (" + f.platform + ")").join(", ")}</span>`;
        status.style.display = "";
      }
    }
    updateGenProgress(100, "Campaign ready!");

    // Fill name
    if (c.name) document.getElementById("campaignNameInput").value = c.name;

    // Store AI-generated config as pending — only saved when user clicks Save
    _pendingAiConfig = c;

    // Track which items are new vs modified vs unchanged
    const existingXA = new Set((appConfig.xAccounts ?? []).map(a => a.handle.toLowerCase()));
    const existingIA = new Set((appConfig.instagramAccounts ?? []).map(a => a.handle.toLowerCase()));
    const existingXK = new Set((appConfig.xKeywords ?? []).map(k => k.term.toLowerCase()));
    const existingIK = new Set((appConfig.instagramKeywords ?? []).map(k => k.term.toLowerCase()));

    // Build instruction maps for comparison and store originals for revert
    _originalInstructions = {};
    const instrMap = {};
    for (const a of (appConfig.xAccounts ?? [])) { const k = `xacct:${a.handle.toLowerCase()}`; instrMap[k] = (a.instructions ?? []).join("\n"); _originalInstructions[k] = instrMap[k]; }
    for (const a of (appConfig.instagramAccounts ?? [])) { const k = `igacct:${a.handle.toLowerCase()}`; instrMap[k] = (a.instructions ?? []).join("\n"); _originalInstructions[k] = instrMap[k]; }
    for (const kw of (appConfig.xKeywords ?? [])) { const k = `xkw:${kw.term.toLowerCase()}`; instrMap[k] = (kw.instructions ?? []).join("\n"); _originalInstructions[k] = instrMap[k]; }
    for (const kw of (appConfig.instagramKeywords ?? [])) { const k = `igkw:${kw.term.toLowerCase()}`; instrMap[k] = (kw.instructions ?? []).join("\n"); _originalInstructions[k] = instrMap[k]; }

    // Build AI instruction maps
    const aiInstrMap = {};
    for (const a of (c.xAccounts ?? [])) aiInstrMap[`xacct:${a.handle.toLowerCase()}`] = (a.instructions ?? []).join("\n");
    for (const a of (c.instagramAccounts ?? [])) aiInstrMap[`igacct:${a.handle.toLowerCase()}`] = (a.instructions ?? []).join("\n");
    for (const k of (c.xKeywords ?? [])) aiInstrMap[`xkw:${k.term.toLowerCase()}`] = (k.instructions ?? []).join("\n");
    for (const k of (c.instagramKeywords ?? [])) aiInstrMap[`igkw:${k.term.toLowerCase()}`] = (k.instructions ?? []).join("\n");

    // Determine chip status: "new" | "modified" | null — exposed globally for openChipEditModal
    window._getChipStatus = (attr, key) => {
      const mapKey = `${attr}:${key.toLowerCase()}`;
      const existingSet = attr === "xacct" ? existingXA : attr === "igacct" ? existingIA : attr === "xkw" ? existingXK : existingIK;
      if (!existingSet.has(key.toLowerCase())) return "new";
      if (aiInstrMap[mapKey] !== undefined && aiInstrMap[mapKey] !== instrMap[mapKey]) return "modified";
      return null;
    };

    // Merge AI suggestions for chip rendering (not saved to DB yet)
    const tempAccounts = { xAccounts: [...(appConfig.xAccounts ?? [])], instagramAccounts: [...(appConfig.instagramAccounts ?? [])], xKeywords: [...(appConfig.xKeywords ?? [])], instagramKeywords: [...(appConfig.instagramKeywords ?? [])] };
    for (const a of (c.xAccounts ?? [])) {
      if (!existingXA.has(a.handle.toLowerCase()))
        tempAccounts.xAccounts.push({ handle: a.handle, instructions: a.instructions ?? [], enabled: true });
    }
    for (const a of (c.instagramAccounts ?? [])) {
      if (!existingIA.has(a.handle.toLowerCase()))
        tempAccounts.instagramAccounts.push({ handle: a.handle, instructions: a.instructions ?? [], enabled: true });
    }
    for (const k of (c.xKeywords ?? [])) {
      if (!existingXK.has(k.term.toLowerCase()))
        tempAccounts.xKeywords.push({ term: k.term, instructions: k.instructions ?? [], enabled: true });
    }
    for (const k of (c.instagramKeywords ?? [])) {
      if (!existingIK.has(k.term.toLowerCase()))
        tempAccounts.instagramKeywords.push({ term: k.term, instructions: k.instructions ?? [], enabled: true });
    }

    // Fetch ratings then render merged chips with ratings + NEW badges
    let globalRatings = { accounts: {}, keywords: {} };
    try { globalRatings = await apiCall("GET", "/api/campaigns/ratings?_=1"); } catch { /* optional */ }

    const renderMergedChips = () => {
      const ratingFor = (v, platform) => {
        const platAccts = globalRatings.accounts?.[platform] ?? {};
        const platKws = globalRatings.keywords?.[platform] ?? {};
        return platAccts[v] ?? platAccts[v.replace(/^@/, "")] ?? platKws[v] ?? null;
      };
      const renderList = (id, items, attr, existingSet, keyFn, platform, autoSelectSet) => {
        const el = document.getElementById(id);
        if (!el) return;
        const sorted = [...items].sort((a, b) => {
          const ka = keyFn(a), kb = keyFn(b);
          const ra = ratingFor(ka, platform)?.rating ?? ratingFor(ka.replace(/^@/, ""), platform)?.rating ?? 0;
          const rb = ratingFor(kb, platform)?.rating ?? ratingFor(kb.replace(/^@/, ""), platform)?.rating ?? 0;
          return rb - ra;
        });
        el.innerHTML = sorted.map(v => {
          const key = keyFn(v);
          const status = window._getChipStatus?.(attr, key) ?? null;
          const isSelected = autoSelectSet?.has(key.toLowerCase()) || autoSelectSet?.has(key.replace(/^@/, "").toLowerCase());
          const r = ratingFor(key, platform);
          const ratingBadge = r?.rating ? `<span style="font-size:10px;font-weight:700;margin-left:4px;color:var(--text);background:var(--input-bg);padding:1px 4px;border-radius:3px;">${r.rating}</span>` : "";
          const statusBadge = status === "new"
            ? `<span style="font-size:8px;margin-left:3px;padding:1px 4px;border-radius:3px;background:rgba(37,99,235,.25);color:var(--primary,#2563eb);font-weight:600;">NEW</span>`
            : status === "modified"
            ? `<span style="font-size:8px;margin-left:3px;padding:1px 4px;border-radius:3px;background:rgba(245,158,11,.25);color:#fbbf24;font-weight:600;">MODIFIED</span>`
            : "";
          const chipClass = status === "new" ? " ai-new" : status === "modified" ? " ai-modified" : "";
          return `<span class="cmp-chip${chipClass}${isSelected ? " selected" : ""}" data-chip="${escHtml(key)}" data-chip-attr="${escHtml(attr)}">${escHtml(key)}${ratingBadge}${statusBadge}<span class="chip-edit" style="margin-left:3px;font-size:9px;opacity:0;transition:opacity .15s;cursor:pointer;">✏</span></span>`;
        }).join("");
        el.onclick = (e) => {
          if (e.target.closest(".chip-edit")) {
            const chip = e.target.closest(".cmp-chip");
            if (chip) openChipEditModal(chip.dataset.chipAttr, chip.dataset.chip);
            return;
          }
          const chip = e.target.closest(".cmp-chip");
          if (chip) chip.classList.toggle("selected");
        };
      };
      const aiXAcctSet = new Set((c.xAccounts ?? []).map(a => a.handle.replace(/^@/, "").toLowerCase()));
      const aiIGAcctSet = new Set((c.instagramAccounts ?? []).map(a => a.handle.replace(/^@/, "").toLowerCase()));
      const aiXKwSet = new Set((c.xKeywords ?? []).map(k => k.term.toLowerCase()));
      const aiIGKwSet = new Set((c.instagramKeywords ?? []).map(k => k.term.toLowerCase()));
      renderList("campaignXAccounts", tempAccounts.xAccounts, "xacct", existingXA, a => a.handle, "x", aiXAcctSet);
      renderList("campaignXKeywords", tempAccounts.xKeywords, "xkw", existingXK, k => k.term, "x", aiXKwSet);
      renderList("campaignIgAccounts", tempAccounts.instagramAccounts, "igacct", existingIA, a => a.handle, "instagram", aiIGAcctSet);
      renderList("campaignIgKeywords", tempAccounts.instagramKeywords, "igkw", existingIK, k => k.term, "instagram", aiIGKwSet);
    };
    renderMergedChips();

    // Set per-platform personas as pending — show in dropdowns but don't create yet
    if (c.xPersona) {
      const sel = document.getElementById("campaignXPersonaSelect");
      const tempOpt = document.createElement("option");
      tempOpt.value = "__ai_pending__";
      tempOpt.textContent = `✨ ${c.name ?? "AI"} X Persona (NEW)`;
      tempOpt.selected = true;
      tempOpt.style.color = "#60a5fa";
      sel.appendChild(tempOpt);
    }
    if (c.instagramPersona) {
      const sel = document.getElementById("campaignIGPersonaSelect");
      const tempOpt = document.createElement("option");
      tempOpt.value = "__ai_pending__";
      tempOpt.textContent = `✨ ${c.name ?? "AI"} IG Persona (NEW)`;
      tempOpt.selected = true;
      tempOpt.style.color = "#60a5fa";
      sel.appendChild(tempOpt);
    }

    // Fill flows — use AI-generated flows, or sensible defaults if AI omitted them
    const defaultXFlow = [
      { type: "mentions", count: 5 },
      { type: "scroll", durationSecMin: 60, durationSecMax: 120 },
      { type: "keyword", count: 1 },
      { type: "scroll", durationSecMin: 60, durationSecMax: 120 },
    ];
    const defaultIGFlow = [
      { type: "mentions", count: 3 },
      { type: "scroll", durationSecMin: 60, durationSecMax: 120 },
      { type: "account", count: 1 },
      { type: "scroll", durationSecMin: 60, durationSecMax: 120 },
      { type: "keyword", count: 1 },
      { type: "scroll", durationSecMin: 60, durationSecMax: 120 },
    ];
    _campaignFlowSteps.x = (c.xFlow?.length ? c.xFlow : defaultXFlow).map(s => ({ ...s }));
    _campaignFlowSteps.instagram = (c.instagramFlow?.length ? c.instagramFlow : defaultIGFlow).map(s => ({ ...s }));
    renderFlowSteps();

    // Fill session interval
    if (c.sessionInterval) {
      document.getElementById("campaignSessionIntervalMin").value = c.sessionInterval.min ?? "";
      document.getElementById("campaignSessionIntervalMax").value = c.sessionInterval.max ?? "";
    }
    if (c.commentCooldown) {
      document.getElementById("campaignCooldownMin").value = c.commentCooldown.min ?? "";
      document.getElementById("campaignCooldownMax").value = c.commentCooldown.max ?? "";
    }
    if (c.xMaxCommentsPerWindow) document.getElementById("campaignXMaxComments").value = c.xMaxCommentsPerWindow;
    if (c.xCommentWindowHours) document.getElementById("campaignXWindowHours").value = c.xCommentWindowHours;
    if (c.igMaxCommentsPerWindow) document.getElementById("campaignIgMaxComments").value = c.igMaxCommentsPerWindow;
    if (c.igCommentWindowHours) document.getElementById("campaignIgWindowHours").value = c.igCommentWindowHours;
    if (c.xMinFollowersForSearch) document.getElementById("campaignXMinFollowers").value = c.xMinFollowersForSearch;
    if (c.igMinFollowersForSearch) document.getElementById("campaignIgMinFollowers").value = c.igMinFollowersForSearch;
    if (c.xMaxPostAgeMinutes) document.getElementById("campaignXMaxPostAge").value = c.xMaxPostAgeMinutes;

    const tf = wsResult.trendsFound ?? {};
    const trendParts = [];
    if (tf.google) trendParts.push(`${tf.google} Google trends`);
    if (tf.reddit) trendParts.push(`${tf.reddit} Reddit posts`);
    if (tf.coingecko) trendParts.push(`${tf.coingecko} coins`);
    if (tf.hackernews) trendParts.push(`${tf.hackernews} HN stories`);
    if (tf.github) trendParts.push(`${tf.github} GitHub repos`);

    status.innerHTML = `Campaign generated from ${trendParts.join(", ")} — cost: $${((wsResult.costUsd ?? 0) * (_creditMarkup || 2)).toFixed(4)}`;
    showToast("Campaign generated! Review below and save.");
    toggleCampaignAdvancedMode(true);
  } catch (e) {
    status.innerHTML = `❌ ${escHtml(e.message ?? String(e))}`;
  } finally {
    btn.disabled = false;
  }
}

async function openCampaignModal(id) {
  _editingCampaignId = id ?? null;
  const c = id ? _campaigns.find(x => x._id === id) : null;
  document.getElementById("campaignModalTitle").textContent = c ? "Edit campaign" : "New campaign";
  document.getElementById("campaignNameInput").value = c?.name ?? "";
  document.getElementById("campaignGoalInput").value = c?.goal ?? "";
  document.getElementById("campaignSessionIntervalMin").value = c?.sessionIntervalMin ?? "";
  document.getElementById("campaignSessionIntervalMax").value = c?.sessionIntervalMax ?? "";
  document.getElementById("campaignCooldownMin").value = c?.commentCooldownMin ?? "";
  document.getElementById("campaignXMaxComments").value = c?.xMaxCommentsPerWindow ?? c?.maxCommentsPerWindow ?? "";
  document.getElementById("campaignXWindowHours").value = c?.xCommentWindowHours ?? c?.commentWindowHours ?? "";
  document.getElementById("campaignIgMaxComments").value = c?.igMaxCommentsPerWindow ?? c?.maxCommentsPerWindow ?? "";
  document.getElementById("campaignIgWindowHours").value = c?.igCommentWindowHours ?? c?.commentWindowHours ?? "";
  document.getElementById("campaignXMinFollowers").value = c?.xMinFollowersForSearch ?? "";
  document.getElementById("campaignIgMinFollowers").value = c?.igMinFollowersForSearch ?? "";
  document.getElementById("campaignXMaxPostAge").value = c?.xMaxPostAgeMinutes ?? "";
  document.getElementById("campaignCooldownMax").value = c?.commentCooldownMax ?? "";
  const editNameInput = document.getElementById("campaignEditNameInput");
  editNameInput.style.display = c ? "" : "none";
  editNameInput.value = "";
  document.getElementById("campaignModalError").style.display = "none";

  // Edit mode: hide AI section, show manual fields directly
  // New mode: show AI section, collapse manual fields
  const aiSection = document.querySelector(".cm-ai-section");
  const advToggle = document.querySelector(".cm-advanced-toggle");
  if (c) {
    if (aiSection) aiSection.style.display = "none";
    if (advToggle) advToggle.style.display = "none";
    toggleCampaignAdvancedMode(true);
  } else {
    if (aiSection) aiSection.style.display = "";
    if (advToggle) advToggle.style.display = "";
    toggleCampaignAdvancedMode(false);
  }

  // Per-platform persona selects
  const xSel = document.getElementById("campaignXPersonaSelect");
  const igSel = document.getElementById("campaignIGPersonaSelect");
  const xPid = c?.xPersonaId ?? c?.personaId;
  const igPid = c?.instagramPersonaId ?? c?.personaId;
  const personaOpts = (selectedId) => '<option value="">— select —</option>' +
    _personas.map(p => `<option value="${escHtml(p._id)}"${selectedId === p._id ? " selected" : ""}>${escHtml(p.name)}</option>`).join("");
  xSel.innerHTML = personaOpts(xPid);
  igSel.innerHTML = personaOpts(igPid);

  // Helper: render a chip group with event delegation (preserves existing selections)
  function renderChips(containerId, emptyId, items, attr, ratingsMap) {
    const container = document.getElementById(containerId);
    const emptyEl = document.getElementById(emptyId);
    if (!container) return;
    if (!items.length) {
      container.innerHTML = "";
      if (emptyEl) emptyEl.style.display = "";
      return;
    }
    if (emptyEl) emptyEl.style.display = "none";
    // Preserve current selections
    const currentSelected = new Set(Array.from(container.querySelectorAll(".cmp-chip-group.selected")).map(el => el.dataset.chip));
    const ratingFor = (v) => ratingsMap?.[v] ?? ratingsMap?.[v.replace(/^@/, "")] ?? null;
    const sorted = [...items].sort((a, b) => ((ratingFor(b)?.rating ?? 0) - (ratingFor(a)?.rating ?? 0)));
    container.innerHTML = sorted.map(v => {
      const r = ratingFor(v);
      const badge = r?.rating ? `<span style="font-size:10px;font-weight:700;margin-left:4px;color:var(--text);background:var(--input-bg);padding:1px 4px;border-radius:3px;">${r.rating}</span>` : "";
      return `<span class="cmp-chip-group${currentSelected.has(v) || currentSelected.has(v.replace(/^@/, "")) ? " selected" : ""}" data-chip="${escHtml(v)}" data-chip-attr="${escHtml(attr)}"><span class="cmp-chip-label">${escHtml(v)}${badge}</span><span class="cmp-chip-view" title="View / Edit">⋯</span><span class="cmp-chip-delete" title="Delete">✕</span></span>`;
    }).join("");
    container.onclick = (e) => {
      // Delete button click
      if (e.target.closest(".cmp-chip-delete")) {
        const group = e.target.closest(".cmp-chip-group");
        if (group) deleteChipFromConfig(group.dataset.chipAttr, group.dataset.chip);
        return;
      }
      // View button click → open edit modal
      if (e.target.closest(".cmp-chip-view")) {
        const group = e.target.closest(".cmp-chip-group");
        if (group) openChipEditModal(group.dataset.chipAttr, group.dataset.chip);
        return;
      }
      // Label click → toggle selection
      const group = e.target.closest(".cmp-chip-group");
      if (group) group.classList.toggle("selected");
    };
  }

  // Fetch ratings and render chips
  async function loadAndRenderChips(from, to) {
    let params = "";
    if (from) params += `&from=${from}`;
    if (to) params += `&to=${to}`;
    let globalRatings = { accounts: {}, keywords: {} };
    try { globalRatings = await apiCall("GET", `/api/campaigns/ratings?_=1${params}`); } catch { /* optional */ }

    renderChips("campaignXAccounts",    "campaignXAccountsEmpty",  (appConfig.xAccounts ?? []).map(a => a.handle),   "xacct", globalRatings.accounts?.x ?? {});
    renderChips("campaignXKeywords",    "campaignXKeywordsEmpty",  (appConfig.xKeywords ?? []).map(k => k.term),     "xkw", globalRatings.keywords?.x ?? {});
    renderChips("campaignIgAccounts",   "campaignIgAccountsEmpty", (appConfig.instagramAccounts ?? []).map(a => a.handle), "igacct", globalRatings.accounts?.instagram ?? {});
    renderChips("campaignIgKeywords",   "campaignIgKeywordsEmpty", (appConfig.instagramKeywords ?? []).map(k => k.term),   "igkw", globalRatings.keywords?.instagram ?? {});
    requestAnimationFrame(updateTargetExpandBtns);
  }

  _campaignRefreshChips = loadAndRenderChips;

  // Initial load with no date filter — but set initial selections first
  const norm = (arr) => (arr ?? []).map(v => v.replace(/^@/, ""));
  const initSelected = {
    xacct: new Set(norm(c?.xAccounts)),
    xkw: new Set(c?.xKeywords ?? []),
    igacct: new Set(norm(c?.instagramAccounts)),
    igkw: new Set(c?.instagramKeywords ?? []),
  };
  console.log("[campaign-modal] campaign:", c?._id, "xAccounts:", c?.xAccounts, "appConfig handles:", (appConfig.xAccounts ?? []).map(a => a.handle));
  console.log("[campaign-modal] initSelected:", { xacct: [...initSelected.xacct], xkw: [...initSelected.xkw], igacct: [...initSelected.igacct], igkw: [...initSelected.igkw] });
  // Render with initial selections before async fetch
  for (const [containerId, emptyId, items, attr, selectedSet] of [
    ["campaignXAccounts", "campaignXAccountsEmpty", (appConfig.xAccounts ?? []).map(a => a.handle), "xacct", initSelected.xacct],
    ["campaignXKeywords", "campaignXKeywordsEmpty", (appConfig.xKeywords ?? []).map(k => k.term), "xkw", initSelected.xkw],
    ["campaignIgAccounts", "campaignIgAccountsEmpty", (appConfig.instagramAccounts ?? []).map(a => a.handle), "igacct", initSelected.igacct],
    ["campaignIgKeywords", "campaignIgKeywordsEmpty", (appConfig.instagramKeywords ?? []).map(k => k.term), "igkw", initSelected.igkw],
  ]) {
    const container = document.getElementById(containerId);
    if (container) {
      container.innerHTML = items.map(v =>
        `<span class="cmp-chip-group${selectedSet.has(v) || selectedSet.has(v.replace(/^@/, "")) ? " selected" : ""}" data-chip="${escHtml(v)}" data-chip-attr="${escHtml(attr)}"><span class="cmp-chip-label">${escHtml(v)}</span><span class="cmp-chip-view" title="View / Edit">⋯</span></span>`
      ).join("");
      container.onclick = (e) => {
        if (e.target.closest(".cmp-chip-view")) { const g = e.target.closest(".cmp-chip-group"); if (g) openChipEditModal(g.dataset.chipAttr, g.dataset.chip); return; }
        const g = e.target.closest(".cmp-chip-group"); if (g) g.classList.toggle("selected");
      };
    }
  }

  // Fetch ratings async and re-render with badges
  requestAnimationFrame(updateTargetExpandBtns);
  void loadAndRenderChips("", "");

  // Date range filter handlers
  document.getElementById("campaignRatingFrom").value = "";
  document.getElementById("campaignRatingTo").value = "";
  document.getElementById("campaignRatingApply").onclick = () => {
    const from = document.getElementById("campaignRatingFrom").value;
    const to = document.getElementById("campaignRatingTo").value;
    void loadAndRenderChips(from, to);
  };
  document.getElementById("campaignRatingClear").onclick = () => {
    document.getElementById("campaignRatingFrom").value = "";
    document.getElementById("campaignRatingTo").value = "";
    void loadAndRenderChips("", "");
  };

  // Quick-add buttons inside campaign modal — open the full account/keyword modal
  document.querySelectorAll(".campaign-quick-add").forEach(btn => {
    btn.onclick = () => {
      const type = btn.dataset.quickAdd;
      const isAccount = type === "xacct" || type === "igacct";
      const platform = type.startsWith("x") ? "x" : "instagram";
      // Set flag so save callbacks know to refresh campaign chips
      _campaignQuickAddPending = true;
      if (isAccount) openAccountModal(platform, "add");
      else openKeywordModal(platform, "add");
    };
  });

  // Flow
  _campaignFlowSteps = {
    x: (c?.xFlow ?? c?.flow ?? []).map(s => ({ ...s })),
    instagram: (c?.instagramFlow ?? c?.flow ?? []).map(s => ({ ...s })),
  };
  _activeFlowTab = "x";
  switchFlowTab("x");

  document.getElementById("campaignModal").style.display = "";
  upgradeAllSelects(document.getElementById("campaignModal"));
}

function closeCampaignModal() {
  document.getElementById("campaignModal").style.display = "none";
  _editingCampaignId = null;
  _campaignFlowSteps = { x: [], instagram: [] };
  _pendingAiConfig = null;
  _originalInstructions = {};
  window._getChipStatus = null;
}

/* ── Custom select dropdown ───────────────────────────────────── */
function upgradeSelect(sel) {
  if (sel.dataset.upgraded) return;
  sel.dataset.upgraded = "1";
  sel.style.display = "none";

  const wrap = document.createElement("div");
  wrap.className = "custom-select";
  if (sel.disabled) wrap.classList.add("disabled");
  if (sel.style.maxWidth) wrap.style.maxWidth = sel.style.maxWidth;
  if (sel.style.flex) wrap.style.flex = sel.style.flex;
  if (sel.style.width) wrap.style.width = sel.style.width;
  if (sel.style.minWidth !== undefined) wrap.style.minWidth = sel.style.minWidth || "0";

  const trigger = document.createElement("div");
  trigger.className = "custom-select-trigger";

  const label = document.createElement("span");
  label.className = "cs-label";
  label.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;";

  const arrow = document.createElement("span");
  arrow.className = "cs-arrow";
  arrow.innerHTML = '<svg width="10" height="6" viewBox="0 0 10 6"><path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  trigger.append(label, arrow);

  const list = document.createElement("div");
  list.className = "custom-select-list";

  function buildItems() {
    list.innerHTML = "";
    for (const opt of sel.options) {
      const item = document.createElement("div");
      item.className = "custom-select-item" + (opt.selected ? " selected" : "");
      item.textContent = opt.textContent;
      item.dataset.value = opt.value;
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        sel.value = opt.value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        updateLabel();
        wrap.classList.remove("open");
      });
      list.appendChild(item);
    }
  }

  function updateLabel() {
    const opt = sel.options[sel.selectedIndex];
    if (opt && opt.value) {
      label.textContent = opt.textContent;
      label.classList.remove("cs-placeholder");
    } else {
      label.textContent = opt?.textContent || "Select...";
      label.classList.add("cs-placeholder");
    }
    list.querySelectorAll(".custom-select-item").forEach(item => {
      item.classList.toggle("selected", item.dataset.value === sel.value);
    });
  }

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (wrap.classList.contains("open")) {
      wrap.classList.remove("open");
    } else {
      document.querySelectorAll(".custom-select.open").forEach(s => s.classList.remove("open"));
      buildItems();
      // Position the fixed dropdown relative to the trigger
      const rect = trigger.getBoundingClientRect();
      list.style.left = rect.left + "px";
      list.style.width = rect.width + "px";
      // Show above if not enough space below
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      if (spaceBelow < 200 && rect.top > 200) {
        list.style.top = "auto";
        list.style.bottom = (window.innerHeight - rect.top + 4) + "px";
      } else {
        list.style.top = (rect.bottom + 4) + "px";
        list.style.bottom = "auto";
      }
      wrap.classList.add("open");
    }
  });

  wrap.append(trigger, list);
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  buildItems();
  updateLabel();

  // Watch for programmatic changes
  const origDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  const origInner = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  sel.addEventListener("change", () => updateLabel());
  new MutationObserver(() => { buildItems(); updateLabel(); }).observe(sel, { childList: true, subtree: true, attributes: true });
}

function upgradeAllSelects(root) {
  (root || document).querySelectorAll("select:not([data-upgraded]):not([multiple])").forEach(upgradeSelect);
}

// Close all custom selects on outside click
document.addEventListener("click", () => {
  document.querySelectorAll(".custom-select.open").forEach(s => s.classList.remove("open"));
});

/* ── Wallet login (QR → landing page → WalletConnect modal) ── */
let _walletPollTimer = null;
let _walletLinkUrl = null;

function copyWalletLink() {
  if (_walletLinkUrl) navigator.clipboard.writeText(_walletLinkUrl).then(() => showToast("Link copied"));
}

function openWalletLinkInBrowser() {
  if (_walletLinkUrl) window.xauto.openExternal?.(_walletLinkUrl);
}

async function startWalletLogin() {
  const loginCard = document.querySelector("#loginOverlay .login-card:not(#walletQrSection)");
  const qrSection = document.getElementById("walletQrSection");
  if (!loginCard || !qrSection) return;

  const statusEl = document.getElementById("walletQrStatus");
  const canvas = document.getElementById("walletQrCanvas");

  loginCard.style.display = "none";
  qrSection.style.display = "";
  if (statusEl) statusEl.innerHTML = '<span class="analysis-spinner"></span> Generating...';

  try {
    const res = await window.xauto.walletChallenge();
    if (!res.ok) throw new Error(res.error || "Failed");

    // QR points to landing page which handles wallet connection via WalletConnect modal
    const landingUrl = await window.xauto.getLandingUrl?.() || "https://replydude.ai";
    const url = `${landingUrl}?s=${res.sessionId}`;

    _walletLinkUrl = url;
    await QRCode.toCanvas(canvas, url, { width: 220, margin: 2, color: { dark: "#000", light: "#fff" } });
    const linkBtns = document.getElementById("walletLinkButtons");
    if (linkBtns) linkBtns.style.display = "";
    if (statusEl) statusEl.textContent = "Waiting for wallet connection...";

    // Poll for completion
    _walletPollTimer = setInterval(async () => {
      try {
        const status = await window.xauto.walletStatus(res.sessionId);
        if (status.status === "completed") {
          clearInterval(_walletPollTimer);
          _walletPollTimer = null;
          if (statusEl) statusEl.textContent = "Signed in!";
          const overlay = document.getElementById("loginOverlay");
          if (overlay) overlay.classList.add("hidden");
          currentUserId = status.userId;
          const badge = document.getElementById("userBadge");
          if (badge) badge.textContent = `@${displayUserId(status.userId)}`;
          // Persist token for auto-login on restart
          if (status.token) window.xauto.saveToken(status.token, status.userId);
          void loadBalance();
        } else if (status.status === "expired") {
          clearInterval(_walletPollTimer);
          _walletPollTimer = null;
          if (statusEl) statusEl.textContent = "Session expired. Try again.";
        }
      } catch {}
    }, 2000);

    setTimeout(() => {
      if (_walletPollTimer) { clearInterval(_walletPollTimer); _walletPollTimer = null; }
    }, 5 * 60 * 1000);
  } catch (e) {
    if (statusEl) { statusEl.textContent = e.message || "Failed"; statusEl.style.color = "var(--danger)"; }
  }
}

function cancelWalletLogin() {
  if (_walletPollTimer) { clearInterval(_walletPollTimer); _walletPollTimer = null; }
  const loginCard = document.querySelector("#loginOverlay .login-card:not(#walletQrSection)");
  const qrSection = document.getElementById("walletQrSection");
  if (loginCard) loginCard.style.display = "";
  if (qrSection) qrSection.style.display = "none";
}

/* ── Account settings ────────────────────────────────────────── */
async function loadAccountSettings() {
  try {
    const res = await apiCall("GET", "/api/state/account");
    document.getElementById("accountUsername").value = res.username ?? "";
    renderLinkedWallets(res.wallets ?? []);
  } catch { /* ignore */ }
}

function renderLinkedWallets(wallets) {
  const el = document.getElementById("linkedWalletsList");
  if (!el) return;
  if (!wallets.length) {
    el.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:8px 0;">No wallets linked</div>';
    return;
  }
  el.innerHTML = wallets.map(w => `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);">
    <span style="font-size:11px;padding:2px 6px;border-radius:4px;background:var(--btn-bg);text-transform:uppercase;font-weight:600;">${escHtml(w.chain)}</span>
    <span style="font-size:12px;font-family:monospace;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;">${escHtml(w.address)}</span>
    <button onclick="copyToClipboard('${escHtml(w.address)}')" class="cs-action-btn" style="width:24px;height:24px;" title="Copy address"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg></button>
    <button onclick="unlinkWallet('${escHtml(w.address)}')" class="cs-action-btn" style="width:24px;height:24px;" title="Remove wallet"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
  </div>`).join("");
}

async function saveAccountCredentials() {
  const password = document.getElementById("accountPassword").value;
  if (!password) { showToast("Enter a new password"); return; }
  try {
    await apiCall("PUT", "/api/state/account/credentials", { password });
    showToast("Credentials saved");
    document.getElementById("accountPassword").value = "";
  } catch (e) {
    showToast(e.message || "Failed to save");
  }
}

async function linkNewWallet() {
  let _linkPoll = null;
  let _linkUrl = null;
  try {
    const res = await window.xauto.walletChallenge();
    if (!res.ok) { showToast(res.error || "Failed"); return; }

    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.style.zIndex = "9500";
    overlay.onclick = (e) => { if (e.target === overlay) { if (_linkPoll) clearInterval(_linkPoll); overlay.remove(); } };
    overlay.innerHTML = `<div class="login-card" style="max-width:340px;">
      <div style="text-align:center;">
        <div class="login-logo"></div>
        <div class="subtitle" style="margin-top:8px;margin-bottom:16px;">Scan with your phone camera</div>
        <canvas id="linkWalletQr" style="border-radius:12px;"></canvas>
        <div id="linkWalletStatus" style="margin-top:14px;font-size:12px;color:var(--muted);"></div>
        <div id="linkWalletBtns" style="display:none;margin-top:12px;">
          <div style="display:flex;justify-content:center;gap:16px;">
            <button class="header-icon-btn" style="width:32px;height:32px;" title="Open in browser" onclick="if(window._linkWalletUrl)window.xauto.openExternal(window._linkWalletUrl)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></button>
            <button class="header-icon-btn" style="width:32px;height:32px;" title="Copy link" onclick="if(window._linkWalletUrl)navigator.clipboard.writeText(window._linkWalletUrl).then(()=>showToast('Link copied'))"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
          </div>
        </div>
        <button onclick="if(window._linkPollRef)clearInterval(window._linkPollRef);this.closest('.modal-overlay').remove()" style="margin-top:12px;background:none;border:none;color:var(--muted);cursor:pointer;font-size:12px;">Cancel</button>
      </div>
    </div>`;
    document.body.appendChild(overlay);

    const canvas = overlay.querySelector("#linkWalletQr");
    const statusEl = overlay.querySelector("#linkWalletStatus");
    const btnsEl = overlay.querySelector("#linkWalletBtns");

    _linkUrl = (await window.xauto.getLandingUrl?.() || "https://replydude.ai") + `?s=${res.sessionId}&mode=link`;
    window._linkWalletUrl = _linkUrl;
    await QRCode.toCanvas(canvas, _linkUrl, { width: 220, margin: 2, color: { dark: "#000", light: "#fff" } });
    if (btnsEl) btnsEl.style.display = "";
    if (statusEl) statusEl.textContent = "Waiting for wallet connection...";

    _linkPoll = window._linkPollRef = setInterval(async () => {
      const status = await window.xauto.walletStatus(res.sessionId);
      if (status.status === "completed") {
        clearInterval(_linkPoll);
        _linkPoll = null;
        try {
          await apiCall("POST", "/api/state/account/link-wallet", { sessionId: res.sessionId });
          if (statusEl) statusEl.textContent = "Wallet linked!";
          setTimeout(() => { overlay.remove(); loadAccountSettings(); }, 1500);
        } catch (e) {
          if (statusEl) { statusEl.textContent = e.message || "Failed to link"; statusEl.style.color = "var(--danger)"; }
        }
      } else if (status.status === "expired") {
        clearInterval(_linkPoll);
        if (statusEl) { statusEl.textContent = "Session expired. Try again."; statusEl.style.color = "var(--danger)"; }
      }
    }, 2000);

    setTimeout(() => { if (_linkPoll) clearInterval(_linkPoll); }, 5 * 60 * 1000);
  } catch (e) {
    showToast(e.message || "Failed");
  }
}

async function unlinkWallet(address) {
  if (!confirm("Remove this wallet from your account?")) return;
  try {
    await apiCall("DELETE", `/api/state/account/unlink-wallet?address=${encodeURIComponent(address)}`);
    showToast("Wallet removed");
    loadAccountSettings();
  } catch (e) {
    showToast(e.message || "Failed");
  }
}

async function openBuyCredits() {
  const uid = encodeURIComponent(currentUserId || "");
  if (!uid) { showToast("Log in first"); return; }
  const landingUrl = await window.xauto.getLandingUrl?.() || "https://replydude.ai";
  window.xauto.openExternal?.(`${landingUrl}/buy?uid=${uid}`);
}

async function checkForAppUpdate() {
  const statusEl = document.getElementById("updateStatus");
  if (statusEl) statusEl.textContent = "Checking...";
  try {
    await window.xauto.checkForUpdate();
    // The update events (update-available, update-downloaded) are handled by main.ts
    // which sends IPC messages to the renderer. Give it a moment.
    setTimeout(() => {
      if (statusEl && statusEl.textContent === "Checking...") {
        statusEl.textContent = "You're on the latest version";
        setTimeout(() => { if (statusEl) statusEl.textContent = ""; }, 5000);
      }
    }, 5000);
  } catch {
    if (statusEl) statusEl.textContent = "Failed to check";
  }
}

function deleteAccount() {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="login-card" style="width:380px;text-align:center;">
      <p style="font-size:14px;font-weight:600;margin-bottom:8px;">Delete Account</p>
      <p style="font-size:12px;color:var(--muted);margin-bottom:16px;">
        All your campaigns, comments, and data will be permanently deleted.<br>
        This <strong style="color:var(--danger);">cannot</strong> be undone.
      </p>
      <p style="font-size:12px;margin-bottom:8px;">Type <strong>DELETE</strong> to confirm:</p>
      <input id="deleteConfirmInput" type="text" autocomplete="off" placeholder="DELETE"
        style="width:100%;margin-bottom:16px;text-align:center;font-size:14px;letter-spacing:2px;" />
      <div style="display:flex;gap:10px;">
        <button class="btn" style="flex:1;" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
        <button id="deleteConfirmBtn" class="btn primary" style="flex:1;background:var(--danger);border-color:var(--danger);color:#fff;" disabled>Delete</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  const input = overlay.querySelector("#deleteConfirmInput");
  const btn = overlay.querySelector("#deleteConfirmBtn");
  input.focus();
  input.addEventListener("input", () => {
    btn.disabled = input.value !== "DELETE";
  });
  btn.addEventListener("click", async () => {
    if (input.value !== "DELETE") return;
    btn.disabled = true;
    btn.textContent = "Deleting...";
    try {
      await apiCall("DELETE", "/api/state/account", { confirm: "DELETE" });
      showToast("Account deleted");
      overlay.remove();
      window.location.reload();
    } catch (e) {
      showToast(e.message || "Failed to delete account");
      overlay.remove();
    }
  });
}

/* ── Password toggle ─────────────────────────────────────────── */
function togglePasswordVisibility(btn) {
  const input = btn.parentElement.querySelector("input");
  if (!input) return;
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  btn.innerHTML = show
    ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
    : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
}

/* ── Utility ─────────────────────────────────────────────────── */
const fmtNum = n => n >= 1000 ? (n / 1000).toFixed(1) + "K" : String(n);

/* ── Button loading state helper ──────────────────────────────── */
function btnLoading(btn, loading) {
  if (!btn) return;
  btn.disabled = loading;
  btn.classList.toggle("is-loading", loading);
}

function toggleCampaignAdvancedMode(forceOpen) {
  const section = document.getElementById("cmAdvancedSection");
  const btn = document.getElementById("cmAdvancedToggle");
  if (!section || !btn) return;
  const isHidden = section.style.display === "none";
  const shouldShow = forceOpen === true ? true : forceOpen === false ? false : isHidden;
  section.style.display = shouldShow ? "" : "none";
  btn.classList.toggle("active", shouldShow);
}

function updateTargetExpandBtns() {
  document.querySelectorAll(".cm-target-block").forEach(block => {
    const wrap = block.querySelector(".cm-chips-wrap");
    const btn = block.querySelector(".cm-expand-btn");
    if (!wrap || !btn) return;
    btn.style.display = wrap.scrollHeight > wrap.clientHeight + 4 ? "" : "none";
  });
}

function expandTargetBlock(btn) {
  const block = btn.closest(".cm-target-block");
  if (!block) return;
  const title = block.querySelector(".cm-target-header span")?.textContent?.trim() || "Items";
  const chips = block.querySelector(".cm-chips-wrap");
  if (!chips) return;

  // Detect attr type from first chip for the add button
  const firstChip = chips.querySelector(".cmp-chip-group");
  const chipAttr = firstChip?.dataset?.chipAttr || "";
  const isAccount = chipAttr === "xacct" || chipAttr === "igacct";
  const platform = chipAttr.startsWith("x") ? "x" : "instagram";

  const overlay = document.createElement("div");
  overlay.className = "cm-expand-overlay";
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.innerHTML = `<div class="cm-expand-panel">
    <div class="cm-expand-panel-header">
      <span>${escHtml(title)}</span>
      <div style="display:flex;gap:8px;align-items:center;">
        <button class="btn" style="font-size:11px;padding:3px 10px;" id="expandAddBtn">+ Add</button>
        <button class="header-icon-btn" style="width:24px;height:24px;" onclick="this.closest('.cm-expand-overlay').remove()"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
      </div>
    </div>
    <div class="cm-expand-panel-body">${chips.innerHTML}</div>
  </div>`;

  // Add button opens the account/keyword modal
  overlay.querySelector("#expandAddBtn").onclick = () => {
    _campaignQuickAddPending = true;
    if (isAccount) openAccountModal(platform, "add");
    else openKeywordModal(platform, "add");
  };

  // Sync chip interactions between popup and original
  overlay.querySelector(".cm-expand-panel-body").onclick = (e) => {
    // Handle delete button click — remove chip from view, don't close overlay
    if (e.target.closest(".cmp-chip-delete")) {
      const group = e.target.closest(".cmp-chip-group");
      if (group) {
        const attr = group.dataset.chipAttr;
        const val = group.dataset.chip;
        deleteChipFromConfig(attr, val);
        // Remove from expanded view
        group.remove();
        // Remove from original view
        const orig = chips.querySelector(`.cmp-chip-group[data-chip="${CSS.escape(val)}"]`);
        if (orig) orig.remove();
      }
      return;
    }
    // Handle view/edit button click
    if (e.target.closest(".cmp-chip-view")) {
      const group = e.target.closest(".cmp-chip-group");
      if (group) openChipEditModal(group.dataset.chipAttr, group.dataset.chip);
      return;
    }
    // Handle selection toggle
    const chip = e.target.closest(".cmp-chip-group") || e.target.closest(".cmp-chip");
    if (!chip) return;
    chip.classList.toggle("selected");
    const val = chip.dataset.chip;
    const original = chips.querySelector(`.cmp-chip-group[data-chip="${CSS.escape(val)}"]`) || chips.querySelector(`.cmp-chip[data-chip="${CSS.escape(val)}"]`);
    if (original) original.classList.toggle("selected", chip.classList.contains("selected"));
  };

  // Watch original chips for changes and sync to expanded view
  const expandBody = overlay.querySelector(".cm-expand-panel-body");
  let syncPending = false;
  const syncExpanded = () => {
    if (syncPending) return;
    syncPending = true;
    requestAnimationFrame(() => {
      syncPending = false;
      if (!document.body.contains(overlay)) { observer.disconnect(); return; }
      const selected = new Set(Array.from(expandBody.querySelectorAll(".cmp-chip-group.selected")).map(el => el.dataset.chip));
      expandBody.innerHTML = chips.innerHTML;
      expandBody.querySelectorAll(".cmp-chip-group").forEach(el => {
        if (selected.has(el.dataset.chip)) el.classList.add("selected");
      });
    });
  };
  const observer = new MutationObserver(syncExpanded);
  observer.observe(chips, { childList: true });
  // Disconnect when overlay is removed from DOM
  const origRemove = overlay.remove.bind(overlay);
  overlay.remove = () => { observer.disconnect(); origRemove(); };

  document.body.appendChild(overlay);
}

function switchFlowTab(tab) {
  _activeFlowTab = tab;
  document.querySelectorAll(".flow-tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.flowTab === tab);
  });
  renderFlowSteps();
}

function renderFlowSteps() {
  const container = document.getElementById("campaignFlowSteps");
  const addBtns = document.getElementById("campaignAddStepBtns");
  if (!container) return;

  const steps = _campaignFlowSteps[_activeFlowTab] ?? [];
  const isX = _activeFlowTab === "x";

  container.innerHTML = steps.map((step, i) => {
    const fieldHtml = step.type === "scroll"
      ? `<span style="font-size:12px;display:flex;align-items:center;gap:4px;">
           <input type="number" min="10" max="600" value="${step.durationSecMin ?? 60}" onchange="updateFlowStep(${i},'durationSecMin',+this.value)" style="width:50px;padding:3px 6px;" />
           –
           <input type="number" min="10" max="600" value="${step.durationSecMax ?? 120}" onchange="updateFlowStep(${i},'durationSecMax',+this.value)" style="width:50px;padding:3px 6px;" />
           s
         </span>`
      : `<label style="font-size:12px;display:flex;align-items:center;gap:4px;">count: <input type="number" min="1" max="20" value="${step.count ?? 1}" onchange="updateFlowStep(${i},'count',+this.value)" style="width:50px;padding:3px 6px;" /></label>`;
    return `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;padding:7px 10px;background:var(--panel);border-radius:6px;">
        <span style="font-size:11px;color:var(--muted,#888);width:16px;">${i + 1}.</span>
        <span style="font-size:13px;font-weight:600;min-width:68px;">${escHtml(step.type)}</span>
        ${fieldHtml}
        <div style="margin-left:auto;display:flex;gap:4px;">
          <button class="btn" style="padding:2px 7px;font-size:12px;" onclick="moveFlowStep(${i},-1)" ${i === 0 ? "disabled" : ""}>↑</button>
          <button class="btn" style="padding:2px 7px;font-size:12px;" onclick="moveFlowStep(${i},1)" ${i === steps.length - 1 ? "disabled" : ""}>↓</button>
          <button class="btn danger" style="padding:2px 7px;font-size:12px;" onclick="removeFlowStep(${i})">×</button>
        </div>
      </div>
    `;
  }).join("");

  // Add step buttons — disable types that match the last step; hide "account" for X
  const lastType = steps[steps.length - 1]?.type;
  const types = isX ? ["scroll", "keyword", "mentions"] : ["scroll", "account", "keyword", "mentions"];
  if (addBtns) {
    addBtns.innerHTML = types.map(t =>
      `<button class="btn" style="font-size:12px;padding:4px 10px;" onclick="addFlowStep('${t}')" ${t === lastType ? "disabled" : ""}>+ ${t}</button>`
    ).join("");
  }
}

function addFlowStep(type) {
  const steps = _campaignFlowSteps[_activeFlowTab] ?? [];
  const last = steps[steps.length - 1];
  if (last?.type === type) return;
  const step = type === "scroll" ? { type, durationSecMin: 60, durationSecMax: 120 } : { type, count: type === "mentions" ? 5 : 1 };
  _campaignFlowSteps[_activeFlowTab] = [...steps, step];
  renderFlowSteps();
}

function removeFlowStep(i) {
  const steps = _campaignFlowSteps[_activeFlowTab] ?? [];
  _campaignFlowSteps[_activeFlowTab] = steps.filter((_, idx) => idx !== i);
  renderFlowSteps();
}

function moveFlowStep(i, dir) {
  const steps = _campaignFlowSteps[_activeFlowTab] ?? [];
  const next = i + dir;
  if (next < 0 || next >= steps.length) return;
  const arr = [...steps];
  [arr[i], arr[next]] = [arr[next], arr[i]];
  let valid = true;
  for (let j = 1; j < arr.length; j++) {
    if (arr[j].type === arr[j - 1].type) { valid = false; break; }
  }
  if (valid) { _campaignFlowSteps[_activeFlowTab] = arr; renderFlowSteps(); }
}

function updateFlowStep(i, key, value) {
  const steps = _campaignFlowSteps[_activeFlowTab] ?? [];
  _campaignFlowSteps[_activeFlowTab] = steps.map((s, idx) => idx === i ? { ...s, [key]: value } : s);
}

async function saveCampaign() {
  const saveBtn = document.getElementById("campaignModalSave");
  const name = document.getElementById("campaignNameInput").value.trim();
  const xPersonaId = document.getElementById("campaignXPersonaSelect").value;
  const igPersonaId = document.getElementById("campaignIGPersonaSelect").value;
  const errEl = document.getElementById("campaignModalError");
  errEl.style.display = "none";
  if (!name) { errEl.textContent = "Name is required"; errEl.style.display = ""; return; }
  if (!xPersonaId && !igPersonaId) { errEl.textContent = "Select at least one persona"; errEl.style.display = ""; return; }
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving...";

  // Validate flows: no consecutive same type
  for (const [plat, steps] of Object.entries(_campaignFlowSteps)) {
    for (let i = 1; i < steps.length; i++) {
      if (steps[i].type === steps[i - 1].type) {
        errEl.textContent = `${plat === "x" ? "X" : "IG"} flow error: two consecutive "${steps[i].type}" steps`;
        errEl.style.display = "";
        return;
      }
    }
  }

  // Collect selections from chip toggles
  const selectedChips = (attr) =>
    Array.from(document.querySelectorAll(`.cmp-chip-group.selected[data-chip-attr="${attr}"], .cmp-chip.selected[data-chip-attr="${attr}"]`)).map(b => b.dataset.chip);
  const xAccounts        = selectedChips("xacct");
  const xKeywords        = selectedChips("xkw");
  const instagramAccounts = selectedChips("igacct");
  const instagramKeywords = selectedChips("igkw");

  const siMinRaw = parseInt(document.getElementById("campaignSessionIntervalMin").value, 10);
  const siMaxRaw = parseInt(document.getElementById("campaignSessionIntervalMax").value, 10);
  const sessionIntervalMin = Number.isFinite(siMinRaw) && siMinRaw >= 5 ? siMinRaw : 0;
  const sessionIntervalMax = Number.isFinite(siMaxRaw) && siMaxRaw >= 5 ? siMaxRaw : 0;
  const ccMinRaw = parseInt(document.getElementById("campaignCooldownMin").value, 10);
  const ccMaxRaw = parseInt(document.getElementById("campaignCooldownMax").value, 10);
  const commentCooldownMin = Number.isFinite(ccMinRaw) && ccMinRaw >= 0 ? ccMinRaw : 0;
  const commentCooldownMax = Number.isFinite(ccMaxRaw) && ccMaxRaw >= 0 ? ccMaxRaw : 0;
  const xMcRaw = parseInt(document.getElementById("campaignXMaxComments").value, 10);
  const xWhRaw = parseInt(document.getElementById("campaignXWindowHours").value, 10);
  const xMaxCommentsPerWindow = Number.isFinite(xMcRaw) && xMcRaw >= 1 ? xMcRaw : 0;
  const xCommentWindowHours = Number.isFinite(xWhRaw) && xWhRaw >= 1 ? xWhRaw : 0;
  const igMcRaw = parseInt(document.getElementById("campaignIgMaxComments").value, 10);
  const igWhRaw = parseInt(document.getElementById("campaignIgWindowHours").value, 10);
  const igMaxCommentsPerWindow = Number.isFinite(igMcRaw) && igMcRaw >= 1 ? igMcRaw : 0;
  const igCommentWindowHours = Number.isFinite(igWhRaw) && igWhRaw >= 1 ? igWhRaw : 0;
  const mfRaw = parseInt(document.getElementById("campaignXMinFollowers").value, 10);
  const xMinFollowersForSearch = Number.isFinite(mfRaw) && mfRaw > 0 ? mfRaw : 0;
  const igMfRaw = parseInt(document.getElementById("campaignIgMinFollowers").value, 10);
  const igMinFollowersForSearch = Number.isFinite(igMfRaw) && igMfRaw > 0 ? igMfRaw : 0;
  const mpaRaw = parseInt(document.getElementById("campaignXMaxPostAge").value, 10);
  const xMaxPostAgeMinutes = Number.isFinite(mpaRaw) && mpaRaw > 0 ? mpaRaw : 0;
  const goal = document.getElementById("campaignGoalInput").value.trim();
  const editName = document.getElementById("campaignEditNameInput").value.trim();
  let finalXPersonaId = xPersonaId;
  let finalIGPersonaId = igPersonaId;

  // If we have pending AI config, create only the selected items in global config now
  if (_pendingAiConfig) {
    const ai = _pendingAiConfig;
    const updates = {};
    const selectedXAccounts = new Set(xAccounts.map(h => h.toLowerCase()));
    const selectedIgAccounts = new Set(instagramAccounts.map(h => h.toLowerCase()));
    const selectedXKw = new Set(xKeywords.map(t => t.toLowerCase()));
    const selectedIgKw = new Set(instagramKeywords.map(t => t.toLowerCase()));

    // Collect only NEW accounts/keywords to add and instructions to update
    // We send targeted add/update operations instead of replacing the full array
    const newAccounts = { xAccounts: [], instagramAccounts: [] };
    const updatedInstructions = { xAccounts: [], instagramAccounts: [], xKeywords: [], instagramKeywords: [] };
    const newKeywords = { xKeywords: [], instagramKeywords: [] };

    const processAccounts = (existing, aiList, selectedSet, platformKey) => {
      const existingSet = new Set(existing.map(a => a.handle.toLowerCase()));
      for (const aiItem of aiList) {
        const h = aiItem.handle.toLowerCase();
        if (!selectedSet.has(h)) continue;
        if (!existingSet.has(h)) {
          newAccounts[platformKey].push({ handle: aiItem.handle, instructions: aiItem.instructions ?? [], enabled: true });
        } else {
          const old = existing.find(a => a.handle.toLowerCase() === h);
          const oldInstr = (old?.instructions ?? []).join("\n");
          const newInstr = (aiItem.instructions ?? []).join("\n");
          if (newInstr && newInstr !== oldInstr) {
            updatedInstructions[platformKey].push({ handle: old.handle, instructions: aiItem.instructions ?? [] });
          }
        }
      }
    };
    const processKeywords = (existing, aiList, selectedSet, platformKey) => {
      const existingSet = new Set(existing.map(k => k.term.toLowerCase()));
      for (const aiItem of aiList) {
        const t = aiItem.term.toLowerCase();
        if (!selectedSet.has(t)) continue;
        if (!existingSet.has(t)) {
          newKeywords[platformKey].push({ term: aiItem.term, instructions: aiItem.instructions ?? [], enabled: true });
        } else {
          const old = existing.find(k => k.term.toLowerCase() === t);
          const oldInstr = (old?.instructions ?? []).join("\n");
          const newInstr = (aiItem.instructions ?? []).join("\n");
          if (newInstr && newInstr !== oldInstr) {
            updatedInstructions[platformKey].push({ term: old.term, instructions: aiItem.instructions ?? [] });
          }
        }
      }
    };

    processAccounts(appConfig.xAccounts ?? [], ai.xAccounts ?? [], selectedXAccounts, "xAccounts");
    processAccounts(appConfig.instagramAccounts ?? [], ai.instagramAccounts ?? [], selectedIgAccounts, "instagramAccounts");
    processKeywords(appConfig.xKeywords ?? [], ai.xKeywords ?? [], selectedXKw, "xKeywords");
    processKeywords(appConfig.instagramKeywords ?? [], ai.instagramKeywords ?? [], selectedIgKw, "instagramKeywords");

    // Fetch fresh global config, merge new items and instruction updates, then save
    const hasChanges = Object.values(newAccounts).some(a => a.length) || Object.values(newKeywords).some(k => k.length) || Object.values(updatedInstructions).some(u => u.length);
    if (hasChanges) {
      // Get latest from server to avoid overwriting other changes
      const fresh = await window.xauto.apiGet("/api/state/app-config");
      const freshConfig = fresh.data ?? fresh;
      const updates = {};
      for (const key of ["xAccounts", "instagramAccounts"]) {
        const current = [...(freshConfig[key] ?? [])];
        for (const item of newAccounts[key]) {
          if (!current.some(a => a.handle.toLowerCase() === item.handle.toLowerCase())) current.push(item);
        }
        for (const upd of updatedInstructions[key]) {
          const idx = current.findIndex(a => a.handle.toLowerCase() === (upd.handle ?? "").toLowerCase());
          if (idx >= 0) current[idx] = { ...current[idx], instructions: upd.instructions };
        }
        if (newAccounts[key].length || updatedInstructions[key].length) updates[key] = current;
      }
      for (const key of ["xKeywords", "instagramKeywords"]) {
        const current = [...(freshConfig[key] ?? [])];
        for (const item of newKeywords[key]) {
          if (!current.some(k => k.term.toLowerCase() === item.term.toLowerCase())) current.push(item);
        }
        for (const upd of updatedInstructions[key]) {
          const idx = current.findIndex(k => k.term.toLowerCase() === (upd.term ?? "").toLowerCase());
          if (idx >= 0) current[idx] = { ...current[idx], instructions: upd.instructions };
        }
        if (newKeywords[key].length || updatedInstructions[key].length) updates[key] = current;
      }
      if (Object.keys(updates).length) {
        Object.assign(appConfig, updates);
        await window.xauto.apiPut("/api/state/app-config", updates);
      }
    }

    // Create per-platform personas only if user kept the AI persona selected
    if (finalXPersonaId === "__ai_pending__" && ai.xPersona) {
      try {
        const pRes = await apiCall("POST", "/api/personas", { name: `${ai.name ?? "AI"} X Persona`, text: ai.xPersona });
        if (pRes._id) { finalXPersonaId = pRes._id; await loadPersonas(); }
      } catch (e) { errEl.textContent = "Failed to create X persona: " + (e.message ?? e); errEl.style.display = ""; saveBtn.disabled = false; saveBtn.textContent = "Save"; return; }
    }
    if (finalIGPersonaId === "__ai_pending__" && ai.instagramPersona) {
      try {
        const pRes = await apiCall("POST", "/api/personas", { name: `${ai.name ?? "AI"} IG Persona`, text: ai.instagramPersona });
        if (pRes._id) { finalIGPersonaId = pRes._id; await loadPersonas(); }
      } catch (e) { errEl.textContent = "Failed to create IG persona: " + (e.message ?? e); errEl.style.display = ""; saveBtn.disabled = false; saveBtn.textContent = "Save"; return; }
    }
  }

  if (finalXPersonaId === "__ai_pending__" || finalIGPersonaId === "__ai_pending__") { errEl.textContent = "Select valid personas"; errEl.style.display = ""; saveBtn.disabled = false; saveBtn.textContent = "Save"; return; }

  const payload = { name, xPersonaId: finalXPersonaId || undefined, instagramPersonaId: finalIGPersonaId || undefined, personaId: finalXPersonaId || finalIGPersonaId || undefined, goal, xAccounts, xKeywords, instagramAccounts, instagramKeywords, flow: [], xFlow: _campaignFlowSteps.x, instagramFlow: _campaignFlowSteps.instagram, sessionIntervalMin, sessionIntervalMax, commentCooldownMin, commentCooldownMax, xMaxCommentsPerWindow, xCommentWindowHours, igMaxCommentsPerWindow, igCommentWindowHours, xMinFollowersForSearch, igMinFollowersForSearch, xMaxPostAgeMinutes, ...(editName ? { editName } : {}) };
  try {
    if (_editingCampaignId) {
      await apiCall("PUT", `/api/campaigns/${encodeURIComponent(_editingCampaignId)}`, payload);
    } else {
      await apiCall("POST", "/api/campaigns", payload);
    }
    _pendingAiConfig = null;
    closeCampaignModal();
    await loadCampaigns();
  } catch (e) {
    errEl.textContent = e.message;
    errEl.style.display = "";
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save";
  }
}

// Check + fix follow/bell for active campaign's X accounts. Awaitable.
async function runFollowBellCheck() {
  // Ensure we have fresh campaign data
  try { await loadCampaigns(); } catch { /* non-critical */ }
  const camp = _campaigns.find(c => c.status === "active");
  if (!camp) { console.log("[followBellCheck] No active campaign"); return; }
  const xHandles = camp.xAccounts ?? [];
  console.log(`[followBellCheck] Campaign "${camp.name}" has ${xHandles.length} X accounts, verified cache has ${_verifiedFollowBell.size} entries`);
  const unchecked = xHandles.filter(h => !_verifiedFollowBell.has(h.replace(/^@/, "").toLowerCase()));
  if (!unchecked.length) {
    if (xHandles.length) showToast(`All ${xHandles.length} X accounts verified`);
    return;
  }
  console.log(`[followBellCheck] ${unchecked.length} unchecked: ${unchecked.join(", ")}`);
  if (!window.xauto.checkXFollowBell) return;

  showToast(`Preparing — checking ${unchecked.length} X account(s)...`, 5000);
  try {
    const res = await window.xauto.checkXFollowBell(unchecked);
    if (!res.ok || !res.results?.length) return;
    const actions = [];
    for (const r of res.results) {
      if (r.error) { actions.push(`@${r.handle}: error`); continue; }
      _verifiedFollowBell.add(r.handle.toLowerCase());
      apiCall("POST", "/api/state/verified-follow-bell", { handles: [r.handle.toLowerCase()] }).catch(() => {});
      if (r.alreadyOk) continue;
      const parts = [];
      if (r.followed) parts.push("followed");
      if (r.belled) parts.push("bell on");
      if (parts.length) actions.push(`@${r.handle}: ${parts.join(" + ")}`);
    }
    if (actions.length) {
      showToast(actions.join(", "), 6000);
    } else {
      showToast("All X accounts ready");
    }
  } catch { /* non-critical */ }
}

async function setCampaignStatus(id, status) {
  try {
    await apiCall("PUT", `/api/campaigns/${encodeURIComponent(id)}`, { status });
    await loadCampaigns();
  } catch (e) {
    alert(e.message);
  }
}

async function deleteCampaign(id, name) {
  if (!confirm(`Delete campaign "${name}"?`)) return;
  try {
    await apiCall("DELETE", `/api/campaigns/${encodeURIComponent(id)}`);
    await loadCampaigns();
  } catch (e) {
    alert(e.message);
  }
}

function initCampaignModals() {
  document.getElementById("addPersonaBtn")?.addEventListener("click", () => openPersonaModal(null));
  document.getElementById("personaModalClose")?.addEventListener("click", closePersonaModal);
  document.getElementById("personaModalCancel")?.addEventListener("click", closePersonaModal);
  document.getElementById("personaModalSave")?.addEventListener("click", savePersona);
  document.getElementById("personaModal")?.addEventListener("click", e => { if (e.target === e.currentTarget) closePersonaModal(); });

  document.getElementById("addCampaignBtn")?.addEventListener("click", () => openCampaignModal(null));
  document.getElementById("campaignModalClose")?.addEventListener("click", closeCampaignModal);
  document.getElementById("campaignModalCancel")?.addEventListener("click", closeCampaignModal);
  document.getElementById("campaignModalSave")?.addEventListener("click", saveCampaign);
  document.getElementById("campaignModal")?.addEventListener("click", e => { if (e.target === e.currentTarget) closeCampaignModal(); });
}

init().catch((e) => {
  console.error(`[gui] Error: ${e?.message || e}`);
  setStatus("error");
});
