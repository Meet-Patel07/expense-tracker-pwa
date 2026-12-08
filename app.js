const $ = (s) => $d.querySelector(s),
  $d = document;
const LEGACY_KEY = "ex.v1",
  AUTH_SESSION_KEY = "ex.auth.session.v1";
const DEFAULT_WALLETS = [
  { id: "upi", label: "UPI", icon: "📱", kind: "bank", opening: 0, limit: 0, dueDay: 0 },
  { id: "cash", label: "Cash", icon: "💵", kind: "cash", opening: 0, limit: 0, dueDay: 0 },
  { id: "card", label: "Card", icon: "💳", kind: "credit", opening: 0, limit: 0, dueDay: 0 },
];
const COLS = [
    "#6366f1",
    "#ec4899",
    "#f59e0b",
    "#10b981",
    "#06b6d4",
    "#ef4444",
    "#8b5cf6",
    "#64748b",
    "#84cc16",
    "#f97316",
  ];
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function getWallets() {
  const list = Array.isArray(S?.cfg?.wallets) && S.cfg.wallets.length
    ? S.cfg.wallets
    : DEFAULT_WALLETS.map((w) => ({
        ...w,
        opening: Number(S?.cfg?.walletOpening?.[w.id]) || 0,
      }));
  return list.map((w) => ({
    id: String(w.id || "upi"),
    label: String(w.label || "Wallet").slice(0, 32),
    icon: String(w.icon || "💳").slice(0, 8),
    kind: ["bank", "upi", "cash", "credit"].includes(w.kind) ? w.kind : "bank",
    opening: Number(w.opening) || 0,
    limit: Math.max(0, Number(w.limit) || 0),
    dueDay: Math.min(31, Math.max(0, Math.round(Number(w.dueDay) || 0))),
  }));
}
const walletInfo = (id) => {
  const list = getWallets();
  return list.find((w) => w.id === id) || list[0] || DEFAULT_WALLETS[0];
};

let KEY = LEGACY_KEY;
let S = { cats: [], tx: [], goals: [], udhar: [], cfg: {}, updatedAt: 0 };
let GROUPS = [];
let activeGroupId = "";
let guardBypass = false;
let currentUser = null;
let planTab = "budgets";
let selectedRepDay = null;
let selectedHeatmapDay = null;
let selectedRepCat = null;
let txSelectMode = false;
let selectedTxIds = new Set();
let lastRenderedTxIds = [];
let lastQuickTap = { key: "", ts: 0 };
let pinUnlocked = false;
let pinFlow = "unlock";
let pinBuffer = "";
let pinFirstEntry = "";
let firebaseAuth = null;
let firestoreDb = null;
let draftReceipt = "";
let settlingUdharId = "";
let pendingCsvRows = [];
let hiddenAt = 0;
const ACCENTS = [
  { id: "indigo", a: "#6366f1", a2: "#8b5cf6", label: "Indigo" },
  { id: "emerald", a: "#10b981", a2: "#059669", label: "Emerald" },
  { id: "rose", a: "#ec4899", a2: "#f43f5e", label: "Rose" },
  { id: "amber", a: "#f59e0b", a2: "#ea580c", label: "Amber" },
  { id: "cyan", a: "#06b6d4", a2: "#2563eb", label: "Cyan" },
];
const RECEIPT_DB = "ex.receipts.v1";
const RECEIPT_STORE = "receipts";
let receiptDbPromise = null;

function openReceiptDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (receiptDbPromise) return receiptDbPromise;
  receiptDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(RECEIPT_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RECEIPT_STORE)) {
          db.createObjectStore(RECEIPT_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
  return receiptDbPromise;
}

async function saveReceiptBlob(id, dataUrl) {
  if (!id || !dataUrl) return;
  const db = await openReceiptDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(RECEIPT_STORE, "readwrite");
      tx.objectStore(RECEIPT_STORE).put(dataUrl, id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

async function getReceiptBlob(id) {
  if (!id) return "";
  const db = await openReceiptDb();
  if (!db) return "";
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(RECEIPT_STORE, "readonly");
      const req = tx.objectStore(RECEIPT_STORE).get(id);
      req.onsuccess = () => resolve(req.result || "");
      req.onerror = () => resolve("");
    } catch (e) {
      resolve("");
    }
  });
}

async function deleteReceiptBlob(id) {
  if (!id) return;
  const db = await openReceiptDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(RECEIPT_STORE, "readwrite");
      tx.objectStore(RECEIPT_STORE).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

async function clearAllReceiptBlobs() {
  const db = await openReceiptDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(RECEIPT_STORE, "readwrite");
      tx.objectStore(RECEIPT_STORE).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

async function getAllReceiptBlobs() {
  const db = await openReceiptDb();
  if (!db) return {};
  return new Promise((resolve) => {
    const out = {};
    try {
      const tx = db.transaction(RECEIPT_STORE, "readonly");
      const req = tx.objectStore(RECEIPT_STORE).openCursor();
      req.onsuccess = (ev) => {
        const cursor = ev.target.result;
        if (cursor) {
          out[String(cursor.key)] = cursor.value;
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => resolve(out);
    } catch (e) {
      resolve(out);
    }
  });
}

async function migrateInlineReceipts() {
  const inline = (S.tx || []).filter((t) => t.id && t.receipt);
  if (!inline.length) return;
  const db = await openReceiptDb();
  if (!db) return;
  let moved = false;
  for (const t of inline) {
    const ok = await saveReceiptBlob(t.id, t.receipt);
    if (ok) {
      t.hasReceipt = true;
      t.receipt = "";
      moved = true;
    }
  }
  if (moved) save(true);
}

let firestoreUnsubs = [];
let firestorePersistenceTried = false;
let cloudShadow = null;
let cloudSyncTimer = null;
let applyingRemote = false;
let syncState = "local";

function ensureDefaultState() {
  S = Object.assign(
    { cats: [], tx: [], goals: [], udhar: [], cfg: {}, updatedAt: 0 },
    S,
  );
  if (!Array.isArray(S.cats)) S.cats = [];
  if (!Array.isArray(S.tx)) S.tx = [];
  if (!Array.isArray(S.goals)) S.goals = [];
  if (!Array.isArray(S.udhar)) S.udhar = [];
  S.cfg = Object.assign(
    {
      theme: "auto",
      accent: "indigo",
      cur: "₹",
      budget: 0,
      lastTab: "home",
      noSpendDays: [],
      privacy: false,
      reminder9pm: false,
      presets: null,
      walletOpening: { upi: 0, cash: 0, card: 0 },
      wallets: null,
      budgetRollover: false,
      pinHash: "",
      bioCredId: "",
      autoLock: false,
      lang: "en",
      pdfScope: "all",
    },
    S.cfg,
  );
  if (!Array.isArray(S.cfg.noSpendDays)) S.cfg.noSpendDays = [];
  if (!S.cfg.walletOpening || typeof S.cfg.walletOpening !== "object") {
    S.cfg.walletOpening = { upi: 0, cash: 0, card: 0 };
  }
  if (!Array.isArray(S.cfg.wallets) || !S.cfg.wallets.length) {
    S.cfg.wallets = DEFAULT_WALLETS.map((w) => ({
      ...w,
      opening: Number(S.cfg.walletOpening[w.id]) || 0,
    }));
  }

  if (!S.cats.length) {
    [
      ["Food", "🍔"],
      ["Transport", "🚗"],
      ["Bills", "🧾"],
      ["Shopping", "🛍️"],
      ["Health", "💊"],
      ["Fun", "🎬"],
      ["Other", "📦"],
    ].forEach(([n, i], k) =>
      S.cats.push({
        id: uid(),
        name: n,
        icon: i,
        type: "exp",
        budget: 0,
        color: COLS[k],
      }),
    );
    [
      ["Salary", "💼"],
      ["Other income", "💰"],
    ].forEach(([n, i], k) =>
      S.cats.push({
        id: uid(),
        name: n,
        icon: i,
        type: "inc",
        budget: 0,
        color: COLS[3 + k],
      }),
    );
  }
}

function loadUserData(userId) {
  KEY = `ex.u.${userId}`;
  let raw = localStorage.getItem(KEY);
  if (!raw && !localStorage.getItem("ex.v1.migrated")) {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      raw = legacy;
      try {
        localStorage.setItem(KEY, legacy);
        localStorage.setItem("ex.v1.migrated", "1");
      } catch (e) {}
    }
  }
  S = { cats: [], tx: [], goals: [], udhar: [], cfg: {} };
  if (raw) {
    try {
      S = Object.assign(S, JSON.parse(raw));
    } catch (e) {}
  }
  ensureDefaultState();
  ensureIncomeCategories();
  ensureDefaultPresets();
  const repaired = repairOrphanedCategories();
  tab = ["home", "tx", "bud", "rep", "set"].includes(S.cfg.lastTab)
    ? S.cfg.lastTab
    : "home";
  off = 0;
  selectedRepDay = null;
  selectedHeatmapDay = null;
  selectedRepCat = null;
  loadGroupsData(userId);
  save(!repaired);
  migrateInlineReceipts();
}

let tab = "home",
  off = 0,
  ft = "all",
  xt = "exp",
  xw = "upi",
  xc = "",
  ed = null,
  ce = null,
  ge = null,
  ue = null,
  ut = "rec",
  manualCatPicked = false,
  anim = true,
  tt,
  undoSnap;
const save = (skipCloud = false) => {
  if (!skipCloud) S.updatedAt = Date.now();
  try {
    localStorage.setItem(KEY, JSON.stringify(S));
  } catch (e) {}
  if (!skipCloud && !applyingRemote) scheduleCloudPush();
};
const haptic = (ms = 10) => {
  try {
    navigator.vibrate?.(ms);
  } catch (e) {}
};
function parseAmount(raw) {
  const cleaned = String(raw || "").replace(/\s+/g, "");
  if (!cleaned) return NaN;
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[+-](?:\d+(?:\.\d+)?|\.\d+))*$/.test(cleaned)) {
    return NaN;
  }
  const parts = cleaned.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)/g);
  if (!parts) return NaN;
  const total = parts.reduce((sum, part) => sum + Number(part), 0);
  const rounded = Math.round(total * 100) / 100;
  return Number.isFinite(rounded) && rounded > 0 ? rounded : NaN;
}

/* Add default income categories for existing and new users */
function ensureIncomeCategories() {
  const defaults = [
    ["Freelance", "💻"],
    ["Business income", "🏪"],
    ["Investment returns", "📈"],
    ["Rental income", "🏠"],
    ["Interest income", "🏦"],
    ["Gifts received", "🎁"],
    ["Cashback", "💳"],
  ];

  let changed = false;

  defaults.forEach(([name, icon], index) => {
    const exists = S.cats.some(
      (c) =>
        c.type === "inc" && c.name.trim().toLowerCase() === name.toLowerCase(),
    );

    if (!exists) {
      S.cats.push({
        id: uid(),
        name,
        icon,
        type: "inc",
        budget: 0,
        color: COLS[(index + 3) % COLS.length],
      });

      changed = true;
    }
  });

  if (changed) {
    save();
  }
}

const snap = () =>
  JSON.stringify({ c: S.cats, t: S.tx, g: S.goals, u: S.udhar });
const p2 = (n) => String(n).padStart(2, "0");
const ymd = (d) =>
  d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
const dt = (s) => new Date(s + "T00:00:00");
function formatTransactionDateTime(t) {
  const date = dt(t.date).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  const timestamp = Number(t.ts);
  const time =
    Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp).toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        })
      : "Time not recorded";

  return `${date} · ${time}`;
}
fd = (d) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const col = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : "#64748b");
const money = (n) =>
  (n < 0 ? "−" : "") +
  S.cfg.cur +
  (Math.round(Math.abs(n) * 100) / 100).toLocaleString(undefined, {
    maximumFractionDigits: 2,
  });
const cat = (id) =>
  S.cats.find((c) => c.id === id) || {
    name: "(deleted)",
    icon: "❔",
    color: "#94a3b8",
    budget: 0,
    type: "exp",
  };
const sumT = (l, ty) =>
  l.filter((t) => t.type === ty).reduce((a, t) => a + t.amt, 0);
const ms = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth() + off, 1);
};
const month = () =>
  S.tx.filter((t) => t.date.startsWith(ymd(ms()).slice(0, 7)));
const pbar = (v, b) =>
  `<div class="pb"><div class="${v > b ? "over" : v >= b * 0.75 ? "warn" : "ok"}" style="width:${Math.min(100, (v / b) * 100)}%"></div></div>`;
function addMonth(s, day) {
  const d = dt(s);
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  d.setDate(
    Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()),
  );
  return ymd(d);
}
function advanceRecDate(s, freq, day) {
  if (freq === "daily") {
    const d = dt(s);
    d.setDate(d.getDate() + 1);
    return ymd(d);
  }
  if (freq === "weekly") {
    const d = dt(s);
    d.setDate(d.getDate() + 7);
    return ymd(d);
  }
  if (freq === "yearly") {
    const d = dt(s);
    d.setFullYear(d.getFullYear() + 1);
    return ymd(d);
  }
  return addMonth(s, day || dt(s).getDate());
}
function fmtDay(d) {
  const t = ymd(new Date());
  if (d === t) return "Today";
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (d === ymd(y)) return "Yesterday";
  return dt(d).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "short",
  });
}
function runRec() {
  const t0 = ymd(new Date());
  let ch = false;
  S.tx
    .filter((t) => t.rep && t.nxt && !t.repPaused)
    .forEach((t) => {
      let g = 0;
      while (t.nxt <= t0 && g++ < 60) {
        S.tx.push({
          id: uid(),
          ts: Date.now(),
          type: t.type,
          amt: t.amt,
          cat: t.cat,
          wallet: t.wallet || "upi",
          date: t.nxt,
          note: t.note,
          rep: "",
          nxt: "",
        });
        t.nxt = advanceRecDate(t.nxt, t.rep, t.rday);
        ch = true;
      }
    });
  if (ch) save();
}
function toast(msg, sn) {
  $("#tm").textContent = msg;
  undoSnap = sn;
  $("#undo").hidden = !sn;
  $("#toast").classList.add("show");
  clearTimeout(tt);
  tt = setTimeout(() => $("#toast").classList.remove("show"), 4500);
}
$("#undo").onclick = () => {
  if (undoSnap) {
    const d = JSON.parse(undoSnap);
    S.cats = d.c || S.cats;
    S.tx = d.t || S.tx;
    if (Array.isArray(d.g)) S.goals = d.g;
    if (Array.isArray(d.u)) S.udhar = d.u;
    save();
    render();
  }
  $("#toast").classList.remove("show");
};

function extractTags(note) {
  const matches = String(note || "").match(/(?:^|\s)(#[A-Za-z0-9_]{2,24})/g);
  if (!matches) return [];
  return [...new Set(matches.map((m) => m.trim().toLowerCase()))];
}

function trow(t, i, selectable = false) {
  const isXfer = t.type === "xfer";
  const c = isXfer
    ? { name: "Transfer", icon: "⇄", color: "#6366f1" }
    : cat(t.cat);
  const w = walletInfo(t.wallet);
  const wTo = isXfer ? walletInfo(t.toWallet || "cash") : null;
  const tags = extractTags(t.note);
  const li = $d.createElement("li");
  const inc = t.type === "inc";
  const isSel = selectable && selectedTxIds.has(t.id);

  li.style.setProperty("--i", Math.min(i, 8));
  if (isSel) li.classList.add("tx-sel");

  li.innerHTML = `
    ${selectable ? `<input type="checkbox" class="tx-check" aria-label="Select transaction" ${isSel ? "checked" : ""} />` : ""}
    <div class="ic" style="background:${col(c.color)}22">
      ${esc(c.icon)}
    </div>

    <div class="b">
      <div class="t">${esc(
        t.note || (isXfer ? `${w.label} → ${wTo.label}` : c.name),
      )}${tags
        .map(
          (tg) =>
            `<button type="button" class="tag-pill" data-tag="${esc(tg)}">${esc(tg)}</button>`,
        )
        .join("")}</div>
      <div class="m">
        ${
          isXfer
            ? `${esc(w.icon)} ${esc(w.label)} → ${esc(wTo.icon)} ${esc(wTo.label)}`
            : `${esc(c.name)} · ${esc(w.icon)} ${esc(w.label)}`
        } · ${esc(formatTransactionDateTime(t))}
        ${t.rep ? ` · 🔁 ${esc(t.rep)}` : ""}${
          t.hasReceipt || t.receipt
            ? ` <button type="button" class="receipt-badge" title="View receipt">📎 Receipt</button>`
            : ""
        }
      </div>
    </div>

    <div class="r">
      <b class="${inc ? "pos" : isXfer ? "xfer-badge" : ""}">
        ${isXfer ? "⇄ " : inc ? "+" : "−"}${money(t.amt)}
      </b>
    </div>
  `;

  let startX = 0;
  let startY = 0;
  let dx = 0;
  let swiping = false;
  let blockClick = false;

  if (!selectable) {
    li.addEventListener(
      "touchstart",
      (ev) => {
        if (ev.touches.length !== 1) return;
        startX = ev.touches[0].clientX;
        startY = ev.touches[0].clientY;
        dx = 0;
        swiping = false;
      },
      { passive: true },
    );

    li.addEventListener(
      "touchmove",
      (ev) => {
        if (ev.touches.length !== 1) return;
        const curX = ev.touches[0].clientX - startX;
        const curY = ev.touches[0].clientY - startY;
        if (!swiping && Math.abs(curX) > 14 && Math.abs(curX) > Math.abs(curY) * 1.4) {
          swiping = true;
          li.classList.add("swiping");
        }
        if (swiping) {
          dx = Math.max(-110, Math.min(110, curX));
          li.style.transform = `translateX(${dx}px)`;
          li.style.opacity = String(Math.max(0.45, 1 - Math.abs(dx) / 180));
        }
      },
      { passive: true },
    );

    li.addEventListener("touchend", () => {
      li.classList.remove("swiping");
      li.style.transform = "";
      li.style.opacity = "";
      if (!swiping) return;
      if (dx <= -72) {
        blockClick = true;
        const sn = snap();
        S.tx = S.tx.filter((x) => x.id !== t.id);
        deleteReceiptBlob(t.id);
        save();
        haptic(14);
        render();
        toast("Deleted (swiped)", sn);
      } else if (dx >= 72) {
        blockClick = true;
        const sn = snap();
        const todayStr = ymd(new Date());
        S.tx.push({
          ...t,
          id: uid(),
          ts: Date.now(),
          date: todayStr,
          rep: "",
          nxt: "",
        });
        if (t.type === "exp") clearNoSpendForDate(todayStr);
        save();
        haptic(12);
        render();
        toast(`Repeated ${t.note || c.name} today ✔`, sn);
      }
      swiping = false;
    });
  }

  li.querySelectorAll(".tag-pill[data-tag]").forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      if (selectable) return;
      fillTagFilter();
      if ($("#txTag")) $("#txTag").value = btn.dataset.tag;
      setTab("tx");
    };
  });

  const recBadge = li.querySelector(".receipt-badge");
  if (recBadge && (t.hasReceipt || t.receipt)) {
    recBadge.onclick = async (ev) => {
      ev.stopPropagation();
      if (selectable) return;
      const url = t.receipt || (await getReceiptBlob(t.id));
      if (url) openReceiptPreview(url);
      else toast("Receipt photo unavailable offline on this device");
    };
  }

  li.onclick = () => {
    if (selectable) {
      if (selectedTxIds.has(t.id)) selectedTxIds.delete(t.id);
      else selectedTxIds.add(t.id);
      rTx();
      return;
    }
    if (blockClick) {
      blockClick = false;
      return;
    }
    editX(t.id);
  };
  return li;
}

function fillCategoryFilter(selector) {
  const select = $(selector);
  if (!select) return;

  const previous = select.value;

  select.innerHTML =
    '<option value="all">All categories</option>' +
    S.cats
      .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)
      .join("");

  select.value = [...select.options].some((option) => option.value === previous)
    ? previous
    : "all";
}

function fillTagFilter() {
  const select = $("#txTag");
  if (!select) return;
  const previous = select.value;
  const tagSet = new Set();
  S.tx.forEach((t) => extractTags(t.note).forEach((tg) => tagSet.add(tg)));
  const tags = [...tagSet].sort((a, b) => a.localeCompare(b));
  select.innerHTML =
    '<option value="all">All #tags</option>' +
    tags.map((tg) => `<option value="${esc(tg)}">${esc(tg)}</option>`).join("");
  select.value = [...select.options].some((option) => option.value === previous)
    ? previous
    : "all";
}

function onElement(selector, event, handler) {
  const element = $(selector);

  if (!element) {
    console.error(`Missing HTML element: ${selector}`);
    return;
  }

  element.addEventListener(event, handler);
}

function matchesAmountRange(t, minSelector, maxSelector) {
  const minValue = $(minSelector).value;
  const maxValue = $(maxSelector).value;

  if (minValue !== "" && t.amt < Number(minValue)) return false;
  if (maxValue !== "" && t.amt > Number(maxValue)) return false;

  return true;
}

function sortTransactions(list, sort) {
  const rows = [...list];

  switch (sort) {
    case "amount-desc":
      return rows.sort(
        (a, b) =>
          b.amt - a.amt ||
          b.date.localeCompare(a.date) ||
          (b.ts || 0) - (a.ts || 0),
      );

    case "amount-asc":
      return rows.sort(
        (a, b) =>
          a.amt - b.amt ||
          b.date.localeCompare(a.date) ||
          (b.ts || 0) - (a.ts || 0),
      );

    case "oldest":
      return rows.sort(
        (a, b) => a.date.localeCompare(b.date) || (a.ts || 0) - (b.ts || 0),
      );

    case "newest":
    default:
      return rows.sort(
        (a, b) => b.date.localeCompare(a.date) || (b.ts || 0) - (a.ts || 0),
      );
  }
}

const byCat = (l) => {
  const by = {};
  l.filter((t) => t.type === "exp").forEach(
    (t) => (by[t.cat] = (by[t.cat] || 0) + t.amt),
  );
  return by;
};

function clearNoSpendForDate(dateStr) {
  if (!Array.isArray(S.cfg.noSpendDays)) return;
  const next = S.cfg.noSpendDays.filter((d) => d !== dateStr);
  if (next.length !== S.cfg.noSpendDays.length) {
    S.cfg.noSpendDays = next;
  }
}

function calcStreak() {
  const activeDates = new Set(S.tx.map((t) => t.date));
  (S.cfg.noSpendDays || []).forEach((d) => activeDates.add(d));

  const today = new Date();
  const todayStr = ymd(today);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = ymd(yesterday);

  let cursor = null;
  if (activeDates.has(todayStr)) cursor = new Date(today);
  else if (activeDates.has(yesterdayStr)) cursor = new Date(yesterday);
  else return { count: 0, activeToday: false };

  let count = 0;
  while (count < 3650 && activeDates.has(ymd(cursor))) {
    count++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { count, activeToday: activeDates.has(todayStr) };
}

function findCategoryByHint(hints, type = "exp") {
  const pool = S.cats.filter((c) => c.type === type);
  for (const h of hints) {
    const match = pool.find((c) => c.name.toLowerCase().includes(h));
    if (match) return match;
  }
  return pool[0] || null;
}

const NOTE_CATEGORY_RULES = [
  { cat: "food", keys: ["chai", "tea", "coffee", "swiggy", "zomato", "lunch", "dinner", "breakfast", "snack", "pizza", "burger", "food", "tiffin", "nashta", "milk", "dahi"] },
  { cat: "transport", keys: ["uber", "ola", "rapido", "auto", "rickshaw", "metro", "bus", "train", "petrol", "diesel", "fuel", "cab", "parking", "toll"] },
  { cat: "bills", keys: ["bill", "electricity", "light", "wifi", "internet", "recharge", "jio", "airtel", "rent", "gas", "water", "emi", "broadband"] },
  { cat: "shopping", keys: ["amazon", "flipkart", "myntra", "blinkit", "zepto", "instamart", "dmart", "grocery", "groceries", "mall", "clothes", "shoes", "shop"] },
  { cat: "health", keys: ["med", "medicine", "pharmacy", "doctor", "clinic", "hospital", "gym", "protein", "health", "checkup"] },
  { cat: "fun", keys: ["movie", "netflix", "spotify", "prime", "game", "bookmyshow", "outing", "party", "trip", "concert"] },
  { cat: "salary", keys: ["salary", "stipend", "payday", "wages"] },
  { cat: "freelance", keys: ["freelance", "client", "project", "invoice", "upwork", "fiverr"] },
  { cat: "cashback", keys: ["cashback", "reward", "refund"] },
];

function suggestCategoryFromNote(note, type) {
  const lower = String(note || "").toLowerCase();
  if (!lower.trim()) return null;
  for (const rule of NOTE_CATEGORY_RULES) {
    if (rule.keys.some((k) => lower.includes(k))) {
      const target = S.cats.find(
        (c) => c.type === type && c.name.toLowerCase().includes(rule.cat),
      );
      if (target) return target.id;
    }
  }
  return null;
}

function defaultCategoryForType(type) {
  const recent = [...S.tx]
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .find((t) => t.type === type && S.cats.some((c) => c.id === t.cat && c.type === type));
  if (recent) return recent.cat;
  return S.cats.find((c) => c.type === type)?.id || "";
}

function ensureDefaultPresets() {
  if (Array.isArray(S.cfg.presets)) return;
  const defaults = [
    { icon: "☕", label: "Chai", amt: 20, wallet: "upi", hints: ["food", "other"] },
    { icon: "🛺", label: "Auto", amt: 50, wallet: "cash", hints: ["transport", "other"] },
    { icon: "🍽️", label: "Lunch", amt: 120, wallet: "upi", hints: ["food", "other"] },
    { icon: "🛒", label: "Groceries", amt: 200, wallet: "upi", hints: ["shopping", "food", "other"] },
  ];
  S.cfg.presets = defaults
    .map((d) => {
      const c = findCategoryByHint(d.hints, "exp");
      if (!c) return null;
      return {
        id: uid(),
        icon: d.icon,
        label: d.label,
        amt: d.amt,
        catId: c.id,
        wallet: d.wallet,
      };
    })
    .filter(Boolean);
}

function buildQuickPresets() {
  ensureDefaultPresets();
  const presets = [];
  const latest = [...S.tx]
    .filter((t) => t.type === "exp" || t.type === "inc")
    .sort((a, b) => b.date.localeCompare(a.date) || (b.ts || 0) - (a.ts || 0))[0];
  if (latest) {
    const lc = cat(latest.cat);
    presets.push({
      key: `last-${latest.id}`,
      label: `↻ ${latest.note || lc.name}`,
      icon: lc.icon,
      type: latest.type,
      amt: latest.amt,
      catId: latest.cat,
      wallet: latest.wallet || "upi",
      note: latest.note || lc.name,
    });
  }

  (S.cfg.presets || []).forEach((d) => {
    const c = S.cats.find((x) => x.id === d.catId) || findCategoryByHint(["other"], "exp");
    if (!c) return;
    const dup = presets.some(
      (p) => p.type === c.type && p.amt === d.amt && p.note.toLowerCase() === d.label.toLowerCase(),
    );
    if (!dup) {
      presets.push({
        key: `pre-${d.id}`,
        label: d.label,
        icon: d.icon || c.icon,
        type: c.type || "exp",
        amt: d.amt,
        catId: c.id,
        wallet: d.wallet || "upi",
        note: d.label,
      });
    }
  });

  return presets.slice(0, 6);
}

const INCOME_MAGIC_KEYS = [
  "salary",
  "stipend",
  "freelance",
  "cashback",
  "refund",
  "bonus",
  "income",
  "received",
  "dividend",
  "gift",
];

function parseMagicInput(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;

  const lowerFull = text.toLowerCase();
  const isBankSms =
    /(?:paid|debited|credited|received|sent|spent|withdrawn|a\/c|acct|rs\.?|inr|₹|via upi)/i.test(
      text,
    ) && text.split(/\s+/).length >= 4;

  if (isBankSms) {
    const curMatch = text.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i);
    const numMatch =
      curMatch || text.match(/\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d{1,2})?)\b/);
    const amt = numMatch
      ? Math.round(Number(numMatch[1].replace(/,/g, "")) * 100) / 100
      : NaN;
    if (Number.isFinite(amt) && amt > 0) {
      const isInc = /\b(credited|received|deposited|refund|cashback|salary)\b/i.test(
        lowerFull,
      );
      const type = isInc ? "inc" : "exp";
      let wallet = "upi";
      if (/\b(cash|atm|withdrawn)\b/i.test(lowerFull)) wallet = "cash";
      else if (/\b(card|visa|mastercard|rupay|debit card|credit card)\b/i.test(lowerFull))
        wallet = "card";

      const merchMatch = text.match(
        /\b(?:to|at|for|from)\s+([A-Za-z0-9][A-Za-z0-9 &._-]{1,28}?)(?:\s+(?:via|on|using|ref|utr|upi|avl|bal)\b|[.,;]|$)/i,
      );
      const note = (merchMatch?.[1] || (isInc ? "Bank Credit" : "UPI Payment")).trim();
      const catId =
        suggestCategoryFromNote(note, type) || defaultCategoryForType(type);
      if (catId) return { type, amt, wallet, catId, note };
    }
  }

  const tokens = text.split(/\s+/);
  let amt = NaN;
  let wallet = "upi";
  const noteParts = [];

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (!Number.isFinite(amt)) {
      const candidate = parseAmount(tok.replace(/,/g, "").replace(/^(?:rs\.?|inr|₹)/i, ""));
      if (Number.isFinite(candidate)) {
        amt = candidate;
        continue;
      }
    }
    if (["upi", "gpay", "phonepe", "paytm"].includes(lower)) {
      wallet = "upi";
      continue;
    }
    if (["cash", "nakad"].includes(lower)) {
      wallet = "cash";
      continue;
    }
    if (["card", "bank", "debit", "credit"].includes(lower)) {
      wallet = "card";
      continue;
    }
    noteParts.push(tok);
  }

  if (!Number.isFinite(amt) || amt <= 0) return null;
  const note = noteParts.join(" ").trim();
  const lowerNote = note.toLowerCase();
  const type = INCOME_MAGIC_KEYS.some((k) => lowerNote.includes(k)) ? "inc" : "exp";
  const catId =
    suggestCategoryFromNote(note, type) || defaultCategoryForType(type);
  if (!catId) return null;

  return {
    type,
    amt,
    wallet,
    catId,
    note: note || cat(catId).name,
  };
}

function renderUpcomingBills() {
  const box = $("#hUpcoming");
  if (!box) return;
  const today = new Date();
  const todayStr = ymd(today);
  const limit = new Date(today);
  limit.setDate(limit.getDate() + 7);
  const limitStr = ymd(limit);

  const upcoming = S.tx
    .filter((t) => t.rep && t.nxt && !t.repPaused && t.nxt >= todayStr && t.nxt <= limitStr)
    .sort((a, b) => a.nxt.localeCompare(b.nxt));

  if (!upcoming.length) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }

  box.hidden = false;
  box.innerHTML = upcoming
    .map((t) => {
      const c = cat(t.cat);
      const diff = Math.round((dt(t.nxt) - dt(todayStr)) / 86400000);
      const when = diff === 0 ? "today" : diff === 1 ? "tomorrow" : `in ${diff}d`;
      return `<button type="button" class="upcoming-pill"><span>🔔</span><span><b>${esc(t.note || c.name)}</b> ${money(t.amt)} · ${when}</span></button>`;
    })
    .join("");
  box.querySelectorAll(".upcoming-pill").forEach((pill) => {
    pill.onclick = () => {
      planTab = "subs";
      setTab("bud");
    };
  });
}

function logQuickPreset(preset) {
  const nowTs = Date.now();
  const tapSig = `${preset.type}|${preset.amt}|${preset.catId}|${String(preset.note || "").trim().toLowerCase()}`;
  if (lastQuickTap.key === tapSig && nowTs - lastQuickTap.ts < 1500) {
    toast("Already logged just now!");
    return;
  }
  lastQuickTap = { key: tapSig, ts: nowTs };

  const todayStr = ymd(new Date());
  const sn = snap();
  const entry = {
    id: uid(),
    ts: nowTs,
    type: preset.type,
    amt: preset.amt,
    cat: preset.catId,
    wallet: preset.wallet || "upi",
    date: todayStr,
    note: preset.note,
    rep: "",
    nxt: "",
  };
  S.tx.push(entry);
  if (entry.type === "exp") clearNoSpendForDate(todayStr);
  runRec();
  save();
  haptic(12);
  render();
  toast(`Logged ${preset.icon} ${preset.note} · ${money(preset.amt)}`, sn);
}

function updateFilterBadges() {
  const hActive =
    $("#hType").value !== "all" ||
    $("#hCat").value !== "all" ||
    $("#hSort").value !== "newest" ||
    $("#hMin").value !== "" ||
    $("#hMax").value !== "";
  $("#hFilterBadge").hidden = !hActive;

  const txActive =
    $("#txCat").value !== "all" ||
    $("#txWallet").value !== "all" ||
    ($("#txTag")?.value || "all") !== "all" ||
    $("#txSort").value !== "newest" ||
    $("#txFrom").value !== "" ||
    $("#txTo").value !== "" ||
    $("#txMin").value !== "" ||
    $("#txMax").value !== "";
  $("#txFilterBadge").hidden = !txActive;
}

function walletBalances(list = S.tx) {
  const wallets = getWallets();
  const map = {};
  wallets.forEach((w) => {
    map[w.id] = Number(w.opening) || 0;
  });
  const fallbackId = wallets[0]?.id || "upi";
  list.forEach((t) => {
    const key = map[t.wallet] !== undefined ? t.wallet : fallbackId;
    if (t.type === "xfer") {
      const toKey = map[t.toWallet] !== undefined ? t.toWallet : fallbackId;
      map[key] -= t.amt;
      map[toKey] += t.amt;
    } else {
      map[key] += t.type === "inc" ? t.amt : -t.amt;
    }
  });
  return map;
}

function fillWalletSelects() {
  const wallets = getWallets();
  const optsHtml = wallets
    .map((w) => `<option value="${esc(w.id)}">${esc(w.icon)} ${esc(w.label)}</option>`)
    .join("");

  const txW = $("#txWallet");
  if (txW) {
    const prev = txW.value || "all";
    txW.innerHTML = '<option value="all">All wallets</option>' + optsHtml;
    txW.value = [...txW.options].some((o) => o.value === prev) ? prev : "all";
  }

  ["#xWFrom", "#xWTo", "#uSettleWallet", "#pWallet"].forEach((sel) => {
    const el = $(sel);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = optsHtml;
    if ([...el.options].some((o) => o.value === prev)) el.value = prev;
  });

  const xW = $("#xW");
  if (xW) {
    xW.innerHTML = wallets
      .map(
        (w) =>
          `<button type="button" data-w="${esc(w.id)}">${esc(w.icon)} ${esc(w.label)}</button>`,
      )
      .join("");
    xW.querySelectorAll("button[data-w]").forEach((b) => {
      b.onclick = () => setW(b.dataset.w);
    });
    setW(xw);
  }
}

function renderWalletStrip() {
  const box = $("#hWallets");
  if (!box) return;
  const wallets = getWallets();
  const bal = walletBalances(S.tx);
  box.innerHTML = wallets
    .map((w) => {
      const v = bal[w.id] || 0;
      let ccHtml = "";
      if (w.kind === "credit" && w.limit > 0) {
        const used = v < 0 ? Math.abs(v) : 0;
        const pct = Math.min(100, Math.round((used / w.limit) * 100));
        const cls = pct >= 80 ? "over" : pct >= 30 ? "warn" : "";
        const dueTxt = w.dueDay ? ` · Due ${w.dueDay}` : "";
        ccHtml = `<div class="cc-bar-wrap"><span class="cc-meta">${pct}% limit${dueTxt}</span><div class="cc-bar ${cls}"><i style="width:${pct}%"></i></div></div>`;
      }
      return `<button type="button" class="wallet-pill wallet-pill-card" title="Tap to manage wallets"><div><span>${esc(w.icon)} ${esc(w.label)}</span> <b class="${v < 0 ? "danger-txt" : ""}">${money(v)}</b></div>${ccHtml}</button>`;
    })
    .join("");
  box.querySelectorAll(".wallet-pill").forEach((pill) => {
    pill.onclick = openWalletBalancesModal;
  });
}

function renderInsight(l, E) {
  const box = $("#hInsight");
  if (!box) return;

  if (!l.length) {
    box.hidden = false;
    box.innerHTML = `<span>💡</span><span><b>Quick tip:</b> Upar ⚡ Quick log se 1-tap mein roz ka kharch add kar sakte ho.</span>`;
    return;
  }

  const B = +S.cfg.budget || 0;
  const top = Object.entries(byCat(l)).sort((a, b) => b[1] - a[1])[0];

  if (B && E > B && top) {
    const tc = cat(top[0]);
    box.hidden = false;
    box.innerHTML = `<span>⚠️</span><span>Monthly budget cross hua — sabse zyada spend <b>${esc(tc.icon)} ${esc(tc.name)}</b> (${money(top[1])}) par hai.</span>`;
    return;
  }

  if (off === 0) {
    const now = new Date();
    const day = now.getDate();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevPrefix = ymd(prev).slice(0, 7);
    const prevSameWindow = S.tx.filter(
      (t) =>
        t.type === "exp" &&
        t.date.startsWith(prevPrefix) &&
        Number(t.date.slice(8)) <= day,
    );
    const prevE = sumT(prevSameWindow, "exp");
    if (prevE > 0 && E > 0) {
      const diffPct = Math.round(((E - prevE) / prevE) * 100);
      if (diffPct <= -5) {
        box.hidden = false;
        box.innerHTML = `<span>📉</span><span>Badhiya! Pichle mahine ke pehle ${day} dino se <b>${Math.abs(diffPct)}% kam</b> kharch hua hai.</span>`;
        return;
      }
      if (diffPct >= 5) {
        box.hidden = false;
        box.innerHTML = `<span>📈</span><span>Is mahine ab tak pichle mahine ke same days se <b>${diffPct}% zyada</b> spend chal raha hai.</span>`;
        return;
      }
    }
  }

  if (top && E > 0) {
    const tc = cat(top[0]);
    const pct = Math.round((top[1] / E) * 100);
    box.hidden = false;
    box.innerHTML = `<span>🏆</span><span>Top category: <b>${esc(tc.icon)} ${esc(tc.name)}</b> (${pct}% of this month's spend).</span>`;
    return;
  }

  box.hidden = true;
}

function rHome() {
  const l = month(),
    I = sumT(l, "inc"),
    E = sumT(l, "exp"),
    B = +S.cfg.budget || 0;
  $("#bal").textContent = money(I - E);
  $("#hI").textContent = money(I);
  $("#hE").textContent = money(E);

  // Daily streak badge
  const streak = calcStreak();
  const streakEl = $("#hStreak");
  if (streakEl) {
    streakEl.hidden = false;
    streakEl.textContent = streak.count
      ? `🔥 ${streak.count}d streak`
      : "✨ Start streak";
    streakEl.classList.toggle("active", streak.activeToday);
  }

  // Daily Pulse: Today's Spend & Safe-to-Spend / day
  const now = new Date();
  const todayStr = ymd(now);
  const m = ms();
  const dim = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const pulseEl = $("#hPulse");
  if (pulseEl) {
    const langDict = I18N[S.cfg?.lang] || I18N.en;
    if (off === 0) {
      const todaySpent = sumT(
        S.tx.filter((t) => t.date === todayStr),
        "exp",
      );
      const daysLeft = Math.max(1, dim - now.getDate() + 1);
      if (B > 0) {
        const rem = B - E;
        const safeDay = rem > 0 ? rem / daysLeft : 0;
        const statusCls = rem <= 0 ? "danger-txt" : todaySpent > safeDay ? "warn-txt" : "ok-txt";
        pulseEl.innerHTML =
          `<span>${esc(langDict.todaySpent)}<b>${money(todaySpent)}</b></span>` +
          `<span>${esc(langDict.safeDay)}<b class="${statusCls}">${rem > 0 ? money(safeDay) : money(0)}</b></span>`;
      } else {
        const avg = E / Math.max(1, now.getDate());
        pulseEl.innerHTML =
          `<span>${esc(langDict.todaySpent)}<b>${money(todaySpent)}</b></span>` +
          `<span>${esc(langDict.avgDay)}<b>${money(avg)}</b></span>`;
      }
    } else {
      pulseEl.innerHTML =
        `<span>${esc(langDict.avgDay)}<b>${money(E / dim)}</b></span>` +
        `<span>Entries<b>${l.length}</b></span>`;
    }
  }

  $("#hBud").innerHTML = B
    ? `<div class="m2">${money(E)} of ${money(B)} budget · ${E > B ? money(E - B) + " over" : money(B - E) + " left"}</div>` +
      pbar(E, B)
    : '<div class="m2">Set a monthly budget in the Budgets tab</div>';

  // Quick log bar & No-Spend Day button
  const qWrap = $("#hQuickWrap");
  const qBox = $("#hQuick");
  const noSpendBtn = $("#hNoSpend");
  if (qWrap && qBox) {
    const presets = buildQuickPresets();
    qBox.innerHTML = "";
    presets.forEach((p) => {
      const btn = $d.createElement("button");
      btn.type = "button";
      btn.className = "qchip";
      btn.innerHTML = `<span>${esc(p.icon)}</span><span>${esc(p.label)}</span><b>${money(p.amt)}</b>`;
      btn.onclick = () => logQuickPreset(p);
      qBox.append(btn);
    });
    const customBtn = $d.createElement("button");
    customBtn.type = "button";
    customBtn.className = "qchip qchip-custom";
    customBtn.textContent = "＋ Custom";
    customBtn.onclick = () => editX("");
    qBox.append(customBtn);

    const editPreBtn = $d.createElement("button");
    editPreBtn.type = "button";
    editPreBtn.className = "qchip qchip-custom";
    editPreBtn.textContent = "⚙️ Edit";
    editPreBtn.onclick = openPresetsModal;
    qBox.append(editPreBtn);
  }

  renderUpcomingBills();

  if (noSpendBtn) {
    const spentToday = S.tx.some((t) => t.date === todayStr && t.type === "exp");
    const markedNoSpend = (S.cfg.noSpendDays || []).includes(todayStr);
    if (off === 0 && !spentToday) {
      noSpendBtn.hidden = false;
      noSpendBtn.classList.toggle("done", markedNoSpend);
      noSpendBtn.textContent = markedNoSpend ? "🎉 No-Spend Day ✔" : "🎉 Mark No-Spend Day";
    } else {
      noSpendBtn.hidden = true;
    }
  }

  renderInsight(l, E);
  renderWalletStrip();

  const rows = Object.entries(byCat(l))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  $("#hTop").innerHTML = rows.length
    ? rows
        .map(([id, v]) => {
          const c = cat(id);
          return `<div class="br"><div class="bt"><span>${esc(c.icon)} ${esc(c.name)}</span><b>${money(v)}</b></div>${c.budget ? pbar(v, c.budget) : `<div class="pb"><div style="width:${(v / E) * 100}%;background:${col(c.color)}"></div></div>`}</div>`;
        })
        .join("")
    : '<p class="empty">No spending this month</p>';
  fillCategoryFilter("#hCat");

  const ul = $("#hRec");
  ul.innerHTML = "";

  const homeType = $("#hType").value;
  const homeCat = $("#hCat").value;
  const homeSort = $("#hSort").value;

  let rec = l.filter(
    (t) =>
      (homeType === "all" || t.type === homeType) &&
      (homeCat === "all" || t.cat === homeCat) &&
      matchesAmountRange(t, "#hMin", "#hMax"),
  );

  rec = sortTransactions(rec, homeSort).slice(0, 5);

  rec.forEach((t, i) => ul.append(trow(t, i)));

  $("#hEmpty").hidden = l.length > 0;
  $("#hFilterEmpty").hidden = rec.length > 0 || l.length === 0;
  updateFilterBadges();
}
function rTx() {
  fillCategoryFilter("#txCat");
  fillTagFilter();

  const q = $("#q").value.trim().toLowerCase();
  const type = $("#fT").value;
  const category = $("#txCat").value;
  const wallet = $("#txWallet").value;
  const tag = $("#txTag")?.value || "all";
  const sort = $("#txSort").value;
  const from = $("#txFrom").value;
  const to = $("#txTo").value;

  const source = from || to ? S.tx : month();

  let rows = source.filter((t) => {
    const categoryName = cat(t.cat).name;
    const txWallet = t.wallet || "upi";
    const searchableText = `${t.note || ""} ${categoryName}`.toLowerCase();

    if (type !== "all" && t.type !== type) return false;
    if (category !== "all" && t.cat !== category) return false;
    if (wallet !== "all" && txWallet !== wallet) return false;
    if (tag !== "all" && !extractTags(t.note).includes(tag)) return false;
    if (q && !searchableText.includes(q)) return false;
    if (from && t.date < from) return false;
    if (to && t.date > to) return false;

    return matchesAmountRange(t, "#txMin", "#txMax");
  });

  const tagBanner = $("#txTagBanner");
  if (tagBanner) {
    if (tag !== "all") {
      const tagSpent = sumT(rows, "exp");
      const tagInc = sumT(rows, "inc");
      tagBanner.hidden = false;
      tagBanner.innerHTML = `<span>🏷️ <b>${esc(tag)}</b> · ${rows.length} entr${rows.length === 1 ? "y" : "ies"} · Spent <b>${money(tagSpent)}</b>${tagInc ? ` · In <b>${money(tagInc)}</b>` : ""}</span><button type="button" id="clearTagFilter">✕ Clear</button>`;
      $("#clearTagFilter").onclick = () => {
        $("#txTag").value = "all";
        rTx();
      };
    } else {
      tagBanner.hidden = true;
    }
  }

  rows = sortTransactions(rows, sort);
  lastRenderedTxIds = rows.map((t) => t.id);

  const selToggle = $("#txSelectToggle");
  const bulkBar = $("#txBulkBar");
  if (selToggle) {
    selToggle.textContent = txSelectMode ? "Done" : "☑ Select";
    selToggle.classList.toggle("pri", txSelectMode);
  }
  if (bulkBar) {
    bulkBar.hidden = !txSelectMode;
    const validSelected = [...selectedTxIds].filter((id) =>
      lastRenderedTxIds.includes(id),
    );
    $("#txBulkCount").textContent = `${validSelected.length} selected`;
    $("#txDeleteSel").disabled = validSelected.length === 0;
  }

  const box = $("#txl");
  box.innerHTML = "";

  if (sort === "amount-desc" || sort === "amount-asc") {
    const ul = document.createElement("ul");
    ul.className = "list";

    rows.forEach((t, i) => ul.append(trow(t, i, txSelectMode)));
    box.append(ul);
  } else {
    const groups = {};

    rows.forEach((t) => {
      (groups[t.date] ||= []).push(t);
    });

    Object.keys(groups)
      .sort((a, b) =>
        sort === "oldest" ? a.localeCompare(b) : b.localeCompare(a),
      )
      .forEach((date) => {
        const dayRows = groups[date];
        const expenses = sumT(dayRows, "exp");
        const heading = document.createElement("div");

        heading.className = "gh";
        heading.innerHTML =
          `<span>${fmtDay(date)}</span>` +
          `<b>${expenses ? "−" + money(expenses) : ""}</b>`;

        box.append(heading);

        const ul = document.createElement("ul");
        ul.className = "list";

        dayRows.forEach((t, i) => ul.append(trow(t, i, txSelectMode)));
        box.append(ul);
      });
  }

  $("#tEmpty").hidden = rows.length > 0;
  updateFilterBadges();
}
function crow(c, sp, i, rollover = 0) {
  const li = $d.createElement("li");
  const effBudget = c.type === "exp" && c.budget ? Number(c.budget) + rollover : 0;
  const rollBadge =
    rollover > 0 ? `<span class="rollover-badge">+${money(rollover)} rollover</span>` : "";
  li.style.setProperty("--i", Math.min(i, 8));
  li.innerHTML = `<div class="ic" style="background:${col(c.color)}22">${esc(c.icon)}</div><div class="b"><div class="t">${esc(c.name)}${rollBadge}</div><div class="m">${c.type === "exp" ? (effBudget ? money(sp) + " of " + money(effBudget) : money(sp) + " spent · no limit") : "Income category"}</div>${c.type === "exp" && effBudget ? pbar(sp, effBudget) : ""}</div>`;
  li.onclick = () => editC(c.id);
  return li;
}
function rBud() {
  $d.querySelectorAll("#planMode button").forEach((b) =>
    b.classList.toggle("on", b.dataset.p === planTab),
  );
  $("#p-budgets").hidden = planTab !== "budgets";
  $("#p-goals").hidden = planTab !== "goals";
  $("#p-udhar").hidden = planTab !== "udhar";
  if ($("#p-subs")) $("#p-subs").hidden = planTab !== "subs";

  if (planTab === "goals") {
    rGoals();
    return;
  }
  if (planTab === "udhar") {
    rUdhar();
    return;
  }
  if (planTab === "subs") {
    rSubs();
    return;
  }

  const rollBtn = $("#rolloverToggle");
  if (rollBtn) {
    const rollOn = Boolean(S.cfg?.budgetRollover);
    rollBtn.textContent = rollOn ? "On ✔" : "Off";
    rollBtn.classList.toggle("on", rollOn);
  }

  const l = month();
  const B = +S.cfg.budget || 0;
  const E = sumT(l, "exp");
  const by = byCat(l);

  const rollMap = {};
  if (S.cfg?.budgetRollover) {
    const m = ms();
    const prevKey = ymd(new Date(m.getFullYear(), m.getMonth() - 1, 1)).slice(0, 7);
    const prevBy = byCat(S.tx.filter((t) => t.date.startsWith(prevKey)));
    S.cats
      .filter((c) => c.type === "exp" && Number(c.budget) > 0)
      .forEach((c) => {
        const rem = Math.round((Number(c.budget) - (prevBy[c.id] || 0)) * 100) / 100;
        if (rem > 0) rollMap[c.id] = rem;
      });
  }

  $("#oB").value = B || "";

  $("#oBar").innerHTML = B
    ? `<div class="m2">${money(E)} of ${money(B)} · ${
        E > B ? money(E - B) + " over" : money(B - E) + " left"
      }</div>` + pbar(E, B)
    : "";

  const search = $("#budSearch").value.trim().toLowerCase();
  const sort = $("#budSort").value;
  const status = $("#budStatus").value;

  const matchesSearch = (c) => c.name.toLowerCase().includes(search);

  let expenseCategories = S.cats.filter((c) => {
    if (c.type !== "exp" || !matchesSearch(c)) return false;

    const spent = by[c.id] || 0;
    const effBud = Number(c.budget) > 0 ? Number(c.budget) + (rollMap[c.id] || 0) : 0;
    const hasLimit = effBud > 0;
    const over = hasLimit && spent > effBud;
    const within = hasLimit && spent <= effBud;

    if (status === "over" && !over) return false;
    if (status === "within" && !within) return false;
    if (status === "limited" && !hasLimit) return false;
    if (status === "unlimited" && hasLimit) return false;

    return true;
  });

  expenseCategories.sort((a, b) => {
    if (sort === "spend-asc") {
      return (by[a.id] || 0) - (by[b.id] || 0);
    }

    if (sort === "name-asc") {
      return a.name.localeCompare(b.name);
    }

    if (sort === "name-desc") {
      return b.name.localeCompare(a.name);
    }

    return (by[b.id] || 0) - (by[a.id] || 0);
  });

  const incomeCategories = S.cats
    .filter((c) => c.type === "inc" && matchesSearch(c))
    .sort((a, b) =>
      sort === "name-desc"
        ? b.name.localeCompare(a.name)
        : a.name.localeCompare(b.name),
    );

  const bl = $("#bl");
  const il = $("#il");

  bl.innerHTML = "";
  il.innerHTML = "";

  expenseCategories.forEach((c, i) => {
    bl.append(crow(c, by[c.id] || 0, i, rollMap[c.id] || 0));
  });

  incomeCategories.forEach((c, i) => {
    il.append(crow(c, 0, i));
  });

  if (!expenseCategories.length) {
    bl.innerHTML = '<li class="empty">No matching expense categories.</li>';
  }

  if (!incomeCategories.length) {
    il.innerHTML = '<li class="empty">No matching income categories.</li>';
  }
}

function rGoals() {
  const goals = S.goals || [];
  const totalSaved = goals.reduce((s, g) => s + Number(g.saved || 0), 0);
  const totalTarget = goals.reduce((s, g) => s + Number(g.target || 0), 0);
  const overallPct = totalTarget ? Math.round((totalSaved / totalTarget) * 100) : 0;

  $("#goalsSummary").innerHTML = `
    <div>
      <small class="m">Total saved across ${goals.length} goal${goals.length === 1 ? "" : "s"}</small>
      <b>${money(totalSaved)}</b>
    </div>
    <div style="text-align:right">
      <small class="m">Target: ${money(totalTarget)}</small>
      <b class="pos">${overallPct}%</b>
    </div>
  `;

  const list = $("#goalsList");
  list.innerHTML = "";
  goals.forEach((g, i) => {
    const pct = g.target ? Math.min(100, Math.round((g.saved / g.target) * 100)) : 0;
    const done = g.saved >= g.target && g.target > 0;
    const li = $d.createElement("li");
    li.className = "goal-card";
    li.style.setProperty("--i", Math.min(i, 8));
    li.innerHTML = `
      <div class="goal-top">
        <div class="ic" style="background:${done ? "#10b98122" : "#6366f122"}">${esc(g.icon || "🎯")}</div>
        <div class="b">
          <div class="t">${esc(g.name)} ${done ? "🏆" : ""}</div>
          <div class="m">${money(g.saved)} of ${money(g.target)} (${pct}%)</div>
          ${pbar(g.saved, Math.max(1, g.target))}
        </div>
      </div>
      <div class="goal-actions">
        <button type="button" data-gadd="100">+ ${esc(S.cfg.cur)}100</button>
        <button type="button" data-gadd="500">+ ${esc(S.cfg.cur)}500</button>
        <button type="button" data-gadd="custom">Custom +</button>
        <button type="button" data-gedit="1" style="margin-left:auto">Edit</button>
      </div>
    `;
    li.querySelectorAll("button[data-gadd]").forEach((btn) => {
      btn.onclick = () => {
        let amt = 0;
        if (btn.dataset.gadd === "custom") {
          const val = prompt(`Add money to "${g.name}":`, "1000");
          if (val === null) return;
          amt = parseAmount(val);
          if (!Number.isFinite(amt) || amt <= 0) return toast("Invalid amount");
        } else {
          amt = Number(btn.dataset.gadd);
        }
        const sn = snap();
        g.saved = Math.round(((Number(g.saved) || 0) + amt) * 100) / 100;
        save();
        haptic(14);
        render();
        toast(
          g.saved >= g.target
            ? `🏆 Goal achieved: ${g.name}!`
            : `Saved +${money(amt)} to ${g.name}`,
          sn,
        );
      };
    });
    li.querySelector("button[data-gedit]").onclick = () => editGoal(g.id);
    list.append(li);
  });

  $("#goalsEmpty").hidden = goals.length > 0;
}

function openUdharSettleModal(u) {
  settlingUdharId = u.id;
  const isRec = u.type === "rec";
  $("#uSettleInfo").textContent =
    `${u.person} · ${isRec ? "Receiving" : "Paying"} ${money(u.amt)}`;
  $("#uSettleLog").checked = true;
  $("#uSettleWalletWrap").hidden = false;
  $("#uSettleLogLabel").textContent = isRec
    ? "Also add Income to my wallet"
    : "Also add Expense to my wallet";
  $("#uSettleWallet").value = "upi";
  $("#duSettle").returnValue = "";
  $("#duSettle").showModal();
}

function rUdhar() {
  const list = [...(S.udhar || [])].sort(
    (a, b) => Number(!!a.settled) - Number(!!b.settled) || b.date.localeCompare(a.date),
  );
  const rec = list
    .filter((u) => !u.settled && u.type === "rec")
    .reduce((s, u) => s + Number(u.amt || 0), 0);
  const pay = list
    .filter((u) => !u.settled && u.type === "pay")
    .reduce((s, u) => s + Number(u.amt || 0), 0);
  const net = rec - pay;

  $("#uRec").textContent = money(rec);
  $("#uPay").textContent = money(pay);
  const netEl = $("#uNet");
  netEl.textContent = (net >= 0 ? "+" : "") + money(net);
  netEl.className = net >= 0 ? "pos" : "danger-txt";

  const ul = $("#udharList");
  ul.innerHTML = "";
  list.forEach((u, i) => {
    const isRec = u.type === "rec";
    const remMsg = isRec
      ? `Hi ${u.person}, gentle reminder: ${money(u.amt)} is pending${u.note ? ` (${u.note})` : ""}. Please UPI when free!`
      : `Hi ${u.person}, note: I need to pay you ${money(u.amt)}${u.note ? ` (${u.note})` : ""}.`;
    const waHref = `https://wa.me/?text=${encodeURIComponent(remMsg)}`;
    const settledVia = u.settled && u.settledWallet ? ` · ${walletInfo(u.settledWallet).label}` : "";
    const li = $d.createElement("li");
    li.className = "udhar-card" + (u.settled ? " settled" : "");
    li.style.setProperty("--i", Math.min(i, 8));
    li.innerHTML = `
      <div class="udhar-top">
        <div class="ic" style="background:${isRec ? "#10b98122" : "#ef444422"}">${isRec ? "🤝" : "💸"}</div>
        <div class="b">
          <div class="t">${esc(u.person)}</div>
          <div class="m">${isRec ? "To receive" : "To pay"} · ${esc(fmtDay(u.date))}${u.note ? " · " + esc(u.note) : ""}${esc(settledVia)}</div>
        </div>
        <div class="r">
          <b class="${isRec ? "pos" : "danger-txt"}">${isRec ? "+" : "−"}${money(u.amt)}</b>
        </div>
      </div>
      <div class="udhar-actions">
        <button type="button" data-usettle="1">${u.settled ? "↻ Reopen" : "✔ Mark Settled"}</button>
        ${!u.settled ? `<a class="udhar-remind" href="${waHref}" target="_blank" rel="noopener">📲 Remind</a>` : ""}
        <button type="button" data-uedit="1" style="margin-left:auto">Edit</button>
      </div>
    `;
    li.querySelector("button[data-usettle]").onclick = () => {
      if (!u.settled) {
        openUdharSettleModal(u);
        return;
      }
      const sn = snap();
      u.settled = false;
      u.settledAt = 0;
      if (u.settledTxId) {
        S.tx = S.tx.filter((t) => t.id !== u.settledTxId);
      }
      u.settledWallet = "";
      u.settledTxId = "";
      save();
      haptic(10);
      render();
      toast(`Reopened ${u.person}`, sn);
    };
    li.querySelector("button[data-uedit]").onclick = () => editUdhar(u.id);
    ul.append(li);
  });

  $("#udharEmpty").hidden = list.length > 0;
  rGroups();
}

function renderHealthAndForecast(l, E, I, B, dim, days) {
  const box = $("#repHealth");
  if (!box) return;
  if (!l.length && !B) {
    box.hidden = true;
    return;
  }

  let savingsPts = 0;
  if (I > 0) {
    const rate = Math.max(0, Math.min(1, (I - E) / I));
    savingsPts = Math.round(rate * 45);
  } else if (B > 0) {
    savingsPts = E <= B ? Math.round(((B - E) / B) * 35) : 0;
  }

  let budgetPts = B > 0 ? 35 : E > 0 ? 18 : 25;
  if (B > 0 && E > B) {
    budgetPts = Math.max(0, Math.round(35 - ((E - B) / B) * 50));
  }

  const streakCount = calcStreak().count;
  const streakPts = Math.min(20, streakCount * 3);
  const score = Math.min(100, Math.max(0, savingsPts + budgetPts + streakPts));
  const tier =
    score >= 75
      ? { label: "Strong 🟢", cls: "good" }
      : score >= 45
        ? { label: "Steady 🟡", cls: "mid" }
        : { label: "Watch out 🔴", cls: "low" };

  const projSpend = off === 0 ? Math.round((E / Math.max(1, days)) * dim) : Math.round(E);
  let tip = "Keep logging daily to grow your financial streak and insights.";
  if (B > 0 && projSpend > B) {
    tip = `At your current daily pace, month-end spend could reach ${money(projSpend)} (over ${money(B)} budget).`;
  } else if (!B) {
    tip = "Set a Monthly Budget in the Plan tab to unlock full budget discipline scoring.";
  } else if (I > 0 && I - E < I * 0.2) {
    tip = "Aim to save at least 20% of income this month to push your score above 75.";
  }

  box.hidden = false;
  box.innerHTML = `
    <div class="health-head">
      <div>
        <small class="m">Financial Health Score</small>
        <div class="health-score-wrap">
          <span class="health-score ${tier.cls}">${score}</span>
          <small>/ 100</small>
        </div>
      </div>
      <span class="health-badge">${tier.label}</span>
    </div>
    <div class="health-metrics">
      <div class="health-metric">
        <small>${off === 0 ? "Projected month-end spend" : "Total month spend"}</small>
        <b class="${B > 0 && projSpend > B ? "danger-txt" : ""}">${money(projSpend)}</b>
      </div>
      <div class="health-metric">
        <small>Budget / Savings rate</small>
        <b>${I > 0 ? `${Math.round(((I - E) / I) * 100)}% saved` : B > 0 ? `${Math.round((E / B) * 100)}% used` : "No budget"}</b>
      </div>
    </div>
    <p class="health-tip">💡 ${esc(tip)}</p>
  `;
}

function renderTagBreakdown(l) {
  const box = $("#repTags");
  if (!box) return;
  const tagMap = new Map();
  l.forEach((t) => {
    if (t.type !== "exp") return;
    extractTags(t.note).forEach((tg) => {
      const cur = tagMap.get(tg) || { tag: tg, total: 0, count: 0 };
      cur.total += t.amt;
      cur.count += 1;
      tagMap.set(tg, cur);
    });
  });
  const rows = [...tagMap.values()].sort((a, b) => b.total - a.total).slice(0, 6);
  if (!rows.length) {
    box.innerHTML = '<p class="empty">Add #tags like #goa or #diwali in notes to group trip/event spend.</p>';
    return;
  }
  box.innerHTML = rows
    .map(
      (r) =>
        `<div class="merchant-row"><span><button type="button" class="tag-pill" data-rep-tag="${esc(r.tag)}">${esc(r.tag)}</button> <small>· ${r.count}×</small></span><b>${money(r.total)}</b></div>`,
    )
    .join("");
  box.querySelectorAll("[data-rep-tag]").forEach((btn) => {
    btn.onclick = () => {
      fillTagFilter();
      if ($("#txTag")) $("#txTag").value = btn.dataset.repTag;
      setTab("tx");
    };
  });
}

function monthlyEquivalent(t) {
  const amt = Number(t.amt) || 0;
  if (t.rep === "daily") return amt * 30;
  if (t.rep === "weekly") return amt * 4.33;
  if (t.rep === "yearly") return amt / 12;
  return amt;
}

function rSubs() {
  const list = S.tx
    .filter((t) => t.rep && t.nxt)
    .sort(
      (a, b) =>
        Number(Boolean(a.repPaused)) - Number(Boolean(b.repPaused)) ||
        a.nxt.localeCompare(b.nxt),
    );
  const todayStr = ymd(new Date());
  const limit = new Date();
  limit.setDate(limit.getDate() + 7);
  const limitStr = ymd(limit);

  let monthlyFixed = 0;
  let activeCount = 0;
  let due7Count = 0;
  list.forEach((t) => {
    if (t.repPaused) return;
    activeCount++;
    if (t.type === "exp") monthlyFixed += monthlyEquivalent(t);
    if (t.nxt <= limitStr) due7Count++;
  });

  $("#subMonthly").textContent = money(monthlyFixed);
  $("#subActive").textContent = String(activeCount);
  $("#subDue7").textContent = String(due7Count);

  const ul = $("#subsList");
  ul.innerHTML = "";
  list.forEach((t, i) => {
    const c = cat(t.cat);
    const w = walletInfo(t.wallet);
    const diff = Math.round((dt(t.nxt) - dt(todayStr)) / 86400000);
    const dueLabel = t.repPaused
      ? "⏸ Paused"
      : diff < 0
        ? "Due"
        : diff === 0
          ? "Due today"
          : diff === 1
            ? "Due tomorrow"
            : `Next: ${fmtDay(t.nxt)}`;
    const li = $d.createElement("li");
    li.className = "sub-card" + (t.repPaused ? " paused" : "");
    li.style.setProperty("--i", Math.min(i, 8));
    li.innerHTML = `
      <div class="sub-top">
        <div class="ic" style="background:${col(c.color)}22">${esc(c.icon)}</div>
        <div class="b">
          <div class="t">${esc(t.note || c.name)}</div>
          <div class="m">🔁 ${esc(t.rep)} · ${esc(dueLabel)} · ${esc(w.icon)} ${esc(w.label)}</div>
        </div>
        <div class="r">
          <b class="${t.type === "inc" ? "pos" : ""}">${t.type === "inc" ? "+" : "−"}${money(t.amt)}</b>
        </div>
      </div>
      <div class="sub-actions">
        ${!t.repPaused ? `<button type="button" class="pri" data-spay="1">✔ Pay Now</button>` : ""}
        <button type="button" data-spause="1">${t.repPaused ? "▶ Resume" : "⏸ Pause"}</button>
        <button type="button" data-sedit="1" style="margin-left:auto">Edit</button>
      </div>
    `;
    const payBtn = li.querySelector("button[data-spay]");
    if (payBtn) {
      payBtn.onclick = () => {
        const sn = snap();
        S.tx.push({
          id: uid(),
          ts: Date.now(),
          type: t.type,
          amt: t.amt,
          cat: t.cat,
          wallet: t.wallet || "upi",
          date: todayStr,
          note: t.note || c.name,
          rep: "",
          nxt: "",
        });
        t.nxt = advanceRecDate(t.nxt, t.rep, t.rday);
        if (t.type === "exp") clearNoSpendForDate(todayStr);
        save();
        haptic(12);
        render();
        toast(`Paid ${t.note || c.name} ✔`, sn);
      };
    }
    li.querySelector("button[data-spause]").onclick = () => {
      const sn = snap();
      t.repPaused = !t.repPaused;
      save();
      haptic(8);
      render();
      toast(t.repPaused ? `Paused ${t.note || c.name}` : `Resumed ${t.note || c.name}`, sn);
    };
    li.querySelector("button[data-sedit]").onclick = () => editX(t.id);
    ul.append(li);
  });

  $("#subsEmpty").hidden = list.length > 0;
}

function renderYearOverview(year) {
  const numEl = $("#repYearNum");
  const box = $("#repYear");
  if (numEl) numEl.textContent = String(year);
  if (!box) return;
  const prefix = `${year}-`;
  const yearTx = S.tx.filter((t) => t.date.startsWith(prefix));
  if (!yearTx.length) {
    box.innerHTML = `<p class="empty">No entries recorded in ${year} yet.</p>`;
    return;
  }
  const yInc = sumT(yearTx, "inc");
  const yExp = sumT(yearTx, "exp");
  const ySaved = yInc - yExp;
  const rate = yInc > 0 ? Math.round((ySaved / yInc) * 100) : 0;
  const byMo = {};
  yearTx
    .filter((t) => t.type === "exp")
    .forEach((t) => {
      const mKey = t.date.slice(0, 7);
      byMo[mKey] = (byMo[mKey] || 0) + t.amt;
    });
  const topMo = Object.entries(byMo).sort((a, b) => b[1] - a[1])[0];
  const topMoLabel = topMo
    ? `${new Date(topMo[0] + "-01T00:00:00").toLocaleDateString(undefined, { month: "short" })} (${money(topMo[1])})`
    : "—";

  box.innerHTML = `
    <div class="year-grid">
      <div class="health-metric"><small>Year Income</small><b class="pos">${money(yInc)}</b></div>
      <div class="health-metric"><small>Year Spent</small><b>${money(yExp)}</b></div>
      <div class="health-metric"><small>Net Saved</small><b class="${ySaved >= 0 ? "pos" : "danger-txt"}">${money(ySaved)}</b></div>
      <div class="health-metric"><small>${yInc > 0 ? "Savings Rate" : "Peak Month"}</small><b>${yInc > 0 ? `${rate}%` : esc(topMoLabel)}</b></div>
    </div>
    <p class="health-tip">📅 ${yearTx.length} total transactions in ${year}${yInc > 0 && topMo ? ` · Highest spend: ${esc(topMoLabel)}` : ""}</p>
  `;
}

function rRep() {
  const l = month(),
    E = sumT(l, "exp"),
    I = sumT(l, "inc"),
    B = +S.cfg.budget || 0,
    m = ms(),
    y = m.getFullYear(),
    mo = m.getMonth(),
    dim = new Date(y, mo + 1, 0).getDate(),
    n = new Date();
  const days = off === 0 ? n.getDate() : dim;
  $("#pS").textContent = money(E);
  $("#pA").textContent = money(E / days);
  $("#pV").textContent = money(I - E);
  renderHealthAndForecast(l, E, I, B, dim, days);
  const reportSort = $("#repSort").value;

  const rows = Object.entries(byCat(l));

  rows.sort((a, b) => {
    if (reportSort === "amount-asc") {
      return a[1] - b[1];
    }

    if (reportSort === "name-asc") {
      return cat(a[0]).name.localeCompare(cat(b[0]).name);
    }

    if (reportSort === "name-desc") {
      return cat(b[0]).name.localeCompare(cat(a[0]).name);
    }

    return b[1] - a[1];
  });
  if (selectedRepCat && !rows.some(([id]) => id === selectedRepCat)) {
    selectedRepCat = null;
  }

  let acc = 0;
  $("#dnT").textContent = money(E);
  $("#dn").style.background = rows.length
    ? "conic-gradient(" +
      rows
        .map(([id, v]) => {
          const s = acc;
          acc += (v / E) * 100;
          return col(cat(id).color) + " " + s + "% " + acc + "%";
        })
        .join(",") +
      ")"
    : "var(--line)";
  $("#dnL").innerHTML = rows.length
    ? (() => {
        const prevKey = ymd(new Date(y, mo - 1, 1)).slice(0, 7);
        const prevCat = byCat(S.tx.filter((t) => t.date.startsWith(prevKey)));
        return rows
          .map(([id, v]) => {
            const c = cat(id);
            const sel = selectedRepCat === id ? " sel" : "";
            const pv = prevCat[id] || 0;
            let momHtml = "";
            if (pv > 0) {
              const diff = Math.round(((v - pv) / pv) * 100);
              if (diff !== 0) {
                momHtml = `<span class="mom-pill ${diff > 0 ? "up" : "down"}">${diff > 0 ? "+" : ""}${diff}%</span>`;
              }
            }
            return `<div class="bt dn-row${sel}" data-cid="${esc(id)}" style="margin:4px 0"><i class="dot" style="background:${col(c.color)}"></i><span>${esc(c.icon)} ${esc(c.name)}${momHtml}</span><small>${Math.round((v / E) * 100)}%</small><b>${money(v)}</b></div>`;
          })
          .join("");
      })()
    : '<p class="empty">No category spending this month.</p>';

  $("#dnL").querySelectorAll(".dn-row").forEach((el) => {
    el.onclick = () => {
      selectedRepCat =
        selectedRepCat === el.dataset.cid ? null : el.dataset.cid;
      rRep();
    };
  });

  const catInsp = $("#catInspector");
  if (selectedRepCat) {
    const c = cat(selectedRepCat);
    const catTx = sortTransactions(
      l.filter((t) => t.type === "exp" && t.cat === selectedRepCat),
      "newest",
    );
    catInsp.hidden = false;
    catInsp.innerHTML =
      `<div class="inspector-head"><b>${esc(c.icon)} ${esc(c.name)} (${catTx.length})</b><button type="button" id="closeCatInsp" class="ghost" style="min-height:28px;padding:2px 8px">✕</button></div>` +
      `<div class="inspector-list">${catTx
        .slice(0, 6)
        .map(
          (t) =>
            `<div class="inspector-item"><span>${esc(t.note || c.name)} · ${esc(fmtDay(t.date))}</span><b>${money(t.amt)}</b></div>`,
        )
        .join("")}</div>`;
    $("#closeCatInsp").onclick = () => {
      selectedRepCat = null;
      rRep();
    };
  } else {
    catInsp.hidden = true;
  }

  const per = {};
  l.filter((t) => t.type === "exp").forEach((t) => {
    const d = +t.date.slice(8);
    per[d] = (per[d] || 0) + t.amt;
  });
  const dailyPace = B > 0 ? B / dim : 0;
  const mx = Math.max(1, dailyPace, ...Object.values(per)),
    t0 = ymd(n);

  // Monthly Spend Heatmap Calendar
  const hmBox = $("#heatmap");
  if (hmBox) {
    const firstDow = (new Date(y, mo, 1).getDay() + 6) % 7; // Mon = 0 .. Sun = 6
    const daysElapsed = off === 0 ? n.getDate() : dim;
    const avgBase = dailyPace > 0 ? dailyPace : Math.max(1, E / Math.max(1, daysElapsed));
    const heads = ["M", "T", "W", "T", "F", "S", "S"]
      .map((h) => `<div class="hm-head">${h}</div>`)
      .join("");
    const blanks = Array.from({ length: firstDow }, () => `<div class="hm-cell empty"></div>`).join("");
    const cells = Array.from({ length: dim }, (_, i) => {
      const d = i + 1;
      const dStr = `${y}-${p2(mo + 1)}-${p2(d)}`;
      const v = per[d] || 0;
      const isFuture = off === 0 && d > n.getDate();
      let cls = "zero";
      if (isFuture) cls = "future";
      else if (v === 0) cls = "zero";
      else if (v <= avgBase) cls = "ok";
      else if (v <= avgBase * 1.5) cls = "warn";
      else cls = "over";
      const sel = selectedHeatmapDay === d ? " sel" : "";
      return `<button type="button" class="hm-cell ${cls}${sel}" data-hmday="${d}" title="${dStr}: ${money(v)}">${d}</button>`;
    }).join("");
    hmBox.innerHTML = heads + blanks + cells;
    hmBox.querySelectorAll(".hm-cell[data-hmday]").forEach((cell) => {
      cell.onclick = () => {
        const dNum = Number(cell.dataset.hmday);
        selectedHeatmapDay = selectedHeatmapDay === dNum ? null : dNum;
        rRep();
      };
    });
  }

  const hmInsp = $("#heatmapInspector");
  if (hmInsp) {
    if (selectedHeatmapDay) {
      const dayDate = `${y}-${p2(mo + 1)}-${p2(selectedHeatmapDay)}`;
      const dayTx = l.filter((t) => t.date === dayDate && t.type === "exp");
      const dayTot = sumT(dayTx, "exp");
      hmInsp.hidden = false;
      hmInsp.innerHTML =
        `<div class="inspector-head"><b>📅 ${esc(fmtDay(dayDate))} · ${money(dayTot)}</b><button type="button" id="closeHmInsp" class="ghost" style="min-height:28px;padding:2px 8px">✕</button></div>` +
        (dayTx.length
          ? `<div class="inspector-list">${dayTx
              .map((t) => {
                const c = cat(t.cat);
                return `<div class="inspector-item"><span>${esc(c.icon)} ${esc(t.note || c.name)}</span><b>${money(t.amt)}</b></div>`;
              })
              .join("")}</div>`
          : '<div class="m">🎉 Zero spending on this day!</div>');
      $("#closeHmInsp").onclick = () => {
        selectedHeatmapDay = null;
        rRep();
      };
    } else {
      hmInsp.hidden = true;
    }
  }

  const paceLine = $("#paceLine");
  if (dailyPace > 0) {
    paceLine.hidden = false;
    paceLine.style.bottom = `${14 + Math.min(100, (dailyPace / mx) * 100)}px`;
    $("#paceLabel").textContent = `Pace ${money(dailyPace)}`;
  } else {
    paceLine.hidden = true;
  }

  $("#chartLg").innerHTML = dailyPace > 0
    ? `<span>🟡 Daily budget pace (${money(dailyPace)}/day)</span><span>👆 Tap bar to inspect</span>`
    : `<span>👆 Tap any bar to inspect day</span>`;

  $("#chart").innerHTML = Array.from({ length: dim }, (_, i) => {
    const d = i + 1,
      v = per[d] || 0;
    const isSel = selectedRepDay === d;
    return `<div class="c${ymd(new Date(y, mo, d)) === t0 ? " now" : ""}${isSel ? " sel" : ""}" data-day="${d}" title="${d} ${m.toLocaleDateString(undefined, { month: "short" })}: ${money(v)}"><em></em><div class="bw"><div class="bar" style="height:${(v / mx) * 100}%;--i:${i}"></div></div><small>${d === 1 || d % 5 === 0 ? d : ""}</small></div>`;
  }).join("");

  $("#chart").querySelectorAll(".c[data-day]").forEach((bar) => {
    bar.onclick = () => {
      const dayNum = Number(bar.dataset.day);
      selectedRepDay = selectedRepDay === dayNum ? null : dayNum;
      rRep();
    };
  });

  const dayInsp = $("#dayInspector");
  if (selectedRepDay) {
    const dayDate = `${y}-${p2(mo + 1)}-${p2(selectedRepDay)}`;
    const dayTx = l.filter((t) => t.date === dayDate && t.type === "exp");
    const dayTot = sumT(dayTx, "exp");
    dayInsp.hidden = false;
    dayInsp.innerHTML =
      `<div class="inspector-head"><b>${esc(fmtDay(dayDate))} · ${money(dayTot)}</b><button type="button" id="closeDayInsp" class="ghost" style="min-height:28px;padding:2px 8px">✕</button></div>` +
      (dayTx.length
        ? `<div class="inspector-list">${dayTx
            .map((t) => {
              const c = cat(t.cat);
              return `<div class="inspector-item"><span>${esc(c.icon)} ${esc(t.note || c.name)}</span><b>${money(t.amt)}</b></div>`;
            })
            .join("")}</div>`
        : '<div class="m">No expenses recorded on this day.</div>');
    $("#closeDayInsp").onclick = () => {
      selectedRepDay = null;
      rRep();
    };
  } else {
    dayInsp.hidden = true;
  }

  // Wallet breakdown for selected month
  const wallets = getWallets();
  const walletSpend = {};
  wallets.forEach((w) => (walletSpend[w.id] = 0));
  const fallbackW = wallets[0]?.id || "upi";
  l.filter((t) => t.type === "exp").forEach((t) => {
    const wid = walletSpend[t.wallet] !== undefined ? t.wallet : fallbackW;
    walletSpend[wid] += t.amt;
  });
  $("#repWallets").innerHTML = E > 0
    ? wallets
        .filter((w) => walletSpend[w.id] > 0 || ["upi", "cash", "card"].includes(w.id))
        .map((w) => {
          const val = walletSpend[w.id] || 0;
          const pct = Math.round((val / E) * 100);
          return `<div class="br"><div class="bt"><span>${esc(w.icon)} ${esc(w.label)}</span><small>${pct}%</small><b>${money(val)}</b></div><div class="pb"><div class="ok" style="width:${pct}%"></div></div></div>`;
        })
        .join("")
    : '<p class="empty">No wallet spending this month.</p>';

  // Top Spends / Merchants breakdown
  const merchBox = $("#repMerchants");
  if (merchBox) {
    const mMap = new Map();
    l.filter((t) => t.type === "exp").forEach((t) => {
      const c = cat(t.cat);
      const cleaned = (t.note || "").replace(/\s*\(1\/\d+ split\)$/i, "").trim();
      const label = cleaned || c.name;
      const key = label.toLowerCase();
      const cur = mMap.get(key) || { label, icon: c.icon, total: 0, count: 0 };
      cur.total += t.amt;
      cur.count += 1;
      mMap.set(key, cur);
    });
    const topMerch = [...mMap.values()]
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
    merchBox.innerHTML = topMerch.length
      ? topMerch
          .map(
            (m) =>
              `<div class="merchant-row"><span>${esc(m.icon)} <b>${esc(m.label)}</b> <small>· ${m.count}×</small></span><b>${money(m.total)}</b></div>`,
          )
          .join("")
      : '<p class="empty">No expense entries this month.</p>';
  }

  renderTagBreakdown(l);

  const T = [];
  for (let k = 5; k >= 0; k--) {
    const s = new Date(y, mo - k, 1),
      key = ymd(s).slice(0, 7),
      x = S.tx.filter((t) => t.date.startsWith(key));
    T.push([
      s.toLocaleDateString(undefined, { month: "short" }),
      sumT(x, "inc"),
      sumT(x, "exp"),
    ]);
  }
  const tm = Math.max(1, ...T.flatMap((a) => [a[1], a[2]]));
  $("#trend").innerHTML =
    '<div style="display:flex;gap:6px">' +
    T.map(
      (a, i) =>
        `<div class="c"><div class="bw pair"><div class="bar" style="height:${(a[1] / tm) * 100}%;background:#10b981;--i:${i}"></div><div class="bar" style="height:${(a[2] / tm) * 100}%;--i:${i}"></div></div><small>${a[0]}</small></div>`,
    ).join("") +
    "</div>";
  renderYearOverview(y);
}
function applyPrivacy() {
  const on = Boolean(S.cfg?.privacy);
  $d.body.classList.toggle("privacy-on", on);
  const icon = $("#privacyIcon");
  const btn = $("#privacyToggle");
  if (icon) icon.textContent = on ? "🙈" : "👁️";
  if (btn) btn.title = on ? "Privacy mode: ON (tap to reveal)" : "Privacy mode: Hide amounts";
}

function updateSyncUI() {
  const badge = $("#syncBadge");
  const syncRow = $("#syncRow");
  const statusTxt = $("#syncStatusText");
  const fsHelp = $("#firestoreSetupHelp");
  const isCloudUser =
    currentUser &&
    (currentUser.provider === "google" || currentUser.provider === "firebase");

  if (!badge) return;
  if (!currentUser) {
    badge.hidden = true;
    return;
  }

  if (!isCloudUser) {
    badge.hidden = false;
    badge.textContent = "💾 Local";
    if (syncRow) syncRow.hidden = true;
    if (fsHelp) fsHelp.hidden = true;
    return;
  }

  badge.hidden = false;
  if (syncRow) syncRow.hidden = false;
  const labels = {
    synced: ["☁️ Synced", "☁️ Synced across devices"],
    syncing: ["🔄 Syncing", "🔄 Syncing with cloud..."],
    offline: ["📴 Offline", "📴 Offline — will sync when online"],
    setup: ["⚠️ Setup DB", "⚠️ Enable Firestore Database in Firebase Console"],
    local: ["💾 Local", "💾 Saved locally"],
  };
  const pair = labels[syncState] || labels.local;
  badge.textContent = pair[0];
  if (statusTxt) statusTxt.textContent = pair[1];
  if (fsHelp) fsHelp.hidden = syncState !== "setup";
}

const I18N = {
  en: {
    tabs: { home: "Home", tx: "Activity", bud: "Plan", rep: "Reports", set: "Settings" },
    nav: { home: "Home", tx: "Activity", bud: "Plan", rep: "Reports", set: "Settings" },
    planTabs: { budgets: "🎯 Budgets", goals: "💎 Goals", udhar: "🤝 Udhar", subs: "🔁 Subs" },
    exp: "Expense",
    inc: "Income",
    xfer: "⇄ Transfer",
    balLabel: "Balance this month",
    heroIncome: "▼ Income",
    heroSpent: "▲ Spent",
    magicPh: "Quick add (e.g. chai 20 upi)",
    addBtn: "Add",
    quickLog: "⚡ Quick log",
    todaySpent: "Today spent",
    safeDay: "Safe / day",
    avgDay: "Avg / day",
    filtersBtn: "🔍 Filters",
    emptyFilter: "No transactions match these filters.",
    topSpending: "Top spending",
    recent: "Recent",
    emptyHome: "No transactions yet. Tap ＋ to add your first one.",
    searchPh: "Search...",
    selectAll: "Select all",
    delBtn: "🗑 Delete",
    advFilters: "⚙️ Advanced filters",
    emptyTx: "No transactions found.",
    monthlyBudget: "Monthly budget",
    filterCats: "Filter categories",
    catBudgets: "Category budgets",
    addCatBtn: "+ Add Category",
    incCats: "Income categories",
    savGoals: "Savings Goals",
    newGoalBtn: "+ New Goal",
    emptyGoals: "No savings goals yet. Create one for a trip, gadget, or emergency fund!",
    uToRec: "To Receive",
    uToPay: "To Pay",
    uNetLbl: "Net Udhar",
    udharLedger: "Udhar & Split Ledger",
    addUdharBtn: "+ Add Udhar",
    emptyUdhar: "No pending udhar or splits. All settled! 🎉",
    subMonthlyLbl: "Monthly fixed",
    subActiveLbl: "Active bills",
    subDue7Lbl: "Due in 7d",
    subsHub: "Subscriptions & Bills",
    addSubBtn: "+ Add Bill / Sub",
    emptySubs: "No recurring bills or subscriptions yet. Add Rent, WiFi, Netflix, or SIPs!",
    statSpent: "Spent",
    statSaved: "Saved",
    spendByCat: "Spending by category",
    heatmapTitle: "Monthly spend heatmap",
    dailySpendTitle: "Daily spending",
    byWallet: "By wallet",
    topSpends: "Top spends",
    tripTags: "Trip & event tags",
    last6Mo: "Last 6 months",
    yearSummary: "Yearly overview",
    setCur: "Currency symbol",
    setLang: "Language",
    setAccent: "Theme accent color",
    setWalletBal: "Wallet opening balances",
    setBalancesBtn: "Set Balances",
    setPin: "App 4-digit PIN lock",
    setAutoLock: "Auto-lock on tab return",
    setRem: "Daily 9 PM check-in reminder",
    setPdfScope: "PDF export scope",
    btnShare: "📤 Share Summary",
    btnExpCsv: "📊 Export CSV",
    btnImpCsv: "📥 Import CSV",
    btnExpPdf: "⬇ Export PDF",
    btnBackup: "⬆ Backup",
    btnRestore: "⬇ Restore",
    btnDelAll: "🗑 Delete all transactions",
    deviceNote: "All data is stored only on this device. Export a backup now and then.",
    receiptLbl: "📎 Receipt photo",
    saveBtn: "Save",
    cancelBtn: "Cancel",
    deleteBtn: "Delete",
    budgetRolloverLbl: "Rollover unused category budget",
    groupSplitHeading: "✈️ Shared Trip / Flat Split",
    setBio: "Biometric / Passkey unlock",
  },
  hinglish: {
    tabs: { home: "Home", tx: "Hisab", bud: "Plan", rep: "Reports", set: "Settings" },
    nav: { home: "Home", tx: "Hisab", bud: "Plan", rep: "Reports", set: "Settings" },
    planTabs: { budgets: "🎯 Budgets", goals: "💎 Goals", udhar: "🤝 Udhar", subs: "🔁 Bills" },
    exp: "Kharch",
    inc: "Aamdani",
    xfer: "⇄ Transfer",
    balLabel: "Is mahine ka balance",
    heroIncome: "▼ Aamdani",
    heroSpent: "▲ Kharch",
    magicPh: "Jaldi add (jaise chai 20 upi)",
    addBtn: "Add",
    quickLog: "⚡ Jaldi add",
    todaySpent: "Aaj spent",
    safeDay: "Safe / day",
    avgDay: "Avg / day",
    filtersBtn: "🔍 Filters",
    emptyFilter: "Is filter mein koi entry nahi mili.",
    topSpending: "Sabse zyada kharch",
    recent: "Haal hi ke hisab",
    emptyHome: "Abhi koi entry nahi hai. ＋ dabakar shuru karo.",
    searchPh: "Khojo...",
    selectAll: "Sab select",
    delBtn: "🗑 Mitao",
    advFilters: "⚙️ Advanced filters",
    emptyTx: "Koi transaction nahi mila.",
    monthlyBudget: "Mahine ka budget",
    filterCats: "Categories filter karo",
    catBudgets: "Category budget",
    addCatBtn: "+ Nayi Category",
    incCats: "Aamdani categories",
    savGoals: "Bachat Goals",
    newGoalBtn: "+ Naya Goal",
    emptyGoals: "Abhi koi bachat goal nahi hai. Trip ya emergency fund banao!",
    uToRec: "Lena Hai",
    uToPay: "Dena Hai",
    uNetLbl: "Net Udhar",
    udharLedger: "Udhar aur Split Khata",
    addUdharBtn: "+ Udhar Jodo",
    emptyUdhar: "Koi pending udhar nahi hai. Sab hisab barabar! 🎉",
    subMonthlyLbl: "Mahine ke bills",
    subActiveLbl: "Active bills",
    subDue7Lbl: "Agle 7 din",
    subsHub: "Subscriptions aur Bills",
    addSubBtn: "+ Naya Bill / Sub",
    emptySubs: "Abhi koi recurring bill ya subscription nahi hai!",
    statSpent: "Kharch",
    statSaved: "Bachat",
    spendByCat: "Category ke hisab se kharch",
    heatmapTitle: "Mahine ka heatmap",
    dailySpendTitle: "Rozana kharch",
    byWallet: "Wallet ke hisab se",
    topSpends: "Top kharche",
    tripTags: "Trip aur event #tags",
    last6Mo: "Pichle 6 mahine",
    yearSummary: "Saal ka hisab",
    setCur: "Currency symbol",
    setLang: "Bhasha (Language)",
    setAccent: "Theme color",
    setWalletBal: "Wallet shuruati balance",
    setBalancesBtn: "Balance Set",
    setPin: "4-digit PIN lock",
    setAutoLock: "Tab change par Auto-lock",
    setRem: "Raat 9 PM reminder",
    setPdfScope: "PDF export range",
    btnShare: "📤 Summary Share",
    btnExpCsv: "📊 CSV Export",
    btnImpCsv: "📥 CSV Import",
    btnExpPdf: "⬇ PDF Export",
    btnBackup: "⬆ Backup",
    btnRestore: "⬇ Restore",
    btnDelAll: "🗑 Saare hisab delete karo",
    deviceNote: "Aapka data phone par safe rehta hai. Kabhi-kabhi backup lete raho.",
    receiptLbl: "📎 Bill photo",
    saveBtn: "Save",
    cancelBtn: "Cancel",
    deleteBtn: "Delete",
    budgetRolloverLbl: "Bacha hua category budget aage le jao",
    groupSplitHeading: "✈️ Trip / Roommate Split Group",
    setBio: "Fingerprint / Face ID unlock",
  },
  gu: {
    tabs: { home: "હોમ", tx: "હિસાબ", bud: "પ્લાન", rep: "રિપોર્ટ", set: "સેટિંગ્સ" },
    nav: { home: "હોમ", tx: "હિસાબ", bud: "પ્લાન", rep: "રિપોર્ટ", set: "સેટિંગ્સ" },
    planTabs: { budgets: "🎯 બજેટ", goals: "💎 ગોલ્સ", udhar: "🤝 ઉધાર", subs: "🔁 બિલ" },
    exp: "ખર્ચ",
    inc: "આવક",
    xfer: "⇄ ટ્રાન્સફર",
    balLabel: "આ મહિનાનું બેલેન્સ",
    heroIncome: "▼ આવક",
    heroSpent: "▲ ખર્ચ",
    magicPh: "ઝડપી ઉમેરો (દા.ત. chai 20 upi)",
    addBtn: "ઉમેરો",
    quickLog: "⚡ ઝડપી ઉમેરો",
    todaySpent: "આજનો ખર્ચ",
    safeDay: "સેફ / દિવસ",
    avgDay: "સરેરાશ / દિવસ",
    filtersBtn: "🔍 ફિલ્ટર્સ",
    emptyFilter: "આ ફિલ્ટરમાં કોઈ વ્યવહાર મળ્યો નથી.",
    topSpending: "વધુ ખર્ચ",
    recent: "તાજેતરના વ્યવહારો",
    emptyHome: "હજી કોઈ વ્યવહાર નથી. ઉમેરવા માટે ＋ દબાવો.",
    searchPh: "શોધો...",
    selectAll: "બધું પસંદ",
    delBtn: "🗑 કાઢી નાખો",
    advFilters: "⚙️ વધુ ફિલ્ટર્સ",
    emptyTx: "કોઈ વ્યવહાર મળ્યો નથી.",
    monthlyBudget: "માસિક બજેટ",
    filterCats: "કેટેગરી ફિલ્ટર",
    catBudgets: "કેટેગરી બજેટ",
    addCatBtn: "+ નવી કેટેગરી",
    incCats: "આવકની કેટેગરી",
    savGoals: "બચત ગોલ્સ",
    newGoalBtn: "+ નવો ગોલ",
    emptyGoals: "હજી કોઈ બચત ગોલ નથી. ટ્રિપ કે ઇમરજન્સી ફંડ માટે બનાવો!",
    uToRec: "લેવાના",
    uToPay: "આપવાના",
    uNetLbl: "કુલ ઉધાર",
    udharLedger: "ઉધાર અને સ્પ્લિટ ખાતું",
    addUdharBtn: "+ ઉધાર ઉમેરો",
    emptyUdhar: "કોઈ બાકી ઉધાર નથી. બધું હિસાબ પૂરો! 🎉",
    subMonthlyLbl: "માસિક બિલ",
    subActiveLbl: "ચાલુ બિલ",
    subDue7Lbl: "7 દિવસમાં",
    subsHub: "સબ્સ્ક્રિપ્શન અને બિલ",
    addSubBtn: "+ નવું બિલ / સબ",
    emptySubs: "કોઈ રિકરિંગ બિલ કે સબ્સ્ક્રિપ્શન નથી.",
    statSpent: "ખર્ચ",
    statSaved: "બચત",
    spendByCat: "કેટેગરી મુજબ ખર્ચ",
    heatmapTitle: "માસિક ખર્ચ હીટમેપ",
    dailySpendTitle: "દૈનિક ખર્ચ",
    byWallet: "વોલેટ મુજબ ખર્ચ",
    topSpends: "ટોપ ખર્ચ",
    tripTags: "ટ્રિપ અને ઇવેન્ટ #ટેગ્સ",
    last6Mo: "છેલ્લા 6 મહિના",
    yearSummary: "વાર્ષિક હિસાબ",
    setCur: "ચલણ ચિહ્ન (Currency)",
    setLang: "ભાષા (Language)",
    setAccent: "થીમ કલર (Accent)",
    setWalletBal: "વોલેટ શરૂઆતનું બેલેન્સ",
    setBalancesBtn: "બેલેન્સ સેટ",
    setPin: "4-અંકનો PIN લોક",
    setAutoLock: "ટેબ બદલતા ઓટો-લોક",
    setRem: "રાત્રે 9 વાગ્યે રિમાઇન્ડર",
    setPdfScope: "PDF એક્સપોર્ટ રેન્જ",
    btnShare: "📤 સમરી શેર",
    btnExpCsv: "📊 CSV એક્સપોર્ટ",
    btnImpCsv: "📥 CSV ઇમ્પોર્ટ",
    btnExpPdf: "⬇ PDF એક્સપોર્ટ",
    btnBackup: "⬆ બેકઅપ",
    btnRestore: "⬇ રિસ્ટોર",
    btnDelAll: "🗑 બધા વ્યવહાર કાઢો",
    deviceNote: "તમારો ડેટા આ ઉપકરણ પર સુરક્ષિત છે. સમયાંતરે બેકઅપ લો.",
    receiptLbl: "📎 બિલનો ફોટો",
    saveBtn: "સેવ કરો",
    cancelBtn: "રદ કરો",
    deleteBtn: "કાઢો",
    budgetRolloverLbl: "બચેલું કેટેગરી બજેટ આગળ લઈ જાઓ",
    groupSplitHeading: "✈️ ટ્રિપ / ફ્લેટ સ્પ્લિટ ગ્રુપ",
    setBio: "ફિંગરપ્રિન્ટ / બાયોમેટ્રિક લોક",
  },
};

function applyLanguage() {
  const lang = I18N[S.cfg?.lang] ? S.cfg.lang : "en";
  const dict = I18N[lang];
  const icons = { home: "🏠", tx: "🧾", bud: "🎯", rep: "📊", set: "⚙️" };
  $d.querySelectorAll("#nav button").forEach((b) => {
    const key = b.dataset.t;
    if (dict.nav[key]) b.innerHTML = `<span>${icons[key]}</span>${dict.nav[key]}`;
  });
  $d.querySelectorAll("#planMode button").forEach((b) => {
    const key = b.dataset.p;
    if (dict.planTabs?.[key]) b.textContent = dict.planTabs[key];
  });
  const expBtn = $('#xT button[data-t="exp"]');
  const incBtn = $('#xT button[data-t="inc"]');
  const xferBtn = $('#xT button[data-t="xfer"]');
  if (expBtn) expBtn.textContent = dict.exp;
  if (incBtn) incBtn.textContent = dict.inc;
  if (xferBtn) xferBtn.textContent = dict.xfer;
  const balSm = $(".hero2 .hero-top small");
  if (balSm) balSm.textContent = dict.balLabel;
  const ql = $("#hQuickWrap .quick-head b");
  if (ql) ql.textContent = dict.quickLog;
  $d.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (dict[key]) el.textContent = dict[key];
  });
  $d.querySelectorAll("[data-i18n-ph]").forEach((el) => {
    const key = el.dataset.i18nPh;
    if (dict[key]) el.placeholder = dict[key];
  });
}

function rSet() {
  $("#cur").value = S.cfg.cur;
  if ($("#langSel")) $("#langSel").value = S.cfg.lang || "en";
  if ($("#pdfScope")) $("#pdfScope").value = S.cfg.pdfScope || "all";
  const curAccent = ACCENTS.some((x) => x.id === S.cfg.accent) ? S.cfg.accent : "indigo";
  $d.querySelectorAll("#accentPicker .accent-dot").forEach((b) =>
    b.classList.toggle("on", b.dataset.accent === curAccent),
  );
  const pinBtn = $("#pinSetupBtn");
  if (pinBtn) {
    const hasPin = Boolean(S.cfg.pinHash);
    pinBtn.textContent = hasPin ? "PIN On 🔒 (Remove)" : "Set PIN";
    pinBtn.classList.toggle("on", hasPin);
  }
  const autoLockBtn = $("#autoLockToggle");
  if (autoLockBtn) {
    const autoOn = Boolean(S.cfg.pinHash) && Boolean(S.cfg.autoLock);
    autoLockBtn.textContent = autoOn ? "On 🔒" : "Off";
    autoLockBtn.classList.toggle("on", autoOn);
  }
  const remBtn = $("#remToggle");
  if (remBtn) {
    const on = Boolean(S.cfg.reminder9pm);
    remBtn.textContent = on ? "On (9 PM) 🔔" : "Off";
    remBtn.classList.toggle("on", on);
  }
  const bioBtn = $("#bioToggle");
  if (bioBtn) {
    const bioOn = Boolean(S.cfg.bioCredId) && Boolean(S.cfg.pinHash);
    bioBtn.textContent = bioOn ? "On 🧬" : "Off";
    bioBtn.classList.toggle("on", bioOn);
  }
  if (currentUser) {
    const initials = (currentUser.name || "G")
      .split(/\s+/)
      .map((s) => s[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    const av = $("#setAvatar");
    av.innerHTML = currentUser.photo
      ? `<img src="${esc(currentUser.photo)}" alt="" />`
      : esc(initials);
    $("#setUserName").textContent = currentUser.name || "Guest";
    const modeLabel =
      currentUser.provider === "google"
        ? "Google Cloud Account"
        : currentUser.provider === "firebase"
          ? "Cloud Email Account"
          : currentUser.provider === "local"
            ? "Local Device Account"
            : "Guest Mode (Device Only)";
    const isGuest = currentUser.provider === "guest";
    $("#openAuthBtn").hidden = !isGuest;
    $("#logoutBtn").hidden = isGuest;
    $("#setUserMeta").textContent = currentUser.email
      ? `${currentUser.email} · ${modeLabel}`
      : modeLabel;
    $("#googleSetupHelp").hidden = hasFirebaseConfig();
  }
  updateSyncUI();
}
const R = { home: rHome, tx: rTx, bud: rBud, rep: rRep, set: rSet };
function render() {
  fillWalletSelects();
  const dict = I18N[S.cfg?.lang] || I18N.en;
  applyLanguage();
  $("#ttl").textContent = dict.tabs[tab] || tab;
  $("#dt").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  $d.querySelectorAll("main>section").forEach(
    (s) => (s.hidden = s.id !== "t-" + tab),
  );
  $d.querySelectorAll("#nav button").forEach((b) =>
    b.classList.toggle("on", b.dataset.t === tab),
  );
  $("#mn").hidden = tab === "set";
  $("#fab").hidden = tab === "set";
  $("#mLab").textContent = ms().toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  $("#mNext").disabled = off >= 0;
  R[tab]();
  anim = false;
}

function setTab(t) {
  if (!["home", "tx", "bud", "rep", "set"].includes(t)) {
    return;
  }
  tab = t;
  S.cfg.lastTab = tab;
  save();

  anim = true;
  render();
  const s = $("#t-" + t);
  s.style.animation = "none";
  void s.offsetWidth;
  s.style.animation = "";
  scrollTo({ top: 0 });
}
$d.querySelectorAll("#nav button").forEach(
  (b) => (b.onclick = () => setTab(b.dataset.t)),
);
$("#mPrev").onclick = () => {
  off--;
  selectedRepDay = null;
  selectedHeatmapDay = null;
  selectedRepCat = null;
  anim = true;
  render();
};
$("#mNext").onclick = () => {
  off++;
  selectedRepDay = null;
  selectedHeatmapDay = null;
  selectedRepCat = null;
  anim = true;
  render();
};
// Search and advanced filter event listeners

// Home filters
onElement("#hType", "change", render);
onElement("#hCat", "change", render);
onElement("#hSort", "change", render);
onElement("#hMin", "input", render);
onElement("#hMax", "input", render);

onElement("#hReset", "click", () => {
  $("#hType").value = "all";
  $("#hCat").value = "all";
  $("#hSort").value = "newest";
  $("#hMin").value = "";
  $("#hMax").value = "";
  render();
});

// Activity filters
onElement("#q", "input", render);
onElement("#fT", "change", render);
onElement("#txCat", "change", render);
onElement("#txWallet", "change", render);
onElement("#txTag", "change", render);
onElement("#txSort", "change", render);
onElement("#txFrom", "change", render);
onElement("#txTo", "change", render);
onElement("#txMin", "input", render);
onElement("#txMax", "input", render);

onElement("#txReset", "click", () => {
  $("#q").value = "";
  $("#fT").value = "all";
  $("#txCat").value = "all";
  $("#txWallet").value = "all";
  if ($("#txTag")) $("#txTag").value = "all";
  $("#txSort").value = "newest";
  $("#txFrom").value = "";
  $("#txTo").value = "";
  $("#txMin").value = "";
  $("#txMax").value = "";
  render();
});

$d.querySelectorAll("#planMode button").forEach((b) => {
  b.onclick = () => {
    planTab = b.dataset.p;
    rBud();
  };
});
onElement("#addGoalBtn", "click", () => editGoal(""));
onElement("#addUdharBtn", "click", () => editUdhar(""));
onElement("#addSubBtn", "click", () => editX("", "exp", "monthly"));

// Budget filters
onElement("#budSearch", "input", render);
onElement("#budSort", "change", render);
onElement("#budStatus", "change", render);

onElement("#budReset", "click", () => {
  $("#budSearch").value = "";
  $("#budSort").value = "spend-desc";
  $("#budStatus").value = "all";
  render();
});

// Reports filters
onElement("#repSort", "change", render);

onElement("#hFilterToggle", "click", () => {
  const panel = $("#hFilterPanel");
  const btn = $("#hFilterToggle");
  if (!panel || !btn) return;
  panel.hidden = !panel.hidden;
  btn.setAttribute("aria-expanded", String(!panel.hidden));
});

onElement("#hNoSpend", "click", () => {
  const todayStr = ymd(new Date());
  if (!Array.isArray(S.cfg.noSpendDays)) S.cfg.noSpendDays = [];
  const exists = S.cfg.noSpendDays.includes(todayStr);
  if (exists) {
    S.cfg.noSpendDays = S.cfg.noSpendDays.filter((d) => d !== todayStr);
    toast("No-Spend Day removed");
  } else {
    S.cfg.noSpendDays.push(todayStr);
    haptic(15);
    toast("🎉 No-Spend Day logged! Streak alive 🔥");
  }
  save();
  render();
});

$("#oB").onchange = (e) => {
  S.cfg.budget = +e.target.value || 0;
  save();
  render();
};

onElement("#rolloverToggle", "click", () => {
  S.cfg.budgetRollover = !S.cfg.budgetRollover;
  save();
  haptic(8);
  render();
  toast(
    S.cfg.budgetRollover
      ? "Budget Rollover ON ✔ (unused limits carry forward)"
      : "Budget Rollover OFF",
  );
});
// Transaction editor
function chips() {
  const b = $("#xC");
  b.innerHTML = "";
  S.cats
    .filter((c) => c.type === xt)
    .forEach((c) => {
      const x = $d.createElement("button");
      x.type = "button";
      x.className = "chip" + (c.id === xc ? " on" : "");
      x.innerHTML = `<span>${esc(c.icon)}</span>${esc(c.name)}`;
      x.onclick = () => {
        manualCatPicked = true;
        xc = c.id;
        chips();
      };
      b.append(x);
    });
}
function updateSplitPreview() {
  const on = $("#xSplitOn")?.checked;
  const wrap = $("#xSplitWrap");
  if (wrap) wrap.hidden = !on || xt !== "exp";
  const prev = $("#xSplitPreview");
  if (!prev || !on) return;
  const total = parseAmount($("#xA").value) || 0;
  const count = Math.max(2, Math.round(Number($("#xSplitCount").value) || 2));
  const mine = Math.round((total / count) * 100) / 100;
  const lend = Math.round((total - mine) * 100) / 100;
  prev.textContent = total > 0
    ? `Your share: ${money(mine)} · Udhar (To Receive): ${money(lend)}`
    : "Enter total bill amount above";
}

onElement("#xSplitOn", "change", updateSplitPreview);
onElement("#xSplitCount", "input", updateSplitPreview);
onElement("#xA", "input", updateSplitPreview);

function setT(t) {
  xt = t;
  const isXfer = t === "xfer";
  $("#xCatWrap").hidden = isXfer;
  $("#xWalletWrap").hidden = isXfer;
  $("#xTransferWrap").hidden = !isXfer;
  $("#xRepWrap").hidden = isXfer;
  $("#xSplitBox").hidden = t !== "exp";
  if (t !== "exp") $("#xSplitOn").checked = false;
  updateSplitPreview();
  if (!isXfer && !S.cats.some((c) => c.id === xc && c.type === t)) {
    xc = !ed?.id ? defaultCategoryForType(t) : "";
  }
  $d.querySelectorAll("#xT button").forEach((b) =>
    b.classList.toggle("on", b.dataset.t === t),
  );
  if (!isXfer) chips();
}
$d.querySelectorAll("#xT button").forEach(
  (b) => (b.onclick = () => setT(b.dataset.t)),
);
function setW(w) {
  const wallets = getWallets();
  xw = wallets.some((x) => x.id === w) ? w : wallets[0]?.id || "upi";
  $d.querySelectorAll("#xW button").forEach((b) =>
    b.classList.toggle("on", b.dataset.w === xw),
  );
}
$d.querySelectorAll("#xW button").forEach(
  (b) => (b.onclick = () => setW(b.dataset.w)),
);
$("#xAmtQuick")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-add]");
  if (!btn) return;
  const val = btn.dataset.add;
  const input = $("#xA");
  if (val === "clear") {
    input.value = "";
  } else {
    const current = parseAmount(input.value) || 0;
    const next = Math.round((current + Number(val)) * 100) / 100;
    input.value = String(next);
  }
  haptic(6);
  input.focus();
});
$("#xN")?.addEventListener("input", (ev) => {
  if (manualCatPicked || ed?.id) return;
  const suggested = suggestCategoryFromNote(ev.target.value, xt);
  if (suggested && suggested !== xc) {
    xc = suggested;
    chips();
  }
});
function renderReceiptPreview() {
  const wrap = $("#xReceiptPrevWrap");
  const img = $("#xReceiptPrev");
  const btnTxt = $("#xReceiptBtnText");
  if (!wrap || !img) return;
  if (draftReceipt) {
    img.src = draftReceipt;
    wrap.hidden = false;
    if (btnTxt) btnTxt.textContent = "Change image";
  } else {
    img.removeAttribute("src");
    wrap.hidden = true;
    if (btnTxt) btnTxt.textContent = "Attach image";
  }
}

function openReceiptPreview(dataUrl) {
  if (!dataUrl || !$("#dImgEl") || !$("#dImg")) return;
  $("#dImgEl").src = dataUrl;
  $("#dImg").showModal();
}

function compressReceiptImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => {
        const tryScale = (maxW, quality) => {
          const scale = Math.min(1, maxW / Math.max(1, img.width));
          const canvas = $d.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL("image/jpeg", quality);
        };
        let out = tryScale(640, 0.62);
        if (out.length > 120000) out = tryScale(480, 0.45);
        resolve(out.slice(0, 180000));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

function applyParsedBillToForm(rawText, sourceLabel = "Text") {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);

  if (lines.length >= 2) {
    const lineResults = lines.map((l) => parseMagicInput(l)).filter(Boolean);
    if (lineResults.length >= 2) {
      const total = Math.round(lineResults.reduce((s, r) => s + r.amt, 0) * 100) / 100;
      const combinedNotes = lineResults
        .map((r) => r.note)
        .filter(Boolean)
        .slice(0, 4)
        .join(" + ");
      if (!$("#xA").value.trim() && total > 0) $("#xA").value = String(total);
      if (!$("#xN").value.trim() && combinedNotes) $("#xN").value = combinedNotes.slice(0, 120);
      if (lineResults[0].wallet) setW(lineResults[0].wallet);
      if (lineResults[0].catId) {
        xc = lineResults[0].catId;
        chips();
      }
      const st = $("#xScanStatus");
      if (st) {
        st.hidden = false;
        st.textContent = `✨ Itemized Bill (${lineResults.length} lines): Total ${money(total)}`;
      }
      return true;
    }
  }

  const parsed = parseMagicInput(rawText);
  if (!parsed) return false;
  const filled = [];
  if (!$("#xA").value.trim() && parsed.amt > 0) {
    $("#xA").value = String(parsed.amt);
    filled.push(money(parsed.amt));
  }
  if (!$("#xN").value.trim() && parsed.note) {
    $("#xN").value = parsed.note;
    filled.push(parsed.note);
  }
  if (parsed.type && xt !== parsed.type && parsed.type !== "xfer") {
    setT(parsed.type);
  }
  if (parsed.wallet) setW(parsed.wallet);
  if (parsed.catId) {
    xc = parsed.catId;
    chips();
  }
  const st = $("#xScanStatus");
  if (st) {
    st.hidden = false;
    st.textContent = `✨ ${sourceLabel}: Auto-filled ${filled.length ? filled.join(" · ") : cat(xc).name}`;
  }
  return true;
}

async function scanReceiptHints(file, imgEl) {
  const st = $("#xScanStatus");
  if ("BarcodeDetector" in window && imgEl) {
    try {
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      const codes = await detector.detect(imgEl);
      const upi = codes.find((c) => /^upi:\/\/pay/i.test(c.rawValue || ""));
      if (upi) {
        const params = new URLSearchParams(upi.rawValue.split("?")[1] || "");
        const am = parseAmount(params.get("am") || "");
        const pn = params.get("pn") || "";
        const tn = params.get("tn") || "";
        const noteText = [pn, tn].filter(Boolean).join(" - ").trim();
        if (!$("#xA").value.trim() && Number.isFinite(am)) $("#xA").value = String(am);
        if (!$("#xN").value.trim() && noteText) $("#xN").value = noteText;
        setW("upi");
        const sug = suggestCategoryFromNote(noteText, xt);
        if (sug) {
          xc = sug;
          chips();
        }
        if (st) {
          st.hidden = false;
          st.textContent = `✨ UPI QR scanned${noteText ? `: ${noteText}` : ""}`;
        }
        return;
      }
    } catch (e) {}
  }

  const baseName = String(file?.name || "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
  const amtMatch = baseName.match(/\b(\d{2,6}(?:\.\d{1,2})?)\b/);
  const words = baseName.replace(/\b\d+\b/g, "").replace(/\b(receipt|sample|img|image|bill|screenshot|photo)\b/gi, "").trim();
  const sugCat = suggestCategoryFromNote(baseName, xt);
  let extracted = [];
  if (!$("#xA").value.trim() && amtMatch) {
    $("#xA").value = amtMatch[1];
    extracted.push(money(Number(amtMatch[1])));
  }
  if (!$("#xN").value.trim() && words.length >= 2) {
    $("#xN").value = words.slice(0, 40);
    extracted.push(words.slice(0, 40));
  }
  if (sugCat) {
    xc = sugCat;
    chips();
  }
  if (st) {
    st.hidden = false;
    st.textContent = extracted.length
      ? `✨ Filename scan: ${extracted.join(" · ")} · Saved in IndexedDB`
      : "📎 Receipt compressed & ready (IndexedDB storage)";
  }
}

onElement("#xScanPasteBtn", "click", () => {
  const panel = $("#xPastePanel");
  if (!panel) return;
  panel.hidden = !panel.hidden;
  if (!panel.hidden) $("#xPasteInput")?.focus();
});

onElement("#xPasteApply", "click", () => {
  const raw = $("#xPasteInput")?.value.trim();
  if (!raw) return toast("Paste bill or SMS text first");
  if (!applyParsedBillToForm(raw, "SMS/Bill Scan")) {
    toast("Could not detect an amount in that text");
    return;
  }
  $("#xPastePanel").hidden = true;
  $("#xPasteInput").value = "";
});

async function handleReceiptFileInput(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  try {
    draftReceipt = await compressReceiptImage(file);
    renderReceiptPreview();
    await scanReceiptHints(file, $("#xReceiptPrev"));
  } catch (err) {
    toast(err.message || "Could not attach image");
  }
}

onElement("#xReceiptInput", "change", handleReceiptFileInput);
onElement("#xCamInput", "change", handleReceiptFileInput);

onElement("#xFxBtn", "click", () => {
  const panel = $("#xFxPanel");
  if (!panel) return;
  panel.hidden = !panel.hidden;
  if (!panel.hidden) $("#xFxAmt")?.focus();
});

onElement("#xFxCur", "change", (ev) => {
  if ($("#xFxRate")) $("#xFxRate").value = ev.target.value;
});

onElement("#xFxApply", "click", () => {
  const fxAmt = Number($("#xFxAmt")?.value);
  const fxRate = Number($("#xFxRate")?.value);
  if (!Number.isFinite(fxAmt) || fxAmt <= 0 || !Number.isFinite(fxRate) || fxRate <= 0) {
    toast("Enter valid foreign amount and rate");
    return;
  }
  const converted = Math.round(fxAmt * fxRate * 100) / 100;
  $("#xA").value = String(converted);
  const optText = $("#xFxCur")?.selectedOptions?.[0]?.textContent || "FX";
  const codeMatch = optText.match(/\b([A-Z]{3})\b/);
  const code = codeMatch ? codeMatch[1] : "FX";
  const curNote = $("#xN").value.trim();
  if (!curNote.includes(code)) {
    $("#xN").value = `${curNote ? curNote + " " : ""}(${fxAmt} ${code} @ ${fxRate})`.trim();
  }
  $("#xFxPanel").hidden = true;
  updateSplitPreview();
  toast(`Converted ${fxAmt} ${code} = ${money(converted)} ✔`);
});

onElement("#xReceiptClear", "click", () => {
  draftReceipt = "";
  if ($("#xScanStatus")) $("#xScanStatus").hidden = true;
  renderReceiptPreview();
});

onElement("#xReceiptPrev", "click", () => {
  if (draftReceipt) openReceiptPreview(draftReceipt);
});

function editX(id, defaultType = "exp", defaultRep = "") {
  const t = id ? S.tx.find((x) => x.id === id) : null;
  if (id && !t) return;
  manualCatPicked = false;
  guardBypass = false;
  if ($("#xGuardWarn")) $("#xGuardWarn").hidden = true;
  if ($("#xFxPanel")) $("#xFxPanel").hidden = true;
  fillWalletSelects();
  ed = t || {
    id: "",
    type: defaultType,
    amt: 0,
    cat: defaultCategoryForType(defaultType),
    wallet: getWallets()[0]?.id || "upi",
    date: off ? ymd(ms()) : ymd(new Date()),
    note: "",
    rep: defaultRep || "",
    repPaused: false,
    receipt: "",
    hasReceipt: false,
  };
  xc = ed.cat;
  draftReceipt = ed.receipt || "";
  if ($("#xPastePanel")) $("#xPastePanel").hidden = true;
  if ($("#xScanStatus")) $("#xScanStatus").hidden = true;
  renderReceiptPreview();
  if (ed.id && ed.hasReceipt && !draftReceipt) {
    const targetId = ed.id;
    getReceiptBlob(targetId).then((blob) => {
      if (blob && ed && ed.id === targetId && $("#dx")?.open) {
        draftReceipt = blob;
        renderReceiptPreview();
      }
    });
  }
  setT(ed.type);
  setW(ed.wallet || "upi");
  $("#xWFrom").value = ed.wallet || "card";
  $("#xWTo").value = ed.toWallet || (ed.wallet === "cash" ? "upi" : "cash");
  $("#xA").value = ed.amt || "";
  $("#xD").value = ed.date;
  $("#xN").value = ed.note || "";
  $("#xR").value = ed.rep || "";
  $("#xSplitOn").checked = false;
  $("#xSplitCount").value = "2";
  $("#xSplitWith").value = "";
  updateSplitPreview();
  $("#xE").textContent = "";
  $("#xDel").hidden = !ed.id;
  $("#dx").returnValue = "";
  $("#dx").showModal();
  setTimeout(() => {
    const amtInput = $("#xA");
    if (amtInput) {
      amtInput.focus();
      if (!ed?.id) amtInput.select?.();
    }
  }, 60);
}
$("#fab").onclick = () => editX("");
$("#fx").addEventListener("submit", (ev) => {
  if (ev.submitter && ev.submitter.value !== "save") return;
  const amt = parseAmount($("#xA").value);
  if (!Number.isFinite(amt) || amt <= 0) {
    ev.preventDefault();
    $("#xE").textContent = "Please enter a valid amount.";
    $("#xA").focus();
    return;
  }
  if (xt === "xfer") {
    if ($("#xWFrom").value === $("#xWTo").value) {
      ev.preventDefault();
      $("#xE").textContent = "From aur To wallet alag hone chahiye.";
    }
    return;
  }
  if (!xc) {
    ev.preventDefault();
    $("#xE").textContent = "Please pick a category.";
    return;
  }
  if (!ed?.id && !guardBypass) {
    const dateVal = $("#xD").value;
    const noteVal = $("#xN").value.trim().toLowerCase();
    const nowTs = Date.now();
    const isDup = S.tx.some(
      (t) =>
        t.type === xt &&
        Math.abs(t.amt - amt) < 0.01 &&
        t.date === dateVal &&
        (!t.ts || nowTs - t.ts < 300000) &&
        (!noteVal || String(t.note || "").trim().toLowerCase() === noteVal),
    );
    if (isDup) {
      ev.preventDefault();
      $("#xGuardMsg").textContent = `⚠️ Possible duplicate: ${money(amt)} already logged today.`;
      $("#xGuardWarn").hidden = false;
      return;
    }
    if (xt === "exp") {
      const cut = new Date();
      cut.setDate(cut.getDate() - 30);
      const cutStr = ymd(cut);
      const last30Total = S.tx
        .filter((t) => t.type === "exp" && t.date >= cutStr)
        .reduce((s, t) => s + Number(t.amt || 0), 0);
      const avg30 = last30Total / 30;
      if (avg30 >= 100 && amt >= Math.max(500, avg30 * 3)) {
        ev.preventDefault();
        $("#xGuardMsg").textContent =
          `📈 Overspend alert: ${money(amt)} is 3x+ your 30d daily avg (${money(Math.round(avg30))}).`;
        $("#xGuardWarn").hidden = false;
        return;
      }
    }
  }
});

onElement("#xGuardConfirm", "click", () => {
  guardBypass = true;
  if ($("#xGuardWarn")) $("#xGuardWarn").hidden = true;
  const saveBtn = $d.querySelector('#fx button[value="save"]');
  $("#fx").requestSubmit(saveBtn || undefined);
});
$("#dx").addEventListener("close", () => {
  const r = $("#dx").returnValue,
    e = ed;
  const recImg = draftReceipt;
  draftReceipt = "";
  if (!e) return;
  ed = null;
  const sn = snap();
  let msg = "Saved ✔";
  if (r === "save") {
    const old = e.date;
    const parsedAmt = parseAmount($("#xA").value);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) return;
    if (xt === "xfer") {
      Object.assign(e, {
        type: "xfer",
        amt: parsedAmt,
        cat: "",
        wallet: $("#xWFrom").value,
        toWallet: $("#xWTo").value,
        date: $("#xD").value,
        note: $("#xN").value.trim(),
        rep: "",
        nxt: "",
        repPaused: false,
        receipt: "",
        hasReceipt: Boolean(recImg),
      });
    } else {
      const splitActive = xt === "exp" && $("#xSplitOn").checked;
      const splitCount = Math.max(
        2,
        Math.round(Number($("#xSplitCount").value) || 2),
      );
      const finalAmt = splitActive
        ? Math.round((parsedAmt / splitCount) * 100) / 100
        : parsedAmt;
      const rawNote = $("#xN").value.trim();
      const splitNote =
        splitActive && !/\bsplit\)/i.test(rawNote)
          ? `${rawNote ? rawNote + " " : ""}(1/${splitCount} split)`
          : rawNote;

      Object.assign(e, {
        type: xt,
        amt: finalAmt,
        cat: xc,
        wallet: xw,
        toWallet: "",
        date: $("#xD").value,
        note: splitNote,
        rep: $("#xR").value,
        repPaused: $("#xR").value ? Boolean(e.repPaused) : false,
        receipt: "",
        hasReceipt: Boolean(recImg),
      });

      if (splitActive) {
        const lendAmt = Math.round((parsedAmt - finalAmt) * 100) / 100;
        const friendName = $("#xSplitWith").value.trim() || "Friends";
        if (lendAmt > 0) {
          (S.udhar ||= []).push({
            id: uid(),
            type: "rec",
            person: friendName,
            amt: lendAmt,
            date: e.date,
            note: `${rawNote || cat(xc).name} split`,
            settled: false,
          });
          msg = `Saved ${money(finalAmt)} + ${money(lendAmt)} Udhar (${friendName})`;
        }
      }

      if (e.rep) {
        const day = dt(e.date).getDate();
        if (!e.nxt || old !== e.date || e.rep !== e.prevRep) {
          e.rday = day;
          e.nxt = advanceRecDate(e.date, e.rep, day);
          e.prevRep = e.rep;
        }
      } else {
        e.nxt = "";
        e.prevRep = "";
      }
    }
    if (!e.id) {
      e.id = uid();
      e.ts = Date.now();
      S.tx.push(e);
    }
    if (recImg) saveReceiptBlob(e.id, recImg);
    else deleteReceiptBlob(e.id);
    if (e.type === "exp") clearNoSpendForDate(e.date);
    runRec();
    haptic(10);
    if (e.type === "xfer") {
      msg = `Transferred ${money(e.amt)} (${walletInfo(e.wallet).label} → ${walletInfo(e.toWallet).label})`;
    } else if (e.type === "exp") {
      const l = S.tx.filter((t) => t.date.startsWith(e.date.slice(0, 7))),
        c = cat(e.cat),
        B = +S.cfg.budget || 0;
      if (c.budget && byCat(l)[e.cat] > c.budget)
        msg = "⚠️ " + c.name + " budget exceeded";
      else if (B && sumT(l, "exp") > B) msg = "⚠️ Monthly budget exceeded";
      else {
        const streak = calcStreak();
        if (streak.count >= 3) msg = `Saved ✔ · 🔥 ${streak.count}d streak!`;
      }
    }
  } else if (r === "del") {
    S.tx = S.tx.filter((x) => x !== e);
    if (e.id) deleteReceiptBlob(e.id);
    haptic(12);
    msg = "Deleted";
  } else return;
  save();
  render();
  toast(msg, r === "del" ? sn : null);
});
// Category editor
function editC(id, defaultType = "exp") {
  ce = id
    ? S.cats.find((c) => c.id === id)
    : {
        id: "",
        name: "",
        icon: "📦",
        type: defaultType,
        budget: 0,
        color: COLS[S.cats.length % COLS.length],
      };
  if (!ce) return;
  $("#cName").value = ce.name;
  $("#cIcon").value = ce.icon;
  $("#cType").value = ce.type;
  $("#cType").disabled = !!ce.id;
  $("#cBud").value = ce.budget || "";
  $("#cBL").hidden = ce.type !== "exp";
  $("#cDel").hidden =
    !ce.id ||
    S.tx.some((t) => t.cat === ce.id) ||
    S.cats.filter((c) => c.type === ce.type).length < 2;
  $("#dc").returnValue = "";
  $("#dc").showModal();
}
$("#addC").onclick = () => editC("", "exp");
$("#addCategoryFromTx").onclick = () => {
  editC("", xt);
};
$("#cType").onchange = (e) => ($("#cBL").hidden = e.target.value !== "exp");
$("#dc").addEventListener("close", () => {
  const r = $("#dc").returnValue,
    c = ce;
  if (!c) return;
  ce = null;
  const sn = snap();
  if (r === "save") {
    Object.assign(c, {
      name: $("#cName").value.trim(),
      icon: $("#cIcon").value.trim() || "📦",
      type: $("#cType").value,
      budget: c.id && c.type !== "exp" ? 0 : +$("#cBud").value || 0,
    });
    if (c.type !== "exp") c.budget = 0;
    if (!c.id) {
      c.id = uid();
      S.cats.push(c);
    }
  } else if (r === "del") S.cats = S.cats.filter((x) => x !== c);
  else return;
  if (r === "save" && $("#dx").open && c.type === xt) {
    xc = c.id;
    chips();
  }
  save();
  render();
  if (r === "del") toast("Category deleted", sn);
});

/* Theme settings */
const TH = ["auto", "light", "dark", "amoled"];

function getTheme() {
  return TH.includes(S.cfg.theme) ? S.cfg.theme : "auto";
}

function isDarkTheme(selected) {
  return (
    selected === "dark" ||
    selected === "amoled" ||
    (selected === "auto" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches)
  );
}

function theme() {
  const selected = getTheme();
  document.documentElement.dataset.theme = selected;
  const accent = ACCENTS.find((x) => x.id === S.cfg?.accent) || ACCENTS[0];
  document.documentElement.style.setProperty("--a", accent.a);
  document.documentElement.style.setProperty("--a2", accent.a2);
  document.documentElement.style.setProperty("--p", accent.a);

  const icon = $("#themeIcon");
  const button = $("#themeToggle");

  const icons = {
    auto: "🌓",
    light: "☀️",
    dark: "🌙",
    amoled: "🖤",
  };

  if (icon && button) {
    icon.textContent = icons[selected];

    const label = `Theme: ${selected.toUpperCase() === "AMOLED" ? "AMOLED" : selected.charAt(0).toUpperCase() + selected.slice(1)}`;

    button.setAttribute("aria-label", label);
    button.title = `${label} — click to change`;
  }

  const themeColor = document.querySelector('meta[name="theme-color"]');

  if (themeColor) {
    themeColor.content =
      selected === "amoled"
        ? "#000000"
        : isDarkTheme(selected)
          ? "#0b1020"
          : accent.a;
  }
}

function cycleTheme() {
  const current = getTheme();
  const nextIndex = (TH.indexOf(current) + 1) % TH.length;

  S.cfg.theme = TH[nextIndex];

  save();
  theme();

  const messages = {
    auto: "Theme: Auto (follows your device)",
    light: "Theme: Light",
    dark: "Theme: Dark",
    amoled: "Theme: Pure Black AMOLED 🖤",
  };

  toast(messages[S.cfg.theme]);

  const icon = $("#themeIcon");

  if (icon) {
    icon.classList.remove("theme-turn");
    void icon.offsetWidth;
    icon.classList.add("theme-turn");
  }
}

$("#themeToggle").onclick = cycleTheme;

$("#cur").oninput = (e) => {
  S.cfg.cur = e.target.value;
  save();
};
function dl(name, text, type) {
  const a = $d.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
}

$("#xPdf").onclick = () => {
  if (!window.jspdf?.jsPDF) {
    alert("PDF library could not load. Check your internet connection.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const scope = S.cfg?.pdfScope === "month" ? "month" : "all";
  const baseList = scope === "month" ? month() : S.tx;
  const transactions = [...baseList].sort(
    (a, b) => b.date.localeCompare(a.date) || (b.ts || 0) - (a.ts || 0),
  );

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 14;
  const usableWidth = pageWidth - margin * 2;

  const income = transactions
    .filter((t) => t.type === "inc")
    .reduce((sum, t) => sum + Number(t.amt || 0), 0);

  const expenses = transactions
    .filter((t) => t.type === "exp")
    .reduce((sum, t) => sum + Number(t.amt || 0), 0);

  const balance = income - expenses;
  const wBal = walletBalances(transactions);

  const formatMoney = (amount) => {
    const number = Math.abs(Number(amount) || 0).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const currency = S.cfg.cur === "₹" ? "INR " : `${S.cfg.cur || ""}`;
    return `${currency}${number}`;
  };
  const formatSignedMoney = (amount) =>
    `${Number(amount) < 0 ? "- " : ""}${formatMoney(amount)}`;

  const colors = {
    primary: [79, 70, 229],
    dark: [15, 23, 42],
    muted: [100, 116, 139],
    line: [226, 232, 240],
    light: [248, 250, 252],
    white: [255, 255, 255],
    green: [5, 150, 105],
    red: [220, 38, 38],
    indigo: [79, 70, 229],
  };

  const columns = [
    { title: "DATE", x: 14, width: 24, align: "left" },
    { title: "TIME", x: 38, width: 21, align: "left" },
    { title: "TYPE", x: 59, width: 21, align: "left" },
    { title: "WALLET", x: 80, width: 24, align: "left" },
    { title: "CATEGORY", x: 104, width: 38, align: "left" },
    { title: "AMOUNT", x: 142, width: 36, align: "right" },
    { title: "NOTE", x: 183, width: 100, align: "left" },
  ];

  const drawTableHeader = (y) => {
    pdf.setFillColor(...colors.primary);
    pdf.roundedRect(margin, y, usableWidth, 9, 1.5, 1.5, "F");

    pdf.setTextColor(...colors.white);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);

    columns.forEach((column) => {
      if (column.align === "right") {
        pdf.text(column.title, column.x + column.width - 3, y + 5.8, {
          align: "right",
        });
      } else {
        pdf.text(column.title, column.x + 2, y + 5.8);
      }
    });

    pdf.setTextColor(...colors.dark);
    pdf.setFont("helvetica", "normal");

    return y + 9;
  };

  const drawSummaryCard = (x, y, width, title, value, valueColor, sub = "") => {
    pdf.setFillColor(...colors.light);
    pdf.setDrawColor(...colors.line);
    pdf.roundedRect(x, y, width, 21, 2, 2, "FD");

    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(7.5);
    pdf.setTextColor(...colors.muted);
    pdf.text(title, x + 4, y + 6);

    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(10.5);
    pdf.setTextColor(...valueColor);

    const fittedValue = pdf.splitTextToSize(value, width - 8)[0] || "";
    pdf.text(fittedValue, x + 4, y + 13.5);

    if (sub) {
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(7);
      pdf.setTextColor(...colors.muted);
      const fittedSub = pdf.splitTextToSize(sub, width - 8)[0] || "";
      pdf.text(fittedSub, x + 4, y + 18.5);
    }
  };

  const drawFirstPageHeader = () => {
    pdf.setFillColor(...colors.primary);
    pdf.rect(0, 0, pageWidth, 32, "F");

    pdf.setTextColor(...colors.white);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(18);
    pdf.text("Expense Tracker", margin, 13);

    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9.5);
    const scopeLabel =
      scope === "month"
        ? ms().toLocaleDateString(undefined, { month: "long", year: "numeric" })
        : "All Time";
    const acctLabel = currentUser?.name
      ? `Financial Statement (${scopeLabel}) · ${currentUser.name}`
      : `Financial Statement (${scopeLabel})`;
    pdf.text(acctLabel, margin, 21);

    pdf.setFontSize(8);
    pdf.text(
      `Generated: ${new Date().toLocaleString("en-IN")}`,
      pageWidth - margin,
      13,
      { align: "right" },
    );

    pdf.text(`Entries: ${transactions.length}`, pageWidth - margin, 21, {
      align: "right",
    });

    pdf.setTextColor(...colors.dark);

    const gap = 5;
    const cardWidth = (usableWidth - gap * 3) / 4;
    const cardY = 38;

    drawSummaryCard(
      margin,
      cardY,
      cardWidth,
      "TOTAL INCOME",
      formatMoney(income),
      colors.green,
    );

    drawSummaryCard(
      margin + cardWidth + gap,
      cardY,
      cardWidth,
      "TOTAL EXPENSES",
      formatMoney(expenses),
      colors.red,
    );

    drawSummaryCard(
      margin + (cardWidth + gap) * 2,
      cardY,
      cardWidth,
      "NET BALANCE",
      `${balance < 0 ? "- " : ""}${formatMoney(balance)}`,
      balance < 0 ? colors.red : colors.primary,
    );

    drawSummaryCard(
      margin + (cardWidth + gap) * 3,
      cardY,
      cardWidth,
      "WALLET SPLIT",
      `UPI ${formatSignedMoney(wBal.upi)}`,
      colors.dark,
      `Cash ${formatSignedMoney(wBal.cash)} | Card ${formatSignedMoney(wBal.card)}`,
    );

    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(10);
    pdf.setTextColor(...colors.dark);
    pdf.text("Transaction Ledger", margin, 68);

    return drawTableHeader(72);
  };

  const drawNextPageHeader = () => {
    pdf.setTextColor(...colors.dark);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(13);
    pdf.text("Expense Tracker", margin, 15);

    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    pdf.setTextColor(...colors.muted);
    pdf.text("Transaction Ledger — Continued", margin, 21);

    pdf.setDrawColor(...colors.line);
    pdf.line(margin, 25, pageWidth - margin, 25);

    return drawTableHeader(30);
  };

  let y = drawFirstPageHeader();

  if (transactions.length === 0) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(10);
    pdf.setTextColor(...colors.muted);
    pdf.text("No transactions available for this report.", margin + 2, y + 12);
    y += 18;
  }

  transactions.forEach((transaction, index) => {
    const isIncome = transaction.type === "inc";
    const isXfer = transaction.type === "xfer";
    const category = isXfer ? null : cat(transaction.cat);
    const date = dt(transaction.date).toLocaleDateString("en-GB");

    const timestamp = Number(transaction.ts);
    const time =
      Number.isFinite(timestamp) && timestamp > 0
        ? new Date(timestamp).toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          })
        : "Not recorded";

    const typeLabel = isXfer ? "Transfer" : isIncome ? "Income" : "Expense";
    const walletLabel = isXfer
      ? `${walletInfo(transaction.wallet).label} -> ${walletInfo(transaction.toWallet || "cash").label}`
      : walletInfo(transaction.wallet).label;
    const categoryName = isXfer
      ? "Wallet Transfer"
      : String(category?.name || "Uncategorized");
    const amountText = isXfer
      ? formatMoney(transaction.amt)
      : `${isIncome ? "+ " : "- "}${formatMoney(transaction.amt)}`;
    const note = String(transaction.note || "-");

    const walletLines = pdf.splitTextToSize(walletLabel, columns[3].width - 4);
    const categoryLines = pdf.splitTextToSize(
      categoryName,
      columns[4].width - 4,
    );
    const noteLines = pdf.splitTextToSize(note, columns[6].width - 4);

    const lineCount = Math.max(
      walletLines.length,
      categoryLines.length,
      noteLines.length,
      1,
    );
    const rowHeight = Math.max(8.5, lineCount * 4 + 4.5);

    if (y + rowHeight > pageHeight - 18) {
      pdf.addPage();
      y = drawNextPageHeader();
    }

    if (index % 2 === 0) {
      pdf.setFillColor(...colors.light);
      pdf.rect(margin, y, usableWidth, rowHeight, "F");
    }

    pdf.setDrawColor(...colors.line);
    pdf.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);

    const textY = y + 5.5;

    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    pdf.setTextColor(...colors.dark);

    pdf.text(date, columns[0].x + 2, textY);
    pdf.text(time, columns[1].x + 2, textY);
    pdf.text(typeLabel, columns[2].x + 2, textY);
    pdf.text(walletLines, columns[3].x + 2, textY);
    pdf.text(categoryLines, columns[4].x + 2, textY);

    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.setTextColor(
      ...(isXfer ? colors.indigo : isIncome ? colors.green : colors.red),
    );
    pdf.text(amountText, columns[5].x + columns[5].width - 3, textY, {
      align: "right",
    });

    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(...colors.dark);
    pdf.text(noteLines, columns[6].x + 2, textY);

    y += rowHeight;
  });

  // Optional Goals & Udhar Summary strip at end of report
  const pendingRec = (S.udhar || [])
    .filter((u) => !u.settled && u.type === "rec")
    .reduce((s, u) => s + Number(u.amt || 0), 0);
  const pendingPay = (S.udhar || [])
    .filter((u) => !u.settled && u.type === "pay")
    .reduce((s, u) => s + Number(u.amt || 0), 0);
  const goalsCount = (S.goals || []).length;
  const goalsSaved = (S.goals || []).reduce(
    (s, g) => s + Number(g.saved || 0),
    0,
  );

  if (goalsCount > 0 || pendingRec > 0 || pendingPay > 0) {
    if (y + 22 > pageHeight - 16) {
      pdf.addPage();
      y = 20;
    } else {
      y += 8;
    }
    pdf.setFillColor(...colors.light);
    pdf.setDrawColor(...colors.line);
    pdf.roundedRect(margin, y, usableWidth, 13, 2, 2, "FD");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.setTextColor(...colors.dark);
    const parts = [];
    if (goalsCount > 0) {
      parts.push(`Savings Goals (${goalsCount}): ${formatMoney(goalsSaved)} saved`);
    }
    if (pendingRec > 0 || pendingPay > 0) {
      parts.push(
        `Pending Udhar — To Receive: ${formatMoney(pendingRec)} | To Pay: ${formatMoney(pendingPay)}`,
      );
    }
    pdf.text(parts.join("   •   "), margin + 4, y + 8);
  }

  const totalPages = pdf.internal.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    pdf.setPage(page);

    pdf.setDrawColor(...colors.line);
    pdf.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);

    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    pdf.setTextColor(...colors.muted);

    pdf.text("Expense Tracker | Financial Statement", margin, pageHeight - 7);

    pdf.text(
      `Page ${page} of ${totalPages}`,
      pageWidth - margin,
      pageHeight - 7,
      { align: "right" },
    );
  }

  const fileName =
    "expense-report-" + new Date().toISOString().slice(0, 10) + ".pdf";

  pdf.save(fileName);
};

$("#xBk").onclick = async () => {
  const receipts = await getAllReceiptBlobs();
  const payload = { ...S, groups: GROUPS, _receipts: receipts };
  dl(
    "expense-backup-" + ymd(new Date()) + ".json",
    JSON.stringify(payload, null, 2),
    "application/json",
  );
  const rc = Object.keys(receipts).length;
  toast(rc ? `Backup exported (with ${rc} receipt photos) ⬆` : "Backup exported ⬆");
};
$("#iBk").onclick = () => $("#file").click();
$("#file").onchange = async (e) => {
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (!Array.isArray(d.cats) || !Array.isArray(d.tx)) throw 0;
    if (confirm("Replace all current data with this backup?")) {
      S.cats = d.cats;
      S.tx = d.tx;
      if (Array.isArray(d.goals)) S.goals = d.goals;
      if (Array.isArray(d.udhar)) S.udhar = d.udhar;
      if (Array.isArray(d.groups)) {
        GROUPS = d.groups;
        saveGroupsData();
      }
      S.cfg = Object.assign(S.cfg, d.cfg);
      if (d._receipts && typeof d._receipts === "object") {
        await clearAllReceiptBlobs();
        const txIds = new Set(S.tx.map((t) => t.id));
        for (const [id, dataUrl] of Object.entries(d._receipts)) {
          if (typeof dataUrl === "string" && dataUrl.startsWith("data:image")) {
            await saveReceiptBlob(id, dataUrl);
            if (txIds.has(id)) {
              const target = S.tx.find((t) => t.id === id);
              if (target) {
                target.hasReceipt = true;
                target.receipt = "";
              }
            }
          }
        }
      }
      ensureDefaultState();
      ensureIncomeCategories();
      ensureDefaultPresets();
      repairOrphanedCategories();
      runRec();
      save();
      theme();
      render();
      toast("Backup restored ✔");
    }
  } catch (x) {
    alert("This is not a valid backup file.");
  }
  e.target.value = "";
};
$("#clrT").onclick = () => {
  if (!S.tx.length) return toast("No transactions to delete");
  if (confirm("Delete ALL transactions? Categories are kept.")) {
    const sn = snap();
    S.tx = [];
    clearAllReceiptBlobs();
    save();
    render();
    toast("All transactions deleted", sn);
  }
};

// ---- Goals & Udhar editors ----
function editGoal(id) {
  ge = id
    ? (S.goals || []).find((g) => g.id === id)
    : { id: "", name: "", icon: "🎯", target: 0, saved: 0, createdAt: Date.now() };
  if (!ge) return;
  $("#gName").value = ge.name;
  $("#gIcon").value = ge.icon || "🎯";
  $("#gTarget").value = ge.target || "";
  $("#gSaved").value = ge.saved || "";
  $("#gDel").hidden = !ge.id;
  $("#dg").returnValue = "";
  $("#dg").showModal();
}

$("#dg").addEventListener("close", () => {
  const r = $("#dg").returnValue;
  const g = ge;
  if (!g) return;
  ge = null;
  const sn = snap();
  if (r === "save") {
    const name = $("#gName").value.trim();
    const target = Number($("#gTarget").value) || 0;
    const saved = Math.max(0, Number($("#gSaved").value) || 0);
    if (!name || target <= 0) return;
    Object.assign(g, {
      name,
      icon: $("#gIcon").value.trim() || "🎯",
      target: Math.round(target * 100) / 100,
      saved: Math.round(saved * 100) / 100,
    });
    if (!g.id) {
      g.id = uid();
      (S.goals ||= []).push(g);
    }
    save();
    haptic(10);
    render();
    toast(`Goal saved: ${g.name}`);
  } else if (r === "del") {
    S.goals = (S.goals || []).filter((x) => x !== g);
    save();
    render();
    toast("Goal deleted", sn);
  }
});

function setUdharType(t) {
  ut = t === "pay" ? "pay" : "rec";
  $d.querySelectorAll("#uT button").forEach((b) =>
    b.classList.toggle("on", b.dataset.ut === ut),
  );
}
$d.querySelectorAll("#uT button").forEach(
  (b) => (b.onclick = () => setUdharType(b.dataset.ut)),
);

function editUdhar(id) {
  ue = id
    ? (S.udhar || []).find((u) => u.id === id)
    : {
        id: "",
        type: "rec",
        person: "",
        amt: 0,
        date: ymd(new Date()),
        note: "",
        settled: false,
      };
  if (!ue) return;
  setUdharType(ue.type);
  $("#uPerson").value = ue.person || "";
  $("#uAmt").value = ue.amt || "";
  $("#uDate").value = ue.date || ymd(new Date());
  $("#uNote").value = ue.note || "";
  $("#uDel").hidden = !ue.id;
  $("#du").returnValue = "";
  $("#du").showModal();
}

$("#du").addEventListener("close", () => {
  const r = $("#du").returnValue;
  const u = ue;
  if (!u) return;
  ue = null;
  const sn = snap();
  if (r === "save") {
    const person = $("#uPerson").value.trim();
    const amt = Math.round((Number($("#uAmt").value) || 0) * 100) / 100;
    if (!person || amt <= 0) return;
    Object.assign(u, {
      type: ut,
      person,
      amt,
      date: $("#uDate").value || ymd(new Date()),
      note: $("#uNote").value.trim(),
    });
    if (!u.id) {
      u.id = uid();
      (S.udhar ||= []).push(u);
    }
    save();
    haptic(10);
    render();
    toast(`Saved udhar with ${u.person}`);
  } else if (r === "del") {
    S.udhar = (S.udhar || []).filter((x) => x !== u);
    save();
    render();
    toast("Udhar entry deleted", sn);
  }
});

// ---- Boot Loader & Authentication ----
function hasFirebaseConfig() {
  const cfg = window.EXPENSE_AUTH_CONFIG?.firebase;
  return Boolean(cfg && cfg.apiKey && cfg.authDomain && cfg.projectId);
}

function saveSession(user) {
  if (user) localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(user));
  else localStorage.removeItem(AUTH_SESSION_KEY);
}

function updateHeaderUserChip() {
  const chip = $("#userChip");
  const av = $("#userChipAvatar");
  const nm = $("#userChipName");
  if (!chip || !av || !nm) return;
  if (!currentUser) {
    chip.hidden = true;
    return;
  }
  chip.hidden = false;
  if (currentUser.provider === "guest") {
    av.textContent = "👤";
    nm.textContent = "Sign In";
    chip.title = "Sign In or Sync with Google";
    return;
  }
  chip.title = "Account & Settings";
  const initials = (currentUser.name || "G")
    .split(/\s+/)
    .map((s) => s[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  av.innerHTML = currentUser.photo
    ? `<img src="${esc(currentUser.photo)}" alt="" />`
    : esc(initials);
  nm.textContent = (currentUser.name || "Guest").split(" ")[0];
}

function hideBootLoader() {
  const loader = $("#appLoader");
  if (!loader) return;
  setTimeout(() => loader.classList.add("out"), 280);
}

function repairOrphanedCategories() {
  const validIds = new Set(S.cats.map((c) => c.id));
  const legacyCatById = new Map();
  ["ex.u.guest", LEGACY_KEY].forEach((k) => {
    try {
      const parsed = JSON.parse(localStorage.getItem(k) || "null");
      if (Array.isArray(parsed?.cats)) {
        parsed.cats.forEach((c) => {
          if (c && c.id && !legacyCatById.has(c.id)) legacyCatById.set(c.id, c);
        });
      }
    } catch (e) {}
  });

  const resolveReplacementCat = (oldCatId, note, type) => {
    const tType = type === "inc" ? "inc" : "exp";
    const oldCat = legacyCatById.get(oldCatId);
    if (oldCat) {
      const byName = S.cats.find(
        (c) =>
          c.type === oldCat.type &&
          c.name.trim().toLowerCase() === oldCat.name.trim().toLowerCase(),
      );
      if (byName) return byName.id;
      const cloned = { ...oldCat };
      S.cats.push(cloned);
      validIds.add(cloned.id);
      return cloned.id;
    }
    const fromNote = suggestCategoryFromNote(note, tType);
    if (fromNote) return fromNote;
    const fallback =
      findCategoryByHint(["other"], tType) ||
      S.cats.find((c) => c.type === tType);
    return fallback ? fallback.id : oldCatId;
  };

  let changed = false;
  S.tx.forEach((t) => {
    if (t.type === "xfer") return;
    if (!validIds.has(t.cat)) {
      const nextCat = resolveReplacementCat(t.cat, t.note, t.type);
      if (nextCat && nextCat !== t.cat) {
        t.cat = nextCat;
        changed = true;
      }
    }
  });

  if (Array.isArray(S.cfg?.presets)) {
    S.cfg.presets.forEach((p) => {
      if (!validIds.has(p.catId)) {
        const nextCat = resolveReplacementCat(p.catId, p.label, "exp");
        if (nextCat && nextCat !== p.catId) {
          p.catId = nextCat;
          changed = true;
        }
      }
    });
  }

  return changed;
}

function migrateGuestDataIfEmpty(targetUid) {
  if (!targetUid || targetUid === "guest") return;
  const guestRaw = localStorage.getItem("ex.u.guest");
  if (!guestRaw) return;
  try {
    const guestData = JSON.parse(guestRaw);
    if (!S.tx.length && Array.isArray(guestData.tx) && guestData.tx.length) {
      const catIdMap = new Map();
      if (Array.isArray(guestData.cats)) {
        guestData.cats.forEach((gc) => {
          const match = S.cats.find(
            (c) =>
              c.type === gc.type &&
              c.name.trim().toLowerCase() === gc.name.trim().toLowerCase(),
          );
          if (match) {
            catIdMap.set(gc.id, match.id);
          } else {
            const copy = { ...gc };
            S.cats.push(copy);
            catIdMap.set(gc.id, copy.id);
          }
        });
      }
      S.tx = guestData.tx.map((t) => ({
        ...t,
        cat: t.type === "xfer" ? t.cat : catIdMap.get(t.cat) || t.cat,
      }));
      if (Array.isArray(guestData.goals) && !S.goals.length) S.goals = guestData.goals;
      if (Array.isArray(guestData.udhar) && !S.udhar.length) S.udhar = guestData.udhar;
      if (guestData.cfg?.budget && !S.cfg.budget) S.cfg.budget = guestData.cfg.budget;
      if (Array.isArray(guestData.cfg?.presets)) {
        S.cfg.presets = guestData.cfg.presets.map((p) => ({
          ...p,
          catId: catIdMap.get(p.catId) || p.catId,
        }));
      }
      repairOrphanedCategories();
      save();
    }
  } catch (e) {}
}

function enterAuthenticatedApp(user) {
  currentUser = user;
  saveSession(user);
  loadUserData(user.uid);
  migrateGuestDataIfEmpty(user.uid);
  if ($("#authDialog")?.open) $("#authDialog").close();
  updateHeaderUserChip();
  applyPrivacy();
  theme();
  runRec();

  const launchParams = new URLSearchParams(location.search);
  const launchTab = launchParams.get("tab");
  const launchPlan = launchParams.get("plan");
  const launchGroup = launchParams.get("group");
  if (launchPlan && ["budgets", "goals", "udhar", "subs"].includes(launchPlan)) {
    planTab = launchPlan;
  }
  if (launchTab && ["home", "tx", "bud", "rep", "set"].includes(launchTab)) {
    tab = launchTab;
    S.cfg.lastTab = tab;
  }
  if (launchGroup) {
    importGroupFromTokenOrId(launchGroup, true);
  } else {
    render();
  }
  if (launchParams.get("action") === "add") {
    const t = launchParams.get("type") === "inc" ? "inc" : "exp";
    editX("", t);
  }
  if (launchTab || launchPlan || launchParams.get("action") || launchGroup) {
    try {
      history.replaceState(null, "", location.pathname);
    } catch (e) {}
  }
  startFirestoreSync();
  checkEveningReminder();
  if (S.cfg.pinHash && !pinUnlocked) {
    openPinOverlay("unlock");
  }
  hideBootLoader();
}

function openAuthModal() {
  $("#authErr").textContent = "";
  $("#authProviderHint").textContent = hasFirebaseConfig()
    ? "Uses official Google Sign-In via Firebase — your password is never entered on this site."
    : "Guest mode active. Add Firebase config in auth-config.js to enable Google Sign-In.";
  $("#authDialog").showModal();
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = $d.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = reject;
    $d.head.appendChild(s);
  });
}

async function initFirebaseIfConfigured() {
  if (!hasFirebaseConfig()) return null;
  try {
    if (!window.firebase?.auth) {
      await loadScript(
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js",
      );
      await loadScript(
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js",
      );
    }
    if (!window.firebase.apps.length) {
      window.firebase.initializeApp(window.EXPENSE_AUTH_CONFIG.firebase);
    }
    return window.firebase.auth();
  } catch (e) {
    console.warn("Firebase failed to initialize, falling back to local auth:", e);
    return null;
  }
}

// ---- Cloud Sync (Firebase Firestore Subcollections) ----
const SUBCOLS = [
  ["cats", "categories"],
  ["tx", "transactions"],
  ["goals", "goals"],
  ["udhar", "udhar"],
];

function sanitizeDocForCloud(key, item, ts) {
  if (key === "cats") {
    return {
      id: String(item.id),
      name: String(item.name || "Other").slice(0, 80),
      icon: String(item.icon || "📦").slice(0, 16),
      type: item.type === "inc" ? "inc" : "exp",
      budget: Math.max(0, Number(item.budget) || 0),
      color: String(item.color || "#64748b").slice(0, 16),
      updatedAt: ts,
    };
  }
  if (key === "tx") {
    return {
      id: String(item.id),
      type: ["exp", "inc", "xfer"].includes(item.type) ? item.type : "exp",
      amt: Math.max(0.01, Math.round((Number(item.amt) || 0) * 100) / 100),
      date: String(item.date || ymd(new Date())).slice(0, 10),
      wallet: getWallets().some((w) => w.id === item.wallet)
        ? String(item.wallet).slice(0, 40)
        : "upi",
      ts: Math.max(0, Number(item.ts) || 0),
      cat: String(item.cat || "").slice(0, 64),
      toWallet:
        item.type === "xfer" && getWallets().some((w) => w.id === item.toWallet)
          ? String(item.toWallet).slice(0, 40)
          : "",
      note: String(item.note || "").slice(0, 300),
      rep: ["", "daily", "weekly", "monthly", "yearly"].includes(item.rep)
        ? item.rep
        : "",
      repPaused: Boolean(item.repPaused),
      nxt: String(item.nxt || "").slice(0, 16),
      rday: Math.min(31, Math.max(0, Number(item.rday) || 0)),
      prevRep: String(item.prevRep || "").slice(0, 16),
      receipt: String(item.receipt || "").slice(0, 180000),
      hasReceipt: Boolean(item.hasReceipt || item.receipt),
      updatedAt: ts,
    };
  }
  if (key === "goals") {
    const createdAt = Math.max(0, Number(item.createdAt) || ts);
    if (!item.createdAt) item.createdAt = createdAt;
    return {
      id: String(item.id),
      name: String(item.name || "Goal").slice(0, 100),
      icon: String(item.icon || "🎯").slice(0, 16),
      target: Math.max(1, Number(item.target) || 1),
      saved: Math.max(0, Number(item.saved) || 0),
      createdAt,
      updatedAt: ts,
    };
  }
  return {
    id: String(item.id),
    type: item.type === "pay" ? "pay" : "rec",
    person: String(item.person || "Friend").slice(0, 100),
    amt: Math.max(0.01, Math.round((Number(item.amt) || 0) * 100) / 100),
    date: String(item.date || ymd(new Date())).slice(0, 10),
    note: String(item.note || "").slice(0, 300),
    settled: Boolean(item.settled),
    settledAt: Math.max(0, Number(item.settledAt) || 0),
    settledWallet: getWallets().some((w) => w.id === item.settledWallet)
      ? String(item.settledWallet).slice(0, 40)
      : "",
    settledTxId: String(item.settledTxId || "").slice(0, 128),
    updatedAt: ts,
  };
}

function sanitizeCfgForCloud(cfg) {
  const c = cfg || {};
  const wo = c.walletOpening || {};
  return {
    theme: String(c.theme || "auto").slice(0, 16),
    accent: String(c.accent || "indigo").slice(0, 16),
    cur: String(c.cur || "₹").slice(0, 5),
    budget: Math.max(0, Number(c.budget) || 0),
    lastTab: String(c.lastTab || "home").slice(0, 16),
    noSpendDays: Array.isArray(c.noSpendDays) ? c.noSpendDays.slice(-3660) : [],
    privacy: Boolean(c.privacy),
    reminder9pm: Boolean(c.reminder9pm),
    presets: Array.isArray(c.presets) ? c.presets.slice(0, 50) : null,
    walletOpening: {
      upi: Number(wo.upi) || 0,
      cash: Number(wo.cash) || 0,
      card: Number(wo.card) || 0,
    },
    wallets: getWallets().slice(0, 30),
    budgetRollover: Boolean(c.budgetRollover),
    pinHash: String(c.pinHash || "").slice(0, 128),
    bioCredId: String(c.bioCredId || "").slice(0, 512),
    autoLock: Boolean(c.autoLock),
    lang: String(c.lang || "en").slice(0, 16),
    pdfScope: String(c.pdfScope || "all").slice(0, 16),
  };
}

function stripTsForCompare(doc) {
  const copy = { ...doc };
  delete copy.updatedAt;
  return JSON.stringify(copy);
}

function captureCloudShadow() {
  const shadow = {
    cats: new Map(),
    tx: new Map(),
    goals: new Map(),
    udhar: new Map(),
    cfg: JSON.stringify(sanitizeCfgForCloud(S.cfg)),
  };
  SUBCOLS.forEach(([key]) => {
    (S[key] || []).forEach((item) => {
      if (item && item.id) {
        shadow[key].set(item.id, stripTsForCompare(sanitizeDocForCloud(key, item, 0)));
      }
    });
  });
  cloudShadow = shadow;
}

async function ensureFirestore() {
  if (!firebaseAuth || !hasFirebaseConfig()) return null;
  try {
    if (!window.firebase?.firestore) {
      await loadScript(
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js",
      );
    }
    const db = window.firebase.firestore();
    if (!firestorePersistenceTried) {
      firestorePersistenceTried = true;
      db.enablePersistence?.({ synchronizeTabs: true }).catch(() => {});
    }
    return db;
  } catch (e) {
    console.warn("Firestore unavailable:", e);
    return null;
  }
}

function stopFirestoreSync() {
  while (firestoreUnsubs.length) {
    const unsub = firestoreUnsubs.pop();
    try {
      unsub();
    } catch (e) {}
  }
  cloudShadow = null;
  clearTimeout(cloudSyncTimer);
  syncState = "local";
  updateSyncUI();
}

function scheduleCloudPush() {
  if (
    !currentUser ||
    (currentUser.provider !== "google" && currentUser.provider !== "firebase")
  ) {
    return;
  }
  if (!navigator.onLine) {
    syncState = "offline";
    updateSyncUI();
    return;
  }
  syncState = "syncing";
  updateSyncUI();
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => {
    pushCloudState();
  }, 550);
}

async function commitBatchedOps(db, ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    ops.slice(i, i + 400).forEach((fn) => fn(batch));
    await batch.commit();
  }
}

async function pushCloudState(manual = false) {
  if (
    !currentUser ||
    (currentUser.provider !== "google" && currentUser.provider !== "firebase")
  ) {
    return;
  }
  if (!firestoreDb) firestoreDb = await ensureFirestore();
  if (!firestoreDb) {
    syncState = "setup";
    updateSyncUI();
    return;
  }
  try {
    syncState = "syncing";
    updateSyncUI();
    const userRef = firestoreDb.collection("users").doc(currentUser.uid);
    const ts = S.updatedAt || Date.now();
    const prev = cloudShadow;
    const ops = [];

    SUBCOLS.forEach(([key, colName]) => {
      const colRef = userRef.collection(colName);
      const currentIds = new Set();
      (S[key] || []).forEach((item) => {
        if (!item || !item.id) return;
        currentIds.add(item.id);
        const docData = sanitizeDocForCloud(key, item, ts);
        const sig = stripTsForCompare(docData);
        if (!prev || prev[key].get(item.id) !== sig) {
          ops.push((b) => b.set(colRef.doc(item.id), docData));
        }
      });
      if (prev) {
        prev[key].forEach((_, oldId) => {
          if (!currentIds.has(oldId)) {
            ops.push((b) => b.delete(colRef.doc(oldId)));
          }
        });
      }
    });

    const cleanCfg = sanitizeCfgForCloud(S.cfg);
    const cfgSig = JSON.stringify(cleanCfg);
    if (!prev || prev.cfg !== cfgSig || ops.length > 0 || manual) {
      ops.push((b) =>
        b.set(userRef, {
          schemaVersion: 2,
          cfg: cleanCfg,
          updatedAt: ts,
        }),
      );
    }

    if (ops.length) {
      await commitBatchedOps(firestoreDb, ops);
    }
    captureCloudShadow();
    syncState = "synced";
    updateSyncUI();
    if (manual) toast("☁️ Synced with Firestore DB!");
  } catch (err) {
    console.warn("Firestore push error:", err);
    syncState = navigator.onLine ? "setup" : "offline";
    updateSyncUI();
    if (manual) toast("⚠️ Cloud sync failed — check Firestore rules");
  }
}

function applyRemoteCollections(remoteData) {
  applyingRemote = true;
  SUBCOLS.forEach(([key]) => {
    if (Array.isArray(remoteData[key])) S[key] = remoteData[key];
  });
  if (remoteData.cfg) S.cfg = Object.assign(S.cfg, remoteData.cfg);
  S.updatedAt = Number(remoteData.updatedAt || Date.now());
  ensureDefaultState();
  ensureIncomeCategories();
  ensureDefaultPresets();
  const repaired = repairOrphanedCategories();
  captureCloudShadow();
  save(!repaired);
  applyingRemote = false;
  applyPrivacy();
  theme();
  render();
}

async function startFirestoreSync() {
  stopFirestoreSync();
  if (
    !currentUser ||
    (currentUser.provider !== "google" && currentUser.provider !== "firebase")
  ) {
    syncState = "local";
    updateSyncUI();
    return;
  }
  if (!navigator.onLine) {
    syncState = "offline";
    updateSyncUI();
    return;
  }
  firestoreDb = await ensureFirestore();
  if (!firestoreDb) {
    syncState = "setup";
    updateSyncUI();
    return;
  }
  const userRef = firestoreDb.collection("users").doc(currentUser.uid);
  try {
    syncState = "syncing";
    updateSyncUI();

    const [rootSnap, ...subSnaps] = await Promise.all([
      userRef.get(),
      ...SUBCOLS.map(([, colName]) => userRef.collection(colName).get()),
    ]);

    const remoteSubs = {};
    let hasSubDocs = false;
    SUBCOLS.forEach(([key], idx) => {
      const docs = subSnaps[idx].docs.map((d) => d.data());
      remoteSubs[key] = docs;
      if (docs.length) hasSubDocs = true;
    });

    if (rootSnap.exists) {
      const rootData = rootSnap.data();
      const rTs = Number(rootData.updatedAt || 0);
      const lTs = Number(S.updatedAt || 0);

      // Migrate legacy v1 single-document arrays into subcollections seamlessly
      if (
        !hasSubDocs &&
        rootData.schemaVersion !== 2 &&
        (Array.isArray(rootData.tx) || Array.isArray(rootData.cats))
      ) {
        if (rTs > lTs || !S.tx.length) {
          applyRemoteCollections({
            cats: rootData.cats || [],
            tx: rootData.tx || [],
            goals: rootData.goals || [],
            udhar: rootData.udhar || [],
            cfg: rootData.cfg,
            updatedAt: rTs || Date.now(),
          });
        }
        cloudShadow = null;
        await pushCloudState();
      } else if (hasSubDocs && (rTs > lTs || (!S.tx.length && remoteSubs.tx.length))) {
        applyRemoteCollections({
          ...remoteSubs,
          cfg: rootData.cfg,
          updatedAt: rTs,
        });
      } else if (lTs > rTs || !hasSubDocs) {
        await pushCloudState();
      } else {
        captureCloudShadow();
      }
    } else {
      await pushCloudState();
    }

    // Real-time listeners for root settings + each subcollection
    firestoreUnsubs.push(
      userRef.onSnapshot(
        (docSnap) => {
          if (!docSnap.exists || docSnap.metadata?.hasPendingWrites) return;
          const d = docSnap.data();
          const rTs = Number(d.updatedAt || 0);
          if (rTs > Number(S.updatedAt || 0) && d.cfg) {
            applyingRemote = true;
            S.cfg = Object.assign(S.cfg, d.cfg);
            S.updatedAt = rTs;
            captureCloudShadow();
            save(true);
            applyingRemote = false;
            applyPrivacy();
            theme();
            render();
          }
          syncState = "synced";
          updateSyncUI();
        },
        () => {
          syncState = "setup";
          updateSyncUI();
        },
      ),
    );

    SUBCOLS.forEach(([key, colName]) => {
      firestoreUnsubs.push(
        userRef.collection(colName).onSnapshot(
          (qSnap) => {
            if (qSnap.metadata?.hasPendingWrites) return;
            const docs = qSnap.docs.map((d) => d.data());
            const nextMap = new Map(
              docs.map((item) => [item.id, stripTsForCompare(sanitizeDocForCloud(key, item, 0))]),
            );
            const curMap = cloudShadow?.[key];
            const changed =
              !curMap ||
              curMap.size !== nextMap.size ||
              [...nextMap.entries()].some(([id, sig]) => curMap.get(id) !== sig);
            if (changed) {
              applyingRemote = true;
              S[key] = docs;
              ensureDefaultState();
              if (key === "cats") ensureIncomeCategories();
              const repaired = repairOrphanedCategories();
              captureCloudShadow();
              save(!repaired);
              applyingRemote = false;
              render();
            }
            syncState = "synced";
            updateSyncUI();
          },
          () => {
            syncState = "setup";
            updateSyncUI();
          },
        ),
      );
    });

    syncState = "synced";
    updateSyncUI();
  } catch (err) {
    console.warn("Firestore sync init error:", err);
    syncState = "setup";
    updateSyncUI();
  }
}

// ---- Magic Quick Bar & Voice Input ----
function updateMagicPreview() {
  const input = $("#magicInput");
  const prev = $("#magicPreview");
  if (!input || !prev) return;
  const parsed = parseMagicInput(input.value);
  if (!parsed) {
    prev.hidden = true;
    prev.innerHTML = "";
    return;
  }
  const c = cat(parsed.catId);
  const w = walletInfo(parsed.wallet);
  prev.hidden = false;
  prev.innerHTML = `<span>${esc(c.icon)} <b>${esc(parsed.note)}</b> · ${esc(c.name)} · ${esc(w.icon)} ${esc(w.label)}</span><b class="${parsed.type === "inc" ? "pos" : ""}">${parsed.type === "inc" ? "+" : "−"}${money(parsed.amt)}</b>`;
}

onElement("#magicInput", "input", updateMagicPreview);
onElement("#magicForm", "submit", (ev) => {
  ev.preventDefault();
  const input = $("#magicInput");
  const parsed = parseMagicInput(input.value);
  if (!parsed) {
    toast("Type amount + item, e.g. 'chai 20 cash'");
    return;
  }
  const todayStr = ymd(new Date());
  const sn = snap();
  S.tx.push({
    id: uid(),
    ts: Date.now(),
    type: parsed.type,
    amt: parsed.amt,
    cat: parsed.catId,
    wallet: parsed.wallet,
    date: todayStr,
    note: parsed.note,
    rep: "",
    nxt: "",
  });
  if (parsed.type === "exp") clearNoSpendForDate(todayStr);
  input.value = "";
  updateMagicPreview();
  save();
  haptic(12);
  render();
  toast(
    `⚡ Logged ${cat(parsed.catId).icon} ${parsed.note} · ${money(parsed.amt)}`,
    sn,
  );
});

(function initVoiceEntry() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = $("#magicMic");
  if (!SpeechRec || !micBtn) return;
  micBtn.hidden = false;
  micBtn.onclick = () => {
    try {
      const rec = new SpeechRec();
      rec.lang = "en-IN";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      micBtn.classList.add("listening");
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || "";
        $("#magicInput").value = transcript;
        updateMagicPreview();
        if (parseMagicInput(transcript)) {
          $("#magicForm").requestSubmit();
        }
      };
      rec.onerror = () => toast("Voice input unavailable");
      rec.onend = () => micBtn.classList.remove("listening");
      rec.start();
    } catch (e) {
      micBtn.classList.remove("listening");
    }
  };
})();

// ---- Custom Quick-Log Presets Modal ----
function renderPresetsList() {
  ensureDefaultPresets();
  const ul = $("#presetList");
  const catSel = $("#pCat");
  if (catSel) {
    catSel.innerHTML = S.cats
      .map((c) => `<option value="${esc(c.id)}">${esc(c.icon)} ${esc(c.name)} (${c.type})</option>`)
      .join("");
  }
  if (!ul) return;
  ul.innerHTML = "";
  (S.cfg.presets || []).forEach((p) => {
    const c = cat(p.catId);
    const w = walletInfo(p.wallet);
    const li = $d.createElement("li");
    li.innerHTML = `
      <div class="ic" style="background:${col(c.color)}22">${esc(p.icon || c.icon)}</div>
      <div class="b">
        <div class="t">${esc(p.label)}</div>
        <div class="m">${esc(c.name)} · ${esc(w.icon)} ${esc(w.label)} · ${money(p.amt)}</div>
      </div>
      <button type="button" class="danger" style="min-height:36px;padding:4px 10px">🗑</button>
    `;
    li.querySelector("button").onclick = () => {
      S.cfg.presets = S.cfg.presets.filter((x) => x.id !== p.id);
      save();
      renderPresetsList();
      render();
    };
    ul.append(li);
  });
  if (!S.cfg.presets.length) {
    ul.innerHTML = '<li class="empty">No shortcuts yet. Add one below!</li>';
  }
}

function openPresetsModal() {
  renderPresetsList();
  $("#pLabel").value = "";
  $("#pIcon").value = "";
  $("#pAmt").value = "";
  $("#dp").showModal();
}

onElement("#pAddBtn", "click", () => {
  const label = $("#pLabel").value.trim();
  const amt = parseAmount($("#pAmt").value);
  const catId = $("#pCat").value;
  if (!label || !Number.isFinite(amt) || amt <= 0 || !catId) {
    toast("Enter label, valid amount, and category");
    return;
  }
  ensureDefaultPresets();
  S.cfg.presets.push({
    id: uid(),
    label,
    icon: $("#pIcon").value.trim() || cat(catId).icon || "⚡",
    amt,
    wallet: $("#pWallet").value || "upi",
    catId,
  });
  save();
  $("#pLabel").value = "";
  $("#pIcon").value = "";
  $("#pAmt").value = "";
  renderPresetsList();
  render();
  toast(`Added shortcut: ${label}`);
});

// ---- Privacy, Reminder, Sync Now, CSV & Share Summary ----
onElement("#privacyToggle", "click", () => {
  S.cfg.privacy = !S.cfg.privacy;
  applyPrivacy();
  save();
  haptic(8);
  toast(S.cfg.privacy ? "🙈 Privacy mode ON" : "👁️ Amounts visible");
});

onElement("#syncNowBtn", "click", () => pushCloudState(true));

function checkEveningReminder() {
  if (!S.cfg.reminder9pm || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  const now = new Date();
  if (now.getHours() < 21) return;
  const todayStr = ymd(now);
  if (localStorage.getItem("ex.rem." + todayStr)) return;
  const hasToday = S.tx.some((t) => t.date === todayStr) || (S.cfg.noSpendDays || []).includes(todayStr);
  if (!hasToday) {
    try {
      new Notification("Expense Tracker Reminder 💰", {
        body: "Aaj ka kharch log kiya? 1-tap mein add karo ya No-Spend Day mark karo!",
        icon: "icons/icon-192.png",
      });
      localStorage.setItem("ex.rem." + todayStr, "1");
    } catch (e) {}
  }
}

onElement("#remToggle", "click", async () => {
  if (!("Notification" in window)) {
    toast("Notifications not supported in this browser");
    return;
  }
  if (!S.cfg.reminder9pm) {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      toast("Notification permission denied");
      return;
    }
    S.cfg.reminder9pm = true;
    toast("🔔 Daily 9 PM check-in enabled!");
  } else {
    S.cfg.reminder9pm = false;
    toast("Reminder turned off");
  }
  save();
  rSet();
});

onElement("#xCsv", "click", () => {
  const escCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [
    ["Date", "Type", "Category", "Wallet", "ToWallet", "Amount", "Note", "Repeat"],
    ...[...S.tx]
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((t) => [
        t.date,
        t.type === "inc" ? "Income" : t.type === "xfer" ? "Transfer" : "Expense",
        t.type === "xfer" ? "Transfer" : cat(t.cat).name,
        walletInfo(t.wallet).label,
        t.type === "xfer" ? walletInfo(t.toWallet).label : "",
        t.amt,
        t.note || "",
        t.rep || "",
      ]),
  ];
  const csv = rows.map((r) => r.map(escCsv).join(",")).join("\n");
  dl("expense-export-" + ymd(new Date()) + ".csv", csv, "text/csv;charset=utf-8");
  toast("Exported CSV 📊");
});

// ---- Smart CSV Import (RFC-4180 + Bank CSV support) ----
function parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const src = String(text || "").replace(/^\uFEFF/, "");

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  return rows;
}

function normalizeCsvDate(raw) {
  const s = String(raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ymdSlash = s.match(/^(\d{4})[\/.](\d{1,2})[\/.](\d{1,2})$/);
  if (ymdSlash) {
    return `${ymdSlash[1]}-${p2(ymdSlash[2])}-${p2(ymdSlash[3])}`;
  }
  const dmy = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/);
  if (dmy) {
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const mNum = Number(dmy[2]);
    const dNum = Number(dmy[1]);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${yr}-${p2(mNum)}-${p2(dNum)}`;
    }
  }
  return "";
}

function parseCsvTransactions(text) {
  const grid = parseCsvText(text);
  if (grid.length < 2) return [];
  const headers = grid[0].map((h) => h.trim().toLowerCase());
  const findCol = (aliases) => headers.findIndex((h) => aliases.includes(h));

  const idxDate = findCol(["date", "txn date", "transaction date", "value date", "dt"]);
  const idxAmt = findCol(["amount", "amt", "value", "txn amount"]);
  const idxDebit = findCol(["debit", "withdrawal", "dr", "paid"]);
  const idxCredit = findCol(["credit", "deposit", "cr", "received"]);
  const idxType = findCol(["type", "dr/cr", "transaction type"]);
  const idxCat = findCol(["category", "cat"]);
  const idxWallet = findCol(["wallet", "account", "mode", "payment mode"]);
  const idxToWallet = findCol(["towallet", "to wallet", "to_wallet"]);
  const idxNote = findCol(["note", "description", "narration", "particulars", "remarks", "memo"]);

  if (idxDate < 0 || (idxAmt < 0 && idxDebit < 0 && idxCredit < 0)) {
    return [];
  }

  const results = [];
  for (let i = 1; i < grid.length; i++) {
    const cols = grid[i];
    const date = normalizeCsvDate(cols[idxDate]);
    if (!date) continue;

    let type = "exp";
    let amt = 0;
    const rawType = idxType >= 0 ? String(cols[idxType] || "").trim().toLowerCase() : "";
    if (idxAmt >= 0) {
      const cleaned = String(cols[idxAmt] || "").replace(/[₹$,\s]/g, "");
      const num = parseFloat(cleaned);
      if (!Number.isFinite(num) || num === 0) continue;
      amt = Math.round(Math.abs(num) * 100) / 100;
      if (num < 0) type = "exp";
      if (/^(inc|income|cr|credit|deposit)/.test(rawType)) type = "inc";
      else if (/^(xfer|transfer)/.test(rawType)) type = "xfer";
      else if (/^(exp|expense|dr|debit)/.test(rawType)) type = "exp";
      else if (num > 0 && idxAmt >= 0 && !rawType && idxType < 0) type = "exp";
    } else {
      const crVal = idxCredit >= 0 ? parseFloat(String(cols[idxCredit] || "").replace(/[₹$,\s]/g, "")) : 0;
      const drVal = idxDebit >= 0 ? parseFloat(String(cols[idxDebit] || "").replace(/[₹$,\s]/g, "")) : 0;
      if (Number.isFinite(crVal) && crVal > 0) {
        type = "inc";
        amt = Math.round(crVal * 100) / 100;
      } else if (Number.isFinite(drVal) && drVal > 0) {
        type = "exp";
        amt = Math.round(drVal * 100) / 100;
      } else continue;
    }

    const note = (idxNote >= 0 ? String(cols[idxNote] || "").trim() : "").slice(0, 300);
    const rawWallet = idxWallet >= 0 ? String(cols[idxWallet] || "").trim().toLowerCase() : "";
    const allW = getWallets();
    const matchW = (raw) => {
      if (!raw) return allW[0]?.id || "upi";
      const found = allW.find(
        (w) => w.id.toLowerCase() === raw || w.label.toLowerCase().includes(raw) || raw.includes(w.label.toLowerCase()),
      );
      return found ? found.id : raw.includes("cash") ? "cash" : raw.includes("card") ? "card" : "upi";
    };
    const wallet = matchW(rawWallet);
    const rawTo = idxToWallet >= 0 ? String(cols[idxToWallet] || "").trim().toLowerCase() : "";
    const toWallet = type === "xfer" ? matchW(rawTo) : "";

    let catId = "";
    if (type !== "xfer") {
      const rawCat = idxCat >= 0 ? String(cols[idxCat] || "").trim().toLowerCase() : "";
      const matched = rawCat
        ? S.cats.find((c) => c.type === type && c.name.toLowerCase() === rawCat)
        : null;
      catId =
        matched?.id ||
        suggestCategoryFromNote(note, type) ||
        defaultCategoryForType(type);
    }

    results.push({
      type,
      amt,
      cat: catId,
      wallet,
      toWallet,
      date,
      note,
      rep: "",
    });
  }
  return results;
}

onElement("#iCsv", "click", () => $("#csvFile")?.click());

onElement("#csvFile", "change", (ev) => {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => toast("Could not read CSV file");
  reader.onload = () => {
    pendingCsvRows = parseCsvTransactions(reader.result);
    const sumEl = $("#csvSummary");
    const prevEl = $("#csvPreview");
    const confirmBtn = $("#csvConfirmBtn");
    if (!pendingCsvRows.length) {
      sumEl.textContent = "No valid rows found. Ensure CSV has Date and Amount columns.";
      prevEl.innerHTML = "";
      if (confirmBtn) confirmBtn.disabled = true;
    } else {
      const totalExp = sumT(pendingCsvRows, "exp");
      const totalInc = sumT(pendingCsvRows, "inc");
      sumEl.textContent = `Found ${pendingCsvRows.length} rows · Expense ${money(totalExp)} · Income ${money(totalInc)}`;
      prevEl.innerHTML = pendingCsvRows
        .slice(0, 8)
        .map((r) => {
          const c = r.type === "xfer" ? { icon: "⇄", name: "Transfer" } : cat(r.cat);
          return `<div class="csv-row"><span>${esc(r.date)} · ${esc(c.icon)} ${esc(r.note || c.name)}</span><b class="${r.type === "inc" ? "pos" : ""}">${r.type === "inc" ? "+" : "−"}${money(r.amt)}</b></div>`;
        })
        .join("") + (pendingCsvRows.length > 8 ? `<div class="m">+ ${pendingCsvRows.length - 8} more rows...</div>` : "");
      if (confirmBtn) confirmBtn.disabled = false;
    }
    $("#dcsv").returnValue = "";
    $("#dcsv").showModal();
  };
  reader.readAsText(file);
});

$("#dcsv")?.addEventListener("close", () => {
  if ($("#dcsv").returnValue !== "save" || !pendingCsvRows.length) {
    pendingCsvRows = [];
    return;
  }
  const baseTs = Date.now();
  const imported = pendingCsvRows.map((r, i) => ({
    ...r,
    id: uid() + i.toString(36),
    ts: baseTs + i,
  }));
  S.tx.push(...imported);
  pendingCsvRows = [];
  save();
  haptic(12);
  render();
  toast(`Imported ${imported.length} transactions 📥`);
});

onElement("#xShare", "click", async () => {
  const l = month();
  const I = sumT(l, "inc");
  const E = sumT(l, "exp");
  const mLabel = ms().toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const top = Object.entries(byCat(l)).sort((a, b) => b[1] - a[1])[0];
  const streak = calcStreak();
  const summary = [
    `💰 Expense Summary — ${mLabel}`,
    `• Income: ${money(I)}`,
    `• Spent: ${money(E)}`,
    `• Net Saved: ${money(I - E)}`,
    top ? `• Top Spend: ${cat(top[0]).icon} ${cat(top[0]).name} (${money(top[1])})` : null,
    streak.count ? `• Streak: 🔥 ${streak.count} days` : null,
  ]
    .filter(Boolean)
    .join("\n");

  if (navigator.share) {
    try {
      await navigator.share({ title: `Expense Summary (${mLabel})`, text: summary });
      return;
    } catch (e) {}
  }
  try {
    await navigator.clipboard.writeText(summary);
    toast("Summary copied to clipboard! 📋");
  } catch (e) {
    alert(summary);
  }
});

// ---- Multi-Select Bulk Delete in Activity ----
onElement("#txSelectToggle", "click", () => {
  txSelectMode = !txSelectMode;
  if (!txSelectMode) selectedTxIds.clear();
  rTx();
});

onElement("#txSelectAll", "click", () => {
  const allSelected =
    lastRenderedTxIds.length > 0 &&
    lastRenderedTxIds.every((id) => selectedTxIds.has(id));
  if (allSelected) {
    lastRenderedTxIds.forEach((id) => selectedTxIds.delete(id));
  } else {
    lastRenderedTxIds.forEach((id) => selectedTxIds.add(id));
  }
  rTx();
});

onElement("#txDeleteSel", "click", () => {
  const toDelete = new Set(
    [...selectedTxIds].filter((id) => lastRenderedTxIds.includes(id)),
  );
  if (!toDelete.size) return;
  const sn = snap();
  S.tx = S.tx.filter((t) => !toDelete.has(t.id));
  toDelete.forEach((id) => deleteReceiptBlob(id));
  selectedTxIds.clear();
  txSelectMode = false;
  save();
  haptic(14);
  render();
  toast(`Deleted ${toDelete.size} transaction${toDelete.size > 1 ? "s" : ""}`, sn);
});

onElement("#uSettleLog", "change", (ev) => {
  const wrap = $("#uSettleWalletWrap");
  if (wrap) wrap.hidden = !ev.target.checked;
});

$("#duSettle")?.addEventListener("close", () => {
  const uId = settlingUdharId;
  settlingUdharId = "";
  if ($("#duSettle").returnValue !== "save" || !uId) return;
  const u = (S.udhar || []).find((x) => x.id === uId);
  if (!u) return;
  const sn = snap();
  u.settled = true;
  u.settledAt = Date.now();
  const logToWallet = $("#uSettleLog")?.checked;
  if (logToWallet) {
    const wallets = getWallets();
    const wId = wallets.some((w) => w.id === $("#uSettleWallet").value)
      ? $("#uSettleWallet").value
      : wallets[0]?.id || "upi";
    const isRec = u.type === "rec";
    const txType = isRec ? "inc" : "exp";
    const txCat = isRec
      ? findCategoryByHint(["other", "cashback", "salary"], "inc")?.id ||
        defaultCategoryForType("inc")
      : findCategoryByHint(["other", "bills", "food"], "exp")?.id ||
        defaultCategoryForType("exp");
    const txId = uid();
    S.tx.push({
      id: txId,
      type: txType,
      amt: u.amt,
      cat: txCat,
      wallet: wId,
      toWallet: "",
      date: ymd(new Date()),
      note: `Udhar settled: ${u.person}${u.note ? " · " + u.note : ""}`.slice(0, 300),
      rep: "",
      ts: Date.now(),
    });
    u.settledWallet = wId;
    u.settledTxId = txId;
  } else {
    u.settledWallet = "";
    u.settledTxId = "";
  }
  save();
  haptic(12);
  render();
  toast(
    u.settledWallet
      ? `Settled with ${u.person} & updated ${walletInfo(u.settledWallet).label} ✔`
      : `Settled with ${u.person} ✔`,
    sn,
  );
});

// ---- Custom Wallets, Opening Balances & Credit Cards ----
function renderWalletsManager() {
  const listEl = $("#wManageList");
  if (!listEl) return;
  const wallets = getWallets();
  const bal = walletBalances(S.tx);
  listEl.innerHTML = "";
  wallets.forEach((w) => {
    const isBuiltIn = ["upi", "cash", "card"].includes(w.id);
    const row = $d.createElement("div");
    row.className = "wallet-manage-row";
    row.dataset.wid = w.id;
    const creditMeta =
      w.kind === "credit" && w.limit > 0
        ? `Limit: ${money(w.limit)}${w.dueDay ? ` · Due ${w.dueDay}th` : ""}`
        : `Bal: ${money(bal[w.id] || 0)}`;
    row.innerHTML = `
      <div>
        <b>${esc(w.icon)} ${esc(w.label)}</b>
        <div class="m">${esc(creditMeta)}</div>
      </div>
      <input type="number" step="any" data-wopen="${esc(w.id)}" value="${w.opening || ""}" placeholder="0" aria-label="Opening balance for ${esc(w.label)}" />
      ${isBuiltIn ? '<span class="m" style="font-size:0.72rem">Core</span>' : `<button type="button" class="danger" data-wdel="${esc(w.id)}" style="min-height:32px;padding:4px 8px">🗑</button>`}
    `;
    const delBtn = row.querySelector("[data-wdel]");
    if (delBtn) {
      delBtn.onclick = () => {
        const usedCount = S.tx.filter((t) => t.wallet === w.id || t.toWallet === w.id).length;
        if (usedCount > 0 && !confirm(`Reassign ${usedCount} transactions to UPI and remove ${w.label}?`)) {
          return;
        }
        if (usedCount > 0) {
          S.tx.forEach((t) => {
            if (t.wallet === w.id) t.wallet = "upi";
            if (t.toWallet === w.id) t.toWallet = "upi";
          });
        }
        S.cfg.wallets = getWallets().filter((x) => x.id !== w.id);
        save();
        renderWalletsManager();
        render();
        toast(`Removed ${w.label}`);
      };
    }
    listEl.append(row);
  });
}

function openWalletBalancesModal() {
  renderWalletsManager();
  if ($("#wCreditFields")) $("#wCreditFields").hidden = ($("#wNewKind")?.value || "bank") !== "credit";
  $("#dw").returnValue = "";
  $("#dw").showModal();
}

onElement("#openWalletBalBtn", "click", openWalletBalancesModal);

onElement("#wNewKind", "change", (e) => {
  if ($("#wCreditFields")) $("#wCreditFields").hidden = e.target.value !== "credit";
});

onElement("#wAddBtn", "click", () => {
  const label = $("#wNewLabel")?.value.trim();
  const icon = $("#wNewIcon")?.value.trim() || "🏦";
  const kind = $("#wNewKind")?.value || "bank";
  const opening = Math.round((Number($("#wNewOpen")?.value) || 0) * 100) / 100;
  const limit = kind === "credit" ? Math.max(0, Number($("#wNewLimit")?.value) || 0) : 0;
  const dueDay = kind === "credit" ? Math.min(31, Math.max(0, Math.round(Number($("#wNewDue")?.value) || 0))) : 0;
  if (!label) {
    toast("Enter wallet or card name");
    return;
  }
  const current = getWallets();
  if (current.length >= 30) {
    toast("Maximum 30 wallets allowed");
    return;
  }
  current.push({
    id: "w_" + uid(),
    label: label.slice(0, 32),
    icon: icon.slice(0, 8),
    kind,
    opening,
    limit,
    dueDay,
  });
  S.cfg.wallets = current;
  $("#wNewLabel").value = "";
  $("#wNewIcon").value = "";
  $("#wNewOpen").value = "";
  if ($("#wNewLimit")) $("#wNewLimit").value = "";
  if ($("#wNewDue")) $("#wNewDue").value = "";
  save();
  renderWalletsManager();
  render();
  toast(`Added ${icon} ${label} ✔`);
});

$("#dw")?.addEventListener("close", () => {
  if ($("#dw").returnValue !== "save") return;
  const list = getWallets();
  list.forEach((w) => {
    const inp = $d.querySelector(`#wManageList input[data-wopen="${CSS.escape(w.id)}"]`);
    if (inp) w.opening = Math.round((Number(inp.value) || 0) * 100) / 100;
  });
  S.cfg.wallets = list;
  S.cfg.walletOpening = {
    upi: list.find((w) => w.id === "upi")?.opening || 0,
    cash: list.find((w) => w.id === "cash")?.opening || 0,
    card: list.find((w) => w.id === "card")?.opening || 0,
  };
  save();
  haptic(10);
  render();
  toast("Wallets & balances updated ✔");
});

// ---- Language & PDF Scope ----
onElement("#langSel", "change", (e) => {
  S.cfg.lang = I18N[e.target.value] ? e.target.value : "en";
  save();
  render();
  toast("Language updated ✔");
});

$("#accentPicker")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-accent]");
  if (!btn) return;
  const pick = ACCENTS.find((x) => x.id === btn.dataset.accent);
  if (!pick) return;
  S.cfg.accent = pick.id;
  save();
  theme();
  rSet();
  toast(`Accent: ${pick.label} ✔`);
});

onElement("#pdfScope", "change", (e) => {
  S.cfg.pdfScope = e.target.value === "month" ? "month" : "all";
  save();
});

// ---- 4-Digit App PIN Lock ----
async function hashPin(pin) {
  const text = `ex-pin-v1:${pin}`;
  if (window.crypto?.subtle) {
    const bytes = new TextEncoder().encode(text);
    const digest = await window.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function updatePinDots() {
  const dots = $d.querySelectorAll("#pinDots span");
  dots.forEach((d, idx) => d.classList.toggle("on", idx < pinBuffer.length));
}

function bufToB64Url(buf) {
  const bytes = new Uint8Array(buf);
  let str = "";
  bytes.forEach((b) => (str += String.fromCharCode(b)));
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64UrlToBuf(str) {
  const norm = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(norm);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function isBiometricAvailable() {
  if (!window.PublicKeyCredential || !navigator.credentials) return false;
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch (e) {
    return false;
  }
}

async function registerBiometricLock() {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error("Biometric unlock not supported in this browser");
  }
  const challenge = new Uint8Array(32);
  window.crypto?.getRandomValues?.(challenge);
  const userId = new Uint8Array(16);
  window.crypto?.getRandomValues?.(userId);
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: "LifeExpense Tracker", id: location.hostname || "localhost" },
      user: {
        id: userId,
        name: currentUser?.email || "user@lifeexpense.local",
        displayName: currentUser?.name || "LifeExpense User",
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        userVerification: "required",
      },
      timeout: 60000,
    },
  });
  if (!cred?.rawId) throw new Error("Biometric setup cancelled");
  return bufToB64Url(cred.rawId);
}

async function verifyBiometricLock() {
  if (!S.cfg?.bioCredId || !window.PublicKeyCredential || !navigator.credentials) return false;
  const challenge = new Uint8Array(32);
  window.crypto?.getRandomValues?.(challenge);
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      rpId: location.hostname || "localhost",
      allowCredentials: [{ id: b64UrlToBuf(S.cfg.bioCredId), type: "public-key" }],
      userVerification: "required",
      timeout: 60000,
    },
  });
  return Boolean(assertion?.rawId);
}

function openPinOverlay(flow) {
  pinFlow = flow;
  pinBuffer = "";
  if (flow === "create") pinFirstEntry = "";
  const titles = {
    unlock: ["Enter 4-Digit PIN", "Unlock your expense tracker"],
    create: ["Create 4-Digit PIN", "Choose a 4-digit app lock PIN"],
    confirm: ["Confirm PIN", "Re-enter your 4-digit PIN"],
    disable: ["Remove PIN Lock", "Enter your current 4-digit PIN"],
  };
  const [t, s] = titles[flow] || titles.unlock;
  $("#pinTitle").textContent = t;
  $("#pinSub").textContent = s;
  $("#pinErr").textContent = "";
  const canCancel = flow !== "unlock";
  $("#pinCancelBtn").hidden = !canCancel;
  $("#pinSpacer").hidden = canCancel;
  if ($("#pinBioBtn")) {
    $("#pinBioBtn").hidden = !(flow === "unlock" && S.cfg?.bioCredId);
  }
  updatePinDots();
  $("#pinLock").hidden = false;
}

onElement("#pinBioBtn", "click", async () => {
  try {
    const ok = await verifyBiometricLock();
    if (ok) {
      pinUnlocked = true;
      $("#pinLock").hidden = true;
      haptic(12);
    }
  } catch (err) {
    $("#pinErr").textContent = "Biometrics unavailable — enter your 4-digit PIN.";
  }
});

onElement("#bioToggle", "click", async () => {
  if (!S.cfg.pinHash) {
    toast("Set a 4-digit PIN first as fallback 🔒");
    openPinOverlay("create");
    return;
  }
  if (S.cfg.bioCredId) {
    S.cfg.bioCredId = "";
    save();
    rSet();
    toast("Biometric unlock disabled");
    return;
  }
  const avail = await isBiometricAvailable();
  if (!avail) {
    toast("Fingerprint / Face ID hardware unavailable in this browser");
    return;
  }
  try {
    S.cfg.bioCredId = await registerBiometricLock();
    save();
    rSet();
    toast("🧬 Biometric / Passkey unlock enabled!");
  } catch (err) {
    toast(err.message || "Biometric setup cancelled");
  }
});

onElement("#pinCancelBtn", "click", () => {
  pinBuffer = "";
  $("#pinLock").hidden = true;
});

onElement("#pinSetupBtn", "click", () => {
  openPinOverlay(S.cfg.pinHash ? "disable" : "create");
});

onElement("#autoLockToggle", "click", () => {
  if (!S.cfg.pinHash) {
    toast("Set a 4-digit PIN first 🔒");
    openPinOverlay("create");
    return;
  }
  S.cfg.autoLock = !S.cfg.autoLock;
  save();
  rSet();
  toast(S.cfg.autoLock ? "🔒 Auto-lock on tab return enabled" : "Auto-lock turned off");
});

$("#pinPad")?.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("button[data-k]");
  if (!btn) return;
  const k = btn.dataset.k;
  $("#pinErr").textContent = "";
  if (k === "back") {
    pinBuffer = pinBuffer.slice(0, -1);
    updatePinDots();
    return;
  }
  if (!/^\d$/.test(k) || pinBuffer.length >= 4) return;
  pinBuffer += k;
  updatePinDots();
  haptic(6);

  if (pinBuffer.length < 4) return;
  const entered = pinBuffer;

  if (pinFlow === "create") {
    pinFirstEntry = entered;
    setTimeout(() => openPinOverlay("confirm"), 120);
    return;
  }

  if (pinFlow === "confirm") {
    if (entered !== pinFirstEntry) {
      pinBuffer = "";
      updatePinDots();
      $("#pinErr").textContent = "PINs did not match. Try again.";
      return;
    }
    S.cfg.pinHash = await hashPin(entered);
    pinUnlocked = true;
    save();
    $("#pinLock").hidden = true;
    rSet();
    toast("🔒 4-Digit PIN Lock enabled!");
    return;
  }

  const digest = await hashPin(entered);
  if (digest !== S.cfg.pinHash) {
    pinBuffer = "";
    updatePinDots();
    haptic(25);
    $("#pinErr").textContent = "Incorrect PIN. Try again.";
    return;
  }

  if (pinFlow === "disable") {
    S.cfg.pinHash = "";
    S.cfg.bioCredId = "";
    S.cfg.autoLock = false;
    pinUnlocked = false;
    save();
    $("#pinLock").hidden = true;
    rSet();
    toast("PIN Lock removed");
    return;
  }

  pinUnlocked = true;
  $("#pinLock").hidden = true;
});

$("#googleAuthBtn").onclick = async () => {
  $("#authErr").textContent = "";
  if (firebaseAuth) {
    try {
      const provider = new window.firebase.auth.GoogleAuthProvider();
      const res = await firebaseAuth.signInWithPopup(provider);
      const u = res.user;
      enterAuthenticatedApp({
        uid: u.uid,
        name: u.displayName || "Google User",
        email: u.email || "",
        photo: u.photoURL || "",
        provider: "google",
      });
      return;
    } catch (err) {
      $("#authErr").textContent = err.message || "Google Sign-In cancelled.";
      return;
    }
  }
  $("#authErr").textContent =
    "Google Sign-In ke liye auth-config.js mein apna Firebase Web Config add karo (ya Guest mode use karo).";
};

$("#closeAuthBtn").onclick = () => {
  $("#authDialog").close();
};

$("#openAuthBtn").onclick = () => openAuthModal();

$("#userChip").onclick = () => {
  if (!currentUser || currentUser.provider === "guest") openAuthModal();
  else setTab("set");
};

$("#logoutBtn").onclick = async () => {
  stopFirestoreSync();
  if (firebaseAuth) {
    try {
      await firebaseAuth.signOut();
    } catch (e) {}
  }
  enterAuthenticatedApp({
    uid: "guest",
    name: "Guest",
    email: "",
    photo: "",
    provider: "guest",
  });
  toast("Signed out (Guest mode active)");
};

const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");

systemTheme.addEventListener?.("change", () => {
  if (getTheme() === "auto") {
    theme();
  }
});

async function bootstrap() {
  theme();

  let savedSession = null;
  try {
    savedSession = JSON.parse(localStorage.getItem(AUTH_SESSION_KEY) || "null");
  } catch (e) {}

  const guestUser = {
    uid: "guest",
    name: "Guest",
    email: "",
    photo: "",
    provider: "guest",
  };

  // Boot immediately into saved local/guest session so there is zero login wall on /
  enterAuthenticatedApp(
    savedSession && savedSession.uid ? savedSession : guestUser,
  );

  firebaseAuth = await initFirebaseIfConfigured();
  if (firebaseAuth) {
    firebaseAuth.onAuthStateChanged((fbUser) => {
      if (fbUser) {
        enterAuthenticatedApp({
          uid: fbUser.uid,
          name: fbUser.displayName || fbUser.email?.split("@")[0] || "User",
          email: fbUser.email || "",
          photo: fbUser.photoURL || "",
          provider: fbUser.providerData?.some((p) => p.providerId === "google.com")
            ? "google"
            : "firebase",
        });
      }
    });
  }
}

bootstrap();

addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    return;
  }
  if (currentUser) {
    if (
      S.cfg?.pinHash &&
      S.cfg?.autoLock &&
      hiddenAt > 0 &&
      Date.now() - hiddenAt > 5000
    ) {
      pinUnlocked = false;
      openPinOverlay("unlock");
    }
    hiddenAt = 0;
    runRec();
    render();
    checkEveningReminder();
  }
});
// ---- PWA plumbing ----
if ("serviceWorker" in navigator)
  addEventListener("load", () => navigator.serviceWorker.register("sw.js"));
const off$ = $("#offline"),
  setOn = () => (off$.hidden = navigator.onLine);
addEventListener("online", () => {
  setOn();
  if (currentUser && (currentUser.provider === "google" || currentUser.provider === "firebase")) {
    pushCloudState();
  }
});
addEventListener("offline", () => {
  setOn();
  if (currentUser && (currentUser.provider === "google" || currentUser.provider === "firebase")) {
    syncState = "offline";
    updateSyncUI();
  }
});
setOn();
let deferred;
const btn = $("#install");
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e;
  btn.hidden = false;
});
btn.onclick = async () => {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice;
  deferred = null;
  btn.hidden = true;
};
addEventListener("appinstalled", () => (btn.hidden = true));

// ---- Shared Trip / Flat Split Rooms ("Splitwise-Lite") ----
function groupStorageKey(uidVal) {
  return `ex.groups.u.${uidVal || "guest"}`;
}

function loadGroupsData(userId) {
  try {
    const raw = localStorage.getItem(groupStorageKey(userId));
    GROUPS = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(GROUPS)) GROUPS = [];
  } catch (e) {
    GROUPS = [];
  }
}

function saveGroupsData() {
  try {
    localStorage.setItem(groupStorageKey(currentUser?.uid), JSON.stringify(GROUPS));
  } catch (e) {}
}

function computeSimplifiedDebts(group) {
  const members = Array.isArray(group?.members) ? group.members.filter(Boolean) : [];
  const expenses = Array.isArray(group?.expenses) ? group.expenses : [];
  if (members.length < 2 || !expenses.length) return [];
  const paid = {};
  members.forEach((m) => (paid[m] = 0));
  let total = 0;
  expenses.forEach((ex) => {
    const a = Number(ex.amt) || 0;
    if (a <= 0) return;
    const payer = members.includes(ex.paidBy) ? ex.paidBy : members[0];
    paid[payer] = (paid[payer] || 0) + a;
    total += a;
  });
  const share = total / members.length;
  const creditors = [];
  const debtors = [];
  members.forEach((m) => {
    const net = Math.round(((paid[m] || 0) - share) * 100) / 100;
    if (net > 0.01) creditors.push({ name: m, amt: net });
    else if (net < -0.01) debtors.push({ name: m, amt: -net });
  });
  creditors.sort((a, b) => b.amt - a.amt);
  debtors.sort((a, b) => b.amt - a.amt);
  const transfers = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const give = debtors[i];
    const take = creditors[j];
    const amt = Math.round(Math.min(give.amt, take.amt) * 100) / 100;
    if (amt > 0.01) transfers.push({ from: give.name, to: take.name, amt });
    give.amt = Math.round((give.amt - amt) * 100) / 100;
    take.amt = Math.round((take.amt - amt) * 100) / 100;
    if (give.amt <= 0.01) i++;
    if (take.amt <= 0.01) j++;
  }
  return transfers;
}

function encodeGroupShare(group) {
  const compact = {
    id: group.id,
    code: group.code || "",
    name: group.name,
    members: group.members,
    expenses: (group.expenses || []).slice(-100),
  };
  return btoa(unescape(encodeURIComponent(JSON.stringify(compact))));
}

function decodeGroupShare(token) {
  try {
    let raw = String(token || "").trim();
    if (!raw) return null;
    if (raw.includes("group=")) {
      const u = new URL(raw, location.href);
      raw = u.searchParams.get("group") || raw;
    }
    const obj = JSON.parse(decodeURIComponent(escape(atob(raw))));
    if (!obj || !obj.name || !Array.isArray(obj.members)) return null;
    return {
      id: String(obj.id || uid()),
      code: String(obj.code || "").slice(0, 24),
      name: String(obj.name).slice(0, 80),
      members: obj.members.map((m) => String(m).trim()).filter(Boolean).slice(0, 25),
      expenses: Array.isArray(obj.expenses) ? obj.expenses : [],
      ownerUid: currentUser?.uid || "guest",
      updatedAt: Date.now(),
    };
  } catch (e) {
    return null;
  }
}

async function syncGroupToCloud(group) {
  if (
    !group ||
    !currentUser ||
    (currentUser.provider !== "google" && currentUser.provider !== "firebase")
  ) {
    return false;
  }
  if (!firestoreDb) firestoreDb = await ensureFirestore();
  if (!firestoreDb) return false;
  try {
    const memberUids = Array.isArray(group.memberUids) && group.memberUids.length
      ? group.memberUids
      : [currentUser.uid];
    if (!memberUids.includes(currentUser.uid)) memberUids.push(currentUser.uid);
    const payload = {
      id: String(group.id),
      name: String(group.name || "Trip").slice(0, 80),
      code: String(group.code || "").slice(0, 24),
      members: (group.members || []).slice(0, 25),
      expenses: (group.expenses || []).slice(-500),
      ownerUid: String(group.ownerUid || currentUser.uid).slice(0, 128),
      memberUids: memberUids.slice(0, 25),
      updatedAt: Date.now(),
    };
    await firestoreDb.collection("groups").doc(group.id).set(payload, { merge: true });
    return true;
  } catch (e) {
    return false;
  }
}

async function importGroupFromTokenOrId(rawInput, switchToTab = false) {
  const token = String(rawInput || "").trim();
  if (!token) return;
  let g = decodeGroupShare(token);
  if (!g && firestoreDb && currentUser && (currentUser.provider === "google" || currentUser.provider === "firebase")) {
    try {
      const snap = await firestoreDb.collection("groups").doc(token).get();
      if (snap.exists) g = snap.data();
    } catch (e) {}
  }
  if (!g) {
    if (!switchToTab) toast("Invalid group invite link or code");
    else render();
    return;
  }
  const idx = GROUPS.findIndex((x) => x.id === g.id);
  if (idx >= 0) GROUPS[idx] = g;
  else GROUPS.unshift(g);
  saveGroupsData();
  if (switchToTab) {
    planTab = "udhar";
    tab = "bud";
    S.cfg.lastTab = "bud";
  }
  render();
  openGroupRoom(g.id);
  toast(`Joined group "${g.name}" ✈️`);
}

function rGroups() {
  const ul = $("#groupsList");
  const empty = $("#groupsEmpty");
  if (!ul || !empty) return;
  ul.innerHTML = "";
  GROUPS.forEach((g) => {
    const total = (g.expenses || []).reduce((s, e) => s + Number(e.amt || 0), 0);
    const transfers = computeSimplifiedDebts(g);
    const li = $d.createElement("li");
    li.className = "group-card";
    li.innerHTML = `
      <div>
        <div class="t"><b>✈️ ${esc(g.name)}</b> <small class="m">· ${g.members.length} members</small></div>
        <div class="m">Total: ${money(total)} · ${transfers.length ? `${transfers.length} settlement${transfers.length > 1 ? "s" : ""}` : "All settled ✔"}</div>
      </div>
      <span class="m">Open ›</span>
    `;
    li.onclick = () => openGroupRoom(g.id);
    ul.append(li);
  });
  empty.hidden = GROUPS.length > 0;
}

function renderGroupRoom(g) {
  const total = (g.expenses || []).reduce((s, e) => s + Number(e.amt || 0), 0);
  $("#grRoomTitle").textContent = `✈️ ${g.name}`;
  $("#grRoomMeta").textContent = `${g.members.join(", ")} · Total ${money(total)}`;

  const syncBtn = $("#grSyncBtn");
  if (syncBtn) {
    syncBtn.hidden = !(
      currentUser &&
      (currentUser.provider === "google" || currentUser.provider === "firebase")
    );
  }

  const paidSel = $("#gePaidBy");
  if (paidSel) {
    const prev = paidSel.value;
    paidSel.innerHTML = g.members
      .map((m) => `<option value="${esc(m)}">Paid by: ${esc(m)}</option>`)
      .join("");
    if (g.members.includes(prev)) paidSel.value = prev;
  }

  const transfers = computeSimplifiedDebts(g);
  const settleBox = $("#grSettlements");
  if (settleBox) {
    settleBox.innerHTML = transfers.length
      ? ""
      : '<p class="m" style="margin:4px 0">Everyone is settled up! 🎉</p>';
    transfers.forEach((tr) => {
      const row = $d.createElement("div");
      row.className = "settle-item";
      row.innerHTML = `<span><b>${esc(tr.from)}</b> → <b>${esc(tr.to)}</b>: <b>${money(tr.amt)}</b></span><button type="button">+ Udhar</button>`;
      row.querySelector("button").onclick = () => {
        (S.udhar ||= []).push({
          id: uid(),
          type: tr.from.toLowerCase() === "you" ? "pay" : "rec",
          person: tr.from.toLowerCase() === "you" ? tr.to : tr.from,
          amt: tr.amt,
          date: ymd(new Date()),
          note: `${g.name} group split`,
          settled: false,
        });
        save();
        render();
        toast(`Added ${money(tr.amt)} to Udhar Ledger 🤝`);
      };
      settleBox.append(row);
    });
  }

  const waBtn = $("#grWaBtn");
  if (waBtn) {
    const summaryLines = [
      `✈️ *${g.name}* Split Summary (Total: ${money(total)})`,
      ...(transfers.length
        ? transfers.map((tr) => `• ${tr.from} → ${tr.to}: ${money(tr.amt)}`)
        : ["• All settled! 🎉"]),
    ];
    waBtn.href = `https://wa.me/?text=${encodeURIComponent(summaryLines.join("\n"))}`;
  }

  const expUl = $("#grExpList");
  if (expUl) {
    expUl.innerHTML = "";
    const exps = [...(g.expenses || [])].reverse();
    if (!exps.length) {
      expUl.innerHTML = '<li class="empty">No expenses in this group yet.</li>';
    } else {
      exps.forEach((ex) => {
        const li = $d.createElement("li");
        li.innerHTML = `
          <div class="b">
            <div class="t">${esc(ex.desc)}</div>
            <div class="m">Paid by ${esc(ex.paidBy)} · ${esc(fmtDay(ex.date))}</div>
          </div>
          <div class="r" style="display:flex;align-items:center;gap:8px">
            <b>${money(ex.amt)}</b>
            <button type="button" class="danger" style="min-height:30px;padding:2px 8px">🗑</button>
          </div>
        `;
        li.querySelector("button").onclick = () => {
          g.expenses = (g.expenses || []).filter((x) => x.id !== ex.id);
          g.updatedAt = Date.now();
          saveGroupsData();
          syncGroupToCloud(g);
          renderGroupRoom(g);
          rGroups();
        };
        expUl.append(li);
      });
    }
  }
}

function openGroupRoom(groupId) {
  const g = GROUPS.find((x) => x.id === groupId);
  if (!g) return;
  activeGroupId = g.id;
  $("#dGroupCreate").hidden = true;
  $("#dGroupRoom").hidden = false;
  $("#geDesc").value = "";
  $("#geAmt").value = "";
  renderGroupRoom(g);
  if (!$("#dGroup").open) {
    $("#dGroup").returnValue = "";
    $("#dGroup").showModal();
  }
}

onElement("#addGroupBtn", "click", () => {
  activeGroupId = "";
  $("#dGroupCreate").hidden = false;
  $("#dGroupRoom").hidden = true;
  $("#grName").value = "";
  $("#grMembers").value = "You, Friend 1, Friend 2";
  $("#dGroup").returnValue = "";
  $("#dGroup").showModal();
});

onElement("#joinGroupBtn", "click", () => {
  const box = $("#groupJoinBox");
  if (!box) return;
  box.hidden = !box.hidden;
  if (!box.hidden) $("#groupJoinInput")?.focus();
});

onElement("#groupJoinGo", "click", () => {
  const raw = $("#groupJoinInput")?.value.trim();
  if (!raw) return toast("Paste an invite link or code");
  $("#groupJoinBox").hidden = true;
  $("#groupJoinInput").value = "";
  importGroupFromTokenOrId(raw, false);
});

onElement("#grCreateSaveBtn", "click", () => {
  const name = $("#grName")?.value.trim();
  const members = [...new Set(
    ($("#grMembers")?.value || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  )].slice(0, 25);
  if (!name || members.length < 2) {
    toast("Enter group name & at least 2 members");
    return;
  }
  const g = {
    id: "grp_" + uid(),
    code: Math.random().toString(36).slice(2, 8).toUpperCase(),
    name: name.slice(0, 80),
    members,
    expenses: [],
    ownerUid: currentUser?.uid || "guest",
    memberUids: [currentUser?.uid || "guest"],
    updatedAt: Date.now(),
  };
  GROUPS.unshift(g);
  saveGroupsData();
  syncGroupToCloud(g);
  rGroups();
  openGroupRoom(g.id);
  toast(`Created group "${g.name}" ✈️`);
});

onElement("#geAddExpBtn", "click", () => {
  const g = GROUPS.find((x) => x.id === activeGroupId);
  if (!g) return;
  const desc = $("#geDesc")?.value.trim();
  const amt = parseAmount($("#geAmt")?.value);
  const paidBy = $("#gePaidBy")?.value || g.members[0];
  if (!desc || !Number.isFinite(amt) || amt <= 0) {
    toast("Enter expense description and valid amount");
    return;
  }
  (g.expenses ||= []).push({
    id: uid(),
    desc: desc.slice(0, 100),
    amt,
    paidBy,
    date: ymd(new Date()),
    ts: Date.now(),
  });
  g.updatedAt = Date.now();
  saveGroupsData();
  syncGroupToCloud(g);
  $("#geDesc").value = "";
  $("#geAmt").value = "";
  renderGroupRoom(g);
  rGroups();
  toast(`Added ${money(amt)} split ✔`);
});

onElement("#grShareLinkBtn", "click", async () => {
  const g = GROUPS.find((x) => x.id === activeGroupId);
  if (!g) return;
  const url = `${location.origin}${location.pathname}?group=${encodeURIComponent(encodeGroupShare(g))}`;
  try {
    await navigator.clipboard.writeText(url);
    toast("Invite link copied! 🔗 Share with friends");
  } catch (e) {
    prompt("Copy invite link:", url);
  }
});

onElement("#grSyncBtn", "click", async () => {
  const g = GROUPS.find((x) => x.id === activeGroupId);
  if (!g) return;
  const ok = await syncGroupToCloud(g);
  toast(ok ? "☁️ Group synced to Firestore!" : "Could not sync group to cloud");
});

onElement("#grDelBtn", "click", () => {
  const g = GROUPS.find((x) => x.id === activeGroupId);
  if (!g) return;
  if (!confirm(`Delete group "${g.name}"?`)) return;
  GROUPS = GROUPS.filter((x) => x.id !== g.id);
  saveGroupsData();
  activeGroupId = "";
  $("#dGroup").close();
  rGroups();
  toast(`Deleted "${g.name}"`);
});
