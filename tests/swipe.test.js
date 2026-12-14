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

console.log("swipe.test.js: ok (" + feed.jobs.length + " public roles)");
