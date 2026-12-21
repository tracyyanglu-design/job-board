"""Fetch design roles from public Ashby, Greenhouse and Lever job boards.

Reads config/sources.json, writes data/jobs.json and data/status.json.
Standard library only, so the GitHub Action needs no installs.
Run locally with:  python3 tools/fetch_jobs.py
"""
import html
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = "job-board-fetcher/1.0 (+https://github.com)"

# Titles worth keeping, and titles to drop even if they say "design".
KEEP = re.compile(r"\b(product|ux|ui|interaction|experience|visual|content|systems?|founding|staff|senior|lead|principal)\b.*\bdesign(er)?\b|\bdesigner\b|\bdesign (lead|manager|director)\b|\bhead of design\b|\bdesign systems?\b", re.I)
DROP = re.compile(r"\b(graphic|brand|marketing|motion|industrial|hardware|interior|mechanical|chip|silicon|asic|circuit|instructional|game|level|sound|fashion|packaging|physical|analog|rf|pcb|verification)\b|\bintern(ship)?\b|engineer|recruit|product manage|policy|learning|curriculum|advocate|\bweb designer", re.I)

NON_US = re.compile(r"london|dublin|paris|berlin|amsterdam|munich|zurich|stockholm|madrid|barcelona|lisbon|warsaw|toronto|vancouver|montreal|bangalore|bengaluru|hyderabad|mumbai|delhi|pune|chennai|singapore|tokyo|seoul|sydney|melbourne|tel aviv|são paulo|sao paulo|mexico|bogot|buenos aires|\buk\b|united kingdom|ireland|germany|france|india|canada|japan|australia|brazil|israel|emea|apac|latam|europe", re.I)

LEVELS = [
    ("Principal", r"\bprincipal\b|\bdistinguished\b"),
    ("Staff", r"\bstaff\b"),
    ("Lead", r"\blead\b|\bfounding\b|\bhead of\b"),
    ("Manager", r"\bmanager\b|\bdirector\b"),
    ("Senior", r"\bsenior\b|\bsr\.?\b|\biii\b"),
    ("Mid", r"\bii\b|\bmid\b"),
    ("Junior", r"\bjunior\b|\bassociate\b|\bentry\b|\bnew grad\b|\bi\b"),
]

DOMAIN_TERMS = {
    "AI": r"\bai\b|\bml\b|machine learning|\bllms?\b|\bagents?\b|agentic|generative|copilot|\bmodels?\b",
    "Growth": r"\bgrowth\b|activation|onboarding|conversion|monetization|experimentation",
    "Design systems": r"design systems?|component librar|design tokens",
    "B2B SaaS": r"\bb2b\b|\bsaas\b|enterprise|admin|workflow",
    "Fintech": r"payments?|fintech|banking|checkout|billing",
    "Social": r"\bsocial\b|community|creators?|messaging|inbox",
}


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def plain(text):
    text = html.unescape(text or "")
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def money_to_k(v):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if v > 1000:
        v = v / 1000
    return round(v)


SAL_RE = re.compile(r"\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d+)?\s?[kK])\s*(?:[-–—]|to)\s*\$?\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d+)?\s?[kK])")


def salary_from_text(text):
    m = SAL_RE.search(text or "")
    if not m:
        return None

    def k(s):
        s = s.replace(",", "").replace(" ", "")
        return round(float(s[:-1])) if s[-1] in "kK" else round(float(s) / 1000)

    lo, hi = k(m.group(1)), k(m.group(2))
    if 60 <= lo <= hi <= 800:
        return [lo, hi]
    return None


def bucket(loc, remote):
    s = (loc or "").lower()
    if re.search(r"new york|nyc|brooklyn", s):
        return "NYC"
    if re.search(r"washington|\bdc\b|arlington|alexandria|reston|mclean|virginia|\bva\b|maryland|bethesda", s):
        return "DC area"
    if re.search(r"san francisco|\bsf\b|bay area|palo alto|mountain view|menlo park|oakland|san jose|sunnyvale|south san francisco", s):
        return "SF Bay Area"
    if remote or "remote" in s:
        return "Remote US"
    return "Other US"


def level(title):
    for name, rx in LEVELS:
        if re.search(rx, title, re.I):
            return name
    return "Mid"


def domains(text, base):
    out = list(base)
    for d, rx in DOMAIN_TERMS.items():
        if d not in out and re.search(rx, text, re.I):
            out.append(d)
    return out


def keep(title, loc, remote):
    if not KEEP.search(title) or DROP.search(title):
        return False
    if NON_US.search(loc or "") and not re.search(r"\bus\b|united states|usa|americas|north america|new york|san francisco", loc or "", re.I):
        return False
    return True


def iso(ts):
    if ts is None:
        return None
    if isinstance(ts, (int, float)):
        return datetime.fromtimestamp(ts / 1000, tz=timezone.utc).date().isoformat()
    return str(ts)[:10]


def from_ashby(c):
    d = get(f"https://api.ashbyhq.com/posting-api/job-board/{c['slug']}?includeCompensation=true")
    for j in d.get("jobs", []):
        if j.get("isListed") is False:
            continue
        locs = [j.get("location") or ""] + [a.get("location", "") for a in j.get("secondaryLocations") or []]
        loc = " / ".join(x for x in locs if x)
        remote = bool(j.get("isRemote")) or (j.get("workplaceType") or "").lower() == "remote"
        sal = None
        comp = j.get("compensation") or {}
        for comp_part in comp.get("summaryComponents") or []:
            if (comp_part.get("compensationType") or "").lower() == "salary":
                lo, hi = money_to_k(comp_part.get("minValue")), money_to_k(comp_part.get("maxValue"))
                if lo and hi:
                    sal = [lo, hi]
        text = plain(j.get("descriptionPlain") or j.get("descriptionHtml"))
        if not sal:
            sal = salary_from_text(comp.get("compensationTierSummary") or "") or salary_from_text(text)
        yield dict(id=f"ashby-{c['slug']}-{j.get('id')}", title=j.get("title", ""), loc=loc, remote=remote,
                   workplace=j.get("workplaceType") or "", url=j.get("jobUrl") or j.get("applyUrl"),
                   posted=iso(j.get("publishedAt")), sal=sal, text=text, team=j.get("department") or j.get("team") or "")


def from_greenhouse(c):
    d = get(f"https://boards-api.greenhouse.io/v1/boards/{c['slug']}/jobs?content=true")
    for j in d.get("jobs", []):
        loc = (j.get("location") or {}).get("name", "")
        text = plain(j.get("content"))
        yield dict(id=f"gh-{c['slug']}-{j.get('id')}", title=j.get("title", ""), loc=loc,
                   remote="remote" in loc.lower(), workplace="", url=j.get("absolute_url"),
                   posted=iso(j.get("first_published") or j.get("updated_at")), sal=salary_from_text(text), text=text,
                   team=", ".join(x.get("name", "") for x in j.get("departments") or []))


def from_lever(c):
    d = get(f"https://api.lever.co/v0/postings/{c['slug']}?mode=json")
    for j in d:
        cat = j.get("categories") or {}
        loc = " / ".join(cat.get("allLocations") or [cat.get("location") or ""])
        sr = j.get("salaryRange") or {}
        sal = None
        if sr.get("min") and sr.get("max") and (sr.get("interval") or "per-year-salary").startswith("per-year"):
            sal = [money_to_k(sr["min"]), money_to_k(sr["max"])]
        text = plain(j.get("descriptionPlain") or j.get("description")) + " " + plain(j.get("additionalPlain"))
        if not sal:
            sal = salary_from_text(text)
        yield dict(id=f"lever-{c['slug']}-{j.get('id')}", title=j.get("text", ""), loc=loc,
                   remote=(j.get("workplaceType") or "") == "remote" or "remote" in loc.lower(),
                   workplace=j.get("workplaceType") or "", url=j.get("hostedUrl"),
                   posted=iso(j.get("createdAt")), sal=sal, text=text, team=cat.get("team") or "")


FETCH = {"ashby": from_ashby, "greenhouse": from_greenhouse, "lever": from_lever}
SRC_NAME = {"ashby": "Ashby", "greenhouse": "Greenhouse", "lever": "Lever"}


def main():
    cfg = json.loads((ROOT / "config/sources.json").read_text())
    out_path = ROOT / "data/jobs.json"
    prev = {}
    if out_path.exists():
        try:
            prev = {j["id"]: j for j in json.loads(out_path.read_text()).get("jobs", [])}
        except Exception:
            prev = {}
    today = datetime.now(timezone.utc).date().isoformat()
    jobs, status = [], []
    for c in cfg["companies"]:
        fn = FETCH.get(c.get("ats"))
        row = {"company": c["name"], "ats": c.get("ats"), "slug": c.get("slug")}
        if not fn:
            row["error"] = "unknown ats"
            status.append(row)
            continue
        try:
            n_all = n_kept = 0
            for j in fn(c):
                n_all += 1
                if not keep(j["title"], j["loc"], j["remote"]):
                    continue
                n_kept += 1
                text = j.pop("text")
                j.update(
                    co=c["name"], src=SRC_NAME[c["ats"]], size=c.get("size", ""),
                    level=level(j["title"]), where=bucket(j["loc"], j["remote"]),
                    dom=domains(j["title"] + " " + j["team"] + " " + text[:4000], c.get("domains", [])),
                    text=text[:2500],
                    seen=prev.get(j["id"], {}).get("seen", today),
                )
                if not j.get("posted"):
                    j["posted"] = j["seen"]
                jobs.append(j)
            row.update(ok=True, postings=n_all, design_roles=n_kept)
        except urllib.error.HTTPError as e:
            row["error"] = f"HTTP {e.code} (check the slug)"
        except Exception as e:  # noqa: BLE001 - report and keep going
            row["error"] = f"{type(e).__name__}: {e}"[:200]
        status.append(row)
        time.sleep(0.3)
    # One row per role: merge the same title at the same company posted in several cities.
    merged = {}
    for j in jobs:
        key = (j["co"], j["title"].strip().lower())
        if key in merged:
            m = merged[key]
            if j["loc"] and j["loc"] not in m["loc"]:
                m["loc"] = m["loc"] + " / " + j["loc"]
            order = ["Remote US", "DC area", "NYC", "SF Bay Area", "Other US"]
            if order.index(j["where"]) < order.index(m["where"]):
                m["where"] = j["where"]
        else:
            merged[key] = j
    jobs = list(merged.values())
    jobs.sort(key=lambda j: j.get("posted") or "", reverse=True)
    stamp = datetime.now(timezone.utc).isoformat(timespec="minutes")
    (ROOT / "data").mkdir(exist_ok=True)
    out_path.write_text(json.dumps({"updated": stamp, "jobs": jobs}, ensure_ascii=False, separators=(",", ":")))
    (ROOT / "data/status.json").write_text(json.dumps({"updated": stamp, "sources": status}, indent=1))
    ok = sum(1 for s in status if s.get("ok"))
    print(f"{len(jobs)} design roles from {ok}/{len(status)} boards")
    for s in status:
        if s.get("error"):
            print(f"  ! {s['company']} ({s['ats']}/{s['slug']}): {s['error']}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
