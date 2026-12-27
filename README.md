# job-hunt

Public curated shortlist board for GenAI / ML roles. Static GitHub Pages site — filter Priority A/B roles, search by company/title/location, and open apply links. **career-ops never auto-applies**; every application stays human.

**Live:** [https://dong-xuyong.github.io/job-hunt/](https://dong-xuyong.github.io/job-hunt/)

**Swipe Jobs:** [https://dong-xuyong.github.io/job-hunt/swipe/](https://dong-xuyong.github.io/job-hunt/swipe/) — a weekly GenAI shortlist, swipe deck, demo attach, outreach drafts, and application tracking.

## Swipe Jobs feed

`swipe/data/latest.json` is the public deck. Rebuild it from the shortlist:

```bash
python3 scripts/build_swipe_feed.py
python3 scripts/build_swipe_feed.py --check
node tests/swipe.test.js
```

It only repeats roles already in `data/shortlist.json`. Stack, growth, company size, salary, and fit percentages are null because that file does not record them. `seenAt` is the shortlist scan date (2026-07-23), not a board's posted-at time.

The private superset, including career-pipeline roles, is `jobs-swipe/latest.json` in `Dong-Xuyong/progress-sync`. Saved and Applied decisions sync to `jobs-swipe/state.json` there, through the same browser GitHub token as the other apps (`dong-ui/gh-sync.js`, localStorage key `dong-gh-sync`). The app does not invent a second login. Without a token it keeps decisions in localStorage and can export `jobs-swipe-state.json`. See CONTRACT.md in progress-sync for the field list.

## How to rebuild

From the **Job search** root (`C:\Users\Dong\Desktop\Job search`):

```bash
python scripts/build_job_hunt.py
python scripts/sync_job_hunt.py
```

1. `build_job_hunt.py` — parses local career-ops shortlist into sanitized `job-hunt/data/shortlist.json`
2. `sync_job_hunt.py` — copies the public site into `Dong-Xuyong/job-hunt` and pushes for GitHub Pages

Dry-run sync (no push):

```bash
python scripts/sync_job_hunt.py --dry-run
```

No frontend build step — open `index.html` via a local static server, or use the live Pages URL after sync.

## Privacy

Only sanitized shortlist fields are published:

- Scan date and funnel counts (found → filtered → shortlisted)
- Optional target one-liner (role focus + geo; no compensation)
- Jobs: priority, company, title, location, note (if present), apply URL(s)

Never published: CV, email, phone, `profile.yml`, full pipeline, local filesystem paths, or private career-ops internals.
