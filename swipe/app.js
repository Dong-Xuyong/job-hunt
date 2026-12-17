/**
 * Jobs — full-screen deck. Reads swipe/data/latest.json, and, when the
 * shared GitHub token is already in this browser, the private feed and
 * state in Dong-Xuyong/progress-sync via dong-ui/gh-sync.js.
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

  var feed = null;
  var state = SJ.emptyState();
  var base = null;
  var filters = { stack: "any", size: "any", growth: "any", packStatus: "all", closed: "open" };
  var view = "deck";
  var pending = null;
  var salaryFor = null;
  var detailsFor = null;
  var focusMenu = null;
  var focusDetails = null;
  var syncing = false;
  var syncQueued = false;
  var drag = null;
  var animating = false;
  var browserFullscreen = false;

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

  function count() {
    return SJ.todayCount(state, today());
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

  function ringInfo() {
    return SJ.goalRing(feed && feed.jobs ? feed.jobs : [], state, today(), goal());
  }

  function paintCounter() {
    var info = ringInfo();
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
    els.fullscreen.textContent = label;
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
      var pending = req.call(el);
      if (pending && typeof pending.catch === "function") pending.catch(function () {});
    } catch (err) {
      /* iOS and other browsers without the Fullscreen API */
    }
  }

  function exitBrowserFullscreen() {
    if (!fullscreenNode()) return;
    var exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (typeof exit !== "function") return;
    try {
      var pending = exit.call(document);
      if (pending && typeof pending.catch === "function") pending.catch(function () {});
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
    // A rejected requestFullscreen (iOS) must not drop the full-viewport layout.
    if (!browserFullscreen) return;
    browserFullscreen = false;
    if (!document.documentElement.classList.contains("jobs-fullscreen")) return;
    document.documentElement.classList.remove("jobs-fullscreen");
    paintFullscreenButton();
  }

  function chipRow(facet, label) {
    var options = SJ.facetOptions(feed.jobs, facet).filter(function (option) {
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
  }

  function quickGroup(facet, label, options) {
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

  function paintQuick() {
    if (!els.quick) return;
    els.quick.hidden = view !== "deck";
    els.quick.innerHTML =
      quickGroup("packStatus", "Pack", SJ.PACK_FILTERS) + quickGroup("closed", "Closed", SJ.CLOSED_FILTERS);
  }

  function jobById(id) {
    var jobs = feed && feed.jobs ? feed.jobs : [];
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

  function cardHtml(job) {
    var card = SJ.cardModel(job);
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
      badge =
        '<div class="fit-mark"><span class="fit-badge">🎯 ' +
        escapeHtml(card.badge) +
        "</span>" +
        bar +
        "</div>";
    }
    var facts = "";
    if (card.company) facts += "<li>🏢 " + escapeHtml(card.company) + "</li>";
    if (card.where) facts += "<li>📍 " + escapeHtml(card.where) + "</li>";
    if (card.salary) facts += "<li>" + salaryHtml(job) + "</li>";
    if (card.date) facts += "<li>📅 " + escapeHtml(card.date) + "</li>";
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
    return (
      '<article class="role dx-card" data-id="' +
      escapeHtml(job.id) +
      '"><div class="role-head"><h2>' +
      escapeHtml(card.title || job.title || "") +
      "</h2>" +
      badge +
      "</div>" +
      (facts ? '<ul class="facts">' + facts + "</ul>" : "") +
      (card.summary ? '<p class="fit-note">' + escapeHtml(card.summary) + "</p>" : "") +
      chips +
      bulletBlock("✅ Why it fits you", card.why, "is-why") +
      bulletBlock("⚠️ Gaps", card.gaps, "is-gaps") +
      '<button type="button" class="details-btn" data-details>Details</button>' +
      SJ.packActionsHtml(job) +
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
    var saved = SJ.jobsByIds(feed.jobs, state.saved).filter(function (row) {
      return SJ.matchesFilters(row.job, filters);
    });
    var applied = SJ.jobsByIds(feed.jobs, state.applied).filter(function (row) {
      return SJ.matchesFilters(row.job, filters);
    });
    els.savedList.innerHTML = listHtml(saved, false);
    els.appliedList.innerHTML = listHtml(applied, true);
  }

  function renderDetails(job) {
    var html = SJ.detailsHtml(job);
    if (job) html += statusHtml(job, appliedRecord(job.id));
    return html;
  }

  function paintDetails() {
    if (!els.details || els.details.hidden) return;
    var job = jobById(detailsFor);
    els.detailsBody.innerHTML = renderDetails(job);
    if (els.detailsApply) els.detailsApply.innerHTML = SJ.detailsApplyHtml(job);
  }

  function paintNote() {
    if (!feed || !els.note) return;
    if (feed.coverage === "shortlist+career") {
      els.note.textContent = "Private feed loaded. Saved and Applied sync when GitHub is connected.";
      return;
    }
    els.note.textContent =
      "Public shortlist (" + feed.jobs.length + " roles). Connect GitHub to sync Saved and Applied.";
  }

  function paintConnect() {
    var connected = window.GhSync && GhSync.hasToken && GhSync.hasToken();
    els.connect.textContent = connected ? "Sync" : "Connect";
  }

  function currentDeck() {
    if (!feed) return [];
    return SJ.deckJobs(feed.jobs, state, filters);
  }

  function isGated() {
    return SJ.shouldGate(state, today(), goal(), feed && feed.jobs ? feed.jobs : []);
  }

  function paintGate(show) {
    els.gate.hidden = !show;
    if (!show) return;
    var info = ringInfo();
    els.gateTitle.textContent = "Daily goal complete. " + info.done + "/" + info.target + ".";
  }

  function paintTabs() {
    var tabs = document.querySelectorAll("[data-tab]");
    Array.prototype.forEach.call(tabs, function (tab) {
      var on = tab.getAttribute("data-tab") === view;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    if (!els.appliedView) return;
    var showApplied = view === "applied";
    els.appliedView.hidden = !showApplied;
    if (showApplied && feed) els.appliedView.innerHTML = SJ.appliedViewHtml(feed.jobs, state, today());
  }

  function paintDeck() {
    if (view !== "deck") {
      els.deck.hidden = true;
      els.actions.hidden = true;
      els.gate.hidden = true;
      return;
    }
    els.deck.hidden = false;
    var gated = isGated();
    paintGate(gated);
    if (gated) {
      els.deck.innerHTML = "";
      els.actions.hidden = true;
      return;
    }
    var deck = currentDeck();
    if (!deck.length) {
      els.deck.innerHTML = '<p class="empty">No roles left for these filters.</p>';
      els.actions.hidden = true;
      return;
    }
    els.actions.hidden = false;
    els.deck.innerHTML = cardHtml(deck[0]);
  }

  function paint() {
    if (!feed) return;
    paintCounter();
    paintFullscreenButton();
    paintConnect();
    paintNote();
    paintFilters();
    paintQuick();
    paintTabs();
    paintLists();
    paintDeck();
    paintDetails();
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

  function act(action) {
    if (animating) return;
    var deck = currentDeck();
    if (!deck.length || view !== "deck" || isGated()) return;
    var before = ringInfo();
    salaryFor = null;
    closeDetails({ silent: true });
    state = SJ.decide(state, deck[0].id, action, today(), new Date());
    persist();
    var after = ringInfo();
    var crossed = before.done < before.target && after.target > 0 && after.done >= after.target;
    if (action === "save") announce("Saved");
    else if (action === "applied") announce("Marked applied");
    else announce("Skipped");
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
    queueSync();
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
      if (SJ.normalizeState(remoteData) && JSON.stringify(normalizeForCompare(merged)) === JSON.stringify(normalizeForCompare(remoteData))) {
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
    var copy = SJ.normalizeState(value);
    return copy;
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
        /* keep the phone copy */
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

  function onConnect() {
    if (!window.GhSync) {
      setStatus("GitHub sync is not available in this copy.");
      return;
    }
    try {
      if (!GhSync.hasToken()) GhSync.ensureConfig();
    } catch (err) {
      setStatus(err && err.message ? err.message : "Connect cancelled");
      return;
    }
    setStatus("Loading private feed…");
    loadPrivateFeed()
      .then(loadPrivateState)
      .then(function () {
        paint();
        queueSync();
      });
  }

  function bindDrag(event) {
    if (event.button != null && event.button !== 0) return;
    var card = event.target.closest(".role");
    if (!card || !els.gate.hidden) return;
    if (!els.menu.hidden || !els.details.hidden) return;
    if (event.target.closest("a, button, select, label")) return;
    drag = {
      id: card.getAttribute("data-id"),
      x: event.clientX,
      y: event.clientY,
      dx: 0,
      dy: 0,
      card: card,
    };
    if (card.setPointerCapture) {
      try {
        card.setPointerCapture(event.pointerId);
      } catch (err) {
        /* the gesture still tracks the pointer */
      }
    }
  }

  function moveDrag(event) {
    if (!drag) return;
    var dx = event.clientX - drag.x;
    var dy = event.clientY - drag.y;
    drag.dx = dx;
    drag.dy = dy;
    drag.card.classList.remove("is-save", "is-skip", "is-applied");
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
      drag.card.style.transform = "";
      return;
    }
    if (Math.abs(dy) > Math.abs(dx) && dy < 0) drag.card.classList.add("is-applied");
    else if (dx > 0) drag.card.classList.add("is-save");
    else drag.card.classList.add("is-skip");
    if (reducedMotion()) return;
    if (event.cancelable) event.preventDefault();
    var x = Math.max(-140, Math.min(140, dx));
    var y = Math.max(-140, Math.min(140, dy));
    var rot = Math.max(-12, Math.min(12, x / 14));
    drag.card.style.transition = "none";
    drag.card.style.transform = "translate3d(" + x + "px," + y + "px,0) rotate(" + rot + "deg)";
  }

  function endDrag(commit) {
    if (!drag) return;
    var dx = drag.dx || 0;
    var dy = drag.dy || 0;
    var card = drag.card;
    drag = null;
    card.classList.remove("is-save", "is-skip", "is-applied");
    var action = null;
    if (commit) {
      if (dy < -SWIPE_PX && Math.abs(dy) > Math.abs(dx)) action = "applied";
      else if (dx > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) action = "save";
      else if (dx < -SWIPE_PX && Math.abs(dx) > Math.abs(dy)) action = "skip";
    }
    if (!action) {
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
    state = SJ.setAppliedStatus(state, select.getAttribute("data-status"), select.value, new Date());
    persist();
    paint();
    queueSync();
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
    pending = request;
    els.confirmMessage.textContent = request.message;
    els.confirm.hidden = false;
    syncInert();
    if (els.confirmCancel) els.confirmCancel.focus();
  }

  function cancelPending() {
    pending = null;
    if (els.confirm) els.confirm.hidden = true;
    syncInert();
  }

  function confirmPending() {
    if (!pending) return;
    var request = pending;
    var result = SJ.commitPackDecision(state, request, true, new Date());
    pending = null;
    if (els.confirm) els.confirm.hidden = true;
    syncInert();
    if (!result.wrote) return;
    state = result.state;
    if (request.action === "submit") {
      feed.jobs = (feed.jobs || []).map(function (job) {
        if (String(job.id) !== String(request.id)) return job;
        return SJ.markSubmitted(job);
      });
    }
    persist();
    announce(request.action === "approve" ? "Approval saved" : "Marked submitted");
    paint();
    queueSync();
  }

  function onFilterClick(event) {
    var button = event.target.closest("[data-facet]");
    if (!button) return;
    filters[button.getAttribute("data-facet")] = button.getAttribute("data-value");
    salaryFor = null;
    paint();
  }

  function bind() {
    els.filters.addEventListener("click", onFilterClick);
    if (els.quick) els.quick.addEventListener("click", onFilterClick);
    if (els.tabs) {
      els.tabs.addEventListener("click", function (event) {
        var tab = event.target.closest("[data-tab]");
        if (!tab) return;
        view = tab.getAttribute("data-tab") === "applied" ? "applied" : "deck";
        paint();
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
    function onPackClick(event) {
      var packBtn = event.target.closest("[data-pack-action]");
      if (!packBtn) return false;
      event.preventDefault();
      requestPackAction(packBtn.getAttribute("data-pack-action"), packBtn);
      return true;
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
    if (els.details) {
      els.details.addEventListener("click", function (event) {
        onPackClick(event);
      });
    }
    if (els.appliedView) {
      els.appliedView.addEventListener("click", function (event) {
        var opener = event.target.closest("[data-open]");
        if (!opener) return;
        openDetails(opener.getAttribute("data-open"), opener);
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
      queueSync();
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
      }
    });
  }

  function init() {
    els = {
      app: $("swipe-app"),
      status: $("sync-status"),
      live: $("action-status"),
      goalCount: $("goal-count"),
      goalRing: $("goal-ring"),
      openLeft: $("open-left"),
      goalValue: $("goal-ring-value"),
      quick: $("quick-filters"),
      tabs: document.querySelector(".view-tabs"),
      appliedView: $("applied-view"),
      confirm: $("confirm-sheet"),
      confirmMessage: $("confirm-message"),
      confirmOk: $("confirm-ok"),
      confirmCancel: $("confirm-cancel"),
      filters: $("filters"),
      savedList: $("saved-list"),
      appliedList: $("applied-list"),
      deck: $("deck"),
      actions: $("actions"),
      gate: $("goal-gate"),
      gateTitle: $("goal-gate-title"),
      more: $("review-more"),
      note: $("menu-note"),
      menuSync: $("menu-sync"),
      connect: $("btn-connect"),
      exportBtn: $("btn-export"),
      celebrate: $("celebrate"),
      menu: $("menu-sheet"),
      menuBtn: $("menu-btn"),
      details: $("details-sheet"),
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
