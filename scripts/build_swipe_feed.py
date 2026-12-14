#!/usr/bin/env python3
"""Build the public Swipe Jobs feed from data/shortlist.json.

The public file only repeats the already-published shortlist. Career-pipeline
leads stay in the private progress-sync feed (jobs-swipe/latest.json).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
SHORTLIST = ROOT / "data" / "shortlist.json"
OUT = ROOT / "swipe" / "data" / "latest.json"

UPDATED_AT = "2026-12-14T18:00:00+00:00"
SEEN_AT = "2026-07-23"


def source_of(url: str) -> str:
    if not url:
        return "No public posting"
    host = urlparse(url).netloc.lower()
    if host.startswith("www."):
        host = host[4:]
    rules = (
        ("linkedin.", "LinkedIn"),
        ("indeed.", "Indeed"),
        ("landing.jobs", "Landing.jobs"),
        ("itjobs.pt", "ITJobs.pt"),
        ("net-empregos.com", "Net-Empregos"),
        ("ashbyhq.com", "Ashby"),
        ("greenhouse.io", "Greenhouse"),
        ("lever.co", "Lever"),
        ("workable.com", "Workable"),
        ("teamtailor.com", "Teamtailor"),
        ("emprego24.pt", "Emprego24"),
        ("firststage.co", "First Stage"),
    )
    for needle, label in rules:
        if needle in host:
            return label
    return "Company site"


def mode_of(location: str) -> str | None:
    text = location.lower()
    if "hybrid" in text:
        return "Hybrid"
    if "on-site" in text or "onsite" in text:
        return "On-site"
    if "remote" in text:
        return "Remote"
    return None


def place_of(location: str, mode: str | None) -> str | None:
    lowered = location.lower()
    for name in ("Guimarães", "Braga", "Porto"):
        if name.lower() in lowered:
            return name
    if mode == "Remote" or "remote" in lowered:
        return "Remote"
    return None


def fit_note(job: dict, extra_priorities: list[str]) -> str:
    priority = job.get("priority") or "?"
    parts = [f"Priority {priority} on the 23 Jul 2026 shortlist."]
    note = (job.get("note") or "").strip()
    if note:
        if not note.endswith("."):
            note += "."
        parts.append(note)
    else:
        parts.append("No fit note was recorded on that scan.")
    for extra in extra_priorities:
        parts.append(f"The same apply link was also listed as Priority {extra}.")
    return " ".join(parts)


def convert(job: dict, extra_priorities: list[str]) -> dict:
    location = (job.get("location") or "").strip()
    urls = [u for u in (job.get("urls") or []) if isinstance(u, str) and u.strip()]
    url = urls[0] if urls else ""
    mode = mode_of(location)
    return {
        "id": job["id"],
        "title": job["title"],
        "company": job["company"],
        "place": place_of(location, mode),
        "mode": mode,
        "locationLabel": location or "Location not recorded",
        "stack": [],
        "growth": None,
        "size": None,
        "fitScore": None,
        "fitNote": fit_note(job, extra_priorities),
        "salary": None,
        "source": source_of(url),
        "url": url,
        "seenAt": SEEN_AT,
        "origin": "shortlist",
    }


def build(shortlist: dict) -> dict:
    grouped: dict[str, list[dict]] = {}
    order: list[str] = []
    for job in shortlist.get("jobs") or []:
        job_id = job.get("id")
        if not job_id:
            continue
        if job_id not in grouped:
            order.append(job_id)
            grouped[job_id] = []
        grouped[job_id].append(job)

    jobs = []
    for job_id in order:
        rows = grouped[job_id]
        extras = [row.get("priority") for row in rows[1:] if row.get("priority")]
        jobs.append(convert(rows[0], extras))

    return {
        "app": "jobs-swipe",
        "schemaVersion": 1,
        "updatedAt": UPDATED_AT,
        "dailyGoal": 15,
        "coverage": "shortlist",
        "provenance": (
            "Built from data/shortlist.json (scan 2026-07-23). "
            "Stack, growth, company size, salary, and fit percentages were not in that file, so those fields are null. "
            "The same apply link listed twice is one card. "
            "Career-pipeline roles live only in the private progress-sync file jobs-swipe/latest.json."
        ),
        "jobs": jobs,
    }


def main() -> int:
    shortlist = json.loads(SHORTLIST.read_text(encoding="utf-8"))
    payload = build(shortlist)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    if "--check" in sys.argv:
        current = OUT.read_text(encoding="utf-8") if OUT.exists() else ""
        if current != text:
            print("swipe/data/latest.json is out of date. Run scripts/build_swipe_feed.py", file=sys.stderr)
            return 1
        print(f"ok {len(payload['jobs'])} jobs")
        return 0
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT} ({len(payload['jobs'])} jobs)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
