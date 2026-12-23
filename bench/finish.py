"""What a stop at the end of a path costs, and which follower settings shorten it (RESULTS.md, "The finish").

    python bench/finish.py sweep      # feed-forward x look-ahead x ease-in, a tuning seed -> out/finish_sweep.json
    python bench/finish.py stop       # what counts as stopped, and the heading's ease-in
    python bench/finish.py check      # PICKS on ten fresh seeds
    python bench/finish.py robots     # ... on robots the planner has wrong
    python bench/finish.py noise      # ... with a jittery pose
    python bench/finish.py disturbed  # ... shoved, and on a slippery floor

The clock stops when the follower says it is finished (the next command starts then), not at the bench's own
settle rule, which is stricter. Errors are the TRUE robot's: when it said so, and the worst in the second after.
"""

import argparse
import json
import math
import multiprocessing as mp
import os
import time
from dataclasses import replace

import numpy as np

import matched
from common import LP
from courses import COURSES, Waypoint, t_end
from courses_extra import EXTRAS
from scenarios import make_follower, plant_params
from sim import DisturbedPlant, NeutralPath, end_metrics, make_robot, simulate

OUT = matched.OUT
# planned at, m/s^2 and m/s: the shared limits every other course uses, a robot file's 9, and the grip limit
LEVELS = {"6": (6.0, 4.0), "9": (9.0, 4.5), "limit": (matched.traction(), matched.TOP_SPEED)}
SHORT = {"short_1m": ((0, 0, 0), (1.0, 0, 0)), "short_2m_turn": ((0, 0, 0), (2.0, 0.6, 60))}
BASE = matched.BASE + list(SHORT)
LATENCY_DEFAULT = LP.actuation_delay


def register():
    for b, pts in SHORT.items():
        COURSES[b] = replace(COURSES["straight_3m"], name=b, description=b, heading_targets=(),
                             waypoints=tuple(Waypoint(x, y, h) for x, y, h in pts))
    for b in BASE + matched.DISTURB:
        for lv, (a, v) in LEVELS.items():
            n = f"fin_{lv}_{b}"
            COURSES[n] = replace(COURSES[b], name=n, limits=replace(COURSES[b].limits, max_accel=a, max_speed=v))
            if b in EXTRAS:
                EXTRAS[n] = EXTRAS[b]


register()

# robots the planner has wrong: (plant changes, extra command delay in s)
ROBOTS = {
    "as planned": ({}, 0.0), "+20 ms": ({}, 0.02), "+40 ms": ({}, 0.04),
    "soft drive": ({"drive_kp": 1.5}, 0.0), "stiff drive": ({"drive_kp": 6.0}, 0.0),
    "tippier": ({"cg_height": 0.25}, 0.0), "less grip": ({"mu_static": 1.0, "mu_kinetic": 0.87}, 0.0),
    "68 kg": ({"mass": 68.0, "inertia": 6.8}, 0.0),
}


class NoisyPose:
    """The follower on a pose with camera-like jitter, metres and degrees rms each loop."""

    def __init__(self, f, seed, xy, deg):
        self.f, self.rng, self.xy, self.th = f, np.random.default_rng(seed + 999), xy, math.radians(deg)
        self.end_output = f.end_output

    def reset(self, native, start):
        self.f.reset(native, start)

    def step(self, t, pose, vel):
        n = self.rng.normal(0, 1, 3)
        return self.f.step(t, (pose[0] + n[0] * self.xy, pose[1] + n[1] * self.xy, pose[2] + n[2] * self.th), vel)

    def done(self):
        return self.f.done()

    @property
    def ff_forces(self):
        return self.f.ff_forces


def one(job):
    level, base, opts, seed, robot, noise = job
    n = f"fin_{level}_{base}"
    course = COURSES[n]
    changes, delay = ROBOTS[robot]
    LP.actuation_delay = LATENCY_DEFAULT + delay
    rp, rng = make_robot(course, seed)
    rp = replace(plant_params(n, rp), **changes)
    plant = DisturbedPlant(rp, course.start_pose, course.start_velocity, rng)
    if course.impulse is not None:
        plant.arm(course.impulse, NeutralPath(course))
    robot_file = {"tractionShare": matched.MARGIN} if level == "limit" else {}
    f, native = make_follower(n, "ours_v2", dict(opts, robot=robot_file), seed)
    run = NoisyPose(f, seed, *noise) if noise else f
    r = simulate(run, native, course.start_pose, course.start_velocity, rp, rng, min(t_end(course), 7.0), "truth", plant)
    g = f.srv.call(op="geometry", step=0.02, profile=True)
    end = course.end_pose
    dist, eth, _, _ = end_metrics(r, end)
    ts, done, plan = r["t"], r["t_done"], g["t"][-1]
    out = {"plan": plan, "done": done, "slip": r["wheel_slip"]}
    near = (dist < 0.02) & (eth < math.radians(1.0))
    away = np.flatnonzero(~near)
    out["arrive"] = float(ts[min(away[-1] + 1, len(ts) - 1)]) if near[-1] else None
    first = np.flatnonzero(dist < 0.05)
    # past the end along its direction, once it got there
    hx, hy = g["x"][-1] - g["x"][-3], g["y"][-1] - g["y"][-3]
    h = math.hypot(hx, hy)
    if len(first):
        out["over"] = float(100 * max(0, (((r["x"] - end[0]) * hx + (r["y"] - end[1]) * hy) / h)[first[0]:].max()))
    k = first[0] + 1 if len(first) else len(ts)
    P = np.column_stack([g["x"], g["y"]])
    Q = np.column_stack([r["x"][:k:3], r["y"][:k:3]])
    out["off"] = float(100 * np.sqrt(((Q[:, None] - P[None]) ** 2).sum(-1)).min(1).max())
    if done is not None:
        i = int(np.searchsorted(ts, done))
        after = slice(i, np.searchsorted(ts, done + 1.0))
        out.update(err=float(100 * dist[min(i, len(ts) - 1)]), yaw=float(np.degrees(eth[min(i, len(ts) - 1)])),
                   speed=float(r["speed"][min(i, len(ts) - 1)]), worst=float(100 * dist[after].max()),
                   worst_yaw=float(np.degrees(eth[after].max())))
    return out


def run(configs, jobs, procs):
    """configs: {name: options}; jobs: (level, base, seed, robot, noise). -> {name: [(job, row)]}"""
    todo = [(c, j) for j in jobs for c in configs]
    t0 = time.time()
    with mp.get_context("spawn").Pool(procs) as pool:
        rows = pool.map(one, [(j[0], j[1], configs[c], *j[2:]) for c, j in todo], chunksize=4)
    print(f"{len(todo)} runs in {time.time() - t0:.0f} s", flush=True)
    res = {}
    for (c, j), r in zip(todo, rows):
        res.setdefault(c, []).append((j, r))
    return res


def table(res, keep=lambda j: True):
    """Means over the runs; `lost` is the mean wait past the plan, the number to shorten."""
    print(f"{'':34}{'n':>5}{'unfin':>6}{'lost ms':>8}{'done s':>8}{'arrive':>7}{'over cm':>8}{'worst':>6}"
          f"{'off cm':>7}{'worst':>6}{'err cm':>7}{'worst':>6}{'after':>6}{'yaw':>5}{'slip':>6}")
    for c, rows in res.items():
        a = [r for j, r in rows if keep(j)]
        ok = [r for r in a if r["done"] is not None]
        if not ok:
            print(f"{c:34}{len(a):5}{len(a):6}")
            continue
        m = lambda k, rs=ok: float(np.mean([r[k] for r in rs if r.get(k) is not None]))  # noqa: E731
        x = lambda k: max(r[k] for r in ok if r.get(k) is not None)  # noqa: E731
        lost = 1000 * float(np.mean([r["done"] - r["plan"] for r in ok]))
        print(f"{c:34}{len(a):5}{len(a) - len(ok):6}{lost:8.0f}{m('done'):8.3f}{m('arrive'):7.3f}{m('over'):8.2f}{x('over'):6.1f}"
              f"{m('off'):7.2f}{x('off'):6.1f}{m('err'):7.2f}{x('err'):6.2f}{x('worst'):6.2f}{x('worst_yaw'):5.2f}{m('slip'):6.2f}")


def opt(ff, lat=0.05, ease=12.0, speed=0.05, hold=0.1, **kw):
    return dict(ff=bool(ff), latencySeconds=lat, easeInPerSecond=ease, settledMetersPerSecond=speed, settleSeconds=hold, **kw)


PICKS = {
    "now": opt(0),
    "now, quicker rule": opt(0, speed=0.2, hold=0.04),
    "look-ahead 70": opt(0, 0.07),
    "ff": opt(1),
    "ff, look-ahead 30": opt(1, 0.03),
    "ff, 30, quicker rule": opt(1, 0.03, speed=0.2, hold=0.04),
    "ff, 30, halfway rule": opt(1, 0.03, speed=0.1, hold=0.04),
    "ff, quicker rule": opt(1, speed=0.2, hold=0.04),
    "ff, 40, quicker rule": opt(1, 0.04, speed=0.2, hold=0.04),
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["sweep", "stop", "check", "robots", "noise", "disturbed"])
    ap.add_argument("--only", help="picks to run, by name, separated by ;")
    ap.add_argument("--procs", type=int, default=12)
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    cfg = {}
    if a.cmd == "sweep":
        for ff in (0, 1):
            for lat in (0.02, 0.03, 0.04, 0.05, 0.07):
                for ease in (12.0, 20.0):
                    cfg[f"ff{ff} lat{1000 * lat:.0f} ease{ease:.0f}"] = opt(ff, lat, ease)
    elif a.cmd == "stop":  # what "stopped" means, and how the heading eases in
        for ff, lat in ((0, 0.05), (0, 0.07), (1, 0.02), (1, 0.03)):
            for speed in (0.05, 0.1, 0.2):
                for hold in (0.1, 0.04):
                    for turn in (5.0, 10.0):
                        cfg[f"ff{ff} lat{1000 * lat:.0f} stop{speed} hold{hold} turn{turn:.0f}"] = opt(
                            ff, lat, speed=speed, hold=hold, headingEaseInPerSecond=turn)
    else:
        cfg = {k: PICKS[k] for k in a.only.split(";")} if a.only else PICKS
    planned, noisy = "as planned", (0.004, 0.2)
    if a.cmd in ("sweep", "stop"):
        jobs = [(lv, b, 100, planned, None) for lv in LEVELS for b in BASE]
    elif a.cmd == "check":
        jobs = [(lv, b, sd, planned, None) for lv in LEVELS for b in BASE for sd in range(10)]
    elif a.cmd == "robots":
        jobs = [("9", b, sd, rb, None) for rb in ROBOTS if rb != planned for b in BASE for sd in range(4)]
    elif a.cmd == "noise":
        jobs = [(lv, b, sd, planned, noisy) for lv in LEVELS for b in BASE for sd in range(4)]
    else:
        jobs = [(lv, b, sd, planned, None) for lv in LEVELS for b in matched.DISTURB for sd in range(10)]
    res = run(cfg, jobs, a.procs)
    json.dump(res, open(os.path.join(OUT, f"finish_{a.cmd}{'_only' if a.only else ''}.json"), "w"))
    table(res)
    groups = {"robots": (3, [r for r in ROBOTS if r != planned]), "disturbed": (1, matched.DISTURB)}
    col, names = groups.get(a.cmd, (0, LEVELS))
    for g in names:
        print("\n" + ("planned at " if col == 0 else "") + g)
        table(res, lambda j, g=g: j[col] == g)


if __name__ == "__main__":
    main()
