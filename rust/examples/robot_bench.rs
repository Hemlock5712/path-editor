//! Times the planner on match-like drives. Meant for the robot's own computer: build it and copy it over
//! with tools/robot_bench.ps1.
//!
//! cargo run --release --example robot_bench -- field.json... [drives per field]
mod common;

use myelin_core::pose_planner::PosePlanner;
use myelin_core::*;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let count = args.last().and_then(|a| a.parse().ok()).unwrap_or(1000);
    let mut all = Vec::new();
    for file in args.iter().filter(|a| a.ends_with(".json")) {
        let json = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let drives = common::drives(&json, count);
        println!("{file}");
        let field = common::field(&json);
        let t = Instant::now();
        let planner = PosePlanner::new(field, RobotConfig::default(), PlannerConfig::default()).unwrap();
        let boot = ms(t);
        run("plans", boot, &drives, &mut all, |s, v, g| {
            planner.plan(s, v, g, 0.0, f64::NAN).ok().map(|p| (p.path.total_time_seconds(), p.clear))
        });
    }
    println!("all fields");
    report("plans", &mut all, "");
}

fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1e3
}

fn run(name: &str, boot: f64, drives: &[common::Drive], all: &mut Vec<f64>, plan: impl Fn(Pose, [f64; 2], Pose) -> Option<(f64, bool)>) {
    let (mut took, mut check, mut clear) = (Vec::with_capacity(drives.len()), 0.0, 0);
    for (s, v, g) in drives {
        let t = Instant::now();
        let p = plan(*s, *v, *g);
        took.push(ms(t));
        if let Some((time, ok)) = p {
            check += time;
            clear += ok as usize;
        }
    }
    all.extend(&took);
    let first = took[0];
    report(name, &mut took, &format!(", first {first:.2}, start-up {boot:.0} ms; {clear} clear, check {check:.6}"));
}

fn report(name: &str, took: &mut [f64], more: &str) {
    took.sort_by(f64::total_cmp);
    let at = |q: f64| took[((took.len() as f64 * q) as usize).min(took.len() - 1)];
    println!("  {name}: median {:.2}, p99 {:.2}, worst {:.2} ms{more}", at(0.5), at(0.99), at(1.0));
}
