//! What a browser needs besides [`crate::robot_link`], whose functions it calls as they are: the path maths, memory for the
//! arrays, and the reason after a panic.
//!
//! For the maths, put the numbers in [`myelin_input`], call [`myelin_curve`], [`myelin_path`] or [`myelin_gaps`], and read what it wrote at
//! [`myelin_output`]. `editor/core/src/rust.ts` is the other half.
//! A panic can't be caught in WebAssembly. It stops the call with a trap, and that copy of the
//! module must not be used again (`editor/core/src/rust.ts` starts another).

use crate::clearance::write_gaps;
use crate::geometry::PathGeometry;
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
        let obstacles = read_list(next, |n| {
            let points = read_list(n, |n| Ok([n()?, n()?]))?;
            ConvexPolygon::hull(&points).ok_or_else(|| PathError("an obstacle is not a polygon".into()))
        })?;
        write_gaps(&robot, &obstacles, length, width, near, out);
        Ok(())
    })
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
            let (waypoint, meters) = (n()?, n()?);
            let at = if waypoint.is_nan() { Place::Meters(meters) } else { Place::Waypoint(waypoint) };
            Ok(RotationTarget { at, heading: n()? })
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
