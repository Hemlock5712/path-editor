//! The planner as a C library, for Java's `PosePlanner` (lib/). Numbers go in as one array and the finished path comes
//! back as one array: the curve, its arc-length table, the headings and the speeds, so Java wraps them and works
//! nothing out again. The layouts are in [`read_planner`] and [`write_plan`]; Java's `PosePlanner` and `Path.read`
//! are the other half. A change to either layout needs a new [`LAYOUT`].
//!
//! No panic leaves here: it would end the robot program.

use crate::pose_planner::{PosePlan, PosePlanner};
use crate::robot::{Motor, RobotConfig};
use crate::{ConvexPolygon, FieldMap, Footprint, PathError, PlannerConfig, Pose};
use std::panic::{catch_unwind, AssertUnwindSafe};

/// Changes when the arrays do, so a jar and a library from different versions refuse each other.
pub const LAYOUT: u32 = 1;

#[no_mangle]
pub extern "C" fn myelin_layout() -> u32 {
    LAYOUT
}

/// Builds a planner, or returns null and writes why. Free it with [`myelin_planner_free`].
///
/// # Safety
/// `numbers` holds `count` doubles, and `message` has room for `message_size` bytes.
#[no_mangle]
pub unsafe extern "C" fn myelin_planner_new(numbers: *const f64, count: usize, message: *mut u8, message_size: usize) -> *mut PosePlanner {
    let numbers = std::slice::from_raw_parts(numbers, count);
    match guarded(|| read_planner(numbers)) {
        Ok(p) => Box::into_raw(Box::new(p)),
        Err(e) => {
            write_message(&e, message, message_size);
            std::ptr::null_mut()
        }
    }
}

/// # Safety
/// `planner` came from [`myelin_planner_new`] and isn't used again.
#[no_mangle]
pub unsafe extern "C" fn myelin_planner_free(planner: *mut PosePlanner) {
    if !planner.is_null() {
        drop(Box::from_raw(planner));
    }
}

/// Plans. `query` is start x, y, heading, velocity x, y, goal x, y, heading, end speed, end direction (NaN = any).
/// Returns how many doubles it wrote to `out`; 0 when there is no plan, with why in `message`; or minus the doubles
/// needed when they don't fit.
///
/// # Safety
/// `planner` is alive, `query` holds 10 doubles, `out` has room for `capacity` doubles and `message` for `message_size`
/// bytes. Planning only reads the planner, so several threads may use one, each with its own arrays.
#[no_mangle]
pub unsafe extern "C" fn myelin_plan(planner: *const PosePlanner, query: *const f64, out: *mut f64, capacity: usize,
    message: *mut u8, message_size: usize) -> i64 {
    let planner = &*planner;
    let q = std::slice::from_raw_parts(query, 10);
    let planned = guarded(|| {
        let start = Pose { x: q[0], y: q[1], heading: q[2] };
        let goal = Pose { x: q[5], y: q[6], heading: q[7] };
        planner.plan(start, [q[3], q[4]], goal, q[8], q[9]).map(|p| write_plan(&p))
    });
    match planned {
        Ok(numbers) if numbers.len() <= capacity => {
            std::ptr::copy_nonoverlapping(numbers.as_ptr(), out, numbers.len());
            numbers.len() as i64
        }
        Ok(numbers) => -(numbers.len() as i64),
        Err(e) => {
            write_message(&e, message, message_size);
            0
        }
    }
}

/// The gap from the robot's outline at a pose to the nearest obstacle or wall, minus the overlap when it hits; NaN when
/// it can't be worked out.
///
/// # Safety
/// `planner` is alive.
#[no_mangle]
pub unsafe extern "C" fn myelin_clearance(planner: *const PosePlanner, x: f64, y: f64, heading: f64) -> f64 {
    let planner = &*planner;
    guarded(|| Ok(planner.clearance_at(Pose { x, y, heading }))).unwrap_or(f64::NAN)
}

fn guarded<T>(work: impl FnOnce() -> Result<T, PathError>) -> Result<T, PathError> {
    // what `work` borrows is only read, so a panic leaves nothing half changed
    catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|panic| {
        let why = panic.downcast_ref::<String>().map(String::as_str).or_else(|| panic.downcast_ref::<&str>().copied());
        Err(PathError(format!("the planner panicked: {}", why.unwrap_or("no message"))))
    })
}

/// The message as UTF-8 ending in a zero, cut to fit.
unsafe fn write_message(e: &PathError, message: *mut u8, size: usize) {
    if size == 0 {
        return;
    }
    let mut n = e.0.len().min(size - 1);
    while !e.0.is_char_boundary(n) {
        n -= 1;
    }
    std::ptr::copy_nonoverlapping(e.0.as_ptr(), message, n);
    *message.add(n) = 0;
}

/// The robot's 18 numbers, the planner's 12, the field's length and width, then each obstacle: how many corners, and x, y
/// for each.
fn read_planner(numbers: &[f64]) -> Result<PosePlanner, PathError> {
    let mut rest = numbers.iter().copied();
    let mut next = || rest.next().ok_or_else(|| PathError("the planner's numbers end early".into()));
    let robot = read_robot(&mut next)?;
    let config = PlannerConfig {
        bumper_length: next()?,
        bumper_width: next()?,
        margin: next()?,
        arc_step: next()?,
        max_refits: next()? as u32,
        check_step: next()?,
        max_speed: next()?,
        max_accel: next()?,
        footprint: Footprint { front: next()?, back: next()?, left: next()?, right: next()? },
    };
    let (length, width, count) = (next()?, next()?, next()? as usize);
    let mut obstacles = Vec::new();
    for _ in 0..count {
        let corners = next()? as usize;
        let points = (0..corners).map(|_| Ok([next()?, next()?])).collect::<Result<Vec<_>, PathError>>()?;
        obstacles.push(ConvexPolygon::hull(&points).ok_or_else(|| PathError("an obstacle is not a polygon".into()))?);
    }
    robot.validate()?;
    PosePlanner::new(FieldMap { length, width, obstacles }, robot, config)
}

/// In the order Java's `PosePlanner.numbers` and `editor/core/src/rust.ts` send them.
pub(crate) fn read_robot(next: &mut impl FnMut() -> Result<f64, PathError>) -> Result<RobotConfig, PathError> {
    Ok(RobotConfig {
        mass_kg: next()?,
        moment_of_inertia: next()?,
        module_radius: next()?,
        wheel_radius: next()?,
        drive_gear_ratio: next()?,
        motor: Motor { nominal_volts: next()?, stall_torque: next()?, stall_current: next()?, free_speed: next()? },
        motor_count: next()? as u32,
        stator_limit_amps: next()?,
        friction_coefficient: next()?,
        max_wheel_speed: next()?,
        max_spin: next()?,
        max_spin_accel: next()?,
        center_of_mass_height: next()?,
        tip_distance: next()?,
        traction_share: next()?,
    })
}

/// How the plan went (clear, smallest clearance, route length, tightenings, then how many corners the route has and x, y
/// for each), then the path: the speed and acceleration caps, the start and end speeds, the curve, its table, the
/// headings, the speeds.
fn write_plan(p: &PosePlan) -> Vec<f64> {
    let mut out = Vec::with_capacity(4096);
    out.extend([p.clear as u8 as f64, p.min_clearance, p.route_length, p.tightenings as f64, p.polygon.len() as f64]);
    out.extend(p.polygon.iter().flatten());
    p.path.write(&mut out);
    out
}
