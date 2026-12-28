//! The editor's path optimiser: shortens a path's planned time by reshaping its curve. The tangents change, direction and scale;
//! with a corridor the free waypoints may also move, keeping their headings. Which waypoints those are, and why, is
//! `editor/app/src/compute/optimiser.ts`'s to say.
//!
//! Nelder-Mead (adaptive coefficients for the dimension) on normalised coordinates, restarted around the best point with a
//! smaller simplex when it stalls. The start simplex's directions come from a seeded generator, so a run is the same every
//! time for a seed and a number of tries.
//!
//! - No try may double back: a tangent more than 100° from its local chord, or a cusp, rules it out (a reversed tangent can
//!   look faster while the robot overshoots and comes back). A tangent that already points backwards starts from its automatic
//!   direction instead.
//! - A try only counts if it plans, its swept outline keeps the margin from every obstacle and the wall, and it has no more
//!   heading warnings or events off the path than the path had.
//! - A path that starts too close is first pushed clear: the search minimises time plus a large weight times the clearance it
//!   lacks. If nothing clear is found, the result says what blocks it and where, and changes nothing.
//! - Places by waypoint keep their waypoint position; those by metres keep the same fraction of the path's length.

use crate::clearance::{Body, Surroundings};
use crate::geometry::PathGeometry;
use crate::heading::HeadingProfile;
use crate::maths::{atan2, cos, hypot, sin};
use crate::profile::{VelocityProfile, DEFAULT_GRID_METERS};
use crate::{Footprint, Path, PathError, PathSpec, Place, Pose, RobotConfig, RotationTarget};
use std::f64::consts::PI;

const DEG: f64 = PI / 180.0;
/// How far a tangent may turn from where it was.
const MAX_TURN: f64 = PI / 3.0;
/// How far a tangent may point from the local chord before it counts as reversed.
const REVERSED: f64 = (100.0 * PI) / 180.0;
/// Weight on the clearance a colliding path lacks, s per m·m.
const SHORTFALL_WEIGHT: f64 = 100.0;
/// Where the clearance is sampled while pushing a path clear, m.
const CLEARANCE_STEP: f64 = 0.05;
/// Where a try that could be the answer is checked, m.
const STATION_METERS: f64 = 0.02;
/// A turn is too sharp when it slows the plan to below this share of the speed without it, by at least this many m/s.
const HEADING_SLOW_SHARE: f64 = 0.75;
const HEADING_SLOW: f64 = 0.3;

/// An event: where it fires, and what it switches the outline to.
#[derive(Clone)]
pub(crate) struct Event {
    pub(crate) at: Place,
    /// Index in [`Problem::outlines`].
    pub(crate) outline: Option<usize>,
}

/// One of the robot's outlines, and how long its mechanism takes to come back in.
pub(crate) struct Outline {
    pub(crate) footprint: Footprint,
    pub(crate) retract_seconds: f64,
}

/// A path to check: the robot and what is around it. The spec and events passed along with it change from try to try.
pub(crate) struct Problem {
    pub(crate) robot: RobotConfig,
    pub(crate) around: Surroundings,
    pub(crate) outlines: Vec<Outline>,
    pub(crate) start_outline: usize,
    /// The gap to keep, m.
    pub(crate) margin: f64,
}

/// The outline in force along a path (`footprints.ts` is the same for the editor's messages): a bigger one counts from the moment
/// its event fires, one being left for its `retract_seconds` after, as the smallest rectangle around both.
struct Timeline<'a> {
    problem: &'a Problem,
    changes: Vec<Change>,
}

struct Change {
    s: f64,
    t: f64,
    from: usize,
    to: usize,
}

impl<'a> Timeline<'a> {
    fn new(problem: &'a Problem, events: &[Event], path: &Path) -> Self {
        let mut placed: Vec<(f64, usize)> =
            events.iter().filter_map(|e| Some((event_s(e, path).max(0.0).min(path.length_meters()), e.outline?))).collect();
        placed.sort_by(|a, b| a.0.total_cmp(&b.0)); // stable: ties fire in order
        let mut current = problem.start_outline;
        let mut changes = Vec::new();
        for (s, to) in placed {
            if to != current {
                changes.push(Change { s, t: path.sample(s).time, from: current, to });
            }
            current = to;
        }
        Self { problem, changes }
    }

    fn at(&self, s: f64, t: f64) -> Footprint {
        let fired = self.changes.iter().take_while(|c| c.s <= s).count();
        let active = if fired == 0 { self.problem.start_outline } else { self.changes[fired - 1].to };
        let mut f = self.problem.outlines[active].footprint;
        for c in &self.changes[..fired] {
            let from = &self.problem.outlines[c.from];
            if c.from != active && t < c.t + from.retract_seconds {
                let g = &from.footprint;
                f = Footprint { front: f.front.max(g.front), back: f.back.max(g.back), left: f.left.max(g.left), right: f.right.max(g.right) };
            }
        }
        f
    }
}

fn event_s(e: &Event, path: &Path) -> f64 {
    match e.at {
        Place::Waypoint(w) => path.geometry().s_at_waypoint(w),
        Place::Meters(m) => m,
    }
}

/// What the closest place on a path is to.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum What {
    Wall,
    Obstacle(usize),
}

/// How far the swept outline falls short of the margin.
#[derive(Clone, Copy)]
pub(crate) struct Shortfall {
    /// Integrated along the path, m·m (0: clear everywhere).
    pub(crate) total: f64,
    /// The least clearance, m (minus the overlap; exact below the margin, a lower bound above it).
    pub(crate) least: f64,
    pub(crate) worst: What,
    /// Where it is, metres along the path, and the robot's centre there.
    pub(crate) s: f64,
    pub(crate) x: f64,
    pub(crate) y: f64,
}

/// What decides whether a try can be the answer.
struct Verdict {
    clearance: f64,
    heading_warnings: usize,
    events_off: usize,
}

impl Problem {
    pub(crate) fn shortfall(&self, path: &Path, events: &[Event]) -> Shortfall {
        let length = path.length_meters();
        let outline = Timeline::new(self, events, path);
        let n = ((length / CLEARANCE_STEP).ceil() as usize).max(1);
        let mut short = Shortfall { total: 0.0, least: f64::INFINITY, worst: What::Wall, s: 0.0, x: 0.0, y: 0.0 };
        for i in 0..=n {
            let s = (length * i as f64) / n as f64;
            let p = path.sample(s);
            let body = Body::new(&Pose { x: p.x, y: p.y, heading: p.heading }, &outline.at(s, p.time));
            let mut here = self.around.wall(&body);
            let mut what = What::Wall;
            for k in 0..self.around.obstacles.len() {
                let gap = self.around.gap(k, &body, self.margin);
                if gap < here {
                    here = gap;
                    what = What::Obstacle(k);
                }
            }
            if here < short.least {
                short = Shortfall { least: here, worst: what, s, x: p.x, y: p.y, ..short };
            }
            if here < self.margin {
                short.total += (self.margin - here) * (length / n as f64);
            }
        }
        short
    }

    /// The direction away from what a shortfall is closest to (the wall: straight in from it).
    pub(crate) fn away(&self, f: &Shortfall) -> [f64; 2] {
        if let What::Obstacle(k) = f.worst {
            let points = self.around.obstacles[k].0.points();
            let n = points.len() as f64;
            let centre = points.iter().fold([0.0, 0.0], |c, p| [c[0] + p[0] / n, c[1] + p[1] / n]);
            let d = hypot(f.x - centre[0], f.y - centre[1]);
            return if d > 1e-9 { [(f.x - centre[0]) / d, (f.y - centre[1]) / d] } else { [0.0, 1.0] };
        }
        let (l, w) = (self.around.length / 2.0, self.around.width / 2.0);
        let walls = [(l - f.x, [-1.0, 0.0]), (f.x + l, [1.0, 0.0]), (w - f.y, [0.0, -1.0]), (f.y + w, [0.0, 1.0])];
        walls.iter().fold(walls[0], |a, b| if b.0 < a.0 { *b } else { a }).1
    }

    /// The checks of `analysis.ts` that decide whether a path may be the answer. `turns`: how many rotation targets were
    /// authored, besides the waypoints' headings.
    fn verdict(&self, path: &Path, events: &[Event], turns: usize) -> Verdict {
        let length = path.length_meters();
        let outline = Timeline::new(self, events, path);
        let n = (((length / STATION_METERS).ceil() as usize) + 1).max(2);
        let still = self.without_turning(path, turns);
        let mut clearance = f64::INFINITY;
        let (mut heading_warnings, mut slowed) = (0, false);
        for i in 0..n {
            let p = path.sample((length * i as f64) / (n - 1) as f64);
            let body = Body::new(&Pose { x: p.x, y: p.y, heading: p.heading }, &outline.at(p.s, p.time));
            clearance = clearance.min(self.around.wall(&body).max(0.0));
            for k in 0..self.around.obstacles.len() {
                clearance = clearance.min(self.around.gap(k, &body, clearance).max(0.0));
            }
            if let Some(still) = &still {
                let free = still.velocity_at(p.s);
                let slow = p.velocity < HEADING_SLOW_SHARE * free && free - p.velocity > HEADING_SLOW;
                heading_warnings += usize::from(slow && !slowed);
                slowed = slow;
            }
        }
        let off = |e: &&Event| matches!(e.at, Place::Meters(m) if m < 0.0 || m > length + 1e-5);
        Verdict { clearance, heading_warnings, events_off: events.iter().filter(off).count() }
    }

    /// The speeds with the first heading held instead of the authored turns, or None when there are none.
    fn without_turning(&self, path: &Path, turns: usize) -> Option<VelocityProfile> {
        let spec = path.spec();
        if turns == 0 && spec.face_point_zones.is_empty() {
            return None;
        }
        let mut targets = spec.rotation_targets[..spec.rotation_targets.len() - turns].to_vec();
        targets.push(RotationTarget { at: Place::Meters(0.0), heading: path.sample(0.0).heading });
        let heading = HeadingProfile::build(path.geometry(), &targets, &[], spec.heading_mode, spec.rests());
        VelocityProfile::build(path.geometry(), &heading, spec, &self.robot, DEFAULT_GRID_METERS).ok()
    }
}

/// Whether waypoint `i`'s given tangent points against the way the path goes there (from the one before to the one after).
fn reversed(spec: &PathSpec, i: usize) -> bool {
    let w = &spec.waypoints;
    if w[i].tangent.is_nan() {
        return false;
    }
    let (a, b) = (&w[i.saturating_sub(1)], &w[(i + 1).min(w.len() - 1)]);
    let d = w[i].tangent - atan2(b.y - a.y, b.x - a.x);
    atan2(sin(d), cos(d)).abs() > REVERSED
}

/// JavaScript's Math.round, which the path files' digits were always rounded with.
fn round(x: f64) -> f64 {
    let down = x.floor();
    if x - down >= 0.5 { down + 1.0 } else { down }
}

/// To the path file's five decimals.
fn round5(x: f64) -> f64 {
    round(x * 100000.0) / 100000.0
}

/// mulberry32.
struct Random(u32);

impl Random {
    /// From 0 up to 1.
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let a = self.0;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4294967296.0
    }
}

pub(crate) struct Options {
    /// How far each free waypoint may move, m.
    pub(crate) corridor: f64,
    /// Also change the tangents' scales, within half to double.
    pub(crate) scales: bool,
    pub(crate) seed: u32,
    /// The waypoints it may move, and those whose tangents it may change.
    pub(crate) free: Vec<usize>,
    pub(crate) turned: Vec<usize>,
}

/// What stopped the result being clear.
#[derive(Clone, Copy)]
pub(crate) enum Blocked {
    By(What),
    Reversal,
}

/// The closest-to-clear try's worst point, and a waypoint there that would help.
pub(crate) struct BlockedAt {
    pub(crate) s: f64,
    pub(crate) at: [f64; 2],
    pub(crate) from_waypoint: usize,
    pub(crate) suggest: [f64; 2],
}

#[derive(Clone)]
struct Try {
    x: Vec<f64>,
    spec: PathSpec,
    events: Vec<Event>,
}

pub(crate) struct Optimiser {
    problem: Problem,
    spec: PathSpec,
    events: Vec<Event>,
    options: Options,
    /// Each waypoint's tangent as planned to begin with, given or automatic.
    base_tangents: Vec<f64>,
    /// Waypoints whose tangent pointed backwards.
    reset: Vec<usize>,
    /// The path starts too close to something, or doubles back: any clear, smooth path beats it.
    clearing: bool,
    repairing: bool,
    cleared: bool,
    before_seconds: f64,
    base_length: f64,
    base: Verdict,
    random: Random,
    evaluations: usize,
    best: Try,
    best_seconds: f64,
    best_clearance: f64,
    /// While clearing, the try closest to clear.
    least: Try,
    least_total: f64,
    least_where: Option<Shortfall>,
    simplex: Vec<(Vec<f64>, f64)>,
    step: f64,
    stalls: usize,
    converged: bool,
}

impl Optimiser {
    pub(crate) fn new(problem: Problem, spec: PathSpec, events: Vec<Event>, mut options: Options) -> Result<Self, PathError> {
        let path = Path::build(spec.clone(), &problem.robot)?;
        let reset: Vec<usize> = (0..spec.waypoints.len()).filter(|&i| reversed(&spec, i)).collect();
        let mut automatic = spec.waypoints.clone();
        for &i in &reset {
            automatic[i].tangent = f64::NAN;
        }
        let curve = PathGeometry::build(&automatic, f64::NAN);
        if curve.is_err() {
            options.turned.clear(); // a turn on the spot: no curve to shape
        }
        let base_tangents = automatic
            .iter()
            .enumerate()
            .map(|(i, w)| match &curve {
                Ok(g) if w.tangent.is_nan() => {
                    let p = g.sample(g.s_at_waypoint(i as f64));
                    atan2(p.tangent_y, p.tangent_x)
                }
                _ => w.tangent,
            })
            .collect();
        let repairing = !reset.is_empty() || !path.geometry().cusps().is_empty();
        let base = problem.verdict(&path, &events, spec.rotation_targets.len());
        let clearing = base.clearance < problem.margin - 1e-9;
        let dims = options.free.len() * 2 + options.turned.len() * if options.scales { 2 } else { 1 };
        let start = Try { x: vec![0.0; dims], spec: spec.clone(), events: events.clone() };
        let before_seconds = path.total_time_seconds();
        let mut o = Self {
            base_tangents,
            reset,
            clearing,
            repairing,
            cleared: false,
            before_seconds,
            base_length: path.length_meters(),
            random: Random(options.seed),
            evaluations: 0,
            best_seconds: if clearing || repairing { f64::INFINITY } else { before_seconds },
            best_clearance: base.clearance,
            least_total: f64::INFINITY,
            least_where: clearing.then(|| problem.shortfall(&path, &events)),
            best: start.clone(),
            least: start,
            simplex: Vec::new(),
            step: 0.5,
            stalls: 0,
            converged: dims == 0,
            base,
            problem,
            spec,
            events,
            options,
        };
        if dims > 0 {
            o.restart();
        }
        Ok(o)
    }

    /// Searches until it has tried `limit` paths or can't get better.
    pub(crate) fn run(&mut self, limit: usize) {
        while !self.converged && self.evaluations < limit {
            self.iterate();
        }
    }

    /// Normalised coordinates as a path, rounded to what the file holds: each free waypoint's offset in the corridor, then each
    /// turned waypoint's turn (and scale). Also the curve it was measured on.
    fn candidate(&self, x: &[f64]) -> Result<(Try, PathGeometry), PathError> {
        let mut spec = self.spec.clone();
        for (j, &i) in self.options.free.iter().enumerate() {
            let (mut u, mut v) = (x[2 * j], x[2 * j + 1]);
            let len = hypot(u, v);
            if len > 1.0 {
                u /= len;
                v /= len;
            }
            let w = &mut spec.waypoints[i];
            w.x = round5(w.x + self.options.corridor * u);
            w.y = round5(w.y + self.options.corridor * v);
        }
        for &i in &self.reset {
            spec.waypoints[i].tangent = f64::NAN;
        }
        let k = if self.options.scales { 2 } else { 1 };
        let at = 2 * self.options.free.len();
        for (j, &i) in self.options.turned.iter().enumerate() {
            let w = &mut spec.waypoints[i];
            let turn = x[at + k * j].clamp(-1.0, 1.0) * MAX_TURN;
            // to 0.01 degrees; an automatic tangent that hasn't turned stays automatic
            if turn.abs() >= 0.005 * DEG {
                let d = round((self.base_tangents[i] + turn) / DEG * 100.0) / 100.0;
                w.tangent = DEG * if d > 180.0 { d - 360.0 } else if d <= -180.0 { d + 360.0 } else { d };
            }
            if self.options.scales {
                w.tangent_scale = round(w.tangent_scale * libm::exp2(x[at + k * j + 1].clamp(-1.0, 1.0)) * 100.0) / 100.0;
            }
        }
        let geometry = PathGeometry::build(&spec.waypoints, f64::NAN)?;
        let ratio = geometry.length_meters() / self.base_length;
        let mut events = self.events.clone();
        for at in spec.rotation_targets.iter_mut().map(|t| &mut t.at).chain(events.iter_mut().map(|e| &mut e.at)) {
            if let Place::Meters(m) = at {
                *m = round5(*m * ratio);
            }
        }
        Ok((Try { x: x.to_vec(), spec, events }, geometry))
    }

    /// A try's score: its planned time, or infinity. While no clear path is known, the time plus the weighted shortfall.
    fn evaluate(&mut self, x: &[f64]) -> f64 {
        self.evaluations += 1;
        let Ok((candidate, geometry)) = self.candidate(x) else { return f64::INFINITY };
        let Ok(path) = Path::build_on(geometry, candidate.spec.clone(), &self.problem.robot) else { return f64::INFINITY };
        let doubles_back = |spec: &PathSpec| (0..spec.waypoints.len()).any(|i| reversed(spec, i));
        if !path.geometry().cusps().is_empty() || doubles_back(&candidate.spec) {
            return f64::INFINITY;
        }
        let time = path.total_time_seconds();
        let clearing = self.clearing && !self.cleared;
        if clearing {
            let short = self.problem.shortfall(&path, &candidate.events);
            if short.total < self.least_total {
                self.least_total = short.total;
                self.least_where = Some(short);
                self.least = candidate.clone();
            }
            if short.total > 0.0 {
                return time + SHORTFALL_WEIGHT * short.total;
            }
        }
        if time < self.best_seconds - 1e-9 {
            let v = self.problem.verdict(&path, &candidate.events, self.spec.rotation_targets.len());
            // clear by the margin is a hard rule, whatever the path started with
            if v.clearance < self.problem.margin - 1e-9
                || v.heading_warnings > self.base.heading_warnings
                || v.events_off > self.base.events_off
            {
                return if clearing { time + SHORTFALL_WEIGHT * 1e-3 } else { f64::INFINITY };
            }
            self.best_seconds = time;
            self.best_clearance = v.clearance;
            self.best = candidate;
            self.cleared = true;
        }
        time
    }

    fn score(&mut self, x: Vec<f64>) -> (Vec<f64>, f64) {
        let value = self.evaluate(&x);
        (x, value)
    }

    /// A fresh simplex around the best clear try, or while none is known the one closest to clear.
    fn restart(&mut self) {
        let around = if self.clearing && !self.cleared { &self.least } else { &self.best }.x.clone();
        self.simplex = vec![self.score(around.clone())];
        for i in 0..around.len() {
            let mut x = around.clone();
            let side = if self.random.next() < 0.5 { -1.0 } else { 1.0 };
            x[i] += side * self.step * (0.75 + 0.5 * self.random.next());
            let scored = self.score(x);
            self.simplex.push(scored);
        }
    }

    /// One Nelder-Mead step, or a restart when the simplex has collapsed.
    fn iterate(&mut self) {
        let n = self.simplex.len() - 1;
        self.simplex.sort_by(|a, b| a.1.total_cmp(&b.1));
        let best = self.simplex[0].0.clone();
        let size = self.simplex[1..].iter().flat_map(|(x, _)| x.iter().zip(&best)).fold(0.0, |m: f64, (a, b)| m.max((a - b).abs()));
        if size < 2e-3 || self.stalls > 20 * n {
            self.step /= 2.0;
            self.stalls = 0;
            if self.step < 0.01 {
                self.converged = true;
            } else {
                self.restart();
            }
            return;
        }
        let dims = n as f64;
        let (gamma, rho, sigma) = (1.0 + 2.0 / dims, 0.75 - 1.0 / (2.0 * dims), 1.0 - 1.0 / dims);
        let mut centroid = vec![0.0; n];
        for (x, _) in &self.simplex[..n] {
            for (c, v) in centroid.iter_mut().zip(x) {
                *c += v / dims;
            }
        }
        let (worst, worst_value) = self.simplex[n].clone();
        let along = |t: f64| -> Vec<f64> { centroid.iter().zip(&worst).map(|(c, w)| c + t * (c - w)).collect() };
        let best_before = self.simplex[0].1;
        let reflected = self.score(along(1.0));
        if reflected.1 < best_before {
            let expanded = self.score(along(gamma));
            self.simplex[n] = if expanded.1 < reflected.1 { expanded } else { reflected };
        } else if reflected.1 < self.simplex[n - 1].1 {
            self.simplex[n] = reflected;
        } else {
            let contracted = self.score(along(if reflected.1 < worst_value { rho } else { -rho }));
            if contracted.1 < reflected.1.min(worst_value) {
                self.simplex[n] = contracted;
            } else {
                for i in 1..=n {
                    let x = self.simplex[i].0.iter().zip(&best).map(|(v, b)| b + sigma * (v - b)).collect();
                    self.simplex[i] = self.score(x);
                }
            }
        }
        let least = self.simplex.iter().fold(f64::INFINITY, |m, s| m.min(s.1));
        self.stalls = if least < best_before - 1e-6 { 0 } else { self.stalls + 1 };
    }

    pub(crate) fn evaluations(&self) -> usize {
        self.evaluations
    }

    pub(crate) fn converged(&self) -> bool {
        self.converged
    }

    pub(crate) fn before_seconds(&self) -> f64 {
        self.before_seconds
    }

    /// The best path found: the one it was given while nothing beats it.
    pub(crate) fn best(&self) -> (&PathSpec, &[Event]) {
        (&self.best.spec, &self.best.events)
    }

    pub(crate) fn best_seconds(&self) -> f64 {
        if self.best_seconds.is_finite() { self.best_seconds } else { self.before_seconds }
    }

    pub(crate) fn best_clearance(&self) -> f64 {
        self.best_clearance
    }

    /// The best path is a new one: a colliding or doubling-back path takes any clear one, even a slower one.
    pub(crate) fn improved(&self) -> bool {
        if self.clearing || self.repairing { self.cleared } else { self.best_seconds < self.before_seconds - 1e-9 }
    }

    /// Why there is no clear path, or None when there is one.
    pub(crate) fn blocked(&self) -> Option<Blocked> {
        match self.least_where {
            _ if self.cleared || !(self.clearing || self.repairing) => None,
            Some(w) => Some(Blocked::By(w.worst)),
            None => Some(Blocked::Reversal),
        }
    }

    pub(crate) fn blocked_at(&self) -> Option<BlockedAt> {
        self.blocked()?;
        let w = self.least_where?;
        let waypoints = &self.least.spec.waypoints;
        let from_waypoint = PathGeometry::build(waypoints, f64::NAN)
            .map_or(0, |g| (0..waypoints.len() - 1).filter(|&i| g.s_at_waypoint(i as f64) <= w.s).last().unwrap_or(0));
        let push = (self.problem.margin - w.least).max(0.0) + 0.1;
        let away = self.problem.away(&w);
        Some(BlockedAt {
            s: w.s,
            at: [round5(w.x), round5(w.y)],
            from_waypoint,
            suggest: [round5(w.x + push * away[0]), round5(w.y + push * away[1])],
        })
    }
}
