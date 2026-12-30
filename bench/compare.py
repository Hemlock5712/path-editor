"""Ours against the newest Choreo, PathPlanner and BLine, in one command: run it again whenever they change.

    python bench/compare.py --check          # what is new since the last comparison; runs nothing
    python bench/compare.py                  # fetch, build, tune and race; about 5 minutes on 16 cores
                                             # (a new Choreo adds about 4 of solving, once)
    python bench/compare.py --quick          # fewer seeds and pairs, about 2 minutes; prints, saves nothing
    python bench/compare.py --force          # race again although nothing is new

Needs JAVA_HOME at the JDK 25, git, cargo and node. It builds ours from this checkout, then
1. finds Choreo's newest release (pre-releases too), PathPlanner's newest 2027 release, or its `new-path` branch
   until there is one, BLine-Lib's newest 2027 release and BLine-Web's (its `bline-2027` branch until there is one), and
   gets them into bench/out/rivals (gitignored);
2. solves the ten courses with Choreo at each planning share, finishes them with BLine-Web's Generate, and optimises ours;
3. tunes the rivals on the courses: the quickest settings with every run finished and every waypoint passed within
   10 cm. Ours runs the library's defaults, and once more with its read-ahead tuned. Choreo runs with ChoreoLib's
   documented controller, and once more with its feed-forward read ahead, which ours does by itself;
4. races them, planned (matched.py) and on the fly (h2h.py; Choreo and BLine have no pathfinder);
5. checks the results are sane, then writes bench/COMPARISON.md and adds the run to bench/comparison_history.json.

It stops with an error, and saves nothing, when a rival can't be built, a run fails, or a tuned rival can't finish:
that is far more often its code having changed under our wrapper than the rival having got slow.
It builds and runs the rivals' own code from GitHub.
"""

import argparse
import datetime
import hashlib
import io
import json
import multiprocessing as mp
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402

import h2h  # noqa: E402
import matched  # noqa: E402
from matched import BASE, DISTURB, name  # noqa: E402

RIVALS = os.path.join(HERE, "out", "rivals")
HISTORY = os.path.join(HERE, "comparison_history.json")
REPORT = os.path.join(HERE, "COMPARISON.md")
PP_REPO = "https://github.com/mjansen4857/pathplanner"
PP_BRANCH = "new-path"
BLINE_REPO = "https://github.com/edanliahovetsky/BLine-Lib"
BLINE_WEB_REPO = "https://github.com/edanliahovetsky/BLine-Web"
CHOREO_REPO = "SleipnirGroup/Choreo"
CHOREO_ZIP = "{}-{}-standalone.zip".format({"Darwin": "macOS"}.get(platform.system(), platform.system()),
                                          "aarch64" if platform.machine().lower() in ("arm64", "aarch64") else "x86_64")
CHOREO_CLI = "choreo-cli.exe" if os.name == "nt" else "choreo-cli"
WAYPOINT_CM = 10.0
SHARES = (0.75, 0.8, 0.85, 0.9, 0.95)
BLINE_SHARES = (0.9, 0.95)
BLINE_LARGEST = (0.4, 0.45, 0.5)  # m: the widest handoff left to BLine-Web; at 0.55 a waypoint is missed by 10.5 cm (10 seeds)
CHANGED = 0.01  # a number that moved by more than this is called out


class Problem(Exception):
    """Something that makes the comparison untrustworthy: reported, and nothing is saved."""


# ================================================================================ the newest versions
def _get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "path-bench"})
    with urllib.request.urlopen(request, timeout=60) as r:
        return r.read()


def _run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode:
        raise Problem(f"`{' '.join(map(str, cmd))[:160]}` failed:\n{(r.stderr or r.stdout).strip()[-1500:]}")
    return r.stdout


def version_key(tag):
    """Sorts v2027.0.0-alpha-3 < v2027.0.0-beta-1 < v2027.0.0, and a late 2026 patch below all of them."""
    number, _, stage = tag.lstrip("v").partition("-")
    word = re.match(r"[a-z]*", stage).group()
    return ([int(n) for n in re.findall(r"\d+", number)], not stage, word, [int(n) for n in re.findall(r"\d+", stage)])


def newest_choreo():
    """The highest release, pre-releases included, and the archive with its command line for this computer."""
    releases = json.loads(_get(f"https://api.github.com/repos/{CHOREO_REPO}/releases"))
    for release in sorted(releases, key=lambda r: version_key(r["tag_name"]), reverse=True):
        for a in release["assets"]:
            if a["name"].endswith(CHOREO_ZIP):
                return {"version": release["tag_name"], "url": a["browser_download_url"], "digest": a.get("digest")}
    raise Problem(f"no Choreo release has a {CHOREO_ZIP}: its releases have changed")


def newest_2027(repo, branch):
    """The newest 2027 tag, or the branch the 2027 code is on while there is none."""
    refs = [line.split("\t") for line in _run(["git", "ls-remote", repo]).splitlines()]
    commits = {ref: sha for sha, ref in refs}
    tags = [ref[10:] for ref in commits if ref.startswith("refs/tags/v2027") and not ref.endswith("^{}")]
    if tags:
        tag = max(tags, key=version_key)
        return {"version": tag, "commit": commits.get(f"refs/tags/{tag}^{{}}", commits["refs/tags/" + tag])}
    sha = commits.get("refs/heads/" + branch)
    if sha:
        return {"version": f"{branch} {sha[:8]}", "commit": sha}
    raise Problem(f"{repo} has no 2027 release and no `{branch}` branch any more: find where its 2027 code went")


def ours_version():
    """The commit, and a hash of the code the race runs, so an uncommitted change counts as new."""
    h = hashlib.sha256()
    for top in ("lib/src/main", "rust/src", "editor/app/src/compute", "editor/core/src"):
        for d, dirs, files in os.walk(os.path.join(ROOT, top)):
            dirs.sort()
            for f in sorted(files):
                with open(os.path.join(d, f), "rb") as fh:
                    h.update(f.encode() + fh.read().replace(b"\r\n", b"\n"))
    return {"version": _run(["git", "-C", ROOT, "log", "-1", "--format=%h"]).strip(), "code": h.hexdigest()[:12]}


# ================================================================================ getting them
def build_ours():
    """Rust for the robot and for the optimiser (the browser's), then the jar, from this checkout: so what races is
    the code the report names."""
    _run(["cargo", "build", "--release", "-q"], cwd=os.path.join(ROOT, "rust"))
    _run(["node", os.path.join(ROOT, "tools", "build-wasm.mjs")])
    _run([os.path.join(ROOT, "lib", "gradlew.bat" if os.name == "nt" else "gradlew"), "-q", "-p",
          os.path.join(ROOT, "lib"), "jar"])


def get_choreo(new):
    folder = os.path.join(RIVALS, "choreo-" + new["version"])
    cli = os.path.join(folder, CHOREO_CLI)
    if not os.path.exists(cli):
        data = _get(new["url"])
        if new["digest"] and new["digest"] != "sha256:" + hashlib.sha256(data).hexdigest():
            raise Problem("the Choreo download doesn't match the checksum GitHub gives for it")
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            member = next((m for m in z.namelist() if os.path.basename(m) == CHOREO_CLI), None)
            if member is None:
                raise Problem(f"Choreo's archive has no {CHOREO_CLI} in it any more")
            os.makedirs(folder, exist_ok=True)
            with z.open(member) as src, open(cli + ".part", "wb") as dst:
                shutil.copyfileobj(src, dst)
            os.chmod(cli + ".part", 0o755)
            os.replace(cli + ".part", cli)
    return cli


def _checkout(folder, repo_url, commit):
    repo = os.path.join(RIVALS, folder)
    if not os.path.exists(os.path.join(repo, ".git")):
        _run(["git", "init", "-q", repo])
    _run(["git", "-C", repo, "fetch", "-q", "--depth", "1", repo_url, commit])
    _run(["git", "-C", repo, "checkout", "-q", "--force", "FETCH_HEAD"])
    return repo


def _build(what, folder, wrapper, repo):
    try:
        _run([sys.executable, os.path.join(HERE, folder, "build.py"), repo])
    except Problem as e:
        raise Problem(f"{what} didn't build with our wrapper (bench/{folder}/{wrapper}). If the errors are in {wrapper}, "
                      f"its API has changed: fix the wrapper.\n{e}") from e


def get_pathplanner(new):
    _build("PathPlanner", "pathplanner", "PPServer.java", _checkout("pathplanner", PP_REPO, new["commit"]))


def get_bline(new, web):
    """BLine-Lib, built with our wrapper. -> BLine-Web's checkout, for its Generate."""
    _build("BLine", "bline", "BLineServer.java", _checkout("bline-lib", BLINE_REPO, new["commit"]))
    return _checkout("bline-web", BLINE_WEB_REPO, web["commit"])


def _plan_folder(version, share):
    """Choreo's plans at one share, kept by its version and by the courses and limits they were made for."""
    h = hashlib.sha256()
    for f in ("courses.py", "courses_extra.py", "matched.py", "common.py", "choreo/make_project.py", "choreo/make_extra.py"):
        with open(os.path.join(HERE, f), "rb") as fh:
            h.update(fh.read().replace(b"\r\n", b"\n"))
    return os.path.join(RIVALS, "plans", f"{version}-{h.hexdigest()[:10]}", f"{round(share * 100)}")


def solve(cli, version):
    """Choreo's plans at every share, two shares at a time. Minutes for a new Choreo; kept after that."""
    def one(share):
        folder = _plan_folder(version, share)
        if os.path.exists(os.path.join(folder, "done")):
            return
        text = _run([sys.executable, os.path.join(HERE, "matched.py"), "make", "--cli", cli, "--share", str(share),
                     "--choreo-dir", folder])
        if "failed" in text:
            raise Problem(f"Choreo couldn't solve every course at {share:.0%} of the limit:\n{text}")
        open(os.path.join(folder, "done"), "w").close()

    with ThreadPoolExecutor(2) as pool:
        list(pool.map(one, SHARES))


def _bline_file(web, share, largest):
    """BLine-Web's plans at one share, kept by its commit and by what they were made from."""
    h = hashlib.sha256()
    for f in ("courses.py", "courses_extra.py", "matched.py", "common.py", "bline/plan.mjs", "followers/bline_lib.py"):
        with open(os.path.join(HERE, f), "rb") as fh:
            h.update(fh.read().replace(b"\r\n", b"\n"))
    return os.path.join(RIVALS, "plans", f"bline-{web['commit'][:8]}-{h.hexdigest()[:10]}",
                        f"{round(share * 100)}-{round(largest * 100)}.json")


def solve_bline(repo, web, procs):
    """Every course through BLine-Web's Generate, for every share and largest handoff: seconds, and kept after that."""
    def one(job):
        (share, largest), b = job
        return job, matched.bline_plan(repo, share, largest, [b])

    todo = [k for k in ((s, r) for s in BLINE_SHARES for r in BLINE_LARGEST) if not os.path.exists(_bline_file(web, *k))]
    files = {}
    with ThreadPoolExecutor(procs) as pool:
        for (k, _), got in pool.map(one, [(k, b) for k in todo for b in BASE]):
            files.setdefault(k, {"limits": got["limits"], "paths": {}})["paths"].update(got["paths"])
    for k, plans in files.items():
        bad = [n for n, p in plans["paths"].items() if p["status"] != "valid"]
        if bad:
            raise Problem(f"BLine-Web's Generate has no valid plan for {', '.join(bad)} at {k}")
        os.makedirs(os.path.dirname(_bline_file(web, *k)), exist_ok=True)
        save(_bline_file(web, *k), json.dumps(plans))


# ================================================================================ racing
def _planned_job(job):
    """One run on a planned course; `choreo` is the folder of plans it flies, if it is Choreo's."""
    course, key, opts, seed, pose, choreo = job
    from courses import CHOREO_TRAJ
    from sim import run_one

    if choreo:
        for b in BASE + DISTURB:
            traj = "tg_heavy/heavy_robot" if b == "heavy_robot" else "tg/" + ("s_curve" if b in DISTURB else b)
            CHOREO_TRAJ[name(b)] = os.path.relpath(os.path.join(choreo, traj), os.path.join(HERE, "choreo"))
    try:
        r = run_one((name(course), key, opts, seed, pose))
        return {k: float(r[k]) for k in ("t_settle", "t_5cm", "err_end_cm", "wp_miss_cm", "wheel_slip_ms")}
    except Exception as e:  # noqa: BLE001  (counted below; one is enough to stop)
        return {"error": repr(e)[:400]}


def _col(rows, key):
    return np.array([r[key] for r in rows], float)


def _checked(rows, what):
    errors = [r["error"] for r in rows if "error" in r]
    if errors:
        raise Problem(f"{len(errors)} of {len(rows)} runs of {what} failed; the first: {errors[0]}")
    return rows


def tune(pool, what, candidates):
    """The quickest of `candidates` [(label, key, options, choreo folder)] that breaks no rule, 2 seeds a course."""
    jobs = [(b, key, o, s, "truth", folder) for _, key, o, folder in candidates for b in BASE for s in (0, 1)]
    rows = _checked(pool.map(_planned_job, jobs, chunksize=4), what)
    n = 2 * len(BASE)
    scored = []
    for i, c in enumerate(candidates):
        rs = rows[i * n:(i + 1) * n]
        t = _col(rs, "t_settle")
        broken = int(np.isnan(t).sum()) + int((_col(rs, "wp_miss_cm") > WAYPOINT_CM).sum())
        scored.append((broken, float(np.nansum(t)) / 2, i))
    broken, total, i = min(scored)
    if broken:
        raise Problem(f"no setting of {what} finishes every course through every waypoint (the best breaks {broken} of "
                      f"{n} runs). Either it has changed under our wrapper or the grid in compare.py no longer suits it.")
    print(f"  {what}: {candidates[i][0]}, {total:.2f} s", flush=True)
    return candidates[i]


def choreo_candidates(version):
    return [(f"planned at {share:.0%}, kP {kp:g} / {kr:g}", "choreo",
             {"kp": kp, "kp_rot": kr, "ff": True, "hold": True, "hold_deg": 0.5}, _plan_folder(version, share))
            for share in SHARES for kp, kr in ((7.0, 7.5), (10.0, 7.5), (14.0, 10.0), (18.0, 10.0))]


def choreo_lead_candidates(version):
    """The velocities and forces read ahead to cover the drivetrain's lag. ChoreoLib has no such option."""
    return [(f"planned at {share:.0%}, kP {kp:g} / {kr:g}, read {lead * 1000:.0f} ms ahead", "choreo",
             {"kp": kp, "kp_rot": kr, "ff": True, "hold": True, "hold_deg": 0.5, "lead": lead}, _plan_folder(version, share))
            for share in SHARES[2:] for kp, kr in ((7.0, 7.5), (10.0, 7.5), (14.0, 10.0)) for lead in (0.04, 0.05, 0.06, 0.07, 0.08)]


def ours_candidates():
    key, opts = matched.run_options("ours_opt")
    return [(f"read {lead * 1000:.0f} ms ahead", key, dict(opts, latencySeconds=lead), None)
            for lead in (0.04, 0.05, 0.06, 0.07, 0.08)]


def pathplanner_candidates():
    a = matched.traction() / matched.MARGIN
    base = dict(matched.run_options("pp_lib")[1])
    return [(f"{share:.1%} of the limit, kP {kp:g}, across {kc:g}", "pp_lib",
             dict(base, kp=kp, kp_ct=kc, accel=a * share), None)
            for share in (0.85, 0.9, 0.925, 0.95) for kp in (5.0, 8.0, 13.0, 16.0) for kc in (0.5, 2.0)]


def bline_candidates(web):
    return [(f"planned at {share:.0%}, handoffs up to {largest:g} m, kP {kp:g}, across 0.5, turning {kr:g}", "bline_lib",
             {"plans": _bline_file(web, share, largest), "kp": kp, "kp_ct": 0.5, "kp_rot": kr, "tol": 0.01, "tol_deg": 0.5,
              "hold": True}, None)
            for share in BLINE_SHARES for largest in BLINE_LARGEST for kp in (3.5, 4.0, 4.5) for kr in (5.0, 8.0)]


def race_planned(pool, entries, seeds):
    """{method: numbers} over the ten courses."""
    jobs, keys = [], []
    for label, (_, key, opts, folder) in entries.items():
        for pose in ("truth", "odom"):
            for b in BASE + (DISTURB if pose == "truth" else []):
                for s in range(seeds):
                    jobs.append((b, key, opts, s, pose, folder))
                    keys.append((label, pose, b))
    rows = _checked(pool.map(_planned_job, jobs, chunksize=4), "the planned race")
    by = {}
    for k, r in zip(keys, rows):
        by.setdefault(k, []).append(r)
    out = {}
    for label in entries:
        rs = [r for b in BASE for r in by[(label, "truth", b)]]
        times = {b: float(np.nanmean(_col(by[(label, "truth", b)], "t_settle"))) for b in BASE + DISTURB}
        out[label] = {
            "runs": len(rs), "finished": int((~np.isnan(_col(rs, "t_settle"))).sum()),
            "settled_s": sum(times[b] for b in BASE),
            "within_5cm_s": sum(float(np.nanmean(_col(by[(label, "truth", b)], "t_5cm"))) for b in BASE),
            "end_error_cm": float(_col(rs, "err_end_cm").mean()), "end_error_worst_cm": float(_col(rs, "err_end_cm").max()),
            "waypoint_miss_cm": float(_col(rs, "wp_miss_cm").max()),
            "odometry_end_error_cm": float(np.mean([r["err_end_cm"] for b in BASE for r in by[(label, "odom", b)]])),
            "courses": times}
    return out


OTF = {"ours": "Ours", "ours_ff": "Ours + wheel forces", "pp": "PathPlanner, 0.60 m grid", "pp_wide": "PathPlanner, 0.70 m grid"}
OTF_CASES = [("rest", "truth", "At rest, perfect pose"), ("rest", "odom", "At rest, wheel odometry"),
             ("moving", "odom", "Already moving, odometry"), ("movegoal", "truth", "Goal moves, perfect pose"),
             ("movegoal", "odom", "Goal moves, odometry")]


def race_on_the_fly(pool, pairs):
    jobs = [j for j in h2h.jobs(pairs, list(OTF)) if j[7] != "replan"]
    rows = _checked(pool.map(h2h.safe_run, jobs, chunksize=2), "the on-the-fly race")
    out = {}
    for mode, pose, _ in OTF_CASES:
        by = {m: {(r["field"], r["idx"]): r for r in rows if (r["mode"], r["pose"], r["method"]) == (mode, pose, m)
                  and not r.get("skip")} for m in OTF}
        case = out[f"{mode} {pose}"] = {}
        for m, rs in by.items():
            planned = [r for r in rs.values() if r.get("planOk")]
            case[m] = {"runs": len(rs), "clean": sum(bool(h2h.ok(r)) for r in planned),
                       "touched": sum(r["contact_ms"] > 0 for r in planned), "no_route": len(rs) - len(planned),
                       "plan_ms": float(np.median([r["plan_ms"] for r in planned])) if planned else None}
            if m.startswith("pp"):  # like for like: only the pairs both did cleanly
                time_of = (lambda r: r["t_settle"]) if pose == "truth" else (lambda r: r["t_done"])
                both = [k for k in rs if h2h.ok(rs[k]) and h2h.ok(by["ours"][k])]
                pair = [(time_of(by["ours"][k]), time_of(rs[k])) for k in both]
                pair = np.array([p for p in pair if not np.isnan(np.array(p, float)).any()], float)
                case[m]["ours_time_against_it"] = float(pair[:, 0].sum() / pair[:, 1].sum() - 1) if len(pair) else None
    return out


# ================================================================================ is it sane?
def check(planned, otf):
    """What a broken wrapper looks like, said loudly. The planned times are plausible, everyone finishes, and
    PathPlanner finds a route in the easy cases."""
    for m, r in planned.items():
        if r["finished"] < 0.95 * r["runs"]:
            raise Problem(f"{m} finished only {r['finished']} of {r['runs']} planned runs")
        if r["settled_s"] > 1.5 * planned["Ours"]["settled_s"]:
            raise Problem(f"{m} takes {r['settled_s']:.1f} s against ours' {planned['Ours']['settled_s']:.1f} s: too slow to believe")
    rest = otf["rest truth"]
    if rest["ours"]["clean"] < 0.95 * rest["ours"]["runs"]:
        raise Problem(f"ours did only {rest['ours']['clean']} of {rest['ours']['runs']} on-the-fly runs cleanly")
    if rest["pp"]["clean"] < 0.5 * rest["pp"]["runs"]:
        raise Problem(f"PathPlanner did only {rest['pp']['clean']} of {rest['pp']['runs']} on-the-fly runs cleanly")


# ================================================================================ the report
def _flat(run):
    """The numbers worth watching from one run to the next: {what: (value, unit, lower is better)}."""
    out = {}
    for k, v in run["plan_s"].items():
        out[f"{k}: planned time"] = (v, "s", True)
    for m, r in run["planned"].items():
        out[f"{m}: driven time"] = (r["settled_s"], "s", True)
    for mode, pose, label in OTF_CASES:
        for m, r in run["on_the_fly"][f"{mode} {pose}"].items():
            out[f"{OTF[m]}: clean runs, {label[0].lower() + label[1:]}"] = (100 * r["clean"] / r["runs"], "%", False)
    return out


def changes(old, new):
    lines = []
    a, b = _flat(old), _flat(new)
    for k in b:
        if k in a:
            (was, unit, lower), now = a[k], b[k][0]
            moved = now - was if unit == "%" else (now / was - 1) * 100
            if abs(moved) >= 100 * CHANGED:
                lines.append(f"- {k}: {was:.2f} -> {now:.2f} {unit} ({'better' if (moved < 0) == lower else 'worse'})")
    return lines


def report(run, last, quick=False):
    v = run["versions"]
    best = lambda vals, x: f"**{x:.2f}**" if x == min(vals) else f"{x:.2f}"  # noqa: E731
    P = run["planned"]
    out = ["# Ours against the newest Choreo, PathPlanner and BLine", "",
           f"Written by `python bench/compare.py` on {run['date']}; run it again rather than editing this. Simulation only: "
           "nothing here has run on a robot. What is measured, and the longer reading, are in [RESULTS.md](RESULTS.md).", "",
           f"Ours at {v['ours']['version']}, Choreo {v['choreo']['version']}, PathPlanner {v['pathplanner']['version']}, "
           f"BLine-Lib {v['bline']['version']} on paths from BLine-Web {v['bline_web']['version']}. "
           "Tuned for this run: " + "; ".join(f"{k}: {t}" for k, t in run["tuned"].items()) + ". The first two rows are ours on "
           "its defaults. ChoreoLib has no read-ahead of its own: a team would write it into its controller. Ours has one.", "", "## Since the last comparison", ""]
    if quick:
        out.append("A quick run has fewer seeds and pairs than the saved ones, so it isn't compared with them.")
    elif last is None:
        out.append("This is the first one.")
    else:
        lv = last["versions"]
        was = ", ".join(f"{label} {lv[k]['version']}" for k, label in (("ours", "ours"), ("choreo", "Choreo"),
                        ("pathplanner", "PathPlanner"), ("bline", "BLine-Lib"), ("bline_web", "BLine-Web")) if k in lv)
        out += [f"Against {last['date']} ({was}). The seeds are the same, so a changed number is a changed library.", ""]
        out += changes(last, run) or ["Nothing moved by 1 % or more."]
    out += ["", "## Planned paths", "", "Totals over the ten courses. Planned: " + ", ".join(
        f"{k} {x:.2f} s" for k, x in run["plan_s"].items()) + ". PathPlanner and BLine make no timed plan.", "",
        "| | Finished | Settled, s | Within 5 cm, s | End error, cm: mean (worst) | Worst waypoint miss, cm | Odometry only: end error, cm |",
        "|---|---|---|---|---|---|---|"]
    for m, r in P.items():
        out.append(f"| {m} | {r['finished']} of {r['runs']} | {best([q['settled_s'] for q in P.values()], r['settled_s'])} | "
                   f"{best([q['within_5cm_s'] for q in P.values()], r['within_5cm_s'])} | {r['end_error_cm']:.2f} "
                   f"({r['end_error_worst_cm']:.2f}) | {r['waypoint_miss_cm']:.1f} | {r['odometry_end_error_cm']:.1f} |")
    out += ["", "| Settled, s | " + " | ".join(P) + " |", "|---" * (len(P) + 1) + "|"]
    for b in BASE + DISTURB:
        vals = [r["courses"][b] for r in P.values()]
        out.append(f"| {b.replace('_', ' ')} | " + " | ".join(best(vals, x) for x in vals) + " |")
    out += ["", "## On the fly", "", "Clean runs / touched something / no route. Choreo and BLine have no planner on the robot. PathPlanner "
            "runs on two grids: 0.60 m from obstacles in 10 cm cells, and 0.70 m in 20 cm cells.", "",
            "| | " + " | ".join(OTF.values()) + " |", "|---" * (len(OTF) + 1) + "|"]
    for mode, pose, label in OTF_CASES:
        c = run["on_the_fly"][f"{mode} {pose}"]
        out.append(f"| {label} ({c['ours']['runs']}) | " + " | ".join(
            f"{c[m]['clean']} / {c[m]['touched']} / {c[m]['no_route']}" for m in OTF) + " |")
    c = run["on_the_fly"]["rest truth"]
    gap = lambda x: "no pair in common" if x is None else f"{abs(x):.1%} {'quicker' if x < 0 else 'slower'}"  # noqa: E731
    out += ["", f"At rest with a perfect pose, on the pairs both did cleanly, ours is {gap(c['pp']['ours_time_against_it'])} than the "
            f"0.60 m grid and {gap(c['pp_wide']['ours_time_against_it'])} than the 0.70 m one. Median plan: ours "
            f"{c['ours']['plan_ms']:.2f} ms, PathPlanner {c['pp']['plan_ms']:.2f} ms.", ""]
    return "\n".join(out)


def history_text(runs):
    return json.dumps(runs, indent=1, default=lambda x: x.item()) + "\n"  # numpy's numbers as Python's


def save(path, text):
    """All of it or none: a run that dies while saving leaves the last file as it was."""
    with open(path + ".part", "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    os.replace(path + ".part", path)


# ================================================================================ main
def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true", help="say what is new and stop")
    ap.add_argument("--force", action="store_true", help="race although nothing is new")
    ap.add_argument("--quick", action="store_true", help="fewer seeds and pairs; prints the report, saves nothing")
    ap.add_argument("--procs", type=int, default=max(1, (os.cpu_count() or 4) - 3))
    a = ap.parse_args()

    history = json.load(open(HISTORY)) if os.path.exists(HISTORY) else []
    last = history[-1] if history else None
    versions = {"ours": ours_version(), "choreo": newest_choreo(), "pathplanner": newest_2027(PP_REPO, PP_BRANCH),
                "bline": newest_2027(BLINE_REPO, "wpilib-2027"), "bline_web": newest_2027(BLINE_WEB_REPO, "bline-2027")}
    was = last["versions"] if last else {}
    mark = {"ours": "code", "choreo": "version", "pathplanner": "commit", "bline": "commit", "bline_web": "commit"}
    new = [k for k in versions if was.get(k, {}).get(mark[k]) != versions[k][mark[k]]]
    for k, v in versions.items():
        print(f"{k}: {v['version']}" + (f" (new; was {was[k]['version']})" if k in new and k in was else " (new)" if k in new else ""))
    if a.check or not (new or a.force or a.quick):
        print("New since the last comparison: " + (", ".join(new) if new else "nothing"))
        return

    t0 = time.time()
    step = lambda s: print(f"[{time.time() - t0:4.0f} s] {s}", flush=True)  # noqa: E731
    step("building ours, getting Choreo, PathPlanner and BLine")
    build_ours()
    cli = get_choreo(versions["choreo"])
    get_pathplanner(versions["pathplanner"])
    web = get_bline(versions["bline"], versions["bline_web"])
    step("solving Choreo's and BLine's plans and optimising ours")
    solve(cli, versions["choreo"]["version"])
    solve_bline(web, versions["bline_web"], min(a.procs, 8))
    matched.optimise(min(a.procs, 5))
    with mp.get_context("spawn").Pool(a.procs, h2h.use_limits, ("robot",)) as pool:
        step("tuning the rivals")
        best = {"Ours, tuned": tune(pool, "Ours, tuned", ours_candidates()),
                "Choreo": tune(pool, "Choreo", choreo_candidates(versions["choreo"]["version"])),
                "Choreo, read ahead": tune(pool, "Choreo, read ahead", choreo_lead_candidates(versions["choreo"]["version"])),
                "PathPlanner": tune(pool, "PathPlanner", pathplanner_candidates()),
                "BLine": tune(pool, "BLine", bline_candidates(versions["bline_web"]))}
        step("racing the planned paths")
        entries = {"Ours": (None, *matched.run_options("ours_opt"), None),
                   "Ours + wheel forces": (None, *matched.run_options("ours_opt_ff"), None), **best}
        planned = race_planned(pool, entries, 3 if a.quick else 10)
        step("racing on the fly")
        otf = race_on_the_fly(pool, 6 if a.quick else 40)
    check(planned, otf)
    from followers.choreo import load_traj

    folder = os.path.relpath(_plan_folder(versions["choreo"]["version"], 0.95), os.path.join(HERE, "choreo")).replace("\\", "/")
    opt = json.load(open(matched.OPT_FILE))
    plan_s = {"Choreo": sum(load_traj(name(b), folder=folder)["samples"][-1][0] for b in BASE),
              "Ours": sum(matched.ours_plan(name(b), opt[name(b)]["path"]) for b in BASE)}
    run = {"date": datetime.date.today().isoformat(), "versions": {k: {q: x for q, x in v.items() if q != "url"}
                                                                   for k, v in versions.items()},
           "tuned": {k: c[0] for k, c in best.items()}, "plan_s": plan_s, "planned": planned, "on_the_fly": otf}
    text = report(run, last, a.quick)
    step("done")
    if a.quick:
        print("\n" + text)
        return
    save(HISTORY, history_text(history + [run]))
    save(REPORT, text)
    print("\n".join(changes(last, run)) if last else "first comparison saved")
    print("wrote", os.path.relpath(REPORT, ROOT), "and", os.path.relpath(HISTORY, ROOT))


if __name__ == "__main__":
    try:
        main()
    except Problem as e:
        sys.exit(f"\nSTOPPED, nothing saved: {e}")
