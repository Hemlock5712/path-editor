"""PathPlannerLib itself: the robot library on mjansen4857/pathplanner's `new-path` branch, run in Java.

pathplanner/PPServer.java wraps it (build it with pathplanner/build.py); one server runs per bench worker. Every
step is one `SwerveDriveConfig.Motion.tick()`, the code PathPlannerLib's follow and pathfind commands run: the
follower with its corner braking, the swerve setpoint generator and each wheel's force. Nothing is ported.

- `PathPlannerLib` follows a course: a waypoint per course waypoint, a pose waypoint with the course's next heading
  (PathPlanner holds the heading it has at a waypoint with none, and would leave a turn to the last leg).
- `PathPlannerPathfind` drives to a pose with its `GridPathfinder` on a navgrid made from the field's polygons.

Its setpoints are robot-relative and already discretized, so the sim applies them that way (`robot_relative`).
PathPlanner has no acceleration setting: it brakes, corners and speeds up at the wheel COF x 9.8 m/s^2, so
`accel` sets the COF. The motor is the plant's own numbers.
"""

import atexit
import hashlib
import json
import math
import os
import subprocess

import numpy as np

from common import RP, Limits, wrap
from followers.base import Follower

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "out")
G = 9.8  # PathPlannerLib's

_server = None


class _Server:
    def __init__(self):
        with open(os.path.join(OUT, "pathplanner", "launch.json")) as fh:
            launch = json.load(fh)
        java = os.path.join(os.environ["JAVA_HOME"], "bin", "java")
        # where one native library looks for the next
        look = "PATH" if os.name == "nt" else "LD_LIBRARY_PATH"
        env = dict(os.environ, **{look: os.pathsep.join(filter(None, [launch["natives"], os.environ.get(look)]))})
        self.log = open(os.path.join(OUT, f"ppserver-{os.getpid()}.log"), "a")
        self.p = subprocess.Popen(
            [java, "-Xmx160m", "-XX:+UseSerialGC", "-XX:CICompilerCount=2", "--enable-native-access=ALL-UNNAMED",
             "-Djava.library.path=" + launch["natives"], "-cp", launch["classpath"], "PPServer"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log, text=True, encoding="utf-8", bufsize=1,
            env=env)
        atexit.register(self.close)

    def call(self, **msg):
        self.p.stdin.write(json.dumps(msg) + "\n")
        self.p.stdin.flush()
        while True:
            line = self.p.stdout.readline()
            if not line:
                raise RuntimeError("PPServer exited: see " + self.log.name)
            if line.startswith("{"):
                break
            self.log.write("stdout: " + line)  # WPILib's native code prints there too
        reply = json.loads(line)
        if "error" in reply:
            raise RuntimeError("PPServer: " + reply["error"])
        return reply

    def close(self):
        if self.p.poll() is None:
            self.p.stdin.write('{"op":"quit"}\n')
            self.p.stdin.flush()
            self.p.wait(timeout=5)


def server():
    global _server
    if _server is None or _server.p.poll() is not None:
        _server = _Server()
    return _server


class _Base(Follower):
    robot_relative = True
    ff_forces = None

    def __init__(self, kp=5.0, kp_ct=5.0, kp_rot=5.0, accel=None, alpha_deg=720.0, omega_deg=None, end_distance=0.1, end_degrees=2.0,
                 hold=False, limits: Limits = Limits()):
        """The defaults are PathPlannerLib's. `accel` (m/s^2): the course's cap when not given. `hold`: its command
        ends as the robot passes through the end tolerance, still moving; keep running a path of the end pose alone
        until within 2 cm and the heading tolerance and under 5 cm/s (what Choreo's hold does)."""
        self.hold = hold
        self.kp, self.kp_ct, self.kp_rot = kp, kp_ct, kp_rot
        self.lim = limits
        self.accel = accel or limits.max_accel
        self.alpha = math.radians(alpha_deg)
        self.omega = math.radians(omega_deg) if omega_deg else limits.max_omega
        self.end = {"endDistance": end_distance, "endAngle": math.radians(end_degrees)}
        self.robot = {"mass": RP.mass, "inertia": RP.inertia, "stator_limit": RP.stator_limit}

    def _config(self, **more):
        stall = 12.0 / RP.motor_r
        server().call(op="config", mass=self.robot["mass"], inertia=self.robot["inertia"],
                      currentLimit=self.robot["stator_limit"], cof=self.accel / G, wheelRadius=RP.wheel_radius,
                      gearing=RP.drive_gear, moduleXY=RP.module_xy, stallTorque=RP.motor_kt * stall, stallCurrent=stall,
                      freeSpeed=RP.motor_kv * 12.0, steerRate=RP.steer_max_rate, kp=self.kp, kpCross=self.kp_ct,
                      kpRotation=self.kp_rot, **more)

    def _limits(self):
        return {"vmax": self.lim.max_speed, "wmax": self.omega, "alphaMax": self.alpha}

    def step(self, t, pose, vel):
        r = server().call(op="step", pose=[float(v) for v in pose], vel=[float(v) for v in vel])
        self.finished = r["done"]
        self.ff_forces = tuple(tuple(f) for f in r["forces"])
        self.max_step_ms = max(self.max_step_ms, r["stepMs"])
        if self.finished and self.hold:
            g = self.goal
            if math.dist(g[:2], pose[:2]) > 0.02 or abs(wrap(g[2] - pose[2])) > self.end["endAngle"] \
                    or math.hypot(vel[0], vel[1]) > 0.05:
                self.finished = False
                server().call(op="follow", waypoints=[dict(x=g[0], y=g[1], heading=g[2], **self._limits())], handoff=0.25,
                              endDistance=min(0.01, self.end["endDistance"]), endAngle=self.end["endAngle"],
                              pose=[float(v) for v in pose], vel=[float(v) for v in vel])
        return tuple(r["cmd"])

    def done(self):
        return self.finished


def _state(start):
    return {"pose": [float(v) for v in start.pose], "vel": [float(v) for v in start.vel]}


class PathPlannerLib(_Base):
    def __init__(self, handoff=0.25, **options):
        super().__init__(**options)
        self.handoff = handoff

    @staticmethod
    def adapt(course):
        headings = course.headings()
        out = []
        for i, w in enumerate(course.waypoints):
            out.append({"x": w.x, "y": w.y, "heading": next(h for pos, h in headings if pos >= i)})
        return out

    @staticmethod
    def geometry(native):
        return np.array([[w["x"], w["y"]] for w in native])

    def reset(self, native, start):
        self.goal = (native[-1]["x"], native[-1]["y"], native[-1]["heading"])
        self._config()
        server().call(op="follow", waypoints=[dict(w, **self._limits()) for w in native], handoff=self.handoff,
                      **self.end, **_state(start))
        self.finished, self.max_step_ms = False, 0.0


def navgrid(field, radius, cell):
    """The field's navgrid file: a cell is blocked when its centre is within `radius` of an obstacle or a wall.
    Kept in bench/out/pathplanner, named by what it was made from."""
    key = hashlib.sha256(json.dumps([field["field"], field["obstacles"], radius, cell], sort_keys=True).encode()).hexdigest()
    path = os.path.join(OUT, "pathplanner", f"navgrid-{key[:16]}.json")
    if os.path.exists(path):
        return path
    from pathfind import point_poly_distance

    length, width = field["field"]["length_m"], field["field"]["width_m"]
    nx, ny = math.ceil(length / cell), math.ceil(width / cell)
    rows = []
    for j in range(ny):
        y = (j + 0.5 - ny / 2) * cell
        row = []
        for i in range(nx):
            x = (i + 0.5 - nx / 2) * cell
            d = min(length / 2 - abs(x), width / 2 - abs(y))
            for o in field["obstacles"]:
                if d < radius:
                    break
                d = min(d, point_poly_distance((x, y), o["polygon"]))
            row.append(bool(d < radius))
        rows.append(row)
    part = f"{path}.{os.getpid()}"
    with open(part, "w") as fh:
        json.dump({"field_size": {"x": length, "y": width}, "nodeSizeMeters": cell, "grid": rows}, fh)
    os.replace(part, path)
    return path


class PathPlannerPathfind(_Base):
    """native: {"field", "goal"}. A moved goal (`goal_move` = (time, pose)) runs a new command from there: its goal
    is fixed for a command's life."""

    def __init__(self, radius=0.60, cell=0.1, goal_move=None, **options):
        super().__init__(**options)
        self.radius, self.cell, self.goal_move = radius, cell, goal_move
        self.moved = False

    def _plan(self, goal, state):
        return server().call(op="pathfind", goal=[float(v) for v in goal], **self._limits(), **self.end, **state)

    def reset(self, native, start):
        self._config(navgrid=navgrid(native["field"], self.radius, self.cell))
        state = _state(start)
        self.goal = native["goal"]
        self._plan(native["goal"], state)  # robot init's warm-up, as ours gets
        self.plan = self._plan(native["goal"], state)
        self.finished, self.max_step_ms = not self.plan["ok"], 0.0

    def step(self, t, pose, vel):
        if self.goal_move is not None and not self.moved and t >= self.goal_move[0]:
            self.moved = True
            self.goal = self.goal_move[1]
            self._plan(self.goal_move[1], {"pose": [float(v) for v in pose], "vel": [float(v) for v in vel]})
        return super().step(t, pose, vel)
