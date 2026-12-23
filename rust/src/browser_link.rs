//! What a browser needs besides [`crate::robot_link`], whose functions it calls as they are: the path maths, memory for the
//! arrays, and the reason after a panic.
//!
//! For the maths, put the numbers in [`myelin_input`], call [`myelin_curve`], [`myelin_path`] or [`myelin_gaps`], and read what it wrote at
//! [`myelin_output`]. `editor/core/src/rust.ts` is the other half.
//! A panic can't be caught in WebAssembly. It stops the call with a trap, and that copy of the
//! module must not be used again (`editor/core/src/rust.ts` starts another).

use crate::clearance::{write_gaps, Surroundings};
use crate::geometry::PathGeometry;
use crate::optimiser::{Blocked, Event, Optimiser, Options, Outline, Problem, What};
use crate::robot_link::read_robot;
use crate::{
    ConstraintZone, ConvexPolygon, FacePointZone, Footprint, HeadingMode, Path, PathError, PathSpec, Place, Pose, RotationTarget, Waypoint,
};
use std::cell::RefCell;

thread_local! {
    static PANIC: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static WHY: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static INPUT: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
}

/// Room for `count` doubles. Give it back with [`myelin_free`].
#[no_mangle]
pub extern "C" fn myelin_alloc(count: usize) -> *mut f64 {
    Box::into_raw(vec![0.0f64; count].into_boxed_slice()).cast()
}

/// # Safety
/// `numbers` came from [`myelin_alloc`] with the same `count` and isn't used again.
#[no_mangle]
pub unsafe extern "C" fn myelin_free(numbers: *mut f64, count: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(numbers, count)));
}

/// Keeps the message of any panic from now on, for [`myelin_panic`].
#[no_mangle]
pub extern "C" fn myelin_start() {
    std::panic::set_hook(Box::new(|info| {
        PANIC.with(|p| {
            let mut text = info.to_string().into_bytes();
            text.push(0);
            *p.borrow_mut() = text;
        });
    }));
}

/// The last panic's message, UTF-8 ending in a zero, or null.
#[no_mangle]
pub extern "C" fn myelin_panic() -> *const u8 {
    PANIC.with(|p| if p.borrow().is_empty() { std::ptr::null() } else { p.borrow().as_ptr() })
}

/// Where to put the next call's `count` numbers.
#[no_mangle]
pub extern "C" fn myelin_input(count: usize) -> *mut f64 {
    INPUT.with(|i| {
        let mut i = i.borrow_mut();
        i.resize(count, 0.0);
        i.as_mut_ptr()
    })
}

/// What the last call wrote, until the next one.
#[no_mangle]
pub extern "C" fn myelin_output() -> *const f64 {
    OUTPUT.with(|o| o.borrow().as_ptr())
}

/// Why the last call returned 0, UTF-8 ending in a zero.
#[no_mangle]
pub extern "C" fn myelin_why() -> *const u8 {
    WHY.with(|w| w.borrow().as_ptr())
}

/// The curve alone, from how many waypoints and five numbers for each (see [`read_waypoints`]). Returns how many numbers it
/// wrote (`PathGeometry::write`), or 0.
#[no_mangle]
pub extern "C" fn myelin_curve() -> usize {
    answer(|next, out| {
        let waypoints = read_waypoints(next)?;
        if waypoints.iter().any(|w| !w.x.is_finite() || !w.y.is_finite()) {
            return Err(PathError("waypoint position must be finite".into()));
        }
        PathGeometry::build(&waypoints, f64::NAN)?.write(out);
        Ok(())
    })
}

/// A whole path: the robot, the grid spacing, then the path (see [`read_spec`]). Returns how many numbers it wrote
/// (`Path::write_whole`), or 0.
#[no_mangle]
pub extern "C" fn myelin_path() -> usize {
    answer(|next, out| {
        let robot = read_robot(next)?;
        let grid = next()?;
        Path::build_with(read_spec(next)?, &robot, grid, f64::NAN)?.write_whole(out);
        Ok(())
    })
}

/// The robot's gaps (`clearance::write_gaps`), from the field's length and width and what counts as near; how many poses, and
/// x, y, heading, front, back, left and right for each; how many obstacles, and how many corners and x, y for each. Returns
/// how many numbers it wrote, or 0.
#[no_mangle]
pub extern "C" fn myelin_gaps() -> usize {
    answer(|next, out| {
        let (length, width, near) = (next()?, next()?, next()?);
        let robot = read_list(next, |n| {
            let pose = Pose { x: n()?, y: n()?, heading: n()? };
            Ok((pose, Footprint { front: n()?, back: n()?, left: n()?, right: n()? }))
        })?;
        write_gaps(&robot, &Surroundings::new(read_obstacles(next)?, length, width), near, out);
        Ok(())
    })
}

/// How far a path falls short of the margin: a problem (see [`read_problem`]). Writes the total, the least clearance, the
/// obstacle it is from (-1: the wall), metres along the path, x and y.
#[no_mangle]
pub extern "C" fn myelin_shortfall() -> usize {
    answer(|next, out| {
        let (problem, spec, events) = read_problem(next)?;
        let f = problem.shortfall(&Path::build(spec, &problem.robot)?, &events);
        out.extend([f.total, f.least, what_number(f.worst), f.s, f.x, f.y]);
        Ok(())
    })
}

/// Starts an optimiser: a problem, the corridor, 1 to change tangent scales too, the seed, the waypoints it may move, and those
/// it may turn. Writes its address, for [`myelin_optimiser_run`] and [`myelin_optimiser_free`].
#[no_mangle]
pub extern "C" fn myelin_optimiser_new() -> usize {
    answer(|next, out| {
        let (problem, spec, events) = read_problem(next)?;
        let options = Options {
            corridor: next()?,
            scales: next()? != 0.0,
            seed: next()? as u32,
            free: read_list(next, |n| Ok(n()? as usize))?,
            turned: read_list(next, |n| Ok(n()? as usize))?,
        };
        let optimiser = Box::into_raw(Box::new(Optimiser::new(problem, spec, events, options)?));
        out.push(optimiser as usize as f64);
        Ok(())
    })
}

/// Goes on until it has tried `limit` paths in all, then writes how it stands: tries, 1 when it can't get better, the time
/// before, the best time, its clearance, 1 when it is a new path; what blocks it (-3 nothing, -2 the reversal, -1 the wall, or
/// the obstacle) and where (metres, x, y, the waypoint before, a suggested x and y; NaN for nowhere); then the best path's x, y,
/// tangent and scale at each waypoint, and the metres of each rotation target and event (NaN by waypoint).
///
/// # Safety
/// `optimiser` came from [`myelin_optimiser_new`] and hasn't been freed.
#[no_mangle]
pub unsafe extern "C" fn myelin_optimiser_run(optimiser: *mut Optimiser, limit: usize) -> usize {
    let o = &mut *optimiser;
    o.run(limit);
    answer(|_, out| {
        let yes = |b: bool| f64::from(u8::from(b));
        out.extend([o.evaluations() as f64, yes(o.converged()), o.before_seconds(), o.best_seconds(), o.best_clearance(), yes(o.improved())]);
        out.push(match o.blocked() {
            None => -3.0,
            Some(Blocked::Reversal) => -2.0,
            Some(Blocked::By(what)) => what_number(what),
        });
        out.extend(o.blocked_at().map_or([f64::NAN; 6], |b| [b.s, b.at[0], b.at[1], b.from_waypoint as f64, b.suggest[0], b.suggest[1]]));
        let (spec, events) = o.best();
        out.extend(spec.waypoints.iter().flat_map(|w| [w.x, w.y, w.tangent, w.tangent_scale]));
        out.extend(spec.rotation_targets.iter().map(|t| t.at).chain(events.iter().map(|e| e.at)).map(|at| match at {
            Place::Meters(m) => m,
            Place::Waypoint(_) => f64::NAN,
        }));
        Ok(())
    })
}

/// # Safety
/// `optimiser` came from [`myelin_optimiser_new`] and isn't used again.
#[no_mangle]
pub unsafe extern "C" fn myelin_optimiser_free(optimiser: *mut Optimiser) {
    drop(Box::from_raw(optimiser));
}

fn what_number(what: What) -> f64 {
    match what {
        What::Wall => -1.0,
        What::Obstacle(k) => k as f64,
    }
}

type Next<'a> = dyn FnMut() -> Result<f64, PathError> + 'a;

fn answer(work: impl FnOnce(&mut &mut Next, &mut Vec<f64>) -> Result<(), PathError>) -> usize {
    INPUT.with(|input| {
        let input = input.borrow();
        let mut rest = input.iter().copied();
        let mut next = || rest.next().ok_or_else(|| PathError("the numbers end early".into()));
        OUTPUT.with(|out| {
            let mut out = out.borrow_mut();
            out.clear();
            match work(&mut (&mut next as &mut Next), &mut out) {
                Ok(()) => out.len(),
                Err(e) => {
                    WHY.with(|w| *w.borrow_mut() = [e.0.as_bytes(), &[0]].concat());
                    0
                }
            }
        })
    })
}

/// How many, then `one` of them at a time.
fn read_list<T>(next: &mut &mut Next, mut one: impl FnMut(&mut &mut Next) -> Result<T, PathError>) -> Result<Vec<T>, PathError> {
    let count = next()? as usize;
    (0..count).map(|_| one(next)).collect()
}

fn read_place(next: &mut &mut Next) -> Result<Place, PathError> {
    let (waypoint, meters) = (next()?, next()?);
    Ok(if waypoint.is_nan() { Place::Meters(meters) } else { Place::Waypoint(waypoint) })
}

/// How many corners, and x, y for each.
fn read_obstacles(next: &mut &mut Next) -> Result<Vec<ConvexPolygon>, PathError> {
    read_list(next, |n| {
        let points = read_list(n, |n| Ok([n()?, n()?]))?;
        ConvexPolygon::hull(&points).ok_or_else(|| PathError("an obstacle is not a polygon".into()))
    })
}

/// The robot; the path (see [`read_spec`]); its events (waypoint, or NaN and metres; the outline it switches to, or NaN); the
/// robot's outlines (front, back, left, right, seconds to retract) and which one it starts with; the field's length and width;
/// the obstacles; the margin to keep.
fn read_problem(next: &mut &mut Next) -> Result<(Problem, PathSpec, Vec<Event>), PathError> {
    let robot = read_robot(next)?;
    let spec = read_spec(next)?;
    let events = read_list(next, |n| {
        let at = read_place(n)?;
        let outline = n()?;
        Ok(Event { at, outline: (!outline.is_nan()).then_some(outline as usize) })
    })?;
    let outlines = read_list(next, |n| {
        Ok(Outline { footprint: Footprint { front: n()?, back: n()?, left: n()?, right: n()? }, retract_seconds: n()? })
    })?;
    let start_outline = next()? as usize;
    let (length, width) = (next()?, next()?);
    let around = Surroundings::new(read_obstacles(next)?, length, width);
    Ok((Problem { robot, around, outlines, start_outline, margin: next()? }, spec, events))
}

/// x, y, tangent, tangent scale and heading for each (NaN as in [`Waypoint`]).
fn read_waypoints(next: &mut &mut Next) -> Result<Vec<Waypoint>, PathError> {
    read_list(next, |n| Ok(Waypoint { x: n()?, y: n()?, tangent: n()?, tangent_scale: n()?, heading: n()? }))
}

/// The speed and acceleration caps, the start and end speeds, 1 to hold the heading or 0 to face travel; the waypoints; the
/// rotation targets (waypoint, or NaN and metres; heading); the face-point zones; the constraint zones.
fn read_spec(next: &mut &mut Next) -> Result<PathSpec, PathError> {
    let (max_speed, max_accel, start_speed, end_speed) = (next()?, next()?, next()?, next()?);
    let heading_mode = if next()? != 0.0 { HeadingMode::Hold } else { HeadingMode::FaceTravel };
    Ok(PathSpec {
        waypoints: read_waypoints(next)?,
        rotation_targets: read_list(next, |n| {
            Ok(RotationTarget { at: read_place(n)?, heading: n()? })
        })?,
        face_point_zones: read_list(next, |n| {
            Ok(FacePointZone { from_waypoint: n()?, to_waypoint: n()?, x: n()?, y: n()?, blend_meters: n()? })
        })?,
        constraint_zones: read_list(next, |n| {
            Ok(ConstraintZone { from_waypoint: n()?, to_waypoint: n()?, max_speed: n()?, max_accel: n()? })
        })?,
        max_speed,
        max_accel,
        start_speed,
        end_speed,
        heading_mode,
    })
}
