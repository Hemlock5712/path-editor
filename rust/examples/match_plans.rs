//! Writes match-like drives on a field in bench/fields/match_*.json, in the CSV Java's `DriveSurvey` reads:
//!
//! cargo run --release --example match_plans -- ../bench/fields/match_2025.json 1000 > plans.csv
mod common;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let json = serde_json::from_str(&std::fs::read_to_string(&args[1]).unwrap()).unwrap();
    println!("i,sx,sy,sh,vx,vy,gx,gy,gh");
    for (i, (s, v, g)) in common::drives(&json, args[2].parse().unwrap()).iter().enumerate() {
        println!("{i},{},{},{},{},{},{},{},{}", s.x, s.y, s.heading, v[0], v[1], g.x, g.y, g.heading);
    }
}
