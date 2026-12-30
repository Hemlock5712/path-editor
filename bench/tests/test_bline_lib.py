"""BLine-Lib's own follower against the port of it (followers/bline.py), and the path files it reads."""

import json
import os

import numpy as np
import pytest

import matched
from courses import COURSES
from followers.base import Start
from followers.bline import BLine
from followers.bline_lib import BLineLib, path_model
from followers.java_server import OUT


@pytest.mark.skipif(not os.path.exists(os.path.join(OUT, "bline", "launch.json")), reason="build it: bench/bline/build.py")
@pytest.mark.parametrize("base", ["s_curve", "long_auto", "spin_while_driving"])
def test_the_library_steers_as_the_port_does(tmp_path, base):
    course = COURSES[matched.name(base)]
    lim, radius = course.limits, 0.1
    plans = tmp_path / "plans.json"
    plans.write_text(json.dumps({
        "limits": {"vmax": lim.max_speed, "amax": lim.max_accel, "omegaMaxDeg": lim.max_omega_deg, "alphaMaxDeg": lim.max_alpha_deg},
        "paths": {course.name: {"path": path_model(course, radius)}}}))
    gains = {"kp": 4.0, "kp_ct": 4.0, "tol": 0.01, "tol_deg": 0.5}
    lib, port = BLineLib(str(plans), **gains), BLine(radius=radius, limits=lim, **gains)
    start = Start(0.0, course.start_pose, (0.0, 0.0, 0.0))
    for f in (lib, port):
        f.reset(f.adapt(course), start)
    pose, vel = list(course.start_pose), (0.0, 0.0, 0.0)
    for i in range(1, 400):
        a, b = lib.step(0.02 * i, tuple(pose), vel), port.step(0.02 * i, tuple(pose), vel)
        assert a == pytest.approx(b, abs=1e-9)
        assert lib.done() == port.done()
        if lib.done():
            return
        vel, pose = a, [p + 0.02 * v for p, v in zip(pose, a)]
    pytest.fail("never finished")


def test_the_saved_plans_are_for_todays_courses_and_limits():
    with open(matched.BLINE_FILE) as fh:
        plans = json.load(fh)
    assert plans["limits"]["amax"] == pytest.approx(matched.traction())
    for base in matched.BASE:
        course = COURSES[matched.name(base)]
        plan = plans["paths"][course.name]
        assert plan["status"] == "valid"
        points = BLineLib.geometry(plan["path"])
        assert np.allclose(points, [[w.x, w.y] for w in course.waypoints])
