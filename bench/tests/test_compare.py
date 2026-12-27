"""compare.py's own logic: which version is newest, and what it says changed."""

import copy
import json

import numpy as np
import pytest

import compare


def test_the_newest_version_is_the_highest_not_the_latest_published():
    tags = ["v2026.0.4", "v2027.0.0-beta-1", "v2027.0.0-alpha-10", "v2027.0.0", "v2027.0.0-alpha-3", "v2027.0.1-beta-1"]
    assert sorted(tags, key=compare.version_key) == [
        "v2026.0.4", "v2027.0.0-alpha-3", "v2027.0.0-alpha-10", "v2027.0.0-beta-1", "v2027.0.0", "v2027.0.1-beta-1"]


def _run():
    fly = {f"{m} {p}": {k: {"runs": 100, "clean": 96, "touched": 0, "no_route": 0} for k in compare.OTF}
           for m, p, _ in compare.OTF_CASES}
    row = {"runs": 100, "finished": 100, "settled_s": 24.0}
    return {"plan_s": {"Ours": 21.7}, "planned": {"Ours": dict(row), "Choreo": dict(row)}, "on_the_fly": fly}


def test_changes_calls_out_what_moved_and_which_way():
    old, new = _run(), _run()
    assert compare.changes(old, new) == []
    new["planned"]["Choreo"]["settled_s"] = 23.0
    new["on_the_fly"]["rest truth"]["pp"]["clean"] = 80
    lines = compare.changes(old, new)
    assert lines == ["- Choreo: driven time: 24.00 -> 23.00 s (better)",
                     "- PathPlanner, 0.60 m grid: clean runs, at rest, perfect pose: 96.00 -> 80.00 % (worse)"]


def test_a_rival_that_stops_working_is_an_error_not_a_win():
    good = _run()
    compare.check(good["planned"], good["on_the_fly"])
    broken = copy.deepcopy(good)
    broken["planned"]["Choreo"]["finished"] = 40
    with pytest.raises(compare.Problem, match="Choreo finished only 40"):
        compare.check(broken["planned"], broken["on_the_fly"])
    broken = copy.deepcopy(good)
    broken["on_the_fly"]["rest truth"]["pp"]["clean"] = 10
    with pytest.raises(compare.Problem, match="PathPlanner did only 10"):
        compare.check(broken["planned"], broken["on_the_fly"])


def test_a_failed_run_stops_it():
    with pytest.raises(compare.Problem, match="1 of 2 runs of X failed"):
        compare._checked([{"t_settle": 1.0}, {"error": "PPServer: no such op"}], "X")


def test_a_run_with_numpy_numbers_saves_and_reads_back(tmp_path):
    run = _run()
    run["planned"]["Ours"]["finished"] = np.int64(100)
    run["planned"]["Ours"]["settled_s"] = np.float64(24.0)
    path = str(tmp_path / "history.json")
    compare.save(path, compare.history_text([run]))
    assert json.load(open(path)) == [_run()]
