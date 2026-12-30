(() => {
  "use strict";

  const STORAGE_KEY = "grafik_apteki_v1";
  const API_URL = "/api/state";
  const MAX_HISTORY = 30;

  const ROLE_LABELS = {
    kier: "Kierownik",
    mgr: "Magister",
    tech: "Technik",
    pomoc: "Pomoc",
  };

  const ROLE_FULL_LABELS = {
    kier: "Kierownik apteki",
    mgr: "Magister farmacji",
    tech: "Technik farmaceutyczny",
    pomoc: "Pomoc apteczna / Stażysta",
  };

  const PREF_LABELS = {
    any: "Dowolna",
    R: "Preferuje rano",
    P: "Preferuje popołudnie",
    noNight: "Bez nocy",
  };

  const AVATAR_COLORS = [
    "#0f766e", "#0369a1", "#6d28d9", "#b45309",
    "#be123c", "#1d4ed8", "#047857", "#7e22ce",
  ];

  const MONTH_NAMES = [
    "styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec",
    "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień",
  ];

  const DOW_SHORT = ["nd", "pn", "wt", "śr", "cz", "pt", "sb"];

  const DEFAULT_SHIFTS = {
    R: { code: "R", name: "Rano", start: "07:00", end: "15:00", hours: 8, bg: "#dcfce7", color: "#166534", isWork: true, countsAsWorkHours: true, editableTime: true },
    P: { code: "P", name: "Popołudnie", start: "13:00", end: "21:00", hours: 8, bg: "#dbeafe", color: "#1e40af", isWork: true, countsAsWorkHours: true, editableTime: true },
    C: { code: "C", name: "Cały dzień", start: "08:00", end: "20:00", hours: 12, bg: "#fef3c7", color: "#92400e", isWork: true, countsAsWorkHours: true, editableTime: true },
    S: { code: "S", name: "Sobota", start: "08:00", end: "16:00", hours: 8, bg: "#ede9fe", color: "#5b21b6", isWork: true, countsAsWorkHours: true, editableTime: true },
    N: { code: "N", name: "Dyżur nocny", start: "20:00", end: "08:00", hours: 12, bg: "#e2e8f0", color: "#0f172a", isWork: true, countsAsWorkHours: true, editableTime: true },
    U: { code: "U", name: "Urlop", start: "", end: "", hours: 8, bg: "#fce7f3", color: "#9d174d", isWork: false, countsAsWorkHours: true, editableTime: false },
    L: { code: "L", name: "L4 / Choroba", start: "", end: "", hours: 8, bg: "#fee2e2", color: "#991b1b", isWork: false, countsAsWorkHours: true, editableTime: false },
    W: { code: "W", name: "Wolne", start: "", end: "", hours: 0, bg: "#f1f5f9", color: "#64748b", isWork: false, countsAsWorkHours: false, editableTime: false },
  };

  const DEFAULT_SETTINGS = {
    pharmacyName: "Apteka Pod Zielonym Krzyżem",
    openSaturday: true,
    openSunday: false,
    minStaffWeekday: 2,
    maxStaffWeekday: 6,
    minStaffPerShift: 1,
    maxStaffPerShift: 4,
    weekdayShifts: ["R", "P"],
    minPharmacists: 1,
    maxConsecutiveDays: 6,
    checkRest: true,
  };

  const DEFAULT_EMPLOYEES = [
    { id: "e1", name: "mgr Anna Kowalska", role: "kier", fte: 1, pref: "R", color: "#0369a1" },
    { id: "e2", name: "mgr Piotr Nowak", role: "mgr", fte: 1, pref: "any", color: "#0f766e" },
    { id: "e3", name: "mgr Katarzyna Wiśniewska", role: "mgr", fte: 0.75, pref: "P", color: "#047857" },
    { id: "e4", name: "tech. Magdalena Zielińska", role: "tech", fte: 1, pref: "R", color: "#6d28d9" },
    { id: "e5", name: "tech. Tomasz Kamiński", role: "tech", fte: 1, pref: "any", color: "#7e22ce" },
    { id: "e6", name: "tech. Karolina Lewandowska", role: "tech", fte: 0.5, pref: "noNight", color: "#1d4ed8" },
    { id: "e7", name: "Jakub Wójcik", role: "pomoc", fte: 0.75, pref: "noNight", color: "#b45309" },
  ];

  // State
  let state = null;
  let historyStack = [];
  let activeBrush = null; // null | shift code | "CLEAR"
  let roleFilter = "all";
  let popoverTarget = null; // { empId, day }

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  // ---------- Date & Polish Holiday Utilities ----------

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function monthKey(year, month) {
    return `${year}-${pad2(month + 1)}`;
  }

  function dateKey(year, month, day) {
    return `${year}-${pad2(month + 1)}-${pad2(day)}`;
  }

  function daysInMonth(year, month) {
    return new Date(year, month + 1, 0).getDate();
  }

  function getEasterDate(year) {
    // Butcher's algorithm (Gregorian calendar)
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(year, month, day);
  }

  function addDays(date, days) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() + days);
    return d;
  }

  const holidayCache = new Map();

  function getPolishHolidays(year) {
    if (holidayCache.has(year)) return holidayCache.get(year);
    const map = new Map();
    const put = (m, d, name) => map.set(dateKey(year, m, d), name);

    put(0, 1, "Nowy Rok");
    put(0, 6, "Święto Trzech Króli");
    put(4, 1, "Święto Pracy");
    put(4, 3, "Święto Konstytucji 3 Maja");
    put(7, 15, "Wniebowzięcie NMP");
    put(10, 1, "Wszystkich Świętych");
    put(10, 11, "Narodowe Święto Niepodległości");
    put(11, 24, "Wigilia Bożego Narodzenia");
    put(11, 25, "Boże Narodzenie (1. dzień)");
    put(11, 26, "Boże Narodzenie (2. dzień)");

    const easter = getEasterDate(year);
    put(easter.getMonth(), easter.getDate(), "Wielkanoc");
    const easterMon = addDays(easter, 1);
    put(easterMon.getMonth(), easterMon.getDate(), "Poniedziałek Wielkanocny");
    const pentecost = addDays(easter, 49);
    put(pentecost.getMonth(), pentecost.getDate(), "Zesłanie Ducha Świętego");
    const corpus = addDays(easter, 60);
    put(corpus.getMonth(), corpus.getDate(), "Boże Ciało");

    holidayCache.set(year, map);
    return map;
  }

  function getDayInfo(year, month, day) {
    const dt = new Date(year, month, day);
    const dow = dt.getDay(); // 0=Sun, 6=Sat
    const dk = dateKey(year, month, day);
    const holidays = getPolishHolidays(year);
    const holidayName = holidays.get(dk) || null;
    const isWeekend = dow === 0 || dow === 6;
    const isHoliday = Boolean(holidayName);
    const today = new Date();
    const isToday =
      today.getFullYear() === year &&
      today.getMonth() === month &&
      today.getDate() === day;

    let isOpen = true;
    if (isHoliday) {
      isOpen = false;
    } else if (dow === 6) {
      isOpen = state.settings.openSaturday;
    } else if (dow === 0) {
      isOpen = state.settings.openSunday;
    }

    return { day, dow, dowShort: DOW_SHORT[dow], dk, holidayName, isWeekend, isHoliday, isToday, isOpen };
  }

  function getMonthlyWorkdays(year, month) {
    const total = daysInMonth(year, month);
    let count = 0;
    for (let d = 1; d <= total; d++) {
      const info = getDayInfo(year, month, d);
      if (info.dow >= 1 && info.dow <= 5 && !info.isHoliday) {
        count++;
      }
    }
    return count;
  }

  function isPharmacistRole(role) {
    return role === "kier" || role === "mgr";
  }

  function parseTimeToMinutes(hhmm) {
    if (!hhmm || !hhmm.includes(":")) return null;
    const [h, m] = hhmm.split(":").map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  }

  function calcShiftHours(shift) {
    if (!shift.editableTime) return shift.hours;
    const s = parseTimeToMinutes(shift.start);
    const e = parseTimeToMinutes(shift.end);
    if (s === null || e === null) return shift.hours;
    let diff = e - s;
    if (diff <= 0) diff += 24 * 60;
    return Math.round((diff / 60) * 100) / 100;
  }

  function calcRestHoursBetween(shiftA, shiftB) {
    if (!shiftA || !shiftB || !shiftA.isWork || !shiftB.isWork) return 999;
    const sA = parseTimeToMinutes(shiftA.start);
    const eA = parseTimeToMinutes(shiftA.end);
    const sB = parseTimeToMinutes(shiftB.start);
    if (sA === null || eA === null || sB === null) return 999;
    const endsNextDay = eA <= sA;
    const endA = endsNextDay ? eA : eA;
    const startB = endsNextDay ? sB : 24 * 60 + sB;
    return (startB - endA) / 60;
  }

  function getInitials(name) {
    const cleaned = name
      .replace(/^(mgr|tech\.?|dr|inż\.?)\s+/i, "")
      .trim();
    const parts = cleaned.split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ---------- Storage & History ----------

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createFreshState() {
    const now = new Date();
    const s = {
      year: now.getFullYear(),
      month: now.getMonth(),
      employees: clone(DEFAULT_EMPLOYEES),
      shifts: clone(DEFAULT_SHIFTS),
      settings: clone(DEFAULT_SETTINGS),
      schedules: {}, // { "YYYY-MM": { empId: { "1": "R", ... } } }
      dayPrefs: {},  // { "YYYY-MM": { empId: { "1": { type, shift } } } }
      lockedMonths: {}, // { "YYYY-MM": true }
    };
    return s;
  }

  function normalizeState(parsed) {
    if (parsed && Array.isArray(parsed.employees) && parsed.shifts && parsed.settings) {
      // Ensure all default shift keys exist
      const mergedShifts = clone(DEFAULT_SHIFTS);
      Object.keys(parsed.shifts).forEach((k) => {
        if (mergedShifts[k]) mergedShifts[k] = { ...mergedShifts[k], ...parsed.shifts[k] };
      });
      return {
        year: typeof parsed.year === "number" ? parsed.year : new Date().getFullYear(),
        month: typeof parsed.month === "number" ? parsed.month : new Date().getMonth(),
        employees: parsed.employees,
        shifts: mergedShifts,
        settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
        schedules: parsed.schedules || {},
        dayPrefs: parsed.dayPrefs || {},
        lockedMonths: parsed.lockedMonths || {},
      };
    }
    return null;
  }

  async function loadState() {
    try {
      const res = await fetch(API_URL, { cache: "no-store" });
      if (res.ok) {
        const parsed = await res.json();
        const normalized = normalizeState(parsed);
        if (normalized) return normalized;
        // Database is empty: try migrating existing localStorage state if present
        const localRaw = localStorage.getItem(STORAGE_KEY);
        if (localRaw) {
          const migrated = normalizeState(JSON.parse(localRaw));
          if (migrated) {
            state = migrated;
            saveState();
            return migrated;
          }
        }
        const fresh = createFreshState();
        state = fresh;
        seedDemoSchedule(fresh.year, fresh.month);
        saveState();
        return fresh;
      }
    } catch (err) {
      console.warn("Nie udało się połączyć z SQLite API, używam localStorage:", err);
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const normalized = normalizeState(JSON.parse(raw));
        if (normalized) return normalized;
      }
    } catch (err) {
      console.warn("Nie udało się wczytać zapisanych danych:", err);
    }
    const fresh = createFreshState();
    state = fresh;
    // Generate realistic demo data for current month
    seedDemoSchedule(fresh.year, fresh.month);
    saveState();
    return fresh;
  }

  function saveState() {
    const payload = JSON.stringify(state);
    try {
      localStorage.setItem(STORAGE_KEY, payload);
    } catch (err) {
      console.warn("Nie udało się zapisać danych lokalnie:", err);
    }
    fetch(API_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch((err) => {
      console.warn("Nie udało się zapisać danych w SQLite:", err);
    });
  }

  function pushHistory() {
    historyStack.push(clone(state));
    if (historyStack.length > MAX_HISTORY) {
      historyStack.shift();
    }
    updateUndoButton();
  }

  function undo() {
    if (historyStack.length === 0) return;
    state = historyStack.pop();
    saveState();
    updateUndoButton();
    updateLockButton();
    renderAll();
    showToast("Cofnięto ostatnią zmianę");
  }

  function updateUndoButton() {
    $("undoBtn").disabled = historyStack.length === 0;
  }

  function getCurrentMonthSchedule(create = false) {
    const mk = monthKey(state.year, state.month);
    if (!state.schedules[mk] && create) {
      state.schedules[mk] = {};
    }
    return state.schedules[mk] || {};
  }

  function getShiftCode(empId, day) {
    const sched = getCurrentMonthSchedule(false);
    return (sched[empId] && sched[empId][String(day)]) || "";
  }

  function isMonthLocked(year = state.year, month = state.month) {
    return Boolean(state.lockedMonths?.[monthKey(year, month)]);
  }

  function setMonthLocked(locked, year = state.year, month = state.month) {
    if (!state.lockedMonths) state.lockedMonths = {};
    const mk = monthKey(year, month);
    if (locked) state.lockedMonths[mk] = true;
    else delete state.lockedMonths[mk];
    updateLockButton();
  }

  function updateLockButton() {
    const btn = $("lockMonthBtn");
    if (!btn) return;
    const locked = isMonthLocked();
    btn.textContent = locked ? "🔒 Zablokowany" : "🔓 Odblokowany";
    btn.classList.toggle("btn-primary", locked);
    btn.classList.toggle("btn-secondary", !locked);
  }

  function setShiftCode(empId, day, code) {
    if (isMonthLocked() && code !== "U" && code !== "L") {
      showToast("Grafik jest zablokowany (możesz wpisać tylko U/L lub odblokować miesiąc).", "error");
      return false;
    }
    if (code === "S") {
      const info = getDayInfo(state.year, state.month, day);
      if (info.dow !== 6) {
        showToast("Zmianę S (Sobota) można wstawić tylko w sobotę.", "error");
        return false;
      }
    }
    const sched = getCurrentMonthSchedule(true);
    if (!sched[empId]) sched[empId] = {};
    if (!code) {
      delete sched[empId][String(day)];
    } else {
      sched[empId][String(day)] = code;
    }
    return true;
  }

  // ---------- Demo Seeding & Auto-Scheduler ----------

  function seedDemoSchedule(year, month) {
    const mk = monthKey(year, month);
    state.schedules[mk] = {};
    const total = daysInMonth(year, month);
    // Add a couple of sample leaves so the user sees how U/L interact with the auto-scheduler
    for (let d = 1; d <= total; d++) {
      const info = getDayInfo(year, month, d);
      if (d >= 14 && d <= 16 && !info.isWeekend && !info.isHoliday) {
        if (!state.schedules[mk]["e2"]) state.schedules[mk]["e2"] = {};
        state.schedules[mk]["e2"][String(d)] = "U";
      }
      if (d >= 8 && d <= 9 && !info.isWeekend && !info.isHoliday) {
        if (!state.schedules[mk]["e5"]) state.schedules[mk]["e5"] = {};
        state.schedules[mk]["e5"][String(d)] = "L";
      }
    }
    runAutoScheduler(year, month, { silent: true });
  }

  function getConsecutiveWorkDaysBefore(sched, empId, day) {
    let count = 0;
    for (let d = day - 1; d >= 1; d--) {
      const code = (sched[empId] && sched[empId][String(d)]) || "";
      const shift = state.shifts[code];
      if (shift && shift.isWork) {
        count++;
      } else {
        break;
      }
    }
    return count;
  }

  async function optimizeWithORTools(year, month, opts = {}) {
    const emps = state.employees;
    if (emps.length === 0) {
      showToast("Dodaj najpierw pracowników do zespołu.", "error");
      return;
    }

    const totalDays = daysInMonth(year, month);
    const workdays = getMonthlyWorkdays(year, month);
    const baseNorm = workdays * 8;
    const mk = monthKey(year, month);
    const existingSchedule = state.schedules[mk] || {};
    const dayPrefs = (state.dayPrefs && state.dayPrefs[mk]) || {};
    const now = new Date();
    const isCurrentMonth = now.getFullYear() === year && now.getMonth() === month;
    const freezeBeforeDay = opts.minimizeChanges && isCurrentMonth ? now.getDate() : 0;

    const days = [];
    for (let d = 1; d <= totalDays; d++) {
      const info = getDayInfo(year, month, d);
      days.push({ day: info.day, dow: info.dow, isOpen: info.isOpen });
    }

    const btn = opts.minimizeChanges ? $("reoptimizeBtn") : $("autoFillBtn");
    const prevDisabled = btn ? btn.disabled : false;
    if (btn) btn.disabled = true;

    try {
      const res = await fetch("/api/optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employees: emps,
          shifts: state.shifts,
          settings: state.settings,
          days,
          existingSchedule,
          dayPrefs,
          baseNorm,
          minimizeChanges: Boolean(opts.minimizeChanges),
          freezeBeforeDay,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Błąd serwera (${res.status})`);
      }
      state.schedules[mk] = data.schedule || {};
      setMonthLocked(true, year, month);
      saveState();
      renderAll();
      const label = data.status === "OPTIMAL" ? "optymalny" : "dopuszczalny";
      if (opts.minimizeChanges) {
        const changed = typeof data.changedCells === "number" ? data.changedCells : "?";
        showToast(`Przegenerowano grafik (OR-Tools, zmian: ${changed}) — zablokowano.`);
      } else {
        showToast(`Wygenerowano grafik (OR-Tools, wynik ${label}) — zablokowano.`);
      }
    } catch (err) {
      console.warn("OR-Tools niedostępny, używam lokalnego generatora:", err);
      showToast(`${err.message} — użyto lokalnego generatora.`, "error");
      runAutoScheduler(year, month, { silent: true });
      setMonthLocked(true, year, month);
    } finally {
      if (btn) btn.disabled = prevDisabled;
    }
  }

  function runAutoScheduler(year, month, opts = {}) {
    const totalDays = daysInMonth(year, month);
    const workdays = getMonthlyWorkdays(year, month);
    const baseNorm = workdays * 8;
    const mk = monthKey(year, month);
    if (!state.schedules[mk]) state.schedules[mk] = {};
    const sched = state.schedules[mk];

    const emps = state.employees;
    if (emps.length === 0) {
      if (!opts.silent) showToast("Dodaj najpierw pracowników do zespołu.", "error");
      return;
    }

    // Preserve only U and L; clear work shifts and W for a clean generation
    const hoursMap = {};
    const targetsMap = {};
    const satCountMap = {};
    emps.forEach((e) => {
      hoursMap[e.id] = 0;
      targetsMap[e.id] = baseNorm * (Number(e.fte) || 1);
      satCountMap[e.id] = 0;
      if (!sched[e.id]) sched[e.id] = {};
      for (let d = 1; d <= totalDays; d++) {
        const cur = sched[e.id][String(d)];
        if (cur === "U" || cur === "L") {
          hoursMap[e.id] += calcShiftHours(state.shifts[cur]);
        } else {
          delete sched[e.id][String(d)];
        }
      }
    });

    const minPharm = Math.max(0, Number(state.settings.minPharmacists) || 1);
    const minWeekday = Math.max(1, Number(state.settings.minStaffWeekday) || 2);
    const maxConsec = Math.max(3, Number(state.settings.maxConsecutiveDays) || 6);

    function canWorkShift(emp, day, shiftCode) {
      const existing = sched[emp.id][String(day)];
      if (existing) return false;
      const shift = state.shifts[shiftCode];
      if (!shift) return false;
      if (shiftCode === "N" && emp.pref === "noNight") return false;
      if (getConsecutiveWorkDaysBefore(sched, emp.id, day) >= maxConsec) return false;

      if (state.settings.checkRest && day > 1) {
        const prevCode = sched[emp.id][String(day - 1)];
        const prevShift = state.shifts[prevCode];
        if (prevShift && prevShift.isWork && calcRestHoursBetween(prevShift, shift) < 11) {
          return false;
        }
      }
      return true;
    }

    function pickCandidate(day, shiftCode, requirePharmacist, usedToday, isSaturday) {
      const shiftHours = calcShiftHours(state.shifts[shiftCode]);
      const pool = emps.filter((e) => {
        if (usedToday.has(e.id)) return false;
        if (requirePharmacist && !isPharmacistRole(e.role)) return false;
        return canWorkShift(e, day, shiftCode);
      });

      if (pool.length === 0) return null;

      // Score: lower is better
      pool.sort((a, b) => {
        const ratioA = (hoursMap[a.id] + shiftHours) / Math.max(8, targetsMap[a.id]);
        const ratioB = (hoursMap[b.id] + shiftHours) / Math.max(8, targetsMap[b.id]);
        let scoreA = ratioA * 100;
        let scoreB = ratioB * 100;

        // Avoid burning pharmacists on non-pharmacist slots if non-pharmacists have room
        if (!requirePharmacist) {
          if (isPharmacistRole(a.role)) scoreA += 8;
          if (isPharmacistRole(b.role)) scoreB += 8;
        }
        // Preference bonus
        if (a.pref === shiftCode) scoreA -= 12;
        if (b.pref === shiftCode) scoreB -= 12;
        // Spread Saturdays evenly
        if (isSaturday) {
          scoreA += satCountMap[a.id] * 25;
          scoreB += satCountMap[b.id] * 25;
        }
        // Small deterministic tie-breaker
        scoreA += ((day + a.name.length) % 5) * 0.5;
        scoreB += ((day + b.name.length) % 5) * 0.5;
        return scoreA - scoreB;
      });

      // Prefer someone who won't overshoot target excessively
      return pool[0];
    }

    for (let d = 1; d <= totalDays; d++) {
      const info = getDayInfo(year, month, d);
      if (!info.isOpen) continue;

      const usedToday = new Set();
      let assignedPharm = 0;

      if (info.dow === 6 || info.dow === 0) {
        // Weekend open day: shift S
        const targetCount = Math.max(minPharm, 1);
        for (let i = 0; i < targetCount; i++) {
          const needPharm = assignedPharm < minPharm;
          const emp = pickCandidate(d, "S", needPharm, usedToday, true);
          if (emp) {
            sched[emp.id][String(d)] = "S";
            usedToday.add(emp.id);
            hoursMap[emp.id] += calcShiftHours(state.shifts.S);
            satCountMap[emp.id]++;
            if (isPharmacistRole(emp.role)) assignedPharm++;
          }
        }
        continue;
      }

      // Weekday: Morning (R) and Afternoon (P)
      const plannedShifts = ["R", "P"];
      // Add extra coverage if minStaffWeekday > 2
      for (let extra = 2; extra < minWeekday; extra++) {
        plannedShifts.push(extra % 2 === 0 ? "R" : "P");
      }

      for (let idx = 0; idx < plannedShifts.length; idx++) {
        const sc = plannedShifts[idx];
        const needPharm = assignedPharm < minPharm;
        let emp = pickCandidate(d, sc, needPharm, usedToday, false);
        if (!emp && needPharm) {
          // Fallback: allow any available employee if no pharmacist left
          emp = pickCandidate(d, sc, false, usedToday, false);
        }
        if (emp) {
          sched[emp.id][String(d)] = sc;
          usedToday.add(emp.id);
          hoursMap[emp.id] += calcShiftHours(state.shifts[sc]);
          if (isPharmacistRole(emp.role)) assignedPharm++;
        }
      }

      // Ensure at least one pharmacist if minPharm > 0 and still 0
      while (assignedPharm < minPharm) {
        const emp = pickCandidate(d, "R", true, usedToday, false) || pickCandidate(d, "P", true, usedToday, false);
        if (!emp) break;
        const sc = !Object.values(sched).some((r) => r[String(d)] === "R") ? "R" : "P";
        sched[emp.id][String(d)] = sc;
        usedToday.add(emp.id);
        hoursMap[emp.id] += calcShiftHours(state.shifts[sc]);
        assignedPharm++;
      }
    }

    if (!opts.silent) {
      saveState();
      renderAll();
      showToast("Wygenerowano automatyczny grafik dla wybranego miesiąca.", "success");
    }
  }

  // ---------- Validation / Analytics ----------

  function analyzeMonth(year, month) {
    const totalDays = daysInMonth(year, month);
    const workdays = getMonthlyWorkdays(year, month);
    const baseNorm = workdays * 8;
    const sched = getCurrentMonthSchedule(false);

    const dayStats = {};
    const empStats = {};
    const alerts = [];
    const conflictCells = new Set(); // "empId:day"

    let totalPlannedHours = 0;
    let totalTargetHours = 0;
    let openDaysCount = 0;
    let openDaysWithPharm = 0;

    // Initialize empStats
    state.employees.forEach((emp) => {
      const target = Math.round(baseNorm * (Number(emp.fte) || 1) * 10) / 10;
      totalTargetHours += target;
      empStats[emp.id] = {
        hours: 0,
        workHours: 0,
        target,
        diff: 0,
        nights: 0,
        saturdays: 0,
        leaves: 0,
        consecMax: 0,
      };
    });

    // Per-day analysis
    for (let d = 1; d <= totalDays; d++) {
      const info = getDayInfo(year, month, d);
      let staffCount = 0;
      let pharmCount = 0;
      let morningCount = 0;
      let afternoonCount = 0;

      state.employees.forEach((emp) => {
        const code = (sched[emp.id] && sched[emp.id][String(d)]) || "";
        const shift = state.shifts[code];
        if (!shift) return;
        const hrs = calcShiftHours(shift);
        if (shift.countsAsWorkHours) {
          empStats[emp.id].hours += hrs;
          totalPlannedHours += hrs;
        }
        if (shift.isWork) {
          empStats[emp.id].workHours += hrs;
          staffCount++;
          if (isPharmacistRole(emp.role)) pharmCount++;
          if (code === "R" || code === "C") morningCount++;
          if (code === "P" || code === "C") afternoonCount++;
          if (code === "N") empStats[emp.id].nights++;
          if (info.dow === 6) empStats[emp.id].saturdays++;
        }
        if (code === "U" || code === "L") {
          empStats[emp.id].leaves++;
        }
      });

      let status = "closed";
      if (info.isOpen) {
        openDaysCount++;
        if (pharmCount >= state.settings.minPharmacists) {
          openDaysWithPharm++;
        }
        const minReq = info.dow >= 1 && info.dow <= 5 ? state.settings.minStaffWeekday : 1;
        if (pharmCount < state.settings.minPharmacists) {
          status = "err";
          alerts.push({
            level: "error",
            day: d,
            message: `${d} ${MONTH_NAMES[month]} (${info.dowShort}): brak magistra farmacji na zmianie (wymagane: ${state.settings.minPharmacists}).`,
          });
        } else if (staffCount < minReq) {
          status = "warn";
          alerts.push({
            level: "warning",
            day: d,
            message: `${d} ${MONTH_NAMES[month]} (${info.dowShort}): zbyt mała obsada (${staffCount}/${minReq}).`,
          });
        } else {
          status = "ok";
        }
      } else if (staffCount > 0) {
        status = "ok";
      }

      dayStats[d] = { info, staffCount, pharmCount, morningCount, afternoonCount, status };
    }

    // Per-employee labor law checks
    const maxConsec = Number(state.settings.maxConsecutiveDays) || 6;
    state.employees.forEach((emp) => {
      const st = empStats[emp.id];
      st.hours = Math.round(st.hours * 10) / 10;
      st.diff = Math.round((st.hours - st.target) * 10) / 10;

      if (st.diff > 8) {
        alerts.push({
          level: "warning",
          empId: emp.id,
          message: `${emp.name}: przekroczenie normy o +${st.diff} h (${st.hours}/${st.target} h).`,
        });
      }

      let consec = 0;
      for (let d = 1; d <= totalDays; d++) {
        const code = (sched[emp.id] && sched[emp.id][String(d)]) || "";
        const shift = state.shifts[code];
        if (shift && shift.isWork) {
          consec++;
          if (consec > st.consecMax) st.consecMax = consec;
          if (consec === maxConsec + 1) {
            conflictCells.add(`${emp.id}:${d}`);
            alerts.push({
              level: "warning",
              empId: emp.id,
              day: d,
              message: `${emp.name}: ${consec} dni pracy z rzędu (limit: ${maxConsec}) na dzień ${d} ${MONTH_NAMES[month]}.`,
            });
          }
          if (state.settings.checkRest && d > 1) {
            const prevCode = (sched[emp.id] && sched[emp.id][String(d - 1)]) || "";
            const prevShift = state.shifts[prevCode];
            if (prevShift && prevShift.isWork) {
              const rest = calcRestHoursBetween(prevShift, shift);
              if (rest < 11) {
                conflictCells.add(`${emp.id}:${d}`);
                alerts.push({
                  level: "error",
                  empId: emp.id,
                  day: d,
                  message: `${emp.name}: naruszenie 11h odpoczynku (${rest.toFixed(1)} h) między ${d - 1} (${prevCode}) a ${d} (${code}).`,
                });
              }
            }
          }
        } else {
          consec = 0;
        }
      }
    });

    return {
      totalDays,
      workdays,
      baseNorm,
      dayStats,
      empStats,
      alerts,
      conflictCells,
      totalPlannedHours: Math.round(totalPlannedHours * 10) / 10,
      totalTargetHours: Math.round(totalTargetHours * 10) / 10,
      openDaysCount,
      openDaysWithPharm,
    };
  }

  // ---------- Rendering ----------

  function renderBrushPalette() {
    const container = $("brushPalette");
    container.innerHTML = "";

    const cursorBtn = document.createElement("button");
    cursorBtn.className = "brush-btn" + (activeBrush === null ? " active" : "");
    cursorBtn.textContent = "Menu wyboru";
    cursorBtn.title = "Kliknij komórkę, aby otworzyć listę zmian";
    cursorBtn.addEventListener("click", () => {
      activeBrush = null;
      renderBrushPalette();
    });
    container.appendChild(cursorBtn);

    Object.values(state.shifts).forEach((s) => {
      const btn = document.createElement("button");
      btn.className = "brush-btn" + (activeBrush === s.code ? " active" : "");
      btn.innerHTML = `<span class="brush-dot" style="background:${s.bg};border:1px solid ${s.color}44;"></span>${s.code} ${s.name}`;
      btn.title = s.editableTime ? `${s.name} (${s.start}–${s.end}, ${calcShiftHours(s)}h)` : s.name;
      btn.addEventListener("click", () => {
        activeBrush = activeBrush === s.code ? null : s.code;
        renderBrushPalette();
      });
      container.appendChild(btn);
    });

    const clearBtn = document.createElement("button");
    clearBtn.className = "brush-btn" + (activeBrush === "CLEAR" ? " active" : "");
    clearBtn.textContent = "✕ Gumka";
    clearBtn.title = "Kliknij komórkę, aby ją wyczyścić";
    clearBtn.addEventListener("click", () => {
      activeBrush = activeBrush === "CLEAR" ? null : "CLEAR";
      renderBrushPalette();
    });
    container.appendChild(clearBtn);
  }

  function renderLegend() {
    const container = $("legendItems");
    container.innerHTML = Object.values(state.shifts)
      .map((s) => {
        const timeStr = s.editableTime ? ` ${s.start}–${s.end}` : s.hours > 0 ? ` (${s.hours}h)` : "";
        return `<span class="legend-item">
          <span class="legend-swatch" style="background:${s.bg};color:${s.color};">${s.code}</span>
          <span><strong>${s.name}</strong>${timeStr}</span>
        </span>`;
      })
      .join("");
  }

  function renderAll() {
    updateLockButton();
    const { year, month } = state;
    const analysis = analyzeMonth(year, month);

    // Header month label
    const mLabel = `${MONTH_NAMES[month]} ${year}`;
    $("currentMonthLabel").textContent = mLabel;
    $("printTitle").textContent = `${state.settings.pharmacyName} — Grafik pracy`;
    $("printSubtitle").textContent = `${mLabel} • Norma (1 etat): ${analysis.baseNorm} h (${analysis.workdays} dni roboczych)`;

    // KPIs
    $("kpiNorm").textContent = `${analysis.baseNorm} h`;
    $("kpiWorkdays").textContent = `${analysis.workdays} dni roboczych`;
    $("kpiPlannedHours").textContent = `${analysis.totalPlannedHours} h`;
    $("kpiPlannedTarget").textContent = `cel zespołu: ${analysis.totalTargetHours} h`;
    $("kpiPharmacistCoverage").textContent = `${analysis.openDaysWithPharm} / ${analysis.openDaysCount}`;

    const errCount = analysis.alerts.filter((a) => a.level === "error").length;
    const warnCount = analysis.alerts.filter((a) => a.level === "warning").length;
    const totalAlerts = analysis.alerts.length;
    $("kpiConflicts").textContent = String(totalAlerts);
    $("alertCountBadge").textContent = String(totalAlerts);

    const kpiCard = $("kpiConflictsCard");
    kpiCard.classList.remove("has-errors", "has-warnings");
    if (errCount > 0) {
      kpiCard.classList.add("has-errors");
      $("kpiConflictsHint").textContent = `${errCount} krytycznych, ${warnCount} ostrzeżeń`;
    } else if (warnCount > 0) {
      kpiCard.classList.add("has-warnings");
      $("kpiConflictsHint").textContent = `${warnCount} ostrzeżeń`;
    } else {
      $("kpiConflictsHint").textContent = "wszystko w normie";
    }

    renderAlertsList(analysis.alerts);
    renderBrushPalette();
    renderLegend();
    renderTable(analysis);
  }

  function renderAlertsList(alerts) {
    const list = $("alertsList");
    if (alerts.length === 0) {
      list.innerHTML = `<div style="color:var(--success);font-size:13px;padding:4px 0;">Brak alertów — grafik spełnia wszystkie ustawione wymagania.</div>`;
      return;
    }
    list.innerHTML = alerts
      .map(
        (a) => `<div class="alert-item ${a.level}">
          <span class="alert-badge">${a.level === "error" ? "⛔" : "⚠️"}</span>
          <span>${escapeHtml(a.message)}</span>
        </div>`
      )
      .join("");
  }

  function renderTable(analysis) {
    const { totalDays, dayStats, empStats, conflictCells } = analysis;
    const thead = $("scheduleHead");
    const tbody = $("scheduleBody");
    const tfoot = $("scheduleFoot");

    // HEAD
    let headHtml = `<tr><th class="col-emp">Pracownik</th>`;
    for (let d = 1; d <= totalDays; d++) {
      const info = dayStats[d].info;
      const classes = [];
      if (info.isWeekend) classes.push("is-weekend");
      if (info.isHoliday) classes.push("is-holiday");
      if (info.isToday) classes.push("is-today");
      if (dayStats[d].status === "err") classes.push("day-has-error");
      else if (dayStats[d].status === "warn") classes.push("day-has-warning");
      const title = info.holidayName
        ? `${d} ${MONTH_NAMES[state.month]} — ${info.holidayName}`
        : `${d} ${MONTH_NAMES[state.month]} (${info.dowShort})`;
      headHtml += `<th class="${classes.join(" ")}" title="${escapeHtml(title)}">
        <span class="day-num">${d}</span>
        <span class="day-dow">${info.dowShort}</span>
      </th>`;
    }
    headHtml += `<th class="col-summary col-summary-first" title="Suma godzin (z urlopami/L4)">Godz.</th>`;
    headHtml += `<th class="col-summary" title="Odchylenie od normy etatu">Bilans</th>`;
    headHtml += `<th class="col-summary" title="Dyżury nocne / Soboty / Urlopy">N/S/U</th>`;
    headHtml += `</tr>`;
    thead.innerHTML = headHtml;

    // BODY
    const filteredEmployees =
      roleFilter === "all"
        ? state.employees
        : state.employees.filter((e) => e.role === roleFilter);

    if (filteredEmployees.length === 0) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="${totalDays + 4}">Brak pracowników do wyświetlenia. Dodaj zespół klikając przycisk „Zespół”.</td></tr>`;
    } else {
      let bodyHtml = "";
      filteredEmployees.forEach((emp) => {
        const st = empStats[emp.id];
        const diffClass = st.diff > 0 ? "balance-pos" : st.diff < 0 ? "balance-neg" : "balance-ok";
        const diffText = st.diff > 0 ? `+${st.diff}` : String(st.diff);

        bodyHtml += `<tr>`;
        bodyHtml += `<td class="col-emp">
          <div class="emp-cell">
            <div class="emp-avatar" style="background:${emp.color || "#0f766e"}">${escapeHtml(getInitials(emp.name))}</div>
            <div class="emp-meta">
              <div class="emp-name" title="${escapeHtml(emp.name)}">${escapeHtml(emp.name)}</div>
              <div class="emp-role-row">
                <span class="role-pill role-${emp.role}">${ROLE_LABELS[emp.role] || emp.role}</span>
                <span class="emp-fte">${String(emp.fte).replace(".", ",")} et.</span>
              </div>
            </div>
          </div>
        </td>`;

        for (let d = 1; d <= totalDays; d++) {
          const info = dayStats[d].info;
          const code = getShiftCode(emp.id, d);
          const shift = state.shifts[code];
          const classes = ["shift-cell"];
          if (info.isWeekend) classes.push("is-weekend");
          if (info.isHoliday) classes.push("is-holiday");
          if (info.isToday) classes.push("is-today");
          const hasConflict = conflictCells.has(`${emp.id}:${d}`);
          if (hasConflict) classes.push("has-conflict");

          const prefObj = getDayPref(emp.id, d);
          const prefLabel = formatDayPref(prefObj);
          const baseTitle = shift
            ? `${emp.name} • ${d} ${MONTH_NAMES[state.month]}: ${shift.name}${shift.editableTime ? ` (${shift.start}–${shift.end})` : ""}`
            : `${emp.name} • ${d} ${MONTH_NAMES[state.month]}: brak zmiany`;
          const title = prefLabel ? `${baseTitle} • [${prefLabel}]` : baseTitle;

          const inner = shift
            ? `<span class="shift-badge" style="background:${shift.bg};color:${shift.color};">${shift.code}</span>`
            : "";
          const dot = hasConflict ? `<span class="conflict-dot"></span>` : "";
          const prefDot = prefObj ? `<span class="pref-dot pref-${prefObj.type}"></span>` : "";

          bodyHtml += `<td class="${classes.join(" ")}" data-emp="${emp.id}" data-day="${d}" title="${escapeHtml(title)}">${inner}${prefDot}${dot}</td>`;
        }

        bodyHtml += `<td class="col-summary col-summary-first">${st.hours}</td>`;
        bodyHtml += `<td class="col-summary ${diffClass}">${diffText}</td>`;
        bodyHtml += `<td class="col-summary">${st.nights}/${st.saturdays}/${st.leaves}</td>`;
        bodyHtml += `</tr>`;
      });
      tbody.innerHTML = bodyHtml;
    }

    // FOOT (Coverage summary)
    let footMgr = `<tr><td class="col-emp">Magistrzy na zmianie</td>`;
    let footAll = `<tr class="foot-row-secondary"><td class="col-emp">Łącznie pracowników</td>`;
    for (let d = 1; d <= totalDays; d++) {
      const ds = dayStats[d];
      const cls =
        ds.status === "err"
          ? "cov-err"
          : ds.status === "warn"
            ? "cov-warn"
            : ds.status === "ok"
              ? "cov-ok"
              : "cov-closed";
      footMgr += `<td class="${cls}" title="Magistrów / Kierowników: ${ds.pharmCount}">${ds.info.isOpen || ds.pharmCount > 0 ? ds.pharmCount : "–"}</td>`;
      footAll += `<td class="${ds.info.isOpen ? "" : "cov-closed"}" title="Łącznie na zmianie: ${ds.staffCount}">${ds.info.isOpen || ds.staffCount > 0 ? ds.staffCount : "–"}</td>`;
    }
    footMgr += `<td class="col-summary col-summary-first" colspan="3">Norma: ${analysis.baseNorm}h</td></tr>`;
    footAll += `<td class="col-summary col-summary-first" colspan="3">${state.employees.length} os.</td></tr>`;
    tfoot.innerHTML = footMgr + footAll;

    // Bind cell events
    tbody.querySelectorAll("td.shift-cell").forEach((td) => {
      td.addEventListener("click", (e) => {
        e.stopPropagation();
        const empId = td.dataset.emp;
        const day = Number(td.dataset.day);
        if (activeBrush === "CLEAR") {
          pushHistory();
          setShiftCode(empId, day, "");
          saveState();
          renderAll();
          return;
        }
        if (activeBrush) {
          pushHistory();
          const cur = getShiftCode(empId, day);
          setShiftCode(empId, day, cur === activeBrush ? "" : activeBrush);
          saveState();
          renderAll();
          return;
        }
        openShiftPopover(td, empId, day);
      });

      td.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const empId = td.dataset.emp;
        const day = Number(td.dataset.day);
        if (getShiftCode(empId, day)) {
          pushHistory();
          setShiftCode(empId, day, "");
          saveState();
          renderAll();
        }
      });
    });
  }

  // ---------- Popover ----------

  function getDayPref(empId, day) {
    const mk = monthKey(state.year, state.month);
    return state.dayPrefs?.[mk]?.[empId]?.[String(day)] || null;
  }

  function setDayPref(empId, day, value) {
    if (!state.dayPrefs) state.dayPrefs = {};
    const mk = monthKey(state.year, state.month);
    if (!state.dayPrefs[mk]) state.dayPrefs[mk] = {};
    if (!state.dayPrefs[mk][empId]) state.dayPrefs[mk][empId] = {};
    if (!value) {
      delete state.dayPrefs[mk][empId][String(day)];
      return;
    }
    const [type, shift] = value.split(":");
    state.dayPrefs[mk][empId][String(day)] = shift ? { type, shift } : { type };
  }

  function formatDayPref(pref) {
    if (!pref) return "";
    if (pref.type === "prefer") return `Preferuje ${pref.shift || ""}`.trim();
    if (pref.type === "avoid") return "Preferuje wolne";
    if (pref.type === "must_work") return "Musi mieć zmianę";
    if (pref.type === "must_off") return "Musi mieć wolne";
    return "";
  }

  function openShiftPopover(anchorEl, empId, day) {
    const pop = $("shiftPopover");
    const emp = state.employees.find((e) => e.id === empId);
    if (!emp) return;
    popoverTarget = { empId, day };
    const current = getShiftCode(empId, day);
    const dayInfo = getDayInfo(state.year, state.month, day);
    const isSaturday = dayInfo.dow === 6;
    const currentPref = getDayPref(empId, day);
    const prefSelect = $("popoverPrefSelect");
    if (prefSelect) {
      const optS = prefSelect.querySelector('option[value="prefer:S"]');
      if (optS) optS.disabled = !isSaturday;
      prefSelect.value = currentPref
        ? currentPref.shift
          ? `${currentPref.type}:${currentPref.shift}`
          : currentPref.type
        : "";
      prefSelect.onchange = () => {
        pushHistory();
        setDayPref(empId, day, prefSelect.value);
        saveState();
        renderAll();
      };
    }

    $("popoverHeader").textContent = `${emp.name} — ${day} ${MONTH_NAMES[state.month]}`;
    const opts = $("popoverOptions");
    opts.innerHTML = Object.values(state.shifts)
      .filter((s) => s.code !== "S" || isSaturday)
      .map((s) => {
        const hrs = s.editableTime ? `${s.start}–${s.end}` : s.hours > 0 ? `${s.hours}h` : "0h";
        return `<button type="button" class="popover-opt ${current === s.code ? "selected" : ""}" data-code="${s.code}">
          <span class="legend-swatch" style="background:${s.bg};color:${s.color};">${s.code}</span>
          <span class="popover-opt-meta">
            <span class="popover-opt-name">${s.name}</span>
            <span class="popover-opt-hours">${hrs}</span>
          </span>
        </button>`;
      })
      .join("");

    opts.querySelectorAll(".popover-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        pushHistory();
        setShiftCode(empId, day, btn.dataset.code);
        saveState();
        closeShiftPopover();
        renderAll();
      });
    });

    pop.classList.remove("hidden");
    const rect = anchorEl.getBoundingClientRect();
    const popW = 240;
    const popH = pop.offsetHeight || 260;
    let left = rect.left + rect.width / 2 - popW / 2;
    let top = rect.bottom + 6;
    if (left < 10) left = 10;
    if (left + popW > window.innerWidth - 10) left = window.innerWidth - popW - 10;
    if (top + popH > window.innerHeight - 10) top = Math.max(10, rect.top - popH - 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function closeShiftPopover() {
    $("shiftPopover").classList.add("hidden");
    popoverTarget = null;
  }

  // ---------- Modals: Team ----------

  function openStatsModal() {
    const totalDays = daysInMonth(state.year, state.month);
    const workdays = getMonthlyWorkdays(state.year, state.month);
    const baseNorm = workdays * 8;

    $("statsModalTitle").textContent = `Statystyki grafiku — ${MONTH_NAMES[state.month]} ${state.year}`;

    const totals = {
      hours: 0,
      target: 0,
      R: 0,
      P: 0,
      C: 0,
      S: 0,
      N: 0,
      U: 0,
      L: 0,
      freeDays: 0,
    };

    const rCounts = [];
    const pCounts = [];
    const sCounts = [];

    const rows = state.employees.map((emp) => {
      const fte = Number(emp.fte) || 1;
      const target = baseNorm * fte;
      let hours = 0;
      const counts = { R: 0, P: 0, C: 0, S: 0, N: 0, U: 0, L: 0, W: 0 };
      let freeDays = 0;

      for (let d = 1; d <= totalDays; d++) {
        const code = getShiftCode(emp.id, d);
        if (!code) {
          freeDays++;
          continue;
        }
        if (counts[code] !== undefined) counts[code]++;
        if (code === "W") freeDays++;
        const shift = state.shifts[code];
        if (shift && shift.countsAsWorkHours) {
          hours += calcShiftHours(shift);
        }
      }

      totals.hours += hours;
      totals.target += target;
      totals.R += counts.R;
      totals.P += counts.P;
      totals.C += counts.C;
      totals.S += counts.S;
      totals.N += counts.N;
      totals.U += counts.U;
      totals.L += counts.L;
      totals.freeDays += freeDays;

      rCounts.push(counts.R);
      pCounts.push(counts.P);
      sCounts.push(counts.S);

      const diff = Math.round((hours - target) * 10) / 10;
      const diffText = diff === 0 ? "0" : diff > 0 ? `+${diff}` : `${diff}`;
      const diffClass = diff > 0 ? "diff-pos" : diff < 0 ? "diff-neg" : "diff-zero";

      const segTotal = counts.R + counts.P + counts.C + counts.S + counts.N + counts.U + counts.L || 1;
      const seg = (val, color, label) =>
        val > 0
          ? `<span class="stats-bar-seg" style="width:${(val / segTotal) * 100}%;background:${color};" title="${label}: ${val}"></span>`
          : "";

      return `<tr>
        <td><strong>${escapeHtml(emp.name)}</strong><span class="stats-emp-role">${ROLE_LABELS[emp.role] || emp.role}</span></td>
        <td>${fte}</td>
        <td>${Math.round(hours * 10) / 10} / ${Math.round(target * 10) / 10} h <span class="${diffClass}">(${diffText})</span></td>
        <td>${counts.R}</td>
        <td>${counts.P}</td>
        <td>${counts.C}</td>
        <td>${counts.S}</td>
        <td>${counts.N}</td>
        <td>${counts.U}</td>
        <td>${counts.L}</td>
        <td>${freeDays}</td>
        <td>
          <div class="stats-bar">
            ${seg(counts.R, "#22c55e", "Rano")}
            ${seg(counts.P, "#3b82f6", "Popołudnie")}
            ${seg(counts.C, "#f59e0b", "Cały dzień")}
            ${seg(counts.S, "#8b5cf6", "Sobota")}
            ${seg(counts.N, "#334155", "Noc")}
            ${seg(counts.U, "#ec4899", "Urlop")}
            ${seg(counts.L, "#ef4444", "L4")}
          </div>
        </td>
      </tr>`;
    });

    const spread = (arr) => (arr.length ? Math.max(...arr) - Math.min(...arr) : 0);

    $("statsTeamSummary").innerHTML = `
      <div class="stats-card">
        <span class="stats-card-label">Godziny załogi</span>
        <strong class="stats-card-value">${Math.round(totals.hours * 10) / 10} h</strong>
        <span class="stats-card-sub">norma łącznie: ${Math.round(totals.target * 10) / 10} h</span>
      </div>
      <div class="stats-card">
        <span class="stats-card-label">Zmiany R / P</span>
        <strong class="stats-card-value">${totals.R} / ${totals.P}</strong>
        <span class="stats-card-sub">różnica max−min: R=${spread(rCounts)}, P=${spread(pCounts)}</span>
      </div>
      <div class="stats-card">
        <span class="stats-card-label">Soboty (S)</span>
        <strong class="stats-card-value">${totals.S}</strong>
        <span class="stats-card-sub">różnica max−min: ${spread(sCounts)}</span>
      </div>
      <div class="stats-card">
        <span class="stats-card-label">Urlopy / L4</span>
        <strong class="stats-card-value">${totals.U} / ${totals.L}</strong>
        <span class="stats-card-sub">dni nieobecności w miesiącu</span>
      </div>
      <div class="stats-card">
        <span class="stats-card-label">Łącznie dni wolnych</span>
        <strong class="stats-card-value">${totals.freeDays}</strong>
        <span class="stats-card-sub">W + nieprzypisane dni</span>
      </div>
    `;

    $("statsTableBody").innerHTML = rows.join("");
    $("statsModal").classList.remove("hidden");
  }

  function openTeamModal() {
    renderTeamList();
    resetEmployeeForm();
    $("teamModal").classList.remove("hidden");
  }

  function renderTeamList() {
    const tbody = $("teamListBody");
    if (state.employees.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:18px;">Brak pracowników w zespole.</td></tr>`;
      return;
    }
    tbody.innerHTML = state.employees
      .map(
        (e) => `<tr>
          <td>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="emp-avatar" style="width:24px;height:24px;font-size:10px;background:${e.color || "#0f766e"}">${escapeHtml(getInitials(e.name))}</span>
              <strong>${escapeHtml(e.name)}</strong>
            </div>
          </td>
          <td><span class="role-pill role-${e.role}">${ROLE_FULL_LABELS[e.role] || e.role}</span></td>
          <td>${String(e.fte).replace(".", ",")}</td>
          <td>${PREF_LABELS[e.pref] || "Dowolna"}</td>
          <td class="text-right">
            <button type="button" class="btn btn-ghost btn-sm" data-edit-emp="${e.id}">Edytuj</button>
            <button type="button" class="btn btn-danger-ghost" data-del-emp="${e.id}">Usuń</button>
          </td>
        </tr>`
      )
      .join("");

    tbody.querySelectorAll("[data-edit-emp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const emp = state.employees.find((x) => x.id === btn.dataset.editEmp);
        if (!emp) return;
        $("empId").value = emp.id;
        $("empName").value = emp.name;
        $("empRole").value = emp.role;
        $("empFte").value = String(emp.fte);
        $("empPref").value = emp.pref || "any";
        $("saveEmpBtn").textContent = "Zapisz zmiany";
        $("cancelEditEmpBtn").classList.remove("hidden");
        $("empName").focus();
      });
    });

    tbody.querySelectorAll("[data-del-emp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const emp = state.employees.find((x) => x.id === btn.dataset.delEmp);
        if (!emp) return;
        if (!confirm(`Czy na pewno usunąć pracownika „${emp.name}”?`)) return;
        pushHistory();
        state.employees = state.employees.filter((x) => x.id !== emp.id);
        Object.values(state.schedules).forEach((sched) => delete sched[emp.id]);
        saveState();
        renderTeamList();
        renderAll();
        showToast("Usunięto pracownika.");
      });
    });
  }

  function resetEmployeeForm() {
    $("empId").value = "";
    $("empName").value = "";
    $("empRole").value = "mgr";
    $("empFte").value = "1";
    $("empPref").value = "any";
    $("saveEmpBtn").textContent = "Dodaj pracownika";
    $("cancelEditEmpBtn").classList.add("hidden");
  }

  // ---------- Modals: Settings ----------

  function openSettingsModal() {
    const s = state.settings;
    $("setPharmacyName").value = s.pharmacyName;
    $("setMinStaffWeekday").value = s.minStaffWeekday;
    $("setMaxStaffWeekday").value = s.maxStaffWeekday ?? DEFAULT_SETTINGS.maxStaffWeekday;
    $("setMinStaffPerShift").value = s.minStaffPerShift ?? DEFAULT_SETTINGS.minStaffPerShift;
    $("setMaxStaffPerShift").value = s.maxStaffPerShift ?? DEFAULT_SETTINGS.maxStaffPerShift;
    $("setMinPharmacists").value = s.minPharmacists;
    $("setMaxConsecutiveDays").value = s.maxConsecutiveDays;
    $("setOpenSaturday").checked = s.openSaturday;
    $("setOpenSunday").checked = s.openSunday;
    $("setCheckRest").checked = s.checkRest;
    const activeWd = Array.isArray(s.weekdayShifts) && s.weekdayShifts.length ? s.weekdayShifts : DEFAULT_SETTINGS.weekdayShifts;
    ["R", "P", "C", "N"].forEach((code) => {
      const el = $(`setShiftActive${code}`);
      if (el) el.checked = activeWd.includes(code);
    });

    const container = $("shiftSettingsList");
    container.innerHTML = Object.values(state.shifts)
      .filter((sh) => sh.editableTime)
      .map(
        (sh) => `<div class="shift-set-card">
          <div class="shift-set-head">
            <span class="legend-swatch" style="background:${sh.bg};color:${sh.color};">${sh.code}</span>
            <span>${sh.name} (${calcShiftHours(sh)}h)</span>
          </div>
          <div class="shift-set-times">
            <label class="field"><span>Start</span><input type="time" data-shift-start="${sh.code}" value="${sh.start}" /></label>
            <label class="field"><span>Koniec</span><input type="time" data-shift-end="${sh.code}" value="${sh.end}" /></label>
          </div>
        </div>`
      )
      .join("");

    $("settingsModal").classList.remove("hidden");
  }

  function saveSettings() {
    pushHistory();
    state.settings.pharmacyName = $("setPharmacyName").value.trim() || DEFAULT_SETTINGS.pharmacyName;
    state.settings.minStaffWeekday = Math.max(1, Number($("setMinStaffWeekday").value) || 2);
    state.settings.maxStaffWeekday = Math.max(
      state.settings.minStaffWeekday,
      Number($("setMaxStaffWeekday").value) || DEFAULT_SETTINGS.maxStaffWeekday
    );
    state.settings.minStaffPerShift = Math.max(0, Number($("setMinStaffPerShift").value) || 0);
    state.settings.maxStaffPerShift = Math.max(
      Math.max(1, state.settings.minStaffPerShift),
      Number($("setMaxStaffPerShift").value) || DEFAULT_SETTINGS.maxStaffPerShift
    );
    const chosenShifts = ["R", "P", "C", "N"].filter((code) => $(`setShiftActive${code}`)?.checked);
    state.settings.weekdayShifts = chosenShifts.length ? chosenShifts : ["R", "P"];
    state.settings.minPharmacists = Math.max(0, Number($("setMinPharmacists").value) || 1);
    state.settings.maxConsecutiveDays = Math.max(3, Number($("setMaxConsecutiveDays").value) || 6);
    state.settings.openSaturday = $("setOpenSaturday").checked;
    state.settings.openSunday = $("setOpenSunday").checked;
    state.settings.checkRest = $("setCheckRest").checked;

    document.querySelectorAll("[data-shift-start]").forEach((inp) => {
      const code = inp.dataset.shiftStart;
      if (state.shifts[code]) state.shifts[code].start = inp.value;
    });
    document.querySelectorAll("[data-shift-end]").forEach((inp) => {
      const code = inp.dataset.shiftEnd;
      if (state.shifts[code]) {
        state.shifts[code].end = inp.value;
        state.shifts[code].hours = calcShiftHours(state.shifts[code]);
      }
    });

    saveState();
    $("settingsModal").classList.add("hidden");
    renderAll();
    showToast("Zapisano ustawienia apteki.", "success");
  }

  // ---------- Export / Import ----------

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportCsv() {
    const { year, month } = state;
    const analysis = analyzeMonth(year, month);
    const sep = ";";
    const header = ["Pracownik", "Rola", "Etat"];
    for (let d = 1; d <= analysis.totalDays; d++) {
      header.push(`${d} (${analysis.dayStats[d].info.dowShort})`);
    }
    header.push("Godziny", "Norma", "Bilans");

    const rows = [header.join(sep)];
    state.employees.forEach((emp) => {
      const st = analysis.empStats[emp.id];
      const row = [
        `"${emp.name.replace(/"/g, '""')}"`,
        ROLE_LABELS[emp.role] || emp.role,
        String(emp.fte).replace(".", ","),
      ];
      for (let d = 1; d <= analysis.totalDays; d++) {
        row.push(getShiftCode(emp.id, d));
      }
      row.push(
        String(st.hours).replace(".", ","),
        String(st.target).replace(".", ","),
        String(st.diff).replace(".", ",")
      );
      rows.push(row.join(sep));
    });

    const csv = "\uFEFF" + rows.join("\r\n");
    downloadFile(`grafik-apteki-${monthKey(year, month)}.csv`, csv, "text/csv;charset=utf-8;");
    showToast("Wyeksportowano plik CSV (Excel).", "success");
  }

  function exportJson() {
    const data = JSON.stringify(state, null, 2);
    downloadFile(`grafik-apteki-kopia-${monthKey(state.year, state.month)}.json`, data, "application/json");
    showToast("Pobrano kopię zapasową JSON.", "success");
  }

  function importJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || !Array.isArray(parsed.employees) || !parsed.settings || !parsed.shifts) {
          throw new Error("Nieprawidłowy format pliku.");
        }
        pushHistory();
        state = parsed;
        saveState();
        renderAll();
        showToast("Wczytano kopię zapasową.", "success");
      } catch (err) {
        showToast("Błąd wczytywania pliku JSON.", "error");
      }
    };
    reader.readAsText(file);
  }

  // ---------- Toast ----------

  let toastTimer = null;
  function showToast(message, type = "") {
    const container = $("toastContainer");
    const el = document.createElement("div");
    el.className = "toast " + type;
    el.textContent = message;
    container.appendChild(el);
    clearTimeout(toastTimer);
    setTimeout(() => {
      el.remove();
    }, 3000);
  }

  // ---------- Events Binding ----------

  function bindEvents() {
    $("prevMonthBtn").addEventListener("click", () => {
      state.month--;
      if (state.month < 0) {
        state.month = 11;
        state.year--;
      }
      saveState();
      closeShiftPopover();
      renderAll();
    });

    $("nextMonthBtn").addEventListener("click", () => {
      state.month++;
      if (state.month > 11) {
        state.month = 0;
        state.year++;
      }
      saveState();
      closeShiftPopover();
      renderAll();
    });

    $("todayMonthBtn").addEventListener("click", () => {
      const now = new Date();
      state.year = now.getFullYear();
      state.month = now.getMonth();
      saveState();
      closeShiftPopover();
      renderAll();
    });

    $("undoBtn").addEventListener("click", undo);

    $("lockMonthBtn").addEventListener("click", () => {
      const next = !isMonthLocked();
      setMonthLocked(next);
      saveState();
      showToast(next ? "Grafik na ten miesiąc został zablokowany." : "Grafik na ten miesiąc został odblokowany.");
    });

    $("reoptimizeBtn").addEventListener("click", () => {
      pushHistory();
      optimizeWithORTools(state.year, state.month, { minimizeChanges: true });
    });

    $("autoFillBtn").addEventListener("click", () => {
      pushHistory();
      optimizeWithORTools(state.year, state.month, { minimizeChanges: false });
    });

    $("teamBtn").addEventListener("click", openTeamModal);
    $("statsBtn").addEventListener("click", openStatsModal);
    $("settingsBtn").addEventListener("click", openSettingsModal);
    $("saveSettingsBtn").addEventListener("click", saveSettings);

    $("roleFilter").addEventListener("change", (e) => {
      roleFilter = e.target.value;
      renderAll();
    });

    $("toggleAlertsPanelBtn").addEventListener("click", () => {
      $("alertsPanel").classList.toggle("hidden");
    });

    $("closeAlertsPanelBtn").addEventListener("click", () => {
      $("alertsPanel").classList.add("hidden");
    });

    // Export dropdown
    $("exportMenuBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      $("exportDropdown").classList.toggle("hidden");
    });

    $("exportCsvBtn").addEventListener("click", () => {
      $("exportDropdown").classList.add("hidden");
      exportCsv();
    });

    $("exportJsonBtn").addEventListener("click", () => {
      $("exportDropdown").classList.add("hidden");
      exportJson();
    });

    $("importJsonBtn").addEventListener("click", () => {
      $("exportDropdown").classList.add("hidden");
      $("importFileInput").click();
    });

    $("importFileInput").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importJson(file);
      e.target.value = "";
    });

    $("printBtn").addEventListener("click", () => {
      $("exportDropdown").classList.add("hidden");
      window.print();
    });

    $("clearMonthBtn").addEventListener("click", () => {
      $("exportDropdown").classList.add("hidden");
      if (!confirm(`Wyczyścić cały grafik za ${MONTH_NAMES[state.month]} ${state.year}?`)) return;
      pushHistory();
      delete state.schedules[monthKey(state.year, state.month)];
      saveState();
      renderAll();
      showToast("Wyczyszczono grafik za bieżący miesiąc.");
    });

    $("resetDemoBtn").addEventListener("click", () => {
      $("exportDropdown").classList.add("hidden");
      if (!confirm("Przywrócić przykładowy zespół i grafik? Obecne zmiany można cofnąć przyciskiem Cofnij.")) return;
      pushHistory();
      const fresh = createFreshState();
      state = fresh;
      seedDemoSchedule(state.year, state.month);
      saveState();
      renderAll();
      showToast("Przywrócono dane przykładowe.", "success");
    });

    // Popover clear
    $("popoverClearBtn").addEventListener("click", () => {
      if (!popoverTarget) return;
      pushHistory();
      setShiftCode(popoverTarget.empId, popoverTarget.day, "");
      saveState();
      closeShiftPopover();
      renderAll();
    });

    // Employee form
    $("employeeForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = $("empId").value;
      const name = $("empName").value.trim();
      const role = $("empRole").value;
      const fte = Number($("empFte").value) || 1;
      const pref = $("empPref").value;
      if (!name) return;

      pushHistory();
      if (id) {
        const emp = state.employees.find((x) => x.id === id);
        if (emp) {
          emp.name = name;
          emp.role = role;
          emp.fte = fte;
          emp.pref = pref;
        }
        showToast("Zaktualizowano dane pracownika.", "success");
      } else {
        const newEmp = {
          id: "e" + Date.now().toString(36),
          name,
          role,
          fte,
          pref,
          color: AVATAR_COLORS[state.employees.length % AVATAR_COLORS.length],
        };
        state.employees.push(newEmp);
        showToast("Dodano nowego pracownika.", "success");
      }
      saveState();
      resetEmployeeForm();
      renderTeamList();
      renderAll();
    });

    $("cancelEditEmpBtn").addEventListener("click", resetEmployeeForm);

    // Close modals
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $(btn.dataset.closeModal).classList.add("hidden");
      });
    });

    document.querySelectorAll(".modal-overlay").forEach((overlay) => {
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) overlay.classList.add("hidden");
      });
    });

    // Global clicks to close popover/dropdown
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#shiftPopover")) closeShiftPopover();
      if (!e.target.closest(".dropdown")) $("exportDropdown").classList.add("hidden");
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeShiftPopover();
        $("exportDropdown").classList.add("hidden");
        document.querySelectorAll(".modal-overlay").forEach((m) => m.classList.add("hidden"));
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (!e.target.matches("input, textarea, select")) {
          e.preventDefault();
          undo();
        }
      }
    });
  }

  // ---------- Init ----------
  async function init() {
    state = await loadState();
    bindEvents();
    updateUndoButton();
    updateLockButton();
    renderAll();
  }
  init();
})();
