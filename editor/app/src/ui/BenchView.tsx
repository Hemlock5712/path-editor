// The Bench page (read-only): how our planner and follower compare with Choreo, PathPlanner and BLine when
// every library plans to the same limits on the same simulated robot. It reads one snapshot
// (public/bench/matched.json, from bench/matched.py) and tells it in order: the short version, why they differ,
// speed, when something goes wrong, without vision, course by course, and how it was tested.

import type { ReactNode } from "react";
import {
  allFinished,
  andList,
  courseName,
  courseWinners,
  END_TOLERANCE_CM,
  finished,
  METHOD_NOTES,
  name,
  OURS,
  ourWins,
  planTotals,
  SHOWN,
  stats,
  summaries,
  type MatchedData,
  type Summary,
} from "../bench/matchedData.ts";
import { bench } from "../state/bench.ts";
import { useStore } from "../state/store.ts";

const SHOVE = "hit_mid_path";

function s2(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : "–";
}

function cm(v: number): string {
  return Number.isFinite(v) ? (v < 10 ? v.toFixed(1) : v.toFixed(0)) : "–";
}

interface BarRow {
  readonly method: string;
  readonly value: number;
  /** The text at the bar's tip. */
  readonly text: string;
  /** A muted note after the value (a caveat, never the value itself). */
  readonly note?: string;
  readonly tip?: string;
}

/** Horizontal bars, one per method: ours in the accent, the rest one quiet grey, the value at the tip. */
function Bars({ rows, testId, label }: { rows: readonly BarRow[]; testId?: string; label: string }) {
  const max = Math.max(...rows.map((r) => (Number.isFinite(r.value) ? r.value : 0)), 1e-9);
  return (
    <ul className="bars" data-testid={testId} aria-label={label}>
      {rows.map((r) => (
        <li key={r.method} className={OURS.has(r.method) ? "ours" : ""} data-method={r.method} data-tip={r.tip} tabIndex={0}>
          <span className="bar-label">{name(r.method)}</span>
          <span className="bar-track">
            {Number.isFinite(r.value) && <span className="bar" style={{ left: 0, width: `${(r.value / max) * 100}%` }} />}
            <span className="bar-value" style={{ left: Number.isFinite(r.value) ? `calc(${(r.value / max) * 100}% + 6px)` : 0 }}>
              {r.text}
              {r.note && <span className="bar-note"> {r.note}</span>}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Tile({ title, value, detail, testId }: { title: string; value: ReactNode; detail: ReactNode; testId?: string }) {
  return (
    <div className="bench-tile" data-testid={testId}>
      <div className="bench-tile-title">{title}</div>
      <div className="bench-tile-value">{value}</div>
      <div className="bench-tile-detail">{detail}</div>
    </div>
  );
}

function Section({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section className="bench-section" aria-labelledby={`bench-${id}-title`} data-testid={`bench-${id}`}>
      <h2 id={`bench-${id}-title`}>{title}</h2>
      {lead && <p className="bench-lead">{lead}</p>}
      {children}
    </section>
  );
}

function rivals(list: readonly Summary[]): Summary[] {
  return list.filter((s) => !OURS.has(s.method));
}

function byMethod(list: readonly Summary[], m: string): Summary | undefined {
  return list.find((s) => s.method === m);
}

function ShortVersion({ d, rule }: { d: MatchedData; rule: string }) {
  const clean = summaries(d, rule, "truth", "plan");
  const dist = summaries(d, rule, "truth", "disturbed");
  const ours = byMethod(clean, "ours_opt")!;
  const oursDist = byMethod(dist, "ours_opt")!;
  const others = rivals(clean);
  const winsOthers = others.filter((s) => s.wins > 0).sort((a, b) => b.wins - a.wins);
  const distOthers = rivals(dist).filter((s) => Number.isFinite(s.totalTime)).sort((a, b) => a.totalTime - b.totalTime);
  return (
    <div className="bench-tiles">
      <Tile
        testId="bench-tile-finish"
        title="Runs that finish"
        value={
          <>
            {ours.finished} <span className="of">of {ours.runs}</span>
          </>
        }
        detail={others.map((s) => `${name(s.method)} ${s.finished}`).join(" · ")}
      />
      <Tile
        testId="bench-tile-wins"
        title="Courses it finishes first, everyone tuned"
        value={
          <>
            {ourWins(d, rule, "truth", "plan")} <span className="of">of {ours.courses}</span>
          </>
        }
        detail={winsOthers.length ? winsOthers.map((s) => `${name(s.method)} ${s.wins}`).join(" · ") : "No other library wins a course"}
      />
      <Tile
        testId="bench-tile-recover"
        title="Shoved, or on a slippery floor"
        value={
          <>
            {s2(oursDist.totalTime)} <span className="of">s for the two</span>
          </>
        }
        detail={distOthers.map((s) => `${name(s.method)} ${s2(s.totalTime)} s`).join(" · ")}
      />
    </div>
  );
}

/** How each library plans and follows, in words: the reason behind every number below. */
const DESIGNS: readonly { key: string; label: string; plans: string; follows: string; good: string; costs: string }[] = [
  {
    key: "ours",
    label: "Ours",
    plans: "A smooth curve through your waypoints, with the speed along it planned up to the traction limit. The heading turns along the distance.",
    follows: "By position: it looks where the robot really is, reads the plan a moment ahead to cover the drivetrain's lag, and brakes onto the target the way DriveToPose does.",
    good: "Ends on the target every time, even when the robot is heavier, slipperier or slower to respond than the plan assumed. The same follower drives on-the-fly paths round obstacles.",
    costs: "It rides its plan at full traction, so it slips a little more than BLine. It turns while driving fast, so plans that spin are slower than Choreo's.",
  },
  {
    key: "choreo",
    label: "Choreo",
    plans: "A solver picks the line, the speeds and when to turn, all at once.",
    follows: "On a clock: at each moment it drives to where the plan says the robot should be by then, with the plan's wheel forces as feedforward.",
    good: "The fastest plans, most of all when turning: it spins while the robot is slow.",
    costs: "Its documented controller doesn't allow for the drivetrain's lag, so it falls behind the clock and overshoots catching up, and it stops when the clock runs out. A team can add both. Plans are made ahead of time, never on the field.",
  },
  {
    key: "pp_lib",
    label: "PathPlanner",
    plans: "No timed plan: a list of waypoints, each with a speed for its corner.",
    follows: "By position, steering for one waypoint and handing over to the next, with every command held to what the motors and grip allow.",
    good: "Recovers quickly from a shove, and it can plan round obstacles on the robot.",
    costs: "Its limiter works in the robot's own frame, so a robot that is turning swings wide: it strays furthest from its line and slips the most.",
  },
  {
    key: "bline",
    label: "BLine",
    plans: "No timed plan: straight lines between the waypoints. Its editor picks how early to hand over to the next one, and a top speed for each.",
    follows: "By position, toward the current waypoint, with its speed changes rate-limited.",
    good: "The least slip, and it recovers fastest from a shove.",
    costs: "It drives straight legs, so a winding path is where it loses time: it is last on the slalom and the figure eight. It has no pathfinding: it can't find its own way round obstacles.",
  },
];

function Differences() {
  return (
    <Section
      id="differences"
      title="Why they differ"
      lead="Every library plans to the same limits here. What differs is how each one draws the line and how it keeps the robot on it, and that decides who is fast, who ends on the target, and who copes when the real robot isn't what the plan assumed."
    >
      <div className="bench-table-scroll">
        <table className="benchmark bench-compare" data-testid="bench-differences-table">
          <thead>
            <tr>
              <th className="target">Library</th>
              <th>How it plans</th>
              <th>How it follows</th>
              <th>Good at</th>
              <th>What it gives up</th>
            </tr>
          </thead>
          <tbody>
            {DESIGNS.map((r) => (
              <tr key={r.key} className={OURS.has(r.key) ? "ours" : ""}>
                <th className="target">{r.label}</th>
                <td>{r.plans}</td>
                <td>{r.follows}</td>
                <td>{r.good}</td>
                <td>{r.costs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="bench-lead">
        <strong>What ours gives you.</strong> It finishes every run on the target with nothing tuned and nothing added. It follows by
        position, so a robot that lags just takes a little longer, and it reads its plan slightly ahead to cover that lag.
      </p>
      <p className="bench-lead" data-testid="bench-differences-caveats">
        <strong>Where it isn't ahead.</strong> Choreo is level with ours once a team adds the same read-ahead to its controller and holds
        the end pose: it beats our defaults, and ours tuned the same way is within 1 % of it. Choreo's plans are also a little faster,
        mostly on courses that turn while driving. PathPlanner and BLine recover faster from a shove, and BLine slips less.
      </p>
    </Section>
  );
}

function Speed({ d, rule }: { d: MatchedData; rule: string }) {
  const clean = summaries(d, rule, "truth", "plan");
  const plans = planTotals(d, rule);
  const rows: BarRow[] = clean
    .map((s) => {
      const unfinished = s.runs - s.finished;
      const note = s.neverFinished.length === s.courses
        ? "never finished a course"
        : s.neverFinished.length
          ? `no total: never finished the ${andList(s.neverFinished.map((c) => courseName(c).toLowerCase()))}`
          : unfinished
            ? `${unfinished} of ${s.runs} runs never finished`
            : undefined;
      return {
        method: s.method,
        value: s.totalTime,
        text: Number.isFinite(s.totalTime) ? `${s2(s.totalTime)} s` : "",
        note,
        tip: METHOD_NOTES[s.method],
        unfinished,
      };
    })
    // the ones that finished every run first, fastest first; then the rest
    .sort((a, b) => Number(a.unfinished > 0) - Number(b.unfinished > 0) || (Number.isFinite(a.value) ? a.value : Infinity) - (Number.isFinite(b.value) ? b.value : Infinity));
  const planRows: BarRow[] = Object.entries(plans)
    .filter(([m]) => SHOWN.includes(m))
    .map(([m, t]) => ({ method: m, value: t, text: `${s2(t)} s` }))
    .sort((a, b) => a.value - b.value);
  const slipRows: BarRow[] = clean
    .map((s) => ({ method: s.method, value: s.slipSeconds, text: `${s.slipSeconds.toFixed(1)} s`, tip: METHOD_NOTES[s.method] }))
    .sort((a, b) => a.value - b.value);
  const tipRows: BarRow[] = clean
    .map((s) => ({ method: s.method, value: s.tipSeconds, text: `${s.tipSeconds.toFixed(1)} s`, tip: METHOD_NOTES[s.method] }))
    .sort((a, b) => a.value - b.value);
  const choreoPlan = plans.choreo;
  const oursPlan = plans.ours_opt;
  const choreo = byMethod(clean, "choreo");
  return (
    <Section
      id="speed"
      title="Speed"
      lead={`Time to drive all ${d.courses.plan.length} courses and finish on the target (the average of ${d.seeds} runs each, added up). Shorter is better. The ones that finished every run come first.`}
    >
      <Bars rows={rows} testId="bench-speed-bars" label="Total time to finish" />
      <p className="bench-lead">
        <strong>Wheel slip.</strong> At this limit the light wheels slip now and then (the back ones when braking, the front ones when
        speeding up) and the loaded ones push harder to make up for it. The robot still gets there, but a slipping wheel's encoder counts
        distance the robot never drove, so odometry drifts. Less is better.
      </p>
      <Bars rows={slipRows} testId="bench-slip-bars" label="Time wheels spent slipping" />
      <p className="hint">Time wheels spent slipping, added up over the {d.courses.plan.length} courses (two wheels slipping for 1 s counts 2 s).</p>
      <p className="bench-lead">
        <strong>Past the tipping point.</strong> Speeding up or braking harder than about {(9.81 * 0.254 / 0.2).toFixed(1)} m/s² lifts the
        wheels on one edge (the centre of mass is 0.2 m up, the wheels 0.254 m out). The simulated robot can't push harder than that, but
        a follower that keeps asking spends that time on the edge of a wheelie. Less is better.
      </p>
      <Bars rows={tipRows} testId="bench-tip-bars" label="Time past the tipping point" />
      <p className="hint">Time past the tipping point, added up over the {d.courses.plan.length} courses.</p>
      {choreoPlan !== undefined && oursPlan !== undefined && (
        <>
          <p className="bench-lead">
            <strong>Choreo makes the fastest plans.</strong> Before driving, its solver plans the courses in {s2(choreoPlan)} s against our
            optimised {s2(oursPlan)} s ({(((oursPlan - choreoPlan) / choreoPlan) * 100).toFixed(1)} % slower), because it picks its own line
            and heading between the waypoints. ChoreoLib's documented controller loses that lead on the floor: it follows on a clock, so when
            the robot lags it catches up by overshooting, and when the clock runs out it stops wherever it is
            {choreo && choreo.runs > choreo.finished ? ` (${choreo.runs - choreo.finished} of ${choreo.runs} runs never finished)` : ""}.
            Reading the plan ahead and holding the end pose, which a team would add, wins it back.
          </p>
          <Bars rows={planRows} testId="bench-plan-bars" label="Planned time" />
          <p className="hint">Planned time, before driving. PathPlanner and BLine steer toward waypoints as they go and have no plan to time.</p>
        </>
      )}
    </Section>
  );
}

function GoesWrong({ d, rule }: { d: MatchedData; rule: string }) {
  const courses = d.courses.disturbed;
  return (
    <Section
      id="disturbed"
      title="When something goes wrong"
      lead="The S-curve two more ways: shoved sideways for 0.3 s halfway along, and on a floor with 61 % of the grip. Each follower knows exactly where the robot is. Average time to finish."
    >
      <DisturbTable d={d} rule={rule} pose="truth" courses={courses} testId="bench-disturbed-table" showFinished />
    </Section>
  );
}

/** Rows: the disturbances; columns: the methods; each cell how long it took and how many runs finished, or how far off it ended. */
function DisturbTable({
  d,
  rule,
  pose,
  courses,
  testId,
  showFinished = false,
}: {
  d: MatchedData;
  rule: string;
  pose: string;
  courses: readonly string[];
  testId: string;
  showFinished?: boolean;
}) {
  return (
    <div className="bench-table-scroll">
      <table className="benchmark" data-testid={testId}>
        <thead>
          <tr>
            <th className="target" />
            {SHOWN.map((m) => (
              <th key={m} className={OURS.has(m) ? "ours" : ""} data-tip={METHOD_NOTES[m]}>
                {name(m)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {courses.map((c) => {
            // best by the value shown (a tie at that precision is a tie); a time counts only when every run finished
            const values = SHOWN.map((m) => {
              const s = stats(d, rule, pose, c, m);
              if (!s) return Infinity;
              if (showFinished) return s.t_settle !== null && finished(s) === s.n ? Number(s2(s.t_settle)) : Infinity;
              return Number(cm(s.err_end_cm ?? Infinity)) || Infinity;
            });
            const best = Math.min(...values);
            return (
              <tr key={c}>
                <th className="target" data-tip={d.courseLabels[c]}>
                  {courseName(c)}
                </th>
                {SHOWN.map((m, i) => {
                  const s = stats(d, rule, pose, c, m);
                  if (!s) return <td key={m}>–</td>;
                  const done = finished(s);
                  return (
                    <td key={m} className={[OURS.has(m) ? "ours" : "", Number.isFinite(best) && values[i] === best ? "best" : ""].filter(Boolean).join(" ")}>
                      {!showFinished ? `${cm(s.err_end_cm ?? Number.NaN)} cm` : s.t_settle === null ? "–" : `${s2(s.t_settle)} s`}
                      {showFinished && (
                        <span className={`cell-sub ${done < s.n ? "warn" : ""}`}>
                          {done === s.n ? "all finished" : done === 0 ? "none finished" : `${done} of ${s.n} finished`}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function WithoutVision({ d, rule }: { d: MatchedData; rule: string }) {
  const clean = summaries(d, rule, "odom", "plan");
  const rows: BarRow[] = clean
    .map((s) => ({ method: s.method, value: s.endErrorCm, text: `${cm(s.endErrorCm)} cm`, tip: METHOD_NOTES[s.method] }))
    .sort((a, b) => a.value - b.value);
  const shove = SHOWN.map((m) => stats(d, rule, "odom", SHOVE, m)?.err_end_cm).filter((v): v is number => typeof v === "number");
  return (
    <Section
      id="odometry"
      title="Without vision"
      lead="The same courses with only wheel odometry and the gyro to say where the robot is, as on a robot with no camera. Odometry drifts (a 1 % wheel-size error alone is more than 2 cm here), so almost no run finishes within 2 cm for anyone. What matters is how far from the target each one really ends."
    >
      <Bars rows={rows} testId="bench-odom-bars" label="Distance from the target at the end, wheel odometry" />
      <p className="hint">Average distance from the target at the end, over the {d.courses.plan.length} clean courses. Shorter is better.</p>
      <DisturbTable d={d} rule={rule} pose="odom" courses={d.courses.disturbed.filter((c) => c !== SHOVE)} testId="bench-odom-table" />
      {shove.length > 0 && (
        <p className="bench-lead" data-testid="bench-shove-note">
          A shove is the hard case. The robot slides sideways, the wheels don't count the slide, and with plain wheel odometry every
          follower ends {Math.min(...shove).toFixed(0)}–{Math.max(...shove).toFixed(0)} cm off while sure it is on target. Only a
          camera (vision) sees where the robot really is after a slide.
        </p>
      )}
    </Section>
  );
}

function CourseByCourse({ d, rule }: { d: MatchedData; rule: string }) {
  return (
    <Section id="courses" title="Course by course" lead="Average time to finish, in seconds, with the wheel slip and, with wheel odometry only, how far off it ended. Bold: the fastest among those that finished every run (both, when they tie to the hundredth).">
      <div className="bench-table-scroll">
        <table className="benchmark" data-testid="bench-course-table">
          <thead>
            <tr>
              <th className="target">Course</th>
              {SHOWN.map((m) => (
                <th key={m} className={OURS.has(m) ? "ours" : ""} data-tip={METHOD_NOTES[m]}>
                  {name(m)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.courses.plan.map((c) => {
              const win = courseWinners(d, rule, "truth", c);
              return (
                <tr key={c}>
                  <th className="target" data-tip={d.courseLabels[c]}>
                    {courseName(c)}
                  </th>
                  {SHOWN.map((m) => {
                    const s = stats(d, rule, "truth", c, m);
                    if (!s) return <td key={m}>–</td>;
                    const done = finished(s);
                    const cls = [OURS.has(m) ? "ours" : "", win.includes(m) ? "best" : ""].filter(Boolean).join(" ");
                    const tip = `${done} of ${s.n} runs finished; ended ${cm(s.err_end_cm ?? Number.NaN)} cm from the target on average`;
                    const odo = stats(d, rule, "odom", c, m)?.err_end_cm;
                    return (
                      <td key={m} className={cls} data-tip={tip}>
                        {s.t_settle === null ? <span className="cell-warn">never finished</span> : `${s2(s.t_settle)}`}
                        {s.t_settle !== null && !allFinished(s) && (
                          <span className="cell-sub warn">
                            {done < s.n
                              ? `${done} of ${s.n} finished`
                              : (s.err_end_cm ?? Infinity) > END_TOLERANCE_CM
                                ? `ends ${cm(s.err_end_cm ?? Number.NaN)} cm off`
                                : `misses a waypoint by ${cm(s.wp_miss_cm ?? Number.NaN)} cm`}
                          </span>
                        )}
                        <span className="cell-sub">
                          slip {((s.wheel_slip_ms ?? Number.NaN) / 1000).toFixed(1)} s{(s.tip_ms ?? 0) >= 50 ? ` · tipping ${((s.tip_ms ?? 0) / 1000).toFixed(2)} s` : ""}
                          {typeof odo === "number" ? ` · odometry ${cm(odo)} cm` : ""}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint">Hover a course for what it is, and a cell for how many runs finished and how close they ended.</p>
    </Section>
  );
}

function HowTested({ d, rule }: { d: MatchedData; rule: string }) {
  const r = d.rules[rule]!;
  return (
    <details className="bench-section bench-how" data-testid="bench-how">
      <summary>
        <h2>How we tested</h2>
      </summary>
      <ul>
        <li>
          <strong>The robot</strong> is a simulated swerve drive at 500 Hz with tyres that grip and slip: 60 kg, Kraken X60 motors, SDS
          Spike Grip tread (grip 1.5), a 240 A current limit, modules 0.254 m from the centre and the centre of mass 0.2 m up, so weight
          shifts onto the wheels it accelerates away from. Every library is given these numbers.
        </li>
        <li>
          <strong>The same limits for everyone.</strong> Each planner may accelerate and corner up to {r.traction.toFixed(2)} m/s² (the
          traction limit, see below), at up to 4.5 m/s, just under the motors' 4.57 m/s free speed. Ours and Choreo take that from
          their robot settings, PathPlanner from its wheel grip and BLine from its acceleration cap. PathPlanner and Choreo (tuned) finish sooner
          planned below the limit, at 90 % and 80 %, so they are run there.
        </li>
        <li>
          <strong>The followers' settings.</strong> Ours (defaults) has nothing tuned for this robot: a new robot should work without a
          sweep. Every "tuned" entry uses the settings a sweep picked as its best: the fastest that finishes every run on target and
          through every waypoint. Choreo and PathPlanner send wheel forces as well as velocities; ours sends velocities only here. BLine
          drives the handoffs and top speeds its own editor's Generate button picks, with no handoff wider than 0.5 m.
        </li>
        <li data-testid="bench-lead-note">
          <strong>Read-ahead.</strong> A drivetrain answers a command a little late, so a follower does better reading its plan a moment
          ahead. Ours does that itself. ChoreoLib leaves it to the team's controller, so Choreo is shown without it and with it.
        </li>
        <li data-testid="bench-pathplanner-note">
          <strong>PathPlanner</strong> is its own Java robot library, from the new-path branch: there is no 2027 release yet, and the
          release may change it. <strong>BLine</strong> is its own too, 2027.0.0-beta.3.
        </li>
        <li data-testid="bench-waypoint-note">
          <strong>Through every waypoint.</strong> A clean finish also passes within 10 cm of every waypoint you drew: they are where
          the robot must go, past an obstacle or through a gap. Followers that steer toward waypoints (PathPlanner, BLine) can be tuned to
          go faster by turning for the next waypoint early, which cuts 20 to 45 cm inside the corners; that doesn't count.
        </li>
        <li data-testid="bench-hold-note">
          <strong>Final hold.</strong> Choreo's follower runs on a clock: when the trajectory's time is up the command ends, wherever the
          robot is. "Choreo (as shipped)" is that. The tuned entries of Choreo, PathPlanner and BLine keep pushing toward the end pose until the
          robot is within 2 cm and 0.5° and stopped, as many teams add. Ours brakes onto the target by itself, so it needs no hold.
        </li>
        <li>
          <strong>Finishing</strong> means {d.settleRule}. Every course is driven {d.seeds} times with small random differences in the
          robot.
        </li>
        <li>
          <strong>Traction.</strong> The limit is 95 % of grip or tipping, whichever comes first: {r.traction.toFixed(2)} m/s², the
          same for every planner (our library's own default is 90 %). The loaded wheels push harder than the light
          ones, so a follower has to cope with some slip. Past about {(9.81 * 0.254 / 0.2).toFixed(1)} m/s² the robot would start to
          tip, and the simulated one can't push harder than that.
        </li>
        <li>
          <strong>Optimised</strong> is the editor's Optimise path: it reshapes the curves between the waypoints you drew, which stay put.
        </li>
        <li>
          The numbers come from <code>bench/matched.py</code> in the repository (summary in <code>bench/RESULTS.md</code>).
        </li>
      </ul>
    </details>
  );
}

export function BenchView() {
  const s = useStore(bench, (b) => b);
  const d = s.data;
  // the snapshot was run under two traction rules; the robot uses tip or grip (AccelerationLimiter's)
  const rule = d ? (d.rules.tipOrGrip ? "tipOrGrip" : Object.keys(d.rules)[0]!) : "tipOrGrip";
  return (
    <main className="bench-page" aria-label="Bench comparison (read-only)">
      <div className="bench-doc">
        <header className="bench-hero">
          <h1>Path followers, head to head</h1>
          <p className="bench-lead">
            Ours against Choreo, PathPlanner and BLine, driving the same autos on the same simulated robot. Every library plans to the same
            limits, so the differences come from how each one plans and follows.
          </p>
          {s.loadingSnapshot && <p className="stats">Loading the results…</p>}
          {s.error && (
            <p className="check error" role="alert">
              {s.error}
            </p>
          )}
          {d && (
            <div className="bench-controls-row">
              <p className="hint">
                Up to {d.rules[rule]!.traction.toFixed(2)} m/s² of acceleration and cornering. {d.courses.plan.length} courses, {d.seeds} runs
                each. A run <em>finishes</em> when the robot stops within 2 cm and 1° of the target and stays there.
              </p>
            </div>
          )}
        </header>
        {d && (
          <>
            <ShortVersion d={d} rule={rule} />
            <Differences />
            <Speed d={d} rule={rule} />
            <GoesWrong d={d} rule={rule} />
            <WithoutVision d={d} rule={rule} />
            <CourseByCourse d={d} rule={rule} />
            <HowTested d={d} rule={rule} />
          </>
        )}
        {!d && !s.loadingSnapshot && !s.error && <p className="stats">No results yet.</p>}
        <p className="hint bench-foot">Tolerances: a clean finish also ends within {END_TOLERANCE_CM} cm of the target.</p>
      </div>
    </main>
  );
}
