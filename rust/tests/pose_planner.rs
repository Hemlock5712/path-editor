//! `PosePlanner` on the 2026 field: no loops, never called clear when the outline hits something, and through gaps the
//! robot only fits at some angles.
use myelin_core::pose_planner::PosePlanner;
use myelin_core::*;
use serde_json::Value;

fn planner() -> (PosePlanner, Floor) {
    planner_for(&read("fixtures/plan/field_2026.json"))
}

fn read(file: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}/../{file}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}

fn planner_for(json: &Value) -> (PosePlanner, Floor) {
    let n = |v: &Value| v.as_f64().unwrap();
    let obstacles = json["obstacles"].as_array().unwrap().iter().map(|o| {
        let p: Vec<[f64; 2]> = o["polygon"].as_array().unwrap().iter().map(|p| [n(&p[0]), n(&p[1])]).collect();
        ConvexPolygon::hull(&p).unwrap()
    });
    let field = FieldMap { length: n(&json["field"]["length_m"]), width: n(&json["field"]["width_m"]), obstacles: obstacles.collect() };
    let config = PlannerConfig::default();
    (PosePlanner::new(field.clone(), RobotConfig::default(), config).unwrap(), Floor::new(field, RobotConfig::default(), config).unwrap())
}

fn length(p: &[[f64; 2]]) -> f64 {
    p.windows(2).map(|w| (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1])).sum()
}

#[test]
fn the_looping_case_no_longer_loops_and_admits_it_hits() {
    let (planner, f) = planner();
    let start = Pose { x: -2.628883252101728, y: -1.0757545760176748, heading: -2.574452337296137 };
    let goal = Pose { x: 1.857181587894983, y: 2.98494998500765, heading: -0.6558684005202368 };
    let p = planner.plan(start, [-0.0067, 2.3567], goal, 0.0, f64::NAN).unwrap();
    assert!(p.path.length_meters() < 12.0, "{} m", p.path.length_meters());
    assert_eq!(p.clear, f.check(&p.path) >= 0.0);
}

#[test]
fn random_plans_never_loop_and_clear_means_clear() {
    let (planner, f) = planner();
    let mut seed = 7u64;
    let mut random = |a: f64, b: f64| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        a + (b - a) * (seed >> 11) as f64 / (1u64 << 53) as f64
    };
    let mut clear = 0;
    let mut tried = 0;
    while tried < 400 {
        let mut pose = || Pose { x: random(-7.8, 7.8), y: random(-3.6, 3.6), heading: random(-3.1, 3.1) };
        let (s, g) = (pose(), pose());
        let v = [random(-3.0, 3.0), random(-3.0, 3.0)];
        let ends = f.clearance_at(s).min(f.clearance_at(g));
        if ends < 0.0 {
            continue;
        }
        tried += 1;
        let p = planner.plan(s, if tried % 2 == 0 { v } else { [0.0, 0.0] }, g, 0.0, f64::NAN).unwrap();
        // each corner stays in its triangle, so the curve is never longer than its polygon
        assert!(p.path.length_meters() <= length(&p.polygon) + 2e-3, "{s:?} {v:?} {g:?}");
        starts_and_ends_as_asked(&p.path, s, g);
        if p.clear {
            clear += 1;
            assert!(f.check(&p.path) > ends.min(0.05) - 5e-3, "{} at {s:?} {v:?} {g:?}", f.check(&p.path));
        }
    }
    assert!(clear > 360, "{clear}");
}

#[test]
fn bad_input_is_an_error_not_a_panic() {
    let (planner, _) = planner();
    let at = |x| Pose { x, y: 0.5, heading: 0.0 };
    assert!(planner.plan(at(f64::NAN), [0.0, 0.0], at(1.0), 0.0, f64::NAN).is_err());
    assert!(planner.plan(at(0.0), [f64::INFINITY, 0.0], at(1.0), 0.0, f64::NAN).is_err());
    // on the spot, off the field, and a hair apart
    for goal in [0.0, 40.0, 1e-7, 0.005] {
        let _ = planner.plan(at(0.0), [0.0, 0.0], at(goal), 0.0, f64::NAN);
    }
}

#[test]
fn turns_on_the_spot_and_checks_the_swing() {
    let (planner, f) = planner();
    let open = Pose { x: 0.0, y: 0.0, heading: 0.0 };
    let from = Pose { x: 6.0, y: 0.0, heading: 0.0 };
    let place = if f.clearance_at(open) > 0.3 { open } else { from };
    let p = planner.plan(place, [0.0, 0.0], Pose { heading: 2.0, ..place }, 0.0, f64::NAN).unwrap();
    assert!(p.clear && p.path.total_time_seconds() > 0.2);
    assert!((p.path.sample(p.path.length_meters()).heading - 2.0).abs() < 1e-6);
    // close to the wall there is no room for the corners to swing: it drives off, turns and comes back
    for gap in [0.06, 0.12] {
        let wall = Pose { x: 6.0, y: 4.035 - 0.425 - gap, heading: 0.0 };
        for turn in [90f64, 180.0] {
            let p = planner.plan(wall, [0.0, 0.0], Pose { heading: turn.to_radians(), ..wall }, 0.0, f64::NAN).unwrap();
            assert!(p.clear && f.check(&p.path) > 0.045 && p.path.length_meters() > 0.2, "{gap} {turn} {}", f.check(&p.path));
        }
    }
}

#[test]
fn leaves_and_enters_the_narrow_gaps() {
    let (planner, f) = planner();
    // each starts or ends in a gap between an obstacle and the field wall, where a robot counted as a circle has no way through
    for (s, g) in [
        ([-3.71, 3.39, -24.0], [-0.40, 3.40, 1.0]),
        ([-5.02, 2.36, 70.0], [-3.59, 3.40, 120.0]),
        ([-1.08, -0.38, 133.0], [-3.39, 3.42, 93.0]),
        ([-3.44, 3.45, -74.0], [-7.48, -2.46, -90.0]),
    ] {
        let pose = |p: [f64; 3]| Pose { x: p[0], y: p[1], heading: p[2].to_radians() };
        let p = planner.plan(pose(s), [0.0, 0.0], pose(g), 0.0, f64::NAN).unwrap();
        assert!(p.clear && f.check(&p.path) >= 0.0, "{s:?} {g:?} {}", f.check(&p.path));
    }
}

#[test]
fn drives_between_the_spots_of_the_last_four_games() {
    for year in [2023, 2024, 2025, 2026] {
        let json = read(&format!("bench/fields/match_{year}.json"));
        let (planner, f) = planner_for(&json);
        let n = |v: &Value| v.as_f64().unwrap();
        let spots: Vec<Pose> = json["spots"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| Pose { x: n(&s["pose"][0]), y: n(&s["pose"][1]), heading: n(&s["pose"][2]).to_radians() })
            .filter(|p| f.clearance_at(*p) >= 0.0)
            .collect();
        assert!(spots.len() >= 20, "{year}");
        for (i, s) in spots.iter().enumerate() {
            for g in spots.iter().skip(i + 1).step_by(3) {
                let p = planner.plan(*s, [0.0, 0.0], *g, 0.0, f64::NAN).unwrap();
                starts_and_ends_as_asked(&p.path, *s, *g);
                assert!(p.clear && f.check(&p.path) >= 0.0, "{year} {s:?} {g:?} {}", f.check(&p.path));
            }
        }
    }
}

/// At the poses given, and never turning faster than the robot can: a heading that jumps shows up here.
fn starts_and_ends_as_asked(path: &Path, start: Pose, goal: Pose) {
    let off = |s: f64, p: Pose| {
        let a = path.sample(s);
        (a.x - p.x).hypot(a.y - p.y) + (a.heading - p.heading).sin().abs() + 1.0 - (a.heading - p.heading).cos()
    };
    let (at_start, at_goal) = (off(0.0, start), off(path.length_meters(), goal));
    assert!(at_start < 2e-3 && at_goal < 1e-6, "{at_start} {at_goal} off, {start:?} {goal:?} {:?}", path.spec().rotation_targets);
    let time = path.total_time_seconds();
    let mut before = path.sample(0.0).heading;
    for k in 1..=(time / 0.01) as usize {
        let now = path.sample(path.profile().s_at_time(k as f64 * 0.01)).heading;
        let turned = (now - before).sin().atan2((now - before).cos()).abs();
        assert!(turned < 1.1 * 540f64.to_radians() * 0.01, "{} deg in 10 ms, {start:?} {goal:?}", turned.to_degrees());
        before = now;
    }
}
