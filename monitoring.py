#!/usr/bin/env python3
"""
HAWKEYE STERLING — RUNTIME MONITORING & DRIFT DETECTION  (monitoring.py)
Hawkeye Sterling V2 — operational observability for the screening control.
====================================================================
Two complementary monitors, both deterministic and persisted to git so there is
an auditable history:

  1. RUN METRICS (latency / usage / anomaly) — per-run stage timings, subject /
     LLM-call / error counts, and finding counts. Compared against the trailing
     baseline so an ANOMALY (e.g. coverage collapse, latency blow-out, error
     spike, finding-count cliff) is surfaced loudly instead of passing silently.

  2. SOURCE-COVERAGE DRIFT — per-list name counts vs their trailing median. A
     sanctions list that silently shrinks (bad parse, truncated download, format
     change) is the most dangerous failure mode in screening: it quietly creates
     false negatives. A sharp drop raises a degrade-loudly alarm and feeds the QA
     gate.

DESIGN: pure functions + JSON state in data/. No secrets, no PII (only names of
lists and aggregate counts/timings). No third-party dependencies.
"""
import os, json, time, datetime

METRICS_STATE_PATH  = os.environ.get("METRICS_STATE_PATH", "data/run-metrics.json")
COVERAGE_STATE_PATH = os.environ.get("COVERAGE_STATE_PATH", "data/source-coverage-state.json")
HISTORY_KEEP        = int(os.environ.get("MONITOR_HISTORY_KEEP", "30"))   # rolling window
COVERAGE_DROP_PCT   = float(os.environ.get("COVERAGE_DROP_PCT", "0.20"))  # >20% drop = alarm
LATENCY_FACTOR      = float(os.environ.get("LATENCY_ALARM_FACTOR", "3.0"))
ERROR_RATE_ALARM    = float(os.environ.get("ERROR_RATE_ALARM", "0.10"))   # >10% subjects errored
AM_ERROR_RATE_ALARM = float(os.environ.get("AM_ERROR_RATE_ALARM", "0.25"))  # >25% of subjects lost adverse-media coverage


# ── small JSON helpers (never raise) ──────────────────────────────────────────
def _load(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return default


def _save(path, data):
    # Atomic write (temp + os.replace) so a crash mid-write cannot corrupt the
    # metrics/coverage baseline the next run compares against. `makedirs` is
    # guarded on a non-empty dirname: a bare filename (no directory) yields
    # os.path.dirname("") == "" and os.makedirs("") would raise.
    tmp = f"{path}.{os.getpid()}.tmp"
    try:
        d = os.path.dirname(path)
        if d:
            os.makedirs(d, exist_ok=True)
        with open(tmp, "w") as f:
            json.dump(data, f, indent=1, sort_keys=True)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
        return True
    except Exception:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except Exception:
            # Best-effort temp cleanup only: the original file was never touched
            # (os.replace is atomic and did not run), so a stray .tmp is harmless
            # and there is nothing to recover or re-raise.
            pass
        return False


def _median(xs):
    xs = sorted(x for x in xs if isinstance(x, (int, float)))
    if not xs:
        return None
    n = len(xs)
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


# ── 1) RUN METRICS ────────────────────────────────────────────────────────────
class RunMetrics:
    """Collect timings + counters for one screening run.
        m = RunMetrics();
        with m.stage("sanctions"): ...
        m.set(subjects=520, errors=2); m.finalize(today, list_meta_counts)
    """
    def __init__(self, clock=time.time):
        self._clock = clock
        self.timings = {}     # stage -> seconds
        self.counts = {}      # arbitrary counters
        self._t0 = clock()

    def stage(self, name):
        return _Stage(self, name)

    def record_stage(self, name, seconds):
        self.timings[name] = round(self.timings.get(name, 0.0) + float(seconds), 3)

    def set(self, **kw):
        self.counts.update(kw)

    def snapshot(self, today, llm_calls=None):
        total = round(self._clock() - self._t0, 3)
        subjects = int(self.counts.get("subjects", 0) or 0)
        errors = int(self.counts.get("errors", 0) or 0)
        return {
            "date": today,
            "total_seconds": total,
            "timings": dict(self.timings),
            "counts": dict(self.counts),
            "error_rate": round(errors / subjects, 4) if subjects else 0.0,
            "llm_calls": dict(llm_calls or {}),
        }


class _Stage:
    def __init__(self, m, name):
        self.m, self.name = m, name
    def __enter__(self):
        self._t = self.m._clock(); return self
    def __exit__(self, *a):
        self.m.record_stage(self.name, self.m._clock() - self._t); return False


def analyze_run(snapshot, history):
    """Compare this run's snapshot to the trailing history. Returns
    {anomalies:[...], baseline:{...}}. Deterministic, explainable."""
    anomalies = []
    prev = [h for h in history if h.get("date") != snapshot.get("date")]
    # Latency anomaly vs median total.
    med_total = _median([h.get("total_seconds", 0) for h in prev])
    if med_total and snapshot["total_seconds"] > LATENCY_FACTOR * med_total:
        anomalies.append(
            f"latency {snapshot['total_seconds']:.0f}s ≥ {LATENCY_FACTOR:g}× median {med_total:.0f}s")
    # Error-rate anomaly (absolute).
    if snapshot["error_rate"] > ERROR_RATE_ALARM:
        anomalies.append(
            f"error rate {snapshot['error_rate']*100:.0f}% > {ERROR_RATE_ALARM*100:.0f}% threshold")
    # Subject-count cliff vs median (coverage of the book collapsed).
    med_subj = _median([h.get("counts", {}).get("subjects", 0) for h in prev])
    subj = snapshot["counts"].get("subjects", 0)
    if med_subj and subj < 0.5 * med_subj:
        anomalies.append(
            f"subjects screened {subj} < 50% of median {med_subj:.0f} — coverage drop")
    # Adverse-media COVERAGE loss (absolute): a large share of subjects had no
    # adverse screening from ANY net (news dead AND watchlist missing). Keyed on
    # am_blackout, not am_errors: a news-only loss while the deterministic
    # watchlist stands is a recall degradation — reported loudly in the run
    # report and counters, but not an escalation-grade failure (the watchlist
    # is the compensating control; feeds throttling shared CI egress is
    # environmental and can recur forever). Old snapshots predate the watchlist
    # and the am_blackout counter — for them news-lost WAS a blackout (no other
    # net existed), so fall back to am_errors: their history stays judged by
    # the reality of their own run. Sustained ⇒ escalation (anomaly-watch).
    am = snapshot["counts"].get("am_blackout")
    if am is None:
        am = snapshot["counts"].get("am_errors", 0)
    if subj and am / subj > AM_ERROR_RATE_ALARM:
        anomalies.append(
            f"adverse-media coverage lost for {am}/{subj} ({am/subj*100:.0f}%) > {AM_ERROR_RATE_ALARM*100:.0f}% — no net could screen them")
    return {"anomalies": anomalies,
            "baseline": {"median_total_seconds": med_total, "median_subjects": med_subj,
                         "history_runs": len(prev)}}


def _anomaly_types(snapshot, prev):
    """Category keys of the anomalies firing for one snapshot against its prior
    runs — the same thresholds analyze_run uses, but reduced to stable keys so an
    anomaly can be tracked ACROSS runs (the human strings carry run-specific
    numbers and cannot be compared for identity)."""
    t = set()
    med_total = _median([h.get("total_seconds", 0) for h in prev])
    if med_total and snapshot.get("total_seconds", 0) > LATENCY_FACTOR * med_total:
        t.add("latency")
    if snapshot.get("error_rate", 0) > ERROR_RATE_ALARM:
        t.add("error_rate")
    med_subj = _median([h.get("counts", {}).get("subjects", 0) for h in prev])
    subj = snapshot.get("counts", {}).get("subjects", 0)
    if med_subj and subj < 0.5 * med_subj:
        t.add("subjects")
    # Same blackout-first keying (with the pre-watchlist am_errors fallback)
    # as analyze_run — the two must agree or a run could escalate on a
    # category its own report never raised.
    am = snapshot.get("counts", {}).get("am_blackout")
    if am is None:
        am = snapshot.get("counts", {}).get("am_errors", 0)
    if subj and am / subj > AM_ERROR_RATE_ALARM:
        t.add("adverse_media")
    return t


def sustained_anomalies(history, window=3):
    """Anomaly categories present in EVERY one of the last `window` runs — a
    persistent degradation worth escalating, as distinct from a single-run blip.
    Each run is judged against the runs strictly before it. Fewer than `window`
    runs ⇒ nothing sustained yet. Returns a sorted list of category keys."""
    hist = [h for h in (history or []) if isinstance(h, dict)]
    if window < 1 or len(hist) < window:
        return []
    per_run = [_anomaly_types(hist[i], hist[:i]) for i in range(len(hist) - window, len(hist))]
    return sorted(set.intersection(*per_run)) if per_run else []


# Human labels for the escalation message / issue body.
_ANOMALY_LABELS = {
    "latency": "runtime latency blow-out",
    "error_rate": "elevated error rate",
    "subjects": "subject-coverage drop",
    "adverse_media": "adverse-media coverage lost (no net could screen the affected subjects)",
    "stale_history": "screening pipeline appears STALE (no recent run — possible dead cron / auth failure)",
}

# A screening run is expected at least this often; if the newest snapshot is older
# than this many days the pipeline is treated as stale (env-tunable).
_STALE_MAX_AGE_DAYS = int(os.environ.get("METRICS_MAX_AGE_DAYS", "3"))


def _days_between(older, newer):
    try:
        do = datetime.datetime.strptime(str(older)[:10], "%Y-%m-%d").date()
        dn = datetime.datetime.strptime(str(newer)[:10], "%Y-%m-%d").date()
        return (dn - do).days
    except Exception:
        return None


def escalation(history=None, window=3, path=None, today=None, max_age_days=None):
    """Decide whether sustained anomalies warrant raising an alert. Reads the
    persisted metrics history when `history` is not supplied. Safe: missing or
    short history ⇒ {escalate: False} unless `today` is supplied (see below).

    When `today` is given, ALSO run a staleness/heartbeat check: if screening has
    stopped running entirely the content never changes, so the content-based
    anomalies can never fire — the single most severe degradation (a dead
    pipeline) would be invisible. Detect it by comparing the newest snapshot's
    date to `today`. Pure given its inputs."""
    hist = history if history is not None else _load(path or METRICS_STATE_PATH, [])
    hist = hist if isinstance(hist, list) else []
    types = sustained_anomalies(hist, window)
    if today:
        limit = _STALE_MAX_AGE_DAYS if max_age_days is None else max_age_days
        dates = [h.get("date") for h in hist if isinstance(h, dict) and h.get("date")]
        newest = max(dates) if dates else None
        age = _days_between(newest, today) if newest else None
        if newest is None or (age is not None and age > limit):
            if "stale_history" not in types:
                types = list(types) + ["stale_history"]
    return {"escalate": bool(types), "types": types,
            "summary": "; ".join(_ANOMALY_LABELS.get(t, t) for t in types),
            "window": window}


def persist_run(snapshot, path=None):
    """Append the snapshot to the rolling history file (keeps HISTORY_KEEP)."""
    p = path or METRICS_STATE_PATH
    hist = _load(p, [])
    if not isinstance(hist, list):
        hist = []
    hist = [h for h in hist if h.get("date") != snapshot.get("date")]
    hist.append(snapshot)
    hist = hist[-HISTORY_KEEP:]
    _save(p, hist)
    return hist


def monitor_run(today, counts, timings=None, llm_calls=None, path=None, persist=True):
    """Convenience: build a snapshot from plain dicts, analyze vs history, persist.
    Returns {snapshot, anomalies, baseline}.

    persist=False (onboarding runs): a handful-of-subjects run must not enter the
    history — persist_run dedups BY DATE, so its snapshot would REPLACE the same
    day's full daily batch and poison every baseline median (the committed
    history carries subjects=2 days from exactly this). Such runs still get the
    absolute checks (error rate, adverse-media rate) — judged against an empty
    baseline so the daily batch's latency/subject medians don't misfire on a
    deliberately tiny run — and never report sustained anomalies (that is the
    daily batch's, and anomaly-watch's, job)."""
    snap = {"date": today, "total_seconds": float((timings or {}).get("total", 0.0)),
            "timings": dict(timings or {}),
            "counts": dict(counts or {}),
            "error_rate": round((counts.get("errors", 0) or 0) / counts["subjects"], 4)
                          if counts.get("subjects") else 0.0,
            "llm_calls": dict(llm_calls or {})}
    p = path or METRICS_STATE_PATH
    if not persist:
        res = analyze_run(snap, [])
        res["sustained"] = []
        return {"snapshot": snap, **res}
    hist = _load(p, [])
    res = analyze_run(snap, hist if isinstance(hist, list) else [])
    updated = persist_run(snap, p)
    res["sustained"] = sustained_anomalies(updated)
    return {"snapshot": snap, **res}


# Thin news coverage also earns a make-up sweep. On 3 Oct 2026 GDELT reached 0
# subjects and Google News 24, so 972 of 996 subjects were reached by Bing
# alone; am_errors stayed 0 (one feed counts as covered) and the 03:07 make-up
# firing exited in 40 s. A subject reached by ONE feed or NONE counts as thin;
# when they are at least this share of the book, a fresh runner re-sweeps.
# A make-up run never re-triggers on thin coverage alone (bounded: at most one
# thin-coverage make-up per day). 0 disables.
MAKEUP_THIN_FEED_PCT = float(os.environ.get("MAKEUP_THIN_FEED_PCT", "0.5"))

def makeup_decision(today, path=None):
    """Should a same-day coverage MAKE-UP sweep run? Consulted by the retry
    firings of the daily screening on days that already have a successful run:
    the free news feeds rate-limit per IP, so a run can succeed with part of
    the book uncovered (am_errors / pep_errors > 0) — a later firing on a
    FRESH runner (fresh egress IP) can win that coverage back. Reads only the
    committed run-metrics counts (no subject names, no PII) and degrades
    loudly: an unreadable/absent snapshot means coverage cannot be verified,
    so the answer is sweep, never a silent all-clear.

    Returns {"sweep": bool, "uncovered": int|None, "reason": str}.
    """
    hist = _load(path or METRICS_STATE_PATH, [])
    todays = ([h for h in hist if isinstance(h, dict) and h.get("date") == today]
              if isinstance(hist, list) else [])
    if not todays:
        return {"sweep": True, "uncovered": None,
                "reason": "no run-metrics snapshot for today — coverage cannot be verified, sweeping"}
    counts = todays[-1].get("counts") or {}
    # Deadline-deferred subjects (delivery-target budget) count as uncovered
    # exactly like rate-limited ones: the make-up pass is how they get their
    # news sweep back the same day.
    am = int(counts.get("am_errors") or 0) + int(counts.get("am_skipped") or 0)
    pep = int(counts.get("pep_errors") or 0)
    if am or pep:
        bits = []
        if am:
            bits.append(f"{am} subject(s) lost or deferred news coverage")
        if pep:
            bits.append(f"{pep} individual(s) lost PEP coverage")
        return {"sweep": True, "uncovered": am + pep,
                "reason": " and ".join(bits) + " in today's earlier run"}
    subjects = int(counts.get("subjects") or 0)
    thin = int(counts.get("feed_single") or 0) + int(counts.get("feed_none") or 0)
    if (MAKEUP_THIN_FEED_PCT > 0 and subjects and not counts.get("makeup")
            and thin / subjects >= MAKEUP_THIN_FEED_PCT):
        return {"sweep": True, "uncovered": thin,
                "reason": (f"{thin} of {subjects} subject(s) were reached by one news feed or none "
                           "in today's earlier run — re-sweeping from a fresh runner for multi-feed coverage")}
    return {"sweep": False, "uncovered": 0,
            "reason": "today's earlier run had full news + PEP coverage — make-up sweep not needed"}


# ── 2) SOURCE-COVERAGE DRIFT ──────────────────────────────────────────────────
def check_source_coverage(list_meta, today, path=None):
    """Compare each list's current name count to its trailing median. Returns
    {alarms:[...], drops:[...], updated:bool}. A core list that drops sharply is
    an ALARM (degrade loudly); a supplementary list is a soft note.

    list_meta: {key: {count, tier}}  (as produced by load_all_lists)
    """
    p = path or COVERAGE_STATE_PATH
    state = _load(p, None)
    if not isinstance(state, dict):
        if os.path.exists(p):
            # Resetting the baseline here would hide a truncated list: with no
            # history there is nothing to compare today's count to.
            return {"alarms": ["list coverage baseline is unreadable — today's list sizes were NOT "
                               "compared to their history; treat sanctions as DEGRADED until it is restored"],
                    "drops": [], "updated": False}
        state = {}
    alarms, drops = [], []
    for key, meta in (list_meta or {}).items():
        count = int(meta.get("count", 0) or 0)
        tier = meta.get("tier", "core")
        quarantined = False
        hist = state.get(key, {}).get("history", [])
        med = _median([h["count"] for h in hist if isinstance(h.get("count"), (int, float))])
        if med and med > 0:
            drop = (med - count) / med
            if drop >= COVERAGE_DROP_PCT:
                msg = (f"{key.upper()} list coverage dropped {drop*100:.0f}% "
                       f"({count:,} now vs trailing median {med:,.0f})")
                drops.append(msg)
                if tier == "core":
                    quarantined = True
                    since = state.get(key, {}).get("alarm_since") or today
                    try:
                        days = (datetime.date.fromisoformat(today)
                                - datetime.date.fromisoformat(since)).days + 1
                    except ValueError:
                        days = 1
                    alarms.append(msg + f" — possible bad parse / truncated source (unresolved for {days} day(s)); "
                                  "treat sanctions as DEGRADED until verified")
        # update history (skip zero counts — those are handled by degrade-loudly elsewhere)
        entry = state.setdefault(key, {"history": []})
        entry["history"] = [h for h in entry["history"] if h.get("date") != today]
        # A core-list count that triggered the alarm is NOT fed into the baseline:
        # recorded, it becomes the median after about half the window and the
        # alarm goes silent while the source is still broken. The alarm now
        # persists until the count recovers (which clears it) or the baseline
        # is deliberately reset by deleting this list's entry from the state file.
        if quarantined:
            entry.setdefault("alarm_since", today)
        else:
            entry.pop("alarm_since", None)
            if count > 0:
                entry["history"].append({"date": today, "count": count})
        entry["history"] = entry["history"][-HISTORY_KEEP:]
        entry["tier"] = tier
    updated = _save(p, state)
    return {"alarms": alarms, "drops": drops, "updated": updated}


# ── REPORT RENDER ─────────────────────────────────────────────────────────────
def build_monitoring_section(run_result, coverage_result, txn_status=None):
    """Render the operational-monitoring block for the report."""
    L = []
    snap = run_result.get("snapshot", {})
    anomalies = run_result.get("anomalies", [])
    base = run_result.get("baseline", {})
    L.append("Operational monitoring (latency · usage · anomaly · coverage drift):")
    L.append(f"   Runtime: {snap.get('total_seconds', 0):.0f}s   "
             f"Subjects: {snap.get('counts', {}).get('subjects', 0)}   "
             f"Errors: {snap.get('counts', {}).get('errors', 0)} "
             f"({snap.get('error_rate', 0)*100:.0f}%)")
    llm = snap.get("llm_calls", {})
    if llm:
        L.append(f"   LLM usage: {llm.get('attempted',0)} call(s) · "
                 f"{llm.get('ok',0)} ok · {llm.get('failed',0)} failed"
                 + (f" · {llm['cached']} reused from cache (not re-billed)" if llm.get("cached") else ""))
        # Skipped model calls have TWO distinct meanings:
        #   1) permanently open circuit for this run (unreachable / final refusal)
        #   2) temporary HTTP 429 backoff, eligible to recover after Retry-After.
        # They must never share an "AI circuit OPEN" label. Legacy snapshots
        # predate the new sub-counters and are marked "reason unavailable"
        # instead of inventing a breaker trip from an aggregate count.
        if llm.get("attempted", 0) > 0 and llm.get("ok", 0) == 0 and not llm.get("skipped"):
            L.append(f"      WARNING: 0 of {llm['attempted']} model calls succeeded; every item carries "
                     "DETERMINISTIC triage/summaries only (severity floors intact, no finding dropped)")
        skipped = llm.get("skipped", 0) or 0
        if skipped:
            if "circuit_skipped" in llm or "rate_limited_skipped" in llm:
                circuit = min(skipped, max(0, llm.get("circuit_skipped", 0) or 0))
                rate_limited = min(skipped - circuit, max(0, llm.get("rate_limited_skipped", 0) or 0))
            else:
                circuit = rate_limited = 0
            unattributed = skipped - circuit - rate_limited
            if circuit:
                L.append(f"      ⚠ AI circuit OPEN — {circuit} model call(s) skipped after "
                         "repeated failures or a credit/usage-limit refusal; those items carry DETERMINISTIC "
                         "triage/summaries only (severity floors intact, no finding dropped)")
            if rate_limited:
                # A later independent breaker trip is possible in the same run.
                # Do not claim the circuit stayed closed if it subsequently
                # opened for a different reason.
                state = ("429 cooldown did not itself trip the circuit; "
                         "other open-circuit skips are reported separately"
                         if circuit else "AI circuit remained CLOSED")
                L.append(f"      ⚠ LLM rate-limit cooldown (HTTP 429) — {rate_limited} model call(s) "
                         "deferred while provider requests are paused; those items carry DETERMINISTIC "
                         f"triage/summaries only ({state})")
            if unattributed:
                L.append(f"      ⚠ LLM coverage degraded — {unattributed} model call(s) skipped, "
                         "reason unavailable in legacy/incomplete telemetry; verify model status "
                         "(deterministic triage remains in force)")
    if base.get("history_runs"):
        L.append(f"   Baseline: {base['history_runs']} prior run(s); "
                 f"median runtime {(_fmt(base.get('median_total_seconds')))}, "
                 f"median subjects {(_fmt_count(base.get('median_subjects')))}")
    if anomalies:
        L.append("   ⚠ ANOMALIES:")
        for a in anomalies:
            L.append(f"      ⚠ {a}")
    else:
        L.append("   ✅ no runtime anomalies vs baseline")
    sustained = run_result.get("sustained", [])
    if sustained:
        L.append("   ⚠⚠ SUSTAINED ANOMALY — ESCALATE: "
                 + ", ".join(_ANOMALY_LABELS.get(s, s) for s in sustained)
                 + " persisted across recent runs; raise to the MLRO / open an alert "
                   "(routed automatically by the anomaly-watch workflow).")
    drops = coverage_result.get("drops", [])
    if drops:
        L.append("   ⚠ SOURCE-COVERAGE DRIFT:")
        for d in drops:
            L.append(f"      ⚠ {d}")
    else:
        L.append("   ✅ source coverage stable vs trailing baseline")
    if txn_status:
        L.append(f"   {txn_status}")
    return "\n".join(L)


def _fmt(x):
    # Durations always carry the seconds unit — "45" vs "150s" in the same
    # report line reads as two different quantities (count? minutes?).
    return "n/a" if x is None else f"{x:.0f}s"


def _fmt_count(x):
    # A plain count (subjects/runs) — never carries a seconds unit like _fmt.
    return "n/a" if x is None else f"{x:.0f}"


# ── CLI ───────────────────────────────────────────────────────────────────────
# `python monitoring.py escalate [metrics-state.json]` prints a one-line JSON
# escalation verdict for the anomaly-watch workflow to act on. Always exits 0
# (a missing/short history is simply "no escalation"), so the workflow stays
# green and only opens an issue when there is a genuine sustained anomaly.
# ── Population Stability Index (docs/aims/population-stability-monitoring.md) ─
# The spec's §1 metric, as a pure function so the quarterly review and the
# eventual scheduled wiring compute it the same way:
#   PSI = Σ over bins (actual% − expected%) × ln(actual% ÷ expected%)
# Guards from the spec: bins whose EXPECTED count is < 5 are merged into the
# next bin before computing (a trailing remainder merges backwards), and a
# window with total actual or expected n < 50 reports "n too small", never a
# score. A bin with actual (or expected) share 0 after merging would make the
# log undefined; it is floored at PSI_EPSILON, the usual convention, and the
# floor is reported so the reader knows the score leaned on it.
PSI_MIN_N = 50
PSI_MIN_BIN = 5
PSI_EPSILON = 1e-4

def psi_reading(value):
    """§1 reading: < 0.10 stable · 0.10–0.25 investigate · > 0.25 action."""
    if value is None:
        return "n too small"
    if value < 0.10:
        return "stable"
    return "investigate" if value <= 0.25 else "action"

def population_stability_index(expected, actual):
    """expected/actual: equal-length lists of bin COUNTS (same bin order).
    Returns {"psi": float|None, "reading": str, "bins": int, "floored": int,
    "n_expected": int, "n_actual": int}. Never raises on short or empty data:
    a window too small to judge says so instead of reporting a number."""
    if len(expected) != len(actual) or not expected:
        raise ValueError("expected and actual must be non-empty and the same length")
    exp = [max(0, int(x)) for x in expected]
    act = [max(0, int(x)) for x in actual]
    n_e, n_a = sum(exp), sum(act)
    out = {"psi": None, "reading": "n too small", "bins": 0, "floored": 0,
           "n_expected": n_e, "n_actual": n_a}
    if n_e < PSI_MIN_N or n_a < PSI_MIN_N:
        return out
    merged, cur_e, cur_a = [], 0, 0
    for e, a in zip(exp, act):
        cur_e += e
        cur_a += a
        if cur_e >= PSI_MIN_BIN:
            merged.append([cur_e, cur_a])
            cur_e, cur_a = 0, 0
    if cur_e or cur_a:
        if merged:
            merged[-1][0] += cur_e
            merged[-1][1] += cur_a
        else:
            merged.append([cur_e, cur_a])
    import math
    total, floored = 0.0, 0
    for e, a in merged:
        pe, pa = e / n_e, a / n_a
        if pe <= 0 or pa <= 0:
            floored += 1
            pe, pa = max(pe, PSI_EPSILON), max(pa, PSI_EPSILON)
        total += (pa - pe) * math.log(pa / pe)
    out.update(psi=round(total, 6), reading=psi_reading(total), bins=len(merged), floored=floored)
    return out


if __name__ == "__main__":
    import sys
    mode = sys.argv[1] if len(sys.argv) > 1 else "escalate"
    if mode == "escalate":
        state = sys.argv[2] if len(sys.argv) > 2 else None
        # Pass today so a dead pipeline (stale history) escalates even though its
        # content-based anomalies can never fire once runs stop.
        print(json.dumps(escalation(path=state, today=datetime.date.today().isoformat())))
    else:
        sys.stderr.write(f"unknown mode: {mode}\n")
        sys.exit(2)
