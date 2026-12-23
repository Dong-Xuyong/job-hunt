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
    ["saved", "applied", "skipped", "approved"].forEach(function (key) {
      state[key] = Array.isArray(value[key]) ? value[key].filter(isRecord) : [];
    });
    state.days = isRecord(value.days) ? value.days : {};
    state.reviewMore = isRecord(value.reviewMore) ? value.reviewMore : {};
    state.updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;
    state.app = "jobs-swipe";
    state.schemaVersion = 1;
    return state;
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
    var changes = saved + applied + skipped + approved;
    var dirty = changes > 0 || !sameJson(stateBodyForDiff(b), stateBodyForDiff(s));
    var parts = [];
    if (saved) parts.push(saved + " saved");
    if (applied) parts.push(applied + " applied");
    if (approved) parts.push(approved + " approved");
    if (skipped) parts.push(skipped + " skipped");
    var label = parts.length ? parts.join(", ") : dirty ? "tracker metadata" : "up to date";
    return {
      dirty: dirty,
      changes: changes || (dirty ? 1 : 0),
      saved: saved,
      applied: applied,
      skipped: skipped,
      approved: approved,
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
          var foot =
            statusSelect || openLink
              ? '<div class="applied-card-foot">' + statusSelect + openLink + "</div>"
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
    });
    return errors;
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
  };
});
