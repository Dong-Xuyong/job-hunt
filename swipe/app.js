/**
 * Swipe Jobs — phone deck. Reads swipe/data/latest.json, and, when the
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
  var filters = { stack: "any", size: "any", growth: "any" };
  var tab = "today";
  var salaryFor = null;
  var syncing = false;
  var syncQueued = false;
  var drag = null;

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
    if (els.status) els.status.textContent = text || "";
  }

  function goal() {
    return SJ.goalOf(feed);
  }

  function count() {
    return SJ.todayCount(state, today());
  }

  function paintProgress() {
    var done = count();
    var target = goal();
    var capped = Math.min(done, target);
    var pct = target ? Math.round((capped / target) * 100) : 0;
    var extra = Math.max(0, done - target);
    els.progressText.textContent = "Today · " + done + " / " + target;
    els.progressFill.style.width = pct + "%";
    els.progressBar.setAttribute("aria-valuemax", String(target));
    els.progressBar.setAttribute("aria-valuenow", String(capped));
    els.goalCount.textContent = done + "/" + target;
    els.goalRing.setAttribute(
      "aria-label",
      done + " of " + target + " roles reviewed today"
    );
    var length = 289.027;
    var offset = length * (1 - capped / target);
    els.goalValue.style.strokeDashoffset = String(offset);
    els.goalRing.classList.toggle("is-complete", done >= target);
    if (extra > 0) {
      els.goalExtra.hidden = false;
      els.goalExtra.textContent = "+" + extra;
    } else {
      els.goalExtra.hidden = true;
      els.goalExtra.textContent = "";
    }
  }

  function chipRow(facet, label) {
    var options = SJ.facetOptions(feed.jobs, facet);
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
    els.filters.innerHTML =
      chipRow("stack", "Stack") + chipRow("size", "Size") + chipRow("growth", "Growth");
  }

  function paintTabs() {
    document.querySelectorAll("[data-tab]").forEach(function (button) {
      var on = button.getAttribute("data-tab") === tab;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
      if (on) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function sourceLine(job) {
    var age = SJ.ageLabel(job.seenAt, today());
    var source = job.source || "Source not recorded";
    return age ? source + " · " + age : source;
  }

  function stackHtml(job) {
    var chips = Array.isArray(job.stack) ? job.stack.filter(Boolean) : [];
    if (!chips.length && !job.growth && !job.size) {
      return '<p class="card-line">Stack, growth, and size: not recorded</p>';
    }
    var html = "";
    if (!chips.length) html += '<p class="card-line">Stack: not recorded</p>';
    else {
      html +=
        '<ul class="stack" aria-label="Tech stack">' +
        chips
          .map(function (chip) {
            return "<li>" + escapeHtml(chip) + "</li>";
          })
          .join("") +
        "</ul>";
    }
    html += '<p class="card-line">Growth: ' + escapeHtml(job.growth || "not recorded") + "</p>";
    html += '<p class="card-line">Size: ' + escapeHtml(job.size || "not recorded") + "</p>";
    return html;
  }

  function salaryHtml(job, open) {
    if (!open) {
      return (
        '<button type="button" class="salary" data-salary aria-expanded="false">Salary ▸ tap to show</button>'
      );
    }
    var text = SJ.salaryText(job);
    return (
      '<button type="button" class="salary is-open" data-salary aria-expanded="true">Salary ▾ ' +
      escapeHtml(text || "Not listed") +
      "</button>"
    );
  }

  function linkHtml(job) {
    var href = SJ.safeHttpUrl(job.url);
    var label = sourceLine(job);
    if (!href) return '<p class="source">' + escapeHtml(label) + "</p>";
    return (
      '<p class="source"><a href="' +
      escapeHtml(href) +
      '" target="_blank" rel="noopener noreferrer">' +
      escapeHtml(label) +
      "</a></p>"
    );
  }

  function pipelineHtml(job) {
    if (!job.pipelineStage) return "";
    return (
      '<p class="pipeline">Career pipeline: ' + escapeHtml(job.pipelineStage) + "</p>"
    );
  }

  function cardHtml(job, record) {
    var score =
      typeof job.fitScore === "number" ? "Fit " + job.fitScore + "%" : "Fit not scored";
    var status = "";
    if (record && record.status) {
      var when = record.appliedOn ? "Applied " + record.appliedOn : "Date applied not recorded";
      status =
        '<p class="applied-meta">' +
        escapeHtml(when) +
        "</p>" +
        '<label class="status-field">Status' +
        '<select data-status="' +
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
        "</select></label>";
    }
    return (
      '<article class="role dx-card" data-id="' +
      escapeHtml(job.id) +
      '">' +
      "<h2>" +
      escapeHtml(job.title) +
      "</h2>" +
      '<p class="company">' +
      escapeHtml(job.company) +
      "</p>" +
      '<p class="where">' +
      escapeHtml(job.locationLabel || "Location not recorded") +
      "</p>" +
      stackHtml(job) +
      '<p class="fit"><strong>' +
      escapeHtml(score) +
      "</strong></p>" +
      '<p class="fit-note">' +
      escapeHtml(job.fitNote || "No fit note was recorded.") +
      "</p>" +
      pipelineHtml(job) +
      salaryHtml(job, salaryFor === job.id) +
      linkHtml(job) +
      status +
      "</article>"
    );
  }

  function paintBanner() {
    if (!feed) return;
    if (feed.coverage === "shortlist+career") {
      els.banner.textContent =
        "Private feed loaded from progress-sync. Saved and Applied sync with jobs-swipe/state.json when GitHub is connected.";
      return;
    }
    els.banner.textContent =
      "Showing the 23 Jul 2026 public shortlist (" +
      feed.jobs.length +
      " roles). Connect GitHub to load career-pipeline roles and to sync Saved and Applied.";
  }

  function paintConnect() {
    var connected = window.GhSync && GhSync.hasToken && GhSync.hasToken();
    els.connect.textContent = connected ? "Sync" : "Connect";
  }

  function currentDeck() {
    return SJ.deckJobs(feed.jobs, state, filters);
  }

  function paintGate(show) {
    els.gate.hidden = !show;
    if (!show) return;
    var target = goal();
    els.gateTitle.textContent = "Daily goal complete. " + target + "/" + target + ".";
  }

  function paint() {
    if (!feed) return;
    paintProgress();
    paintFilters();
    paintTabs();
    paintBanner();
    paintConnect();
    var gated = tab === "today" && SJ.shouldGate(state, today(), goal());
    paintGate(gated);
    els.actions.hidden = tab !== "today" || gated;
    els.hint.hidden = tab !== "today" || gated;

    if (tab === "saved") {
      var saved = SJ.jobsByIds(feed.jobs, state.saved).filter(function (row) {
        return SJ.matchesFilters(row.job, filters);
      });
      els.deck.innerHTML = saved.length
        ? saved
            .map(function (row) {
              return cardHtml(row.job, null);
            })
            .join("")
        : '<p class="empty dx-card">No saved roles for these filters. Save is the shortlist for your coaches.</p>';
      return;
    }

    if (tab === "applied") {
      var applied = SJ.jobsByIds(feed.jobs, state.applied).filter(function (row) {
        return SJ.matchesFilters(row.job, filters);
      });
      els.deck.innerHTML = applied.length
        ? applied
            .map(function (row) {
              return cardHtml(row.job, row.record);
            })
            .join("")
        : '<p class="empty dx-card">No applications yet. Applied only updates your tracker. It does not submit an application.</p>';
      return;
    }

    if (gated) {
      els.deck.innerHTML = "";
      return;
    }
    var deck = currentDeck();
    if (!deck.length) {
      els.deck.innerHTML =
        '<p class="empty dx-card">No roles left in this feed for these filters. Saved and Applied are on the other tabs.</p>';
      els.actions.hidden = true;
      return;
    }
    els.deck.innerHTML = cardHtml(deck[0], null);
  }

  function act(action) {
    var deck = currentDeck();
    if (!deck.length || SJ.shouldGate(state, today(), goal())) return;
    var before = SJ.todayCount(state, today());
    salaryFor = null;
    state = SJ.decide(state, deck[0].id, action, today(), new Date());
    persist();
    var crossed = before < goal() && SJ.todayCount(state, today()) >= goal();
    paint();
    if (crossed) {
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
    var card = event.target.closest(".role");
    if (!card || tab !== "today" || els.gate.hidden === false) return;
    if (event.target.closest("a, button, select, label")) return;
    drag = {
      id: card.getAttribute("data-id"),
      x: event.clientX,
      y: event.clientY,
      card: card,
    };
    card.setPointerCapture && card.setPointerCapture(event.pointerId);
  }

  function moveDrag(event) {
    if (!drag) return;
    var dx = event.clientX - drag.x;
    var dy = event.clientY - drag.y;
    drag.card.style.transform = "translate(" + dx + "px, " + dy + "px)";
    drag.dx = dx;
    drag.dy = dy;
  }

  function endDrag() {
    if (!drag) return;
    var dx = drag.dx || 0;
    var dy = drag.dy || 0;
    var card = drag.card;
    drag = null;
    card.style.transform = "";
    if (dy < -SWIPE_PX && Math.abs(dy) > Math.abs(dx)) act("applied");
    else if (dx > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) act("save");
    else if (dx < -SWIPE_PX && Math.abs(dx) > Math.abs(dy)) act("skip");
  }

  function bind() {
    els.filters.addEventListener("click", function (event) {
      var button = event.target.closest("[data-facet]");
      if (!button) return;
      filters[button.getAttribute("data-facet")] = button.getAttribute("data-value");
      salaryFor = null;
      paint();
    });
    document.querySelectorAll("[data-tab]").forEach(function (button) {
      button.addEventListener("click", function () {
        tab = button.getAttribute("data-tab");
        salaryFor = null;
        paint();
      });
    });
    els.actions.addEventListener("click", function (event) {
      var button = event.target.closest("[data-action]");
      if (!button) return;
      act(button.getAttribute("data-action"));
    });
    els.deck.addEventListener("click", function (event) {
      if (event.target.closest("[data-salary]")) {
        var role = event.target.closest(".role");
        var id = role ? role.getAttribute("data-id") : "";
        salaryFor = salaryFor === id ? null : id;
        paint();
      }
    });
    els.deck.addEventListener("change", function (event) {
      var select = event.target.closest("[data-status]");
      if (!select) return;
      state = SJ.setAppliedStatus(state, select.getAttribute("data-status"), select.value, new Date());
      persist();
      paint();
      queueSync();
    });
    els.more.addEventListener("click", function () {
      state = SJ.dismissGate(state, today(), new Date());
      persist();
      paint();
      queueSync();
    });
    els.connect.addEventListener("click", onConnect);
    els.exportBtn.addEventListener("click", exportState);
    els.deck.addEventListener("pointerdown", bindDrag);
    els.deck.addEventListener("pointermove", moveDrag);
    els.deck.addEventListener("pointerup", endDrag);
    els.deck.addEventListener("pointercancel", endDrag);
    document.addEventListener("keydown", function (event) {
      if (tab !== "today") return;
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
      status: $("sync-status"),
      progressText: $("progress-text"),
      progressFill: $("progress-fill"),
      progressBar: $("progress-bar"),
      goalRing: $("goal-ring"),
      goalValue: $("goal-ring-value"),
      goalCount: $("goal-count"),
      goalExtra: $("goal-extra"),
      filters: $("filters"),
      deck: $("deck"),
      actions: $("actions"),
      hint: $("swipe-hint"),
      gate: $("goal-gate"),
      gateTitle: $("goal-gate-title"),
      more: $("review-more"),
      banner: $("feed-banner"),
      connect: $("btn-connect"),
      exportBtn: $("btn-export"),
      celebrate: $("celebrate"),
    };
    loadLocal();
    bind();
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
          '<p class="empty dx-card">' +
          escapeHtml(err && err.message ? err.message : "Could not load jobs") +
          "</p>";
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
