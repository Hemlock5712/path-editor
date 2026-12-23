//! Compares `Pathfinder::plan` with `PosePlanner`, picking between the wide and the normal margin as OnTheFly does,
//! on the random plans of `PlanSurvey` (its CSV). One row per plan and planner.
//!
//! cargo run --release --example compare_planners -- ../fixtures/plan/field_2026.json plans.csv [new] > out.csv
use myelin_core::{pose_planner::{PosePlan, PosePlanner}, *};
use serde_json::Value;
use std::time::Instant;

struct Out { ok: bool, clear: bool, length: f64, route: f64, time: f64, v0: f64, turned: f64, check: f64 }

fn figures(pf: &Pathfinder, path: &Path, clear: bool, route: f64) -> Out {
    let n = (path.length_meters() / 0.01).ceil() as usize + 1;
    let mut turned = 0.0;
    let mut last = path.sample(0.0);
    for k in 1..=n {
        let p = path.sample(path.length_meters() * k as f64 / n as f64);
        turned += (last.tangent_x * p.tangent_y - last.tangent_y * p.tangent_x).atan2(last.tangent_x * p.tangent_x + last.tangent_y * p.tangent_y).abs();
        last = p;
    }
    Out { ok: true, clear, length: path.length_meters(), route, time: path.total_time_seconds(), v0: path.sample(0.0).velocity, turned: turned.to_degrees(), check: pf.check(path) }
}

/// OnTheFly's choice: the wide plan when its route is at most 15 % longer and it is clear, else the normal one, else the
/// wide one after all.
fn pick<T>(near: bool, wide: impl Fn() -> Option<T>, main: impl Fn() -> Option<T>, clear: impl Fn(&T) -> bool) -> Option<T> {
    let w = if near { wide() } else { None };
    if w.as_ref().is_some_and(&clear) {
        return w;
    }
    let m = main();
    if m.as_ref().is_some_and(&clear) {
        return m;
    }
    let w = if near { w } else { wide() };
    if w.as_ref().is_some_and(&clear) || m.is_none() { w } else { m }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let json: Value = serde_json::from_str(&std::fs::read_to_string(&args[1]).unwrap()).unwrap();
    let number = |v: &Value| v.as_f64().unwrap();
    let field = FieldMap {
        length: number(&json["field"]["length_m"]),
        width: number(&json["field"]["width_m"]),
        obstacles: json["obstacles"].as_array().unwrap().iter().map(|o| {
            let p: Vec<[f64; 2]> = o["polygon"].as_array().unwrap().iter().map(|p| [number(&p[0]), number(&p[1])]).collect();
            ConvexPolygon::hull(&p).unwrap()
        }).collect(),
    };
    let make = |margin| Pathfinder::new(field.clone(), RobotConfig::default(), PlannerConfig { margin, ..Default::default() }).unwrap();
    let (main, wide) = (make(0.05), make(0.15));
    let t = Instant::now();
    let pose = PosePlanner::new(field.clone(), RobotConfig::default(), PlannerConfig::default()).unwrap();
    eprintln!("map built in {:.0} ms, {:?} points and links", t.elapsed().as_secs_f64() * 1e3, pose.map_size());
    let new_only = args.get(3).is_some_and(|a| a == "new"); // the old planner's rows are already known
    println!("i,planner,speed,startc,goalc,brakec,ok,clear,length,route,time,v0,turned,check,ms");
    for line in std::fs::read_to_string(&args[2]).unwrap().lines().skip(1) {
        let c: Vec<&str> = line.split(',').collect();
        let f = |k: usize| c[k].parse::<f64>().unwrap();
        let (s, v, g) = (Pose { x: f(1), y: f(2), heading: f(3) }, [f(4), f(5)], Pose { x: f(6), y: f(7), heading: f(8) });
        let ends = (main.clearance_at(s), main.clearance_at(g));
        // the closest it comes braking straight ahead at the planner's 6 m/s², heading held
        let stop = v[0].hypot(v[1]) / 12.0;
        let brake = (0..=60).map(|k| k as f64 / 60.0 * stop).map(|k| main.clearance_at(Pose { x: s.x + k * v[0], y: s.y + k * v[1], heading: s.heading })).fold(f64::INFINITY, f64::min);
        let none = Out { ok: false, clear: false, length: f64::NAN, route: f64::NAN, time: f64::NAN, v0: f64::NAN, turned: f64::NAN, check: f64::NAN };
        let near = || wide.route_length(s, g) <= 1.15 * main.route_length(s, g);
        let t = Instant::now();
        let old = if new_only { None } else { pick(near(), || wide.plan(s, v, g, 0.0, f64::NAN).plan.ok(), || main.plan(s, v, g, 0.0, f64::NAN).plan.ok(), |p| p.clear) };
        let old_ms = t.elapsed().as_secs_f64() * 1e3;
        let t = Instant::now();
        let new: Option<PosePlan> = pose.plan(s, v, g, 0.0, f64::NAN).ok();
        let new_ms = t.elapsed().as_secs_f64() * 1e3;
        let old = old.map(|p| figures(&main, &p.path, p.clear, p.route_length));
        let new = new.map(|p| figures(&main, &p.path, p.clear, p.route_length));
        for (name, o, ms) in [("old", old, old_ms), ("new", new, new_ms)] {
            if new_only && name == "old" {
                continue;
            }
            let o = o.as_ref().unwrap_or(&none);
            println!("{},{name},{:.3},{:.4},{:.4},{brake:.4},{},{},{:.4},{:.4},{:.4},{:.3},{:.1},{:.4},{:.4}", c[0], v[0].hypot(v[1]), ends.0, ends.1, o.ok, o.clear, o.length, o.route, o.time, o.v0, o.turned, o.check, ms);
        }
    }
}
