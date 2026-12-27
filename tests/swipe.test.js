/**
 * Swipe Jobs feed + deck rules. No browser required.
 *   node tests/swipe.test.js
 */
"use strict";

var assert = require("assert");
var fs = require("fs");
var path = require("path");
var SJ = require("../swipe/logic.js");

var root = path.join(__dirname, "..");
var shortlist = JSON.parse(fs.readFileSync(path.join(root, "data/shortlist.json"), "utf8"));
var feed = JSON.parse(fs.readFileSync(path.join(root, "swipe/data/latest.json"), "utf8"));

function day(iso) {
  return new Date(iso);
}

var errors = SJ.validateFeed(feed);
assert.deepStrictEqual(errors, [], errors.join("; "));
assert.strictEqual(feed.coverage, "shortlist");
assert.strictEqual(feed.dailyGoal, 15);
assert.strictEqual(feed.app, "jobs-swipe");
assert.strictEqual(feed.schemaVersion, 1);

var allowed = {};
var dupes = {};
shortlist.jobs.forEach(function (job) {
  if (allowed[job.id]) dupes[job.id] = true;
  else allowed[job.id] = job;
});
assert.strictEqual(feed.jobs.length, Object.keys(allowed).length);
feed.jobs.forEach(function (job) {
  var source = allowed[job.id];
  assert.ok(source, "unknown company/role id " + job.id);
  assert.strictEqual(job.company, source.company);
  assert.strictEqual(job.title, source.title);
  assert.strictEqual(job.salary, null);
  assert.strictEqual(job.fitScore, null);
  assert.strictEqual(job.growth, null);
  assert.strictEqual(job.size, null);
  assert.deepStrictEqual(job.stack, []);
  assert.strictEqual(job.seenAt, "2026-07-23");
  assert.strictEqual(job.origin, "shortlist");
  assert.ok(job.fitNote.indexOf("Priority " + source.priority) === 0);
  assert.ok(job.fitNote.indexOf("gmail") === -1);
  assert.ok(job.fitNote.indexOf("hunt/") === -1);
  if (source.location) assert.strictEqual(job.locationLabel, source.location);
  else assert.strictEqual(job.locationLabel, "Location not recorded");
});
assert.ok(dupes["wayve-machine-learning-engineer"]);
var wayve = feed.jobs.filter(function (job) {
  return job.id === "wayve-machine-learning-engineer";
});
assert.strictEqual(wayve.length, 1);
assert.ok(wayve[0].fitNote.indexOf("Priority B") !== -1);

assert.strictEqual(SJ.daysBetween("2026-07-23", "2026-12-14"), 144);
assert.strictEqual(SJ.ageLabel("2026-12-14", "2026-12-14"), "today");
assert.strictEqual(SJ.ageLabel("2026-12-13", "2026-12-14"), "1d ago");
assert.strictEqual(SJ.ageLabel("2026-12-01", "2026-12-14"), "13d ago");
assert.strictEqual(SJ.lisbonOffset(day("2026-12-14T12:00:00Z")), "+00:00");
assert.strictEqual(SJ.lisbonOffset(day("2026-07-23T12:00:00Z")), "+01:00");
assert.ok(SJ.lisbonStamp(day("2026-12-14T18:30:00Z")).indexOf("+00:00") !== -1);

var jobs = [
  { id: "a", title: "A", company: "A", stack: ["Azure"], growth: null, size: null },
  { id: "b", title: "B", company: "B", stack: [], growth: "Associate track possible", size: "50–200" },
];
assert.strictEqual(SJ.matchesFilters(jobs[0], { stack: "Azure" }), true);
assert.strictEqual(SJ.matchesFilters(jobs[1], { stack: "Azure" }), false);
assert.strictEqual(SJ.matchesFilters(jobs[1], { stack: SJ.UNRECORDED }), true);
assert.strictEqual(SJ.matchesFilters(jobs[0], { growth: SJ.UNRECORDED }), true);
assert.strictEqual(SJ.matchesFilters(jobs[1], { size: "50–200" }), true);

var state = SJ.emptyState();
var noon = day("2026-12-14T12:00:00Z");
state = SJ.decide(state, "a", "skip", "2026-12-14", noon);
state = SJ.decide(state, "b", "save", "2026-12-14", noon);
assert.strictEqual(SJ.todayCount(state, "2026-12-14"), 2);
assert.strictEqual(SJ.deckJobs(jobs, state, {}).length, 0);
assert.strictEqual(state.saved.length, 1);
assert.strictEqual(state.skipped.length, 1);
state = SJ.decide(state, "b", "applied", "2026-12-14", noon);
assert.strictEqual(state.saved.length, 0);
assert.strictEqual(state.applied[0].status, "applied");
assert.strictEqual(state.applied[0].appliedOn, "2026-12-14");
assert.strictEqual(SJ.todayCount(state, "2026-12-14"), 2);
state = SJ.setAppliedStatus(state, "b", "interview", noon);
assert.strictEqual(state.applied[0].status, "interview");
state = SJ.setAppliedStatus(state, "b", "nope", noon);
assert.strictEqual(state.applied[0].status, "interview");

var goalState = SJ.emptyState();
for (var i = 0; i < 15; i++) {
  goalState = SJ.decide(goalState, "j" + i, "skip", "2026-12-14", noon);
}
assert.strictEqual(SJ.shouldGate(goalState, "2026-12-14", 15), true);
goalState = SJ.dismissGate(goalState, "2026-12-14", noon);
assert.strictEqual(SJ.shouldGate(goalState, "2026-12-14", 15), false);

var remote = SJ.emptyState();
remote.applied = [
  { id: "keep", appliedOn: "2026-12-01", status: "applied", updatedAt: "2026-12-01T17:14:00+00:00" },
];
var local = SJ.emptyState();
local.saved = [{ id: "new", savedAt: "2026-12-14T18:00:00+00:00", updatedAt: "2026-12-14T18:00:00+00:00" }];
var merged = SJ.mergeState(null, local, remote);
assert.strictEqual(merged.applied.length, 1);
assert.strictEqual(merged.saved.length, 1);

var base = SJ.clone(merged);
var deleted = SJ.clone(merged);
deleted.saved = [];
var again = SJ.mergeState(base, deleted, remote);
assert.strictEqual(again.saved.length, 0);
assert.strictEqual(again.applied.length, 1);

assert.strictEqual(SJ.safeHttpUrl("https://jobs.ashbyhq.com/pleo/abc"), "https://jobs.ashbyhq.com/pleo/abc");
assert.strictEqual(SJ.safeHttpUrl("javascript:alert(1)"), null);
assert.strictEqual(SJ.salaryText({ salary: null }), null);
assert.strictEqual(SJ.salaryText({ salary: { label: "€35–45k" } }), "€35–45k");

assert.strictEqual(SJ.shownText(null), "");
assert.strictEqual(SJ.shownText("  "), "");
assert.strictEqual(SJ.shownText("not recorded"), "");
assert.strictEqual(SJ.shownText("Location not recorded"), "");
assert.strictEqual(SJ.shownText("No fit note was recorded."), "");
assert.strictEqual(SJ.fitSummary("Priority A.", 140), "Priority A.");
assert.strictEqual(SJ.fitSummary("not recorded", 140), "");
var words = [];
for (var n = 0; n < 80; n++) words.push("alpha");
var summary = SJ.fitSummary(words.join(" "), 140);
assert.ok(summary.length <= 140, summary);
assert.strictEqual(summary.slice(-1), "…");
assert.strictEqual(SJ.whereLine({ place: "Lisbon / Porto", mode: "Hybrid" }), "Lisbon / Porto · Hybrid");
assert.strictEqual(SJ.whereLine({ place: "Remote", mode: "Remote" }), "Remote");
assert.strictEqual(SJ.whereLine({ locationLabel: "Location not recorded", mode: null }), "");
assert.strictEqual(SJ.whereLine({ locationLabel: "Barcelona", mode: "Hybrid" }), "Barcelona · Hybrid");
assert.strictEqual(
  SJ.whereLine({ locationLabel: "Remote Europe incl. Portugal", mode: "Remote" }),
  "Remote Europe incl. Portugal"
);
var hiddenFields = SJ.detailFields({
  locationLabel: "Location not recorded",
  stack: [],
  growth: null,
  size: "",
  fitNote: "Priority A on the shortlist.",
  fitScore: null,
  salary: null,
  source: "Ashby",
  url: "https://example.com/a",
  pipelineStage: "",
});
assert.strictEqual(hiddenFields.where, undefined);
assert.strictEqual(hiddenFields.stack, undefined);
assert.strictEqual(hiddenFields.growth, undefined);
assert.strictEqual(hiddenFields.size, undefined);
assert.strictEqual(hiddenFields.pipeline, undefined);
assert.strictEqual(hiddenFields.salary, undefined);
assert.strictEqual(hiddenFields.fitScore, undefined);
assert.strictEqual(hiddenFields.fitNote, "Priority A on the shortlist.");
assert.strictEqual(hiddenFields.source, "Ashby");
assert.strictEqual(hiddenFields.url, "https://example.com/a");
assert.deepStrictEqual(SJ.detailFields(null), {});
var rich = SJ.detailFields({
  stack: ["Azure", "", "not recorded"],
  growth: "Associate track",
  size: "50–200",
  pipelineStage: "Screen",
  salary: { label: "€35–45k" },
  fitScore: 80,
  url: "javascript:alert(1)",
  source: "X",
});
assert.deepStrictEqual(rich.stack, ["Azure"]);
assert.strictEqual(rich.growth, "Associate track");
assert.strictEqual(rich.size, "50–200");
assert.strictEqual(rich.pipeline, "Screen");
assert.strictEqual(rich.salary, "€35–45k");
assert.strictEqual(rich.fitScore, 80);
assert.strictEqual(rich.url, undefined);
assert.strictEqual(SJ.sourceLabel({ source: "Ashby", seenAt: "2026-12-14" }, "2026-12-14"), "Ashby · today");
assert.strictEqual(SJ.sourceLabel({ source: "not recorded", seenAt: "2026-12-14" }, "2026-12-14"), "");

function readText(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}
var swipeHtml = readText("swipe/index.html");
var boardHtml = readText("index.html");
var appSrc = readText("swipe/app.js");
var swipeCss = readText("swipe/styles.css");
var boardCss = readText("styles.css");
assert.ok(swipeHtml.indexOf('href="https://dong-xuyong.github.io/"') !== -1);
assert.ok(swipeHtml.indexOf('class="dx-title-link"') !== -1);
assert.ok(swipeHtml.indexOf('aria-label="Back to Hub"') !== -1);
assert.ok(swipeHtml.indexOf('title="Back to Hub"') !== -1);
assert.ok(swipeHtml.indexOf(">Jobs</a>") !== -1);
assert.strictEqual(swipeHtml.indexOf("← Hub"), -1);
assert.strictEqual(swipeHtml.indexOf("hub-back"), -1);
assert.strictEqual(swipeHtml.indexOf("Back to apps hub"), -1);
assert.strictEqual(swipeHtml.indexOf("dx-home"), -1);
assert.ok(swipeHtml.indexOf('id="home-view"') !== -1);
assert.ok(swipeHtml.indexOf('data-tab="home"') !== -1);
assert.ok(swipeHtml.indexOf('data-tab="outreach"') !== -1);
assert.ok(swipeHtml.indexOf('data-tab="track"') !== -1);
assert.strictEqual(swipeHtml.indexOf('id="goal-ring"'), -1);
assert.strictEqual(swipeHtml.indexOf("0/15"), -1);
assert.ok(swipeHtml.indexOf('data-tab="deck"') !== -1);
assert.ok(swipeHtml.indexOf('id="confirm-ok"') !== -1);
assert.ok(swipeHtml.indexOf('id="confirm-cancel"') !== -1);
assert.ok(swipeHtml.indexOf('id="quick-filters"') !== -1);
assert.ok(swipeHtml.indexOf('id="applied-view"') !== -1);
assert.strictEqual(swipeHtml.indexOf('data-action="applied"'), -1);
assert.ok(swipeHtml.indexOf('data-action="skip"') !== -1);
assert.ok(swipeHtml.indexOf('data-action="save"') !== -1);
assert.ok(swipeHtml.indexOf('id="fullscreen-btn"') !== -1);
assert.ok(swipeHtml.indexOf('aria-label="Full screen"') !== -1);
assert.ok(appSrc.indexOf("Salary · tap to show") !== -1);
assert.ok(appSrc.indexOf("requestFullscreen") !== -1);
assert.ok(appSrc.indexOf("jobs-fullscreen") !== -1);
assert.ok(appSrc.indexOf('act("applied")') !== -1);
assert.strictEqual(appSrc.toLowerCase().indexOf("not recorded"), -1);
assert.ok(appSrc.indexOf('STATE_PATH = "jobs-swipe/state"') !== -1);
assert.ok(appSrc.indexOf('FEED_PATH = "jobs-swipe/latest"') !== -1);
assert.ok(appSrc.indexOf("GhSync.sync(STATE_PATH") !== -1);
assert.ok(swipeCss.indexOf("jobs-fullscreen") !== -1);
assert.ok(swipeCss.indexOf("100dvh") !== -1);
assert.ok(swipeCss.indexOf(".dx-title-link") !== -1);
assert.ok(swipeCss.indexOf("text-decoration: none") !== -1);
assert.ok(swipeCss.indexOf(".dx-title-link:hover") !== -1);
assert.ok(swipeCss.indexOf(".dx-title-link:active") !== -1);
assert.strictEqual(swipeCss.indexOf(".hub-back"), -1);
assert.ok(swipeCss.indexOf("min-height: 52px") !== -1);
assert.ok(boardHtml.indexOf('href="https://dong-xuyong.github.io/"') !== -1);
assert.ok(boardHtml.indexOf('class="dx-title-link"') !== -1);
assert.ok(boardHtml.indexOf('aria-label="Back to Hub"') !== -1);
assert.ok(boardHtml.indexOf('title="Back to Hub"') !== -1);
assert.ok(boardHtml.indexOf(">Shortlist</a>") !== -1);
assert.strictEqual(boardHtml.indexOf("← Hub"), -1);
assert.strictEqual(boardHtml.indexOf("hub-back"), -1);
assert.strictEqual(boardHtml.indexOf("Back to apps hub"), -1);
assert.strictEqual(boardHtml.indexOf("dx-home"), -1);
assert.ok(boardCss.indexOf(".dx-title-link") !== -1);
assert.ok(boardCss.indexOf("text-decoration: none") !== -1);
assert.ok(boardCss.indexOf(".dx-title-link:hover") !== -1);
assert.ok(boardCss.indexOf(".dx-title-link:active") !== -1);
assert.ok(boardCss.indexOf("min-height: 44px") !== -1);

var keyrus = SJ.cardModel({
  title: "AI Engineer",
  company: "Keyrus Portugal",
  place: "Remote",
  mode: "Remote",
  locationLabel: "Portugal · Remote",
  stack: [],
  fitScore: 60,
  fitNote: "Portugal remote, with Lisbon/Madrid visits. Recorded 9 Nov 2026 with fit 6/10. Start Jan 2027. The agent noted it is consultative and likely wants prior client delivery. No pack yet.",
  salary: null,
  seenAt: "2026-11-09",
});
assert.strictEqual(keyrus.badge, "60");
assert.strictEqual(keyrus.score, 60);
assert.strictEqual(keyrus.company, "Keyrus Portugal");
assert.strictEqual(keyrus.where, "Portugal · Remote");
assert.strictEqual(keyrus.salary, "");
assert.strictEqual(keyrus.date, "9 Nov 2026");
assert.strictEqual(keyrus.chips.length, 0);
assert.strictEqual(keyrus.why.length, 0);
assert.strictEqual(keyrus.gaps.length, 0);
assert.ok(keyrus.summary.indexOf("Lisbon/Madrid") !== -1);
assert.ok(keyrus.summary.indexOf("not recorded") === -1);

var rich = SJ.cardModel({
  title: "Applied AI Engineer",
  company: "Example Labs",
  locationLabel: "Lisbon / Porto · Hybrid",
  mode: "Hybrid",
  stack: ["LangChain", "RAG", "Python", "AWS", "Vector databases", "not recorded"],
  fitScore: 70,
  priority: "A",
  salary: { label: "€35–45k" },
  seenAt: "2026-12-14",
  fitNote:
    "Lisbon hybrid role recorded with a prepared pack.\n" +
    "RAG and agent workflows match a hybrid RAG pipeline.\n" +
    "Gaps: production LangGraph, two years of employed Python, extra item.",
});
assert.strictEqual(rich.badge, "70");
assert.strictEqual(rich.salary, "€35–45k");
assert.strictEqual(rich.date, "14 Dec 2026");
assert.strictEqual(rich.summary, "Lisbon hybrid role recorded with a prepared pack.");
assert.deepStrictEqual(rich.why, ["RAG and agent workflows match a hybrid RAG pipeline."]);
assert.deepStrictEqual(rich.gaps, ["production LangGraph", "two years of employed Python"]);
assert.ok(rich.summary.indexOf("Gaps:") === -1);
var rag = rich.chips.filter(function (chip) { return chip.label === "RAG"; })[0];
var chain = rich.chips.filter(function (chip) { return chip.label === "LangChain"; })[0];
assert.strictEqual(rag.profile, true);
assert.strictEqual(chain.profile, false);
assert.ok(rich.chips.every(function (chip) { return chip.label !== "not recorded"; }));

var sparse = SJ.cardModel({
  title: "Senior GenAI Platform Engineer",
  company: "Pleo",
  locationLabel: "United Kingdom · Denmark · Portugal · Spain",
  stack: [],
  fitScore: null,
  salary: null,
  seenAt: "2026-07-23",
  fitNote: "Priority A on the 23 Jul 2026 shortlist. Portugal listed.",
});
assert.strictEqual(sparse.badge, "A");
assert.strictEqual(sparse.score, null);
assert.strictEqual(sparse.salary, "");
assert.strictEqual(sparse.date, "23 Jul 2026");
assert.ok(sparse.summary.indexOf("Portugal listed") !== -1);
assert.strictEqual(sparse.chips.filter(function (chip) { return chip.label === "GenAI"; }).length, 1);
assert.strictEqual(sparse.chips[0].profile, true);

var blankNote = SJ.cardModel({
  title: "AI Engineer",
  fitNote: "Priority A on the 23 Jul 2026 shortlist. No fit note was recorded on that scan.",
  stack: [],
});
assert.strictEqual(blankNote.badge, "A");
assert.ok(blankNote.summary.indexOf("No fit note") === -1);
assert.ok(blankNote.summary.indexOf("Priority A") !== -1);
assert.strictEqual(SJ.cardModel({ title: "RAG Engineer ragtime" }).chips.some(function (chip) {
  return chip.label === "RAG";
}), true);
assert.strictEqual(SJ.cardModel({ title: "ragtime only" }).chips.length, 0);
assert.strictEqual(SJ.cardModel({ fitNote: "Gap recorded: no measured eval metrics yet, and the posting asks 1-3 years." }).gaps.length, 2);

assert.ok(appSrc.indexOf("SJ.detailsHtml") !== -1);
assert.ok(appSrc.indexOf("detailsApplyHtml") !== -1);
assert.strictEqual(appSrc.indexOf("fitNote"), -1);
assert.strictEqual(appSrc.indexOf("fit-note-full"), -1);
assert.ok(swipeCss.indexOf("details-panel") !== -1);
assert.ok(swipeCss.indexOf("details-scroll") !== -1);
assert.ok(swipeCss.indexOf("details-dock") !== -1);
assert.ok(swipeCss.indexOf("min(412px, 100%)") !== -1);
assert.ok(swipeCss.indexOf("detail-missing") !== -1);
assert.ok(swipeCss.indexOf("details-apply-btn") !== -1);
assert.ok(swipeCss.indexOf("fact-row") !== -1);
assert.ok(swipeCss.indexOf("detail-card") !== -1);
assert.ok(swipeCss.indexOf(".fact-chip.is-go") !== -1);
assert.ok(swipeCss.indexOf(".fact-chip.is-none") !== -1);
assert.strictEqual(swipeCss.indexOf("fit-note-full"), -1);
assert.ok(swipeHtml.indexOf("details-panel") !== -1);
assert.ok(swipeHtml.indexOf('class="details-scroll"') !== -1);
assert.ok(swipeHtml.indexOf('id="details-apply"') !== -1);
assert.ok(swipeHtml.indexOf("styles.css?v=11") !== -1);
assert.ok(swipeHtml.indexOf("logic.js?v=10") !== -1);
assert.ok(swipeHtml.indexOf("app.js?v=10") !== -1);
assert.strictEqual(swipeHtml.indexOf("data-dong-theme-toggle"), -1);
assert.ok(swipeHtml.indexOf("../dong-ui/theme.js") !== -1);
assert.ok(swipeHtml.indexOf("dong-topbar nav-glass") !== -1);
assert.ok(swipeHtml.indexOf('title="Back to Hub"') !== -1);
assert.strictEqual(swipeHtml.indexOf("← Hub"), -1);
assert.ok(swipeHtml.indexOf('data-tab="list"') !== -1);
assert.ok(swipeHtml.indexOf('id="undo-btn"') !== -1);
assert.ok(swipeHtml.indexOf('id="attention-banner"') !== -1);
assert.ok(swipeHtml.indexOf('id="pulse-rail"') !== -1);
assert.ok(swipeCss.indexOf(".home-card") !== -1);
assert.ok(appSrc.indexOf("mailto:") === -1);
assert.ok(appSrc.indexOf("never sends") !== -1 || appSrc.indexOf("Drafts only") !== -1);
assert.ok(swipeCss.indexOf(".closed-badge") !== -1);
assert.ok(swipeCss.indexOf(".follow-up.is-overdue") !== -1);
assert.ok(swipeCss.indexOf(".overdue-pill") !== -1);
assert.ok(swipeCss.indexOf(".pack-link") !== -1);
assert.ok(swipeCss.indexOf(".confirm-sheet") !== -1);
assert.ok(swipeHtml.indexOf('id="details-apply"') > swipeHtml.indexOf('id="details-body"'));

function between(html, start, end) {
  var from = html.indexOf(start);
  assert.ok(from !== -1, "missing " + start);
  var to = end ? html.indexOf(end, from + start.length) : html.length;
  assert.ok(to > from, "missing " + end);
  return html.slice(from + start.length, to);
}

var secret = "INTERNAL-AGENT-NOTE do not show this pack path or Gaps: stealth gap phrase.";
var fullJob = {
  id: "full",
  title: "Applied AI Engineer",
  company: "Example Labs",
  place: "Lisbon",
  mode: "hybrid",
  locationLabel: "Lisbon / Porto",
  seniority: "Senior",
  summary: "Builds retrieval systems for support. Works with the product team on evals.",
  responsibilities: ["Own the RAG service", "Write evals"],
  fitReasons: ["RAG matches the profile", "Lisbon hybrid commute"],
  whyFits: ["Should not win over fitReasons"],
  gaps: ["No LangGraph in production"],
  deadline: "2026-12-31",
  packStatus: "ready",
  pipelineStage: "Screen",
  salary: "€70–90k",
  stack: ["LangChain", "RAG", "Python"],
  fitScore: 82,
  fitNote: secret,
  url: "https://example.com/jobs/ai?role=1&ref=2",
  seenAt: "2026-12-01",
};
var fullHtml = SJ.detailsHtml(fullJob);
var fullApply = SJ.detailsApplyHtml(fullJob);
var fullSheet = fullHtml + fullApply;
assert.ok(fullSheet.indexOf(secret) === -1);
assert.ok(fullSheet.indexOf("stealth gap") === -1);
assert.ok(fullSheet.indexOf("Should not win") === -1);
assert.ok(fullSheet.indexOf("Screen") === -1);
assert.strictEqual(fullSheet.split("not listed").length - 1, 0);
assert.ok(between(fullHtml, 'id="details-title"', 'data-fact="Salary"').indexOf("🎯 82%") !== -1);
assert.ok(between(fullHtml, 'id="details-title"', 'data-fact="Salary"').indexOf("Example Labs") !== -1);
assert.ok(between(fullHtml, 'id="details-title"', 'data-fact="Salary"').indexOf("Lisbon / Porto") !== -1);
assert.ok(between(fullHtml, 'id="details-title"', 'data-fact="Salary"').indexOf("1 Dec 2026") !== -1);
assert.ok(between(fullHtml, 'data-fact="Salary"', 'data-fact="Work mode"').indexOf("€70–90k") !== -1);
assert.ok(between(fullHtml, 'data-fact="Work mode"', 'data-fact="Seniority"').indexOf("Hybrid") !== -1);
assert.ok(between(fullHtml, 'data-fact="Seniority"', 'data-fact="Deadline"').indexOf("Senior") !== -1);
assert.ok(between(fullHtml, 'data-fact="Deadline"', 'data-fact="Pack status"').indexOf("31 Dec 2026") !== -1);
assert.ok(fullHtml.indexOf('class="fact-chip is-ready" data-fact="Pack status"') !== -1);
assert.ok(between(fullHtml, 'data-fact="Pack status"', "</ul>").indexOf("ready") !== -1);
assert.ok(fullHtml.indexOf('class="fact-row"') !== -1);
assert.ok(fullHtml.indexOf('class="detail-card is-why"') !== -1);
assert.ok(fullHtml.indexOf('class="detail-card is-gaps"') !== -1);
assert.ok(between(fullHtml, "📝 Summary", "📌 Responsibilities").indexOf("Builds retrieval systems") !== -1);
assert.ok(between(fullHtml, "📝 Summary", "📌 Responsibilities").indexOf(secret) === -1);
var duties = between(fullHtml, "📌 Responsibilities", "🧰 Skills");
assert.ok(duties.indexOf('class="detail-bullets"') !== -1);
assert.ok(duties.indexOf("Own the RAG service") !== -1);
assert.ok(duties.indexOf("Write evals") !== -1);
var skills = between(fullHtml, "🧰 Skills", "✅ Why it fits");
assert.ok(skills.indexOf('<ul class="stack">') !== -1);
assert.ok(skills.indexOf("RAG") !== -1);
assert.ok(skills.indexOf('class="is-profile"') !== -1);
assert.ok(skills.indexOf("LangChain") !== -1);
var why = between(fullHtml, "✅ Why it fits", "⚠️ Gaps");
assert.ok(why.indexOf("RAG matches the profile") !== -1);
assert.ok(why.indexOf("<li>") !== -1);
assert.ok(between(fullHtml, "⚠️ Gaps", "").indexOf("No LangGraph in production") !== -1);
assert.ok(fullApply.indexOf("Apply / open posting") !== -1);
assert.ok(fullApply.indexOf('target="_blank"') !== -1);
assert.ok(fullApply.indexOf('rel="noopener noreferrer"') !== -1);
assert.ok(fullApply.indexOf("https://example.com/jobs/ai?role=1&amp;ref=2") !== -1);
assert.ok(fullApply.indexOf("javascript:") === -1);
var orderLabels = [
  'data-fact="Salary"',
  'data-fact="Work mode"',
  'data-fact="Seniority"',
  'data-fact="Deadline"',
  'data-fact="Pack status"',
  "📝 Summary",
  "📌 Responsibilities",
  "🧰 Skills",
  "✅ Why it fits",
  "⚠️ Gaps",
];
var orderAt = -1;
orderLabels.forEach(function (label) {
  var at = fullHtml.indexOf(label);
  assert.ok(at > orderAt, label);
  orderAt = at;
});
assert.ok(fullSheet.indexOf("Apply / open posting") > orderAt);

[
  ["onsite", "Onsite"],
  ["hybrid", "Hybrid"],
  ["remote", "Remote"],
  ["ONSITE", "Onsite"],
  ["Onsite", "Onsite"],
  ["On-site", "Onsite"],
].forEach(function (pair) {
  var part = between(SJ.detailsHtml({ title: "Role", mode: pair[0] }), 'data-fact="Work mode"', 'data-fact="Seniority"');
  assert.ok(part.indexOf(pair[1]) !== -1, pair[0]);
  assert.ok(part.indexOf("not listed") === -1, pair[0]);
});

function salaryPart(salary) {
  return between(SJ.detailsHtml({ title: "Role", salary: salary }), 'data-fact="Salary"', 'data-fact="Work mode"');
}
assert.ok(salaryPart("€80k").indexOf("€80k") !== -1);
assert.ok(salaryPart({ label: "€35–45k" }).indexOf("€35–45k") !== -1);
assert.ok(salaryPart("Not listed").indexOf("not listed") !== -1);
assert.ok(salaryPart("Not listed").indexOf("Not listed") === -1);
assert.ok(salaryPart({ label: "Not listed" }).indexOf("not listed") !== -1);
assert.ok(salaryPart({ label: "  " }).indexOf("not listed") !== -1);
assert.ok(salaryPart("").indexOf("not listed") !== -1);
assert.ok(salaryPart("  ").indexOf("not listed") !== -1);
assert.ok(salaryPart(null).indexOf("not listed") !== -1);

assert.ok(
  between(SJ.detailsHtml({ title: "Role", whyFits: ["Ships RAG"], fitNote: secret }), "✅ Why it fits", "⚠️ Gaps").indexOf(
    "Ships RAG"
  ) !== -1
);
assert.ok(
  between(
    SJ.detailsHtml({ title: "Role", fitReasons: null, whyFits: ["Fallback reason"], fitNote: secret }),
    "✅ Why it fits",
    "⚠️ Gaps"
  ).indexOf("Fallback reason") !== -1
);
assert.ok(
  between(SJ.detailsHtml({ title: "Role", fitReasons: [], whyFits: ["From why"] }), "✅ Why it fits", "⚠️ Gaps").indexOf(
    "From why"
  ) === -1
);
assert.ok(
  between(SJ.detailsHtml({ title: "Role", fitReasons: [], whyFits: ["From why"] }), "✅ Why it fits", "⚠️ Gaps").indexOf(
    "not listed"
  ) !== -1
);

function packPart(job) {
  var html = SJ.detailsHtml(job);
  var at = html.indexOf('data-fact="Pack status"');
  assert.ok(at !== -1);
  return html.slice(Math.max(0, at - 80), html.indexOf("</li>", at));
}
assert.ok(packPart({ title: "Role", packStatus: "none", pipelineStage: "Screen" }).indexOf("not started") !== -1);
assert.ok(packPart({ title: "Role", packStatus: "none", pipelineStage: "Screen" }).indexOf("is-none") !== -1);
assert.ok(packPart({ title: "Role", packStatus: "none", pipelineStage: "Screen" }).indexOf("Screen") === -1);
assert.ok(packPart({ title: "Role", packStatus: "NONE" }).indexOf("is-none") !== -1);
assert.ok(packPart({ title: "Role", packStatus: "not started" }).indexOf("is-none") !== -1);
assert.ok(packPart({ title: "Role", packStatus: "not started" }).indexOf("not started") !== -1);
assert.ok(packPart({ title: "Role", packStatus: "ready" }).indexOf("is-ready") !== -1);
assert.ok(packPart({ title: "Role", packStatus: "applied" }).indexOf("is-go") !== -1);
assert.ok(packPart({ title: "Role", packStatus: "submitted" }).indexOf("is-go") !== -1);
assert.ok(packPart({ title: "Role", packStatus: "drafted" }).indexOf("drafted") !== -1);
assert.ok(packPart({ title: "Role", pipelineStage: "Screen" }).indexOf("Screen") !== -1);
assert.ok(packPart({ title: "Role" }).indexOf("is-missing") !== -1);
assert.ok(packPart({ title: "Role" }).indexOf("not listed") !== -1);

var bare = {
  title: "AI Engineer",
  company: "N26",
  fitNote: secret,
  salary: null,
  mode: "",
  seniority: null,
  summary: "",
  responsibilities: [],
  fitReasons: [],
  gaps: [],
  deadline: null,
  stack: [],
  fitScore: null,
  url: "",
  pipelineStage: null,
};
var bareHtml = SJ.detailsHtml(bare);
var bareApply = SJ.detailsApplyHtml(bare);
assert.strictEqual(bareHtml.split("not listed").length - 1, 15);
assert.strictEqual(bareHtml.split('class="fact-chip is-missing"').length - 1, 6);
assert.ok(bareApply.indexOf("not listed") !== -1);
assert.ok(bareApply.indexOf("details-apply-btn") === -1);
assert.ok((bareHtml + bareApply).indexOf(secret) === -1);
assert.ok((bareHtml + bareApply).indexOf("stealth gap") === -1);
assert.ok(bareHtml.indexOf("🎯") === -1);
assert.ok(between(bareHtml, 'data-fact="Salary"', 'data-fact="Work mode"').indexOf("is-missing") !== -1);
assert.ok(between(bareHtml, "📝 Summary", "📌 Responsibilities").indexOf("not listed") !== -1);
assert.ok(between(bareHtml, "🧰 Skills", "✅ Why it fits").indexOf("fact-chip is-missing") !== -1);
assert.ok(bareHtml.indexOf('class="detail-card is-gaps"') !== -1);
assert.ok(bareHtml.indexOf('class="detail-card is-why"') !== -1);
assert.ok(between(bareHtml, "⚠️ Gaps", "").indexOf("not listed") !== -1);

var noteOnly = SJ.detailsHtml({
  title: "AI Engineer",
  fitNote: "Gaps: production LangGraph, two years of Python. Priority A internal note.",
});
assert.ok(noteOnly.indexOf("production LangGraph") === -1);
assert.ok(noteOnly.indexOf("Priority A") === -1);
assert.ok(between(noteOnly, "📝 Summary", "📌 Responsibilities").indexOf("not listed") !== -1);

var nasty = SJ.detailsHtml({
  title: '"><img src=x onerror=alert(1)>',
  company: "A & B",
  summary: "<b>bold</b>",
  responsibilities: ["<script>alert(1)</script>"],
  fitReasons: ["it's a fit"],
});
assert.ok(nasty.indexOf("<script>") === -1);
assert.ok(nasty.indexOf("<img") === -1);
assert.ok(nasty.indexOf("&lt;b&gt;bold&lt;/b&gt;") !== -1);
assert.ok(nasty.indexOf("A &amp; B") !== -1);
assert.ok(nasty.indexOf("it&#39;s a fit") !== -1);
assert.ok(SJ.detailsApplyHtml({ url: "javascript:alert(1)", fitNote: secret }).indexOf("not listed") !== -1);
assert.ok(SJ.detailsApplyHtml({ url: "javascript:alert(1)" }).indexOf("javascript:") === -1);
assert.ok(SJ.detailsHtml(null).indexOf("no longer in the feed") !== -1);

feed.jobs.forEach(function (job) {
  var html = SJ.detailsHtml(job) + SJ.detailsApplyHtml(job);
  if (job.fitNote) assert.ok(html.indexOf(job.fitNote) === -1, job.id);
  assert.ok(between(SJ.detailsHtml(job), "📝 Summary", "📌 Responsibilities").indexOf("Priority") === -1, job.id);
  if (job.url && job.url.indexOf("&") === -1) {
    assert.ok(SJ.detailsApplyHtml(job).indexOf(job.url) !== -1, job.id);
  }
});

var requestSrc = between(appSrc, "function requestPackAction", "function cancelPending");
assert.strictEqual(requestSrc.indexOf("commitPackDecision"), -1);
assert.strictEqual(requestSrc.indexOf("queueSync"), -1);
assert.strictEqual(requestSrc.indexOf("persist("), -1);
var cancelSrc = between(appSrc, "function cancelPending", "function confirmPending");
assert.strictEqual(cancelSrc.indexOf("commitPackDecision"), -1);
assert.strictEqual(cancelSrc.indexOf("queueSync"), -1);
assert.strictEqual(cancelSrc.indexOf("persist("), -1);
var confirmSrc = between(appSrc, "function confirmPending", "function onFilterClick");
assert.ok(confirmSrc.indexOf("SJ.commitPackDecision(state, request, true,") !== -1);
assert.ok(confirmSrc.indexOf("SJ.markSubmitted") !== -1);
assert.ok(confirmSrc.indexOf("persist()") !== -1);
assert.ok(confirmSrc.indexOf("queueSync()") > confirmSrc.indexOf("if (!result.wrote) return"));

var tierJobs = [
  { id: "other", title: "Other", company: "C", locationLabel: "Barcelona", fitScore: 99 },
  { id: "lisbon-low", title: "Lisbon low", company: "C", locationLabel: "Lisbon", fitScore: 10 },
  { id: "braga", title: "Braga", company: "C", locationLabel: "Braga", fitScore: 20 },
  { id: "porto", title: "Porto", company: "C", place: "Porto", fitScore: 80 },
  { id: "remote-high", title: "Remote high", company: "C", mode: "Remote", locationLabel: "Portugal · Remote", fitScore: 70 },
  { id: "remote-low", title: "Remote low", company: "C", locationLabel: "Remote Europe", fitScore: 30 },
  { id: "oeiras", title: "Oeiras", company: "C", locationLabel: "Oeiras", fitScore: 90 },
  { id: "north", title: "North", company: "C", locationLabel: "North Portugal", fitScore: 40 },
  { id: "both", title: "Both", company: "C", locationLabel: "Lisbon / Porto", fitScore: 15 },
  { id: "guimaraes", title: "Guimaraes", company: "C", place: "Guimarães", fitScore: 55 },
  { id: "lisbon-remote", title: "Lisbon remote", company: "C", locationLabel: "Lisbon", mode: "Remote", fitScore: 61 },
];
assert.strictEqual(SJ.locationTier(tierJobs[2]), 1);
assert.strictEqual(SJ.locationTier(tierJobs[3]), 1);
assert.strictEqual(SJ.locationTier(tierJobs[7]), 1);
assert.strictEqual(SJ.locationTier(tierJobs[8]), 1);
assert.strictEqual(SJ.locationTier(tierJobs[9]), 1);
assert.strictEqual(SJ.locationTier(tierJobs[4]), 2);
assert.strictEqual(SJ.locationTier(tierJobs[10]), 2);
assert.strictEqual(SJ.locationTier(tierJobs[1]), 3);
assert.strictEqual(SJ.locationTier(tierJobs[6]), 3);
assert.strictEqual(SJ.locationTier(tierJobs[0]), 4);
assert.deepStrictEqual(
  SJ.deckJobs(tierJobs, SJ.emptyState(), {}).map(function (job) {
    return job.id;
  }),
  ["porto", "guimaraes", "north", "braga", "both", "remote-high", "lisbon-remote", "remote-low", "oeiras", "lisbon-low", "other"]
);

var closedJobs = [
  { id: "open-role", title: "Open", company: "C", closed: false, locationLabel: "Lisbon", fitScore: 10 },
  { id: "shut", title: "Shut", company: "C", closed: true, locationLabel: "Porto", fitScore: 99 },
  { id: "plain", title: "Plain", company: "C", locationLabel: "Remote", fitScore: 50 },
];
assert.deepStrictEqual(
  SJ.deckJobs(closedJobs, SJ.emptyState(), {}).map(function (job) {
    return job.id;
  }),
  ["plain", "open-role"]
);
assert.deepStrictEqual(
  SJ.deckJobs(closedJobs, SJ.emptyState(), { closed: "closed" }).map(function (job) {
    return job.id;
  }),
  ["shut"]
);
assert.deepStrictEqual(
  SJ.deckJobs(closedJobs, SJ.emptyState(), { closed: "all" }).map(function (job) {
    return job.id;
  }),
  ["shut", "plain", "open-role"]
);
var submittedDeck = SJ.deckJobs(
  closedJobs.concat([{ id: "sent", title: "Sent", company: "C", status: "submitted", locationLabel: "Porto", fitScore: 100 }]),
  SJ.emptyState(),
  {}
);
assert.deepStrictEqual(
  submittedDeck.map(function (job) {
    return job.id;
  }),
  ["plain", "open-role"]
);
var closedHtml = SJ.detailsHtml({ title: "Staff Engineer", company: "Acme", closed: true });
assert.ok(closedHtml.indexOf('class="closed-badge"') !== -1);
assert.ok(closedHtml.indexOf(">Closed<") !== -1);
assert.ok(SJ.detailsHtml({ title: "Staff Engineer", closed: false }).indexOf("closed-badge") === -1);
assert.ok(SJ.detailsHtml({ title: "Staff Engineer" }).indexOf("closed-badge") === -1);

var packJobs = [
  { id: "ready-role", title: "Ready role", company: "C", packStatus: "ready", locationLabel: "Porto", fitScore: 10 },
  { id: "draft-role", title: "Draft role", company: "C", packStatus: "drafted", locationLabel: "Porto", fitScore: 40 },
  { id: "draft-word", title: "Draft word", company: "C", packStatus: "Draft", locationLabel: "Porto", fitScore: 30 },
  { id: "none-role", title: "None role", company: "C", packStatus: "none", locationLabel: "Porto", fitScore: 20 },
  { id: "missing-pack", title: "Missing", company: "C", locationLabel: "Porto", fitScore: 5 },
  { id: "sent", title: "Sent", company: "C", packStatus: "submitted", locationLabel: "Porto", fitScore: 80 },
];
function packIds(mode) {
  return SJ.deckJobs(packJobs, SJ.emptyState(), { packStatus: mode }).map(function (job) {
    return job.id;
  });
}
assert.deepStrictEqual(packIds("ready"), ["ready-role"]);
assert.deepStrictEqual(packIds("draft"), ["draft-role", "draft-word"]);
assert.deepStrictEqual(packIds("none"), ["none-role", "missing-pack"]);
assert.strictEqual(packIds("all").length, packJobs.length);
assert.strictEqual(SJ.packBucket({ packStatus: "not started" }), "none");
assert.deepStrictEqual(
  SJ.PACK_FILTERS.map(function (option) {
    return option.label;
  }),
  ["All", "Ready", "Draft", "None"]
);
assert.deepStrictEqual(
  SJ.CLOSED_FILTERS.map(function (option) {
    return option.id;
  }),
  ["open", "closed"]
);

var cvHtml = SJ.packLinksHtml({
  pack: { cvUrl: "https://example.com/cv.pdf?x=1&y=2", coverUrl: "https://example.com/cover" },
});
assert.ok(cvHtml.indexOf(">CV<") !== -1);
assert.ok(cvHtml.indexOf(">Cover note<") !== -1);
assert.strictEqual(cvHtml.split('target="_blank"').length - 1, 2);
assert.strictEqual(cvHtml.split('rel="noopener noreferrer"').length - 1, 2);
assert.ok(cvHtml.indexOf("https://example.com/cv.pdf?x=1&amp;y=2") !== -1);
assert.strictEqual(SJ.packLinksHtml({ pack: { cvUrl: "javascript:alert(1)" } }), "");
assert.strictEqual(SJ.packLinksHtml({}), "");
var cvOnly = SJ.packLinksHtml({ pack: { cvUrl: "https://example.com/cv" } });
assert.ok(cvOnly.indexOf(">CV<") !== -1);
assert.ok(cvOnly.indexOf("Cover note") === -1);
var readyActions = SJ.packActionsHtml({ packStatus: "ready" });
assert.ok(readyActions.indexOf("OK, I'll apply") !== -1);
assert.ok(readyActions.indexOf("I submitted it") !== -1);
assert.ok(readyActions.indexOf('data-pack-action="approve"') !== -1);
assert.ok(readyActions.indexOf('data-pack-action="submit"') !== -1);
assert.strictEqual(SJ.packActionsHtml({ packStatus: "drafted" }), "");
assert.strictEqual(SJ.packActionsHtml({ packStatus: "READY" }).indexOf("OK, I'll apply") !== -1, true);
var readyApply = SJ.detailsApplyHtml({
  packStatus: "ready",
  pack: { cvUrl: "https://example.com/cv.pdf", coverUrl: "https://example.com/cover" },
  url: "https://example.com/job",
});
assert.ok(readyApply.indexOf(">CV<") !== -1);
assert.ok(readyApply.indexOf(">Cover note<") !== -1);
assert.ok(readyApply.indexOf("OK, I'll apply") !== -1);
assert.ok(readyApply.indexOf("Apply / open posting") > readyApply.indexOf("Cover note"));

var readyJob = {
  id: "pleo-ai",
  title: "Applied AI Engineer",
  company: "Pleo",
  packStatus: "ready",
};
var approveAsk = SJ.confirmationFor("approve", readyJob);
var submitAsk = SJ.confirmationFor("submit", readyJob);
assert.strictEqual(approveAsk.message, "Save approval for Applied AI Engineer at Pleo so Zoro can proceed?");
assert.strictEqual(submitAsk.message, "Mark Applied AI Engineer at Pleo as submitted?");
assert.strictEqual(approveAsk.confirmLabel, "Confirm");
assert.strictEqual(approveAsk.cancelLabel, "Cancel");
assert.strictEqual(SJ.confirmationFor("approve", { id: "x", title: "T", company: "C", packStatus: "draft" }), null);
assert.strictEqual(SJ.confirmationFor("skip", readyJob), null);

var gateState = SJ.emptyState();
gateState.customNote = "keep-me";
gateState.saved = [{ id: "other", savedAt: "2026-12-01T00:00:00+00:00", updatedAt: "2026-12-01T00:00:00+00:00" }];
var gateBefore = JSON.stringify(gateState);
var declined = SJ.commitPackDecision(gateState, approveAsk, false, noon);
assert.strictEqual(declined.wrote, false);
assert.strictEqual(declined.state, gateState);
assert.strictEqual(JSON.stringify(gateState), gateBefore);
assert.strictEqual(SJ.commitPackDecision(gateState, approveAsk, null, noon).wrote, false);
assert.strictEqual(SJ.commitPackDecision(gateState, null, true, noon).wrote, false);

var approved = SJ.commitPackDecision(gateState, approveAsk, true, noon);
var approveStamp = SJ.lisbonStamp(noon);
assert.strictEqual(approved.wrote, true);
assert.deepStrictEqual(approved.state.approved, [{ id: "pleo-ai", at: approveStamp }]);
assert.ok(approveStamp.indexOf("Z") === -1);
assert.ok(/\+00:00$/.test(approveStamp));
assert.strictEqual(approved.state.customNote, "keep-me");
assert.strictEqual(approved.state.saved.length, 1);
assert.strictEqual(approved.state.applied.length, 0);
assert.strictEqual(JSON.stringify(gateState), gateBefore);
var approvedAgain = SJ.commitPackDecision(approved.state, approveAsk, true, day("2026-12-15T12:00:00Z"));
assert.strictEqual(approvedAgain.wrote, false);
assert.strictEqual(approvedAgain.state.approved.length, 1);
assert.strictEqual(approvedAgain.state.approved[0].at, approveStamp);

var summerStamp = SJ.lisbonStamp(day("2026-07-23T12:00:00Z"));
assert.ok(summerStamp.indexOf("Z") === -1);
assert.ok(/\+01:00$/.test(summerStamp));
assert.strictEqual(SJ.lisbonDay(day("2026-07-23T23:30:00Z")), "2026-07-24");

var submitted = SJ.commitPackDecision(gateState, submitAsk, true, noon);
assert.strictEqual(submitted.wrote, true);
assert.deepStrictEqual(submitted.state.applied, [{ id: "pleo-ai", at: approveStamp }]);
assert.strictEqual(submitted.state.approved.length, 0);
assert.strictEqual(submitted.state.saved.length, 1);
var marked = SJ.markSubmitted(readyJob);
assert.strictEqual(marked.status, "submitted");
assert.strictEqual(readyJob.status, undefined);
assert.strictEqual(marked.title, "Applied AI Engineer");

var swiped = SJ.decide(SJ.emptyState(), "pleo-ai", "applied", "2026-12-14", noon);
var mergedSubmit = SJ.commitPackDecision(swiped, submitAsk, true, noon);
assert.strictEqual(mergedSubmit.state.applied.length, 1);
assert.strictEqual(mergedSubmit.state.applied[0].appliedOn, "2026-12-14");
assert.strictEqual(mergedSubmit.state.applied[0].status, "applied");
assert.strictEqual(mergedSubmit.state.applied[0].at, approveStamp);
assert.strictEqual(mergedSubmit.state.skipped.length, 0);

var followJobs = [
  { id: "late", title: "Late role", company: "Northwind", status: "submitted", followUpDue: "2026-12-10", locationLabel: "Braga" },
  { id: "soon", title: "Soon role", company: "Fabrikam", followUpDue: "2026-12-20", locationLabel: "Remote" },
  { id: "today-due", title: "Due today", company: "Contoso", followUpDue: "2026-12-17", locationLabel: "Lisbon" },
  { id: "no-date", title: "No date", company: "Adventure", locationLabel: "Barcelona" },
  { id: "open-card", title: "Still open", company: "Tailspin", status: "open", followUpDue: "2026-12-01" },
  { id: "bad-date", title: "Bad date", company: "Wide", status: "submitted", followUpDue: "next week" },
];
var followState = SJ.emptyState();
followState.applied = [
  { id: "soon", at: "2026-12-14T12:00:00+00:00" },
  { id: "today-due", at: "2026-12-14T12:00:00+00:00" },
  { id: "no-date", at: "2026-12-14T12:00:00+00:00" },
];
var lisbonToday = "2026-12-17";
assert.strictEqual(SJ.isFollowUpOverdue("2026-12-16", lisbonToday), true);
assert.strictEqual(SJ.isFollowUpOverdue("2026-12-17", lisbonToday), false);
assert.strictEqual(SJ.isFollowUpOverdue("2026-12-18", lisbonToday), false);
assert.strictEqual(SJ.isFollowUpOverdue("2026-07-23", SJ.lisbonDay(day("2026-07-23T23:30:00Z"))), true);
assert.strictEqual(SJ.followUpDue({ followUpDue: "2026-12-10" }), "2026-12-10");
assert.strictEqual(SJ.followUpDue({ followUpDue: "next week" }), "");
var followRows = SJ.appliedRoles(followJobs, followState, lisbonToday);
assert.deepStrictEqual(
  followRows.map(function (row) {
    return row.job.id;
  }),
  ["late", "today-due", "soon", "no-date", "bad-date"]
);
assert.strictEqual(followRows[0].overdue, true);
assert.strictEqual(followRows[1].overdue, false);
assert.strictEqual(followRows[1].followUpDue, "2026-12-17");
assert.strictEqual(followRows[2].followUpDue, "2026-12-20");
assert.strictEqual(followRows[4].followUpDue, "");
var followHtml = SJ.appliedViewHtml(followJobs, followState, lisbonToday);
assert.ok(followHtml.indexOf("Overdue") !== -1);
assert.ok(followHtml.indexOf("is-overdue") !== -1);
assert.ok(followHtml.indexOf("Late role") !== -1);
assert.ok(followHtml.indexOf("Soon role") !== -1);
assert.ok(followHtml.indexOf("Still open") === -1);
assert.ok(followHtml.indexOf("Follow up 20 Dec 2026") !== -1);
assert.ok(followHtml.indexOf("Follow up 17 Dec 2026") !== -1);
var soonPart = followHtml.slice(followHtml.indexOf("Soon role"), followHtml.indexOf("No date"));
assert.ok(soonPart.indexOf("Overdue") === -1);
assert.ok(soonPart.indexOf("is-overdue") === -1);
var latePart = followHtml.slice(followHtml.indexOf("Late role"), followHtml.indexOf("Due today"));
assert.ok(latePart.indexOf("is-overdue") !== -1);
assert.ok(latePart.indexOf(">Overdue<") !== -1);

var ringJobs = [
  { id: "a" },
  { id: "b", closed: true },
  { id: "c" },
  { id: "d" },
];
var ringState = SJ.emptyState();
ringState = SJ.decide(ringState, "c", "skip", "2026-12-17", noon);
ringState = SJ.decide(ringState, "b", "skip", "2026-12-17", noon);
var ring = SJ.goalRing(ringJobs.concat([{ id: "sent", status: "submitted" }]), ringState, "2026-12-17", 15);
assert.strictEqual(ring.openTotal, 3);
assert.strictEqual(ring.openUndecided, 2);
assert.strictEqual(ring.done, 1);
assert.strictEqual(ring.target, 3);
assert.strictEqual(ring.ratio, 1 / 3);
var closedPool = [];
for (var closedIndex = 0; closedIndex < 20; closedIndex++) closedPool.push({ id: "closed-" + closedIndex, closed: true });
closedPool.push({ id: "only-open" });
var smallRing = SJ.goalRing(closedPool, SJ.emptyState(), "2026-12-17", 15);
assert.strictEqual(smallRing.openUndecided, 1);
assert.strictEqual(smallRing.target, 1);
assert.strictEqual(smallRing.done, 0);
var reviewedOnly = SJ.decide(SJ.emptyState(), "only-open", "skip", "2026-12-17", noon);
assert.strictEqual(SJ.shouldGate(reviewedOnly, "2026-12-17", 15, closedPool), true);
assert.strictEqual(SJ.shouldGate(SJ.emptyState(), "2026-12-17", 15, closedPool), false);
assert.strictEqual(SJ.goalRing(closedPool, SJ.emptyState(), "2026-12-17", 15).openTotal, 1);
var dash = SJ.goalRingDash(0.5);
assert.strictEqual(dash.dasharray, (2 * Math.PI * 15.5).toFixed(3));
assert.ok(Number(dash.dashoffset) > 0);
assert.strictEqual(SJ.goalRingDash(0).dashoffset, SJ.goalRingDash(0).dasharray);
assert.strictEqual(SJ.goalRingDash(1).dashoffset, "0.000");

var publicDeck = SJ.deckJobs(feed.jobs, SJ.emptyState(), {});
assert.strictEqual(publicDeck.length, feed.jobs.length);
for (var deckIndex = 1; deckIndex < publicDeck.length; deckIndex++) {
  var prevTier = SJ.locationTier(publicDeck[deckIndex - 1]);
  var nextTier = SJ.locationTier(publicDeck[deckIndex]);
  assert.ok(prevTier <= nextTier, publicDeck[deckIndex - 1].id + " before " + publicDeck[deckIndex].id);
}

// --- Overhaul tests: follow-up status, deadlines, next steps, structured cardModel, list search/sort, save/sync gates ---

// 1. Follow-up status & due-today rendering
var fuOverdue = SJ.followUpStatus({ followUpDue: "2026-12-10" }, "2026-12-17");
assert.strictEqual(fuOverdue.state, "overdue");
assert.strictEqual(fuOverdue.daysDelta, -7);
assert.ok(fuOverdue.label.indexOf("7d overdue") !== -1);

var fuToday = SJ.followUpStatus({ followUpDue: "2026-12-17" }, "2026-12-17");
assert.strictEqual(fuToday.state, "today");
assert.strictEqual(fuToday.daysDelta, 0);
var fuTodayHtml = SJ.followUpHtml({ followUpDue: "2026-12-17" }, "2026-12-17");
assert.ok(fuTodayHtml.indexOf("is-due-today") !== -1);
assert.ok(fuTodayHtml.indexOf("Due today") !== -1);
assert.strictEqual(fuTodayHtml.indexOf("is-overdue"), -1);

var fuUpcoming = SJ.followUpStatus({ followUpDue: "2026-12-21" }, "2026-12-17");
assert.strictEqual(fuUpcoming.state, "upcoming");
assert.strictEqual(fuUpcoming.daysDelta, 4);
assert.strictEqual(SJ.followUpStatus({ followUpDue: "invalid" }, "2026-12-17").state, "none");

// 2. Deadline status
assert.strictEqual(SJ.deadlineStatus({ deadline: "2026-12-18" }, "2026-12-17").state, "urgent");
assert.strictEqual(SJ.deadlineStatus({ deadline: "2026-12-23" }, "2026-12-17").state, "soon");
assert.strictEqual(SJ.deadlineStatus({ deadline: "2027-01-15" }, "2026-12-17").state, "upcoming");
assert.strictEqual(SJ.deadlineStatus({ deadline: "2026-12-10" }, "2026-12-17").state, "passed");

// 3. Actionable next-step guidance per role
var nsState = SJ.emptyState();
nsState.applied = [{ id: "app-late", appliedOn: "2026-12-01", status: "applied", updatedAt: "2026-12-01T10:00:00+00:00" }];
nsState.approved = [{ id: "pack-ok", at: "2026-12-15T10:00:00+00:00" }];
nsState.saved = [{ id: "saved-role", savedAt: "2026-12-15T10:00:00+00:00", updatedAt: "2026-12-15T10:00:00+00:00" }];
assert.strictEqual(
  SJ.nextStepFor({ id: "app-late", followUpDue: "2026-12-10" }, nsState, "2026-12-17").tone,
  "danger"
);
assert.strictEqual(
  SJ.nextStepFor({ id: "closed-one", closed: true }, nsState, "2026-12-17").label,
  "Closed role"
);
assert.strictEqual(
  SJ.nextStepFor({ id: "pack-ok", packStatus: "ready" }, nsState, "2026-12-17").label,
  "Approved · submit"
);
assert.strictEqual(
  SJ.nextStepFor({ id: "pack-new", packStatus: "ready" }, nsState, "2026-12-17").label,
  "Pack ready"
);
assert.strictEqual(
  SJ.nextStepFor({ id: "soon-dl", deadline: "2026-12-19" }, nsState, "2026-12-17").label,
  "Deadline soon"
);
assert.strictEqual(
  SJ.nextStepFor({ id: "saved-role" }, nsState, "2026-12-17").label,
  "Saved shortlist"
);

// 4. Structured cardModel fields (private feed rich fields without breaking fitNote fallback)
var structuredCard = SJ.cardModel({
  title: "RAG Systems Engineer",
  company: "Braga AI",
  locationLabel: "Braga · Hybrid",
  mode: "hybrid",
  fitScore: 88,
  summary: "Own hybrid BM25 + vector retrieval in production.",
  fitReasons: ["Direct RAG & evaluation fit", "Braga commute"],
  gaps: ["Rust microservices"],
  packStatus: "ready",
  pack: {
    cvUrl: "https://example.com/cv.pdf",
    coverUrl: "https://example.com/cover.pdf",
    notesUrl: "https://example.com/notes",
    interviewUrl: "https://example.com/prep",
  },
});
assert.strictEqual(structuredCard.summary, "Own hybrid BM25 + vector retrieval in production.");
assert.deepStrictEqual(structuredCard.why, ["Direct RAG & evaluation fit", "Braga commute"]);
assert.deepStrictEqual(structuredCard.gaps, ["Rust microservices"]);
assert.strictEqual(structuredCard.tier, 1);
assert.strictEqual(structuredCard.tierLabel, "North PT");
assert.strictEqual(structuredCard.hasPackLinks, true);
var extendedPackHtml = SJ.packLinksHtml({
  pack: {
    cvUrl: "https://example.com/cv.pdf",
    notesUrl: "https://example.com/notes",
    interviewUrl: "https://example.com/prep",
    coverUrl: "javascript:alert(1)",
  },
});
assert.ok(extendedPackHtml.indexOf(">CV<") !== -1);
assert.ok(extendedPackHtml.indexOf(">Notes<") !== -1);
assert.ok(extendedPackHtml.indexOf(">Interview prep<") !== -1);
assert.strictEqual(extendedPackHtml.indexOf("Cover note"), -1);

// 5. Search, filter & sort for List view + Priority tie-breaking
var browseJobs = [
  { id: "p-b", title: "ML Eng", company: "Beta", locationLabel: "Remote", fitNote: "Priority B.", fitScore: null, packStatus: "none", deadline: "2026-12-30" },
  { id: "p-a", title: "RAG Eng", company: "Alpha", locationLabel: "Remote", fitNote: "Priority A.", fitScore: null, packStatus: "ready", deadline: "2026-12-20", stack: ["RAG", "Python"] },
  { id: "braga-1", title: "GenAI Eng", company: "Guimarães Labs", locationLabel: "Guimarães", fitScore: 85, packStatus: "draft", deadline: "2026-12-25" },
  { id: "closed-1", title: "Old Role", company: "ClosedCo", locationLabel: "Porto", fitScore: 95, closed: true },
];
assert.deepStrictEqual(
  SJ.deckJobs(browseJobs, SJ.emptyState(), {}).map(function (j) { return j.id; }),
  ["braga-1", "p-a", "p-b"]
);
var accentSearch = SJ.searchAndFilterJobs(browseJobs, SJ.emptyState(), { query: "guimaraes", closed: "open" }, "2026-12-17");
assert.deepStrictEqual(accentSearch.map(function (r) { return r.job.id; }), ["braga-1"]);
var byDeadline = SJ.searchAndFilterJobs(browseJobs, SJ.emptyState(), { sort: "deadline", closed: "open" }, "2026-12-17");
assert.deepStrictEqual(byDeadline.map(function (r) { return r.job.id; }), ["p-a", "braga-1", "p-b"]);
var byFit = SJ.searchAndFilterJobs(browseJobs, SJ.emptyState(), { sort: "fit", closed: "open" }, "2026-12-17");
assert.deepStrictEqual(byFit.map(function (r) { return r.job.id; }), ["braga-1", "p-a", "p-b"]);
var onlyClosed = SJ.searchAndFilterJobs(browseJobs, SJ.emptyState(), { closed: "closed" }, "2026-12-17");
assert.deepStrictEqual(onlyClosed.map(function (r) { return r.job.id; }), ["closed-1"]);

// 6. Save / Sync / Destructive mutation confirmation gates (Dong's Dec 17 rule)
var syncBase = SJ.emptyState();
var syncCurr = SJ.decide(syncBase, "p-a", "save", "2026-12-17", noon);
syncCurr = SJ.decide(syncCurr, "p-b", "skip", "2026-12-17", noon);
var syncDiff = SJ.pendingSyncSummary(syncBase, syncCurr);
assert.strictEqual(syncDiff.dirty, true);
assert.strictEqual(syncDiff.saved, 1);
assert.strictEqual(syncDiff.skipped, 1);
assert.strictEqual(syncDiff.changes, 2);
assert.ok(syncDiff.label.indexOf("1 saved") !== -1);
assert.ok(syncDiff.label.indexOf("1 skipped") !== -1);
assert.strictEqual(SJ.pendingSyncSummary(syncCurr, SJ.clone(syncCurr)).dirty, false);

var syncReq = SJ.mutationConfirmationFor("sync", { summary: syncDiff.label });
assert.strictEqual(syncReq.action, "sync");
assert.ok(syncReq.message.indexOf("1 saved") !== -1);

var statusState = SJ.decide(SJ.emptyState(), "p-a", "applied", "2026-12-17", noon);
var statusReq = SJ.mutationConfirmationFor("status", { id: "p-a", status: "interview", title: "RAG Eng", company: "Alpha" });
assert.strictEqual(SJ.commitMutation(statusState, statusReq, false, noon).wrote, false);
assert.strictEqual(statusState.applied[0].status, "applied");
var statusCommitted = SJ.commitMutation(statusState, statusReq, true, noon);
assert.strictEqual(statusCommitted.wrote, true);
assert.strictEqual(statusCommitted.state.applied[0].status, "interview");

var rmSavedReq = SJ.mutationConfirmationFor("remove-saved", { id: "p-a", title: "RAG Eng", company: "Alpha" });
assert.strictEqual(SJ.commitMutation(syncCurr, rmSavedReq, false, noon).wrote, false);
var rmSavedDone = SJ.commitMutation(syncCurr, rmSavedReq, true, noon);
assert.strictEqual(rmSavedDone.wrote, true);
assert.strictEqual(rmSavedDone.state.saved.length, 0);

var resetReq = SJ.mutationConfirmationFor("reset-skipped", { count: 1 });
assert.strictEqual(SJ.commitMutation(syncCurr, resetReq, false, noon).wrote, false);
var resetDone = SJ.commitMutation(syncCurr, resetReq, true, noon);
assert.strictEqual(resetDone.wrote, true);
assert.strictEqual(resetDone.state.skipped.length, 0);

// Static verification that local triage (act / applyLocalDecision) does NOT push to GitHub without confirmation
var applyLocalSrc = between(appSrc, "function applyLocalDecision", "function undoLast");
assert.strictEqual(applyLocalSrc.indexOf("queueSync"), -1);
var onStatusSrc = between(appSrc, "function onStatusChange", "function requestPackAction");
assert.strictEqual(onStatusSrc.indexOf("queueSync"), -1);
assert.strictEqual(onStatusSrc.indexOf("setAppliedStatus"), -1);
assert.ok(onStatusSrc.indexOf("openConfirmDialog") !== -1);
var onConnectSrc = between(appSrc, "function onConnect", "function bindDrag");
assert.strictEqual(onConnectSrc.indexOf("queueSync"), -1);
assert.ok(onConnectSrc.indexOf("openConfirmDialog") !== -1);
var requestSrc2 = between(appSrc, "function requestPackAction", "function cancelPending");
assert.strictEqual(requestSrc2.indexOf("queueSync"), -1);
var cancelSrc2 = between(appSrc, "function cancelPending", "function confirmPending");
assert.strictEqual(cancelSrc2.indexOf("persist("), -1);
var confirmSrc2 = between(appSrc, "function confirmPending", "function onFilterClick");
assert.ok(confirmSrc2.indexOf("SJ.commitPackDecision(state, request, true,") !== -1);

// 7. Summary stats KPI aggregation
var stats = SJ.summaryStats(followJobs.concat([{ id: "closed-x", closed: true }, { id: "ready-x", packStatus: "ready" }]), followState, lisbonToday, 15);
assert.strictEqual(stats.overdueCount, 1);
assert.strictEqual(stats.dueTodayCount, 1);
assert.strictEqual(stats.closedCount, 1);
assert.strictEqual(stats.readyPackCount, 1);
assert.strictEqual(stats.appliedCount, 5);

// --- Weekly shortlist, demo, outreach, tracking, and block ---

assert.strictEqual(SJ.weekStartMonday("2026-12-27"), "2026-12-21");
assert.strictEqual(SJ.weekdayOf("2026-12-27"), 7);
assert.strictEqual(SJ.weekdayOf("2026-12-21"), 1);
assert.strictEqual(SJ.addDays("2026-12-27", 7), "2027-01-03");
assert.deepStrictEqual(SJ.lastWeeks("2026-12-27", 3), ["2026-12-07", "2026-12-14", "2026-12-21"]);

var rankJobs = [
  {
    id: "north-rag",
    title: "RAG Engineer",
    company: "North Co",
    locationLabel: "Braga",
    fitScore: 70,
    seenAt: "2026-12-20",
    stack: ["RAG", "Python"],
    summary: "Build retrieval and evals.",
    packStatus: "ready",
  },
  {
    id: "remote-llm",
    title: "LLM Engineer",
    company: "Remote Co",
    locationLabel: "Remote Europe",
    mode: "Remote",
    fitScore: 80,
    seenAt: "2026-12-01",
    stack: ["LLM"],
    summary: "Ship LLM features.",
  },
  {
    id: "closed-rag",
    title: "RAG Engineer",
    company: "Closed Co",
    locationLabel: "Porto",
    fitScore: 99,
    closed: true,
    stack: ["RAG"],
  },
  {
    id: "plain-ml",
    title: "Machine Learning Engineer",
    company: "Plain Co",
    locationLabel: "Porto",
    fitScore: 90,
    seenAt: "2026-12-20",
    stack: ["Python"],
    summary: "Train models.",
  },
  {
    id: "applied-rag",
    title: "GenAI Engineer",
    company: "Applied Co",
    locationLabel: "Porto",
    fitScore: 95,
    stack: ["GenAI"],
  },
  {
    id: "skipped-rag",
    title: "Agents Engineer",
    company: "Skip Co",
    locationLabel: "Porto",
    fitScore: 94,
    stack: ["agents"],
  },
  {
    id: "submitted-rag",
    title: "Eval Engineer",
    company: "Sent Co",
    locationLabel: "Porto",
    fitScore: 93,
    status: "submitted",
    stack: ["evals"],
  },
];
assert.ok(SJ.genaiSignals(rankJobs[0]).some(function (row) { return row.id === "rag"; }));
assert.ok(SJ.rankScore(rankJobs[0], "2026-12-27") > SJ.rankScore(rankJobs[1], "2026-12-27"));
var rankState = SJ.emptyState();
rankState = SJ.decide(rankState, "applied-rag", "applied", "2026-12-20", noon);
rankState = SJ.decide(rankState, "skipped-rag", "skip", "2026-12-20", noon);
rankState = SJ.decide(rankState, "remote-llm", "save", "2026-12-21", noon);
var shortlist = SJ.buildShortlist(rankJobs, rankState, "2026-12-27");
assert.deepStrictEqual(
  shortlist.map(function (row) { return row.job.id; }),
  ["remote-llm", "north-rag"]
);
assert.ok(shortlist.length <= SJ.SHORTLIST_MAX);
assert.strictEqual(SJ.shortlistEligible(rankJobs[2], rankState), false);
assert.strictEqual(SJ.shortlistEligible(rankJobs[4], rankState), false);

var noteJob = {
  id: "note-1",
  title: "RAG Engineer",
  company: "Fact Co",
  locationLabel: "Porto",
  summary: "Own the retrieval service.",
  responsibilities: ["Write evals"],
  stack: ["RAG"],
  fitReasons: ["RAG matches"],
};
var startResearch = SJ.startingResearch(noteJob);
assert.ok(startResearch.indexOf("Own the retrieval service.") !== -1);
assert.ok(startResearch.indexOf("Named stack: RAG") !== -1);
assert.ok(startResearch.indexOf("Write evals") === -1);
assert.ok(startResearch.indexOf("RAG Engineer") === -1);
assert.ok(startResearch.indexOf("Fact Co") === -1);
assert.ok(startResearch.indexOf("Porto") === -1);
assert.ok(SJ.startingResearch(noteJob).indexOf("Series") === -1);
assert.ok(SJ.startingIdea(noteJob).indexOf("Starting point") === -1);
assert.ok(SJ.startingIdea(noteJob).indexOf("using only what this card already lists") === -1);
assert.ok(/^I /.test(SJ.startingIdea(noteJob)));
assert.ok(SJ.startingIdea(noteJob).toLowerCase().indexOf("eval") !== -1);
var identifyJob = {
  id: "identify-1",
  title: "AI Engineer",
  company: "Impact Co",
  responsibilities: ["Identify where GenAI and agentic AI can add business impact"],
  stack: ["Python"],
};
assert.strictEqual(
  SJ.startingIdea(identifyJob),
  "I can walk through how I would identify where GenAI and agentic AI can add business impact."
);
assert.ok(SJ.startingIdea(identifyJob).indexOf("short Identify") === -1);
assert.strictEqual(
  SJ.startingIdea({ id: "stack-1", title: "RAG Engineer", stack: ["RAG"] }),
  "I can walk through a short RAG example and the evals I would use to check it."
);
assert.strictEqual(SJ.researchFor(noteJob, SJ.emptyState()).source, "starting");
assert.ok(SJ.researchFor(noteJob, SJ.emptyState()).label.indexOf("Starting point") !== -1);
var feedNoteJob = SJ.clone(noteJob);
feedNoteJob.companyResearch = "Feed research from the posting notes.";
feedNoteJob.idea = "Feed idea from the posting notes.";
assert.strictEqual(SJ.researchFor(feedNoteJob, SJ.emptyState()).source, "feed");
assert.strictEqual(SJ.ideaFor(feedNoteJob, SJ.emptyState()).text, "Feed idea from the posting notes.");
var noted = SJ.setRoleNote(SJ.emptyState(), "note-1", { companyResearch: "My research", idea: "My idea" }, noon);
assert.strictEqual(SJ.researchFor(feedNoteJob, noted).text, "My research");
assert.strictEqual(SJ.ideaFor(feedNoteJob, noted).source, "yours");
assert.ok(noted.roleNotes[0].updatedAt.indexOf("Z") === -1);

var demoState = SJ.setDemo(SJ.emptyState(), { url: "https://example.com/demo", description: "Retrieval walkthrough" }, noon);
assert.strictEqual(SJ.demoReady(demoState), true);
assert.strictEqual(SJ.demoReady(SJ.emptyState()), false);
var paste = SJ.demoPasteLine(noteJob, demoState);
assert.ok(paste.indexOf("https://example.com/demo") !== -1);
assert.ok(paste.indexOf("Retrieval walkthrough") !== -1);
assert.ok(paste.indexOf("Starting point") === -1);
assert.ok(/^I /.test(paste));
assert.strictEqual(SJ.demoPasteLine(noteJob, SJ.emptyState()), "");
demoState = SJ.attachDemo(demoState, "note-1", noon);
assert.strictEqual(SJ.isDemoAttached(demoState, "note-1"), true);
assert.ok(demoState.demoAttached[0].updatedAt.indexOf("Z") === -1);

var aboutState = SJ.setProfile(demoState, { about: "An AI engineer working on retrieval, evals and agents." }, noon);
var drafts = SJ.outreachDrafts(
  { name: "Alex Example", roleCompany: "Example Labs", homework: "Alex wrote about eval harnesses." },
  noteJob,
  aboutState.demo,
  aboutState.profile
);
assert.ok(drafts.ask.indexOf("Hi Alex,") !== -1);
assert.ok(drafts.ask.indexOf("Alex Example") === -1);
assert.ok(drafts.ask.indexOf("five minutes") !== -1 || drafts.ask.indexOf("Five minutes") !== -1);
assert.ok(drafts.ask.indexOf("Alex wrote about eval harnesses.") === -1);
assert.ok(drafts.ask.indexOf("I read your note") === -1);
assert.ok(drafts.ask.indexOf("I've been looking into") !== -1);
assert.ok(drafts.ask.indexOf("would value your take") !== -1);
assert.ok(drafts.ask.indexOf("first thing you'd check") !== -1);
assert.ok(drafts.ask.indexOf("eval harnesses") !== -1);
assert.ok(drafts.ask.indexOf("RAG Engineer at Fact Co") !== -1);
var namedHomework = SJ.outreachDrafts(
  { name: "Alex Example", homework: "Alex wrote about eval harnesses." },
  noteJob,
  aboutState.demo,
  aboutState.profile
);
assert.ok(namedHomework.ask.indexOf("I've been looking into Alex wrote about eval harnesses") !== -1);
assert.ok(namedHomework.ask.indexOf("I read your note") === -1);
assert.ok(drafts.ask.indexOf("https://example.com/demo") !== -1);
assert.ok(drafts.intro.indexOf("An AI engineer working on retrieval, evals and agents.") !== -1);
assert.ok(drafts.intro.indexOf("RAG Engineer at Fact Co") !== -1);
assert.ok(drafts.intro.indexOf("Alex Example") === -1);
assert.ok(drafts.followUp.indexOf("Hi Alex,") !== -1);
assert.ok(drafts.thankYou.indexOf("thank you") !== -1);
assert.ok(drafts.thankYou.indexOf("in return") !== -1);
assert.strictEqual(drafts.ask.toLowerCase().indexOf("mailto:"), -1);

var outState = SJ.emptyState();
var added = SJ.addOutreach(
  outState,
  { name: "Alex Example", roleCompany: "Example Labs", homework: "Posted about evals.", jobId: "note-1" },
  noon
);
outState = SJ.fillOutreachDrafts(added.state, added.id, [noteJob], noon, true);
assert.ok(outState.outreach[0].askDraft.indexOf("Five minutes") !== -1);
outState = SJ.markOutreachSent(outState, added.id, "2026-12-27", day("2026-12-27T12:00:00Z"));
assert.strictEqual(outState.outreach[0].status, "sent");
assert.strictEqual(outState.outreach[0].followUpDue, "2027-01-03");
assert.strictEqual(SJ.outreachThisWeek(outState, "2026-12-27").sent, 1);
var due = SJ.dueReminders(outState, [noteJob], "2027-01-03");
assert.ok(due.some(function (item) { return item.kind === "follow-up"; }));
outState = SJ.markOutreachReplied(outState, added.id, "2027-01-04", day("2027-01-04T12:00:00Z"));
assert.strictEqual(outState.outreach[0].thankYouDue, "2027-01-06");
assert.ok(!SJ.dueReminders(outState, [noteJob], "2027-01-04").some(function (item) { return item.kind === "follow-up"; }));
assert.ok(SJ.dueReminders(outState, [noteJob], "2027-01-06").some(function (item) { return item.kind === "thank-you"; }));

var rateState = SJ.emptyState();
rateState.applied = [
  { id: "a1", appliedOn: "2026-12-10", status: "applied", updatedAt: "2026-12-10T12:00:00+00:00" },
  { id: "a2", appliedOn: null, status: "interview", updatedAt: "2026-12-12T12:00:00+00:00" },
  { id: "a3", appliedOn: "2026-12-22", status: "applied", updatedAt: "2026-12-22T12:00:00+00:00" },
];
var rateJobs = [
  { id: "a1", title: "A", company: "A", pipelineStage: "applied" },
  { id: "a2", title: "B", company: "B" },
  { id: "a3", title: "C", company: "C", pipelineStage: "screening" },
];
var rate = SJ.responseRate(rateJobs, rateState);
assert.strictEqual(rate.applications, 3);
assert.strictEqual(rate.replies, 2);
assert.strictEqual(rate.undated, 1);
assert.strictEqual(rate.label, "67%");
assert.ok(rate.definition.indexOf("replies divided by applications") !== -1);
rateState = SJ.logApplicationReply(rateState, "a1", "2026-12-23", noon);
assert.strictEqual(SJ.responseRate(rateJobs, rateState).replies, 3);
assert.strictEqual(SJ.appliedDayOf({ appliedOn: null }), null);
assert.strictEqual(SJ.appliedDayOf({ at: "2026-12-22T12:00:00+00:00" }), "2026-12-22");
assert.strictEqual(SJ.appliedDayOf({ appliedOn: null, at: "2026-12-22T12:00:00+00:00" }), null);
var trend = SJ.weeklyTrend(rateJobs, rateState, "2026-12-27", 8);
assert.strictEqual(trend.weeks.length, 8);
assert.strictEqual(trend.undatedApplications, 1);
var weekOf22 = trend.weeks.filter(function (week) { return week.start === "2026-12-21"; })[0];
assert.strictEqual(weekOf22.applications, 1);
assert.ok(weekOf22.replies >= 1);

var oldState = SJ.normalizeState({
  app: "jobs-swipe",
  schemaVersion: 1,
  saved: [],
  applied: [],
  skipped: [],
  days: { "2026-12-14": ["a"] },
  reviewMore: { "2026-12-14": true },
  customKeep: "yes",
});
assert.deepStrictEqual(oldState.days["2026-12-14"], ["a"]);
assert.strictEqual(oldState.reviewMore["2026-12-14"], true);
assert.strictEqual(oldState.customKeep, "yes");
assert.deepStrictEqual(oldState.outreach, []);
assert.strictEqual(oldState.weeklyBlock.weekday, null);

var mergeLocal = SJ.setDemo(SJ.emptyState(), { url: "https://example.com/demo", description: "Demo" }, noon);
mergeLocal = SJ.addOutreach(mergeLocal, { name: "Alex Example", homework: "Note" }, noon).state;
var mergeRemote = SJ.emptyState();
mergeRemote.outreach = [
  {
    id: "out-remote",
    name: "Sam Example",
    status: "draft",
    updatedAt: "2026-12-20T12:00:00+00:00",
  },
];
var mergeOut = SJ.mergeState(null, mergeLocal, mergeRemote);
assert.strictEqual(mergeOut.demo.url, "https://example.com/demo");
assert.strictEqual(mergeOut.outreach.length, 2);
assert.strictEqual(mergeOut.schemaVersion, 1);

assert.strictEqual(SJ.weeklyBlockReady(SJ.emptyState().weeklyBlock), false);
assert.strictEqual(SJ.nextWeeklyBlock(SJ.emptyState().weeklyBlock, noon), null);
var blocked = SJ.setWeeklyBlock(SJ.emptyState(), { weekday: 3, startTime: "18:00", durationMin: 90 }, noon);
var nextBlock = SJ.nextWeeklyBlock(blocked.weeklyBlock, day("2026-12-27T12:00:00Z"));
assert.strictEqual(nextBlock.day, "2026-12-30");
assert.strictEqual(nextBlock.weekdayLabel, "Wednesday");
assert.ok(nextBlock.label.indexOf("Europe/Lisbon") !== -1);
var ics = SJ.weeklyBlockIcs(blocked.weeklyBlock, day("2026-12-27T12:00:00Z"));
assert.ok(ics.indexOf("BEGIN:VCALENDAR") !== -1);
assert.ok(ics.indexOf("TZID=Europe/Lisbon") !== -1);
assert.ok(ics.indexOf("RRULE:FREQ=WEEKLY;BYDAY=WE") !== -1);
assert.ok(/DTSTAMP:\d{8}T\d{6}Z/.test(ics));
assert.strictEqual(SJ.weeklyBlockIcs(SJ.emptyState().weeklyBlock, noon), "");

var sentAsk = SJ.mutationConfirmationFor("outreach-sent", { id: "out-1", name: "Alex Example" });
assert.ok(sentAsk.message.indexOf("does not send") !== -1);
assert.strictEqual(SJ.commitMutation(outState, sentAsk, false, noon).wrote, false);

assert.ok(swipeHtml.indexOf('id="demo-url"') !== -1);
assert.ok(swipeHtml.indexOf('id="profile-about"') !== -1);
assert.ok(swipeHtml.indexOf(">Reach ") !== -1);
assert.ok(swipeHtml.indexOf('id="block-weekday"') !== -1);
assert.ok(swipeHtml.indexOf("Choose a day") !== -1);
assert.ok(appSrc.indexOf("buildShortlist") !== -1);
assert.ok(appSrc.indexOf("demoPasteLine") !== -1);
assert.ok(appSrc.indexOf("weeklyTrend") !== -1);
assert.ok(appSrc.indexOf("outreachResponseRate") !== -1);
assert.ok(appSrc.indexOf("data-skip-short") !== -1);
assert.ok(appSrc.indexOf("Change demo") !== -1);
assert.ok(appSrc.indexOf("Change block") !== -1);

var manyJobs = [];
for (var n = 1; n <= 8; n++) {
  manyJobs.push({
    id: "rag-" + n,
    title: "RAG Engineer " + n,
    company: "Co " + n,
    locationLabel: "Porto",
    fitScore: 90 - n,
    stack: ["RAG"],
    summary: "Build retrieval.",
  });
}
var five = SJ.buildShortlist(manyJobs, SJ.emptyState(), "2026-12-27");
assert.strictEqual(five.length, 5);
var skippedOne = SJ.decide(SJ.emptyState(), five[0].job.id, "skip", "2026-12-27", noon);
var afterSkip = SJ.buildShortlist(manyJobs, skippedOne, "2026-12-27");
assert.strictEqual(afterSkip.length, 5);
assert.ok(afterSkip.every(function (row) { return row.job.id !== five[0].job.id; }));
var savedMany = SJ.emptyState();
for (var s = 1; s <= 6; s++) savedMany = SJ.decide(savedMany, "rag-" + s, "save", "2026-12-27", noon);
assert.ok(SJ.buildShortlist(manyJobs, savedMany, "2026-12-27").length >= 6);

var emptyCheck = SJ.sessionChecklist(SJ.emptyState(), manyJobs, "2026-12-27");
assert.strictEqual(emptyCheck[0].done, false);
assert.strictEqual(emptyCheck[1].done, false);
var reviewed = SJ.decide(SJ.emptyState(), "rag-1", "save", "2026-12-27", day("2026-12-27T12:00:00Z"));
assert.strictEqual(SJ.sessionChecklist(reviewed, manyJobs, "2026-12-27")[0].done, true);
var oldAttach = SJ.attachDemo(SJ.setDemo(SJ.emptyState(), { url: "https://example.com/demo" }, day("2026-12-01T12:00:00Z")), "rag-1", day("2026-12-01T12:00:00Z"));
oldAttach = SJ.decide(oldAttach, "rag-1", "applied", "2026-12-01", day("2026-12-01T12:00:00Z"));
assert.strictEqual(SJ.sessionChecklist(oldAttach, manyJobs, "2026-12-27")[1].done, false);

var inferred = SJ.emptyState();
inferred.applied = [{ id: "seed-1", appliedOn: "2026-12-10", status: "interview", updatedAt: "2026-12-23T10:38:52+00:00" }];
assert.strictEqual(SJ.replyDayOf(inferred.applied[0], { id: "seed-1", pipelineStage: "interview" }, inferred), "");
assert.strictEqual(SJ.weeklyTrend([{ id: "seed-1", pipelineStage: "interview" }], inferred, "2026-12-27", 8).undatedReplies, 1);

var syncDemo = SJ.setDemo(SJ.emptyState(), { url: "https://example.com/demo", description: "Demo" }, noon);
var demoDiff = SJ.pendingSyncSummary(SJ.emptyState(), syncDemo);
assert.ok(demoDiff.label.indexOf("demo link") !== -1);
assert.ok(demoDiff.label.indexOf("tracker metadata") === -1);
var syncAbout = SJ.setProfile(SJ.emptyState(), { about: "An AI engineer working on retrieval." }, noon);
assert.ok(SJ.pendingSyncSummary(SJ.emptyState(), syncAbout).label.indexOf("about me") !== -1);

var outRateAdded = SJ.addOutreach(SJ.emptyState(), { name: "Alex Example", homework: "evals" }, noon);
var outRateState = SJ.markOutreachSent(outRateAdded.state, outRateAdded.id, "2026-12-27", noon);
assert.strictEqual(SJ.outreachResponseRate(outRateState).sent, 1);
assert.strictEqual(SJ.outreachResponseRate(outRateState).replies, 0);
assert.ok(SJ.validateFeed({ app: "jobs-swipe", schemaVersion: 1, jobs: [{ id: "x", title: "T", company: "C", companyResearch: 1 }] }).length > 0);

console.log("swipe.test.js: ok (" + feed.jobs.length + " public roles + overhaul checks)");
