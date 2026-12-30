"""BLine itself: BLine-Lib's follower run in Java, on path files that BLine-Web's own solver finished.

bline/BLineServer.java wraps the library (build it with bline/build.py); every step is one `FollowerSession.execute()`,
what its FollowPath command runs. bline/plan.mjs runs the editor's Generate, which picks each waypoint's handoff radius
and each leg's speed cap by simulating the path. Nothing is ported (followers/bline.py is the port this replaced; it
gives the same drive, tests/test_bline_lib.py).

BLine has no timed plan: it steers at the next waypoint at kP x the distance left, under the leg's cap, and holds the
command's change to its acceleration limit.
"""

import json
import math
import os
import subprocess
from functools import lru_cache

import numpy as np

from common import Limits, wrap
from followers.base import Follower
from followers.java_server import JavaServer

HERE = os.path.dirname(os.path.abspath(__file__))

_server = None


def server():
    global _server
    if _server is None or not _server.alive():
        _server = JavaServer("bline", "BLineServer")
    return _server


def path_model(course, radius=None):
    """The course in BLine-Web's path model. `radius` (m) sets every handoff by hand; None leaves them to Generate."""
    from courses import to_bline

    out, turn = [], None
    els = to_bline(course)["elements"]
    for i, e in enumerate(els):
        if e["kind"] == "R":
            rotation = {"type": "rotation", "rotation_radians": e["rot"], "t_ratio": e["t_ratio"], "profiled_rotation": True,
                        "legacy_position": None, "legacy_converted": False}
            if i == 1:  # the start's heading: it follows its point
                out[0] = {"type": "waypoint", "translation_target": out[0], "rotation_target": rotation}
            elif e["t_ratio"] == 1.0:
                turn = rotation  # a waypoint's heading: its point is next
            else:
                out.append(rotation)
            continue
        point = {"type": "translation", "x_meters": e["xy"][0], "y_meters": e["xy"][1],
                 "intermediate_handoff_radius_meters": radius}
        out.append({"type": "waypoint", "translation_target": point, "rotation_target": turn} if turn else point)
        turn = None
    return {"path_elements": out}


def generate(web, limits, models, largest=None):
    """{name: {"path", "seconds", "status"}}: BLine-Web's Generate on {name: path_model}, for these limits. `largest` (m):
    a handoff radius it makes wider than this is pinned there, and the rest generated again."""
    k = {"default_max_velocity_meters_per_sec": limits.max_speed, "default_max_acceleration_meters_per_sec2": limits.max_accel,
         "default_max_velocity_deg_per_sec": limits.max_omega_deg, "default_max_acceleration_deg_per_sec2": limits.max_alpha_deg}
    r = subprocess.run(["node", os.path.join(os.path.dirname(HERE), "bline", "plan.mjs"), web], capture_output=True, text=True,
                       encoding="utf-8", input=json.dumps({"limits": k, "paths": models, "largest": largest}))
    if r.returncode:
        raise RuntimeError("bline/plan.mjs: " + r.stderr.strip()[-1500:])
    return json.loads(r.stdout)


@lru_cache(None)
def _plans(file):
    with open(file) as fh:
        return json.load(fh)


class BLineLib(Follower):
    """`plans`: a file `generate` made, with the limits it was made for. The gains' defaults are its README's examples,
    the end tolerances its editor's. `hold`: its command ends as the robot passes through the end tolerance, still
    moving; keep running it until within 2 cm and the heading tolerance and under 5 cm/s, as Choreo's hold does."""

    def __init__(self, plans, kp=5.0, kp_rot=3.0, kp_ct=2.0, tol=0.03, tol_deg=2.0, hold=False, limits: Limits = Limits()):
        self.plans, self.hold = _plans(plans), hold
        self.gains = {"kp": kp, "kpRotation": kp_rot, "kpCross": kp_ct}
        self.end = {"endDistance": tol, "endDegrees": tol_deg}

    def adapt(self, course):
        from matched import plan_name

        return self.plans["paths"][plan_name(course.name)]["path"]

    @staticmethod
    def _points(native):
        return [e.get("translation_target", e) for e in native["path_elements"] if e["type"] != "rotation"]

    @classmethod
    def geometry(cls, native):
        return np.array([[p["x_meters"], p["y_meters"]] for p in cls._points(native)])

    @staticmethod
    def _state(t, pose, vel):
        return {"t": float(t), "pose": [float(v) for v in pose], "vel": [float(v) for v in vel]}

    def reset(self, native, start):
        server().call(op="follow", path=native, handoff=0.45, **self.plans["limits"], **self.gains, **self.end,
                      **self._state(start.t, start.pose, start.vel))
        last = self._points(native)[-1]
        turns = [e.get("rotation_target", e) for e in native["path_elements"] if e["type"] != "translation"]
        self.goal = (last["x_meters"], last["y_meters"], turns[-1]["rotation_radians"])
        self.finished, self.max_step_ms = False, 0.0

    def step(self, t, pose, vel):
        r = server().call(op="step", **self._state(t, pose, vel))
        self.max_step_ms = max(self.max_step_ms, r["stepMs"])
        g = self.goal
        still_going = math.dist(g[:2], pose[:2]) > 0.02 or abs(wrap(g[2] - pose[2])) > math.radians(self.end["endDegrees"]) \
            or math.hypot(vel[0], vel[1]) > 0.05
        self.finished = r["done"] and not (self.hold and still_going)
        return tuple(r["cmd"])

    def done(self):
        return self.finished
