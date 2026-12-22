//! Writes drives a robot would really ask for on a field in bench/fields/match_*.json, in the CSV `compare_planners` reads:
//! to a scoring or pickup spot, a quarter of them from another spot, the rest from anywhere it could be driving at a
//! speed it can stop from.
//!
//! cargo run --release --example match_plans -- ../bench/fields/match_2025.json 1000 > plans.csv
use myelin_core::*;
use serde_json::Value;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let json: Value = serde_json::from_str(&std::fs::read_to_string(&args[1]).unwrap()).unwrap();
    let n = |v: &Value| v.as_f64().unwrap();
    let list = |v: &Value| v.as_array().unwrap().clone();
    let (length, width) = (n(&json["field"]["length_m"]), n(&json["field"]["width_m"]));
    let obstacles = list(&json["obstacles"]).into_iter().map(|o| ConvexPolygon::hull(&list(&o["polygon"]).iter().map(|p| [n(&p[0]), n(&p[1])]).collect::<Vec<_>>()).unwrap());
    let f = Pathfinder::new(FieldMap { length, width, obstacles: obstacles.collect() }, RobotConfig::default(), PlannerConfig::default()).unwrap();
    let spots: Vec<Pose> = list(&json["spots"]).iter().filter_map(|s| {
        let p = Pose { x: n(&s["pose"][0]), y: n(&s["pose"][1]), heading: n(&s["pose"][2]).to_radians() };
        let room = f.clearance_at(p);
        if room < 0.0 {
            eprintln!("left out: {} overlaps by {:.3} m", s["name"], -room);
        }
        (room >= 0.0).then_some(p)
    }).collect();
    let mut seed = 5712u64;
    let mut random = |a: f64, b: f64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        a + (b - a) * (seed >> 11) as f64 / (1u64 << 53) as f64
    };
    println!("i,sx,sy,sh,vx,vy,gx,gy,gh");
    let mut i = 0;
    while i < args[2].parse::<usize>().unwrap() {
        let g = spots[random(0.0, spots.len() as f64) as usize];
        let (s, v) = if i % 4 == 0 {
            (spots[random(0.0, spots.len() as f64) as usize], [0.0, 0.0])
        } else {
            let s = Pose { x: random(-length / 2.0, length / 2.0), y: random(-width / 2.0, width / 2.0), heading: random(-3.14, 3.14) };
            let (speed, way) = (random(0.5, 4.0), random(-3.14f64, 3.14));
            (s, if i % 4 == 1 { [0.0, 0.0] } else { [speed * way.cos(), speed * way.sin()] })
        };
        let stop = v[0].hypot(v[1]) / 12.0;
        let stops = (0..=40).all(|k| f.clearance_at(Pose { x: s.x + v[0] * stop * k as f64 / 40.0, y: s.y + v[1] * stop * k as f64 / 40.0, ..s }) >= 0.0);
        if (s.x - g.x).hypot(s.y - g.y) < 0.3 || !stops || (i % 4 != 0 && f.clearance_at(s) < 0.05) {
            continue;
        }
        println!("{i},{},{},{},{},{},{},{},{}", s.x, s.y, s.heading, v[0], v[1], g.x, g.y, g.heading);
        i += 1;
    }
}
