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
assert.ok(swipeHtml.indexOf('aria-label="Back to apps hub"') !== -1);
assert.ok(swipeHtml.indexOf(">Jobs</a>") !== -1);
assert.strictEqual(swipeHtml.indexOf("dx-home"), -1);
assert.strictEqual(swipeHtml.indexOf("goal-ring"), -1);
assert.strictEqual(swipeHtml.indexOf("data-tab"), -1);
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
assert.ok(swipeCss.indexOf("min-height: 52px") !== -1);
assert.ok(boardHtml.indexOf('href="https://dong-xuyong.github.io/"') !== -1);
assert.ok(boardHtml.indexOf('aria-label="Back to apps hub"') !== -1);
assert.ok(boardHtml.indexOf(">Shortlist</a>") !== -1);
assert.strictEqual(boardHtml.indexOf("dx-home"), -1);
assert.ok(boardCss.indexOf(".dx-title-link") !== -1);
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
assert.ok(swipeHtml.indexOf("styles.css?v=5") !== -1);
assert.ok(swipeHtml.indexOf("logic.js?v=5") !== -1);
assert.ok(swipeHtml.indexOf("app.js?v=5") !== -1);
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

console.log("swipe.test.js: ok (" + feed.jobs.length + " public roles)");
