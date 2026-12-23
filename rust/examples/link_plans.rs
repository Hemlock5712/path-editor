//! Plans through `robot_link`, as the robot does, and writes every number that goes in and comes out, for
//! `tools/compare_planners.mjs` to plan again in WebAssembly. 1,000 drives on each of the four match fields, then 250 on
//! each with a mechanism 30 cm out the front.
//!
//! cargo run --release --example link_plans -- <out file>
mod common;
use myelin_core::{robot_link::*, RobotConfig};
use std::io::Write;

fn main() {
    let mut file = std::io::BufWriter::new(std::fs::File::create(std::env::args().nth(1).expect("an out file")).unwrap());
    let mut write = |n: &[f64]| {
        file.write_all(&(n.len() as f64).to_le_bytes()).unwrap();
        n.iter().for_each(|v| file.write_all(&v.to_le_bytes()).unwrap());
    };
    for year in [2023, 2024, 2025, 2026] {
        let text = std::fs::read_to_string(format!("{}/../bench/fields/match_{year}.json", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let json = serde_json::from_str(&text).unwrap();
        let field = common::field(&json);
        for (front, count) in [(0.425, 1000), (0.725, 250)] {
            let r = RobotConfig::default();
            let m = r.motor;
            let mut setup = vec![r.mass_kg, r.moment_of_inertia, r.module_radius, r.wheel_radius, r.drive_gear_ratio, m.nominal_volts,
                m.stall_torque, m.stall_current, m.free_speed, r.motor_count as f64, r.stator_limit_amps, r.friction_coefficient,
                r.max_wheel_speed, r.max_spin, r.max_spin_accel, r.center_of_mass_height, r.tip_distance, r.traction_share,
                0.85, 0.85, 0.05, 30f64.to_radians(), 8.0, 0.02, 4.0, 6.0, front, 0.425, 0.425, 0.425,
                field.length, field.width, field.obstacles.len() as f64];
            for o in json["obstacles"].as_array().unwrap() {
                let corners = o["polygon"].as_array().unwrap();
                setup.push(corners.len() as f64);
                setup.extend(corners.iter().flat_map(|p| [p[0].as_f64().unwrap(), p[1].as_f64().unwrap()]));
            }
            let mut message = [0u8; 512];
            let planner = unsafe { myelin_planner_new(setup.as_ptr(), setup.len(), message.as_mut_ptr(), message.len()) };
            assert!(!planner.is_null(), "{}", String::from_utf8_lossy(&message));
            write(&setup);
            let drives = common::drives(&json, count);
            write(&[drives.len() as f64]);
            let mut out = vec![0.0; 100_000];
            for (s, v, g) in drives {
                let q = [s.x, s.y, s.heading, v[0], v[1], g.x, g.y, g.heading, 0.0, f64::NAN];
                let n = unsafe { myelin_plan(planner, q.as_ptr(), out.as_mut_ptr(), out.len(), message.as_mut_ptr(), message.len()) };
                assert!(n >= 0);
                write(&q);
                write(&out[..n as usize]);
            }
            unsafe { myelin_planner_free(planner) };
        }
    }
}
