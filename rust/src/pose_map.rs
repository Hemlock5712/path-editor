//! Which headings the robot fits at, everywhere on the field, and the routes over it. Built once for a field.
//!
//! The field is a grid; each cell holds the headings (5° apart) at which the outline keeps the margin there. Headings
//! next to each other make one group, and a cell has a node per group. The grid is only looked things up in. Routes go
//! between a few hundred points: round the obstacles' corners, where shortest routes bend, and along the middle of gaps
//! the robot only fits through at some headings. Which of them join in a straight line is worked out once.

use crate::maths::{cos, hypot, sin, wrap};
use crate::pathfinder::{Pathfinder, Point, Pose};
use crate::polygon::ConvexPolygon;
use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::f64::consts::PI;

pub(crate) const CELL: f64 = 0.05;
const PER_METER: f64 = 1.0 / CELL;
/// The grid is at most this far across, metres. Off it (an open floor with no field file) the nearest cell answers, and the
/// finished path is still checked against the real walls.
const LARGEST: f64 = 30.0;
pub(crate) const HEADINGS: usize = 72;
pub(crate) const ALL: u128 = (1 << HEADINGS) - 1;
/// Room the search likes to keep, metres, and what a metre with less costs extra.
pub(crate) const LIKED_ROOM: f64 = 0.15;
const SNUG_COST: f64 = 0.15;
const TIGHT_COST: f64 = 0.3;
/// What a metre costs extra where headings are ruled out, times the share that is: turning there is slow.
const BLOCKED_COST: f64 = 3.0;
/// What a metre inside the margin costs: only worth it to leave or reach a place that is already inside.
const INSIDE_COST: f64 = 20.0;
/// The outline still counts as fitting with this much less than no overlap, metres: ends don't lie on cells.
const TOUCH: f64 = 0.01;
/// Points round a corner are at most this far apart, radians, and those along a gap this many metres.
const CORNER_STEP: f64 = PI / 6.0;
const GAP_STEP: f64 = 0.3;
/// A gap's middle has this much more room than a few cells to either side, metres.
const RIDGE: f64 = 0.04;
/// Ways straight out of a tight place: directions looked in, how far, and how many of the nearest are used.
const EXIT_DIRECTIONS: usize = 24;
const EXIT_REACH: f64 = 2.5;
const EXITS: usize = 3;
/// What a metre costs to a free point there is no straight way to: the place itself doesn't fit.
const FORCED_COST: f64 = 30.0;

struct Node {
    /// Headings that fit without the margin, and those that keep it.
    fits: u128,
    keeps: u128,
    cost: f32,
}

pub(crate) struct PoseMap {
    nx: i32,
    ny: i32,
    origin: Point,
    /// Metres a circle round the robot has to spare at each cell.
    circle: Vec<f32>,
    /// Each cell's first node, then the count.
    first: Vec<u32>,
    nodes: Vec<Node>,
    margin: f64,
    /// Where the robot's middle hits something at any heading: a line through one is never tested further.
    cores: Vec<ConvexPolygon>,
    points: Vec<Place>,
    /// Point i's links (the other point and the cost) run from link_start[i] to link_start[i + 1].
    link_start: Vec<u32>,
    links: Vec<(u32, f32)>,
}

/// A point and the headings it may be passed at.
#[derive(Clone, Copy)]
pub(crate) struct Place {
    pub(crate) at: Point,
    pub(crate) headings: u128,
}

const NONE: u32 = u32::MAX;

/// A way to a place that may not have been checked yet.
type Try = Reverse<(u32, u32, u32, bool)>;

fn neighbours(m: u128) -> u128 {
    ((m << 1) | (m >> (HEADINGS - 1)) | (m >> 1) | (m << (HEADINGS - 1))) & ALL
}

/// The headings in `within` that can be turned to from `m`.
fn spread(m: u128, within: u128) -> u128 {
    if within == ALL {
        return if m == 0 { 0 } else { ALL };
    }
    let mut s = m & within;
    loop {
        let wider = (s | neighbours(s)) & within;
        if wider == s {
            return s;
        }
        s = wider;
    }
}

pub(crate) fn heading_index(h: f64) -> usize {
    (h / (2.0 * PI) * HEADINGS as f64).round().rem_euclid(HEADINGS as f64) as usize
}

pub(crate) fn heading_of(i: usize) -> f64 {
    wrap(i as f64 * 2.0 * PI / HEADINGS as f64)
}

impl PoseMap {
    pub(crate) fn new(f: &Pathfinder) -> Self {
        let (hx, hy) = (f.field.length / 2.0, f.field.width / 2.0);
        let across = |half: f64| (2.0 * half).min(LARGEST);
        let (nx, ny) = ((across(hx) / CELL).ceil() as i32 + 1, (across(hy) / CELL).ceil() as i32 + 1);
        let origin = [-0.5 * (nx - 1) as f64 * CELL, -0.5 * (ny - 1) as f64 * CELL];
        let margin = f.config.margin;
        let fp = &f.config.footprint;
        // a square turned by 90° is itself
        let square = fp.front == fp.back && fp.left == fp.right && fp.front == fp.left;
        let tested = if square { HEADINGS / 4 } else { HEADINGS };
        let mut map = Self { nx, ny, origin, circle: Vec::new(), first: Vec::new(), nodes: Vec::new(), margin, cores: Vec::new(),
            points: Vec::new(), link_start: Vec::new(), links: Vec::new() };
        // less what falls between a line's steps and its cells' centres, and the corners' rounding
        let core = fp.front.min(fp.back).min(fp.left).min(fp.right) - TOUCH - 1.25 * CELL - 0.005;
        if core > 0.0 {
            map.cores = f.field.obstacles.iter().filter_map(|o| o.grow(core, PI / 12.0)).collect();
        }
        for c in 0..(nx * ny) as usize {
            map.first.push(map.nodes.len() as u32);
            let p = map.center(c);
            let circle = f.circle_room(p);
            map.circle.push(circle as f32);
            if circle >= margin {
                let snug = ((LIKED_ROOM - circle) / (LIKED_ROOM - margin).max(1e-9)).clamp(0.0, 1.0);
                map.nodes.push(Node { fits: ALL, keeps: ALL, cost: (1.0 + SNUG_COST * snug) as f32 });
                continue;
            }
            let (mut fits, mut keeps) = (0u128, 0u128);
            let mut room = [0.0; HEADINGS];
            if p[0].abs() < hx && p[1].abs() < hy {
                for h in 0..tested {
                    let c = f.clearance_at(Pose { x: p[0], y: p[1], heading: heading_of(h) });
                    for k in (h..HEADINGS).step_by(tested) {
                        room[k] = c;
                        fits |= u128::from(c >= -TOUCH) << k;
                        keeps |= u128::from(c >= margin) << k;
                    }
                }
            }
            while fits != 0 {
                let group = spread(fits & fits.wrapping_neg(), fits);
                fits &= !group;
                let most = (0..HEADINGS).filter(|h| group >> h & 1 == 1).map(|h| room[h]).fold(0.0, f64::max);
                let tight = ((LIKED_ROOM - most) / LIKED_ROOM).clamp(0.0, 1.0);
                map.nodes.push(Node { fits: group, keeps: keeps & group, cost: (1.0 + SNUG_COST + TIGHT_COST * tight + BLOCKED_COST * (1.0 - keeps.count_ones() as f64 / HEADINGS as f64)) as f32 });
            }
        }
        map.first.push(map.nodes.len() as u32);
        map.find_points(f);
        map.link(f);
        map
    }

    fn find_points(&mut self, f: &Pathfinder) {
        for room in [self.margin, LIKED_ROOM.max(self.margin)] {
            for o in &f.field.obstacles {
                let Some(grown) = o.grow(f.config.footprint.reach() + room + 1e-3, CORNER_STEP) else { continue };
                for &at in grown.points() {
                    if f.circle_room(at) >= self.margin && !self.points.iter().any(|p| near(p.at, at) < CELL) {
                        self.points.push(Place { at, headings: ALL });
                    }
                }
            }
        }
        // the middles of tight gaps, roomiest first
        let mut middles: Vec<usize> = (0..self.circle.len()).filter(|c| (self.circle[*c] as f64) < self.margin && self.is_middle(*c)).collect();
        middles.sort_by(|a, b| self.circle[*b].total_cmp(&self.circle[*a]));
        let corners = self.points.len();
        for c in middles {
            let at = self.center(c);
            for n in self.nodes_of(c) {
                let headings = self.nodes[n].keeps;
                if headings != 0 && !self.points[corners..].iter().any(|p| near(p.at, at) < GAP_STEP && p.headings & headings != 0) {
                    self.points.push(Place { at, headings });
                }
            }
        }
    }

    /// Across the cell in some direction, both sides have less room.
    fn is_middle(&self, c: usize) -> bool {
        let (i, j) = (c as i32 / self.ny, c as i32 % self.ny);
        let room = |i: i32, j: i32| {
            if i < 0 || j < 0 || i >= self.nx || j >= self.ny { f64::NEG_INFINITY } else { self.circle[(i * self.ny + j) as usize] as f64 }
        };
        let here = room(i, j) - RIDGE;
        [(3, 0), (0, 3), (2, 2), (2, -2)].iter().any(|(a, b)| room(i + a, j + b) < here && room(i - a, j - b) < here)
    }

    fn link(&mut self, f: &Pathfinder) {
        let n = self.points.len();
        let mut to: Vec<Vec<(u32, f32)>> = vec![Vec::new(); n];
        for i in 0..n {
            for j in i + 1..n {
                let (a, b) = (self.points[i], self.points[j]);
                // the end inside the margin is for starts and goals, not for passing through
                if let Some(c) = self.straight(f, a.at, a.headings, b.at, b.headings).filter(|c| *c < 0.5 * INSIDE_COST * near(a.at, b.at)) {
                    to[i].push((j as u32, c as f32));
                    to[j].push((i as u32, c as f32));
                }
            }
        }
        for t in to {
            self.link_start.push(self.links.len() as u32);
            self.links.extend(t);
        }
        self.link_start.push(self.links.len() as u32);
    }

    pub(crate) fn size(&self) -> (usize, usize) {
        (self.points.len(), self.links.len() / 2)
    }

    fn center(&self, c: usize) -> Point {
        let c = c as i32;
        [self.origin[0] + (c / self.ny) as f64 * CELL, self.origin[1] + (c % self.ny) as f64 * CELL]
    }

    fn cell(&self, p: Point) -> usize {
        // `as u32` stops at 0 and drops the fraction, so adding a half rounds; `round` is a function call on a PC
        let i = (((p[0] - self.origin[0]) * PER_METER + 0.5) as u32).min(self.nx as u32 - 1);
        let j = (((p[1] - self.origin[1]) * PER_METER + 0.5) as u32).min(self.ny as u32 - 1);
        (i * self.ny as u32 + j) as usize
    }

    fn nodes_of(&self, c: usize) -> std::ops::Range<usize> {
        self.first[c] as usize..self.first[c + 1] as usize
    }

    /// Never more than the room a circle round the robot has at a place, and cheap.
    pub(crate) fn least_room(&self, p: Point) -> f64 {
        let c = self.cell(p);
        self.circle[c] as f64 - near(self.center(c), p)
    }

    /// The headings that keep the margin at a place, else those that fit, else all of them.
    pub(crate) fn headings(&self, f: &Pathfinder, p: Point) -> u128 {
        let c = self.cell(p);
        if self.circle[c] as f64 >= self.margin + CELL || f.circle_room(p) >= self.margin {
            return ALL;
        }
        let (fits, keeps) = self.nodes_of(c).fold((0, 0), |m, n| (m.0 | self.nodes[n].fits, m.1 | self.nodes[n].keeps));
        if keeps != 0 { keeps } else if fits != 0 { fits } else { ALL }
    }

    /// The nearest free points a tight place has a straight way to, and the cost. The nearest free point of all when it
    /// has none.
    fn exits(&self, f: &Pathfinder, p: Place) -> Vec<(Place, f64)> {
        if f.circle_room(p.at) >= self.margin {
            return Vec::new();
        }
        let mut ways: Vec<(f64, Point)> = (0..EXIT_DIRECTIONS)
            .filter_map(|k| {
                let a = k as f64 * 2.0 * PI / EXIT_DIRECTIONS as f64;
                let d = [cos(a), sin(a)];
                let at = |r: f64| [p.at[0] + r * d[0], p.at[1] + r * d[1]];
                (1..(EXIT_REACH / CELL) as usize).map(|i| i as f64 * CELL).find(|r| self.is_open(f, at(*r))).map(|r| (r, at(r)))
            })
            .collect();
        ways.sort_by(|a, b| a.0.total_cmp(&b.0));
        let open = |at: Point| Place { at, headings: ALL };
        let found: Vec<(Place, f64)> =
            ways.iter().filter_map(|w| self.straight(f, p.at, p.headings, w.1, ALL).map(|c| (open(w.1), c))).take(EXITS).collect();
        if !found.is_empty() {
            return found;
        }
        f.snap(p.at).map(|x| (open(x), FORCED_COST * near(x, p.at))).into_iter().collect()
    }

    fn is_open(&self, f: &Pathfinder, p: Point) -> bool {
        let c = self.cell(p);
        let (room, off) = (self.circle[c] as f64, near(self.center(c), p));
        room - off >= self.margin || (room + off >= self.margin && f.circle_room(p) >= self.margin)
    }

    /// The best way from each start to the goal, both ends included, and its cost. One search outward from the goal
    /// (A*). Whether two places really join is only checked when the search would use it.
    pub(crate) fn routes(&self, f: &Pathfinder, starts: &[Place], goal: Place) -> Vec<Option<(f64, Vec<Point>)>> {
        // every place by number: the map's points, the goal, the goal's exits, the starts, the starts' exits
        let map = self.points.len();
        let mut extra = vec![goal];
        let goal_exits = self.exits(f, goal);
        extra.extend(goal_exits.iter().map(|e| e.0));
        let first_start = map + extra.len();
        extra.extend(starts);
        let first_exit = map + extra.len();
        let mut exit_of: Vec<(u32, f64)> = Vec::new();
        for (k, s) in starts.iter().enumerate() {
            for (e, c) in self.exits(f, *s) {
                extra.push(e);
                exit_of.push(((first_start + k) as u32, c));
            }
        }
        let place = |n: u32| if (n as usize) < map { self.points[n as usize] } else { extra[n as usize - map] };
        let all = map + extra.len();
        let (mut cost, mut next, mut done) = (vec![f32::INFINITY; all], vec![NONE; all], vec![false; all]);

        // aim at the circle that holds the starts
        let count = starts.len() as f64;
        let mid = starts.iter().fold([0.0; 2], |m, s| [m[0] + s.at[0] / count, m[1] + s.at[1] / count]);
        let round = starts.iter().fold(0.0, |m: f64, s| m.max(near(s.at, mid)));
        let ahead = |p: Point| (near(p, mid) - round).max(0.0) as f32;

        let mut open: BinaryHeap<Try> = BinaryHeap::with_capacity(1024);
        cost[map] = 0.0;
        open.push(Reverse((0, map as u32, NONE, true)));
        let mut waiting = starts.len();
        // costs are positive, so their bits sort as they do
        while let Some(Reverse((_, n, from, checked))) = open.pop() {
            let i = n as usize;
            if done[i] {
                continue;
            }
            let at = place(n);
            if !checked {
                let b = place(from);
                if let Some(c) = self.straight(f, at.at, at.headings, b.at, b.headings) {
                    let c = cost[from as usize] + c as f32;
                    if c < cost[i] {
                        cost[i] = c;
                        next[i] = from;
                        open.push(Reverse(((c + ahead(at.at)).to_bits(), n, from, true)));
                    }
                }
                continue;
            }
            done[i] = true;
            if i >= first_start && i < first_exit {
                waiting -= 1;
                if waiting == 0 {
                    break;
                }
                continue;
            }
            let so_far = cost[i];
            let mut join = |m: usize, c: f32, checked: bool| {
                let c = so_far + c;
                if !done[m] && c < cost[m] {
                    if checked {
                        cost[m] = c;
                        next[m] = n;
                    }
                    open.push(Reverse(((c + ahead(place(m as u32).at)).to_bits(), m as u32, n, checked)));
                }
            };
            if i >= first_exit {
                let (start, c) = exit_of[i - first_exit];
                join(start as usize, c as f32, true);
                continue;
            }
            if i < map {
                for &(m, c) in &self.links[self.link_start[i] as usize..self.link_start[i + 1] as usize] {
                    join(m as usize, c, true);
                }
            } else {
                for (m, p) in self.points.iter().enumerate() {
                    join(m, near(p.at, at.at) as f32, false);
                }
                if i == map {
                    for (k, e) in goal_exits.iter().enumerate() {
                        join(map + 1 + k, e.1 as f32, true);
                    }
                }
            }
            for m in first_start..all {
                join(m, near(place(m as u32).at, at.at) as f32, false);
            }
        }
        (first_start..first_exit)
            .map(|k| {
                if !cost[k].is_finite() {
                    return None;
                }
                let mut route = vec![place(k as u32).at];
                let mut n = next[k];
                while n != NONE {
                    route.push(place(n).at);
                    n = next[n as usize];
                }
                Some((cost[k] as f64, route))
            })
            .collect()
    }

    /// The headings within a step or two of one, as a set.
    pub(crate) fn around(h: f64) -> u128 {
        let m = 1u128 << heading_index(h);
        let m = m | neighbours(m);
        m | neighbours(m)
    }

    /// The cost of driving straight from a to b, turning on the way from one of the headings `from` to one of `to`;
    /// None when it doesn't fit.
    pub(crate) fn straight(&self, f: &Pathfinder, a: Point, from: u128, b: Point, to: u128) -> Option<f64> {
        if self.cores.iter().any(|o| o.blocks_segment(a, b)) {
            return None;
        }
        let d = hypot(b[0] - a[0], b[1] - a[1]);
        let n = (d / CELL).ceil().max(1.0);
        let mut can = from;
        let mut cost = 0.0;
        let n_steps = n as usize;
        let mut k = 0;
        while k <= n_steps {
            let t = k as f64 / n;
            k += 1;
            let p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
            let c = self.cell(p);
            let spare = self.circle[c] as f64 - LIKED_ROOM - CELL;
            if spare >= 0.0 {
                can = ALL;
                cost += 1.0;
                // the next few steps have room too, however it goes
                let skip = ((spare * n / d.max(1e-9)) as usize).min(n_steps + 1 - k);
                cost += skip as f64;
                k += skip;
                continue;
            }
            // within a cell of its centre, the room can't differ by more than the distance
            let x = self.center(c);
            let near = self.circle[c] as f64;
            let off = hypot(p[0] - x[0], p[1] - x[1]);
            let circle = if near - off >= self.margin || near + off < self.margin { near } else { f.circle_room(p) };
            if circle >= self.margin {
                can = ALL;
                cost += 1.0 + SNUG_COST * ((LIKED_ROOM - circle) / (LIKED_ROOM - self.margin).max(1e-9)).clamp(0.0, 1.0);
                continue;
            }
            let mut best = (0, f64::INFINITY);
            for m in self.nodes_of(c) {
                let node = &self.nodes[m];
                let keeps = spread(can & node.keeps, node.keeps);
                let fits = spread(can & node.fits, node.fits);
                let o = if keeps != 0 { (keeps, node.cost as f64) } else { (fits, INSIDE_COST) };
                if o.0 != 0 && o.1 < best.1 {
                    best = o;
                }
            }
            if best.0 == 0 {
                return None;
            }
            can = best.0;
            cost += best.1;
        }
        (can & to != 0).then_some(cost * d / (n + 1.0))
    }
}

fn near(a: Point, b: Point) -> f64 {
    hypot(a[0] - b[0], a[1] - b[1])
}
