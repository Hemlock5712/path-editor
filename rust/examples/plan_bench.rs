//! Times the pathfinder on the same random plans as Java's `PlanBench`, and prints the same line:
//!
//! cargo run --release --example plan_bench -- ../fixtures/plan/field_2026.json [plans] [warm-up plans]

use myelin_core::*;
use serde_json::Value;
use std::time::Instant;

/// java.util.Random.
struct Random(u64);

impl Random {
    const MASK: u64 = (1 << 48) - 1;

    fn new(seed: u64) -> Self {
        Self((seed ^ 0x5DEECE66D) & Self::MASK)
    }

    fn bits(&mut self, n: u32) -> u64 {
        self.0 = self.0.wrapping_mul(0x5DEECE66D).wrapping_add(0xB) & Self::MASK;
        self.0 >> (48 - n)
    }

    fn next(&mut self) -> f64 {
        let high = self.bits(26) << 27;
        (high + self.bits(27)) as f64 / (1u64 << 53) as f64
    }

    fn pose(&mut self) -> Pose {
        Pose { x: self.next() * 15.0 - 7.5, y: self.next() * 7.0 - 3.5, heading: (self.next() * 2.0 - 1.0) * std::f64::consts::PI }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let count = |i: usize, default: i64| args.get(i).map_or(default, |a| a.parse().expect("a number of plans"));
    let (plans, warm_up) = (count(2, 5000), count(3, 3000));
    let t0 = Instant::now();
    let json: Value = serde_json::from_str(&std::fs::read_to_string(&args[1]).unwrap()).unwrap();
    assert_eq!(json["schema"].as_f64(), Some(2.0), "the field must be in the 2027 frame");
    let number = |v: &Value| v.as_f64().unwrap();
    let field = FieldMap {
        length: number(&json["field"]["length_m"]),
        width: number(&json["field"]["width_m"]),
        obstacles: json["obstacles"]
            .as_array()
            .unwrap()
            .iter()
            .map(|o| {
                let points: Vec<[f64; 2]> =
                    o["polygon"].as_array().unwrap().iter().map(|p| [number(&p[0]), number(&p[1])]).collect();
                ConvexPolygon::hull(&points).unwrap()
            })
            .collect(),
    };
    let pf = Pathfinder::new(field, RobotConfig::default(), PlannerConfig::default()).unwrap();
    let boot = t0.elapsed().as_secs_f64() * 1e3;
    let mut r = Random::new(5712);
    let mut ms = Vec::with_capacity(plans as usize);
    let (mut first, mut check, mut clear) = (0.0, 0.0, 0);
    for i in -warm_up..plans {
        let start = r.pose();
        let v = if i % 2 == 0 { [0.0, 0.0] } else { [r.next() * 6.0 - 3.0, r.next() * 6.0 - 3.0] };
        let goal = r.pose();
        let t = Instant::now();
        let p = pf.plan(start, v, goal, 0.0, f64::NAN);
        let took = t.elapsed().as_secs_f64() * 1e3;
        if i == -warm_up {
            first = took;
        }
        if i >= 0 {
            ms.push(took);
            if let Ok(p) = &p.plan {
                check += p.path.total_time_seconds();
                clear += p.clear as i32;
            }
        }
    }
    let mean = ms.iter().sum::<f64>() / ms.len() as f64;
    ms.sort_by(f64::total_cmp);
    let at = |q: f64| ms[(ms.len() as f64 * q) as usize];
    println!(
        "rust: boot {boot:.2}, first {first:.3}, mean {mean:.3}, median {:.3}, p95 {:.3}, p99 {:.3}, worst {:.3} ms; {clear}/{plans} clear, check {check:.9}",
        at(0.5), at(0.95), at(0.99), ms[ms.len() - 1]
    );
}
