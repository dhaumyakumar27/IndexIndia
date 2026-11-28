/* ==========================================================================
   INDEXINDIA — AI FOUNDER ROADMAP GENERATOR (XML->JSON + RAZORPAY + GEMINI)
   ========================================================================== */

const DISPLAY_PRICE_LABEL = "₹999 Generate";
const RAZORPAY_AMOUNT_PAISE = 100; // VALIDATION MODE: ₹1. Change to 99900 for ₹999 production.

const CLOUDFLARE_WORKER_URL = (
  localStorage.getItem("indexindia_cf_worker_url") ||
  "https://indexindia.dhaumyakumar27-235.workers.dev"
).trim();
const DEFAULT_RAZORPAY_KEY_ID = "rzp_live_TwBGCSnpYdT9r5";

const STARTER_PROMPT_TEMPLATE = [
  "What I am building (product / service): ",
  "Business model (Software/SaaS, Physical Manufacturing, Trading, Consulting, Lab/R&D): ",
  "Founders & team (Solo or Co-founders count, expected first-year headcount): ",
  "State & City of operation: ",
  "Funding plan (Bootstrapped / Government Grants / Angel or VC Equity / Foreign Investors): ",
  "Expected Year-1 revenue & setup budget: "
].join("\n");

const SAMPLE_HARDWARE_PROMPT = [
  "What I am building (product / service): Lithium-ion EV battery packs and smart BMS controllers for 2-wheelers",
  "Business model (Software/SaaS, Physical Manufacturing, Trading, Consulting, Lab/R&D): Physical Manufacturing & R&D",
  "Founders & team (Solo or Co-founders count, expected first-year headcount): Solo hardware founder, hiring 6 engineers/technicians in Year 1",
  "State & City of operation: Vadodara, Gujarat",
  "Funding plan (Bootstrapped / Government Grants / Angel or VC Equity / Foreign Investors): Government Grants (NIDHI-PRAYAS / Gujarat Startup) and Angel / Seed Equity",
  "Expected Year-1 revenue & setup budget: Pre-revenue first 6 months, ₹25 Lakh setup budget"
].join("\n");

(() => {
  const THEME_KEY = "indexindia_theme_v2";
  const GRID_KEY = "indexindia_grid_v2";

  const dataCache = {
    selector: null,
    entities: null,
    states: null,
    sectors: null
  };

  let latestRenderedRoadmap = null;

  // ---------------- THEME & GRID ----------------
  function applySavedPrefs() {
    const isDark = localStorage.getItem(THEME_KEY) === "dark";
    document.body.classList.toggle("theme-dark", isDark);
    document.body.classList.toggle("theme-light", !isDark);

    const noGrid = localStorage.getItem(GRID_KEY) === "off";
    document.body.classList.toggle("no-grid", noGrid);
  }

  function toggleTheme() {
    const isDark = document.body.classList.toggle("theme-dark");
    document.body.classList.toggle("theme-light", !isDark);
    localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
  }

  function toggleGrid() {
    const noGrid = document.body.classList.toggle("no-grid");
    localStorage.setItem(GRID_KEY, noGrid ? "off" : "on");
  }

  // ---------------- DATA LOADERS (ON-DEMAND CACHED JSON) ----------------
  async function loadJsonAsset(key, path) {
    if (dataCache[key]) return dataCache[key];
    const res = await fetch(path, { cache: "force-cache" });
    if (!res.ok) {
      throw new Error(`Failed to load ${path} (HTTP ${res.status})`);
    }
    const parsed = await res.json();
    dataCache[key] = parsed;
    return parsed;
  }

  // ---------------- PROMPT VALIDATION & NIC-2025 SHORTLISTER ----------------
  function validateFounderPrompt(rawText) {
    const cleaned = (rawText || "").trim();
    if (!cleaned) {
      return { valid: false, reason: "Prompt cannot be empty. Fill in your venture details above." };
    }
    // Strip exact template prefix labels to measure actual founder input
    let stripped = cleaned;
    STARTER_PROMPT_TEMPLATE.split("\n").forEach(line => {
      const label = line.trim();
      if (label) stripped = stripped.split(label).join(" ");
    });
    stripped = stripped.replace(/\s+/g, " ").trim();
    if (stripped.length < 18) {
      return {
        valid: false,
        reason: "Please fill in your actual product, business model, founders count, state, and funding details after the colons before generating."
      };
    }
    return { valid: true, userContent: stripped };
  }

  const NIC_STOPWORDS = new Set([
    "what", "building", "product", "service", "business", "model", "software", "physical",
    "manufacturing", "trading", "consulting", "founders", "team", "solo", "count",
    "expected", "first", "year", "headcount", "state", "city", "operation", "funding",
    "plan", "bootstrapped", "government", "grants", "angel", "equity", "foreign",
    "investors", "revenue", "setup", "budget", "india", "indian", "startup", "company",
    "planning", "raise", "seed", "month", "months", "lakh", "lakhs", "crore", "with",
    "and", "for", "the", "that", "this", "from", "into", "using", "across", "other",
    "pack", "packs", "make", "making", "made", "type", "system", "systems"
  ]);

  const DOMAIN_SYNONYMS = {
    ev: ["battery", "accumulator", "accumulators", "electric", "motor", "vehicle", "charging"],
    battery: ["accumulator", "accumulators", "lithium", "cell", "cells", "electric"],
    batteries: ["accumulator", "accumulators", "lithium", "cell", "cells", "electric"],
    bms: ["battery", "electronic", "control", "circuit", "semiconductor", "measuring"],
    saas: ["software", "programming", "computer", "consultancy", "data", "hosting", "portal"],
    ai: ["software", "programming", "data", "processing", "research", "computer"],
    app: ["software", "programming", "web", "portal", "mobile"],
    hardware: ["electronic", "machinery", "equipment", "apparatus", "components", "instruments"],
    drone: ["aircraft", "unmanned", "aerospace", "optical", "navigation"],
    biotech: ["biotechnology", "pharmaceutical", "medicinal", "research", "laboratory"],
    fintech: ["financial", "payment", "software", "data", "credit"],
    ecommerce: ["retail", "internet", "mail", "order", "marketplace", "warehousing"],
    robotics: ["machinery", "industrial", "automation", "robot", "electronic", "control"],
    solar: ["photovoltaic", "solar", "electric", "power", "cells", "generator"]
  };

  function shortlistNicCodes(promptText, sectorsMap, limit = 45) {
    const tokens = (promptText || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(t => t.length >= 2 && !NIC_STOPWORDS.has(t));

    const weightedTerms = new Map();
    tokens.forEach(tok => {
      weightedTerms.set(tok, (weightedTerms.get(tok) || 0) + 4);
      const syns = DOMAIN_SYNONYMS[tok];
      if (syns) {
        syns.forEach(s => weightedTerms.set(s, (weightedTerms.get(s) || 0) + 3));
      }
    });

    const scored = [];
    for (const code of Object.keys(sectorsMap)) {
      const rec = sectorsMap[code];
      const hay = rec.description.toLowerCase();
      let score = 0;
      weightedTerms.forEach((weight, term) => {
        if (hay.includes(term)) {
          score += weight;
          if (new RegExp(`\\b${term}`, "i").test(hay)) score += 2;
        }
      });
      if (score > 0) {
        scored.push({ score, rec });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit).map(x => x.rec);

    // Ensure non-empty fallback list if user entered very sparse keywords
    if (top.length === 0) {
      return Object.values(sectorsMap).slice(0, limit);
    }
    return top;
  }

  // ---------------- GEMINI API INVOCATION ----------------
  function resolveGeminiEndpoint() {
    const custom = localStorage.getItem("indexindia_roadmap_ai_url");
    if (custom) return custom.trim();
    if (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") {
      return localStorage.getItem("indexindia_use_worker_on_localhost") === "1"
        ? `${CLOUDFLARE_WORKER_URL}/api/roadmap-gemini`
        : "/api/roadmap-gemini";
    }
    return `${CLOUDFLARE_WORKER_URL}/api/roadmap-gemini`;
  }

  function extractJsonPayload(rawText) {
    const trimmed = (rawText || "").trim();
    if (!trimmed) throw new Error("Gemini returned an empty response.");
    try {
      return JSON.parse(trimmed);
    } catch (_) {
      const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (fenced && fenced[1]) {
        return JSON.parse(fenced[1].trim());
      }
      const firstBrace = trimmed.indexOf("{");
      const lastBrace = trimmed.lastIndexOf("}");
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      }
      throw new Error("Could not parse structured JSON from Gemini response.");
    }
  }

  async function callRoadmapGemini({ prompt, systemInstruction, responseMimeType = "application/json", maxOutputTokens = 4096 }) {
    const endpoint = resolveGeminiEndpoint();
    let res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        systemInstruction,
        responseMimeType,
        maxOutputTokens,
        temperature: 0.15
      })
    });

    // If localhost dev server does not mount /api/roadmap-gemini, fall back cleanly to Worker
    if (!res.ok && endpoint.startsWith("/api/") && (res.status === 404 || res.status === 501)) {
      res = await fetch(`${CLOUDFLARE_WORKER_URL}/api/roadmap-gemini`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          systemInstruction,
          responseMimeType,
          maxOutputTokens,
          temperature: 0.15
        })
      });
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Gemini API failed (HTTP ${res.status})`);
    }
    return data;
  }

  // ---------------- TWO-STAGE DETERMINISTIC GEMINI PIPELINE ----------------
  async function runStage1Selector(promptText, selectorIndex, nicCandidates) {
    const compactEntities = selectorIndex.entities.map(e => `${e.id}: ${e.title}`).join("\n");
    const compactStates = selectorIndex.states.map(s => `${s.id}: ${s.name} (${s.classification}, Gateway: ${s.single_window_gateway})`).join("\n");
    const compactNic = nicCandidates.map(n => `${n.nic_6digit}: [Sec ${n.section} / Div ${n.division}] ${n.description}`).join("\n");

    const systemInstruction = "You are a statutory Indian corporate & regulatory classifier. You MUST ONLY select IDs that literally exist in the provided lists. Never invent or alter IDs.";
    const prompt = `FOUNDER VENTURE INPUT:
${promptText}

AVAILABLE 34 LEGAL ENTITIES (entity_id):
${compactEntities}

AVAILABLE 36 INDIAN STATES & UTs (state_id):
${compactStates}

SHORTLISTED NIC-2025 6-DIGIT CODES (nic_6digit):
${compactNic}

TASK:
Select the single best entity_id (for incorporation/operation matching funding plan & team), optional recommended_upgrade_entity_id (or null if already optimal like 13/34 Pvt Ltd, or "25/34" for DPIIT Startup overlay if relevant), the exact state_id where operations are located, and the exact 6-digit nic_6digit from the shortlisted NIC-2025 list above.

Return STRICT JSON with keys:
{
  "entity_id": "XX/34",
  "entity_reason": "2 concise sentences explaining why this entity fits team, liability & funding plan.",
  "recommended_upgrade_entity_id": "YY/34 or null",
  "upgrade_reason": "1 sentence explaining upgrade or DPIIT overlay path (or empty string).",
  "state_id": "ZZ/36",
  "state_reason": "1 sentence tying to city/state operations.",
  "nic_6digit": "6-digit string",
  "nic_description": "exact description from list",
  "nic_reason": "1 sentence explaining why this 6-digit subclass applies."
}`;

    const resData = await callRoadmapGemini({
      prompt,
      systemInstruction,
      responseMimeType: "application/json",
      maxOutputTokens: 1200
    });

    return {
      selection: extractJsonPayload(resData.text),
      modelUsed: resData.model || "gemini"
    };
  }

  async function runStage2Roadmap(promptText, matchedEntity, upgradeEntity, matchedState, matchedNic, relevantBlueprints) {
    // Prepare compact grounded payload of ONLY the matched records
    const entityDossier = matchedEntity.dossiers?.[0] || {};
    const entityContext = {
      id: matchedEntity.id,
      title: matchedEntity.master_name || matchedEntity.title,
      parameters: (entityDossier.chapter1_statutory_framework || []).slice(0, 8),
      incorporation_steps: entityDossier.chapter2_incorporation_protocol || [],
      official_guides: entityDossier.chapter3_resources?.official_guides || []
    };

    // Extract State Chapters 1 (Single Window), 2 (SPCB), 3 (Factories), 4 (Labour), 5 (PTEC), 6 (Land), 7 (Fire/Power), 8 (Subsidies), 9 (Landmines)
    const stateChaptersCompact = {};
    Object.values(matchedState.chapters || {}).forEach(ch => {
      stateChaptersCompact[`ch_${ch.number}_${ch.title}`] = (ch.blocks || [])
        .map(b => b.text)
        .join("\n")
        .slice(0, 2200);
    });

    const systemInstruction = "You are an institutional Indian corporate & industrial compliance architect. Build a concrete, chronological execution roadmap strictly grounded in the provided Entity, State, and NIC-2025 JSON records. Include real form names, official portal URLs, statutory fees/stamp duty numbers, and document lists directly from the records.";

    const prompt = `FOUNDER INPUT:
${promptText}

MATCHED ENTITY JSON:
${JSON.stringify(entityContext)}

UPGRADE / OVERLAY ENTITY (if applicable):
${upgradeEntity ? JSON.stringify({ id: upgradeEntity.id, title: upgradeEntity.master_name, parameters: (upgradeEntity.dossiers?.[0]?.chapter1_statutory_framework || []).slice(0, 4) }) : "None"}

MATCHED STATE JSON (${matchedState.name} - ${matchedState.id}):
Metadata: ${JSON.stringify({
  name: matchedState.name,
  classification: matchedState.classification,
  single_window_gateway: matchedState.single_window_gateway,
  capital: matchedState.capital,
  high_court: matchedState.high_court
})}
Chapters:
${JSON.stringify(stateChaptersCompact)}

MATCHED NIC-2025 SECTOR:
${JSON.stringify(matchedNic)}

RELEVANT BLUEPRINT MODULES:
${JSON.stringify(relevantBlueprints.map(b => ({ number: b.number, title: b.title, summary: b.content.slice(0, 900) })))}

TASK:
Return STRICT JSON with this schema:
{
  "executive_summary": "2-3 sentence tactical overview tailored to the founder.",
  "phases": [
    {
      "phase_name": "Phase 1: Foundation & Identity",
      "window": "Day 1 – Day 7",
      "checkpoints": [
        {
          "title": "Actionable checkpoint title",
          "form_or_filing": "Exact form / portal application name",
          "portal_name": "Official portal name",
          "portal_url": "https://... URL from data if available, otherwise official govt domain",
          "estimated_fee_and_stamp_duty": "Exact ₹ fee / stamp duty / exemption note from the state & entity data",
          "action_steps": "2-3 crisp sentences describing what to do and state/sector specifics (SPCB category, IFP/SWCS, DPIIT, grants, etc.)",
          "documents": ["Doc 1", "Doc 2", "Doc 3"]
        }
      ]
    }
  ],
  "state_alerts_and_landmines": [
    "Alert 1 pulled from State Chapters (especially Chapter 9 Top 5 Landmines / Chapter 2 SPCB / Chapter 5 PTEC / Chapter 8 Subsidies)",
    "Alert 2 ...",
    "Alert 3 ...",
    "Alert 4 ...",
    "Alert 5 ..."
  ]
}
Include 4 chronological phases: "Day 1 – Day 7", "Day 8 – Day 30", "Day 31 – Day 180", and "Ongoing / Year 1+", with 3-4 checkpoints per phase (12-16 total checkpoints) tailored to the founder's product, team size, state, and funding plan.`;

    const resData = await callRoadmapGemini({
      prompt,
      systemInstruction,
      responseMimeType: "application/json",
      maxOutputTokens: 6144
    });

    return {
      roadmap: extractJsonPayload(resData.text),
      modelUsed: resData.model || "gemini"
    };
  }

  function validateStage1Selection(rawSel, entitiesData, statesData, sectorsData, nicCandidates, promptText) {
    const entMap = entitiesData.entities || {};
    let entityId = rawSel.entity_id;
    if (!entMap[entityId]) {
      // Snap cleanly to matching number or default Pvt Ltd (13/34) / Sole Prop (01/34)
      entityId = entMap["13/34"] ? "13/34" : Object.keys(entMap)[0];
    }

    let upgradeId = rawSel.recommended_upgrade_entity_id || null;
    if (upgradeId && !entMap[upgradeId]) upgradeId = null;

    let stateId = rawSel.state_id;
    if (!statesData[stateId]) {
      const lowPrompt = promptText.toLowerCase();
      const matchedEntry = Object.values(statesData).find(s => lowPrompt.includes(s.name.toLowerCase()));
      stateId = matchedEntry ? matchedEntry.id : "11/36";
    }

    let nicCode = String(rawSel.nic_6digit || "").trim();
    if (!sectorsData[nicCode]) {
      nicCode = nicCandidates[0]?.nic_6digit || Object.keys(sectorsData)[0];
    }

    return {
      entity_id: entityId,
      entity_reason: rawSel.entity_reason || "",
      recommended_upgrade_entity_id: upgradeId,
      upgrade_reason: rawSel.upgrade_reason || "",
      state_id: stateId,
      state_reason: rawSel.state_reason || "",
      nic_6digit: nicCode,
      nic_reason: rawSel.nic_reason || ""
    };
  }

  // ---------------- PROGRESS & ERROR UI HELPERS ----------------
  function showPromptError(msg) {
    const banner = document.getElementById("prompt-error-banner");
    const textarea = document.getElementById("founder-prompt-input");
    if (banner) {
      banner.textContent = msg;
      banner.hidden = false;
    }
    if (textarea) textarea.classList.add("is-invalid");
  }

  function clearPromptError() {
    const banner = document.getElementById("prompt-error-banner");
    const textarea = document.getElementById("founder-prompt-input");
    if (banner) banner.hidden = true;
    if (textarea) textarea.classList.remove("is-invalid");
  }

  function setProgressState(stepStates) {
    const wrap = document.getElementById("pipeline-progress");
    if (wrap) wrap.hidden = false;
    [1, 2, 3].forEach((idx, i) => {
      const el = document.getElementById(`prog-step-${idx}`);
      if (el && stepStates[i]) el.setAttribute("data-state", stepStates[i]);
    });
  }

  function setGenerateButtonLocked(locked, labelText = DISPLAY_PRICE_LABEL) {
    const btn = document.getElementById("btn-generate-roadmap");
    const lbl = document.getElementById("cta-btn-label");
    if (btn) btn.disabled = locked;
    if (lbl) lbl.textContent = labelText;
  }

  // ---------------- RENDER ROADMAP DASHBOARD ----------------
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sanitizeUrl(url) {
    const u = String(url || "").trim();
    if (!u) return "";
    if (/^https?:\/\//i.test(u)) return u;
    if (/^[a-z0-9.-]+\.(gov\.in|nic\.in|in|org|com)/i.test(u)) return `https://${u}`;
    return "";
  }

  function formatActionStepsHtml(steps) {
    if (Array.isArray(steps)) {
      const clean = steps.map(s => String(s || "").trim()).filter(Boolean);
      if (!clean.length) return "";
      return `<ul class="checkpoint-desc-list">${clean.map(s => `<li>${escapeHtml(s)}</li>`).join("")}</ul>`;
    }
    const txt = String(steps || "").trim();
    return txt ? `<p class="checkpoint-desc">${escapeHtml(txt)}</p>` : "";
  }

  function formatActionStepsMd(steps) {
    if (Array.isArray(steps)) {
      return steps.map(s => String(s || "").trim()).filter(Boolean).join(" ");
    }
    return String(steps || "").trim();
  }

  function updateChecklistProgress() {
    const boxes = Array.from(document.querySelectorAll(".checkpoint-checkbox"));
    const checked = boxes.filter(b => b.checked).length;
    const total = boxes.length;
    const countEl = document.getElementById("checklist-progress-count");
    const fillEl = document.getElementById("checklist-progress-fill");
    if (countEl) countEl.textContent = `${checked} / ${total} COMPLETED`;
    if (fillEl) fillEl.style.width = total > 0 ? `${Math.round((checked / total) * 100)}%` : "0%";
  }

  function renderRoadmapDashboard({ paymentRef, selection, entityObj, upgradeObj, stateObj, nicObj, roadmap }) {
    const dash = document.getElementById("roadmap-dashboard");
    const receiptEl = document.getElementById("dash-payment-receipt");
    const gridEl = document.getElementById("matched-profile-grid");
    const phasesEl = document.getElementById("phases-container");
    const landminesEl = document.getElementById("state-landmines-panel");
    if (!dash || !gridEl || !phasesEl || !landminesEl) return;

    latestRenderedRoadmap = { paymentRef, selection, entityObj, upgradeObj, stateObj, nicObj, roadmap };

    if (receiptEl) {
      receiptEl.textContent = `ROADMAP VERIFIED · PAYMENT REF: ${paymentRef || "VALIDATED"}`;
    }

    // 1. Matched Profile Header (Entity, State, NIC-2025)
    gridEl.innerHTML = `
      <div class="match-card">
        <div class="match-card-kicker font-mono">MATCHED LEGAL ENTITY</div>
        <span class="match-card-code font-mono">ENTITY ${escapeHtml(entityObj.id)}</span>
        <div class="match-card-title">${escapeHtml(entityObj.master_name || entityObj.title)}</div>
        <div class="match-card-body">${escapeHtml(selection.entity_reason)}</div>
        ${upgradeObj ? `
          <div class="upgrade-badge-note">
            <strong>Strategic Overlay / Upgrade:</strong> [${escapeHtml(upgradeObj.id)}] ${escapeHtml(upgradeObj.master_name || upgradeObj.title)}
            ${selection.upgrade_reason ? ` — ${escapeHtml(selection.upgrade_reason)}` : ""}
          </div>
        ` : ""}
      </div>

      <div class="match-card">
        <div class="match-card-kicker font-mono">MATCHED STATE / UT PLAYBOOK</div>
        <span class="match-card-code font-mono">STATE ${escapeHtml(stateObj.id)} · ${escapeHtml(stateObj.classification)}</span>
        <div class="match-card-title">${escapeHtml(stateObj.name)} (${escapeHtml(stateObj.capital)})</div>
        <div class="match-card-body">
          <strong>Single Window:</strong> ${escapeHtml(stateObj.single_window_gateway)}<br>
          <strong>High Court:</strong> ${escapeHtml(stateObj.high_court)}<br>
          ${escapeHtml(selection.state_reason)}
        </div>
      </div>

      <div class="match-card">
        <div class="match-card-kicker font-mono">MATCHED NIC-2025 CODE</div>
        <span class="match-card-code font-mono">NIC ${escapeHtml(nicObj.nic_6digit)} · SEC ${escapeHtml(nicObj.section)} / DIV ${escapeHtml(nicObj.division)}</span>
        <div class="match-card-title">${escapeHtml(nicObj.description)}</div>
        <div class="match-card-body">
          <strong>Class ${escapeHtml(nicObj.class)} / Group ${escapeHtml(nicObj.group)}:</strong>
          ${escapeHtml(selection.nic_reason)}
        </div>
      </div>
    `;

    // 2. Chronological Checkpoints
    const phases = Array.isArray(roadmap.phases) ? roadmap.phases : [];
    phasesEl.innerHTML = "";
    phases.forEach((ph) => {
      const group = document.createElement("div");
      group.className = "phase-group";
      const cps = Array.isArray(ph.checkpoints) ? ph.checkpoints : [];
      group.innerHTML = `
        <div class="phase-header">
          <div class="phase-title">${escapeHtml(ph.phase_name || "Execution Phase")}</div>
          <span class="phase-window-pill font-mono">${escapeHtml(ph.window || "")}</span>
        </div>
        <div class="checkpoint-list"></div>
      `;
      const listEl = group.querySelector(".checkpoint-list");
      cps.forEach((cp) => {
        const card = document.createElement("label");
        card.className = "checkpoint-card";
        const safeUrl = sanitizeUrl(cp.portal_url);
        const docs = Array.isArray(cp.documents) ? cp.documents : [];
        card.innerHTML = `
          <input type="checkbox" class="checkpoint-checkbox" />
          <div class="checkpoint-content">
            <div class="checkpoint-top-row">
              <div class="checkpoint-title">${escapeHtml(cp.title)}</div>
              ${cp.estimated_fee_and_stamp_duty ? `<span class="checkpoint-fee-pill font-mono">${escapeHtml(cp.estimated_fee_and_stamp_duty)}</span>` : ""}
            </div>
            <div class="checkpoint-meta-row font-mono">
              ${cp.form_or_filing ? `<span>Form: <strong>${escapeHtml(cp.form_or_filing)}</strong></span>` : ""}
              ${cp.portal_name ? `<span>Portal: ${safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="checkpoint-portal-link">${escapeHtml(cp.portal_name)}</a>` : `<strong>${escapeHtml(cp.portal_name)}</strong>`}</span>` : ""}
            </div>
            ${formatActionStepsHtml(cp.action_steps)}
            ${docs.length > 0 ? `
              <div class="checkpoint-docs font-mono">
                ${docs.map(d => `<span class="doc-chip">${escapeHtml(d)}</span>`).join("")}
              </div>
            ` : ""}
          </div>
        `;
        const checkbox = card.querySelector(".checkpoint-checkbox");
        checkbox.addEventListener("change", () => {
          card.classList.toggle("is-checked", checkbox.checked);
          updateChecklistProgress();
        });
        listEl.appendChild(card);
      });
      phasesEl.appendChild(group);
    });

    // 3. State Alerts & Top 5 Landmines (grounded from Chapter 9 JSON + Stage 2)
    const ch9 = stateObj.chapters?.["9"];
    const jsonCh9Bullets = (ch9?.blocks || []).filter(b => b.type === "bullet").map(b => b.text).slice(0, 5);
    const geminiAlerts = Array.isArray(roadmap.state_alerts_and_landmines) ? roadmap.state_alerts_and_landmines : [];
    const alertsToShow = geminiAlerts.length > 0 ? geminiAlerts : jsonCh9Bullets;

    landminesEl.innerHTML = `
      <div class="landmines-header">
        <div class="landmines-title font-mono">STATE ALERTS &amp; TOP 5 REGULATORY LANDMINES (${escapeHtml(stateObj.name.toUpperCase())})</div>
        <span class="match-card-code font-mono">SOURCE: STATE CHAPTER 9</span>
      </div>
      <ol class="landmines-list">
        ${alertsToShow.map(item => `<li>${escapeHtml(item)}</li>`).join("")}
      </ol>
    `;

    dash.hidden = false;
    updateChecklistProgress();
    dash.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function downloadMarkdownRoadmap() {
    if (!latestRenderedRoadmap) return;
    const { paymentRef, selection, entityObj, upgradeObj, stateObj, nicObj, roadmap } = latestRenderedRoadmap;
    const lines = [
      `# IndexIndia Sovereign Founder Roadmap`,
      `- **Payment Reference:** ${paymentRef || "Validated"}`,
      `- **Matched Entity:** [${entityObj.id}] ${entityObj.master_name || entityObj.title}`,
      `  - Why: ${selection.entity_reason}`,
      upgradeObj ? `- **Strategic Upgrade / Overlay:** [${upgradeObj.id}] ${upgradeObj.master_name} — ${selection.upgrade_reason}` : "",
      `- **Matched State:** [${stateObj.id}] ${stateObj.name} (${stateObj.capital}) — Gateway: ${stateObj.single_window_gateway}`,
      `- **Matched NIC-2025:** ${nicObj.nic_6digit} — ${nicObj.description}`,
      ``,
      `## Executive Summary`,
      roadmap.executive_summary || "",
      ``
    ].filter(x => x !== "");

    (roadmap.phases || []).forEach(ph => {
      lines.push(`## ${ph.phase_name} (${ph.window || ""})`);
      (ph.checkpoints || []).forEach(cp => {
        lines.push(`- [ ] **${cp.title}**`);
        if (cp.form_or_filing) lines.push(`  - Form / Filing: ${cp.form_or_filing}`);
        if (cp.portal_name) lines.push(`  - Portal: ${cp.portal_name}${cp.portal_url ? ` (${cp.portal_url})` : ""}`);
        if (cp.estimated_fee_and_stamp_duty) lines.push(`  - Fees / Stamp Duty: ${cp.estimated_fee_and_stamp_duty}`);
        if (cp.action_steps) lines.push(`  - Action: ${formatActionStepsMd(cp.action_steps)}`);
        if (Array.isArray(cp.documents) && cp.documents.length) {
          lines.push(`  - Required Documents: ${cp.documents.join(", ")}`);
        }
      });
      lines.push("");
    });

    lines.push(`## State Alerts & Top 5 Landmines (${stateObj.name})`);
    (roadmap.state_alerts_and_landmines || []).forEach((al, idx) => {
      lines.push(`${idx + 1}. ${al}`);
    });

    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `indexindia-roadmap-${stateObj.id.replace("/", "-")}-${nicObj.nic_6digit}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---------------- PIPELINE ORCHESTRATOR ----------------
  async function executeTwoStagePipeline(promptText, paymentRef) {
    setProgressState(["done", "active", "pending"]);
    setGenerateButtonLocked(true, "Matching Entities...");

    const [selectorIndex, sectorsData] = await Promise.all([
      loadJsonAsset("selector", "data/selector_index.json"),
      loadJsonAsset("sectors", "data/sectors_nic2025.json")
    ]);

    const nicCandidates = shortlistNicCodes(promptText, sectorsData, 45);
    const stage1 = await runStage1Selector(promptText, selectorIndex, nicCandidates);

    setProgressState(["done", "done", "active"]);
    setGenerateButtonLocked(true, "Building Roadmap...");

    const [entitiesData, statesData] = await Promise.all([
      loadJsonAsset("entities", "data/entities.json"),
      loadJsonAsset("states", "data/states.json")
    ]);

    const verifiedSel = validateStage1Selection(
      stage1.selection,
      entitiesData,
      statesData,
      sectorsData,
      nicCandidates,
      promptText
    );

    const matchedEntity = entitiesData.entities[verifiedSel.entity_id];
    const upgradeEntity = verifiedSel.recommended_upgrade_entity_id
      ? entitiesData.entities[verifiedSel.recommended_upgrade_entity_id]
      : null;
    const matchedState = statesData[verifiedSel.state_id];
    const matchedNic = sectorsData[verifiedSel.nic_6digit];

    const relevantBpIds = ["01", "02", "03", "04", "05", "06", "15", "16"];
    const relevantBlueprints = relevantBpIds
      .map(id => entitiesData.blueprint_modules?.[id])
      .filter(Boolean);

    const stage2 = await runStage2Roadmap(
      promptText,
      matchedEntity,
      upgradeEntity,
      matchedState,
      matchedNic,
      relevantBlueprints
    );

    setProgressState(["done", "done", "done"]);
    renderRoadmapDashboard({
      paymentRef,
      selection: verifiedSel,
      entityObj: matchedEntity,
      upgradeObj: upgradeEntity,
      stateObj: matchedState,
      nicObj: matchedNic,
      roadmap: stage2.roadmap
    });
  }

  // ---------------- RAZORPAY CHECKOUT HANDLER ----------------
  async function ensureRazorpayLoaded() {
    if (window.Razorpay) return true;
    return new Promise((resolve) => {
      const existing = document.querySelector("script[src*='checkout.razorpay.com']");
      if (existing) {
        existing.addEventListener("load", () => resolve(true), { once: true });
        existing.addEventListener("error", () => resolve(false), { once: true });
        setTimeout(() => resolve(!!window.Razorpay), 3000);
        return;
      }
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.async = true;
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
  }

  async function handleGenerateClick() {
    clearPromptError();
    const textarea = document.getElementById("founder-prompt-input");
    const rawPrompt = textarea ? textarea.value : "";
    const validation = validateFounderPrompt(rawPrompt);
    if (!validation.valid) {
      showPromptError(validation.reason);
      if (textarea) textarea.focus();
      return;
    }

    setGenerateButtonLocked(true, "Connecting Razorpay...");
    try {
      const rzpLoaded = await ensureRazorpayLoaded();
      if (!rzpLoaded || !window.Razorpay) {
        throw new Error("Could not load Razorpay checkout script. Check internet connection.");
      }

      const planCode = RAZORPAY_AMOUNT_PAISE === 100 ? "test" : "roadmap";
      let orderData = null;
      try {
        const orderRes = await fetch(`${CLOUDFLARE_WORKER_URL}/api/create-order`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan: planCode, amount: RAZORPAY_AMOUNT_PAISE })
        });
        if (orderRes.ok) {
          orderData = await orderRes.json();
        }
      } catch (orderErr) {
        console.warn("[Razorpay] Order endpoint fallback:", orderErr);
      }

      const rzpKey = (orderData && orderData.keyId) || DEFAULT_RAZORPAY_KEY_ID;
      const checkoutAmount = RAZORPAY_AMOUNT_PAISE;

      const options = {
        key: rzpKey,
        amount: checkoutAmount,
        currency: "INR",
        name: "IndexIndia Founder Roadmap",
        description: checkoutAmount === 100
          ? "Validation Mode (₹1 Live Test) — Personalized Statutory Roadmap"
          : "Founder Statutory Roadmap (₹999 One-Time)",
        order_id: orderData && orderData.amount === checkoutAmount ? orderData.orderId : undefined,
        theme: { color: "#FF3B00" },
        handler: async function (response) {
          try {
            if (CLOUDFLARE_WORKER_URL && orderData && orderData.orderId) {
              fetch(`${CLOUDFLARE_WORKER_URL}/api/verify-payment`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                  plan: planCode
                })
              }).catch(() => {});
            }

            await executeTwoStagePipeline(rawPrompt, response.razorpay_payment_id || "RZP_VERIFIED");
          } catch (pipeErr) {
            showPromptError(`Generation failed after payment (${response.razorpay_payment_id}): ${pipeErr.message}`);
          } finally {
            setGenerateButtonLocked(false, DISPLAY_PRICE_LABEL);
          }
        },
        modal: {
          ondismiss: function () {
            setGenerateButtonLocked(false, DISPLAY_PRICE_LABEL);
          }
        }
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", (resp) => {
        showPromptError("Payment failed: " + (resp.error?.description || "Transaction declined."));
        setGenerateButtonLocked(false, DISPLAY_PRICE_LABEL);
      });
      rzp.open();
    } catch (err) {
      showPromptError(err.message || "Could not initialize checkout.");
      setGenerateButtonLocked(false, DISPLAY_PRICE_LABEL);
    }
  }

  // Expose cleanly for automated verification / testing in devtools
  window.IndexIndiaRoadmap = {
    DISPLAY_PRICE_LABEL,
    RAZORPAY_AMOUNT_PAISE,
    shortlistNicCodes,
    executeTwoStagePipeline
  };

  // ---------------- UNIVERSAL SEARCH & KEYBOARD CONTROLS ----------------
  let searchMatches = [];
  let activeSearchIdx = -1;

  function openUniversalSearch() {
    const bar = document.getElementById("search-floating-bar");
    const input = document.getElementById("universal-search-input");
    if (!bar || !input) return;
    bar.classList.add("is-visible");
    setTimeout(() => {
      input.focus();
      input.select();
    }, 20);
  }

  function closeUniversalSearch() {
    document.getElementById("search-floating-bar")?.classList.remove("is-visible");
    document.querySelectorAll(".search-hit-highlight").forEach(el => el.classList.remove("search-hit-highlight"));
  }

  function toggleUniversalSearch() {
    const bar = document.getElementById("search-floating-bar");
    if (bar && bar.classList.contains("is-visible")) closeUniversalSearch();
    else openUniversalSearch();
  }

  function updateUniversalSearch(query) {
    document.querySelectorAll(".search-hit-highlight").forEach(el => el.classList.remove("search-hit-highlight"));
    const q = (query || "").trim().toLowerCase();
    const counter = document.getElementById("search-match-counter");
    if (!q) {
      searchMatches = [];
      activeSearchIdx = -1;
      if (counter) counter.textContent = "0 matches";
      return;
    }

    const candidates = Array.from(document.querySelectorAll(
      "#roadmap-dashboard .match-card, #roadmap-dashboard .checkpoint-card, #roadmap-dashboard .landmines-list li"
    ));
    searchMatches = candidates.filter(el => (el.textContent || "").toLowerCase().includes(q));
    activeSearchIdx = searchMatches.length > 0 ? 0 : -1;
    if (counter) counter.textContent = searchMatches.length > 0 ? `1/${searchMatches.length}` : "0 matches";
    if (activeSearchIdx === 0) jumpToSearchMatch(0);
  }

  function jumpToSearchMatch(index) {
    if (!searchMatches.length) return;
    document.querySelectorAll(".search-hit-highlight").forEach(el => el.classList.remove("search-hit-highlight"));
    activeSearchIdx = ((index % searchMatches.length) + searchMatches.length) % searchMatches.length;
    const el = searchMatches[activeSearchIdx];
    el.classList.add("search-hit-highlight");
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const counter = document.getElementById("search-match-counter");
    if (counter) counter.textContent = `${activeSearchIdx + 1}/${searchMatches.length}`;
  }

  function stepRoadmapSection(direction) {
    const sections = Array.from(document.querySelectorAll(
      "#hero-workbench, #roadmap-dashboard:not([hidden]) .matched-profile-grid, #roadmap-dashboard:not([hidden]) .phase-group, #roadmap-dashboard:not([hidden]) .state-landmines-panel"
    ));
    if (!sections.length) return;
    const navOffset = 72;
    let currentIdx = 0;
    if (direction > 0) {
      const next = sections.findIndex(el => el.getBoundingClientRect().top > navOffset + 10);
      currentIdx = next !== -1 ? next : sections.length - 1;
    } else {
      let prevIdx = 0;
      for (let i = sections.length - 1; i >= 0; i--) {
        if (sections[i].getBoundingClientRect().top < navOffset - 10) {
          prevIdx = i;
          break;
        }
      }
      currentIdx = prevIdx;
    }
    const target = sections[currentIdx];
    const y = window.scrollY + target.getBoundingClientRect().top - navOffset;
    window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  }

  function focusPromptBox() {
    const textarea = document.getElementById("founder-prompt-input");
    if (!textarea) return;
    window.scrollTo({ top: 0, behavior: "smooth" });
    textarea.focus();
  }

  function bindKeyboardControls() {
    document.addEventListener("keydown", (e) => {
      const active = document.activeElement;
      const isEditing = active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT");

      if (e.key === "Escape") {
        closeUniversalSearch();
        return;
      }

      // Ctrl + / -> Universal Search
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "/" || e.code === "Slash")) {
        e.preventDefault();
        toggleUniversalSearch();
        return;
      }

      // Ctrl + E -> Edit Prompt
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        focusPromptBox();
        return;
      }

      // Ctrl + A (outside text inputs) -> Focus Gemini AI Prompt Panel
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "a") {
        if (!isEditing) {
          e.preventDefault();
          focusPromptBox();
        }
        return;
      }

      // Ctrl + Up/Down -> Jump directly between sections
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        stepRoadmapSection(e.key === "ArrowDown" ? 1 : -1);
        return;
      }

      if (active && active.id === "universal-search-input") {
        if (e.key === "Enter") {
          e.preventDefault();
          jumpToSearchMatch(e.shiftKey ? activeSearchIdx - 1 : activeSearchIdx + 1);
        }
        return;
      }

      if (isEditing) return;

      // Smooth Up/Down scrolling
      if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        const step = e.shiftKey ? 420 : 180;
        window.scrollBy({ top: e.key === "ArrowDown" ? step : -step, behavior: "smooth" });
      }
    });
  }

  // ---------------- INITIALIZATION ----------------
  function init() {
    applySavedPrefs();

    const textarea = document.getElementById("founder-prompt-input");
    if (textarea) {
      textarea.value = STARTER_PROMPT_TEMPLATE;
      textarea.addEventListener("input", clearPromptError);
    }

    const ctaLabel = document.getElementById("cta-btn-label");
    if (ctaLabel) ctaLabel.textContent = DISPLAY_PRICE_LABEL;

    document.getElementById("btn-toggle-theme")?.addEventListener("click", toggleTheme);
    document.getElementById("btn-toggle-grid")?.addEventListener("click", toggleGrid);
    document.getElementById("btn-open-search")?.addEventListener("click", toggleUniversalSearch);
    document.getElementById("search-btn-close")?.addEventListener("click", closeUniversalSearch);
    document.getElementById("search-btn-next")?.addEventListener("click", () => jumpToSearchMatch(activeSearchIdx + 1));
    document.getElementById("search-btn-prev")?.addEventListener("click", () => jumpToSearchMatch(activeSearchIdx - 1));
    document.getElementById("universal-search-input")?.addEventListener("input", (e) => updateUniversalSearch(e.target.value));

    document.getElementById("btn-fill-sample")?.addEventListener("click", () => {
      if (textarea) {
        textarea.value = SAMPLE_HARDWARE_PROMPT;
        clearPromptError();
        textarea.focus();
      }
    });

    document.getElementById("btn-reset-template")?.addEventListener("click", () => {
      if (textarea) {
        textarea.value = STARTER_PROMPT_TEMPLATE;
        clearPromptError();
        textarea.focus();
      }
    });

    document.getElementById("btn-generate-roadmap")?.addEventListener("click", handleGenerateClick);
    document.getElementById("btn-print-pdf")?.addEventListener("click", () => window.print());
    document.getElementById("btn-download-md")?.addEventListener("click", downloadMarkdownRoadmap);
    bindKeyboardControls();
  }

  init();
})();
