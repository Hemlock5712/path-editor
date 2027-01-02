package frc.team5712.path.follow;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.Angles;
import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.GeometrySample;
import frc.team5712.path.core.HeadingProfile;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathGeometry;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.core.RotationTarget;
import frc.team5712.path.core.VelocityProfile;
import frc.team5712.path.core.Waypoint;
import frc.team5712.path.tools.FixturePaths;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

class PathFollowerTest {
  static final RobotConfig ROBOT = RobotConfig.DEFAULT;
  static final FollowerConfig CFG = FollowerConfig.defaults(ROBOT);
  static final double DT = 0.02;

  /** Everything a closed-loop run produced. */
  record Run(List<Pose> trace, double seconds, boolean finished, double worstCrossTrack, PathFollower follower) {}

  /** Starts at the path's start pose (in {@code frame}) and steps until finished or out of time. */
  static Run run(Path path, PathFollower f, FieldFrame frame, double maxSeconds, Hook hook) {
    PathSample start = path.sample(0);
    Pose startPose = frame.fromRed(new Pose(start.xMeters(), start.yMeters(), start.headingRadians()));
    KinematicPlant plant = new KinematicPlant(startPose, new FieldSpeeds(0, 0, 0));
    f.start(0.0, plant.pose(), plant.velocity(), frame);
    List<Pose> trace = new ArrayList<>();
    double worst = 0;
    double t = 0;
    while (t < maxSeconds && !f.isFinished()) {
      t += DT;
      hook.before(t, plant, f);
      FieldSpeeds cmd = f.step(t, plant.pose(), plant.velocity());
      worst = Math.max(worst, Math.abs(f.crossTrackMeters()));
      plant.step(cmd, DT);
      trace.add(plant.pose());
    }
    return new Run(trace, t, f.isFinished(), worst, f);
  }

  interface Hook {
    void before(double t, KinematicPlant plant, PathFollower f);
  }

  static final Hook NONE = (t, p, f) -> {};

  static Run run(PathSpec spec) {
    Path path = Path.build(spec, ROBOT);
    return run(path, new PathFollower(path, CFG), FieldFrame.RED, 20, NONE);
  }

  // ------------------------------------------------------------------------------ closed loop

  @Test
  void drivesEveryFixturePathAndStopsOnTheGoal() {
    for (var e : FixturePaths.all().entrySet()) {
      PathSpec spec = e.getValue();
      if (spec.endMetersPerSecond() > 0) {
        spec = spec.withEndSpeeds(spec.startMetersPerSecond(), 0.0);
      }
      Path path = Path.build(spec, ROBOT);
      Run r = run(path, new PathFollower(path, CFG), FieldFrame.RED, 20, NONE);
      assertTrue(r.finished(), e.getKey() + " did not finish");
      Pose end = r.trace().get(r.trace().size() - 1);
      PathSample goal = path.sample(path.lengthMeters());
      double miss = Math.hypot(end.xMeters() - goal.xMeters(), end.yMeters() - goal.yMeters());
      assertTrue(miss < CFG.positionToleranceMeters(), e.getKey() + " ends " + miss + " m off");
      assertTrue(Math.abs(Angles.wrap(end.headingRadians() - goal.headingRadians())) < CFG.headingToleranceRadians());
      assertTrue(r.worstCrossTrack() < 0.05, e.getKey() + " strays " + r.worstCrossTrack() + " m");
      // finishing takes the plan plus the settle, not much more
      assertTrue(r.seconds() < path.totalTimeSeconds() + 0.8,
          e.getKey() + " took " + r.seconds() + " s for a " + path.totalTimeSeconds() + " s plan");
    }
  }

  @Test
  void noLatencyStillStartsAndFinishes() {
    // latency 0 used to read the plan where the robot stands, 0 m/s at the start, so it never moved
    FollowerConfig noLead = CFG.toBuilder().latencySeconds(0.0).build();
    for (PathSpec spec : List.of(FixturePaths.straight(), FixturePaths.sCurve())) {
      Path path = Path.build(spec, ROBOT);
      Run r = run(path, new PathFollower(path, noLead), FieldFrame.RED, 20, NONE);
      assertTrue(r.finished(), "did not finish");
      Pose end = r.trace().get(r.trace().size() - 1);
      PathSample goal = path.sample(path.lengthMeters());
      assertTrue(Math.hypot(end.xMeters() - goal.xMeters(), end.yMeters() - goal.yMeters()) < CFG.positionToleranceMeters());
    }
  }

  @Test
  void reportsHowItTracksThePlan() {
    Path path = Path.build(FixturePaths.sCurve(), ROBOT);
    PathFollower follower = new PathFollower(path, CFG);
    assertTrue(Double.isNaN(follower.alongTrackMeters()), "nothing before the start");
    double[] worst = new double[3];
    List<Double> along = new ArrayList<>();
    Run r = run(path, follower, FieldFrame.RED, 20, (t, plant, f) -> {
      if (f.phase() != PathFollower.Phase.TRACKING || Double.isNaN(f.headingErrorRadians())) {
        return; // (before the first step there is nothing to report yet)
      }
      along.add(f.alongTrackMeters());
      worst[0] = Math.max(worst[0], Math.abs(f.headingErrorRadians()));
      worst[1] = Math.max(worst[1], Math.abs(f.measuredMetersPerSecond() - f.plannedMetersPerSecond()));
      worst[2] = Math.max(worst[2], f.plannedMetersPerSecond());
      assertEquals(f.elapsedSeconds(), t, 0.05);
    });
    assertTrue(r.finished());
    assertTrue(along.size() > 50);
    // it keeps the plan's heading and speed closely, and stays within a stride of the plan's schedule
    assertTrue(worst[0] < 0.05, "heading error " + worst[0]);
    assertTrue(worst[1] < 0.8, "speed error " + worst[1]);
    assertTrue(worst[2] <= FixturePaths.sCurve().maxMetersPerSecond() + 1e-9);
    assertTrue(along.stream().allMatch(a -> Math.abs(a) < 0.6), "along-track " + along);
  }

  @Test
  void recoversFromAShove() {
    Path path = Path.build(FixturePaths.sCurve(), ROBOT);
    Run r = run(path, new PathFollower(path, CFG), FieldFrame.RED, 20,
        (t, plant, f) -> {
          if (Math.abs(t - 1.0) < 1e-9) {
            plant.displace(0.0, 0.4); // 40 cm sideways in one loop
          }
        });
    assertTrue(r.finished());
    assertTrue(r.worstCrossTrack() > 0.2, "the shove happened");
    Pose end = r.trace().get(r.trace().size() - 1);
    assertEquals(4.0, end.xMeters(), 0.02);
    assertEquals(1.0, end.yMeters(), 0.02);
  }

  @Test
  void knockedOntoAnotherPartOfThePathItStaysOnItsOwn() {
    Path path = Path.build(FixturePaths.hairpin(), ROBOT);
    // hairpin legs at y = -1 and y = +1: knocked from one to the other, either way, it goes back to its own
    for (double at : new double[] {0.2, 0.8}) {
      double[] before = {Double.NaN};
      double[] jump = {0};
      Run r = run(path, new PathFollower(path, CFG), FieldFrame.RED, 20, (t, plant, f) -> {
        if (Double.isNaN(before[0]) && f.progressMeters() > at * path.lengthMeters()) {
          before[0] = f.progressMeters();
          plant.displace(0.0, at < 0.5 ? 2.0 : -2.0);
        } else if (!Double.isNaN(before[0]) && jump[0] == 0) {
          jump[0] = f.progressMeters() - before[0];
        }
      });
      assertTrue(r.finished());
      assertTrue(Math.abs(jump[0]) < 0.6, "progress jumped " + jump[0] + " m");
    }
  }

  /** Put down a metre off its start, beside where the path comes back to, it still drives the whole path. */
  @Test
  void aStartBesideThePathsEndIsStillTheStart() {
    Path path = Path.build(FixturePaths.hairpin(), ROBOT);
    PathSample s0 = path.sample(0);
    PathFollower f = new PathFollower(path, CFG);
    f.start(0.0, new Pose(s0.xMeters() + 0.2, s0.yMeters() + 1.2, s0.headingRadians()), new FieldSpeeds(0, 0, 0), FieldFrame.RED);
    assertTrue(f.progressMeters() < 1.0, "starts at s = " + f.progressMeters());
  }

  @Test
  void terminalPhaseTakesOverNearTheEnd() {
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    List<PathFollower.Phase> phases = new ArrayList<>();
    run(path, new PathFollower(path, CFG), FieldFrame.RED, 10, (t, p, f) -> phases.add(f.phase()));
    int firstTerminal = phases.indexOf(PathFollower.Phase.TERMINAL);
    assertTrue(firstTerminal > 0);
    assertTrue(phases.subList(firstTerminal, phases.size()).stream().allMatch(p -> p == PathFollower.Phase.TERMINAL));
  }

  @Test
  void aLoopStartsAtItsStartNotItsEnd() {
    List<Waypoint> loop = new ArrayList<>();
    for (int i = 0; i <= 8; i++) {
      double a = i * Math.PI / 4;
      loop.add(Waypoint.at(Math.cos(a) * 1.5, Math.sin(a) * 1.5));
    }
    Path path = Path.build(PathSpec.of(loop).withLimits(3, 5), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    f.start(0, new Pose(1.5, 0, 0), new FieldSpeeds(0, 0, 0), FieldFrame.RED);
    assertTrue(f.progressMeters() < 0.1, "starts at s = " + f.progressMeters());
  }

  @Test
  void noPoseMeansBrakeNotCrash() {
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    f.start(0, new Pose(-1.5, 0, 0), new FieldSpeeds(2, 0, 0), FieldFrame.RED);
    FieldSpeeds out = f.step(0.02, new Pose(Double.NaN, 0, 0), new FieldSpeeds(2, 0, 0));
    assertTrue(out.vxMetersPerSecond() < 2 && out.vxMetersPerSecond() > 0, "brakes within the limits");
  }

  @Test
  void stepBeforeStartIsAnError() {
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    assertThrows(IllegalStateException.class,
        () -> new PathFollower(path, CFG).step(0, new Pose(0, 0, 0), new FieldSpeeds(0, 0, 0)));
  }

  // ------------------------------------------------------------------------------ starting behind the path

  /** It used to creep to the start at 0.3 m/s: 3.3 s for the last metre. */
  @Test
  void aRobotBehindTheStartIsGoingByTheTimeItGetsThere() {
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    PathSample s0 = path.sample(0);
    double calm = 0;
    for (double behind : new double[] {0.0, 0.03, 0.1, 0.5, 1.0}) {
      for (double side : new double[] {0.0, 0.1, -0.3}) {
        KinematicPlant plant = new KinematicPlant(
            new Pose(s0.xMeters() - behind, s0.yMeters() + side, s0.headingRadians()), new FieldSpeeds(0, 0, 0));
        double[] firedAt = {Double.NaN};
        PathFollower f = new PathFollower(path, CFG).addEvent("halfway", 1.5, () -> firedAt[0] = plant.x - s0.xMeters());
        f.start(0.0, plant.pose(), plant.velocity(), FieldFrame.RED);
        double t = 0;
        while (t < 20 && !f.isFinished()) {
          t += DT;
          plant.step(f.step(t, plant.pose(), plant.velocity()), DT);
        }
        calm = calm == 0 ? t : calm;
        assertTrue(f.isFinished() && t < calm + 0.35 + behind / 2.0, behind + " behind took " + t + ", calm " + calm);
        assertEquals(1.5, firedAt[0], 0.1, "the event is where it was drawn");
      }
    }
  }

  // ------------------------------------------------------------------------------ zero path work

  @ParameterizedTest
  @EnumSource(FieldFrame.class)
  void startingDoesNoPathWork(FieldFrame frame) {
    Path path = Path.build(FixturePaths.autoRoute(), ROBOT); // robot init
    PathFollower f = new PathFollower(path, CFG);
    long geometries = PathGeometry.buildCount();
    long profiles = VelocityProfile.buildCount();
    // auto begins: start and run a second of steps, on either alliance
    PathSample s0 = path.sample(0);
    Pose start = frame.fromRed(new Pose(s0.xMeters(), s0.yMeters(), s0.headingRadians()));
    f.start(0.0, start, new FieldSpeeds(0, 0, 0), frame);
    for (int i = 1; i <= 50; i++) {
      f.step(i * DT, start, new FieldSpeeds(0, 0, 0));
    }
    assertEquals(geometries, PathGeometry.buildCount(), "no geometry built");
    assertEquals(profiles, VelocityProfile.buildCount(), "no profile built");
    assertTrue(f.path() == path, "follows the very object built at init");
  }

  // ------------------------------------------------------------------------------ flip

  @ParameterizedTest
  @EnumSource(value = FieldFrame.class, names = {"BLUE_HALF_TURN", "BLUE_MIRROR"})
  void onBlueTheRunIsTheFlippedRedRun(FieldFrame frame) {
    Path path = Path.build(FixturePaths.autoRoute().withEndSpeeds(0, 0), ROBOT);
    Run red = run(path, new PathFollower(path, CFG), FieldFrame.RED, 20, NONE);
    Run blue = run(path, new PathFollower(path, CFG), frame, 20, NONE);
    assertEquals(red.trace().size(), blue.trace().size());
    for (int i = 0; i < red.trace().size(); i++) {
      Pose expected = frame.fromRed(red.trace().get(i));
      Pose got = blue.trace().get(i);
      assertEquals(expected.xMeters(), got.xMeters(), 1e-9);
      assertEquals(expected.yMeters(), got.yMeters(), 1e-9);
      assertEquals(0.0, Angles.wrap(expected.headingRadians() - got.headingRadians()), 1e-9);
    }
  }

  // ------------------------------------------------------------------------------ events

  @Test
  void eventsFireInOrderAsTheyArePassed() {
    Path path = Path.build(FixturePaths.sCurve(), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    List<String> fired = new ArrayList<>();
    List<Double> where = new ArrayList<>();
    f.addEvent("c", 6.0, () -> where.add(f.progressMeters()))
        .addEvent("a", 1.0, () -> where.add(f.progressMeters()))
        .addEventAtWaypoint("b", 1.5, () -> where.add(f.progressMeters()))
        .onEvent(fired::add);
    run(path, f, FieldFrame.RED, 20, NONE);
    assertEquals(List.of("a", "b", "c"), fired);
    // on the loop nearest to passing: within half a loop of travel (4 m/s · 10 ms = 4 cm), either side
    assertEquals(1.0, where.get(0), 0.045, "fired as it passed, at " + where.get(0));
    assertEquals(6.0, where.get(2), 0.045, "fired as it passed, at " + where.get(2));
  }

  @Test
  void pathFileEventsFireWithCodeEvents() {
    PathSpec spec = FixturePaths.sCurve()
        .withEvents(List.of(PathEvent.atMeters("fileLate", 6.0), PathEvent.atWaypoint("fileEarly", 0.5)));
    Path path = Path.build(spec, ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    assertEquals(List.of("fileEarly", "fileLate"), f.eventNames(), "file events are registered, in path order");
    List<String> fired = new ArrayList<>();
    List<Double> where = new ArrayList<>();
    f.addEvent("code", 3.0, () -> {}).onEvent(name -> {
      fired.add(name);
      where.add(f.progressMeters());
    });
    assertEquals(path.geometry().sAtWaypoint(0.5), f.eventMeters()[0], 0.0);
    run(path, f, FieldFrame.BLUE_HALF_TURN, 20, NONE);
    assertEquals(List.of("fileEarly", "code", "fileLate"), fired);
    assertTrue(Math.abs(where.get(0) - path.geometry().sAtWaypoint(0.5)) < 0.2, "fired as it passed: " + where);
    assertEquals(6.0, where.get(2), 0.045, "fired as it passed: " + where);
  }

  /** Plans spin a little under the follower's own limits (540°/s, 720°/s²), as the e2e suite's robot does. */
  static final RobotConfig SPIN_ROBOT = RobotConfig.DEFAULT.withMaxAngularRadPerSec(7.5).withMaxAngularRadPerSecSquared(10.0);

  @Test
  void aStepInStartsOwnLoopPlansForAWholeLoop() {
    // the adapters start and step in the same loop, at the same time: that first command must not be a
    // millisecond's worth of acceleration (it made every path start a loop late)
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    PathSample s0 = path.sample(0);
    Pose p = new Pose(s0.xMeters(), s0.yMeters(), s0.headingRadians());
    FieldSpeeds still = new FieldSpeeds(0, 0, 0);
    PathFollower same = new PathFollower(path, CFG);
    same.start(1.0, p, still, FieldFrame.RED);
    FieldSpeeds first = same.step(1.0, p, still);
    PathFollower next = new PathFollower(path, CFG);
    next.start(1.0, p, still, FieldFrame.RED);
    FieldSpeeds aLoopLater = next.step(1.0 + DT, p, still);
    assertEquals(aLoopLater.vxMetersPerSecond(), first.vxMetersPerSecond(), 1e-12);
    assertTrue(first.vxMetersPerSecond() > 0.05, "moves off the line at once: " + first);
  }

  @Test
  void aTurnOnTheSpotFollowsItsPlanAndItsEventsFireOnTheTurn() {
    PathSpec spec = FixturePaths.pureRotation().withEvents(List.of(PathEvent.atWaypoint("half", 0.5)));
    Path path = Path.build(spec, SPIN_ROBOT);
    PathFollower f = new PathFollower(path, FollowerConfig.defaults(SPIN_ROBOT));
    List<Double> headingAtEvent = new ArrayList<>();
    double[] heading = {0};
    f.onEvent(name -> headingAtEvent.add(heading[0]));
    Run r = run(path, f, FieldFrame.RED, 5, (t, plant, ff) -> heading[0] = plant.pose().headingRadians());
    assertTrue(r.finished());
    assertTrue(r.seconds() < path.totalTimeSeconds() + 0.3, "took " + r.seconds() + " s for a " + path.totalTimeSeconds() + " s plan");
    // halfway through the turn, not all at once at the start (progress used to come from a 1 mm projection)
    assertEquals(45.0, Math.toDegrees(headingAtEvent.get(0)), 8.0);
    for (Pose q : r.trace()) {
      assertTrue(Math.hypot(q.xMeters() - 1.0, q.yMeters() + 0.5) < 0.01, "stays on the spot: " + q);
    }
  }

  @Test
  void aShortHopWithABigTurnIsFollowedAlongItsPlan() {
    // 0.2 m with an 80° turn is inside the terminal radius from the start; it used to be driven by the
    // DriveToPose law alone, at three times the planned speed, while the turn lagged
    Path path = Path.build(FixturePaths.shortHop(), SPIN_ROBOT);
    PathFollower f = new PathFollower(path, FollowerConfig.defaults(SPIN_ROBOT));
    double planPeak = 0;
    for (double s = 0; s <= path.lengthMeters(); s += 0.002) {
      planPeak = Math.max(planPeak, path.sample(s).metersPerSecond());
    }
    Run r = run(path, f, FieldFrame.RED, 5, NONE);
    double peak = 0;
    for (int i = 1; i < r.trace().size(); i++) {
      Pose a = r.trace().get(i - 1);
      Pose b = r.trace().get(i);
      peak = Math.max(peak, Math.hypot(b.xMeters() - a.xMeters(), b.yMeters() - a.yMeters()) / DT);
    }
    assertTrue(r.finished());
    // 1.28x here (it was 3.5x): the last 2° are the DriveToPose law's, which closes the last centimetres
    // a little faster than the plan's crawl. That speed (0.32 m/s) doesn't depend on the plan; the plan
    // turns at 90 % of the robot's spin cap, so its own peak is 0.26 m/s (0.27 when it turned at all of it)
    assertTrue(peak < 1.35 * planPeak, "peak " + peak + " m/s against the plan's " + planPeak);
    assertTrue(r.seconds() < path.totalTimeSeconds() + 0.35, "took " + r.seconds() + " s for a " + path.totalTimeSeconds() + " s plan");
  }

  @Test
  void eventListenersAddUp() {
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    List<String> a = new ArrayList<>();
    List<String> b = new ArrayList<>();
    PathFollower f = new PathFollower(path, CFG).addEvent("x", 1.0, () -> {}).onEvent(a::add).onEvent(b::add);
    run(path, f, FieldFrame.RED, 10, NONE);
    assertEquals(List.of("x"), a);
    assertEquals(List.of("x"), b);
  }

  @Test
  void eventsNotReachedFireOnANormalFinish() {
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    List<String> fired = new ArrayList<>();
    List<PathFollower.Phase> phaseAtFire = new ArrayList<>();
    f.addEvent("at end", path.lengthMeters(), () -> phaseAtFire.add(f.phase())).onEvent(fired::add);
    Run r = run(path, f, FieldFrame.RED, 10, (t, p, ff) -> {
      if (ff.phase() == PathFollower.Phase.TERMINAL) {
        p.displace(0, 0); // the robot stops a few mm short, so it never 'passes' the end
      }
    });
    assertTrue(r.finished());
    assertEquals(List.of("at end"), fired);
  }

  @Test
  void interruptCancelsWhatHasNotFired() {
    Path path = Path.build(FixturePaths.sCurve(), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    List<String> fired = new ArrayList<>();
    f.addEvent("early", 0.5, () -> {}).addEvent("late", 8.0, () -> {}).onEvent(fired::add);
    Run r = run(path, f, FieldFrame.RED, 20, (t, p, ff) -> {
      if (Math.abs(t - 1.0) < 1e-9) {
        ff.cancel();
      }
    });
    assertFalse(r.finished());
    assertEquals(PathFollower.Phase.CANCELLED, f.phase());
    assertEquals(List.of("early"), fired);
    FieldSpeeds after = f.step(5.0, new Pose(0, 0, 0), new FieldSpeeds(0, 0, 0));
    assertEquals(new FieldSpeeds(0, 0, 0), after);
  }

  @Test
  void restartingResetsEvents() {
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    List<String> fired = new ArrayList<>();
    f.addEvent("half", 1.5, () -> {}).onEvent(fired::add);
    run(path, f, FieldFrame.RED, 10, NONE);
    run(path, f, FieldFrame.RED, 10, NONE);
    assertEquals(List.of("half", "half"), fired);
  }

  // ------------------------------------------------------------------------------ rolling end

  @Test
  void rollingEndPassesTheEndAndHandsItsVelocityOn() {
    PathSpec first = PathSpec.of(List.of(Waypoint.at(-2, 0, 0), Waypoint.at(0, 0, 0)))
        .withLimits(4, 6).withEndSpeeds(0, 1.5);
    PathSpec second = PathSpec.of(List.of(Waypoint.at(0, 0, 0), Waypoint.at(2, 1, 0)))
        .withLimits(4, 6).withEndSpeeds(1.5, 0);
    Path a = Path.build(first, ROBOT);
    Path b = Path.build(second, ROBOT);
    PathFollower fa = new PathFollower(a, CFG);
    Run ra = run(a, fa, FieldFrame.RED, 10, NONE);
    assertTrue(ra.finished());
    Pose atEnd = ra.trace().get(ra.trace().size() - 1);
    assertTrue(atEnd.xMeters() >= -0.1, "finished as it passed the end, at x = " + atEnd.xMeters());
    FieldSpeeds handed = fa.endCommand();
    assertEquals(1.5, handed.vxMetersPerSecond(), 0.15);

    PathFollower fb = new PathFollower(b, CFG);
    fb.start(ra.seconds(), atEnd, handed, FieldFrame.RED, handed);
    FieldSpeeds firstOut = fb.step(ra.seconds() + DT, atEnd, handed);
    double jump = Math.hypot(firstOut.vxMetersPerSecond() - handed.vxMetersPerSecond(),
        firstOut.vyMetersPerSecond() - handed.vyMetersPerSecond());
    assertTrue(jump <= PathFollower.limiterBudget(CFG) * DT + 1e-9,
        "no drop at the hand-off: the second path starts from the handed velocity");
    assertTrue(firstOut.vxMetersPerSecond() > 1.0);
  }

  // ------------------------------------------------------------------------------ moving goal

  @Test
  void aMovingGoalReplansTheRestOfThePathWithASmoothJoin() {
    Path path = Path.build(FixturePaths.sCurve(), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    Pose[] goal = {null};
    f.bindGoal(() -> Optional.ofNullable(goal[0]));
    double[] join = new double[4];
    Run r = run(path, f, FieldFrame.RED, 20, (t, plant, ff) -> {
      if (Math.abs(t - 1.0) < 1e-9) {
        PathSample at = path.sample(ff.progressMeters());
        join[0] = at.xMeters();
        join[1] = at.yMeters();
        join[2] = Math.atan2(at.tangentY(), at.tangentX());
        join[3] = at.curvature();
        goal[0] = new Pose(4.3, 1.4, 0.3); // the target moved 50 cm and turned
      }
      if (Math.abs(t - 1.5) < 1e-9) {
        goal[0] = null; // lost sight of it: hold the last estimate
      }
    });
    Path tail = f.activePath();
    assertTrue(tail != path, "the rest of the path was planned again");
    GeometrySample start = tail.geometry().sample(0);
    assertEquals(join[0], start.xMeters(), 1e-9);
    assertEquals(join[1], start.yMeters(), 1e-9);
    assertEquals(0.0, Angles.wrap(join[2] - start.tangentRadians()), 1e-9);
    assertEquals(join[3], start.curvature(), 1e-6);
    assertTrue(r.finished());
    Pose end = r.trace().get(r.trace().size() - 1);
    assertEquals(4.3, end.xMeters(), 0.02);
    assertEquals(1.4, end.yMeters(), 0.02);
    assertEquals(0.3, end.headingRadians(), Math.toRadians(1));
  }

  @Test
  void theFinishWaitsForItsGateAndTheRobotHoldsTheGoal() {
    Path path = Path.build(FixturePaths.sCurve(), ROBOT);
    Run calm = run(path, new PathFollower(path, CFG), FieldFrame.RED, 20, NONE);
    boolean[] ready = {false};
    PathFollower f = new PathFollower(path, CFG).finishWhen(() -> ready[0]);
    double opensAt = calm.seconds() + 1.0;
    Run r = run(path, f, FieldFrame.RED, 20, (t, plant, ff) -> ready[0] = t >= opensAt);
    assertTrue(r.finished());
    assertEquals(opensAt, r.seconds(), 2 * DT, "finished when the gate opened, not before");
    PathSample end = path.sample(path.lengthMeters());
    for (Pose p : r.trace().subList((int) (calm.seconds() / DT), r.trace().size())) {
      assertEquals(0.0, Math.hypot(p.xMeters() - end.xMeters(), p.yMeters() - end.yMeters()), 0.02, "held the goal");
    }
  }

  @Test
  void theLimiterForTeleopKeepsEveryStepInsideTheTractionLimit() {
    OutputLimiter limiter = new OutputLimiter(ROBOT);
    limiter.reset(new FieldSpeeds(0, 0, 0));
    double budget = ROBOT.tractionMetersPerSecondSquared();
    java.util.Random sticks = new java.util.Random(3);
    FieldSpeeds last = new FieldSpeeds(0, 0, 0);
    double fastest = 0.0;
    for (int i = 0; i < 500; i++) { // a driver throwing the sticks about, a new direction every quarter second
      FieldSpeeds wanted = new FieldSpeeds(4.0 * (sticks.nextInt(3) - 1), 4.0 * (sticks.nextInt(3) - 1),
          6.0 * (sticks.nextInt(3) - 1));
      for (int k = 0; k < 12; k++) {
        FieldSpeeds out = limiter.limit(wanted, DT);
        FieldSpeeds acc = limiter.acceleration();
        assertEquals((out.vxMetersPerSecond() - last.vxMetersPerSecond()) / DT, acc.vxMetersPerSecond(), 1e-9);
        double push = Math.hypot(acc.vxMetersPerSecond(), acc.vyMetersPerSecond())
            + ROBOT.spinLeverMeters() * Math.abs(acc.omegaRadPerSec());
        assertTrue(push <= budget + 1e-9, "driving and spinning share the grip: " + push);
        fastest = Math.max(fastest, Math.hypot(out.vxMetersPerSecond(), out.vyMetersPerSecond()));
        last = out;
      }
    }
    assertTrue(fastest > 3.0, "and the robot still gets up to speed: " + fastest);
  }

  /**
   * The feed-forward is the plan's acceleration: on a straight it is the planned speeding up, then nothing at
   * the top speed, then the braking; never more than the limiter's budget; and nothing once the path is done.
   */
  @Test
  void theFeedForwardIsThePlansAcceleration() {
    PathSpec spec = FixturePaths.straight();
    Path path = Path.build(spec, ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    PathSample start = path.sample(0);
    KinematicPlant plant = new KinematicPlant(new Pose(start.xMeters(), start.yMeters(), start.headingRadians()),
        new FieldSpeeds(0, 0, 0));
    f.start(0.0, plant.pose(), plant.velocity(), FieldFrame.RED);
    double planned = path.sample(0.05).metersPerSecondSquared();
    assertTrue(planned > 1.0, "the plan speeds up from rest: " + planned);
    double budget = PathFollower.limiterBudget(CFG);
    double first = Double.NaN;
    double mostBraking = 0.0;
    for (int i = 1; i <= 400 && !f.isFinished(); i++) {
      FieldSpeeds out = f.step(i * DT, plant.pose(), plant.velocity());
      FieldSpeeds acc = f.commandedAcceleration();
      double along = acc.vxMetersPerSecond() * start.tangentX() + acc.vyMetersPerSecond() * start.tangentY();
      if (i == 1) {
        first = along;
      }
      mostBraking = Math.min(mostBraking, along);
      assertTrue(Math.hypot(acc.vxMetersPerSecond(), acc.vyMetersPerSecond()) <= budget + 1e-9);
      plant.step(out, DT);
    }
    assertTrue(f.isFinished());
    PathSample lead = path.sample(path.profile().sAtTime(CFG.latencySeconds()));
    assertEquals(lead.metersPerSecondSquared(), first, 1e-6, "off the line it is the plan's, not the limiter's catch-up");
    assertTrue(mostBraking < -1.0, "and it brakes at the end: " + mostBraking);
    FieldSpeeds done = f.commandedAcceleration();
    assertEquals(0.0, Math.hypot(done.vxMetersPerSecond(), done.vyMetersPerSecond()), 0.0, "nothing once finished");
  }

  /**
   * Holding the goal with a pose that wobbles by a few millimetres (every real pose does): the commands follow
   * the wobble, and a feed-forward made from their differences would push the robot about by a metre per second
   * squared or more. Made from the plan, it asks for next to nothing. (The hold at the goal is narrowed to the
   * deadbands here, or the 1.5 cm default rides out the wobble and there are no commands to compare.)
   */
  @Test
  void theFeedForwardDoesNotKickARobotThatIsStandingOnItsGoal() {
    Path path = Path.build(FixturePaths.straight(), ROBOT);
    PathSample end = path.sample(path.lengthMeters());
    boolean[] hold = {false};
    FollowerConfig noHold = CFG.toBuilder().holdMeters(0.0).holdRadians(0.0).build();
    PathFollower f = new PathFollower(path, noHold).finishWhen(() -> hold[0]); // keep it holding the goal
    Run r = run(path, f, FieldFrame.RED, 6, NONE);
    assertFalse(r.finished());
    assertEquals(PathFollower.Phase.TERMINAL, f.phase());
    java.util.Random wobble = new java.util.Random(9);
    double worstFromPlan = 0.0;
    double worstFromSteps = 0.0;
    FieldSpeeds last = f.endCommand();
    double t = r.seconds();
    for (int i = 0; i < 200; i++) {
      t += DT;
      Pose seen = new Pose(end.xMeters() + 0.004 * wobble.nextGaussian(), end.yMeters() + 0.004 * wobble.nextGaussian(),
          end.headingRadians() + Math.toRadians(0.4) * wobble.nextGaussian());
      FieldSpeeds out = f.step(t, seen, new FieldSpeeds(0, 0, 0));
      FieldSpeeds acc = f.commandedAcceleration();
      worstFromPlan = Math.max(worstFromPlan, Math.hypot(acc.vxMetersPerSecond(), acc.vyMetersPerSecond()));
      worstFromSteps = Math.max(worstFromSteps, Math.hypot(out.vxMetersPerSecond() - last.vxMetersPerSecond(),
          out.vyMetersPerSecond() - last.vyMetersPerSecond()) / DT);
      last = out;
    }
    assertTrue(worstFromSteps > 1.0, "the commands do wobble: " + worstFromSteps + " m/s² between loops");
    assertTrue(worstFromPlan < 0.25 * worstFromSteps && worstFromPlan < 2.0,
        "the feed-forward doesn't follow them: " + worstFromPlan + " m/s² against " + worstFromSteps);
    System.out.println("    standing on the goal with a 4 mm wobble: commands step by up to " + worstFromSteps
        + " m/s², the feed-forward asks for at most " + worstFromPlan);
  }

  /**
   * A robot that feels the feed-forward: its velocity loops pull it to the command with time constant {@code lag}
   * (mass over the loops' gain, N per m/s), and the feed-forward pushes it on top. {@code dv/dt = (u - v)/lag + a}.
   */
  private static final class ForcePlant {
    final double lag;
    double x;
    double y;
    double heading;
    double vx;
    double vy;
    double omega;

    ForcePlant(Pose start, double lag) {
      this.lag = lag;
      x = start.xMeters();
      y = start.yMeters();
      heading = start.headingRadians();
    }

    void step(FieldSpeeds u, FieldSpeeds a) {
      int n = 40;
      double h = DT / n;
      for (int i = 0; i < n; i++) {
        vx += h * ((u.vxMetersPerSecond() - vx) / lag + a.vxMetersPerSecond());
        vy += h * ((u.vyMetersPerSecond() - vy) / lag + a.vyMetersPerSecond());
        omega += h * ((u.omegaRadPerSec() - omega) / lag + a.omegaRadPerSec());
        x += h * vx;
        y += h * vy;
        heading += h * omega;
      }
    }
  }

  /**
   * Stopped dead where the plan is braking, the robot must drive on. The plan's braking is for a robot at the
   * plan's speed: sent to one that is standing still, it holds the robot back against its velocity loops, and where
   * they balance (a command of braking x lag) it never moves again. Tried from every 2 cm of paths that slow down
   * for a corner, to double back and for a turn still to finish at the end, on stiff and soft velocity loops.
   */
  @Test
  void theFeedForwardNeverHoldsAStoppedRobotStill() {
    PathSpec turning = new PathSpec(List.of(Waypoint.at(0, 0, 0), Waypoint.at(2, 0, 0)),
        List.of(RotationTarget.atWaypoint(0.0, 0.0), RotationTarget.atWaypoint(1.0, Math.toRadians(170))), List.of(),
        List.of(), 4.0, 10.0, 0.0, 0.0);
    int runs = 0;
    List<String> stuck = new ArrayList<>();
    for (PathSpec spec : List.of(FixturePaths.sCurve(), FixturePaths.hairpin(), FixturePaths.joeAutoCusp(), turning)) {
      Path path = Path.build(spec, ROBOT);
      for (double lag : new double[] {0.026, 0.055, 0.1}) {
        for (double at = 0.02; at < path.lengthMeters() - 0.02; at += 0.02) {
          PathSample from = path.sample(at);
          ForcePlant plant = new ForcePlant(new Pose(from.xMeters(), from.yMeters(), from.headingRadians()), lag);
          PathFollower f = new PathFollower(path, CFG);
          f.start(0.0, new Pose(plant.x, plant.y, plant.heading), new FieldSpeeds(0, 0, 0), FieldFrame.RED);
          double limit = path.totalTimeSeconds() + 1.5;
          double t = 0.0;
          while (t < limit && !f.isFinished()) {
            t += DT;
            FieldSpeeds u = f.step(t, new Pose(plant.x, plant.y, plant.heading),
                new FieldSpeeds(plant.vx, plant.vy, plant.omega));
            plant.step(u, f.commandedAcceleration());
          }
          runs++;
          if (!f.isFinished()) {
            stuck.add(String.format("%.0f m path, lag %.3f, from %.2f m, now at %.2f m", path.lengthMeters(), lag, at,
                f.progressMeters()));
          }
        }
      }
    }
    assertTrue(stuck.isEmpty(), stuck.size() + " of " + runs + " never got there: " + stuck.stream().limit(8).toList());
  }

  @Test
  void aPathThatDrivesThroughItsGoalFollowsTheGoalAndKeepsGoing() {
    // an intake: the path ends at 2 m/s through a game piece, which is seen 10 cm to the side on the way
    Path path = Path.build(FixturePaths.sCurve().withEndSpeeds(0.0, 2.0), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    PathSample end = path.sample(path.lengthMeters());
    Pose moved = new Pose(end.xMeters() - 0.1 * end.tangentY(), end.yMeters() + 0.1 * end.tangentX(), end.headingRadians());
    Pose[] goal = {null};
    f.bindGoal(() -> Optional.ofNullable(goal[0]));
    double[] closest = {Double.POSITIVE_INFINITY};
    Run r = run(path, f, FieldFrame.RED, 20, (t, plant, ff) -> {
      if (Math.abs(t - 0.6) < 1e-9) {
        goal[0] = moved;
      }
      closest[0] = Math.min(closest[0], Math.hypot(plant.pose().xMeters() - moved.xMeters(), plant.pose().yMeters() - moved.yMeters()));
    });
    assertTrue(r.finished());
    assertTrue(closest[0] < 0.02, "passes " + closest[0] + " m from the moved piece");
    assertTrue(Math.hypot(f.endCommand().vxMetersPerSecond(), f.endCommand().vyMetersPerSecond()) > 1.5, "still going");
  }

  // ------------------------------------------------------------------------------ overrides

  // ------------------------------------------------------------------------------ telemetry

  @Test
  void telemetryDescribesTheRun() {
    Path path = Path.build(FixturePaths.sCurve(), ROBOT);
    PathFollower f = new PathFollower(path, CFG);
    run(path, f, FieldFrame.RED, 1.0, NONE);
    assertTrue(f.progressMeters() > 1.0);
    assertEquals(path.lengthMeters() - f.progressMeters(), f.remainingMeters(), 1e-12);
    Pose ref = f.reference();
    PathSample here = path.sample(f.progressMeters());
    assertEquals(here.xMeters(), ref.xMeters(), 1e-9);
    assertEquals(new Pose(4, 1, 0).xMeters(), f.goal().xMeters(), 1e-6);
    assertEquals(FieldFrame.RED, f.frame());
  }

  @Test
  void headingProfileIsFollowed() {
    PathSpec spec = FixturePaths.sCurve();
    Path path = Path.build(spec, ROBOT);
    HeadingProfile h = path.heading();
    PathFollower f = new PathFollower(path, CFG);
    double[] worst = {0};
    run(path, f, FieldFrame.RED, 20, (t, plant, ff) -> {
      if (ff.phase() == PathFollower.Phase.TRACKING && t > 0.2) {
        double err = Angles.wrap(h.sample(ff.progressMeters()).radians() - plant.heading);
        worst[0] = Math.max(worst[0], Math.abs(err));
      }
    });
    assertTrue(worst[0] < Math.toRadians(5), "worst heading lag " + Math.toDegrees(worst[0]) + " deg");
  }

}
