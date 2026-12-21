//! The golden vectors in `fixtures/`, written by lib's `FixtureGen`, to 1e-9 (relative where values are larger
//! than 1): the same check, at the same tolerance, as the TypeScript port's.

use myelin_core::maths::wrap;
use myelin_core::*;
use serde_json::Value;
use std::path::PathBuf;

const TOLERANCE: f64 = 1e-9;

fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixtures")
}

fn load(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(fixtures().join(name)).unwrap()).unwrap()
}

fn num(v: &Value, key: &str, fallback: f64) -> f64 {
    v.get(key).map_or(fallback, |x| x.as_f64().unwrap())
}

fn list<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v.get(key).map_or(&[], |x| x.as_array().unwrap())
}

fn floats(v: &Value) -> Vec<f64> {
    v.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect()
}

fn dev(expected: f64, actual: f64) -> f64 {
    let d = (actual - expected).abs() / expected.abs().max(1.0);
    assert!(d.is_finite(), "expected {expected}, got {actual}");
    d
}

fn dev_angle(expected: f64, actual: f64) -> f64 {
    dev(0.0, wrap(actual - expected)) / expected.abs().max(1.0)
}

const DEGREES: f64 = std::f64::consts::PI / 180.0;

fn spec(v: &Value) -> PathSpec {
    assert_eq!(num(v, "schema", 0.0), 4.0, "the fixtures are in the 2027 frame");
    let inf = f64::INFINITY;
    PathSpec {
        waypoints: list(v, "waypoints")
            .iter()
            .map(|w| Waypoint {
                x: num(w, "x", f64::NAN),
                y: num(w, "y", f64::NAN),
                tangent: num(w, "tangentDegrees", f64::NAN) * DEGREES,
                tangent_scale: num(w, "tangentScale", 1.0),
                heading: num(w, "headingDegrees", f64::NAN) * DEGREES,
            })
            .collect(),
        rotation_targets: list(v, "rotationTargets")
            .iter()
            .map(|t| RotationTarget {
                at: match t.get("waypoint") {
                    Some(w) => Place::Waypoint(w.as_f64().unwrap()),
                    None => Place::Meters(num(t, "meters", f64::NAN)),
                },
                heading: num(t, "degrees", f64::NAN) * DEGREES,
            })
            .collect(),
        face_point_zones: list(v, "facePointZones")
            .iter()
            .map(|z| FacePointZone {
                from_waypoint: num(z, "fromWaypoint", f64::NAN),
                to_waypoint: num(z, "toWaypoint", f64::NAN),
                x: num(z, "x", f64::NAN),
                y: num(z, "y", f64::NAN),
                blend_meters: num(z, "blendMeters", 0.5),
            })
            .collect(),
        constraint_zones: list(v, "constraintZones")
            .iter()
            .map(|z| ConstraintZone {
                from_waypoint: num(z, "fromWaypoint", f64::NAN),
                to_waypoint: num(z, "toWaypoint", f64::NAN),
                max_speed: num(z, "maxMetersPerSecond", inf),
                max_accel: num(z, "maxMetersPerSecondSquared", inf),
            })
            .collect(),
        max_speed: num(v, "maxMetersPerSecond", inf),
        max_accel: num(v, "maxMetersPerSecondSquared", inf),
        start_speed: num(v, "startMetersPerSecond", 0.0),
        end_speed: num(v, "endMetersPerSecond", 0.0),
        heading_mode: match v.get("headingMode").and_then(Value::as_str) {
            Some("faceTravel") => HeadingMode::FaceTravel,
            _ => HeadingMode::Hold,
        },
    }
}

fn robot(v: &Value) -> RobotConfig {
    let d = RobotConfig::default();
    let m = &v["motor"];
    RobotConfig {
        mass_kg: num(v, "massKg", d.mass_kg),
        moment_of_inertia: num(v, "momentOfInertiaKgM2", d.moment_of_inertia),
        module_radius: num(v, "moduleRadiusMeters", d.module_radius),
        wheel_radius: num(v, "wheelRadiusMeters", d.wheel_radius),
        drive_gear_ratio: num(v, "driveGearRatio", d.drive_gear_ratio),
        motor: Motor {
            nominal_volts: num(m, "nominalVolts", d.motor.nominal_volts),
            stall_torque: num(m, "stallTorqueNewtonMeters", d.motor.stall_torque),
            stall_current: num(m, "stallCurrentAmps", d.motor.stall_current),
            free_speed: num(m, "freeSpeedRadPerSec", d.motor.free_speed),
        },
        motor_count: num(v, "driveMotorCount", d.motor_count as f64) as u32,
        stator_limit_amps: num(v, "statorCurrentLimitAmps", d.stator_limit_amps),
        friction_coefficient: num(v, "frictionCoefficient", d.friction_coefficient),
        max_wheel_speed: num(v, "maxWheelMetersPerSecond", d.max_wheel_speed),
        max_spin: num(v, "maxAngularRadPerSec", d.max_spin),
        max_spin_accel: num(v, "maxAngularRadPerSecSquared", d.max_spin_accel),
        center_of_mass_height: num(v, "centerOfMassHeightMeters", d.center_of_mass_height),
        tip_distance: num(v, "tipDistanceMeters", d.tip_distance),
        traction_share: num(v, "tractionShare", d.traction_share),
    }
}

#[test]
fn reproduces_every_path_fixture() {
    let mut names: Vec<String> = std::fs::read_dir(fixtures())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.ends_with(".json"))
        .collect();
    names.sort();
    assert!(names.len() >= 6);
    let mut failed = Vec::new();
    for name in names {
        let fx = load(&name);
        let grid = num(&fx["inputs"], "gridMeters", f64::NAN);
        let path = Path::build_with(spec(&fx["inputs"]["path"]), &robot(&fx["inputs"]["robot"]), grid, f64::NAN).unwrap();
        let mut worst = dev(num(&fx, "lengthMeters", f64::NAN), path.length_meters())
            .max(dev(num(&fx, "totalTimeSeconds", f64::NAN), path.total_time_seconds()));
        let cusps: Vec<f64> = list(&fx, "cusps").iter().map(|c| c.as_f64().unwrap()).collect();
        assert_eq!(path.geometry().cusps().len(), cusps.len(), "{name}: cusps");
        for (e, a) in cusps.iter().zip(path.geometry().cusps()) {
            worst = worst.max(dev(*e, *a));
        }
        let column = |key: &str| floats(&fx["samples"][key]);
        let columns: [(&str, fn(&PathSample) -> f64); 12] = [
            ("s", |p| p.s), ("x", |p| p.x), ("y", |p| p.y), ("tangentX", |p| p.tangent_x), ("tangentY", |p| p.tangent_y),
            ("curvature", |p| p.curvature), ("dCurvatureDs", |p| p.d_curvature_ds), ("heading", |p| p.heading),
            ("headingPerMeter", |p| p.heading_per_meter), ("velocity", |p| p.velocity),
            ("acceleration", |p| p.acceleration), ("time", |p| p.time),
        ];
        let count = column("s").len();
        let step = num(&fx["inputs"], "stepMeters", f64::NAN);
        assert_eq!(count, (path.length_meters() / step - 1e-9).ceil() as usize + 1, "{name}: stations");
        let mut place = String::new();
        for (key, get) in columns {
            let expected = column(key);
            for (i, &e) in expected.iter().enumerate() {
                let s = if i == count - 1 { path.length_meters() } else { i as f64 * step };
                let a = get(&path.sample(s));
                let d = if key == "heading" { dev_angle(e, a) } else { dev(e, a) };
                if d > worst {
                    worst = d;
                    place = format!("{key} at s = {s}");
                }
            }
        }
        println!("{name}: {count} samples, worst deviation {worst:.2e} {place}");
        if worst > TOLERANCE {
            failed.push(name);
        }
    }
    assert!(failed.is_empty(), "{failed:?}");
}

fn field(name: &str) -> FieldMap {
    let v = load(name);
    assert!(num(&v, "schema", 1.0) >= 2.0);
    FieldMap {
        length: num(&v["field"], "length_m", f64::NAN),
        width: num(&v["field"], "width_m", f64::NAN),
        obstacles: list(&v, "obstacles")
            .iter()
            .map(|o| {
                let p: Vec<[f64; 2]> = list(o, "polygon").iter().map(|p| floats(p).try_into().unwrap()).collect();
                ConvexPolygon::hull(&p).unwrap()
            })
            .collect(),
    }
}

#[test]
fn reproduces_every_plan() {
    let fx = load("plan/plans.json");
    let field = field(fx["field"].as_str().unwrap());
    let bumpers = Pathfinder::new(field.clone(), RobotConfig::default(), PlannerConfig::default()).unwrap();
    assert_eq!(bumpers.node_count(), num(&fx, "nodeCount", 0.0) as usize);
    let grown = list(&fx, "grown");
    assert_eq!(bumpers.grown_obstacles().len(), grown.len());
    for (e, a) in grown.iter().zip(bumpers.grown_obstacles()) {
        let e = e.as_array().unwrap();
        assert_eq!(e.len(), a.points().len());
        for (e, a) in e.iter().zip(a.points()) {
            let e = floats(e);
            assert!(dev(e[0], a[0]).max(dev(e[1], a[1])) <= TOLERANCE);
        }
    }
    let mut failed = Vec::new();
    for c in list(&fx, "plans") {
        let name = c["name"].as_str().unwrap();
        let planner = c.get("footprint").map(|f| {
            let f = floats(f);
            let footprint = Footprint { front: f[0], back: f[1], left: f[2], right: f[3] };
            Pathfinder::new(field.clone(), RobotConfig::default(), PlannerConfig { footprint, ..Default::default() }).unwrap()
        });
        let pose = |key: &str| {
            let p = floats(&c[key]);
            Pose { x: p[0], y: p[1], heading: p[2] }
        };
        let v = floats(&c["velocity"]);
        let r = planner.as_ref().unwrap_or(&bumpers).plan(pose("start"), [v[0], v[1]], pose("goal"),
            num(c, "endSpeed", f64::NAN), num(c, "endTangent", f64::NAN));
        assert!(c["ok"].as_bool().unwrap());
        let p = r.plan.unwrap();
        let get = |key: &str| num(c, key, f64::NAN);
        assert_eq!(p.refits as f64, get("refits"), "{name}: refits");
        assert_eq!(p.clear, c["clear"].as_bool().unwrap(), "{name}: clear");
        assert_eq!(p.waypoints.len(), list(c, "waypoints").len(), "{name}: waypoints");
        let mut worst = [
            (get("routeLengthMeters"), p.route_length),
            (get("straightLineMeters"), r.straight_line),
            (get("startSnapMeters"), r.start_snap),
            (get("goalSnapMeters"), r.goal_snap),
            (get("minClearanceMeters"), p.min_clearance),
            (get("lengthMeters"), p.path.length_meters()),
            (get("totalTimeSeconds"), p.path.total_time_seconds()),
        ]
        .iter()
        .fold(0.0f64, |w, (e, a)| w.max(dev(*e, *a)));
        for (e, a) in list(c, "waypoints").iter().zip(&p.waypoints) {
            let e = floats(e);
            worst = worst.max(dev(e[0], a[0])).max(dev(e[1], a[1]));
        }
        for e in list(c, "samples") {
            let e = floats(e);
            let a = p.path.sample(e[0]);
            worst = worst.max(dev(e[1], a.x)).max(dev(e[2], a.y)).max(dev_angle(e[3], a.heading))
                .max(dev(e[4], a.velocity)).max(dev(e[5], a.time));
        }
        println!("{name}: worst deviation {worst:.2e}");
        if worst > TOLERANCE {
            failed.push(name.to_string());
        }
    }
    assert!(failed.is_empty(), "{failed:?}");
}

#[test]
fn bad_input_is_an_error_not_a_panic() {
    let pf = Pathfinder::new(field("plan/field_2026.json"), RobotConfig::default(), PlannerConfig::default()).unwrap();
    let at = |x| Pose { x, y: 0.5, heading: 0.0 };
    assert!(pf.plan(at(f64::NAN), [0.0, 0.0], at(1.0), 0.0, f64::NAN).plan.is_err());
    assert!(pf.plan(at(0.0), [f64::INFINITY, 0.0], at(1.0), 0.0, f64::NAN).plan.is_err());
    // on the spot, off the field, and a hair apart
    for goal in [0.0, 40.0, 1e-7, 0.005] {
        let r = pf.plan(at(0.0), [0.0, 0.0], at(goal), 0.0, f64::NAN);
        println!("goal {goal}: {:?}", r.plan.map(|p| p.path.length_meters()));
    }
}
