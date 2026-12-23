/**
 * Jobs — Swipe Jobs triage deck, searchable list, Saved shortlist, and Applied follow-up tracker.
 * Reads swipe/data/latest.json, and, when the shared GitHub token is already in this browser,
 * loads the private feed and syncs state with Dong-Xuyong/progress-sync via dong-ui/gh-sync.js.
 * External writes and destructive actions require explicit user confirmation first.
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
  var view = "deck";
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

  function goal() {
    return SJ.goalOf(feed);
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

  function ringInfo() {
    return SJ.goalRing(feedJobs(), state, today(), goal());
  }

  function currentStats() {
    return SJ.summaryStats(feedJobs(), state, today(), goal());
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

  function paintCounter(stats) {
    var info = stats ? stats.ring : ringInfo();
    els.goalCount.textContent = info.done + "/" + info.target;
    var label =
      info.done +
      " of " +
      info.target +
      " open roles reviewed today. " +
      info.openUndecided +
      " open roles left.";
    if (els.goalRing) els.goalRing.setAttribute("aria-label", label);
    if (els.openLeft) els.openLeft.textContent = info.openUndecided + " open";
    var dash = SJ.goalRingDash(info.ratio);
    if (els.goalValue) {
      els.goalValue.setAttribute("stroke-dasharray", dash.dasharray);
      els.goalValue.setAttribute("stroke-dashoffset", dash.dashoffset);
    }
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
      '<span class="swipe-stamp swipe-stamp--save" aria-hidden="true">Save</span>' +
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
    var meta = when ? '<p class="applied-meta">Applied ' + escapeHtml(when) + "</p>" : "";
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
      "</select></label>"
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
        '">Save</button>';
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

  function paintSavedView() {
    if (!els.savedView) return;
    var show = view === "saved";
    els.savedView.hidden = !show;
    if (!show) return;
    var rows = SJ.jobsByIds(feedJobs(), state.saved);
    if (!rows.length) {
      els.savedView.innerHTML =
        '<div class="empty-panel"><p class="list-empty-title">No saved roles yet</p><p class="list-empty">Swipe right on a role in Deck or tap Save in List to build your shortlist.</p></div>';
      return;
    }
    var summary =
      '<div class="panel-summary"><span>' +
      rows.length +
      " saved " +
      (rows.length === 1 ? "role" : "roles") +
      "</span><span>Tap any role for details &amp; pack</span></div>";
    els.savedView.innerHTML =
      summary +
      rows
        .map(function (row) {
          return roleRowHtml(row.job, "saved", { allowRemoveSaved: true });
        })
        .join("");
  }

  function renderDetails(job) {
    var html = SJ.detailsHtml(job);
    if (job) {
      var step = SJ.nextStepFor(job, state, today());
      html = nextStepHtml(step) + html;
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

  function paintAttentionBanner(stats) {
    if (!els.attentionBanner) return;
    var show = view !== "applied" && (stats.overdueCount > 0 || stats.dueTodayCount > 0);
    els.attentionBanner.hidden = !show;
    if (!show) return;
    var urgent = stats.overdueCount > 0;
    els.attentionBanner.classList.toggle("is-warn", !urgent);
    var msg = urgent
      ? stats.overdueCount + (stats.overdueCount === 1 ? " follow-up overdue" : " follow-ups overdue")
      : stats.dueTodayCount + (stats.dueTodayCount === 1 ? " follow-up due today" : " follow-ups due today");
    els.attentionBanner.innerHTML = "<span>" + escapeHtml(msg) + "</span><span>Open Applied →</span>";
  }

  function paintPulseRail(stats) {
    if (!els.pulseRail) return;
    var deck = currentDeck();
    var applied = SJ.appliedRoles(feedJobs(), state, today());
    var attention = [];
    applied.forEach(function (row) {
      if (row.overdue || (row.followUpDue && row.followUpDue === today())) {
        attention.push({
          job: row.job,
          tag: row.overdue ? "Overdue" : "Due today",
          tone: row.overdue ? "danger" : "warn",
        });
      }
    });
    feedJobs().forEach(function (job) {
      if (SJ.isClosed(job) || SJ.decisionOf(state, job.id, job) === "applied") return;
      if (SJ.packBucket(job) === "ready") {
        attention.push({
          job: job,
          tag: SJ.isApproved(state, job.id) ? "Approved" : "Pack ready",
          tone: "accent",
        });
      }
    });

    var attentionHtml = "";
    if (attention.length) {
      attentionHtml =
        '<section class="rail-card ui-card"><h3 class="rail-title">Needs Attention</h3><div class="rail-list">' +
        attention
          .slice(0, 5)
          .map(function (item) {
            return (
              '<button type="button" class="rail-item" data-open="' +
              escapeHtml(item.job.id) +
              '"><div class="rail-item-text"><strong>' +
              escapeHtml(SJ.shownText(item.job.title) || item.job.title || "Role") +
              "</strong><span>" +
              escapeHtml(SJ.shownText(item.job.company)) +
              '</span></div><span class="step-pill is-' +
              escapeHtml(item.tone) +
              '">' +
              escapeHtml(item.tag) +
              "</span></button>"
            );
          })
          .join("") +
        "</div></section>";
    }

    var upNext = deck.slice(1, 5);
    var upNextHtml =
      '<section class="rail-card ui-card"><h3 class="rail-title">Up Next in Queue</h3>' +
      (upNext.length
        ? '<div class="rail-list">' +
          upNext
            .map(function (job) {
              var badge =
                typeof job.fitScore === "number"
                  ? job.fitScore + "%"
                  : SJ.priorityLetter(job)
                    ? "P" + SJ.priorityLetter(job)
                    : SJ.locationTierLabel(job);
              return (
                '<button type="button" class="rail-item" data-open="' +
                escapeHtml(job.id) +
                '"><div class="rail-item-text"><strong>' +
                escapeHtml(SJ.shownText(job.title) || job.title || "Role") +
                "</strong><span>" +
                escapeHtml(SJ.shownText(job.company)) +
                '</span></div><span class="mini-fit">' +
                escapeHtml(badge) +
                "</span></button>"
              );
            })
            .join("") +
          "</div>"
        : '<p class="fine">You are at the end of the current queue.</p>') +
      "</section>";

    var overdueTone = stats.overdueCount > 0 ? " is-danger" : "";
    var readyTone = stats.readyPackCount > 0 ? " is-accent" : "";
    var pulseCard =
      '<section class="rail-card ui-card"><h3 class="rail-title">Today\'s Pulse</h3><div class="kpi-grid">' +
      '<div class="kpi-tile"><strong>' +
      stats.ring.openUndecided +
      "</strong><span>Open to triage</span></div>" +
      '<div class="kpi-tile is-accent"><strong>' +
      stats.savedCount +
      "</strong><span>Saved shortlist</span></div>" +
      '<div class="kpi-tile' +
      overdueTone +
      '"><strong>' +
      (stats.overdueCount > 0 ? stats.overdueCount : stats.appliedCount) +
      "</strong><span>" +
      (stats.overdueCount > 0 ? "Follow-ups overdue" : "Applied tracked") +
      "</span></div>" +
      '<div class="kpi-tile' +
      readyTone +
      '"><strong>' +
      stats.readyPackCount +
      "</strong><span>Ready packs</span></div>" +
      "</div></section>";

    var shortcutsCard =
      '<section class="rail-card ui-card"><h3 class="rail-title">Keyboard Shortcuts</h3><div class="kbd-row">' +
      "<span><kbd>←</kbd>Skip</span>" +
      "<span><kbd>→</kbd>Save</span>" +
      "<span><kbd>↑</kbd>Applied</span>" +
      "<span><kbd>Z</kbd>Undo</span>" +
      "<span><kbd>D</kbd>Details</span>" +
      "<span><kbd>/</kbd>Search</span>" +
      "</div></section>";

    els.pulseRail.innerHTML = pulseCard + attentionHtml + upNextHtml + shortcutsCard;
  }

  function currentDeck() {
    if (!feed) return [];
    return SJ.deckJobs(feedJobs(), state, filters);
  }

  function isGated() {
    return SJ.shouldGate(state, today(), goal(), feedJobs());
  }

  function paintGate(show) {
    els.gate.hidden = !show;
    if (!show) return;
    var info = ringInfo();
    els.gateTitle.textContent = "Daily goal complete. " + info.done + "/" + info.target + ".";
  }

  function paintTabs(stats) {
    var tabs = document.querySelectorAll("[data-tab]");
    Array.prototype.forEach.call(tabs, function (tab) {
      var on = tab.getAttribute("data-tab") === view;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    if (els.tabSavedCount) {
      els.tabSavedCount.hidden = stats.savedCount === 0;
      els.tabSavedCount.textContent = String(stats.savedCount);
    }
    if (els.tabAppliedCount) {
      var countToShow = stats.overdueCount > 0 ? stats.overdueCount : stats.appliedCount;
      els.tabAppliedCount.hidden = countToShow === 0;
      els.tabAppliedCount.textContent = String(countToShow);
      els.tabAppliedCount.classList.toggle("is-urgent", stats.overdueCount > 0);
    }
    if (els.appliedView) {
      var showApplied = view === "applied";
      els.appliedView.hidden = !showApplied;
      if (showApplied && feed) els.appliedView.innerHTML = SJ.appliedViewHtml(feedJobs(), state, today());
    }
  }

  function paintDeck() {
    if (view !== "deck") {
      els.deck.hidden = true;
      els.actions.hidden = true;
      if (els.gestureHint) els.gestureHint.hidden = true;
      els.gate.hidden = true;
      return;
    }
    els.deck.hidden = false;
    var gated = isGated();
    paintGate(gated);
    if (gated) {
      els.deck.innerHTML = "";
      els.actions.hidden = true;
      if (els.gestureHint) els.gestureHint.hidden = true;
      return;
    }
    var deck = currentDeck();
    if (!deck.length) {
      var msg =
        filters.closed === "closed"
          ? "No closed roles match these filters."
          : hasAnyActiveFilter()
            ? "No roles left for these filters."
            : "All open roles reviewed. Check Saved or Applied.";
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
    paintCounter(stats);
    paintFullscreenButton();
    paintConnect();
    paintNote();
    paintAttentionBanner(stats);
    paintFilters();
    paintQuick();
    paintListToolbar();
    paintTabs(stats);
    paintLists();
    paintListView();
    paintSavedView();
    paintDeck();
    paintDetails();
    paintPulseRail(stats);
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
    var before = ringInfo();
    pushUndo(jobId, action);
    salaryFor = null;
    state = SJ.decide(state, jobId, action, today(), new Date());
    persist();
    var after = ringInfo();
    var crossed = before.done < before.target && after.target > 0 && after.done >= after.target;
    if (action === "save") announce("Saved locally");
    else if (action === "applied") announce("Marked applied locally");
    else announce("Skipped");
    setStatus("Saved on this device. Tap Sync to push to GitHub.");
    paint();
    if (crossed) {
      var target = after.target;
      els.celebrate.innerHTML =
        "<strong>" + target + "/" + target + "</strong><span>Daily goal complete</span>";
      els.celebrate.hidden = false;
      window.setTimeout(function () {
        els.celebrate.hidden = true;
      }, 2200);
    }
  }

  function act(action) {
    if (animating) return;
    var deck = currentDeck();
    if (!deck.length || view !== "deck" || isGated()) return;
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
    if (!card || !els.gate.hidden) return;
    if (!els.menu.hidden || !els.details.hidden || (els.confirm && !els.confirm.hidden)) return;
    if (event.target.closest("a, button, select, label, input")) return;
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
      announce("Removed from Saved");
      paint();
    } else if (request.action === "remove-applied") {
      announce("Removed from Applied");
      paint();
    } else if (request.action === "reset-skipped") {
      announce("Restored " + mutation.count + " skipped roles");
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
    if (nextView !== "deck" && nextView !== "list" && nextView !== "saved" && nextView !== "applied") {
      nextView = "deck";
    }
    view = nextView;
    paint();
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
        setView(tab.getAttribute("data-tab"));
      });
    }
    if (els.attentionBanner) {
      els.attentionBanner.addEventListener("click", function () {
        setView("applied");
      });
    }
    if (els.gateOpenSaved) {
      els.gateOpenSaved.addEventListener("click", function () {
        setView("saved");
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

    function onPackClick(event) {
      var packBtn = event.target.closest("[data-pack-action]");
      if (!packBtn) return false;
      event.preventDefault();
      requestPackAction(packBtn.getAttribute("data-pack-action"), packBtn);
      return true;
    }

    function onPanelClick(event) {
      if (onPackClick(event)) return;
      var quickSave = event.target.closest("[data-quick-save]");
      if (quickSave) {
        applyLocalDecision(quickSave.getAttribute("data-quick-save"), "save");
        return;
      }
      var removeSaved = event.target.closest("[data-remove-saved]");
      if (removeSaved) {
        var job = jobById(removeSaved.getAttribute("data-remove-saved"));
        if (!job) return;
        var req = SJ.mutationConfirmationFor("remove-saved", {
          id: job.id,
          title: job.title,
          company: job.company,
        });
        if (req) openConfirmDialog(req, removeSaved);
        return;
      }
      var opener = event.target.closest("[data-open]");
      if (opener) {
        openDetails(opener.getAttribute("data-open"), opener);
      }
    }

    els.deck.addEventListener("click", function (event) {
      if (onPackClick(event)) return;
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

    if (els.listView) els.listView.addEventListener("click", onPanelClick);
    if (els.savedView) els.savedView.addEventListener("click", onPanelClick);
    if (els.appliedView) els.appliedView.addEventListener("click", onPanelClick);
    if (els.pulseRail) els.pulseRail.addEventListener("click", onPanelClick);

    if (els.details) {
      els.details.addEventListener("click", function (event) {
        if (onPackClick(event)) return;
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

    els.more.addEventListener("click", function () {
      state = SJ.dismissGate(state, today(), new Date());
      persist();
      paint();
    });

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
      goalCount: $("goal-count"),
      goalRing: $("goal-ring"),
      openLeft: $("open-left"),
      goalValue: $("goal-ring-value"),
      quick: $("quick-filters"),
      tabs: document.querySelector(".view-tabs"),
      tabSavedCount: $("tab-saved-count"),
      tabAppliedCount: $("tab-applied-count"),
      attentionBanner: $("attention-banner"),
      listToolbar: $("list-toolbar"),
      listSearch: $("list-search"),
      listBuckets: $("list-buckets"),
      listSort: $("list-sort"),
      listView: $("list-view"),
      savedView: $("saved-view"),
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
      gate: $("goal-gate"),
      gateTitle: $("goal-gate-title"),
      more: $("review-more"),
      gateOpenSaved: $("gate-open-saved"),
      note: $("menu-note"),
      menuSync: $("menu-sync"),
      connect: $("btn-connect"),
      exportBtn: $("btn-export"),
      celebrate: $("celebrate"),
      menu: $("menu-sheet"),
      menuBtn: $("menu-btn"),
      menuDot: $("menu-dot"),
      details: $("details-sheet"),
      detailsHeadMeta: $("details-head-meta"),
      detailsBody: $("details-body"),
      detailsApply: $("details-apply"),
      fullscreen: $("fullscreen-btn"),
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
        els.deck.innerHTML =
          '<p class="empty">' + escapeHtml(err && err.message ? err.message : "Could not load jobs") + "</p>";
        els.actions.hidden = true;
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
