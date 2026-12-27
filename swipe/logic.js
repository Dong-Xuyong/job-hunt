/**
 * Swipe Jobs — pure deck, filter, and sync rules.
 * No DOM. Used by swipe/app.js and tests/swipe.test.js.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.SwipeJobs = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var UNRECORDED = "__unrecorded__";
  var STATUSES = ["applied", "interview", "offer", "rejected"];
  var GOAL_DEFAULT = 15;

  function isRecord(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function emptyState() {
    return {
      app: "jobs-swipe",
      schemaVersion: 1,
      updatedAt: null,
      saved: [],
      applied: [],
      skipped: [],
      approved: [],
      days: {},
      reviewMore: {},
      roleNotes: [],
      demo: { url: "", description: "", updatedAt: null },
      profile: { about: "", updatedAt: null },
      demoAttached: [],
      outreach: [],
      replies: [],
      weeklyBlock: { weekday: null, startTime: "", durationMin: null, updatedAt: null },
    };
  }

  function lisbonParts(date) {
    var fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Lisbon",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    var parts = fmt.formatToParts(date);
    var out = {};
    parts.forEach(function (part) {
      if (part.type !== "literal") out[part.type] = part.value;
    });
    if (out.hour === "24") out.hour = "00";
    return out;
  }

  function lisbonDay(date) {
    var parts = lisbonParts(date || new Date());
    return parts.year + "-" + parts.month + "-" + parts.day;
  }

  function lisbonOffset(date) {
    var name = "";
    var fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Lisbon",
      timeZoneName: "shortOffset",
      hour: "2-digit",
      hourCycle: "h23",
    });
    fmt.formatToParts(date || new Date()).forEach(function (part) {
      if (part.type === "timeZoneName") name = part.value;
    });
    var match = /([+-])(\d{1,2})(?::?(\d{2}))?/.exec(name);
    if (!match) return "+00:00";
    var hours = match[2].length === 1 ? "0" + match[2] : match[2];
    return match[1] + hours + ":" + (match[3] || "00");
  }

  function lisbonStamp(date) {
    var parts = lisbonParts(date || new Date());
    return (
      parts.year +
      "-" +
      parts.month +
      "-" +
      parts.day +
      "T" +
      parts.hour +
      ":" +
      parts.minute +
      ":" +
      parts.second +
      lisbonOffset(date || new Date())
    );
  }

  function parseDay(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
    return Date.UTC(+value.slice(0, 4), +value.slice(5, 7) - 1, +value.slice(8, 10));
  }

  function daysBetween(fromDay, toDay) {
    var from = parseDay(fromDay);
    var to = parseDay(toDay);
    if (from == null || to == null) return null;
    return Math.round((to - from) / 86400000);
  }

  function ageLabel(seenAt, today) {
    var days = daysBetween(seenAt, today);
    if (days == null) return "";
    if (days <= 0) return "today";
    if (days === 1) return "1d ago";
    if (days < 14) return days + "d ago";
    if (days < 60) {
      var weeks = Math.round(days / 7);
      return weeks === 1 ? "1w ago" : weeks + "w ago";
    }
    var months = Math.round(days / 30);
    return months === 1 ? "1mo ago" : months + "mo ago";
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function byId(list) {
    var out = {};
    (Array.isArray(list) ? list : []).forEach(function (item) {
      if (isRecord(item) && item.id != null) out[String(item.id)] = item;
    });
    return out;
  }

  function sameJson(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function hasIds(arr) {
    return (
      Array.isArray(arr) &&
      arr.every(function (item) {
        return isRecord(item) && item.id != null;
      })
    );
  }

  // Same merge the other apps use in dong-ui/gh-sync.js.
  function merge3(base, local, remote) {
    if (local === undefined) return remote;
    if (remote === undefined) return local;
    if (
      Array.isArray(local) &&
      Array.isArray(remote) &&
      hasIds(local) &&
      hasIds(remote) &&
      (local.length || remote.length)
    ) {
      var baseIndex = byId(hasIds(base) ? base : []);
      var localIndex = byId(local);
      var out = [];
      var seen = {};
      remote.forEach(function (item) {
        var key = String(item.id);
        seen[key] = true;
        if (key in localIndex) {
          var localItem = localIndex[key];
          var localNotOlder =
            localItem.updatedAt != null &&
            item.updatedAt != null &&
            String(localItem.updatedAt) >= String(item.updatedAt);
          out.push(localNotOlder ? localItem : merge3(baseIndex[key], localItem, item));
        } else if (!(key in baseIndex)) {
          out.push(item);
        }
      });
      local.forEach(function (localItem) {
        var key = String(localItem.id);
        if (seen[key]) return;
        if (key in baseIndex && sameJson(baseIndex[key], localItem)) return;
        out.push(localItem);
      });
      return out;
    }
    if (isRecord(local) && isRecord(remote)) {
      var baseObject = isRecord(base) ? base : {};
      var merged = {};
      Object.keys(remote).forEach(function (key) {
        if (key in local) merged[key] = merge3(baseObject[key], local[key], remote[key]);
        else if (!(key in baseObject)) merged[key] = remote[key];
      });
      Object.keys(local).forEach(function (key) {
        if (key in remote) return;
        if (key in baseObject && sameJson(baseObject[key], local[key])) return;
        merged[key] = local[key];
      });
      return merged;
    }
    return local;
  }

  function normalizeState(value) {
    var state = emptyState();
    if (!isRecord(value)) return state;
    Object.keys(value).forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(state, key)) return;
      state[key] = value[key];
    });
    ["saved", "applied", "skipped", "approved", "roleNotes", "demoAttached", "outreach", "replies"].forEach(function (key) {
      state[key] = Array.isArray(value[key]) ? value[key].filter(isRecord) : [];
    });
    state.days = isRecord(value.days) ? value.days : {};
    state.reviewMore = isRecord(value.reviewMore) ? value.reviewMore : {};
    state.demo = normalizeDemo(value.demo);
    state.profile = normalizeProfile(value.profile);
    state.weeklyBlock = normalizeWeeklyBlock(value.weeklyBlock);
    state.updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;
    state.app = "jobs-swipe";
    state.schemaVersion = 1;
    return state;
  }

  function normalizeDemo(value) {
    var demo = { url: "", description: "", updatedAt: null };
    if (!isRecord(value)) return demo;
    demo.url = typeof value.url === "string" ? value.url : "";
    demo.description = typeof value.description === "string" ? value.description : "";
    demo.updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;
    Object.keys(value).forEach(function (key) {
      if (key === "url" || key === "description" || key === "updatedAt") return;
      demo[key] = value[key];
    });
    return demo;
  }

  function normalizeProfile(value) {
    var profile = { about: "", updatedAt: null };
    if (!isRecord(value)) return profile;
    profile.about = typeof value.about === "string" ? value.about : "";
    profile.updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;
    Object.keys(value).forEach(function (key) {
      if (key === "about" || key === "updatedAt") return;
      profile[key] = value[key];
    });
    return profile;
  }

  function normalizeWeeklyBlock(value) {
    var block = { weekday: null, startTime: "", durationMin: null, updatedAt: null };
    if (!isRecord(value)) return block;
    var weekday = value.weekday;
    if (typeof weekday === "number" && weekday >= 1 && weekday <= 7 && weekday === Math.floor(weekday)) {
      block.weekday = weekday;
    }
    block.startTime = typeof value.startTime === "string" ? value.startTime : "";
    if (typeof value.durationMin === "number" && value.durationMin > 0 && value.durationMin === Math.floor(value.durationMin)) {
      block.durationMin = value.durationMin;
    }
    block.updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;
    Object.keys(value).forEach(function (key) {
      if (key === "weekday" || key === "startTime" || key === "durationMin" || key === "updatedAt") return;
      block[key] = value[key];
    });
    return block;
  }

  function mergeState(base, local, remote) {
    return normalizeState(merge3(base, normalizeState(local), normalizeState(remote)));
  }

  function indexJobs(jobs) {
    var out = {};
    (jobs || []).forEach(function (job) {
      if (isRecord(job) && job.id != null) out[String(job.id)] = job;
    });
    return out;
  }

  function unrecorded(value) {
    return value == null || value === "";
  }

  function facetValue(job, facet) {
    if (facet === "stack") return null;
    if (facet === "size") return unrecorded(job.size) ? UNRECORDED : String(job.size);
    if (facet === "growth") return unrecorded(job.growth) ? UNRECORDED : String(job.growth);
    return null;
  }

  function matchesFilters(job, filters) {
    filters = filters || {};
    var stack = filters.stack || "any";
    var size = filters.size || "any";
    var growth = filters.growth || "any";
    var chips = Array.isArray(job.stack) ? job.stack : [];
    if (stack !== "any") {
      if (stack === UNRECORDED) {
        if (chips.length) return false;
      } else if (chips.indexOf(stack) === -1) {
        return false;
      }
    }
    if (size !== "any" && facetValue(job, "size") !== size) return false;
    if (growth !== "any" && facetValue(job, "growth") !== growth) return false;
    return true;
  }

  function facetOptions(jobs, facet) {
    var seen = {};
    var options = [{ id: "any", label: "Any" }];
    var unrecordedSeen = false;
    (jobs || []).forEach(function (job) {
      if (facet === "stack") {
        var chips = Array.isArray(job.stack) ? job.stack : [];
        if (!chips.length) unrecordedSeen = true;
        chips.forEach(function (chip) {
          if (!chip || seen[chip]) return;
          seen[chip] = true;
          options.push({ id: chip, label: chip });
        });
        return;
      }
      var value = facetValue(job, facet);
      if (value === UNRECORDED) unrecordedSeen = true;
      else if (value && !seen[value]) {
        seen[value] = true;
        options.push({ id: value, label: value });
      }
    });
    options.sort(function (a, b) {
      if (a.id === "any") return -1;
      if (b.id === "any") return 1;
      return a.label.localeCompare(b.label);
    });
    if (unrecordedSeen) options.push({ id: UNRECORDED, label: "Not recorded" });
    return options;
  }

  function decidedMap(state) {
    var map = {};
    ["skipped", "saved", "applied"].forEach(function (key) {
      (state[key] || []).forEach(function (item) {
        if (item && item.id != null) map[String(item.id)] = key;
      });
    });
    return map;
  }

  function foldLocation(text) {
    return String(text || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function locationText(job) {
    job = isRecord(job) ? job : {};
    return foldLocation([job.locationLabel, job.place, job.mode, job.location].filter(Boolean).join(" \n "));
  }

  // Tier 1 Braga / Porto / North Portugal, 2 Remote, 3 Lisbon / Oeiras, 4 Other.
  // A north-Portugal mention wins over remote or Lisbon. Remote wins over Lisbon.
  function locationTier(job) {
    var text = locationText(job);
    if (
      /\b(braga|porto|guimaraes|matosinhos|barcelos|famalicao|maia)\b/.test(text) ||
      /north(?:ern)? portugal/.test(text) ||
      /\bnorte\b/.test(text) ||
      /viana do castelo/.test(text) ||
      /vila nova de gaia/.test(text)
    ) {
      return 1;
    }
    if (/\bremote\b/.test(text)) return 2;
    if (/\b(lisbon|lisboa|oeiras)\b/.test(text)) return 3;
    return 4;
  }

  function scoreOf(job) {
    return typeof job.fitScore === "number" && job.fitScore === job.fitScore ? job.fitScore : -Infinity;
  }

  function priorityRank(job) {
    var letter = priorityLetter(job);
    if (letter === "A") return 1;
    if (letter === "B") return 2;
    if (letter === "C") return 3;
    return 4;
  }

  function packRank(job) {
    var bucket = packBucket(job);
    if (bucket === "ready") return 1;
    if (bucket === "draft") return 2;
    return 3;
  }

  function locationTierLabel(job) {
    var tier = locationTier(job);
    if (tier === 1) return "North PT";
    if (tier === 2) return "Remote";
    if (tier === 3) return "Lisbon";
    return "Europe";
  }

  function sortDeck(jobs) {
    return jobs
      .map(function (job, index) {
        return { job: job, index: index };
      })
      .sort(function (a, b) {
        var tier = locationTier(a.job) - locationTier(b.job);
        if (tier) return tier;
        var score = scoreOf(b.job) - scoreOf(a.job);
        if (score) return score;
        var prio = priorityRank(a.job) - priorityRank(b.job);
        if (prio) return prio;
        var pack = packRank(a.job) - packRank(b.job);
        if (pack) return pack;
        return a.index - b.index;
      })
      .map(function (row) {
        return row.job;
      });
  }

  function isClosed(job) {
    return !!(job && job.closed === true);
  }

  function isSubmittedStatus(job) {
    return isRecord(job) && String(job.status || "").toLowerCase() === "submitted";
  }

  function closedMode(filters) {
    var mode = filters && filters.closed;
    if (mode === "closed" || mode === "all" || mode === "open") return mode;
    return "open";
  }

  function passesClosed(job, filters) {
    var mode = closedMode(filters);
    if (mode === "all") return true;
    if (mode === "closed") return isClosed(job);
    return !isClosed(job);
  }

  function packBucket(job) {
    var raw = isRecord(job) && typeof job.packStatus === "string" ? job.packStatus.trim().toLowerCase() : "";
    if (raw === "ready") return "ready";
    if (raw === "draft" || raw === "drafted") return "draft";
    if (!raw || raw === "none" || raw === "not started") return "none";
    return "other";
  }

  function packMode(filters) {
    var mode = filters && (filters.packStatus || filters.pack);
    if (mode === "ready" || mode === "draft" || mode === "none") return mode;
    return "all";
  }

  function matchesPackFilter(job, filters) {
    var mode = packMode(filters);
    if (mode === "all") return true;
    return packBucket(job) === mode;
  }

  var PACK_FILTERS = [
    { id: "all", label: "All" },
    { id: "ready", label: "Ready" },
    { id: "draft", label: "Draft" },
    { id: "none", label: "None" },
  ];

  var CLOSED_FILTERS = [
    { id: "open", label: "Open" },
    { id: "closed", label: "Closed" },
  ];

  function deckJobs(jobs, state, filters) {
    var decided = decidedMap(normalizeState(state));
    return sortDeck(
      (jobs || []).filter(function (job) {
        if (!isRecord(job) || job.id == null) return false;
        if (decided[String(job.id)]) return false;
        if (isSubmittedStatus(job)) return false;
        if (!passesClosed(job, filters)) return false;
        if (!matchesPackFilter(job, filters)) return false;
        return matchesFilters(job, filters);
      })
    );
  }

  function jobsByIds(jobs, records) {
    var index = indexJobs(jobs);
    var out = [];
    (records || []).forEach(function (record) {
      var job = index[String(record.id)];
      if (job) out.push({ job: job, record: record });
    });
    return out;
  }

  function withoutId(list, id) {
    return (list || []).filter(function (item) {
      return String(item.id) !== String(id);
    });
  }

  function touchDay(state, today, id) {
    var days = state.days && typeof state.days === "object" ? state.days : {};
    var list = Array.isArray(days[today]) ? days[today].slice() : [];
    if (list.indexOf(id) === -1) list.push(id);
    days[today] = list;
    state.days = days;
  }

  function decide(state, jobId, action, today, now) {
    var next = normalizeState(clone(state));
    var id = String(jobId);
    var stamp = lisbonStamp(now || new Date());
    next.saved = withoutId(next.saved, id);
    next.applied = withoutId(next.applied, id);
    next.skipped = withoutId(next.skipped, id);
    if (action === "save") {
      next.saved.push({ id: id, savedAt: stamp, updatedAt: stamp });
    } else if (action === "applied") {
      next.applied.push({
        id: id,
        appliedOn: today,
        status: "applied",
        updatedAt: stamp,
      });
    } else {
      next.skipped.push({ id: id, skippedAt: stamp, updatedAt: stamp });
    }
    touchDay(next, today, id);
    next.updatedAt = stamp;
    return next;
  }

  function setAppliedStatus(state, jobId, status, now) {
    if (STATUSES.indexOf(status) === -1) return normalizeState(state);
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var found = false;
    next.applied = next.applied.map(function (item) {
      if (String(item.id) !== String(jobId)) return item;
      found = true;
      var copy = clone(item);
      copy.status = status;
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) return next;
    next.updatedAt = stamp;
    return next;
  }

  function todayCount(state, today) {
    var list = state && state.days && Array.isArray(state.days[today]) ? state.days[today] : [];
    return list.length;
  }

  function goalOf(feed) {
    var goal = feed && feed.dailyGoal;
    return typeof goal === "number" && goal > 0 ? goal : GOAL_DEFAULT;
  }

  function goalRing(jobs, state, today, goal) {
    var normalized = normalizeState(state);
    var decided = decidedMap(normalized);
    var openIds = {};
    var openTotal = 0;
    var openUndecided = 0;
    (Array.isArray(jobs) ? jobs : []).forEach(function (job) {
      if (!isRecord(job) || job.id == null || isClosed(job) || isSubmittedStatus(job)) return;
      var key = String(job.id);
      if (openIds[key]) return;
      openIds[key] = true;
      openTotal += 1;
      if (!decided[key]) openUndecided += 1;
    });
    var reviewedOpen = 0;
    var seen = {};
    var dayList = normalized.days && Array.isArray(normalized.days[today]) ? normalized.days[today] : [];
    dayList.forEach(function (id) {
      var key = String(id);
      if (seen[key] || !openIds[key]) return;
      seen[key] = true;
      reviewedOpen += 1;
    });
    var cap = typeof goal === "number" && goal > 0 ? goal : 0;
    var target = Math.min(cap, openUndecided + reviewedOpen);
    var done = Math.min(reviewedOpen, target);
    return {
      done: done,
      target: target,
      openUndecided: openUndecided,
      openTotal: openTotal,
      ratio: target > 0 ? done / target : 0,
    };
  }

  function goalRingDash(ratio) {
    var circ = 2 * Math.PI * 15.5;
    var clamped = typeof ratio === "number" && ratio === ratio ? Math.max(0, Math.min(1, ratio)) : 0;
    return {
      dasharray: circ.toFixed(3),
      dashoffset: (circ * (1 - clamped)).toFixed(3),
    };
  }

  function shouldGate(state, today, goal, jobs) {
    if (state && state.reviewMore && state.reviewMore[today]) return false;
    if (arguments.length >= 4) {
      var ring = goalRing(jobs, state, today, goal);
      return ring.target > 0 && ring.done >= ring.target;
    }
    return todayCount(state, today) >= goal;
  }

  function dismissGate(state, today, now) {
    var next = normalizeState(clone(state));
    next.reviewMore[today] = true;
    next.updatedAt = lisbonStamp(now || new Date());
    return next;
  }

  function safeHttpUrl(url) {
    try {
      var parsed = new URL(String(url));
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href;
    } catch (err) {
      return null;
    }
    return null;
  }

  function salaryText(job) {
    var salary = job && job.salary;
    if (salary == null || salary === "") return null;
    if (typeof salary === "string") return salary;
    if (isRecord(salary) && typeof salary.label === "string" && salary.label.trim()) {
      return salary.label.trim();
    }
    return null;
  }

  var PLACEHOLDER = /^(?:not recorded|location not recorded|source not recorded|fit not scored|no fit note was recorded|stack, growth, and size: not recorded|date applied not recorded|stack: not recorded|growth: not recorded|size: not recorded)\.?$/i;

  function shownText(value) {
    if (value == null) return "";
    var text = String(value).replace(/\s+/g, " ").trim();
    if (!text || PLACEHOLDER.test(text)) return "";
    return text;
  }

  function fitSummary(note, limit) {
    var text = shownText(note);
    var max = typeof limit === "number" && limit >= 2 ? Math.floor(limit) : 140;
    if (text.length <= max) return text;
    var budget = max - 1;
    var cut = text.slice(0, budget);
    var space = cut.lastIndexOf(" ");
    if (space >= Math.floor(budget * 0.6)) cut = cut.slice(0, space);
    cut = cut.replace(/[\s,.;:–—\-]+$/, "");
    if (!cut) cut = text.slice(0, budget);
    return cut + "…";
  }

  function whereLine(job) {
    job = isRecord(job) ? job : {};
    var place = shownText(job.place);
    var mode = shownText(job.mode);
    var loc = shownText(job.locationLabel) || place;
    if (loc && mode) {
      var locLow = loc.toLowerCase();
      var modeLow = mode.toLowerCase();
      if (locLow === modeLow || locLow.indexOf(modeLow) !== -1) return loc;
      return loc + " · " + mode;
    }
    return loc || mode || "";
  }

  function sourceLabel(job, day) {
    job = isRecord(job) ? job : {};
    var source = shownText(job.source);
    var age = ageLabel(job.seenAt, day);
    if (source && age) return source + " · " + age;
    return source;
  }

  function detailFields(job) {
    job = isRecord(job) ? job : {};
    var fields = {};
    var where = whereLine(job);
    if (where) fields.where = where;
    var note = shownText(job.fitNote);
    if (note) fields.fitNote = note;
    var stack = [];
    (Array.isArray(job.stack) ? job.stack : []).forEach(function (chip) {
      var text = shownText(chip);
      if (text) stack.push(text);
    });
    if (stack.length) fields.stack = stack;
    var growth = shownText(job.growth);
    if (growth) fields.growth = growth;
    var size = shownText(job.size);
    if (size) fields.size = size;
    var source = shownText(job.source);
    if (source) fields.source = source;
    var pipeline = shownText(job.pipelineStage);
    if (pipeline) fields.pipeline = pipeline;
    var salary = salaryText(job);
    if (salary) fields.salary = salary;
    if (typeof job.fitScore === "number") fields.fitScore = job.fitScore;
    var url = safeHttpUrl(job.url);
    if (url) fields.url = url;
    return fields;
  }

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var SKILL_KEYWORDS = [
    "vector databases",
    "vector database",
    "vector DB",
    "Machine Learning",
    "Semantic Kernel",
    "LangChain",
    "LangGraph",
    "LlamaIndex",
    "ChromaDB",
    "pgvector",
    "TypeScript",
    "JavaScript",
    "PyTorch",
    "Python",
    "Gemini",
    "Genkit",
    "OpenAI",
    "Claude",
    "Bedrock",
    "Azure",
    "AWS",
    "Kubernetes",
    "Docker",
    "Firebase",
    "React",
    "GenAI",
    "BM25",
    "LLMs",
    "LLM",
    "MCP",
    "RAG",
    "SQL",
    "ML",
    "LoRA",
    "Embeddings",
  ];
  var PROFILE_RE = /\b(rag|llms?|genai|gemini|genkit|chromadb|typescript|bm25|embeddings|machine learning|ml|vector databases?|vector db)\b/i;

  function escapeReg(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function recordedDate(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!match) return "";
    var month = MONTHS[+match[2] - 1];
    if (!month) return "";
    return String(+match[3]) + " " + month + " " + match[1];
  }

  function priorityLetter(job) {
    var direct = shownText(job && job.priority);
    if (/^[ABC]$/i.test(direct)) return direct.toUpperCase();
    var match = /\bPriority\s+([ABC])\b/i.exec(String((job && job.fitNote) || ""));
    return match ? match[1].toUpperCase() : "";
  }

  function isProfileChip(label) {
    return PROFILE_RE.test(String(label || ""));
  }

  function matchKeywords(text) {
    var found = [];
    var source = String(text || "");
    SKILL_KEYWORDS.forEach(function (word) {
      var re = new RegExp("(?:^|[^A-Za-z0-9])" + escapeReg(word) + "(?=$|[^A-Za-z0-9])", "i");
      if (re.test(source)) found.push(word);
    });
    return found;
  }

  function gapPieces(text) {
    var raw = String(text || "");
    var parts = raw.split(/\s*;\s*/);
    if (parts.length === 1) parts = raw.split(/\s*,\s+|\s+\band\b\s+/i);
    var out = [];
    parts.forEach(function (part) {
      var clean = shownText(String(part || "").replace(/^(?:and|or)\s+/i, ""));
      if (clean) out.push(clean);
    });
    return out;
  }

  function noteParagraphs(note) {
    return String(note || "")
      .split(/\n+/)
      .map(function (part) {
        return part.replace(/\s+/g, " ").trim();
      })
      .filter(Boolean);
  }

  function withoutPlaceholder(text) {
    return shownText(String(text || "").replace(/\bNo fit note was recorded on that scan\.?/gi, " "));
  }

  function cardModel(job) {
    job = isRecord(job) ? job : {};
    var gaps = [];
    var body = [];
    noteParagraphs(job.fitNote).forEach(function (paragraph) {
      var head = /^(?:gaps?|gap recorded)\s*:\s*(.+)$/i.exec(paragraph);
      if (head) {
        gaps = gaps.concat(gapPieces(head[1]));
        return;
      }
      var inline = /\b(?:gaps?|gap recorded)\s*:\s*([^.]+)/i.exec(paragraph);
      if (inline) {
        gaps = gaps.concat(gapPieces(inline[1]));
        var rest = withoutPlaceholder(paragraph.replace(inline[0], " "));
        if (rest) body.push(rest);
        return;
      }
      var cleaned = withoutPlaceholder(paragraph);
      if (cleaned) body.push(cleaned);
    });
    gaps = gaps.slice(0, 2);
    var why = [];
    var summary = "";
    if (body.length >= 2) {
      summary = body[0];
      why = body.slice(1, 4);
    } else {
      summary = body.join(" ");
    }
    var structuredSummary = detailText(job.summary);
    var structuredWhy = whyItems(job);
    var structuredGaps = detailLines(job.gaps);
    if (structuredSummary) summary = structuredSummary;
    if (structuredWhy.length) why = structuredWhy.slice(0, 3);
    if (structuredGaps.length) gaps = structuredGaps.slice(0, 2);
    var score = typeof job.fitScore === "number" ? job.fitScore : null;
    var labels = [];
    (Array.isArray(job.stack) ? job.stack : []).forEach(function (chip) {
      var text = shownText(chip);
      if (text) labels.push(text);
    });
    if (!labels.length) labels = matchKeywords([job.title, job.summary, job.fitNote].filter(Boolean).join("\n"));
    var seen = {};
    var chips = [];
    labels.forEach(function (label) {
      var key = label.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      chips.push({ label: label, profile: isProfileChip(label) });
    });
    chips.sort(function (a, b) {
      if (a.profile === b.profile) return 0;
      return a.profile ? -1 : 1;
    });
    var packUrlsObj = packUrls(job);
    return {
      title: shownText(job.title),
      company: shownText(job.company),
      where: whereLine(job),
      salary: salaryText(job) || "",
      date: recordedDate(job.postedAt || job.posted || job.seenAt),
      badge: score != null ? String(score) : priorityLetter(job),
      score: score,
      priority: priorityLetter(job),
      tier: locationTier(job),
      tierLabel: locationTierLabel(job),
      packStatus: packBucket(job),
      packLabel: packLabel(job),
      closed: isClosed(job),
      source: shownText(job.source),
      deadline: recordedDate(job.deadline),
      seniority: detailText(job.seniority),
      mode: displayMode(job.mode),
      url: safeHttpUrl(job.url) || "",
      hasPackLinks: !!(packUrlsObj.cvUrl || packUrlsObj.coverUrl || packUrlsObj.notesUrl || packUrlsObj.interviewUrl),
      summary: summary,
      chips: chips.slice(0, 8),
      why: why,
      gaps: gaps,
    };
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // User-facing details copy. fitNote is an internal agent note and is never read here.
  function detailText(value) {
    var text = shownText(value);
    if (!text || /^not listed$/i.test(text)) return "";
    return text;
  }

  function detailLines(value) {
    if (!Array.isArray(value)) return [];
    var out = [];
    value.forEach(function (item) {
      if (typeof item !== "string") return;
      var text = detailText(item);
      if (text) out.push(text);
    });
    return out;
  }

  function detailSalary(job) {
    var text = salaryText(job);
    if (text == null) return "";
    return detailText(String(text).replace(/\s+/g, " ").trim());
  }

  function displayMode(mode) {
    if (typeof mode !== "string") return "";
    var text = detailText(mode);
    if (!text) return "";
    var key = text.toLowerCase().replace(/[\s_-]+/g, "");
    if (key === "onsite") return "Onsite";
    if (key === "hybrid") return "Hybrid";
    if (key === "remote") return "Remote";
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function whyItems(job) {
    if (Array.isArray(job.fitReasons)) return detailLines(job.fitReasons);
    if (Array.isArray(job.whyFits)) return detailLines(job.whyFits);
    return [];
  }

  var PACK_LABELS = {
    none: "not started",
    "not started": "not started",
    drafted: "drafted",
    ready: "ready",
    applied: "applied",
    submitted: "submitted",
  };

  function packLabel(job) {
    var raw = typeof job.packStatus === "string" ? detailText(job.packStatus) : "";
    if (raw) return PACK_LABELS[raw.toLowerCase()] || raw;
    return typeof job.pipelineStage === "string" ? detailText(job.pipelineStage) : "";
  }

  function detailChips(job) {
    var seen = {};
    var chips = [];
    detailLines(Array.isArray(job.stack) ? job.stack : []).forEach(function (label) {
      var key = label.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      chips.push({ label: label, profile: isProfileChip(label) });
    });
    chips.sort(function (a, b) {
      if (a.profile === b.profile) return 0;
      return a.profile ? -1 : 1;
    });
    return chips;
  }

  function missingHtml() {
    return '<p class="detail-missing">not listed</p>';
  }

  function copyHtml(text) {
    if (!text) return missingHtml();
    return '<p class="detail-copy">' + escapeHtml(text) + "</p>";
  }

  function bulletHtml(items) {
    if (!items || !items.length) return missingHtml();
    return (
      '<ul class="detail-bullets">' +
      items
        .map(function (item) {
          return "<li>" + escapeHtml(item) + "</li>";
        })
        .join("") +
      "</ul>"
    );
  }

  function skillsHtml(chips) {
    if (!chips || !chips.length) return '<p class="fact-chip is-missing">not listed</p>';
    return (
      '<ul class="stack">' +
      chips
        .map(function (chip) {
          return "<li" + (chip.profile ? ' class="is-profile"' : "") + ">" + escapeHtml(chip.label) + "</li>";
        })
        .join("") +
      "</ul>"
    );
  }

  function sectionHtml(emoji, label, body, klass) {
    return (
      '<section class="' +
      (klass || "detail-section") +
      '"><h3>' +
      emoji +
      " " +
      label +
      "</h3>" +
      body +
      "</section>"
    );
  }

  function packClass(label) {
    var key = String(label || "").toLowerCase();
    if (key === "submitted" || key === "applied") return "is-go";
    if (key === "ready") return "is-ready";
    if (key === "none" || key === "not started") return "is-none";
    return "";
  }

  function factChip(emoji, name, value, extraClass) {
    var missing = !value;
    var text = missing ? "not listed" : value;
    var klass = "fact-chip" + (missing ? " is-missing" : extraClass ? " " + extraClass : "");
    return (
      '<li class="' +
      klass +
      '" data-fact="' +
      escapeHtml(name) +
      '" aria-label="' +
      escapeHtml(name + ": " + text) +
      '"><span aria-hidden="true">' +
      emoji +
      "</span> " +
      escapeHtml(text) +
      "</li>"
    );
  }

  function factRow(job) {
    var pack = packLabel(job);
    return (
      '<ul class="fact-row">' +
      factChip("💰", "Salary", detailSalary(job)) +
      factChip("🏠", "Work mode", displayMode(job.mode)) +
      factChip("🎓", "Seniority", detailText(job.seniority)) +
      factChip("⏳", "Deadline", recordedDate(job.deadline)) +
      factChip("📦", "Pack status", pack, packClass(pack)) +
      "</ul>"
    );
  }

  function detailsHtml(job) {
    if (!isRecord(job)) {
      return '<h2 id="details-title">Details</h2><p class="fine">This role is no longer in the feed.</p>';
    }
    var title = shownText(job.title) || "Details";
    var html =
      '<header class="detail-head"><div class="role-head"><h2 id="details-title">' +
      escapeHtml(title) +
      "</h2>";
    var badges = "";
    if (typeof job.fitScore === "number" && job.fitScore === job.fitScore) {
      badges += '<span class="fit-badge">🎯 ' + escapeHtml(String(job.fitScore)) + "%</span>";
    }
    if (job.closed === true) badges += '<span class="closed-badge">Closed</span>';
    if (badges) html += '<div class="detail-badges">' + badges + "</div>";
    html += "</div>";
    var company = detailText(job.company);
    if (company) html += '<p class="company">🏢 ' + escapeHtml(company) + "</p>";
    var place = detailText(job.locationLabel) || detailText(job.place);
    if (place) html += '<p class="where">📍 ' + escapeHtml(place) + "</p>";
    var date = recordedDate(job.postedAt || job.posted || job.seenAt);
    if (date) html += '<p class="card-line">📅 ' + escapeHtml(date) + "</p>";
    html += factRow(job);
    html += "</header>";
    html += sectionHtml("📝", "Summary", copyHtml(detailText(job.summary)));
    html += sectionHtml("📌", "Responsibilities", bulletHtml(detailLines(job.responsibilities)));
    html += sectionHtml("🧰", "Skills", skillsHtml(detailChips(job)));
    html += sectionHtml("✅", "Why it fits", bulletHtml(whyItems(job)), "detail-card is-why");
    html += sectionHtml("⚠️", "Gaps", bulletHtml(detailLines(job.gaps)), "detail-card is-gaps");
    return html;
  }

  function packUrls(job) {
    var pack = isRecord(job) && isRecord(job.pack) ? job.pack : null;
    return {
      cvUrl: pack ? safeHttpUrl(pack.cvUrl) : null,
      coverUrl: pack ? safeHttpUrl(pack.coverUrl) : null,
      notesUrl: pack ? safeHttpUrl(pack.notesUrl) : null,
      interviewUrl: pack ? safeHttpUrl(pack.interviewUrl) : null,
    };
  }

  function packLinksHtml(job) {
    var urls = packUrls(job);
    var links = [];
    if (urls.cvUrl) {
      links.push(
        '<a class="pack-link" data-pack="cv" href="' +
          escapeHtml(urls.cvUrl) +
          '" target="_blank" rel="noopener noreferrer">CV</a>'
      );
    }
    if (urls.coverUrl) {
      links.push(
        '<a class="pack-link" data-pack="cover" href="' +
          escapeHtml(urls.coverUrl) +
          '" target="_blank" rel="noopener noreferrer">Cover note</a>'
      );
    }
    if (urls.notesUrl) {
      links.push(
        '<a class="pack-link" data-pack="notes" href="' +
          escapeHtml(urls.notesUrl) +
          '" target="_blank" rel="noopener noreferrer">Notes</a>'
      );
    }
    if (urls.interviewUrl) {
      links.push(
        '<a class="pack-link" data-pack="interview" href="' +
          escapeHtml(urls.interviewUrl) +
          '" target="_blank" rel="noopener noreferrer">Interview prep</a>'
      );
    }
    if (!links.length) return "";
    return '<div class="pack-links">' + links.join("") + "</div>";
  }

  function isPackReady(job) {
    return isRecord(job) && typeof job.packStatus === "string" && job.packStatus.trim().toLowerCase() === "ready";
  }

  function packActionsHtml(job) {
    if (!isPackReady(job)) return "";
    return (
      '<div class="pack-actions">' +
      '<button type="button" class="pack-action" data-pack-action="approve">OK, I\'ll apply</button>' +
      '<button type="button" class="pack-action" data-pack-action="submit">I submitted it</button>' +
      "</div>"
    );
  }

  function confirmationFor(action, job) {
    if (!isPackReady(job) || !isRecord(job) || job.id == null) return null;
    if (action !== "approve" && action !== "submit") return null;
    var role = shownText(job.title) || "this role";
    var company = shownText(job.company) || "this company";
    var message =
      action === "approve"
        ? "Save approval for " + role + " at " + company + " so Zoro can proceed?"
        : "Mark " + role + " at " + company + " as submitted?";
    return {
      action: action,
      id: String(job.id),
      role: role,
      company: company,
      message: message,
      confirmLabel: "Confirm",
      cancelLabel: "Cancel",
    };
  }

  function dedupeStamp(list, id, stamp) {
    var key = String(id);
    var found = false;
    var changed = false;
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (item) {
      if (!isRecord(item)) return;
      if (String(item.id) !== key) {
        out.push(item);
        return;
      }
      found = true;
      if (item.at) {
        out.push(item);
        return;
      }
      var copy = clone(item);
      copy.at = stamp;
      changed = true;
      out.push(copy);
    });
    if (!found) {
      changed = true;
      out.push({ id: key, at: stamp });
    }
    return { list: out, changed: changed };
  }

  // Writes approved[] or applied[] only when confirmed === true. Cancel returns the same state.
  function commitPackDecision(state, pending, confirmed, now) {
    if (confirmed !== true || !isRecord(pending) || pending.id == null) {
      return { state: state, wrote: false };
    }
    if (pending.action !== "approve" && pending.action !== "submit") {
      return { state: state, wrote: false };
    }
    var next = normalizeState(state);
    var stamp = lisbonStamp(now || new Date());
    var bucket = pending.action === "approve" ? "approved" : "applied";
    var result = dedupeStamp(next[bucket], pending.id, stamp);
    if (!result.changed) return { state: state, wrote: false };
    next[bucket] = result.list;
    next.updatedAt = stamp;
    return { state: next, wrote: true, at: stamp, id: String(pending.id) };
  }

  function markSubmitted(job) {
    if (!isRecord(job)) return job;
    var copy = clone(job);
    copy.status = "submitted";
    return copy;
  }

  function followUpDue(job) {
    var value = isRecord(job) ? job.followUpDue : "";
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : "";
  }

  function isFollowUpOverdue(due, today) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(due || ""))) return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today || ""))) return false;
    return String(due) < String(today);
  }

  function followUpStatus(job, today) {
    var due = followUpDue(job);
    if (!due) return { due: "", state: "none", daysDelta: null, label: "" };
    var dateLabel = recordedDate(due) || due;
    var delta = daysBetween(today, due);
    if (isFollowUpOverdue(due, today)) {
      var late = delta != null ? Math.abs(delta) : 0;
      return {
        due: due,
        state: "overdue",
        daysDelta: delta,
        label: late > 0 ? late + "d overdue · " + dateLabel : "Overdue · " + dateLabel,
      };
    }
    if (delta === 0) {
      return { due: due, state: "today", daysDelta: 0, label: "Due today · " + dateLabel };
    }
    return {
      due: due,
      state: "upcoming",
      daysDelta: delta,
      label: delta != null && delta > 0 ? "In " + delta + "d · " + dateLabel : dateLabel,
    };
  }

  function deadlineStatus(job, today) {
    var raw = isRecord(job) ? job.deadline : "";
    var date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw || "")) ? String(raw) : "";
    if (!date) return { date: "", state: "none", daysLeft: null, label: "" };
    var nice = recordedDate(date) || date;
    var left = daysBetween(today, date);
    if (left == null) return { date: date, state: "upcoming", daysLeft: null, label: nice };
    if (left < 0) return { date: date, state: "passed", daysLeft: left, label: "Passed · " + nice };
    if (left === 0) return { date: date, state: "urgent", daysLeft: 0, label: "Closes today" };
    if (left <= 3) return { date: date, state: "urgent", daysLeft: left, label: left + "d left · " + nice };
    if (left <= 7) return { date: date, state: "soon", daysLeft: left, label: left + "d left · " + nice };
    return { date: date, state: "upcoming", daysLeft: left, label: nice };
  }

  function isApproved(state, jobId) {
    var list = normalizeState(state).approved || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].id) === String(jobId)) return true;
    }
    return false;
  }

  function decisionOf(state, jobId, job) {
    var key = String(jobId);
    var map = decidedMap(normalizeState(state));
    if (map[key]) return map[key];
    if (isSubmittedStatus(job)) return "applied";
    return "undecided";
  }

  function nextStepFor(job, state, today) {
    if (!isRecord(job)) return { tone: "muted", label: "Review role", detail: "" };
    var normalized = normalizeState(state);
    var decision = decisionOf(normalized, job.id, job);
    var fu = followUpStatus(job, today);
    if (decision === "applied" && fu.state === "overdue") {
      return {
        tone: "danger",
        label: "Follow up now",
        detail: fu.label,
      };
    }
    if (decision === "applied" && fu.state === "today") {
      return {
        tone: "warn",
        label: "Follow up today",
        detail: "Scheduled check-in today",
      };
    }
    if (isClosed(job)) {
      return {
        tone: "muted",
        label: "Closed role",
        detail: "Posting marked closed",
      };
    }
    if (decision === "applied") {
      var appliedRec = null;
      for (var i = 0; i < normalized.applied.length; i++) {
        if (String(normalized.applied[i].id) === String(job.id)) {
          appliedRec = normalized.applied[i];
          break;
        }
      }
      var statusName = appliedRec && appliedRec.status ? appliedRec.status : "submitted";
      return {
        tone: statusName === "offer" ? "success" : statusName === "interview" ? "accent" : "success",
        label: "Status: " + statusName,
        detail: fu.state === "upcoming" ? "Next follow-up " + fu.label : "Track updates in Applied",
      };
    }
    if (isPackReady(job) && isApproved(normalized, job.id)) {
      return {
        tone: "accent",
        label: "Approved · submit",
        detail: "Open posting & confirm when submitted",
      };
    }
    if (isPackReady(job)) {
      return {
        tone: "accent",
        label: "Pack ready",
        detail: "Review CV/cover & confirm to apply",
      };
    }
    var dl = deadlineStatus(job, today);
    if (dl.state === "urgent" || dl.state === "soon") {
      return {
        tone: "warn",
        label: "Deadline soon",
        detail: dl.label,
      };
    }
    if (packBucket(job) === "draft") {
      return {
        tone: "muted",
        label: "Pack in draft",
        detail: "Review role or finish pack",
      };
    }
    if (decision === "saved") {
      return {
        tone: "accent",
        label: "Saved shortlist",
        detail: "Review details or open posting",
      };
    }
    var score = typeof job.fitScore === "number" ? job.fitScore : null;
    if ((score != null && score >= 75) || priorityLetter(job) === "A") {
      return {
        tone: "accent",
        label: "Priority match",
        detail: "High-signal · save or view details",
      };
    }
    return {
      tone: "muted",
      label: "Triage role",
      detail: "Swipe right to save · left to skip",
    };
  }

  function removeDecision(state, jobId, bucket, now) {
    if (bucket !== "saved" && bucket !== "applied" && bucket !== "skipped") return normalizeState(state);
    var next = normalizeState(clone(state));
    var before = next[bucket].length;
    next[bucket] = withoutId(next[bucket], jobId);
    if (next[bucket].length === before) return normalizeState(state);
    next.updatedAt = lisbonStamp(now || new Date());
    return next;
  }

  function resetSkipped(state, now) {
    var next = normalizeState(clone(state));
    var count = next.skipped.length;
    if (!count) return { state: normalizeState(state), count: 0 };
    next.skipped = [];
    next.updatedAt = lisbonStamp(now || new Date());
    return { state: next, count: count };
  }

  function stateBodyForDiff(value) {
    var s = normalizeState(value);
    var copy = clone(s);
    delete copy.updatedAt;
    return copy;
  }

  function countBucketDiff(baseList, currList) {
    var b = byId(baseList || []);
    var c = byId(currList || []);
    var diff = 0;
    Object.keys(c).forEach(function (key) {
      if (!(key in b) || !sameJson(b[key], c[key])) diff += 1;
    });
    Object.keys(b).forEach(function (key) {
      if (!(key in c)) diff += 1;
    });
    return diff;
  }

  function pendingSyncSummary(base, state) {
    var b = normalizeState(base);
    var s = normalizeState(state);
    var saved = countBucketDiff(b.saved, s.saved);
    var applied = countBucketDiff(b.applied, s.applied);
    var skipped = countBucketDiff(b.skipped, s.skipped);
    var approved = countBucketDiff(b.approved, s.approved);
    var notes = countBucketDiff(b.roleNotes, s.roleNotes);
    var attached = countBucketDiff(b.demoAttached, s.demoAttached);
    var outreach = countBucketDiff(b.outreach, s.outreach);
    var replies = countBucketDiff(b.replies, s.replies);
    var demoChanged = !sameJson(b.demo, s.demo);
    var profileChanged = !sameJson(b.profile, s.profile);
    var blockChanged = !sameJson(b.weeklyBlock, s.weeklyBlock);
    var changes =
      saved +
      applied +
      skipped +
      approved +
      notes +
      attached +
      outreach +
      replies +
      (demoChanged ? 1 : 0) +
      (profileChanged ? 1 : 0) +
      (blockChanged ? 1 : 0);
    var dirty = changes > 0 || !sameJson(stateBodyForDiff(b), stateBodyForDiff(s));
    var parts = [];
    if (saved) parts.push(saved + " saved");
    if (applied) parts.push(applied + " applied");
    if (approved) parts.push(approved + " approved");
    if (skipped) parts.push(skipped + " skipped");
    if (notes) parts.push(notes + (notes === 1 ? " note" : " notes"));
    if (attached) parts.push(attached + " demo attach");
    if (outreach) parts.push(outreach + " outreach");
    if (replies) parts.push(replies + (replies === 1 ? " reply" : " replies"));
    if (demoChanged) parts.push("demo link");
    if (profileChanged) parts.push("about me");
    if (blockChanged) parts.push("weekly block");
    var label = parts.length ? parts.join(", ") : dirty ? "tracker metadata" : "up to date";
    return {
      dirty: dirty,
      changes: changes || (dirty ? 1 : 0),
      saved: saved,
      applied: applied,
      skipped: skipped,
      approved: approved,
      notes: notes,
      attached: attached,
      outreach: outreach,
      replies: replies,
      label: label,
    };
  }

  function mutationConfirmationFor(action, payload) {
    payload = isRecord(payload) ? payload : {};
    if (action === "sync") {
      var summary = payload.summary || "";
      return {
        action: "sync",
        tone: "accent",
        message: summary
          ? "Sync local changes to GitHub progress-sync? (" + summary + ")"
          : "Sync local job-hunt state with GitHub progress-sync?",
        confirmLabel: "Sync now",
        cancelLabel: "Cancel",
      };
    }
    if (action === "status") {
      if (!payload.id || STATUSES.indexOf(payload.status) === -1) return null;
      var role = shownText(payload.title) || "this role";
      var company = shownText(payload.company) || "this company";
      return {
        action: "status",
        id: String(payload.id),
        status: payload.status,
        tone: payload.status === "rejected" ? "danger" : "accent",
        message: "Update status for " + role + " at " + company + " to \"" + payload.status + "\"?",
        confirmLabel: "Update status",
        cancelLabel: "Cancel",
      };
    }
    if (action === "remove-saved") {
      if (!payload.id) return null;
      var savedRole = shownText(payload.title) || "this role";
      var savedCo = shownText(payload.company) || "this company";
      return {
        action: "remove-saved",
        id: String(payload.id),
        tone: "danger",
        message: "Remove " + savedRole + " at " + savedCo + " from Saved and return it to the deck?",
        confirmLabel: "Remove",
        cancelLabel: "Cancel",
      };
    }
    if (action === "remove-applied") {
      if (!payload.id) return null;
      var appRole = shownText(payload.title) || "this role";
      var appCo = shownText(payload.company) || "this company";
      return {
        action: "remove-applied",
        id: String(payload.id),
        tone: "danger",
        message: "Remove " + appRole + " at " + appCo + " from Applied tracker?",
        confirmLabel: "Remove",
        cancelLabel: "Cancel",
      };
    }
    if (action === "reset-skipped") {
      var count = typeof payload.count === "number" ? payload.count : 0;
      if (count <= 0) return null;
      return {
        action: "reset-skipped",
        count: count,
        tone: "danger",
        message: "Restore " + count + " skipped " + (count === 1 ? "role" : "roles") + " back into the review deck?",
        confirmLabel: "Restore",
        cancelLabel: "Cancel",
      };
    }
    if (action === "outreach-sent") {
      if (!payload.id) return null;
      var sentName = shownText(payload.name) || "this person";
      return {
        action: "outreach-sent",
        id: String(payload.id),
        tone: "accent",
        message: "Mark the note to " + sentName + " as sent? This only updates your tracker. The app does not send it.",
        confirmLabel: "Mark sent",
        cancelLabel: "Cancel",
      };
    }
    if (action === "outreach-replied") {
      if (!payload.id) return null;
      var replyName = shownText(payload.name) || "this person";
      return {
        action: "outreach-replied",
        id: String(payload.id),
        tone: "accent",
        message: "Log a reply from " + replyName + " and schedule a thank-you reminder?",
        confirmLabel: "Log reply",
        cancelLabel: "Cancel",
      };
    }
    if (action === "log-reply") {
      if (!payload.id) return null;
      var replyRole = shownText(payload.title) || "this role";
      var replyCo = shownText(payload.company) || "this company";
      return {
        action: "log-reply",
        id: String(payload.id),
        tone: "accent",
        message: "Log a reply for " + replyRole + " at " + replyCo + "?",
        confirmLabel: "Log reply",
        cancelLabel: "Cancel",
      };
    }
    if (action === "remove-outreach") {
      if (!payload.id) return null;
      var removeName = shownText(payload.name) || "this person";
      return {
        action: "remove-outreach",
        id: String(payload.id),
        tone: "danger",
        message: "Remove " + removeName + " from the outreach tracker?",
        confirmLabel: "Remove",
        cancelLabel: "Cancel",
      };
    }
    return null;
  }

  function commitMutation(state, pending, confirmed, now) {
    if (confirmed !== true || !isRecord(pending)) {
      return { state: state, wrote: false };
    }
    if (pending.action === "approve" || pending.action === "submit") {
      return commitPackDecision(state, pending, true, now);
    }
    if (pending.action === "status") {
      if (!pending.id || STATUSES.indexOf(pending.status) === -1) return { state: state, wrote: false };
      var before = JSON.stringify(state);
      var updated = setAppliedStatus(state, pending.id, pending.status, now);
      if (JSON.stringify(updated) === before) return { state: state, wrote: false };
      return { state: updated, wrote: true, id: String(pending.id), status: pending.status };
    }
    if (pending.action === "remove-saved") {
      var afterSaved = removeDecision(state, pending.id, "saved", now);
      if (sameJson(afterSaved, normalizeState(state))) return { state: state, wrote: false };
      return { state: afterSaved, wrote: true, id: String(pending.id) };
    }
    if (pending.action === "remove-applied") {
      var afterApplied = removeDecision(state, pending.id, "applied", now);
      if (sameJson(afterApplied, normalizeState(state))) return { state: state, wrote: false };
      return { state: afterApplied, wrote: true, id: String(pending.id) };
    }
    if (pending.action === "reset-skipped") {
      var reset = resetSkipped(state, now);
      if (!reset.count) return { state: state, wrote: false };
      return { state: reset.state, wrote: true, count: reset.count };
    }
    if (pending.action === "outreach-sent") {
      if (!pending.id) return { state: state, wrote: false };
      var sentState = markOutreachSent(state, pending.id, pending.today, now);
      if (sameJson(sentState, normalizeState(state))) return { state: state, wrote: false };
      return { state: sentState, wrote: true, id: String(pending.id) };
    }
    if (pending.action === "outreach-replied") {
      if (!pending.id) return { state: state, wrote: false };
      var repliedState = markOutreachReplied(state, pending.id, pending.today, now);
      if (sameJson(repliedState, normalizeState(state))) return { state: state, wrote: false };
      return { state: repliedState, wrote: true, id: String(pending.id) };
    }
    if (pending.action === "log-reply") {
      if (!pending.id) return { state: state, wrote: false };
      var logged = logApplicationReply(state, pending.id, pending.today, now);
      if (sameJson(logged, normalizeState(state))) return { state: state, wrote: false };
      return { state: logged, wrote: true, id: String(pending.id) };
    }
    if (pending.action === "remove-outreach") {
      if (!pending.id) return { state: state, wrote: false };
      var afterOutreach = removeOutreach(state, pending.id, now);
      if (sameJson(afterOutreach, normalizeState(state))) return { state: state, wrote: false };
      return { state: afterOutreach, wrote: true, id: String(pending.id) };
    }
    return { state: state, wrote: false };
  }

  function searchMatches(job, query) {
    var needle = foldLocation(query).trim();
    if (!needle) return true;
    var haystack = foldLocation(
      [
        job.title,
        job.company,
        job.locationLabel,
        job.place,
        job.mode,
        job.source,
        job.seniority,
        job.summary,
        job.fitNote,
        Array.isArray(job.stack) ? job.stack.join(" ") : "",
      ]
        .filter(Boolean)
        .join(" ")
    );
    var terms = needle.split(/\s+/).filter(Boolean);
    return terms.every(function (term) {
      return haystack.indexOf(term) !== -1;
    });
  }

  function searchAndFilterJobs(jobs, state, filters, today) {
    filters = filters || {};
    var normalized = normalizeState(state);
    var bucketFilter = filters.bucket || "all";
    var tierFilter = filters.tier || "all";
    var query = filters.query || "";
    var sort = filters.sort || "recommended";

    var rows = [];
    (jobs || []).forEach(function (job, index) {
      if (!isRecord(job) || job.id == null) return;
      if (!passesClosed(job, filters)) return;
      if (!matchesPackFilter(job, filters)) return;
      if (!matchesFilters(job, filters)) return;
      var decision = decisionOf(normalized, job.id, job);
      if (bucketFilter !== "all" && decision !== bucketFilter) return;
      if (tierFilter !== "all" && String(locationTier(job)) !== String(tierFilter)) return;
      if (query && !searchMatches(job, query)) return;
      rows.push({
        job: job,
        decision: decision,
        followUp: followUpStatus(job, today),
        deadline: deadlineStatus(job, today),
        index: index,
      });
    });

    rows.sort(function (a, b) {
      if (sort === "fit") {
        var score = scoreOf(b.job) - scoreOf(a.job);
        if (score) return score;
        var prio = priorityRank(a.job) - priorityRank(b.job);
        if (prio) return prio;
        var tier = locationTier(a.job) - locationTier(b.job);
        if (tier) return tier;
        return a.index - b.index;
      }
      if (sort === "deadline") {
        var ad = a.deadline.date || "9999-99-99";
        var bd = b.deadline.date || "9999-99-99";
        if (ad !== bd) return ad < bd ? -1 : 1;
        return a.index - b.index;
      }
      if (sort === "followup") {
        var ao = a.followUp.state === "overdue" ? 0 : a.followUp.state === "today" ? 1 : a.followUp.due ? 2 : 3;
        var bo = b.followUp.state === "overdue" ? 0 : b.followUp.state === "today" ? 1 : b.followUp.due ? 2 : 3;
        if (ao !== bo) return ao - bo;
        if (a.followUp.due && b.followUp.due && a.followUp.due !== b.followUp.due) {
          return a.followUp.due < b.followUp.due ? -1 : 1;
        }
        return a.index - b.index;
      }
      var rTier = locationTier(a.job) - locationTier(b.job);
      if (rTier) return rTier;
      var rScore = scoreOf(b.job) - scoreOf(a.job);
      if (rScore) return rScore;
      var rPrio = priorityRank(a.job) - priorityRank(b.job);
      if (rPrio) return rPrio;
      var rPack = packRank(a.job) - packRank(b.job);
      if (rPack) return rPack;
      return a.index - b.index;
    });

    return rows;
  }

  function summaryStats(jobs, state, today, goal) {
    var list = Array.isArray(jobs) ? jobs : [];
    var normalized = normalizeState(state);
    var ring = goalRing(list, normalized, today, goal);
    var openCount = 0;
    var closedCount = 0;
    var readyPackCount = 0;
    list.forEach(function (job) {
      if (!isRecord(job) || job.id == null) return;
      if (isClosed(job)) {
        closedCount += 1;
      } else {
        openCount += 1;
        if (isPackReady(job) && !isSubmittedStatus(job)) readyPackCount += 1;
      }
    });
    var applied = appliedRoles(list, normalized, today);
    var overdueCount = 0;
    var dueTodayCount = 0;
    applied.forEach(function (row) {
      if (row.overdue) overdueCount += 1;
      else if (row.followUpDue && row.followUpDue === today) dueTodayCount += 1;
    });
    var savedCount = jobsByIds(list, normalized.saved).length;
    var skippedCount = jobsByIds(list, normalized.skipped).length;
    var approvedCount = jobsByIds(list, normalized.approved).length;
    return {
      ring: ring,
      openCount: openCount,
      closedCount: closedCount,
      savedCount: savedCount,
      appliedCount: applied.length,
      overdueCount: overdueCount,
      dueTodayCount: dueTodayCount,
      readyPackCount: readyPackCount,
      skippedCount: skippedCount,
      approvedCount: approvedCount,
    };
  }

  function followUpHtml(job, today) {
    var due = followUpDue(job);
    if (!due) return "";
    var label = recordedDate(due) || due;
    var delta = daysBetween(today, due);
    if (isFollowUpOverdue(due, today)) {
      var lateText = delta != null && delta < 0 ? ' <span class="follow-up-delta">' + Math.abs(delta) + "d late</span>" : "";
      return (
        '<p class="follow-up is-overdue">Follow up ' +
        escapeHtml(label) +
        ' <span class="overdue-pill">Overdue</span>' +
        lateText +
        "</p>"
      );
    }
    if (delta === 0) {
      return (
        '<p class="follow-up is-due-today">Follow up ' +
        escapeHtml(label) +
        ' <span class="due-today-pill">Due today</span></p>'
      );
    }
    var soonText = delta != null && delta > 0 ? ' <span class="follow-up-delta">in ' + delta + "d</span>" : "";
    return '<p class="follow-up">Follow up ' + escapeHtml(label) + soonText + "</p>";
  }

  function appliedRoles(jobs, state, today) {
    var ids = {};
    (normalizeState(state).applied || []).forEach(function (item) {
      if (item && item.id != null) ids[String(item.id)] = item;
    });
    var rows = [];
    (jobs || []).forEach(function (job, index) {
      if (!isRecord(job) || job.id == null) return;
      var key = String(job.id);
      var submitted = String(job.status || "").toLowerCase() === "submitted";
      if (!submitted && !ids[key]) return;
      var due = followUpDue(job);
      rows.push({
        job: job,
        record: ids[key] || null,
        followUpDue: due,
        overdue: isFollowUpOverdue(due, today),
        index: index,
      });
    });
    rows.sort(function (a, b) {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      if (a.followUpDue && b.followUpDue && a.followUpDue !== b.followUpDue) {
        return a.followUpDue < b.followUpDue ? -1 : 1;
      }
      if (a.followUpDue && !b.followUpDue) return -1;
      if (!a.followUpDue && b.followUpDue) return 1;
      return a.index - b.index;
    });
    return rows;
  }

  function appliedViewHtml(jobs, state, today) {
    var rows = appliedRoles(jobs, state, today);
    if (!rows.length) {
      return (
        '<div class="empty-panel">' +
        '<p class="list-empty-title">No submitted roles yet</p>' +
        '<p class="list-empty">Swipe up on a card or confirm "I submitted it" on a ready pack to track follow-ups here.</p>' +
        "</div>"
      );
    }
    var overdueCount = 0;
    var dueTodayCount = 0;
    rows.forEach(function (row) {
      if (row.overdue) overdueCount += 1;
      else if (row.followUpDue && row.followUpDue === today) dueTodayCount += 1;
    });
    var banner = "";
    if (overdueCount > 0 || dueTodayCount > 0) {
      var parts = [];
      if (overdueCount > 0) parts.push(overdueCount + " overdue");
      if (dueTodayCount > 0) parts.push(dueTodayCount + " due today");
      banner =
        '<div class="pipeline-alert' +
        (overdueCount > 0 ? " is-danger" : " is-warn") +
        '" role="status"><strong>Follow-ups need attention</strong><span>' +
        escapeHtml(parts.join(" · ")) +
        "</span></div>";
    }
    return (
      banner +
      '<div class="applied-view-list">' +
      rows
        .map(function (row) {
          var job = row.job;
          var title = shownText(job.title) || job.title || "Role";
          var company = shownText(job.company);
          var where = whereLine(job);
          var meta = company;
          if (where) meta = meta ? meta + " · " + where : where;
          var badge =
            typeof job.fitScore === "number"
              ? '<span class="mini-fit">' + escapeHtml(String(job.fitScore)) + "%</span>"
              : priorityLetter(job)
                ? '<span class="mini-fit">P' + escapeHtml(priorityLetter(job)) + "</span>"
                : "";
          var statusSelect = "";
          if (row.record && row.record.status) {
            statusSelect =
              '<label class="inline-status"><span>Status</span><select data-status="' +
              escapeHtml(job.id) +
              '">' +
              STATUSES.map(function (name) {
                return (
                  '<option value="' +
                  name +
                  '"' +
                  (row.record.status === name ? " selected" : "") +
                  ">" +
                  name +
                  "</option>"
                );
              }).join("") +
              "</select></label>";
          }
          var packs = packLinksHtml(job);
          var url = safeHttpUrl(job.url);
          var openLink = url
            ? '<a class="row-ext-link" href="' +
              escapeHtml(url) +
              '" target="_blank" rel="noopener noreferrer">Posting ↗</a>'
            : "";
          var replyBtn = "";
          if (row.record && !applicationHasReply(row.record, job, state)) {
            replyBtn =
              '<button type="button" class="row-btn" data-log-reply="' +
              escapeHtml(job.id) +
              '">Log reply</button>';
          } else if (row.record) {
            replyBtn = '<span class="fine">Reply logged</span>';
          }
          var foot =
            statusSelect || openLink || replyBtn
              ? '<div class="applied-card-foot">' + statusSelect + replyBtn + openLink + "</div>"
              : "";
          return (
            '<article class="applied-card' +
            (row.overdue ? " is-overdue-card" : row.followUpDue === today ? " is-today-card" : "") +
            '" data-id="' +
            escapeHtml(job.id) +
            '"><div class="applied-card-top"><button type="button" class="list-open" data-open="' +
            escapeHtml(job.id) +
            '"><strong>' +
            escapeHtml(title) +
            "</strong>" +
            (meta ? "<span>" + escapeHtml(meta) + "</span>" : "") +
            "</button>" +
            badge +
            "</div>" +
            followUpHtml(job, today) +
            packs +
            foot +
            "</article>"
          );
        })
        .join("") +
      "</div>"
    );
  }

  function detailsApplyHtml(job) {
    var links = packLinksHtml(job);
    var actions = packActionsHtml(job);
    var url = safeHttpUrl(isRecord(job) ? job.url : "");
    var apply;
    if (!url) {
      apply = '<p class="details-apply-missing">🔗 <span class="detail-missing">not listed</span></p>';
    } else {
      apply =
        '<a class="details-apply-btn" href="' +
        escapeHtml(url) +
        '" target="_blank" rel="noopener noreferrer">🔗 Apply / open posting</a>';
    }
    return links + actions + apply;
  }

  function validateFeed(data) {
    var errors = [];
    if (!isRecord(data)) return ["feed is not an object"];
    if (data.app !== "jobs-swipe") errors.push("app");
    if (data.schemaVersion !== 1) errors.push("schemaVersion");
    if (!Array.isArray(data.jobs)) return errors.concat(["jobs"]);
    var seen = {};
    data.jobs.forEach(function (job, index) {
      var where = "jobs[" + index + "]";
      if (!isRecord(job)) {
        errors.push(where + " not an object");
        return;
      }
      if (!job.id || seen[job.id]) errors.push(where + " id");
      if (job.id) seen[job.id] = true;
      if (!job.title || !job.company) errors.push(where + " title/company");
      if (job.url && !safeHttpUrl(job.url)) errors.push(where + " url");
      if (job.fitScore != null && (typeof job.fitScore !== "number" || job.fitScore < 0 || job.fitScore > 100)) {
        errors.push(where + " fitScore");
      }
      if (job.stack != null && !Array.isArray(job.stack)) errors.push(where + " stack");
      if (job.seenAt && !/^\d{4}-\d{2}-\d{2}$/.test(job.seenAt)) errors.push(where + " seenAt");
      if (job.companyResearch != null && typeof job.companyResearch !== "string") errors.push(where + " companyResearch");
      if (job.idea != null && typeof job.idea !== "string") errors.push(where + " idea");
    });
    return errors;
  }

  var SHORTLIST_TARGET = 5;
  var SHORTLIST_MAX = 10;
  var OUTREACH_GOAL = 3;
  var TREND_WEEKS = 8;
  var FOLLOW_UP_DAYS = 7;
  var THANK_YOU_DAYS = 2;
  var WEEKDAYS = [
    { id: 1, label: "Monday", short: "Mon", ics: "MO" },
    { id: 2, label: "Tuesday", short: "Tue", ics: "TU" },
    { id: 3, label: "Wednesday", short: "Wed", ics: "WE" },
    { id: 4, label: "Thursday", short: "Thu", ics: "TH" },
    { id: 5, label: "Friday", short: "Fri", ics: "FR" },
    { id: 6, label: "Saturday", short: "Sat", ics: "SA" },
    { id: 7, label: "Sunday", short: "Sun", ics: "SU" },
  ];
  var GENAI_SIGNALS = [
    { id: "rag", re: /\brag\b/i },
    { id: "genai", re: /\bgen-?ai\b|\bgenerative ai\b/i },
    { id: "llm", re: /\bllms?\b/i },
    { id: "evals", re: /\bevals?\b|\bevaluation\b/i },
    { id: "agents", re: /\bagents?\b|\bagentic\b/i },
    { id: "retrieval", re: /\bretrieval\b|\bembeddings?\b/i },
  ];
  var RESPONSE_RATE_COPY =
    "Response rate is replies divided by applications in your tracker. A reply is interview, offer, rejected, a career stage past applied, or a reply you logged. Applications with no apply date still count in the rate, and they sit in a separate undated bucket on the weekly trend.";

  function addDays(day, count) {
    var start = parseDay(day);
    if (start == null || typeof count !== "number") return "";
    var next = new Date(start + count * 86400000);
    var year = next.getUTCFullYear();
    var month = String(next.getUTCMonth() + 1);
    var date = String(next.getUTCDate());
    if (month.length === 1) month = "0" + month;
    if (date.length === 1) date = "0" + date;
    return year + "-" + month + "-" + date;
  }

  function weekdayOf(day) {
    var start = parseDay(day);
    if (start == null) return 0;
    var wd = new Date(start).getUTCDay();
    return wd === 0 ? 7 : wd;
  }

  function weekStartMonday(day) {
    var wd = weekdayOf(day);
    if (!wd) return "";
    return addDays(day, 1 - wd);
  }

  function lastWeeks(today, count) {
    var n = typeof count === "number" && count > 0 ? Math.floor(count) : TREND_WEEKS;
    var start = weekStartMonday(today);
    if (!start) return [];
    var weeks = [];
    for (var i = n - 1; i >= 0; i--) weeks.push(addDays(start, -7 * i));
    return weeks;
  }

  function dayInRange(day, start, end) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ""))) return false;
    return String(day) >= String(start) && String(day) <= String(end);
  }

  function stampDay(value) {
    var text = String(value || "");
    return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : "";
  }

  function jobTextBlob(job) {
    job = isRecord(job) ? job : {};
    return [
      job.title,
      job.summary,
      Array.isArray(job.stack) ? job.stack.join(" ") : "",
      Array.isArray(job.responsibilities) ? job.responsibilities.join(" ") : "",
      Array.isArray(job.fitReasons) ? job.fitReasons.join(" ") : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function genaiSignals(job) {
    var title = String((job && job.title) || "");
    var stack = Array.isArray(job && job.stack) ? job.stack.join(" ") : "";
    var summary = String((job && job.summary) || "");
    var rest = jobTextBlob(job);
    var found = [];
    GENAI_SIGNALS.forEach(function (signal) {
      var where = [];
      if (signal.re.test(title)) where.push("title");
      if (signal.re.test(stack)) where.push("stack");
      if (signal.re.test(summary)) where.push("summary");
      if (!where.length && signal.re.test(rest)) where.push("card");
      if (where.length) found.push({ id: signal.id, where: where });
    });
    return found;
  }

  function recencyPoints(seenAt, today) {
    var days = daysBetween(seenAt, today);
    if (days == null) return 0;
    if (days <= 7) return 20;
    if (days <= 30) return 12;
    if (days <= 90) return 6;
    return 0;
  }

  function rankScore(job, today) {
    job = isRecord(job) ? job : {};
    var score = 0;
    if (typeof job.fitScore === "number" && job.fitScore === job.fitScore) score += job.fitScore;
    else {
      var letter = priorityLetter(job);
      if (letter === "A") score += 40;
      else if (letter === "B") score += 25;
      else if (letter === "C") score += 10;
    }
    var signals = genaiSignals(job);
    signals.forEach(function (signal) {
      if (signal.where.indexOf("title") !== -1) score += 18;
      else if (signal.where.indexOf("stack") !== -1) score += 12;
      else if (signal.where.indexOf("summary") !== -1) score += 8;
      else score += 4;
    });
    var tier = locationTier(job);
    if (tier === 1) score += 30;
    else if (tier === 2) score += 22;
    else if (tier === 3) score += 8;
    score += recencyPoints(job.seenAt, today);
    var pack = packBucket(job);
    if (pack === "ready") score += 16;
    else if (pack === "draft") score += 6;
    return score;
  }

  function decidedIds(state, bucket) {
    var ids = {};
    (normalizeState(state)[bucket] || []).forEach(function (item) {
      if (item && item.id != null) ids[String(item.id)] = true;
    });
    return ids;
  }

  function shortlistEligible(job, state) {
    if (!isRecord(job) || job.id == null) return false;
    if (isClosed(job) || isSubmittedStatus(job)) return false;
    var key = String(job.id);
    if (decidedIds(state, "applied")[key] || decidedIds(state, "skipped")[key]) return false;
    var pack = typeof job.packStatus === "string" ? job.packStatus.trim().toLowerCase() : "";
    if (pack === "submitted") return false;
    return true;
  }

  function rankJobs(jobs, today) {
    return (jobs || [])
      .map(function (job, index) {
        return { job: job, index: index, score: rankScore(job, today), signals: genaiSignals(job) };
      })
      .sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        var tier = locationTier(a.job) - locationTier(b.job);
        if (tier) return tier;
        return String(a.job.id).localeCompare(String(b.job.id));
      });
  }

  function buildShortlist(jobs, state, today) {
    var normalized = normalizeState(state);
    var savedIds = decidedIds(normalized, "saved");
    var eligible = (jobs || []).filter(function (job) {
      return shortlistEligible(job, normalized);
    });
    var ranked = rankJobs(eligible, today);
    var saved = ranked.filter(function (row) {
      return savedIds[String(row.job.id)];
    });
    var rest = ranked.filter(function (row) {
      return !savedIds[String(row.job.id)] && row.signals.length;
    });
    var out = saved.slice(0, SHORTLIST_MAX);
    var i = 0;
    while (out.length < SHORTLIST_TARGET && i < rest.length) {
      out.push(rest[i]);
      i += 1;
    }
    return out.slice(0, SHORTLIST_MAX).map(function (row, index) {
      return {
        job: row.job,
        score: row.score,
        signals: row.signals,
        saved: !!savedIds[String(row.job.id)],
        rank: index + 1,
      };
    });
  }

  function recordById(list, id) {
    var key = String(id);
    var rows = Array.isArray(list) ? list : [];
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && String(rows[i].id) === key) return rows[i];
    }
    return null;
  }

  function startingResearch(job) {
    job = isRecord(job) ? job : {};
    var bits = [];
    var summary = detailText(job.summary);
    if (summary) bits.push(summary);
    var stack = detailLines(Array.isArray(job.stack) ? job.stack : []);
    if (stack.length) bits.push("Named stack: " + stack.join(", ") + ".");
    var duties = detailLines(job.responsibilities);
    if (!summary && duties.length) bits.push("The posting lists: " + duties.slice(0, 3).join("; ") + ".");
    var reasons = whyItems(job);
    if (!summary && reasons.length) bits.push("Recorded fit notes: " + reasons.slice(0, 2).join("; ") + ".");
    return bits.join(" ");
  }

  var IDEA_SIGNAL = /\b(rag|llms?|evals?|evaluation|agents?|agentic|retrieval|gen-?ai)\b/i;

  function preferredHook(job) {
    job = isRecord(job) ? job : {};
    var pools = [
      { kind: "responsibility", lines: detailLines(job.responsibilities) },
      { kind: "stack", lines: detailLines(Array.isArray(job.stack) ? job.stack : []) },
      { kind: "why", lines: whyItems(job) },
    ];
    var i;
    var j;
    for (i = 0; i < pools.length; i++) {
      for (j = 0; j < pools[i].lines.length; j++) {
        if (IDEA_SIGNAL.test(pools[i].lines[j])) {
          return { text: pools[i].lines[j], kind: pools[i].kind };
        }
      }
    }
    for (i = 0; i < pools.length; i++) {
      if (pools[i].lines[0]) return { text: pools[i].lines[0], kind: pools[i].kind };
    }
    return { text: "", kind: "" };
  }

  function startingIdea(job) {
    var hook = preferredHook(job);
    if (!hook.text) return "I can walk through a small retrieval demo and the evals I would use to check it.";
    var phrase = hook.text.replace(/\.$/, "");
    if (hook.kind === "stack") {
      return "I can walk through a short " + phrase + " example and the evals I would use to check it.";
    }
    return "I can walk through how I would " + phrase.charAt(0).toLowerCase() + phrase.slice(1) + ".";
  }

  function researchFor(job, state) {
    var rec = recordById(normalizeState(state).roleNotes, job && job.id);
    if (rec && shownText(rec.companyResearch)) {
      return { text: shownText(rec.companyResearch), source: "yours", label: "Your note" };
    }
    var feedText = detailText(job && job.companyResearch);
    if (feedText) return { text: feedText, source: "feed", label: "From the feed" };
    return { text: startingResearch(job), source: "starting", label: "Starting point — edit this" };
  }

  function ideaFor(job, state) {
    var rec = recordById(normalizeState(state).roleNotes, job && job.id);
    if (rec && shownText(rec.idea)) {
      return { text: shownText(rec.idea), source: "yours", label: "Your idea" };
    }
    var feedText = detailText(job && job.idea);
    if (feedText) return { text: feedText, source: "feed", label: "From the feed" };
    return { text: startingIdea(job), source: "starting", label: "Starting point — edit this" };
  }

  function setRoleNote(state, jobId, fields, now) {
    if (jobId == null) return normalizeState(state);
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var key = String(jobId);
    var found = false;
    next.roleNotes = next.roleNotes.map(function (item) {
      if (String(item.id) !== key) return item;
      found = true;
      var copy = clone(item);
      if (fields && Object.prototype.hasOwnProperty.call(fields, "companyResearch")) {
        copy.companyResearch = String(fields.companyResearch || "");
      }
      if (fields && Object.prototype.hasOwnProperty.call(fields, "idea")) {
        copy.idea = String(fields.idea || "");
      }
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) {
      next.roleNotes.push({
        id: key,
        companyResearch: fields && fields.companyResearch != null ? String(fields.companyResearch) : "",
        idea: fields && fields.idea != null ? String(fields.idea) : "",
        updatedAt: stamp,
      });
    }
    next.updatedAt = stamp;
    return next;
  }

  function demoOf(state) {
    return normalizeDemo(normalizeState(state).demo);
  }

  function demoReady(state) {
    return !!safeHttpUrl(demoOf(state).url);
  }

  function setDemo(state, fields, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var demo = clone(next.demo);
    if (fields && Object.prototype.hasOwnProperty.call(fields, "url")) demo.url = String(fields.url || "").trim();
    if (fields && Object.prototype.hasOwnProperty.call(fields, "description")) {
      demo.description = String(fields.description || "").trim();
    }
    demo.updatedAt = stamp;
    next.demo = demo;
    next.updatedAt = stamp;
    return next;
  }

  function profileOf(state) {
    return normalizeProfile(normalizeState(state).profile);
  }

  function setProfile(state, fields, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var profile = clone(next.profile);
    if (fields && Object.prototype.hasOwnProperty.call(fields, "about")) {
      profile.about = String(fields.about || "").trim();
    }
    profile.updatedAt = stamp;
    next.profile = profile;
    next.updatedAt = stamp;
    return next;
  }

  function demoPasteLine(job, state) {
    var demo = demoOf(state);
    var url = safeHttpUrl(demo.url);
    if (!url) return "";
    var desc = shownText(demo.description);
    var idea = ideaFor(job, state);
    var line = "I built a short demo";
    if (desc) line += " — " + desc;
    line += ": " + url + ".";
    if (idea.text) line += " " + idea.text;
    return line;
  }

  function isDemoAttached(state, jobId) {
    return !!recordById(normalizeState(state).demoAttached, jobId);
  }

  function attachDemo(state, jobId, now) {
    if (jobId == null) return normalizeState(state);
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var key = String(jobId);
    var found = false;
    next.demoAttached = next.demoAttached.map(function (item) {
      if (String(item.id) !== key) return item;
      found = true;
      var copy = clone(item);
      copy.attachedAt = stamp;
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) next.demoAttached.push({ id: key, attachedAt: stamp, updatedAt: stamp });
    next.updatedAt = stamp;
    return next;
  }

  function makeRecordId(prefix, existing, now) {
    var stamp = lisbonStamp(now || new Date()).replace(/[^0-9]/g, "");
    var base = String(prefix || "id") + "-" + stamp;
    var used = {};
    (existing || []).forEach(function (item) {
      if (item && item.id != null) used[String(item.id)] = true;
    });
    if (!used[base]) return base;
    var n = 2;
    while (used[base + "-" + n]) n += 1;
    return base + "-" + n;
  }

  function firstName(name) {
    var text = shownText(name);
    if (!text) return "there";
    return text.split(/\s+/)[0];
  }

  function homeworkTopic(homework) {
    var text = shownText(homework);
    if (!text) return "";
    text = text.replace(/^(?:they|he|she)\s+(?:posted|wrote|shared|mentioned)\s+(?:a\s+)?(?:note|post|thread)?\s*(?:about|on)\s+/i, "");
    text = text.replace(/[.?!]+$/, "");
    if (text.length > 80) text = text.slice(0, 79).replace(/\s+\S*$/, "");
    return text;
  }

  function outreachDrafts(person, job, demo, profile) {
    person = isRecord(person) ? person : {};
    var greet = firstName(person.name);
    var topic = homeworkTopic(person.homework);
    var roleCompany = shownText(person.roleCompany);
    var roleLine = "";
    if (isRecord(job) && (shownText(job.title) || shownText(job.company))) {
      roleLine = [shownText(job.title), shownText(job.company)].filter(Boolean).join(" at ");
    }
    var demoUrl = demo && safeHttpUrl(demo.url);
    var demoDesc = demo && shownText(demo.description);
    var about = profile && shownText(profile.about);
    var ask = "Hi " + greet + ",";
    if (topic) {
      ask += "\n\nI've been looking into " + topic + " and would value your take.";
      if (roleLine) ask += " I'm looking at " + roleLine + ".";
      ask += " What's the first thing you'd check when working on " + topic + "?";
    } else if (roleLine) {
      ask += "\n\nCould I ask one question about " + roleLine + ": what would you want a new teammate to get right first?";
    } else {
      ask += "\n\nCould I ask one specific question about your work";
      if (roleCompany) ask += " as " + roleCompany;
      ask += "?";
    }
    ask += " Five minutes would be enough.";
    if (demoUrl) {
      ask += "\n\nIf useful, I can share a short demo";
      if (demoDesc) ask += " (" + demoDesc + ")";
      ask += ": " + demoUrl;
    }
    ask += "\n\nThank you.";

    var intro = about || "An AI engineer working on retrieval, evals and agents.";
    if (roleLine) intro += " Currently looking at " + roleLine + ".";
    if (demoUrl) {
      intro += " Demo";
      if (demoDesc) intro += " (" + demoDesc + ")";
      intro += ": " + demoUrl + ".";
    }
    intro += " Happy to intro if useful.";

    var followUp = "Hi " + greet + ", just following up on my note";
    if (roleLine) followUp += " about " + roleLine;
    followUp += ". Still glad to keep it to five minutes if useful.";

    var thankYou = "Hi " + greet + ", thank you for the reply.";
    if (demoUrl) {
      thankYou += " If useful, I can send a short write-up of the demo";
      if (demoDesc) thankYou += " (" + demoDesc + ")";
      thankYou += " in return: " + demoUrl + ".";
    } else {
      thankYou += " If useful, I can send a short note on how I would approach the work in return.";
    }

    return { ask: ask, intro: intro, followUp: followUp, thankYou: thankYou };
  }

  function addOutreach(state, fields, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var id = fields && fields.id ? String(fields.id) : makeRecordId("out", next.outreach, now);
    var person = {
      id: id,
      name: fields && fields.name != null ? String(fields.name).trim() : "",
      roleCompany: fields && fields.roleCompany != null ? String(fields.roleCompany).trim() : "",
      profileUrl: fields && fields.profileUrl != null ? String(fields.profileUrl).trim() : "",
      jobId: fields && fields.jobId ? String(fields.jobId) : "",
      homework: fields && fields.homework != null ? String(fields.homework).trim() : "",
      askDraft: "",
      introDraft: "",
      status: "draft",
      addedAt: stamp,
      updatedAt: stamp,
    };
    next.outreach.push(person);
    next.updatedAt = stamp;
    return { state: next, id: id };
  }

  function updateOutreach(state, id, fields, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var found = false;
    next.outreach = next.outreach.map(function (item) {
      if (String(item.id) !== String(id)) return item;
      found = true;
      var copy = clone(item);
      ["name", "roleCompany", "profileUrl", "jobId", "homework", "askDraft", "introDraft", "followUpDraft", "thankYouDraft"].forEach(function (key) {
        if (fields && Object.prototype.hasOwnProperty.call(fields, key)) copy[key] = String(fields[key] == null ? "" : fields[key]);
      });
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) return normalizeState(state);
    next.updatedAt = stamp;
    return next;
  }

  function fillOutreachDrafts(state, id, jobs, now, force) {
    var next = normalizeState(clone(state));
    var person = recordById(next.outreach, id);
    if (!person) return next;
    var job = recordById(jobs, person.jobId);
    var drafts = outreachDrafts(person, job, next.demo, next.profile);
    var fields = {};
    if (force || !shownText(person.askDraft)) fields.askDraft = drafts.ask;
    if (force || !shownText(person.introDraft)) fields.introDraft = drafts.intro;
    if (force || !shownText(person.followUpDraft)) fields.followUpDraft = drafts.followUp;
    if (force || !shownText(person.thankYouDraft)) fields.thankYouDraft = drafts.thankYou;
    if (!Object.keys(fields).length) return next;
    return updateOutreach(next, id, fields, now);
  }

  function markOutreachSent(state, id, today, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var day = /^\d{4}-\d{2}-\d{2}$/.test(String(today || "")) ? String(today) : stampDay(stamp);
    var found = false;
    next.outreach = next.outreach.map(function (item) {
      if (String(item.id) !== String(id)) return item;
      found = true;
      var copy = clone(item);
      copy.status = copy.status === "replied" || copy.status === "thanked" ? copy.status : "sent";
      copy.sentAt = copy.sentAt || stamp;
      copy.followUpDue = copy.followUpDue || addDays(day, FOLLOW_UP_DAYS);
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) return normalizeState(state);
    next.updatedAt = stamp;
    return next;
  }

  function markOutreachFollowedUp(state, id, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var found = false;
    next.outreach = next.outreach.map(function (item) {
      if (String(item.id) !== String(id)) return item;
      found = true;
      var copy = clone(item);
      copy.followedUpAt = stamp;
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) return normalizeState(state);
    next.updatedAt = stamp;
    return next;
  }

  function markOutreachReplied(state, id, today, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var day = /^\d{4}-\d{2}-\d{2}$/.test(String(today || "")) ? String(today) : stampDay(stamp);
    var found = false;
    next.outreach = next.outreach.map(function (item) {
      if (String(item.id) !== String(id)) return item;
      found = true;
      var copy = clone(item);
      copy.status = copy.status === "thanked" ? "thanked" : "replied";
      copy.repliedAt = copy.repliedAt || stamp;
      copy.thankYouDue = copy.thankYouDue || addDays(day, THANK_YOU_DAYS);
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) return normalizeState(state);
    var replyId = "out:" + String(id);
    if (!recordById(next.replies, replyId)) {
      next.replies.push({ id: replyId, kind: "outreach", targetId: String(id), repliedOn: day, updatedAt: stamp });
    }
    next.updatedAt = stamp;
    return next;
  }

  function markOutreachThanked(state, id, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var found = false;
    next.outreach = next.outreach.map(function (item) {
      if (String(item.id) !== String(id)) return item;
      found = true;
      var copy = clone(item);
      copy.status = "thanked";
      copy.thankedAt = stamp;
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) return normalizeState(state);
    next.updatedAt = stamp;
    return next;
  }

  function removeOutreach(state, id, now) {
    var next = normalizeState(clone(state));
    var before = next.outreach.length;
    next.outreach = withoutId(next.outreach, id);
    if (next.outreach.length === before) return normalizeState(state);
    next.replies = withoutId(next.replies, "out:" + String(id));
    next.updatedAt = lisbonStamp(now || new Date());
    return next;
  }

  function outreachThisWeek(state, today) {
    var start = weekStartMonday(today);
    var end = addDays(start, 6);
    var sent = 0;
    (normalizeState(state).outreach || []).forEach(function (item) {
      var day = stampDay(item.sentAt);
      if (day && dayInRange(day, start, end)) sent += 1;
    });
    return { sent: sent, goal: OUTREACH_GOAL, start: start, end: end };
  }

  function appliedDayOf(record) {
    if (!isRecord(record)) return null;
    if (Object.prototype.hasOwnProperty.call(record, "appliedOn")) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(record.appliedOn || ""))) return String(record.appliedOn);
      return null;
    }
    return stampDay(record.at) || null;
  }

  function careerStageIsReply(stage) {
    var text = String(stage || "")
      .trim()
      .toLowerCase();
    if (!text) return false;
    if (text === "saved" || text === "applied" || text === "wishlist" || text === "sourced" || text === "open") return false;
    return true;
  }

  function applicationHasReply(record, job, state) {
    if (isRecord(record)) {
      var status = String(record.status || "").toLowerCase();
      if (status === "interview" || status === "offer" || status === "rejected") return true;
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(record.repliedOn || ""))) return true;
    }
    var id = record && record.id != null ? String(record.id) : job && job.id != null ? String(job.id) : "";
    if (id && recordById(normalizeState(state).replies, "app:" + id)) return true;
    if (job && careerStageIsReply(job.pipelineStage)) return true;
    return false;
  }

  function replyDayOf(record, job, state) {
    if (isRecord(record) && /^\d{4}-\d{2}-\d{2}$/.test(String(record.repliedOn || ""))) return String(record.repliedOn);
    var id = record && record.id != null ? String(record.id) : "";
    var logged = id ? recordById(normalizeState(state).replies, "app:" + id) : null;
    if (logged && /^\d{4}-\d{2}-\d{2}$/.test(String(logged.repliedOn || ""))) return String(logged.repliedOn);
    return "";
  }

  function logApplicationReply(state, jobId, today, now) {
    if (jobId == null) return normalizeState(state);
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var day = /^\d{4}-\d{2}-\d{2}$/.test(String(today || "")) ? String(today) : stampDay(stamp);
    var key = String(jobId);
    var found = false;
    next.applied = next.applied.map(function (item) {
      if (String(item.id) !== key) return item;
      found = true;
      var copy = clone(item);
      copy.repliedOn = day;
      copy.updatedAt = stamp;
      return copy;
    });
    if (!found) return normalizeState(state);
    var replyId = "app:" + key;
    var replyFound = false;
    next.replies = next.replies.map(function (item) {
      if (String(item.id) !== replyId) return item;
      replyFound = true;
      var copy = clone(item);
      copy.repliedOn = day;
      copy.updatedAt = stamp;
      return copy;
    });
    if (!replyFound) {
      next.replies.push({ id: replyId, kind: "application", targetId: key, repliedOn: day, updatedAt: stamp });
    }
    next.updatedAt = stamp;
    return next;
  }

  function responseRate(jobs, state) {
    var normalized = normalizeState(state);
    var index = indexJobs(jobs);
    var applications = 0;
    var replies = 0;
    var undated = 0;
    (normalized.applied || []).forEach(function (record) {
      if (!record || record.id == null) return;
      applications += 1;
      if (!appliedDayOf(record)) undated += 1;
      if (applicationHasReply(record, index[String(record.id)], normalized)) replies += 1;
    });
    return {
      applications: applications,
      replies: replies,
      undated: undated,
      rate: applications ? replies / applications : 0,
      label: applications ? Math.round((replies / applications) * 100) + "%" : "—",
      definition: RESPONSE_RATE_COPY,
    };
  }

  function weeklyTrend(jobs, state, today, weeks) {
    var normalized = normalizeState(state);
    var index = indexJobs(jobs);
    var starts = lastWeeks(today, weeks || TREND_WEEKS);
    var undatedApplications = 0;
    var undatedReplies = 0;
    (normalized.applied || []).forEach(function (record) {
      if (!record || record.id == null) return;
      if (!appliedDayOf(record)) undatedApplications += 1;
      if (applicationHasReply(record, index[String(record.id)], normalized) && !replyDayOf(record, index[String(record.id)], normalized)) {
        undatedReplies += 1;
      }
    });
    var rows = starts.map(function (start) {
      var end = addDays(start, 6);
      var applications = 0;
      var outreach = 0;
      var replies = 0;
      (normalized.applied || []).forEach(function (record) {
        var day = appliedDayOf(record);
        if (day && dayInRange(day, start, end)) applications += 1;
        var replyDay = replyDayOf(record, index[String(record.id)], normalized);
        if (replyDay && dayInRange(replyDay, start, end)) replies += 1;
      });
      (normalized.outreach || []).forEach(function (person) {
        var sent = stampDay(person.sentAt);
        if (sent && dayInRange(sent, start, end)) outreach += 1;
        var replied = stampDay(person.repliedAt);
        if (replied && dayInRange(replied, start, end)) replies += 1;
      });
      return {
        start: start,
        end: end,
        label: recordedDate(start) || start,
        applications: applications,
        outreach: outreach,
        replies: replies,
      };
    });
    return { weeks: rows, undatedApplications: undatedApplications, undatedReplies: undatedReplies };
  }

  function outreachResponseRate(state) {
    var sent = 0;
    var replies = 0;
    (normalizeState(state).outreach || []).forEach(function (person) {
      if (!person || !person.sentAt) return;
      sent += 1;
      if (person.repliedAt || person.status === "replied" || person.status === "thanked") replies += 1;
    });
    return {
      sent: sent,
      replies: replies,
      rate: sent ? replies / sent : 0,
      label: sent ? Math.round((replies / sent) * 100) + "%" : "—",
      definition: "Outreach response rate is replies divided by outreach notes marked sent.",
    };
  }

  function dueReminders(state, jobs, today) {
    var normalized = normalizeState(state);
    var out = [];
    (normalized.outreach || []).forEach(function (person) {
      if (!person || person.id == null) return;
      if (
        person.sentAt &&
        person.followUpDue &&
        !person.followedUpAt &&
        !person.repliedAt &&
        person.status !== "replied" &&
        person.status !== "thanked" &&
        String(person.followUpDue) <= String(today)
      ) {
        out.push({
          id: "follow:" + person.id,
          kind: "follow-up",
          targetId: String(person.id),
          due: person.followUpDue,
          title: shownText(person.name) || "Outreach",
          detail: "Follow up about a week after the note you sent",
        });
      }
      if (person.repliedAt && person.thankYouDue && !person.thankedAt && String(person.thankYouDue) <= String(today)) {
        out.push({
          id: "thanks:" + person.id,
          kind: "thank-you",
          targetId: String(person.id),
          due: person.thankYouDue,
          title: shownText(person.name) || "Outreach",
          detail: "Send a thank-you and offer something back",
        });
      }
    });
    appliedRoles(jobs, normalized, today).forEach(function (row) {
      if (!row.followUpDue) return;
      if (row.overdue || row.followUpDue === today) {
        out.push({
          id: "job:" + row.job.id,
          kind: "application",
          targetId: String(row.job.id),
          due: row.followUpDue,
          title: shownText(row.job.title) || "Role",
          detail: shownText(row.job.company) || "Application follow-up",
        });
      }
    });
    out.sort(function (a, b) {
      if (a.due !== b.due) return a.due < b.due ? -1 : 1;
      return String(a.id).localeCompare(String(b.id));
    });
    return out;
  }

  function weekdayMeta(id) {
    for (var i = 0; i < WEEKDAYS.length; i++) {
      if (WEEKDAYS[i].id === id) return WEEKDAYS[i];
    }
    return null;
  }

  function parseHm(value) {
    var match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ""));
    if (!match) return null;
    return { hour: +match[1], minute: +match[2], text: match[1] + ":" + match[2] };
  }

  function weeklyBlockReady(block) {
    var next = normalizeWeeklyBlock(block);
    return !!(next.weekday && parseHm(next.startTime) && next.durationMin);
  }

  function setWeeklyBlock(state, fields, now) {
    var next = normalizeState(clone(state));
    var stamp = lisbonStamp(now || new Date());
    var block = clone(next.weeklyBlock);
    if (fields && Object.prototype.hasOwnProperty.call(fields, "weekday")) {
      var weekday = Number(fields.weekday);
      block.weekday = weekday >= 1 && weekday <= 7 && weekday === Math.floor(weekday) ? weekday : null;
    }
    if (fields && Object.prototype.hasOwnProperty.call(fields, "startTime")) {
      block.startTime = parseHm(fields.startTime) ? String(fields.startTime) : "";
    }
    if (fields && Object.prototype.hasOwnProperty.call(fields, "durationMin")) {
      var duration = Number(fields.durationMin);
      block.durationMin = duration > 0 && duration === Math.floor(duration) ? duration : null;
    }
    block.updatedAt = stamp;
    next.weeklyBlock = block;
    next.updatedAt = stamp;
    return next;
  }

  function lisbonMinutes(date) {
    var parts = lisbonParts(date || new Date());
    return +parts.hour * 60 + +parts.minute;
  }

  function nextWeeklyBlock(block, now) {
    var ready = normalizeWeeklyBlock(block);
    if (!weeklyBlockReady(ready)) return null;
    var when = now || new Date();
    var today = lisbonDay(when);
    var currentWd = weekdayOf(today);
    var hm = parseHm(ready.startTime);
    var delta = (ready.weekday - currentWd + 7) % 7;
    if (delta === 0) {
      var nowMin = lisbonMinutes(when);
      var startMin = hm.hour * 60 + hm.minute;
      if (nowMin >= startMin + ready.durationMin) delta = 7;
    }
    var day = addDays(today, delta);
    var meta = weekdayMeta(ready.weekday);
    return {
      day: day,
      weekday: ready.weekday,
      weekdayLabel: meta ? meta.label : "",
      startTime: hm.text,
      durationMin: ready.durationMin,
      label:
        (meta ? meta.label : "Weekly") +
        " " +
        (recordedDate(day) || day) +
        " · " +
        hm.text +
        " · " +
        ready.durationMin +
        " min · Europe/Lisbon",
    };
  }

  function stampInWeek(stamp, today) {
    var day = stampDay(stamp);
    if (!day) return false;
    var start = weekStartMonday(today);
    return dayInRange(day, start, addDays(start, 6));
  }

  function sessionChecklist(state, jobs, today) {
    var normalized = normalizeState(state);
    var shortlist = buildShortlist(jobs, normalized, today);
    var outreach = outreachThisWeek(normalized, today);
    var demoSet = demoReady(normalized);
    var reviewed = 0;
    ["saved", "skipped", "applied"].forEach(function (bucket) {
      (normalized[bucket] || []).forEach(function (item) {
        if (stampInWeek(item.updatedAt || item.savedAt || item.skippedAt || item.at, today)) reviewed += 1;
      });
    });
    (normalized.roleNotes || []).forEach(function (item) {
      if (stampInWeek(item.updatedAt, today)) reviewed += 1;
    });
    var appliedThisWeek = 0;
    (normalized.applied || []).forEach(function (item) {
      var day = appliedDayOf(item) || stampDay(item.at);
      if (day && stampInWeek(day, today)) appliedThisWeek += 1;
    });
    var attachedThisWeek = 0;
    (normalized.demoAttached || []).forEach(function (item) {
      if (stampInWeek(item.attachedAt || item.updatedAt, today)) attachedThisWeek += 1;
    });
    return [
      {
        id: "review",
        label: "Review the shortlist",
        done: reviewed > 0,
        detail: reviewed
          ? reviewed + " shortlist actions this week"
          : shortlist.length
            ? shortlist.length + " roles ready"
            : "No open GenAI roles on the shortlist",
      },
      {
        id: "apply",
        label: "Apply to the chosen few with the demo",
        done: appliedThisWeek > 0 && attachedThisWeek > 0,
        detail: !demoSet
          ? "Add your RAG demo link first"
          : appliedThisWeek + " applied · " + attachedThisWeek + " demo attached this week",
      },
      {
        id: "outreach",
        label: "Do the 3 outreach notes",
        done: outreach.sent >= OUTREACH_GOAL,
        detail: outreach.sent + " of " + OUTREACH_GOAL + " sent this week",
      },
    ];
  }

  function icsEscape(text) {
    return String(text || "")
      .replace(/\\/g, "\\\\")
      .replace(/\n/g, "\\n")
      .replace(/,/g, "\\,")
      .replace(/;/g, "\\;");
  }

  function weeklyBlockIcs(block, now) {
    var next = nextWeeklyBlock(block, now);
    if (!next) return "";
    var meta = weekdayMeta(next.weekday);
    var hm = parseHm(next.startTime);
    var endMin = hm.hour * 60 + hm.minute + next.durationMin;
    var endHour = Math.floor(endMin / 60) % 24;
    var endMinute = endMin % 60;
    function pad(n) {
      return (n < 10 ? "0" : "") + n;
    }
    var dayStamp = next.day.replace(/-/g, "");
    var startStamp = dayStamp + "T" + pad(hm.hour) + pad(hm.minute) + "00";
    var endStamp = dayStamp + "T" + pad(endHour) + pad(endMinute) + "00";
    var utc = now || new Date();
    var stamp =
      utc.getUTCFullYear() +
      ("0" + (utc.getUTCMonth() + 1)).slice(-2) +
      ("0" + utc.getUTCDate()).slice(-2) +
      "T" +
      ("0" + utc.getUTCHours()).slice(-2) +
      ("0" + utc.getUTCMinutes()).slice(-2) +
      ("0" + utc.getUTCSeconds()).slice(-2) +
      "Z";
    return [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//jobs-swipe//weekly-block//EN",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      "UID:jobs-swipe-weekly-block@local",
      "DTSTAMP:" + stamp,
      "DTSTART;TZID=Europe/Lisbon:" + startStamp,
      "DTEND;TZID=Europe/Lisbon:" + endStamp,
      "RRULE:FREQ=WEEKLY;BYDAY=" + (meta ? meta.ics : "MO"),
      "SUMMARY:" + icsEscape("Weekly job-hunt block"),
      "DESCRIPTION:" + icsEscape("Review the shortlist, apply to the chosen few with the demo, and send 3 outreach notes."),
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ].join("\r\n");
  }

  return {
    UNRECORDED: UNRECORDED,
    STATUSES: STATUSES,
    GOAL_DEFAULT: GOAL_DEFAULT,
    emptyState: emptyState,
    lisbonDay: lisbonDay,
    lisbonStamp: lisbonStamp,
    lisbonOffset: lisbonOffset,
    daysBetween: daysBetween,
    ageLabel: ageLabel,
    merge3: merge3,
    normalizeState: normalizeState,
    mergeState: mergeState,
    matchesFilters: matchesFilters,
    facetOptions: facetOptions,
    locationTier: locationTier,
    locationTierLabel: locationTierLabel,
    priorityLetter: priorityLetter,
    isClosed: isClosed,
    isApproved: isApproved,
    decisionOf: decisionOf,
    packBucket: packBucket,
    PACK_FILTERS: PACK_FILTERS,
    CLOSED_FILTERS: CLOSED_FILTERS,
    deckJobs: deckJobs,
    jobsByIds: jobsByIds,
    decide: decide,
    setAppliedStatus: setAppliedStatus,
    removeDecision: removeDecision,
    resetSkipped: resetSkipped,
    todayCount: todayCount,
    goalOf: goalOf,
    goalRing: goalRing,
    goalRingDash: goalRingDash,
    shouldGate: shouldGate,
    dismissGate: dismissGate,
    packLinksHtml: packLinksHtml,
    packActionsHtml: packActionsHtml,
    confirmationFor: confirmationFor,
    mutationConfirmationFor: mutationConfirmationFor,
    commitPackDecision: commitPackDecision,
    commitMutation: commitMutation,
    pendingSyncSummary: pendingSyncSummary,
    markSubmitted: markSubmitted,
    followUpDue: followUpDue,
    isFollowUpOverdue: isFollowUpOverdue,
    followUpStatus: followUpStatus,
    deadlineStatus: deadlineStatus,
    nextStepFor: nextStepFor,
    followUpHtml: followUpHtml,
    appliedRoles: appliedRoles,
    appliedViewHtml: appliedViewHtml,
    searchAndFilterJobs: searchAndFilterJobs,
    summaryStats: summaryStats,
    safeHttpUrl: safeHttpUrl,
    salaryText: salaryText,
    shownText: shownText,
    fitSummary: fitSummary,
    whereLine: whereLine,
    sourceLabel: sourceLabel,
    detailFields: detailFields,
    cardModel: cardModel,
    detailsHtml: detailsHtml,
    detailsApplyHtml: detailsApplyHtml,
    validateFeed: validateFeed,
    clone: clone,
    SHORTLIST_TARGET: SHORTLIST_TARGET,
    SHORTLIST_MAX: SHORTLIST_MAX,
    OUTREACH_GOAL: OUTREACH_GOAL,
    TREND_WEEKS: TREND_WEEKS,
    WEEKDAYS: WEEKDAYS,
    RESPONSE_RATE_COPY: RESPONSE_RATE_COPY,
    addDays: addDays,
    weekdayOf: weekdayOf,
    weekStartMonday: weekStartMonday,
    lastWeeks: lastWeeks,
    genaiSignals: genaiSignals,
    rankScore: rankScore,
    shortlistEligible: shortlistEligible,
    buildShortlist: buildShortlist,
    startingResearch: startingResearch,
    startingIdea: startingIdea,
    researchFor: researchFor,
    ideaFor: ideaFor,
    setRoleNote: setRoleNote,
    demoOf: demoOf,
    demoReady: demoReady,
    setDemo: setDemo,
    profileOf: profileOf,
    setProfile: setProfile,
    demoPasteLine: demoPasteLine,
    isDemoAttached: isDemoAttached,
    attachDemo: attachDemo,
    outreachDrafts: outreachDrafts,
    addOutreach: addOutreach,
    updateOutreach: updateOutreach,
    fillOutreachDrafts: fillOutreachDrafts,
    markOutreachSent: markOutreachSent,
    markOutreachFollowedUp: markOutreachFollowedUp,
    markOutreachReplied: markOutreachReplied,
    markOutreachThanked: markOutreachThanked,
    removeOutreach: removeOutreach,
    outreachThisWeek: outreachThisWeek,
    appliedDayOf: appliedDayOf,
    replyDayOf: replyDayOf,
    careerStageIsReply: careerStageIsReply,
    applicationHasReply: applicationHasReply,
    logApplicationReply: logApplicationReply,
    responseRate: responseRate,
    outreachResponseRate: outreachResponseRate,
    weeklyTrend: weeklyTrend,
    dueReminders: dueReminders,
    weeklyBlockReady: weeklyBlockReady,
    setWeeklyBlock: setWeeklyBlock,
    nextWeeklyBlock: nextWeeklyBlock,
    sessionChecklist: sessionChecklist,
    weeklyBlockIcs: weeklyBlockIcs,
  };
});
