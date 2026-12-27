/**
 * Jobs — weekly GenAI shortlist, swipe deck, outreach drafts, and application tracking.
 * Reads swipe/data/latest.json, and, when the shared GitHub token is already in this browser,
 * loads the private feed and syncs state with Dong-Xuyong/progress-sync via dong-ui/gh-sync.js.
 * External writes and destructive actions require explicit user confirmation first.
 * Drafts only: this app never sends email, messages, or applications.
 */
(function () {
  "use strict";

  var SJ = window.SwipeJobs;
  var FEED_URL = "data/latest.json";
  var LOCAL_KEY = "jobs-swipe-state-v1";
  var BASE_KEY = "jobs-swipe-base-v1";
  var STATE_PATH = "jobs-swipe/state";
  var FEED_PATH = "jobs-swipe/latest";
  var SWIPE_PX = 72;
  var MAX_UNDO = 12;
  var VIEWS = ["home", "deck", "list", "outreach", "track"];

  var feed = null;
  var state = SJ.emptyState();
  var base = null;
  var filters = {
    stack: "any",
    size: "any",
    growth: "any",
    packStatus: "all",
    closed: "open",
    bucket: "all",
    sort: "recommended",
    query: "",
  };
  var view = "home";
  var pending = null;
  var salaryFor = null;
  var detailsFor = null;
  var focusMenu = null;
  var focusDetails = null;
  var focusConfirm = null;
  var syncing = false;
  var syncQueued = false;
  var drag = null;
  var animating = false;
  var browserFullscreen = false;
  var undoStack = [];
  var editingNote = null;
  var expandedShort = null;

  var els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function today() {
    return SJ.lisbonDay(new Date());
  }

  function readJson(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || "null");
    } catch (err) {
      return null;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* private mode or quota: the in-memory copy still works this session */
    }
  }

  function loadLocal() {
    state = SJ.normalizeState(readJson(LOCAL_KEY));
    base = readJson(BASE_KEY);
  }

  function persist() {
    writeJson(LOCAL_KEY, state);
  }

  function setStatus(text) {
    var value = text || "";
    if (els.status) els.status.textContent = value;
    if (els.menuSync) els.menuSync.textContent = value;
  }

  function announce(text) {
    if (els.live) els.live.textContent = text || "";
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function setInert(el, on) {
    if (!el) return;
    try {
      el.inert = !!on;
    } catch (err) {
      /* inert is optional */
    }
  }

  function restore(el, fallback) {
    if (el && el !== document.body && typeof el.focus === "function" && document.contains(el)) el.focus();
    else if (fallback && typeof fallback.focus === "function") fallback.focus();
  }

  function syncInert() {
    var menuOpen = els.menu && !els.menu.hidden;
    var detailsOpen = els.details && !els.details.hidden;
    var confirmOpen = els.confirm && !els.confirm.hidden;
    setInert(els.app, menuOpen || detailsOpen || confirmOpen);
    var panel = els.menu ? els.menu.querySelector(".sheet-panel") : null;
    setInert(panel, !!((menuOpen && detailsOpen) || confirmOpen));
    var detailsPanel = els.details ? els.details.querySelector(".sheet-panel") : null;
    setInert(detailsPanel, !!confirmOpen);
  }

  function feedJobs() {
    return feed && Array.isArray(feed.jobs) ? feed.jobs : [];
  }

  function currentStats() {
    return SJ.summaryStats(feedJobs(), state, today(), SJ.goalOf(feed));
  }

  function hasAdvancedFilters() {
    return filters.stack !== "any" || filters.size !== "any" || filters.growth !== "any";
  }

  function hasAnyActiveFilter() {
    return (
      hasAdvancedFilters() ||
      filters.packStatus !== "all" ||
      filters.closed !== "open" ||
      filters.bucket !== "all" ||
      !!filters.query
    );
  }

  function paintFullscreenButton() {
    var on = document.documentElement.classList.contains("jobs-fullscreen");
    if (!els.fullscreen) return;
    var label = on ? "Exit full screen" : "Full screen";
    els.fullscreen.setAttribute("aria-pressed", on ? "true" : "false");
    els.fullscreen.setAttribute("aria-label", label);
    var labelEl = els.fullscreen.querySelector(".fs-label");
    if (labelEl) labelEl.textContent = label;
  }

  function fullscreenNode() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function requestBrowserFullscreen() {
    var el = document.documentElement;
    if (!el || fullscreenNode()) return;
    var req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (typeof req !== "function") return;
    try {
      var pendingReq = req.call(el);
      if (pendingReq && typeof pendingReq.catch === "function") pendingReq.catch(function () {});
    } catch (err) {
      /* iOS and other browsers without the Fullscreen API */
    }
  }

  function exitBrowserFullscreen() {
    if (!fullscreenNode()) return;
    var exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (typeof exit !== "function") return;
    try {
      var pendingExit = exit.call(document);
      if (pendingExit && typeof pendingExit.catch === "function") pendingExit.catch(function () {});
    } catch (err) {
      /* already left fullscreen */
    }
  }

  function setFullscreen(on) {
    var next = !!on;
    if (next) {
      closeMenu({ silent: true });
      closeDetails({ silent: true });
    }
    document.documentElement.classList.toggle("jobs-fullscreen", next);
    if (next) requestBrowserFullscreen();
    else exitBrowserFullscreen();
    paintFullscreenButton();
    if (next && els.fullscreen) els.fullscreen.focus();
  }

  function onFullscreenChange() {
    var active = fullscreenNode();
    if (active) {
      browserFullscreen = true;
      if (!document.documentElement.classList.contains("jobs-fullscreen")) {
        document.documentElement.classList.add("jobs-fullscreen");
        paintFullscreenButton();
      }
      return;
    }
    if (!browserFullscreen) return;
    browserFullscreen = false;
    if (!document.documentElement.classList.contains("jobs-fullscreen")) return;
    document.documentElement.classList.remove("jobs-fullscreen");
    paintFullscreenButton();
  }

  function chipRow(facet, label) {
    var options = SJ.facetOptions(feedJobs(), facet).filter(function (option) {
      if (option.id === "any") return true;
      return !!SJ.shownText(option.label);
    });
    if (options.length <= 1) return "";
    var buttons = options
      .map(function (option) {
        var pressed = filters[facet] === option.id;
        return (
          '<button type="button" class="chip' +
          (pressed ? " is-on" : "") +
          '" data-facet="' +
          escapeHtml(facet) +
          '" data-value="' +
          escapeHtml(option.id) +
          '" aria-pressed="' +
          (pressed ? "true" : "false") +
          '">' +
          escapeHtml(option.label) +
          "</button>"
        );
      })
      .join("");
    return (
      '<div class="chip-group"><span class="chip-label">' +
      escapeHtml(label) +
      '</span><div class="chip-scroller" role="group" aria-label="' +
      escapeHtml(label) +
      '">' +
      buttons +
      "</div></div>"
    );
  }

  function paintFilters() {
    var html = chipRow("stack", "Stack") + chipRow("size", "Size") + chipRow("growth", "Growth");
    els.filters.innerHTML = html ? "<h3>Filters</h3>" + html : "";
    if (els.menuDot) els.menuDot.hidden = !hasAdvancedFilters();
    if (els.clearFiltersBtn) els.clearFiltersBtn.hidden = !hasAnyActiveFilter();
    if (els.resetSkippedBtn) {
      var skippedCount = (state.skipped || []).length;
      els.resetSkippedBtn.hidden = skippedCount === 0;
      els.resetSkippedBtn.textContent = "Restore skipped (" + skippedCount + ")";
    }
    paintMenuFields();
  }

  function paintMenuFields() {
    var demo = SJ.demoOf(state);
    if (els.demoUrl && document.activeElement !== els.demoUrl) els.demoUrl.value = demo.url || "";
    if (els.demoDesc && document.activeElement !== els.demoDesc) els.demoDesc.value = demo.description || "";
    var block = state.weeklyBlock || {};
    if (els.blockWeekday && document.activeElement !== els.blockWeekday) {
      els.blockWeekday.value = block.weekday ? String(block.weekday) : "";
    }
    if (els.blockTime && document.activeElement !== els.blockTime) els.blockTime.value = block.startTime || "";
    if (els.blockDuration && document.activeElement !== els.blockDuration) {
      els.blockDuration.value = block.durationMin ? String(block.durationMin) : "";
    }
    var profile = SJ.profileOf(state);
    if (els.profileAbout && document.activeElement !== els.profileAbout) els.profileAbout.value = profile.about || "";
  }

  function countForPackFilter(mode) {
    var probe = {
      stack: filters.stack,
      size: filters.size,
      growth: filters.growth,
      closed: filters.closed,
      packStatus: mode,
      bucket: view === "list" ? filters.bucket : "all",
      query: view === "list" ? filters.query : "",
    };
    if (view === "list") return SJ.searchAndFilterJobs(feedJobs(), state, probe, today()).length;
    return SJ.deckJobs(feedJobs(), state, probe).length;
  }

  function paintQuick() {
    if (!els.quick) return;
    var show = view === "deck" || view === "list";
    els.quick.hidden = !show;
    if (!show) return;

    var closedButtons = SJ.CLOSED_FILTERS.map(function (option) {
      var pressed = filters.closed === option.id;
      return (
        '<button type="button" class="chip' +
        (pressed ? " is-on" : "") +
        '" data-facet="closed" data-value="' +
        escapeHtml(option.id) +
        '" aria-pressed="' +
        (pressed ? "true" : "false") +
        '">' +
        escapeHtml(option.label) +
        "</button>"
      );
    }).join("");

    var packButtons = SJ.PACK_FILTERS.map(function (option) {
      var pressed = filters.packStatus === option.id;
      var cnt = option.id === "all" ? null : countForPackFilter(option.id);
      var cntHtml = cnt != null && cnt > 0 ? ' <span class="chip-count">' + cnt + "</span>" : "";
      return (
        '<button type="button" class="chip' +
        (pressed ? " is-on" : "") +
        '" data-facet="packStatus" data-value="' +
        escapeHtml(option.id) +
        '" aria-pressed="' +
        (pressed ? "true" : "false") +
        '">' +
        escapeHtml(option.label) +
        cntHtml +
        "</button>"
      );
    }).join("");

    els.quick.innerHTML =
      '<div class="quick-seg" role="group" aria-label="Role status">' +
      closedButtons +
      '</div><span class="quick-divider" aria-hidden="true"></span><div class="quick-pack-row" role="group" aria-label="Pack status"><span class="quick-label">Pack</span>' +
      packButtons +
      "</div>";
  }

  function paintListToolbar() {
    if (!els.listToolbar) return;
    var show = view === "list";
    els.listToolbar.hidden = !show;
    if (!show) return;
    if (els.listSearch && els.listSearch.value !== filters.query) {
      els.listSearch.value = filters.query;
    }
    if (els.listSort) els.listSort.value = filters.sort;
    var buckets = [
      { id: "all", label: "All" },
      { id: "undecided", label: "New" },
      { id: "saved", label: "Saved" },
      { id: "applied", label: "Applied" },
      { id: "skipped", label: "Skipped" },
    ];
    els.listBuckets.innerHTML = buckets
      .map(function (item) {
        var pressed = filters.bucket === item.id;
        return (
          '<button type="button" class="chip' +
          (pressed ? " is-on" : "") +
          '" data-facet="bucket" data-value="' +
          escapeHtml(item.id) +
          '" aria-pressed="' +
          (pressed ? "true" : "false") +
          '">' +
          escapeHtml(item.label) +
          "</button>"
        );
      })
      .join("");
  }

  function jobById(id) {
    var jobs = feedJobs();
    for (var i = 0; i < jobs.length; i++) {
      if (String(jobs[i].id) === String(id)) return jobs[i];
    }
    return null;
  }

  function appliedRecord(id) {
    var list = state.applied || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].id) === String(id)) return list[i];
    }
    return null;
  }

  function outreachById(id) {
    var list = state.outreach || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].id) === String(id)) return list[i];
    }
    return null;
  }

  function salaryHtml(job) {
    var open = salaryFor === job.id && !!SJ.salaryText(job);
    if (open) {
      return (
        '<button type="button" class="salary is-open" data-salary aria-expanded="true">💰 ' +
        escapeHtml(SJ.salaryText(job)) +
        "</button>"
      );
    }
    return '<button type="button" class="salary" data-salary aria-expanded="false">💰 Salary · tap to show</button>';
  }

  function bulletBlock(title, items, klass) {
    if (!items || !items.length) return "";
    return (
      '<section class="fit-block ' +
      klass +
      '"><h3>' +
      title +
      "</h3><ul>" +
      items
        .map(function (item) {
          return "<li>" + escapeHtml(item) + "</li>";
        })
        .join("") +
      "</ul></section>"
    );
  }

  function nextStepHtml(step) {
    if (!step || !step.label) return "";
    return (
      '<div class="next-step-bar is-' +
      escapeHtml(step.tone || "muted") +
      '"><strong>' +
      escapeHtml(step.label) +
      "</strong>" +
      (step.detail ? "<span>" + escapeHtml(step.detail) + "</span>" : "") +
      "</div>"
    );
  }

  function cardHtml(job, queueLength) {
    var card = SJ.cardModel(job);
    var step = SJ.nextStepFor(job, state, today());
    var badge = "";
    if (card.badge) {
      var bar = "";
      if (typeof card.score === "number") {
        var width = Math.max(0, Math.min(100, card.score));
        bar =
          '<span class="fit-bar" role="img" aria-label="Fit ' +
          escapeHtml(String(width)) +
          ' out of 100"><span style="width:' +
          width +
          '%"></span></span>';
      }
      var badgeText = typeof card.score === "number" ? card.badge + "%" : "Priority " + card.badge;
      badge =
        '<div class="fit-mark"><span class="fit-badge">🎯 ' +
        escapeHtml(badgeText) +
        "</span>" +
        bar +
        "</div>";
    }
    var kickerPills = '<span class="tier-pill">' + escapeHtml(card.tierLabel) + "</span>";
    if (card.closed) kickerPills += '<span class="closed-badge">Closed</span>';
    if (card.packLabel && card.packStatus !== "none") {
      kickerPills += '<span class="step-pill is-accent">Pack: ' + escapeHtml(card.packLabel) + "</span>";
    }
    var kicker =
      '<div class="role-kicker"><div class="role-kicker-pills">' +
      kickerPills +
      "</div><span>1 of " +
      escapeHtml(String(queueLength)) +
      "</span></div>";

    var facts = "";
    if (card.company) facts += "<li>" + escapeHtml(card.company) + "</li>";
    if (card.where) facts += "<li>" + escapeHtml(card.where) + "</li>";
    if (card.seniority) facts += "<li>" + escapeHtml(card.seniority) + "</li>";
    if (card.salary) facts += '<li class="fact-salary-item">' + salaryHtml(job) + "</li>";
    if (card.date) facts += "<li>" + escapeHtml(card.date) + "</li>";
    if (card.source) facts += "<li>" + escapeHtml(card.source) + "</li>";

    var chips = "";
    if (card.chips.length) {
      chips =
        '<ul class="stack" aria-label="Skills">' +
        card.chips
          .map(function (chip) {
            return '<li class="' + (chip.profile ? "is-profile" : "") + '">' + escapeHtml(chip.label) + "</li>";
          })
          .join("") +
        "</ul>";
    }

    var packLinks = SJ.packLinksHtml(job);
    var packActions = SJ.packActionsHtml(job);
    var postLink = card.url
      ? '<a class="card-ext-link" href="' +
        escapeHtml(card.url) +
        '" target="_blank" rel="noopener noreferrer">Posting ↗</a>'
      : "";

    return (
      '<article class="role ui-card dx-card" data-id="' +
      escapeHtml(job.id) +
      '">' +
      '<span class="swipe-stamp swipe-stamp--save" aria-hidden="true">Shortlist</span>' +
      '<span class="swipe-stamp swipe-stamp--skip" aria-hidden="true">Skip</span>' +
      '<span class="swipe-stamp swipe-stamp--applied" aria-hidden="true">Applied</span>' +
      kicker +
      '<div class="role-head"><h2>' +
      escapeHtml(card.title || job.title || "") +
      "</h2>" +
      badge +
      "</div>" +
      (facts ? '<ul class="facts">' + facts + "</ul>" : "") +
      nextStepHtml(step) +
      (card.summary ? '<p class="fit-note">' + escapeHtml(card.summary) + "</p>" : "") +
      chips +
      bulletBlock("✅ Why it fits you", card.why, "is-why") +
      bulletBlock("⚠️ Gaps", card.gaps, "is-gaps") +
      packLinks +
      packActions +
      '<div class="card-foot-links">' +
      '<button type="button" class="details-btn" data-details>Full details</button>' +
      postLink +
      "</div>" +
      "</article>"
    );
  }

  function statusHtml(job, record) {
    if (!record || !record.status) return "";
    var when = SJ.shownText(record.appliedOn);
    var meta = when
      ? '<p class="applied-meta">Applied ' + escapeHtml(when) + "</p>"
      : '<p class="applied-meta">Apply date missing</p>';
    var reply = SJ.applicationHasReply(record, job, state)
      ? '<p class="applied-meta">Reply logged</p>'
      : '<button type="button" class="row-btn" data-log-reply="' + escapeHtml(job.id) + '">Log reply</button>';
    return (
      meta +
      '<label class="status-field">Status<select data-status="' +
      escapeHtml(job.id) +
      '">' +
      SJ.STATUSES.map(function (name) {
        return (
          '<option value="' +
          name +
          '"' +
          (record.status === name ? " selected" : "") +
          ">" +
          name +
          "</option>"
        );
      }).join("") +
      "</select></label>" +
      reply
    );
  }

  function listHtml(rows, withStatus) {
    if (!rows.length) return '<p class="list-empty">None yet.</p>';
    return rows
      .map(function (row) {
        var where = SJ.whereLine(row.job);
        var meta = SJ.shownText(row.job.company);
        if (where) meta = meta ? meta + " · " + where : where;
        return (
          '<div class="list-item"><button type="button" class="list-open" data-open="' +
          escapeHtml(row.job.id) +
          '"><strong>' +
          escapeHtml(SJ.shownText(row.job.title) || row.job.title || "") +
          "</strong>" +
          (meta ? "<span>" + escapeHtml(meta) + "</span>" : "") +
          "</button>" +
          (withStatus ? SJ.followUpHtml(row.job, today()) : "") +
          (withStatus ? statusHtml(row.job, row.record) : "") +
          "</div>"
        );
      })
      .join("");
  }

  function paintLists() {
    var saved = SJ.jobsByIds(feedJobs(), state.saved).filter(function (row) {
      return SJ.matchesFilters(row.job, filters);
    });
    var applied = SJ.jobsByIds(feedJobs(), state.applied).filter(function (row) {
      return SJ.matchesFilters(row.job, filters);
    });
    els.savedList.innerHTML = listHtml(saved, false);
    els.appliedList.innerHTML = listHtml(applied, true);
  }

  function roleRowHtml(job, decision, opts) {
    opts = opts || {};
    var card = SJ.cardModel(job);
    var step = SJ.nextStepFor(job, state, today());
    var meta = card.company;
    if (card.where) meta = meta ? meta + " · " + card.where : card.where;
    var badge =
      typeof card.score === "number"
        ? '<span class="mini-fit">' + escapeHtml(String(card.score)) + "%</span>"
        : card.priority
          ? '<span class="mini-fit">P' + escapeHtml(card.priority) + "</span>"
          : "";
    var pills = '<span class="tier-pill">' + escapeHtml(card.tierLabel) + "</span>";
    if (card.closed) pills += '<span class="closed-badge">Closed</span>';
    if (decision && decision !== "undecided") {
      pills += '<span class="state-pill is-' + escapeHtml(decision) + '">' + escapeHtml(decision) + "</span>";
    }
    pills += '<span class="step-pill is-' + escapeHtml(step.tone) + '">' + escapeHtml(step.label) + "</span>";

    var actions =
      '<button type="button" class="row-btn" data-open="' + escapeHtml(job.id) + '">Details</button>';
    if (decision === "undecided" || decision === "skipped") {
      actions +=
        '<button type="button" class="row-btn is-primary" data-quick-save="' +
        escapeHtml(job.id) +
        '">Shortlist</button>';
    }
    if (opts.allowRemoveSaved && decision === "saved") {
      actions +=
        '<button type="button" class="row-btn is-danger" data-remove-saved="' +
        escapeHtml(job.id) +
        '">Remove</button>';
    }
    if (card.url) {
      actions +=
        '<a class="row-btn" href="' +
        escapeHtml(card.url) +
        '" target="_blank" rel="noopener noreferrer">Posting ↗</a>';
    }

    return (
      '<article class="role-row" data-id="' +
      escapeHtml(job.id) +
      '"><div class="role-row-top"><button type="button" class="role-row-main" data-open="' +
      escapeHtml(job.id) +
      '"><strong>' +
      escapeHtml(card.title || job.title || "Role") +
      "</strong>" +
      (meta ? '<span class="role-row-meta">' + escapeHtml(meta) + "</span>" : "") +
      "</button>" +
      badge +
      '</div><div class="role-row-badges">' +
      pills +
      "</div>" +
      SJ.followUpHtml(job, today()) +
      SJ.packLinksHtml(job) +
      SJ.packActionsHtml(job) +
      '<div class="role-row-actions">' +
      actions +
      "</div></article>"
    );
  }

  function clipNote(text, limit) {
    var value = String(text || "");
    if (value.length <= limit) return value;
    return value.slice(0, limit - 1).replace(/\s+\S*$/, "") + "…";
  }

  function noteEditorHtml(job, compact) {
    var research = SJ.researchFor(job, state);
    var idea = SJ.ideaFor(job, state);
    var editing = editingNote === String(job.id);
    var researchText = compact && !editing ? clipNote(research.text, 220) : research.text;
    var ideaText = compact && !editing ? clipNote(idea.text, 180) : idea.text;
    var html =
      '<section class="note-block" data-note-job="' +
      escapeHtml(job.id) +
      '"><div class="note-head"><h3>Company research</h3><span class="note-source">' +
      escapeHtml(research.label) +
      "</span></div>";
    if (editing) {
      html +=
        '<textarea class="field-input note-input" data-research-input="' +
        escapeHtml(job.id) +
        '" rows="4">' +
        escapeHtml(research.text) +
        "</textarea>";
    } else {
      html += '<p class="note-copy">' + escapeHtml(researchText || "No card facts yet.") + "</p>";
    }
    html +=
      '<div class="note-head"><h3>Idea to bring</h3><span class="note-source">' +
      escapeHtml(idea.label) +
      "</span></div>";
    if (editing) {
      html +=
        '<textarea class="field-input note-input" data-idea-input="' +
        escapeHtml(job.id) +
        '" rows="3">' +
        escapeHtml(idea.text) +
        "</textarea>" +
        '<button type="button" class="ui-btn" data-save-note="' +
        escapeHtml(job.id) +
        '">Save note</button>';
    } else {
      html +=
        '<p class="note-copy">' +
        escapeHtml(ideaText) +
        '</p><button type="button" class="ui-btn ui-btn-ghost" data-edit-note="' +
        escapeHtml(job.id) +
        '">Edit research and idea</button>';
    }
    html += "</section>";
    return html;
  }

  function demoAttachHtml(job) {
    var ready = SJ.demoReady(state);
    var attached = SJ.isDemoAttached(state, job.id);
    var html = '<section class="demo-block"><h3>RAG demo</h3>';
    if (!ready) {
      html +=
        '<p class="fine">Add one reusable demo link once. Then you can copy a paste-ready line for this role.</p>' +
        '<button type="button" class="ui-btn" data-open-demo>Add demo link</button>';
    } else {
      var line = SJ.demoPasteLine(job, state);
      html +=
        '<p class="note-copy">' +
        escapeHtml(line) +
        "</p>" +
        '<div class="demo-actions">' +
        '<button type="button" class="ui-btn" data-copy-demo="' +
        escapeHtml(job.id) +
        '">Copy paste line</button>' +
        '<button type="button" class="ui-btn ui-btn-ghost" data-attach-demo="' +
        escapeHtml(job.id) +
        '">' +
        (attached ? "Demo attached" : "Record demo attached") +
        "</button></div>";
      if (attached) html += '<p class="fine">Recorded on this application tracker. Nothing was sent.</p>';
    }
    html += "</section>";
    return html;
  }

  function shortlistCardHtml(row) {
    var job = row.job;
    var card = SJ.cardModel(job);
    var expanded = expandedShort === String(job.id);
    var research = SJ.researchFor(job, state);
    var idea = SJ.ideaFor(job, state);
    var fit =
      typeof job.fitScore === "number" && job.fitScore === job.fitScore
        ? String(job.fitScore) + "%"
        : "";
    var html =
      '<article class="short-card' +
      (expanded ? " is-open" : "") +
      '" data-id="' +
      escapeHtml(job.id) +
      '"><div class="short-card-top"><button type="button" class="role-row-main" data-open="' +
      escapeHtml(job.id) +
      '"><strong>' +
      escapeHtml(card.title || job.title || "Role") +
      "</strong>" +
      (card.company ? '<span class="role-row-meta">' + escapeHtml(card.company) + "</span>" : "") +
      (card.where ? '<span class="role-row-meta">' + escapeHtml(card.where) + "</span>" : "") +
      "</button>" +
      (fit ? '<span class="mini-fit">' + escapeHtml(fit) + "</span>" : "") +
      "</div>";
    if (!expanded) {
      html +=
        '<p class="short-clip">' +
        escapeHtml(clipNote(research.text, 110) || "No card facts yet.") +
        "</p>" +
        '<p class="short-clip">' +
        escapeHtml(clipNote(idea.text, 90)) +
        "</p>";
    } else {
      html += noteEditorHtml(job) + demoAttachHtml(job) + SJ.packLinksHtml(job) + SJ.packActionsHtml(job);
    }
    html +=
      '<div class="role-row-actions"><button type="button" class="row-btn" data-expand-short="' +
      escapeHtml(job.id) +
      '">' +
      (expanded ? "Collapse" : "Expand") +
      '</button><button type="button" class="row-btn" data-open="' +
      escapeHtml(job.id) +
      '">Details</button>';
    if (!row.saved) {
      html +=
        '<button type="button" class="row-btn" data-skip-short="' +
        escapeHtml(job.id) +
        '">Skip</button>';
    }
    if (card.url) {
      html +=
        '<a class="row-btn" href="' +
        escapeHtml(card.url) +
        '" target="_blank" rel="noopener noreferrer">Posting ↗</a>';
    }
    html += "</div></article>";
    return html;
  }

  function paintHome() {
    if (!els.homeView) return;
    var show = view === "home";
    els.homeView.hidden = !show;
    if (!show) return;
    var block = SJ.nextWeeklyBlock(state.weeklyBlock, new Date());
    var checklist = SJ.sessionChecklist(state, feedJobs(), today());
    var reminders = SJ.dueReminders(state, feedJobs(), today());
    var shortlist = SJ.buildShortlist(feedJobs(), state, today());
    var outreach = SJ.outreachThisWeek(state, today());
    var html = "";
    var demo = SJ.demoOf(state);

    html += '<section class="home-card session-strip"><h2>This week</h2>';
    html += '<div class="session-row">';
    if (!block) {
      html +=
        '<p class="home-lead">Choose one weekly block.</p>' +
        '<button type="button" class="ui-btn" data-open-block>Choose block</button>';
    } else {
      html +=
        '<p class="home-lead">' +
        escapeHtml(block.label) +
        "</p>" +
        '<div class="session-actions">' +
        '<button type="button" class="ui-btn ui-btn-ghost" data-open-block>Change block</button>' +
        '<button type="button" class="ui-btn ui-btn-ghost" data-download-ics>.ics</button>' +
        "</div>";
    }
    html += "</div>";
    html += '<ul class="check-list is-compact">';
    checklist.forEach(function (item) {
      html +=
        '<li class="' +
        (item.done ? "is-done" : "") +
        '"><strong>' +
        escapeHtml(item.label) +
        "</strong><span>" +
        escapeHtml(item.detail) +
        "</span></li>";
    });
    html += "</ul>";
    html += '<div class="session-row">';
    if (!SJ.demoReady(state)) {
      html +=
        '<p class="home-lead">Demo link not set.</p>' +
        '<button type="button" class="ui-btn" data-open-demo>Add demo link</button>';
    } else {
      html +=
        '<p class="home-lead">Demo · ' +
        escapeHtml(demo.description || demo.url) +
        "</p>" +
        '<button type="button" class="ui-btn ui-btn-ghost" data-open-demo>Change demo</button>';
    }
    html += "</div>";
    if (reminders.length) {
      html += '<div class="remind-list">';
      reminders.forEach(function (item) {
        html +=
          '<button type="button" class="remind-item" data-remind="' +
          escapeHtml(item.kind) +
          '" data-target="' +
          escapeHtml(item.targetId) +
          '"><strong>' +
          escapeHtml(item.title) +
          "</strong><span>" +
          escapeHtml(item.detail) +
          " · " +
          escapeHtml(item.due) +
          "</span></button>";
      });
      html += "</div>";
    }
    html += "</section>";

    html +=
      '<section class="home-card"><div class="panel-summary"><span>Best-fit shortlist</span><span>' +
      shortlist.length +
      " roles · outreach " +
      outreach.sent +
      "/" +
      outreach.goal +
      "</span></div>";
    if (!shortlist.length) {
      html +=
        '<div class="empty-panel"><p class="list-empty-title">No open GenAI roles to shortlist</p><p class="list-empty">Swipe right on Deck to add a role, or restore skipped roles from the menu.</p></div>';
    } else {
      html += shortlist.map(shortlistCardHtml).join("");
    }
    html += "</section>";
    els.homeView.innerHTML = html;
  }

  function outreachCardHtml(person) {
    var job = person.jobId ? jobById(person.jobId) : null;
    var profile = SJ.safeHttpUrl(person.profileUrl);
    var html =
      '<article class="short-card" data-outreach="' +
      escapeHtml(person.id) +
      '"><div class="short-card-top"><div class="outreach-who"><strong>' +
      escapeHtml(person.name || "Person") +
      "</strong>" +
      (person.roleCompany
        ? '<span class="role-row-meta">' + escapeHtml(person.roleCompany) + "</span>"
        : "") +
      '</div><span class="state-pill is-saved">' +
      escapeHtml(person.status || "draft") +
      "</span></div>";
    if (job) {
      html +=
        '<p class="fine">Linked role: ' +
        escapeHtml((job.title || "") + (job.company ? " · " + job.company : "")) +
        "</p>";
    }
    if (person.homework) html += '<p class="note-copy">' + escapeHtml(person.homework) + "</p>";
    if (profile) {
      html +=
        '<a class="row-btn" href="' +
        escapeHtml(profile) +
        '" target="_blank" rel="noopener noreferrer">Profile ↗</a>';
    }
    html +=
      '<label class="field-label">Five-minute ask</label><textarea class="field-input note-input" data-ask="' +
      escapeHtml(person.id) +
      '" rows="6">' +
      escapeHtml(person.askDraft || "") +
      "</textarea>" +
      '<button type="button" class="ui-btn ui-btn-ghost" data-copy-ask="' +
      escapeHtml(person.id) +
      '">Copy ask</button>' +
      '<label class="field-label">Forwardable intro</label><textarea class="field-input note-input" data-intro="' +
      escapeHtml(person.id) +
      '" rows="4">' +
      escapeHtml(person.introDraft || "") +
      "</textarea>" +
      '<button type="button" class="ui-btn ui-btn-ghost" data-copy-intro="' +
      escapeHtml(person.id) +
      '">Copy intro</button>';
    var followDue =
      person.sentAt &&
      !person.followedUpAt &&
      !person.repliedAt &&
      person.status !== "replied" &&
      person.status !== "thanked";
    var thanksDue = person.repliedAt && !person.thankedAt;
    if (followDue) {
      html +=
        '<label class="field-label">Follow-up draft</label><textarea class="field-input note-input" data-follow="' +
        escapeHtml(person.id) +
        '" rows="3">' +
        escapeHtml(person.followUpDraft || "") +
        "</textarea>" +
        '<button type="button" class="ui-btn ui-btn-ghost" data-copy-follow="' +
        escapeHtml(person.id) +
        '">Copy follow-up</button>';
    }
    if (thanksDue) {
      html +=
        '<label class="field-label">Thank-you draft</label><textarea class="field-input note-input" data-thanks="' +
        escapeHtml(person.id) +
        '" rows="3">' +
        escapeHtml(person.thankYouDraft || "") +
        "</textarea>" +
        '<button type="button" class="ui-btn ui-btn-ghost" data-copy-thanks="' +
        escapeHtml(person.id) +
        '">Copy thank-you</button>';
    }
    html += '<div class="demo-actions">';
    if (person.status === "draft" || !person.sentAt) {
      html +=
        '<button type="button" class="ui-btn" data-mark-sent="' + escapeHtml(person.id) + '">Mark sent</button>';
    }
    if (followDue) {
      html +=
        '<button type="button" class="ui-btn ui-btn-ghost" data-mark-follow="' +
        escapeHtml(person.id) +
        '">Follow-up done</button>';
    }
    if (person.sentAt && person.status !== "replied" && person.status !== "thanked") {
      html +=
        '<button type="button" class="ui-btn ui-btn-ghost" data-mark-replied="' +
        escapeHtml(person.id) +
        '">Log reply</button>';
    }
    if (person.status === "replied") {
      html +=
        '<button type="button" class="ui-btn ui-btn-ghost" data-mark-thanks="' +
        escapeHtml(person.id) +
        '">Thank-you done</button>';
    }
    html +=
      '<button type="button" class="ui-btn ui-btn-ghost" data-refresh-draft="' +
      escapeHtml(person.id) +
      '">Refresh drafts</button>' +
      '<button type="button" class="row-btn is-danger" data-remove-outreach="' +
      escapeHtml(person.id) +
      '">Remove</button></div>';
    if (followDue && person.followUpDue) {
      html += '<p class="fine">Follow-up reminder: ' + escapeHtml(person.followUpDue) + "</p>";
    }
    if (thanksDue && person.thankYouDue) {
      html += '<p class="fine">Thank-you reminder: ' + escapeHtml(person.thankYouDue) + "</p>";
    }
    html += "</article>";
    return html;
  }

  function paintOutreach() {
    if (!els.outreachView) return;
    var show = view === "outreach";
    els.outreachView.hidden = !show;
    if (!show) return;
    var week = SJ.outreachThisWeek(state, today());
    var jobs = SJ.buildShortlist(feedJobs(), state, today());
    var options = '<option value="">No linked role</option>';
    jobs.forEach(function (row) {
      options +=
        '<option value="' +
        escapeHtml(row.job.id) +
        '">' +
        escapeHtml((row.job.title || "Role") + " · " + (row.job.company || "")) +
        "</option>";
    });
    var html =
      '<section class="home-card"><h2>Outreach this week</h2><p class="home-lead">' +
      week.sent +
      " of " +
      week.goal +
      " professionals marked sent. Drafts stay on this phone. Copy only — nothing is sent from here.</p>" +
      (SJ.shownText(SJ.profileOf(state).about)
        ? ""
        : '<p class="fine">Set a short about-me line in the menu so the forwardable intro can describe you.</p>') +
      "</section>" +
      '<section class="home-card"><h2>Add a person</h2>' +
      '<label class="field-label" for="out-name">Name</label><input id="out-name" class="field-input" type="text" autocomplete="off" />' +
      '<label class="field-label" for="out-role">Role / company</label><input id="out-role" class="field-input" type="text" autocomplete="off" />' +
      '<label class="field-label" for="out-url">Profile URL (optional)</label><input id="out-url" class="field-input" type="url" autocomplete="off" />' +
      '<label class="field-label" for="out-job">Linked job (optional)</label><select id="out-job" class="field-input">' +
      options +
      "</select>" +
      '<label class="field-label" for="out-home">Homework note</label><textarea id="out-home" class="field-input note-input" rows="3" placeholder="eval harnesses for retrieval — a topic from their recent note"></textarea>' +
      '<p class="fine">Write the topic, not a full sentence. The ask turns it into one question.</p>' +
      '<button type="button" class="ui-btn" id="btn-add-outreach">Add and draft</button></section>';
    var people = state.outreach || [];
    if (!people.length) {
      html +=
        '<div class="empty-panel"><p class="list-empty-title">No outreach yet</p><p class="list-empty">Add three people this week. Each card gets an editable five-minute ask and a forwardable intro.</p></div>';
    } else {
      html += people
        .slice()
        .reverse()
        .map(outreachCardHtml)
        .join("");
    }
    els.outreachView.innerHTML = html;
  }

  function paintTrack() {
    if (!els.trackView) return;
    var show = view === "track";
    els.trackView.hidden = !show;
    if (!show) return;
    var rate = SJ.responseRate(feedJobs(), state);
    var outRate = SJ.outreachResponseRate(state);
    var trend = SJ.weeklyTrend(feedJobs(), state, today(), 8);
    var html =
      '<section class="home-card track-rates"><div class="rate-pair"><div><h2>Application replies</h2><p class="rate-num">' +
      escapeHtml(rate.label) +
      "</p><p class=\"fine\">" +
      escapeHtml(String(rate.replies)) +
      " / " +
      escapeHtml(String(rate.applications)) +
      (rate.undated ? " · " + rate.undated + " undated" : "") +
      "</p></div><div><h2>Outreach replies</h2><p class=\"rate-num\">" +
      escapeHtml(outRate.label) +
      "</p><p class=\"fine\">" +
      escapeHtml(String(outRate.replies)) +
      " / " +
      escapeHtml(String(outRate.sent)) +
      " sent</p></div></div><p class=\"fine\">" +
      escapeHtml(rate.definition) +
      " " +
      escapeHtml(outRate.definition) +
      "</p></section>";
    html +=
      '<section class="home-card"><h2>Last 8 weeks</h2><div class="trend-head"><span>Week</span><span>Apps</span><span>Reach</span><span>Replies</span></div><div class="trend-list">';
    trend.weeks.forEach(function (week) {
      html +=
        '<div class="trend-row"><span class="trend-label">' +
        escapeHtml(week.label) +
        "</span><span>" +
        escapeHtml(String(week.applications)) +
        "</span><span>" +
        escapeHtml(String(week.outreach)) +
        "</span><span>" +
        escapeHtml(String(week.replies)) +
        "</span></div>";
    });
    html += "</div>";
    if (trend.undatedApplications) {
      html +=
        '<p class="fine">' +
        trend.undatedApplications +
        " applications have no apply date, so they are counted in the rate and listed here instead of a week.</p>";
    }
    if (trend.undatedReplies) {
      html +=
        '<p class="fine">' +
        trend.undatedReplies +
        " inferred replies have no reply date, so they sit in the undated bucket.</p>";
    }
    html += "</section>";
    html += '<section class="home-card"><h2>Applications</h2>' + SJ.appliedViewHtml(feedJobs(), state, today()) + "</section>";
    els.trackView.innerHTML = html;
  }

  function paintListView() {
    if (!els.listView) return;
    var show = view === "list";
    els.listView.hidden = !show;
    if (!show) return;
    var rows = SJ.searchAndFilterJobs(feedJobs(), state, filters, today());
    if (!rows.length) {
      els.listView.innerHTML =
        '<div class="empty-panel"><p class="list-empty-title">No matching roles</p><p class="list-empty">Try clearing the search query or switching Open/Closed or Pack filters.</p></div>';
      return;
    }
    var summary =
      '<div class="panel-summary"><span>' +
      rows.length +
      (rows.length === 1 ? " role" : " roles") +
      "</span><span>Sorted by " +
      escapeHtml(filters.sort) +
      "</span></div>";
    els.listView.innerHTML =
      summary +
      rows
        .map(function (row) {
          return roleRowHtml(row.job, row.decision, { allowRemoveSaved: true });
        })
        .join("");
  }

  function renderDetails(job) {
    var html = SJ.detailsHtml(job);
    if (job) {
      var step = SJ.nextStepFor(job, state, today());
      var insert = nextStepHtml(step) + noteEditorHtml(job) + demoAttachHtml(job);
      var marker = "</header>";
      var at = html.indexOf(marker);
      html = at === -1 ? insert + html : html.slice(0, at + marker.length) + insert + html.slice(at + marker.length);
      var fu = SJ.followUpHtml(job, today());
      if (fu) html += '<section class="detail-section"><h3>Follow-up</h3>' + fu + "</section>";
      var rec = appliedRecord(job.id);
      if (rec) {
        html += statusHtml(job, rec);
      } else {
        var decision = SJ.decisionOf(state, job.id, job);
        if (decision === "undecided" || decision === "skipped") {
          html +=
            '<div class="details-triage-bar">' +
            '<button type="button" class="ui-btn ui-btn-ghost" data-detail-act="skip">Skip role</button>' +
            '<button type="button" class="ui-btn" data-detail-act="save">Save to shortlist</button>' +
            "</div>";
        }
      }
    }
    return html;
  }

  function paintDetails() {
    if (!els.details || els.details.hidden) return;
    var job = jobById(detailsFor);
    if (els.detailsHeadMeta) {
      if (job) {
        var decision = SJ.decisionOf(state, job.id, job);
        var tier = SJ.locationTierLabel(job);
        els.detailsHeadMeta.innerHTML =
          '<span class="tier-pill">' +
          escapeHtml(tier) +
          '</span><span class="state-pill is-' +
          escapeHtml(decision) +
          '">' +
          escapeHtml(decision === "undecided" ? "Open" : decision) +
          "</span>";
      } else {
        els.detailsHeadMeta.innerHTML = "";
      }
    }
    els.detailsBody.innerHTML = renderDetails(job);
    if (els.detailsApply) els.detailsApply.innerHTML = SJ.detailsApplyHtml(job);
  }

  function paintNote() {
    if (!feed || !els.note) return;
    var isPrivate = feed.coverage === "shortlist+career";
    if (els.feedPill) els.feedPill.hidden = !isPrivate;
    if (isPrivate) {
      els.note.textContent = "Private feed loaded (" + feedJobs().length + " roles). Syncs to progress-sync when confirmed.";
      return;
    }
    els.note.textContent =
      "Public shortlist (" + feedJobs().length + " roles). Connect GitHub to load private career roles and sync state.";
  }

  function paintConnect() {
    var connected = window.GhSync && GhSync.hasToken && GhSync.hasToken();
    var diff = SJ.pendingSyncSummary(base, state);
    if (!connected) {
      els.connect.textContent = diff.dirty ? "Connect · " + diff.changes : "Connect";
      els.connect.classList.toggle("is-dirty", diff.dirty);
      return;
    }
    els.connect.textContent = diff.dirty ? "Sync · " + diff.changes : "Synced";
    els.connect.classList.toggle("is-dirty", diff.dirty);
  }

  function paintAttentionBanner() {
    if (!els.attentionBanner) return;
    var reminders = SJ.dueReminders(state, feedJobs(), today());
    var show = view === "home" ? false : reminders.length > 0;
    els.attentionBanner.hidden = !show;
    if (!show) return;
    els.attentionBanner.classList.toggle("is-warn", true);
    els.attentionBanner.innerHTML =
      "<span>" +
      escapeHtml(reminders.length + (reminders.length === 1 ? " reminder due" : " reminders due")) +
      "</span><span>Open Home →</span>";
  }

  function paintPulseRail() {
    if (!els.pulseRail) return;
    var shortlist = SJ.buildShortlist(feedJobs(), state, today());
    var outreach = SJ.outreachThisWeek(state, today());
    var rate = SJ.responseRate(feedJobs(), state);
    var block = SJ.nextWeeklyBlock(state.weeklyBlock, new Date());
    els.pulseRail.innerHTML =
      '<section class="rail-card ui-card"><h3 class="rail-title">This week</h3><div class="kpi-grid">' +
      '<div class="kpi-tile is-accent"><strong>' +
      shortlist.length +
      "</strong><span>Shortlist</span></div>" +
      '<div class="kpi-tile"><strong>' +
      outreach.sent +
      "/" +
      outreach.goal +
      "</strong><span>Outreach sent</span></div>" +
      '<div class="kpi-tile"><strong>' +
      escapeHtml(rate.label) +
      "</strong><span>Response rate</span></div>" +
      '<div class="kpi-tile"><strong>' +
      (block ? escapeHtml(block.startTime) : "—") +
      "</strong><span>" +
      (block ? escapeHtml(block.weekdayLabel) : "Pick a block") +
      "</span></div></div></section>";
  }

  function currentDeck() {
    if (!feed) return [];
    return SJ.deckJobs(feedJobs(), state, filters);
  }

  function paintTabs(stats) {
    var tabs = document.querySelectorAll("[data-tab]");
    Array.prototype.forEach.call(tabs, function (tab) {
      var on = tab.getAttribute("data-tab") === view;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    var week = SJ.outreachThisWeek(state, today());
    if (els.tabOutreachCount) {
      els.tabOutreachCount.hidden = week.sent === 0 && !(state.outreach || []).length;
      els.tabOutreachCount.textContent = String(week.sent) + "/" + String(week.goal);
    }
    if (els.tabAppliedCount) {
      var reminders = SJ.dueReminders(state, feedJobs(), today());
      var countToShow = reminders.length > 0 ? reminders.length : stats.appliedCount;
      els.tabAppliedCount.hidden = countToShow === 0;
      els.tabAppliedCount.textContent = String(countToShow);
      els.tabAppliedCount.classList.toggle("is-urgent", reminders.length > 0);
    }
    if (els.appliedView) els.appliedView.hidden = true;
  }

  function paintDeck() {
    if (view !== "deck") {
      els.deck.hidden = true;
      els.actions.hidden = true;
      if (els.gestureHint) els.gestureHint.hidden = true;
      return;
    }
    els.deck.hidden = false;
    var deck = currentDeck();
    if (!deck.length) {
      var msg =
        filters.closed === "closed"
          ? "No closed roles match these filters."
          : hasAnyActiveFilter()
            ? "No roles left for these filters."
            : "All open roles reviewed. Check Home or Track.";
      els.deck.innerHTML = '<div class="empty-panel ui-card"><p class="empty">' + escapeHtml(msg) + "</p></div>";
      els.actions.hidden = true;
      if (els.gestureHint) els.gestureHint.hidden = true;
      return;
    }
    els.actions.hidden = false;
    if (els.gestureHint) els.gestureHint.hidden = false;
    if (els.undoBtn) els.undoBtn.disabled = undoStack.length === 0;
    var peek = deck.length > 1 ? '<div class="deck-peek" aria-hidden="true"></div>' : "";
    els.deck.innerHTML = peek + cardHtml(deck[0], deck.length);
  }

  function paint() {
    if (!feed) return;
    var stats = currentStats();
    paintFullscreenButton();
    paintConnect();
    paintNote();
    paintAttentionBanner();
    paintFilters();
    paintQuick();
    paintListToolbar();
    paintTabs(stats);
    paintLists();
    paintHome();
    paintListView();
    paintOutreach();
    paintTrack();
    paintDeck();
    paintDetails();
    paintPulseRail();
  }

  function openMenu() {
    focusMenu = document.activeElement;
    els.menu.hidden = false;
    els.menuBtn.setAttribute("aria-expanded", "true");
    syncInert();
    paintFilters();
    paintLists();
    var close = els.menu.querySelector(".sheet-close");
    if (close) close.focus();
  }

  function closeMenu(opts) {
    opts = opts || {};
    var wasOpen = els.menu && !els.menu.hidden;
    if (els.menu) els.menu.hidden = true;
    if (els.menuBtn) els.menuBtn.setAttribute("aria-expanded", "false");
    syncInert();
    if (wasOpen && !opts.silent) restore(focusMenu, els.menuBtn);
    focusMenu = null;
  }

  function openDetails(id, opener) {
    detailsFor = id;
    focusDetails = opener || document.activeElement;
    els.details.hidden = false;
    paintDetails();
    syncInert();
    var close = els.details.querySelector(".sheet-close");
    if (close) close.focus();
  }

  function closeDetails(opts) {
    opts = opts || {};
    var wasOpen = els.details && !els.details.hidden;
    detailsFor = null;
    editingNote = null;
    if (els.details) els.details.hidden = true;
    syncInert();
    if (wasOpen && !opts.silent) restore(focusDetails, els.menuBtn);
    focusDetails = null;
  }

  function pushUndo(jobId, action) {
    undoStack.push({
      previousState: SJ.clone(state),
      jobId: String(jobId),
      action: action,
    });
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  }

  function applyLocalDecision(jobId, action) {
    pushUndo(jobId, action);
    salaryFor = null;
    state = SJ.decide(state, jobId, action, today(), new Date());
    persist();
    if (action === "save") announce("Added to shortlist");
    else if (action === "applied") announce("Marked applied locally");
    else announce("Skipped");
    setStatus("Saved on this device. Tap Sync to push to GitHub.");
    paint();
  }

  function act(action) {
    if (animating) return;
    var deck = currentDeck();
    if (!deck.length || view !== "deck") return;
    closeDetails({ silent: true });
    applyLocalDecision(deck[0].id, action);
  }

  function undoLast() {
    if (!undoStack.length) return;
    var entry = undoStack.pop();
    state = SJ.normalizeState(entry.previousState);
    persist();
    announce("Undid " + entry.action);
    paint();
  }

  function copyText(text) {
    var value = String(text || "");
    if (!value) return Promise.resolve(false);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value).then(
        function () {
          return true;
        },
        function () {
          return fallbackCopy(value);
        }
      );
    }
    return Promise.resolve(fallbackCopy(value));
  }

  function fallbackCopy(value) {
    var area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (err) {
      ok = false;
    }
    area.remove();
    return ok;
  }

  function downloadIcs() {
    var text = SJ.weeklyBlockIcs(state.weeklyBlock, new Date());
    if (!text) {
      setStatus("Choose a weekly block before downloading the calendar file.");
      openMenu();
      return;
    }
    var blob = new Blob([text], { type: "text/calendar" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "jobs-weekly-block.ics";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatus("Downloaded jobs-weekly-block.ics. Nothing was written to a calendar.");
  }

  function queueSync() {
    if (!window.GhSync || !GhSync.hasToken || !GhSync.hasToken()) {
      setStatus("Saved on this phone. Connect GitHub to sync.");
      return;
    }
    if (syncing) {
      syncQueued = true;
      return;
    }
    syncing = true;
    setStatus("Syncing…");
    GhSync.sync(STATE_PATH, function (remote) {
      var remoteData = remote && remote.data;
      var merged = SJ.mergeState(base, state, remoteData);
      state = merged;
      persist();
      if (
        SJ.normalizeState(remoteData) &&
        JSON.stringify(normalizeForCompare(merged)) === JSON.stringify(normalizeForCompare(remoteData))
      ) {
        base = SJ.clone(merged);
        writeJson(BASE_KEY, base);
        return undefined;
      }
      base = SJ.clone(merged);
      writeJson(BASE_KEY, base);
      return payload(merged);
    })
      .then(function () {
        setStatus("Synced to progress-sync");
        paint();
      })
      .catch(function (err) {
        setStatus(err && err.message ? err.message : "Sync failed");
      })
      .then(function () {
        syncing = false;
        if (syncQueued) {
          syncQueued = false;
          queueSync();
        }
      });
  }

  function normalizeForCompare(value) {
    return SJ.normalizeState(value);
  }

  function payload(value) {
    var copy = SJ.normalizeState(value);
    copy.updatedAt = SJ.lisbonStamp(new Date());
    return copy;
  }

  function loadPrivateFeed() {
    if (!window.GhSync || !GhSync.hasToken || !GhSync.hasToken()) return Promise.resolve();
    return GhSync.fetch(FEED_PATH)
      .then(function (remote) {
        var data = remote && remote.data;
        if (!data || SJ.validateFeed(data).length) return;
        if (!feed || String(data.updatedAt || "") >= String(feed.updatedAt || "")) {
          feed = data;
        }
      })
      .catch(function () {
        setStatus("Private feed did not load. Showing the public shortlist.");
      });
  }

  function loadPrivateState() {
    if (!window.GhSync || !GhSync.hasToken || !GhSync.hasToken()) return Promise.resolve();
    return GhSync.fetch(STATE_PATH)
      .then(function (remote) {
        if (!remote || !remote.data) return;
        state = SJ.mergeState(base, state, remote.data);
        base = SJ.clone(state);
        persist();
        writeJson(BASE_KEY, base);
      })
      .catch(function () {
        /* keep the local copy */
      });
  }

  function exportState() {
    var blob = new Blob([JSON.stringify(payload(state), null, 2) + "\n"], {
      type: "application/json",
    });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "jobs-swipe-state.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatus("Exported jobs-swipe-state.json. Agents read progress-sync/jobs-swipe/state.json.");
  }

  function openConfirmDialog(request, opener) {
    if (!request) return;
    pending = request;
    focusConfirm = opener || document.activeElement;
    els.confirmMessage.textContent = request.message;
    if (els.confirmDetail) {
      els.confirmDetail.textContent = request.detail || "";
      els.confirmDetail.hidden = !request.detail;
    }
    if (els.confirmOk) els.confirmOk.textContent = request.confirmLabel || "Confirm";
    if (els.confirmCancel) els.confirmCancel.textContent = request.cancelLabel || "Cancel";
    var panel = els.confirm.querySelector(".confirm-panel");
    if (panel) panel.classList.toggle("is-danger", request.tone === "danger");
    els.confirm.hidden = false;
    syncInert();
    if (els.confirmCancel) els.confirmCancel.focus();
  }

  function onConnect() {
    if (!window.GhSync) {
      setStatus("GitHub sync is not available in this copy.");
      return;
    }
    if (!GhSync.hasToken()) {
      try {
        GhSync.ensureConfig();
      } catch (err) {
        setStatus(err && err.message ? err.message : "Connect cancelled");
        return;
      }
      setStatus("Loading private feed…");
      loadPrivateFeed()
        .then(loadPrivateState)
        .then(function () {
          paint();
          var diff = SJ.pendingSyncSummary(base, state);
          if (diff.dirty) {
            var req = SJ.mutationConfirmationFor("sync", { summary: diff.label });
            if (req) {
              req.detail = "This updates jobs-swipe/state.json in Dong-Xuyong/progress-sync.";
              openConfirmDialog(req, els.connect);
            }
          } else {
            setStatus("Connected to progress-sync.");
          }
        });
      return;
    }
    var summary = SJ.pendingSyncSummary(base, state);
    var request = SJ.mutationConfirmationFor("sync", { summary: summary.label });
    if (request) {
      request.detail = summary.dirty
        ? "Pushes your local decisions to Dong-Xuyong/progress-sync (jobs-swipe/state.json)."
        : "Pulls the latest private feed and checks progress-sync for updates.";
      openConfirmDialog(request, els.connect);
    }
  }

  function bindDrag(event) {
    if (event.button != null && event.button !== 0) return;
    var card = event.target.closest(".role");
    if (!card) return;
    if (!els.menu.hidden || !els.details.hidden || (els.confirm && !els.confirm.hidden)) return;
    if (event.target.closest("a, button, select, label, input, textarea")) return;
    drag = {
      id: card.getAttribute("data-id"),
      x: event.clientX,
      y: event.clientY,
      dx: 0,
      dy: 0,
      mode: null,
      pointerId: event.pointerId,
      card: card,
    };
  }

  function moveDrag(event) {
    if (!drag) return;
    var dx = event.clientX - drag.x;
    var dy = event.clientY - drag.y;
    drag.dx = dx;
    drag.dy = dy;

    if (!drag.mode) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.1) {
        drag.mode = "swipe";
      } else if (dy < -16 && drag.card.scrollTop <= 2) {
        drag.mode = "swipe";
      } else {
        drag.mode = "scroll";
        return;
      }
      if (drag.card.setPointerCapture) {
        try {
          drag.card.setPointerCapture(drag.pointerId);
        } catch (err) {
          /* continue tracking */
        }
      }
    }

    if (drag.mode !== "swipe") return;

    drag.card.classList.remove("is-save", "is-skip", "is-applied");
    if (Math.abs(dy) > Math.abs(dx) && dy < 0) drag.card.classList.add("is-applied");
    else if (dx > 0) drag.card.classList.add("is-save");
    else drag.card.classList.add("is-skip");

    if (reducedMotion()) return;
    if (event.cancelable) event.preventDefault();
    var x = Math.max(-150, Math.min(150, dx));
    var y = Math.max(-150, Math.min(100, dy));
    var rot = Math.max(-11, Math.min(11, x / 14));
    drag.card.style.transition = "none";
    drag.card.style.transform = "translate3d(" + x + "px," + y + "px,0) rotate(" + rot + "deg)";
  }

  function endDrag(commit) {
    if (!drag) return;
    var dx = drag.dx || 0;
    var dy = drag.dy || 0;
    var card = drag.card;
    var mode = drag.mode;
    drag = null;
    card.classList.remove("is-save", "is-skip", "is-applied");
    if (mode !== "swipe") {
      card.style.transform = "";
      return;
    }
    var action = null;
    if (commit) {
      if (dy < -SWIPE_PX && Math.abs(dy) > Math.abs(dx)) action = "applied";
      else if (dx > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) action = "save";
      else if (dx < -SWIPE_PX && Math.abs(dx) > Math.abs(dy)) action = "skip";
    }
    if (!action) {
      card.style.transition = "transform 0.16s ease";
      card.style.transform = "";
      return;
    }
    if (reducedMotion()) {
      act(action);
      return;
    }
    card.style.transition = "transform 0.18s ease";
    if (action === "skip") card.style.transform = "translate3d(-120%,0,0) rotate(-14deg)";
    else if (action === "save") card.style.transform = "translate3d(120%,0,0) rotate(14deg)";
    else card.style.transform = "translate3d(0,-110%,0)";
    animating = true;
    window.setTimeout(function () {
      animating = false;
      act(action);
    }, 170);
  }

  function onStatusChange(event) {
    var select = event.target.closest("[data-status]");
    if (!select) return;
    var id = select.getAttribute("data-status");
    var nextStatus = select.value;
    var job = jobById(id);
    var rec = appliedRecord(id);
    if (rec && rec.status === nextStatus) return;
    var request = SJ.mutationConfirmationFor("status", {
      id: id,
      status: nextStatus,
      title: job ? job.title : "",
      company: job ? job.company : "",
    });
    if (!request) return;
    request.detail = "Confirm before updating your tracker status and syncing.";
    openConfirmDialog(request, select);
  }

  function requestPackAction(action, opener) {
    var card = opener && opener.closest ? opener.closest("[data-id]") : null;
    var id = card ? card.getAttribute("data-id") : "";
    var job = id ? jobById(id) : null;
    if (!job && detailsFor) job = jobById(detailsFor);
    if (!job) {
      var deck = currentDeck();
      if (deck.length) job = deck[0];
    }
    var request = SJ.confirmationFor(action, job);
    if (!request) return;
    request.detail = "This writes your confirmed decision to your tracker and syncs if connected.";
    openConfirmDialog(request, opener);
  }

  function cancelPending() {
    var prev = focusConfirm;
    pending = null;
    focusConfirm = null;
    if (els.confirm) els.confirm.hidden = true;
    syncInert();
    paint();
    restore(prev, els.menuBtn);
  }

  function confirmPending() {
    if (!pending) return;
    var request = pending;
    var prev = focusConfirm;
    pending = null;
    focusConfirm = null;
    if (els.confirm) els.confirm.hidden = true;
    syncInert();

    if (request.action === "sync") {
      setStatus("Syncing with progress-sync…");
      loadPrivateFeed()
        .then(function () {
          queueSync();
        })
        .then(function () {
          restore(prev, els.connect);
        });
      return;
    }

    if (request.action === "approve" || request.action === "submit") {
      var result = SJ.commitPackDecision(state, request, true, new Date());
      if (!result.wrote) {
        restore(prev, els.menuBtn);
        return;
      }
      state = result.state;
      if (request.action === "submit") {
        feed.jobs = feedJobs().map(function (job) {
          if (String(job.id) !== String(request.id)) return job;
          return SJ.markSubmitted(job);
        });
      }
      persist();
      announce(request.action === "approve" ? "Approval saved" : "Marked submitted");
      paint();
      queueSync();
      restore(prev, els.menuBtn);
      return;
    }

    var mutation = SJ.commitMutation(state, request, true, new Date());
    if (!mutation.wrote) {
      restore(prev, els.menuBtn);
      return;
    }
    state = mutation.state;
    persist();
    if (request.action === "status") {
      announce("Status updated to " + request.status);
      paint();
      queueSync();
    } else if (request.action === "remove-saved") {
      announce("Removed from shortlist");
      paint();
    } else if (request.action === "remove-applied") {
      announce("Removed from Applied");
      paint();
    } else if (request.action === "reset-skipped") {
      announce("Restored " + mutation.count + " skipped roles");
      paint();
    } else if (request.action === "outreach-sent") {
      announce("Marked sent. Follow-up reminder scheduled.");
      paint();
    } else if (request.action === "outreach-replied" || request.action === "log-reply") {
      announce("Reply logged");
      paint();
    } else if (request.action === "remove-outreach") {
      announce("Removed from outreach");
      paint();
    }
    restore(prev, els.menuBtn);
  }

  function onFilterClick(event) {
    var button = event.target.closest("[data-facet]");
    if (!button) return;
    filters[button.getAttribute("data-facet")] = button.getAttribute("data-value");
    salaryFor = null;
    paint();
  }

  function clearFilters() {
    filters.stack = "any";
    filters.size = "any";
    filters.growth = "any";
    filters.packStatus = "all";
    filters.closed = "open";
    filters.bucket = "all";
    filters.query = "";
    salaryFor = null;
    paint();
  }

  function setView(nextView) {
    if (VIEWS.indexOf(nextView) === -1) nextView = "home";
    view = nextView;
    editingNote = null;
    paint();
  }

  function saveNoteFromDom(jobId) {
    var researchEl = document.querySelector('[data-research-input="' + jobId + '"]');
    var ideaEl = document.querySelector('[data-idea-input="' + jobId + '"]');
    state = SJ.setRoleNote(
      state,
      jobId,
      {
        companyResearch: researchEl ? researchEl.value : "",
        idea: ideaEl ? ideaEl.value : "",
      },
      new Date()
    );
    persist();
    editingNote = null;
    announce("Note saved on this device");
    setStatus("Saved on this device. Tap Sync to push to GitHub.");
    paint();
  }

  function saveOutreachDraftsFromDom() {
    (state.outreach || []).forEach(function (person) {
      var ask = document.querySelector('[data-ask="' + person.id + '"]');
      var intro = document.querySelector('[data-intro="' + person.id + '"]');
      var follow = document.querySelector('[data-follow="' + person.id + '"]');
      var thanks = document.querySelector('[data-thanks="' + person.id + '"]');
      if (!ask && !intro && !follow && !thanks) return;
      state = SJ.updateOutreach(
        state,
        person.id,
        {
          askDraft: ask ? ask.value : person.askDraft,
          introDraft: intro ? intro.value : person.introDraft,
          followUpDraft: follow ? follow.value : person.followUpDraft,
          thankYouDraft: thanks ? thanks.value : person.thankYouDraft,
        },
        new Date()
      );
    });
    persist();
  }

  function onWorkspaceClick(event) {
    if (event.target.closest("[data-pack-action]")) {
      event.preventDefault();
      requestPackAction(event.target.closest("[data-pack-action]").getAttribute("data-pack-action"), event.target);
      return;
    }
    var openDemo = event.target.closest("[data-open-demo], [data-open-block]");
    if (openDemo) {
      openMenu();
      return;
    }
    if (event.target.closest("[data-download-ics]")) {
      downloadIcs();
      return;
    }
    var expandShort = event.target.closest("[data-expand-short]");
    if (expandShort) {
      var expandId = expandShort.getAttribute("data-expand-short");
      expandedShort = expandedShort === expandId ? null : expandId;
      paint();
      return;
    }
    var skipShort = event.target.closest("[data-skip-short]");
    if (skipShort) {
      applyLocalDecision(skipShort.getAttribute("data-skip-short"), "skip");
      return;
    }
    var editNote = event.target.closest("[data-edit-note]");
    if (editNote) {
      editingNote = editNote.getAttribute("data-edit-note");
      paint();
      return;
    }
    var saveNote = event.target.closest("[data-save-note]");
    if (saveNote) {
      saveNoteFromDom(saveNote.getAttribute("data-save-note"));
      return;
    }
    var copyDemo = event.target.closest("[data-copy-demo]");
    if (copyDemo) {
      var job = jobById(copyDemo.getAttribute("data-copy-demo"));
      if (!job) return;
      if (!SJ.demoReady(state)) {
        openMenu();
        return;
      }
      copyText(SJ.demoPasteLine(job, state)).then(function (ok) {
        announce(ok ? "Paste line copied" : "Could not copy");
        setStatus(ok ? "Copied the demo line. Paste it yourself — nothing was sent." : "Copy failed");
      });
      return;
    }
    var attach = event.target.closest("[data-attach-demo]");
    if (attach) {
      if (!SJ.demoReady(state)) {
        openMenu();
        return;
      }
      state = SJ.attachDemo(state, attach.getAttribute("data-attach-demo"), new Date());
      persist();
      announce("Demo marked attached");
      paint();
      return;
    }
    var remind = event.target.closest("[data-remind]");
    if (remind) {
      var kind = remind.getAttribute("data-remind");
      var target = remind.getAttribute("data-target");
      if (kind === "application") openDetails(target, remind);
      else setView("outreach");
      return;
    }
    var copyAsk = event.target.closest("[data-copy-ask]");
    if (copyAsk) {
      saveOutreachDraftsFromDom();
      var askPerson = outreachById(copyAsk.getAttribute("data-copy-ask"));
      copyText(askPerson ? askPerson.askDraft : "").then(function (ok) {
        announce(ok ? "Ask copied" : "Could not copy");
      });
      return;
    }
    var copyIntro = event.target.closest("[data-copy-intro]");
    if (copyIntro) {
      saveOutreachDraftsFromDom();
      var introPerson = outreachById(copyIntro.getAttribute("data-copy-intro"));
      copyText(introPerson ? introPerson.introDraft : "").then(function (ok) {
        announce(ok ? "Intro copied" : "Could not copy");
      });
      return;
    }
    var copyFollow = event.target.closest("[data-copy-follow]");
    if (copyFollow) {
      saveOutreachDraftsFromDom();
      var followPerson = outreachById(copyFollow.getAttribute("data-copy-follow"));
      copyText(followPerson ? followPerson.followUpDraft : "").then(function (ok) {
        announce(ok ? "Follow-up copied" : "Could not copy");
      });
      return;
    }
    var copyThanks = event.target.closest("[data-copy-thanks]");
    if (copyThanks) {
      saveOutreachDraftsFromDom();
      var thanksPerson = outreachById(copyThanks.getAttribute("data-copy-thanks"));
      copyText(thanksPerson ? thanksPerson.thankYouDraft : "").then(function (ok) {
        announce(ok ? "Thank-you copied" : "Could not copy");
      });
      return;
    }
    var markSent = event.target.closest("[data-mark-sent]");
    if (markSent) {
      saveOutreachDraftsFromDom();
      var sentPerson = outreachById(markSent.getAttribute("data-mark-sent"));
      var sentReq = SJ.mutationConfirmationFor("outreach-sent", {
        id: markSent.getAttribute("data-mark-sent"),
        name: sentPerson ? sentPerson.name : "",
      });
      if (sentReq) {
        sentReq.today = today();
        sentReq.detail = "The app will not send the message. This only updates your tracker.";
        openConfirmDialog(sentReq, markSent);
      }
      return;
    }
    var markFollow = event.target.closest("[data-mark-follow]");
    if (markFollow) {
      state = SJ.markOutreachFollowedUp(state, markFollow.getAttribute("data-mark-follow"), new Date());
      persist();
      paint();
      return;
    }
    var markReplied = event.target.closest("[data-mark-replied]");
    if (markReplied) {
      var repliedPerson = outreachById(markReplied.getAttribute("data-mark-replied"));
      var repliedReq = SJ.mutationConfirmationFor("outreach-replied", {
        id: markReplied.getAttribute("data-mark-replied"),
        name: repliedPerson ? repliedPerson.name : "",
      });
      if (repliedReq) {
        repliedReq.today = today();
        openConfirmDialog(repliedReq, markReplied);
      }
      return;
    }
    var markThanks = event.target.closest("[data-mark-thanks]");
    if (markThanks) {
      state = SJ.markOutreachThanked(state, markThanks.getAttribute("data-mark-thanks"), new Date());
      persist();
      paint();
      return;
    }
    var refresh = event.target.closest("[data-refresh-draft]");
    if (refresh) {
      state = SJ.fillOutreachDrafts(state, refresh.getAttribute("data-refresh-draft"), feedJobs(), new Date(), true);
      persist();
      paint();
      return;
    }
    var removeOut = event.target.closest("[data-remove-outreach]");
    if (removeOut) {
      var removePerson = outreachById(removeOut.getAttribute("data-remove-outreach"));
      var removeReq = SJ.mutationConfirmationFor("remove-outreach", {
        id: removeOut.getAttribute("data-remove-outreach"),
        name: removePerson ? removePerson.name : "",
      });
      if (removeReq) openConfirmDialog(removeReq, removeOut);
      return;
    }
    var logReply = event.target.closest("[data-log-reply]");
    if (logReply) {
      var replyJob = jobById(logReply.getAttribute("data-log-reply"));
      var logReq = SJ.mutationConfirmationFor("log-reply", {
        id: logReply.getAttribute("data-log-reply"),
        title: replyJob ? replyJob.title : "",
        company: replyJob ? replyJob.company : "",
      });
      if (logReq) {
        logReq.today = today();
        openConfirmDialog(logReq, logReply);
      }
      return;
    }
    var addBtn = event.target.closest("#btn-add-outreach");
    if (addBtn) {
      var nameEl = $("out-name");
      var name = nameEl ? nameEl.value.trim() : "";
      if (!name) {
        setStatus("Add a name before drafting outreach.");
        return;
      }
      var added = SJ.addOutreach(
        state,
        {
          name: name,
          roleCompany: $("out-role") ? $("out-role").value : "",
          profileUrl: $("out-url") ? $("out-url").value : "",
          jobId: $("out-job") ? $("out-job").value : "",
          homework: $("out-home") ? $("out-home").value : "",
        },
        new Date()
      );
      state = SJ.fillOutreachDrafts(added.state, added.id, feedJobs(), new Date(), true);
      persist();
      announce("Outreach draft ready");
      paint();
      return;
    }
    var quickSave = event.target.closest("[data-quick-save]");
    if (quickSave) {
      applyLocalDecision(quickSave.getAttribute("data-quick-save"), "save");
      return;
    }
    var removeSaved = event.target.closest("[data-remove-saved]");
    if (removeSaved) {
      var savedJob = jobById(removeSaved.getAttribute("data-remove-saved"));
      if (!savedJob) return;
      var req = SJ.mutationConfirmationFor("remove-saved", {
        id: savedJob.id,
        title: savedJob.title,
        company: savedJob.company,
      });
      if (req) openConfirmDialog(req, removeSaved);
      return;
    }
    var opener = event.target.closest("[data-open]");
    if (opener) openDetails(opener.getAttribute("data-open"), opener);
  }

  function bind() {
    els.filters.addEventListener("click", onFilterClick);
    if (els.quick) els.quick.addEventListener("click", onFilterClick);
    if (els.listBuckets) els.listBuckets.addEventListener("click", onFilterClick);
    if (els.listSearch) {
      els.listSearch.addEventListener("input", function () {
        filters.query = els.listSearch.value || "";
        paintQuick();
        paintListView();
      });
    }
    if (els.listSort) {
      els.listSort.addEventListener("change", function () {
        filters.sort = els.listSort.value || "recommended";
        paintListView();
      });
    }
    if (els.tabs) {
      els.tabs.addEventListener("click", function (event) {
        var tab = event.target.closest("[data-tab]");
        if (!tab) return;
        if (view === "outreach") saveOutreachDraftsFromDom();
        setView(tab.getAttribute("data-tab"));
      });
    }
    if (els.attentionBanner) {
      els.attentionBanner.addEventListener("click", function () {
        setView("home");
      });
    }
    if (els.clearFiltersBtn) {
      els.clearFiltersBtn.addEventListener("click", clearFilters);
    }
    if (els.resetSkippedBtn) {
      els.resetSkippedBtn.addEventListener("click", function () {
        var req = SJ.mutationConfirmationFor("reset-skipped", { count: (state.skipped || []).length });
        if (!req) return;
        req.detail = "Skipped roles will return to your open triage deck.";
        openConfirmDialog(req, els.resetSkippedBtn);
      });
    }
    if (els.saveDemoBtn) {
      els.saveDemoBtn.addEventListener("click", function () {
        var url = els.demoUrl ? els.demoUrl.value.trim() : "";
        if (url && !SJ.safeHttpUrl(url)) {
          setStatus("Demo URL must start with http:// or https://");
          return;
        }
        state = SJ.setDemo(
          state,
          { url: url, description: els.demoDesc ? els.demoDesc.value : "" },
          new Date()
        );
        persist();
        announce("Demo link saved on this device");
        setStatus("Saved on this device. Tap Sync to push to GitHub.");
        paint();
      });
    }
    if (els.saveAboutBtn) {
      els.saveAboutBtn.addEventListener("click", function () {
        state = SJ.setProfile(state, { about: els.profileAbout ? els.profileAbout.value : "" }, new Date());
        persist();
        announce("About-me line saved on this device");
        setStatus("Saved on this device. Tap Sync to push to GitHub.");
        paint();
      });
    }
    if (els.saveBlockBtn) {
      els.saveBlockBtn.addEventListener("click", function () {
        state = SJ.setWeeklyBlock(
          state,
          {
            weekday: els.blockWeekday ? els.blockWeekday.value : "",
            startTime: els.blockTime ? els.blockTime.value : "",
            durationMin: els.blockDuration ? els.blockDuration.value : "",
          },
          new Date()
        );
        persist();
        announce("Weekly block saved");
        paint();
      });
    }
    if (els.icsBtn) els.icsBtn.addEventListener("click", downloadIcs);
    els.menu.addEventListener("click", function (event) {
      var opener = event.target.closest("[data-open]");
      if (!opener) return;
      openDetails(opener.getAttribute("data-open"), opener);
    });
    els.actions.addEventListener("click", function (event) {
      var button = event.target.closest("[data-action]");
      if (!button) return;
      act(button.getAttribute("data-action"));
    });
    if (els.undoBtn) {
      els.undoBtn.addEventListener("click", undoLast);
    }
    if (els.dockDetailsBtn) {
      els.dockDetailsBtn.addEventListener("click", function () {
        var deck = currentDeck();
        if (deck.length) openDetails(deck[0].id, els.dockDetailsBtn);
      });
    }

    els.deck.addEventListener("click", function (event) {
      if (event.target.closest("[data-pack-action]")) {
        event.preventDefault();
        requestPackAction(event.target.closest("[data-pack-action]").getAttribute("data-pack-action"), event.target);
        return;
      }
      if (event.target.closest("[data-salary]")) {
        var role = event.target.closest(".role");
        var id = role ? role.getAttribute("data-id") : "";
        var job = jobById(id);
        if (!job || !SJ.salaryText(job)) return;
        salaryFor = salaryFor === id ? null : id;
        paint();
        return;
      }
      var details = event.target.closest("[data-details]");
      if (!details) return;
      var card = details.closest(".role");
      if (!card) return;
      openDetails(card.getAttribute("data-id"), details);
    });

    if (els.homeView) els.homeView.addEventListener("click", onWorkspaceClick);
    if (els.listView) els.listView.addEventListener("click", onWorkspaceClick);
    if (els.outreachView) {
      els.outreachView.addEventListener("click", onWorkspaceClick);
      els.outreachView.addEventListener("change", function () {
        saveOutreachDraftsFromDom();
      });
    }
    if (els.trackView) els.trackView.addEventListener("click", onWorkspaceClick);
    if (els.pulseRail) els.pulseRail.addEventListener("click", onWorkspaceClick);

    if (els.details) {
      els.details.addEventListener("click", function (event) {
        if (event.target.closest("[data-pack-action]")) {
          event.preventDefault();
          requestPackAction(event.target.closest("[data-pack-action]").getAttribute("data-pack-action"), event.target);
          return;
        }
        if (
          event.target.closest(
            "[data-edit-note], [data-save-note], [data-copy-demo], [data-attach-demo], [data-open-demo], [data-log-reply]"
          )
        ) {
          onWorkspaceClick(event);
          return;
        }
        var detailAct = event.target.closest("[data-detail-act]");
        if (detailAct && detailsFor) {
          var action = detailAct.getAttribute("data-detail-act");
          var targetId = detailsFor;
          closeDetails({ silent: true });
          applyLocalDecision(targetId, action);
        }
      });
    }

    if (els.confirmOk) els.confirmOk.addEventListener("click", confirmPending);
    if (els.confirmCancel) els.confirmCancel.addEventListener("click", cancelPending);

    document.addEventListener("click", function (event) {
      var closer = event.target.closest("[data-close]");
      if (!closer) return;
      var which = closer.getAttribute("data-close");
      if (which === "menu") closeMenu();
      else if (which === "confirm") cancelPending();
      else closeDetails();
    });

    document.addEventListener("change", onStatusChange);

    els.connect.addEventListener("click", onConnect);
    els.exportBtn.addEventListener("click", exportState);
    els.menuBtn.addEventListener("click", function () {
      if (els.menu.hidden) openMenu();
      else closeMenu();
    });
    els.fullscreen.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      setFullscreen(!document.documentElement.classList.contains("jobs-fullscreen"));
    });

    els.deck.addEventListener("pointerdown", bindDrag);
    els.deck.addEventListener("pointermove", moveDrag, { passive: false });
    els.deck.addEventListener("pointerup", function () {
      endDrag(true);
    });
    els.deck.addEventListener("pointercancel", function () {
      endDrag(false);
    });

    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        if (els.confirm && !els.confirm.hidden) {
          event.preventDefault();
          cancelPending();
          return;
        }
        if (els.details && !els.details.hidden) {
          event.preventDefault();
          closeDetails();
          return;
        }
        if (els.menu && !els.menu.hidden) {
          event.preventDefault();
          closeMenu();
          return;
        }
        if (document.documentElement.classList.contains("jobs-fullscreen")) {
          event.preventDefault();
          setFullscreen(false);
        }
        return;
      }
      if (!els.menu.hidden || !els.details.hidden || (els.confirm && !els.confirm.hidden)) return;
      if (event.target.closest("input, select, textarea")) return;
      if (event.key === "ArrowLeft") act("skip");
      else if (event.key === "ArrowRight") act("save");
      else if (event.key === "ArrowUp") {
        event.preventDefault();
        act("applied");
      } else if (event.key === "z" || event.key === "Z") {
        undoLast();
      } else if (event.key === "d" || event.key === "D") {
        var deck = currentDeck();
        if (view === "deck" && deck.length) openDetails(deck[0].id);
      } else if (event.key === "/") {
        event.preventDefault();
        setView("list");
        if (els.listSearch) els.listSearch.focus();
      }
    });
  }

  function init() {
    els = {
      app: $("swipe-app"),
      feedPill: $("feed-pill"),
      status: $("sync-status"),
      live: $("action-status"),
      quick: $("quick-filters"),
      tabs: document.querySelector(".view-tabs"),
      tabOutreachCount: $("tab-outreach-count"),
      tabAppliedCount: $("tab-applied-count"),
      attentionBanner: $("attention-banner"),
      listToolbar: $("list-toolbar"),
      listSearch: $("list-search"),
      listBuckets: $("list-buckets"),
      listSort: $("list-sort"),
      homeView: $("home-view"),
      listView: $("list-view"),
      outreachView: $("outreach-view"),
      trackView: $("track-view"),
      appliedView: $("applied-view"),
      pulseRail: $("pulse-rail"),
      confirm: $("confirm-sheet"),
      confirmMessage: $("confirm-message"),
      confirmDetail: $("confirm-detail"),
      confirmOk: $("confirm-ok"),
      confirmCancel: $("confirm-cancel"),
      filters: $("filters"),
      clearFiltersBtn: $("btn-clear-filters"),
      resetSkippedBtn: $("btn-reset-skipped"),
      savedList: $("saved-list"),
      appliedList: $("applied-list"),
      deck: $("deck"),
      actions: $("actions"),
      undoBtn: $("undo-btn"),
      dockDetailsBtn: $("dock-details-btn"),
      gestureHint: $("gesture-hint"),
      note: $("menu-note"),
      menuSync: $("menu-sync"),
      connect: $("btn-connect"),
      exportBtn: $("btn-export"),
      menu: $("menu-sheet"),
      menuBtn: $("menu-btn"),
      menuDot: $("menu-dot"),
      details: $("details-sheet"),
      detailsHeadMeta: $("details-head-meta"),
      detailsBody: $("details-body"),
      detailsApply: $("details-apply"),
      fullscreen: $("fullscreen-btn"),
      demoUrl: $("demo-url"),
      demoDesc: $("demo-desc"),
      saveDemoBtn: $("btn-save-demo"),
      profileAbout: $("profile-about"),
      saveAboutBtn: $("btn-save-about"),
      blockWeekday: $("block-weekday"),
      blockTime: $("block-time"),
      blockDuration: $("block-duration"),
      saveBlockBtn: $("btn-save-block"),
      icsBtn: $("btn-ics"),
    };
    loadLocal();
    bind();
    paintFullscreenButton();
    fetch(FEED_URL)
      .then(function (res) {
        if (!res.ok) throw new Error("Could not load the jobs feed");
        return res.json();
      })
      .then(function (data) {
        var errors = SJ.validateFeed(data);
        if (errors.length) throw new Error("Jobs feed is not valid");
        feed = data;
        return loadPrivateFeed().then(loadPrivateState);
      })
      .then(function () {
        paint();
      })
      .catch(function (err) {
        if (els.homeView) {
          els.homeView.innerHTML =
            '<p class="empty">' + escapeHtml(err && err.message ? err.message : "Could not load jobs") + "</p>";
        }
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
