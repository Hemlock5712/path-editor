//! The path maths and the planner as a C library, for Java's `Path` and `PosePlanner` (lib/). Numbers go in as one array
//! and the finished path comes back as one array: the curve, its arc-length table, the headings and the speeds, so Java
//! wraps them and works nothing out again. The layouts are in [`myelin_build`], [`read_planner`] and [`write_plan`]. A change to either layout needs a new [`LAYOUT`].
//!
//! No panic leaves here: it would end the robot program.

use crate::pose_planner::{PosePlan, PosePlanner};
use crate::numbers::{read_robot, read_spec, reading, Next};
use crate::{ConvexPolygon, FieldMap, Footprint, Path, PathError, PlannerConfig, Pose};
use std::panic::{catch_unwind, AssertUnwindSafe};

/// Changes when the arrays or the functions do, so a jar and a library from different versions refuse each other.
pub const LAYOUT: u32 = 2;

#[no_mangle]
pub extern "C" fn myelin_layout() -> u32 {
    LAYOUT
}

/// Builds a path: the robot, the grid spacing, the curvature at the first waypoint (NaN = free), then the path (see
/// [`read_spec`]). Writes the curve, its table, the headings and the speeds (`Path::write`). Returns as
/// [`myelin_plan`] does. Any thread may call it.
///
/// # Safety
/// `numbers` holds `count` doubles, `out` has room for `capacity` doubles and `message` for `message_size` bytes.
#[no_mangle]
pub unsafe extern "C" fn myelin_build(numbers: *const f64, count: usize, out: *mut f64, capacity: usize, message: *mut u8,
    message_size: usize) -> i64 {
    let numbers = std::slice::from_raw_parts(numbers, count);
    let built = guarded(|| {
        reading(numbers, |next| {
            let robot = read_robot(next)?;
            let (grid, start_curvature) = (next()?, next()?);
            let mut path = Vec::with_capacity(4096);
            Path::build_with(read_spec(next)?, &robot, grid, start_curvature)?.write(&mut path);
            Ok(path)
        })
    });
    send(built, out, capacity, message, message_size)
}

/// Builds a planner, or returns null and writes why. Free it with [`myelin_planner_free`].
///
/// # Safety
/// `numbers` holds `count` doubles, and `message` has room for `message_size` bytes.
#[no_mangle]
pub unsafe extern "C" fn myelin_planner_new(numbers: *const f64, count: usize, message: *mut u8, message_size: usize) -> *mut PosePlanner {
    let numbers = std::slice::from_raw_parts(numbers, count);
    match guarded(|| reading(numbers, read_planner)) {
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
    send(planned, out, capacity, message, message_size)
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

unsafe fn send(numbers: Result<Vec<f64>, PathError>, out: *mut f64, capacity: usize, message: *mut u8, message_size: usize) -> i64 {
    match numbers {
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

fn guarded<T>(work: impl FnOnce() -> Result<T, PathError>) -> Result<T, PathError> {
    // what `work` borrows is only read, so a panic leaves nothing half changed
    catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|panic| {
        let why = panic.downcast_ref::<String>().map(String::as_str).or_else(|| panic.downcast_ref::<&str>().copied());
        Err(PathError(format!("the Rust library panicked: {}", why.unwrap_or("no message"))))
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

/// The robot's 18 numbers; the margin, the speed and acceleration caps and the outline's front, back, left and right; the field's length and width, then each obstacle: how many corners, and x, y
/// for each.
fn read_planner(next: &mut &mut Next) -> Result<PosePlanner, PathError> {
    let robot = read_robot(next)?;
    let config = PlannerConfig {
        margin: next()?,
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

/// How the plan went (clear, smallest clearance, route length, tightenings, then how many corners the route has and x, y
/// for each), then the path: the speed and acceleration caps, the start and end speeds, the curve, its table, the
/// headings, the speeds.
fn write_plan(p: &PosePlan) -> Vec<f64> {
    let mut out = Vec::with_capacity(4096);
    out.extend([p.clear as u8 as f64, p.min_clearance, p.route_length, p.tightenings as f64, p.polygon.len() as f64]);
    out.extend(p.polygon.iter().flatten());
    p.path.write_planned(&mut out);
    out
}
