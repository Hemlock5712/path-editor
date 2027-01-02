package frc.team5712.path.follow;

import frc.team5712.path.core.Angles;
import frc.team5712.path.core.FieldFrame;
import frc.team5712.path.core.FieldSpeeds;
import frc.team5712.path.core.Path;
import frc.team5712.path.core.PathEvent;
import frc.team5712.path.core.PathGeometry;
import frc.team5712.path.core.PathSample;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Pose;
import frc.team5712.path.core.Projection;
import frc.team5712.path.core.RobotConfig;
import frc.team5712.path.core.RotationTarget;
import frc.team5712.path.core.VelocityProfile;
import frc.team5712.path.core.Waypoint;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * One controller from path to pose. Knows nothing about WPILib or the command framework: call
 * {@link #start} when the path begins, {@link #step} every loop, and stop when {@link #isFinished}.
 *
 * <h2>Each loop (in the red frame)</h2>
 *
 * <ol>
 *   <li><b>Frame.</b> The measured pose and velocity go into the red frame ({@link FieldFrame}); the
 *       output comes back. The path is never rebuilt or copied for blue.
 *   <li><b>Progress</b> {@code s}: the closest point within ±{@code WINDOW_METERS} of the last one. Further
 *       off than that (a shove), it carries on along the path for as long as it gets closer.
 *   <li><b>Along the path:</b> the plan is read where it will be one latency later, at
 *       {@code s⁺ = s(t(s) + τ)}, which also gets the robot off a standing start. The speed is
 *       {@code min(profile(s⁺), sqrt(v_end² + 2·a·(d − v·τ)))}: DriveToPose's brake on the distance
 *       left {@code d}. It points along the tangent at {@code s⁺}, which turns the command into a
 *       curve early by {@code v²κτ}: the curvature feed-forward.
 *   <li><b>Across the path:</b> P on the cross-track error, pushing along the normal.
 *   <li><b>Heading:</b> {@code v·dθ/ds} at {@code s⁺} as feed-forward, plus P on the planned heading
 *       at {@code s}.
 *   <li><b>Near the end</b> (less than {@code finishRadiusMeters} to go), the reference becomes the
 *       goal pose and DriveToPose's law drives straight to it. Both laws brake on the same distance
 *       with the same deceleration, so the hand-over has no seam.
 *   <li><b>Limiter:</b> every output goes through one {@link OutputLimiter} that shares the grip
 *       budget between translation and spin.
 * </ol>
 *
 * <p>Finished: within the position and heading tolerances and measured slower than the settled
 * speed, held for the debounce time. A path whose end speed is above zero (a rolling end) never stops:
 * it is finished once the robot passes the end, and {@link #endCommand} is the velocity to hand to the
 * next follower.
 *
 * <p>Build followers and their paths in robot init. {@link #start} does no path work: no building,
 * no flipping, no copying of the path.
 */
public final class PathFollower {
  /** What the follower is doing. */
  public enum Phase {
    IDLE,
    TRACKING,
    TERMINAL,
    FINISHED,
    CANCELLED
  }

  /** The robot loop period assumed for a step that comes at the same time as the one before (or start()). */
  private static final double NOMINAL_LOOP_SECONDS = 0.02;

  /** Progress is searched for within this of the last; further off than this (a shove), on from there while it gets closer. */
  static final double WINDOW_METERS = 0.5;

  /**
   * The DriveToPose finish takes over ({@link FollowerConfig#finishRadiusMeters} from the end) once the plan has
   * no more than this left to turn (a short hop with a big turn follows its plan longer).
   */
  static final double TERMINAL_TURN_RADIANS = Math.toRadians(2.0);

  /** The finish asks for no speed this close to the goal, and no spin this close to its heading. */
  static final double STOP_DEADBAND_METERS = 0.003;
  static final double HEADING_DEADBAND_RADIANS = Math.toRadians(0.3);

  /** Progress faster than this (m/s) is a jump (a shove, a re-projection), not motion. */
  private static final double MAX_PROGRESS_RATE = 8.0;

  private final Path path; // as built
  private Path active; // the path being followed: the built one, or its end re-planned to a moved goal
  private final FollowerConfig cfg;
  private final OutputLimiter limiter;
  private final boolean rollingEnd;
  private final double endSpeed;
  private final Pose baseGoal; // red frame
  /** A turn on the spot (two waypoints at one place): progress comes from the heading, not position. */
  private final boolean pureRotation;

  // Events: names, positions along the built path and along the one being followed, and what has fired
  private final List<String> eventNames = new ArrayList<>();
  private final List<Runnable> eventActions = new ArrayList<>();
  private double[] eventBaseS = new double[0];
  private double[] eventS = new double[0];
  private boolean[] eventFired = new boolean[0];
  private final List<Consumer<String>> eventListeners = new ArrayList<>();

  // Moving goal
  private Supplier<Optional<Pose>> goalSupplier;
  private Pose seenGoal; // the supplier's last estimate (red frame); null until the first one

  private BooleanSupplier finishGate; // null: finish as soon as the robot has settled on the goal

  // Per-run state
  private FieldFrame frame = FieldFrame.RED;
  private Pose goal; // red frame
  private Phase phase = Phase.IDLE;
  private double s;
  private double lastS; // progress at the previous step, for its rate
  private double lastTime;
  private double startTime;
  private double headingError = Double.NaN;
  private double measuredSpeed = Double.NaN;
  private double measuredOmega = Double.NaN;
  private double settledSince = Double.NaN;
  // Stopped on the goal: left alone until the error passes the hold (FollowerConfig.holdMeters). Correcting every
  // millimetre of pose noise turns the swerve modules a new way each loop, and a module still turning pushes the
  // robot off again: in CTRE's swerve sim that grew into a ±4° heading swing that never settled
  private boolean holdingPosition;
  private boolean holdingHeading;
  private Pose heldGoal; // the goal when the hold was taken: a moving goal that leaves it ends the hold
  private double crossTrack;
  private double refX;
  private double refY;
  private double refHeading;
  // the acceleration the plan calls for this loop (red frame), for the feed-forward: set by each law
  private double planAx;
  private double planAy;
  private double planAlpha;

  /** A follower for a path built in robot init. Cheap: nothing about the path is copied. */
  public PathFollower(Path path, FollowerConfig config) {
    this.path = path;
    this.active = path;
    this.cfg = config;
    this.limiter = new OutputLimiter(config.robot(), limiterBudget(config), config.maxAlphaRadPerSecSquared());
    this.endSpeed = path.spec().endMetersPerSecond();
    this.rollingEnd = endSpeed > 0.0;
    PathSample end = path.sample(path.lengthMeters());
    this.baseGoal = new Pose(end.xMeters(), end.yMeters(), end.headingRadians());
    this.goal = baseGoal;
    this.pureRotation = path.lengthMeters() <= 1.5 * Path.PURE_ROTATION_METERS;
    for (PathEvent e : path.spec().events()) {
      addEvent(e.name(), e.sMeters(path.geometry()), () -> {});
    }
  }

  // ------------------------------------------------------------------------------ set-up (robot init)

  /**
   * Runs {@code action} when the robot passes {@code sMeters} along the path. The path file's own
   * events are already registered (with no action; {@link #onEvent} sees their names), so this is for
   * events that only exist in code.
   */
  public PathFollower addEvent(String name, double sMeters, Runnable action) {
    eventNames.add(name);
    eventActions.add(action);
    int n = eventNames.size();
    double[] base = Arrays.copyOf(eventBaseS, n);
    base[n - 1] = Math.max(0.0, Math.min(path.lengthMeters(), sMeters));
    // keep events sorted by position (stable), so they fire in order
    for (int i = n - 1; i > 0 && base[i - 1] > base[i]; i--) {
      double t = base[i - 1];
      base[i - 1] = base[i];
      base[i] = t;
      eventNames.add(i - 1, eventNames.remove(i));
      eventActions.add(i - 1, eventActions.remove(i));
    }
    eventBaseS = base;
    eventS = base.clone();
    eventFired = new boolean[n];
    return this;
  }

  /** The same, at a waypoint-relative position (1.5 = halfway along the arc from waypoint 1 to 2). */
  public PathFollower addEventAtWaypoint(String name, double waypoint, Runnable action) {
    return addEvent(name, path.geometry().sAtWaypoint(waypoint), action);
  }

  /**
   * Adds a listener called with each event's name as it fires (after its own action), e.g. to start a
   * command. Listeners add up: the follow commands register theirs, and robot code can add more.
   */
  public PathFollower onEvent(Consumer<String> listener) {
    eventListeners.add(listener);
    return this;
  }

  /**
   * Binds the end of the path to a moving goal (red or blue frame, whichever the robot's pose is in). When it
   * moves more than 2 cm or 2°, the rest of the path is planned again, from the robot's progress to the goal,
   * joining smoothly; the DriveToPose finish drives to it. An empty value keeps the last goal. (An on-the-fly
   * path also plans again round the obstacles when its goal moves far: {@code OnTheFly}.)
   */
  public PathFollower bindGoal(Supplier<Optional<Pose>> goal) {
    this.goalSupplier = goal;
    return this;
  }

  /**
   * Holds the finish until {@code ready} is true: the robot still drives to the goal and stops on it, and keeps
   * holding it, but the path isn't finished before then. For a goal that starts as a guess, e.g. the field
   * map's spot until the cameras have locked on to the tag ({@code tracker::hasLock}). A path with a rolling
   * end ignores it (it hands over at its line). Give the command a timeout in case it never comes true.
   */
  public PathFollower finishWhen(BooleanSupplier ready) {
    this.finishGate = ready;
    return this;
  }

  // ------------------------------------------------------------------------------ running

  /** Starts from the measured velocity. */
  public void start(double timeSeconds, Pose measuredPose, FieldSpeeds measuredVelocity, FieldFrame frame) {
    start(timeSeconds, measuredPose, measuredVelocity, frame, measuredVelocity);
  }

  /**
   * Starts with the limiter's command set to {@code handedCommand} (the previous follower's
   * {@link #endCommand} on a rolling chain). On the path's start it does no path work; behind it, see {@link #startBehind}.
   */
  public void start(
      double timeSeconds, Pose measuredPose, FieldSpeeds measuredVelocity, FieldFrame frame,
      FieldSpeeds handedCommand) {
    this.frame = frame;
    this.active = path;
    this.goal = baseGoal;
    this.seenGoal = null;
    FieldSpeeds cmd = frame.toRed(handedCommand);
    limiter.reset(cmd.vxMetersPerSecond(), cmd.vyMetersPerSecond(), cmd.omegaRadPerSec());
    Pose p = frame.toRed(measuredPose);
    s = 0.0; // near the start first (a loop that ends where it began must not start at the end)
    updateProgress(p);
    startBehind(p, cmd);
    lastS = s;
    lastTime = timeSeconds;
    startTime = timeSeconds;
    headingError = Double.NaN;
    measuredSpeed = Double.NaN;
    measuredOmega = Double.NaN;
    settledSince = Double.NaN;
    holdingPosition = false;
    holdingHeading = false;
    heldGoal = null;
    planAx = 0.0;
    planAy = 0.0;
    planAlpha = 0.0;
    phase = Phase.TRACKING;
    System.arraycopy(eventBaseS, 0, eventS, 0, eventS.length);
    Arrays.fill(eventFired, false);
  }

  /** One loop: measured pose and field velocity in, field speeds out (both in the robot's frame). */
  public FieldSpeeds step(double timeSeconds, Pose measuredPose, FieldSpeeds measuredVelocity) {
    if (phase == Phase.IDLE) {
      throw new IllegalStateException("step() before start()");
    }
    if (phase == Phase.FINISHED || phase == Phase.CANCELLED) {
      return rollingEnd && phase == Phase.FINISHED ? endCommand() : new FieldSpeeds(0.0, 0.0, 0.0);
    }
    // The first step usually comes in the same loop as start(), at the same time: plan for a whole loop
    // then, or the limiter allows only a millisecond's acceleration and the robot starts a loop late
    double dt = timeSeconds > lastTime ? Math.max(0.001, Math.min(0.1, timeSeconds - lastTime)) : NOMINAL_LOOP_SECONDS;
    lastTime = timeSeconds;
    Pose pose = frame.toRed(measuredPose);
    FieldSpeeds vel = frame.toRed(measuredVelocity);
    if (!(Double.isFinite(pose.xMeters()) && Double.isFinite(pose.yMeters())
        && Double.isFinite(pose.headingRadians()))) {
      limiter.limit(0.0, 0.0, 0.0, dt); // no pose: brake within the limits
      planAx = 0.0;
      planAy = 0.0;
      planAlpha = 0.0;
      return output();
    }

    measuredSpeed = Math.hypot(vel.vxMetersPerSecond(), vel.vyMetersPerSecond());
    measuredOmega = vel.omegaRadPerSec();
    pollGoal(pose);
    updateProgress(pose);
    double remaining = active.lengthMeters() - s;
    if (phase == Phase.TRACKING && readyToFinish(remaining)) {
      phase = Phase.TERMINAL;
    }
    FieldSpeeds want;
    if (phase == Phase.TERMINAL) {
      want = driveToGoal(pose, vel);
    } else if (pureRotation && active == path) {
      want = turnOnTheSpot(pose);
    } else {
      want = followPath(pose, vel, remaining, timeSeconds);
    }
    headingError = Angles.wrap(refHeading - pose.headingRadians());

    limiter.limit(want.vxMetersPerSecond(), want.vyMetersPerSecond(), want.omegaRadPerSec(), dt);

    // Events fire on the loop nearest to passing them: the progress made per loop says how far the
    // robot gets before the next one, and an event less than half of that ahead fires now. Firing on
    // the first loop past it would be late by up to a loop of travel (8 cm at 4 m/s and 50 Hz).
    double progress = s;
    double rate = Math.max(0.0, Math.min(MAX_PROGRESS_RATE, (progress - lastS) / dt));
    lastS = progress;
    double lead = 0.5 * rate * dt; // half the travel to the next loop
    fireEventsUpTo(progress + lead);
    if (phase == Phase.TERMINAL && arrived(pose)) {
      fireEventsUpTo(active.lengthMeters()); // an event at the end fires when the robot gets there, not after it settles
    }
    checkFinished(timeSeconds, pose, vel, remaining, lead);
    return output();
  }

  /** On the goal within the finish tolerances (not yet settled). */
  private boolean arrived(Pose pose) {
    return Math.hypot(refX - pose.xMeters(), refY - pose.yMeters()) < cfg.positionToleranceMeters()
        && Math.abs(Angles.wrap(goal.headingRadians() - pose.headingRadians())) < cfg.headingToleranceRadians();
  }

  /** Interrupted: stops tracking and cancels the events that haven't fired. */
  public void cancel() {
    if (phase == Phase.TRACKING || phase == Phase.TERMINAL) {
      phase = Phase.CANCELLED;
    }
  }

  public boolean isFinished() {
    return phase == Phase.FINISHED;
  }

  /** The last command, in the robot's frame: on a rolling end, the velocity to hand on. */
  public FieldSpeeds endCommand() {
    return output();
  }

  /**
   * The acceleration the plan calls for now, field-relative like the command: m/s² along x and y and rad/s² of
   * spin (the same record as a velocity, one derivative up). Send it to the drivetrain as feed-forward (mass
   * times this, shared between the wheels: {@link WheelForces}) next to the velocity, so the wheels' velocity
   * loops only have the error left to correct.
   *
   * <p>It comes from the plan, not from the commands: along the path it is the planned speeding up or slowing
   * down and the turn's {@code v²κ}; at the finish it is the stopping law's braking. It is not the difference
   * between one command and the next. That difference carries every wobble of the measured pose (the
   * corrections across the path and the last centimetres' ease-in follow the pose), and a feed-forward made
   * from it kicks the robot about when it should be standing still. Corrections are left to the velocity
   * loops. It never exceeds the limiter's budget, and is zero once the path has finished.
   *
   * <p>The plan's speed is read by position, {@code U(s)}, so the acceleration that follows it is
   * {@code dU/dt = U'(s)·ds/dt}: the plan's own {@code U'·U} only for a robot moving at the plan's speed. A
   * slower one is asked for that share of the braking and of {@code v²κ}, and a stopped one for none. Sent in full
   * it would hold a stopped robot still, wherever the wheels' pull to the command only equals it.
   */
  public FieldSpeeds commandedAcceleration() {
    if (phase != Phase.TRACKING && phase != Phase.TERMINAL) {
      return new FieldSpeeds(0.0, 0.0, 0.0);
    }
    double ax = planAx;
    double ay = planAy;
    double alpha = Math.max(-cfg.maxAlphaRadPerSecSquared(), Math.min(cfg.maxAlphaRadPerSecSquared(), planAlpha));
    double total = OutputLimiter.gripNeeded(Math.hypot(ax, ay), cfg.robot().spinLeverMeters() * Math.abs(alpha));
    double budget = limiterBudget(cfg);
    if (total > budget) {
      double k = budget / total;
      ax *= k;
      ay *= k;
      alpha *= k;
    }
    return frame.fromRed(new FieldSpeeds(ax, ay, alpha));
  }

  private FieldSpeeds output() {
    return frame.fromRed(new FieldSpeeds(limiter.vx(), limiter.vy(), limiter.omega()));
  }

  // ------------------------------------------------------------------------------ the three laws

  /**
   * The DriveToPose finish takes over once the robot is within {@link FollowerConfig#finishRadiusMeters} of a stopping end
   * and the plan has no more than {@link #TERMINAL_TURN_RADIANS} left to turn, and not while the path still has
   * to double back.
   */
  private boolean readyToFinish(double remaining) {
    double turnLeft = active.sample(active.lengthMeters()).headingRadians() - active.heading().sample(s).radians();
    return !rollingEnd && remaining < cfg.finishRadiusMeters() && Math.abs(Angles.wrap(turnLeft)) <= TERMINAL_TURN_RADIANS
        && Double.isNaN(active.geometry().nextCusp(s));
  }

  /**
   * Along the path: the plan read one latency ahead (s⁺), braked by DriveToPose's law on the distance left,
   * pointed along the tangent at s⁺ (which turns early by v²κτ: the curvature feed-forward); P across the
   * path; the planned turn rate at s⁺ plus P on the planned heading at s.
   */
  private FieldSpeeds followPath(Pose pose, FieldSpeeds vel, double remaining, double timeSeconds) {
    VelocityProfile profile = active.profile();
    double lead = readAheadSeconds();
    if (active.spec().startMetersPerSecond() > 0.0) {
      // A rolling start: the last path's command led into its own end, not into this path's speeding up,
      // so the lead builds up over ROLLING_LEAD_SECONDS instead of in one loop (a jump of a·τ that the
      // limiter would take at full grip, slipping the wheels at the hand-over)
      lead *= Math.min(1.0, (timeSeconds - startTime) / ROLLING_LEAD_SECONDS);
    }
    double sAhead = profile.sAtTime(profile.timeAt(s) + lead);
    double cusp = active.geometry().nextCusp(s);
    if (sAhead > cusp - CUSP_EDGE_METERS) {
      // the plan stops at a cusp and comes back: read ahead no further than the stop, on this side of it
      sAhead = Math.max(s, cusp - CUSP_EDGE_METERS);
    }
    PathSample here = active.sample(s);
    PathSample ahead = active.sample(sAhead);
    double brake = StoppingLaw.brake(remaining, limiter.speed(), cfg.brakeDecel(), cfg.latencySeconds(), endSpeed);
    double speed = Math.min(ahead.metersPerSecond(), brake);
    // Across: P along the normal at s (left of travel is positive)
    double nx = -here.tangentY();
    double ny = here.tangentX();
    crossTrack = (pose.xMeters() - here.xMeters()) * nx + (pose.yMeters() - here.yMeters()) * ny;
    double sideways = -cfg.crossTrackKp() * crossTrack;
    double headingError = Angles.wrap(here.headingRadians() - pose.headingRadians());
    double omega = speed * ahead.headingRadiansPerMeter() + cfg.headingKp() * headingError;
    refX = here.xMeters();
    refY = here.yMeters();
    refHeading = here.headingRadians();
    // What the plan calls for (the feed-forward): its speeding up or slowing down along the path, or the
    // stopping law's braking once that governs, and v²κ toward the inside of the turn. Both are for a robot at
    // the plan's speed, so one going slower owes only its share of them (StoppingLaw.share); speeding up is owed
    // in full, as it is what brings a slow robot back to the plan
    double planSpeed = Math.min(here.metersPerSecond(), StoppingLaw.brake(remaining, 0.0, cfg.brakeDecel(), 0.0, endSpeed));
    double share = StoppingLaw.share(planSpeed,
        vel.vxMetersPerSecond() * here.tangentX() + vel.vyMetersPerSecond() * here.tangentY());
    double along = ahead.metersPerSecond() <= brake ? ahead.metersPerSecondSquared() : -cfg.brakeDecel();
    if (along < 0.0) {
      along *= share;
    }
    double inward = share * speed * speed * ahead.curvature();
    planAx = along * ahead.tangentX() - inward * ahead.tangentY();
    planAy = along * ahead.tangentY() + inward * ahead.tangentX();
    planAlpha = plannedSpinAcceleration(profile, here, ahead, speed);
    return new FieldSpeeds(speed * ahead.tangentX() + sideways * nx, speed * ahead.tangentY() + sideways * ny,
        clampSpin(omega));
  }

  /**
   * The plan's spin acceleration: how much its turn rate changes from here to the point read ahead, per second.
   * Slowing the turn is owed by a robot that is turning: one turning slower than the plan owes its share.
   */
  private double plannedSpinAcceleration(VelocityProfile profile, PathSample here, PathSample ahead, double speedAhead) {
    double seconds = profile.timeAt(ahead.s()) - profile.timeAt(here.s());
    if (!(seconds > 1e-3)) {
      return 0.0;
    }
    double spinHere = here.metersPerSecond() * here.headingRadiansPerMeter();
    double spinAhead = speedAhead * ahead.headingRadiansPerMeter();
    double alpha = (spinAhead - spinHere) / seconds;
    return alpha * spinHere < 0.0
        ? alpha * StoppingLaw.share(Math.abs(spinHere), Math.signum(spinHere) * measuredOmega) : alpha;
  }

  /**
   * A turn on the spot: spin as the plan does (its speed along the 1 mm segment carries the spin), and hold the
   * point. Braking on the distance left, as a path does, would brake on a fraction of a millimetre that the
   * pose noise alone exceeds, and stall the turn.
   */
  private FieldSpeeds turnOnTheSpot(Pose pose) {
    VelocityProfile profile = active.profile();
    PathSample ahead = active.sample(profile.sAtTime(profile.timeAt(s) + readAheadSeconds()));
    double headingError = Angles.wrap(active.heading().sample(s).radians() - pose.headingRadians());
    double omega = ahead.metersPerSecond() * ahead.headingRadiansPerMeter() + cfg.headingKp() * headingError;
    crossTrack = Math.hypot(goal.xMeters() - pose.xMeters(), goal.yMeters() - pose.yMeters());
    refX = goal.xMeters();
    refY = goal.yMeters();
    refHeading = active.heading().sample(s).radians();
    planAx = 0.0;
    planAy = 0.0;
    planAlpha = plannedSpinAcceleration(profile, active.sample(s), ahead, ahead.metersPerSecond());
    return new FieldSpeeds(cfg.crossTrackKp() * (goal.xMeters() - pose.xMeters()),
        cfg.crossTrackKp() * (goal.yMeters() - pose.yMeters()), clampSpin(omega));
  }

  /** The finish: DriveToPose's stopping law straight at the goal, and the same law for heading. */
  private FieldSpeeds driveToGoal(Pose pose, FieldSpeeds vel) {
    double ex = goal.xMeters() - pose.xMeters();
    double ey = goal.yMeters() - pose.yMeters();
    double d = Math.sqrt(ex * ex + ey * ey);
    double headingError = Angles.wrap(goal.headingRadians() - pose.headingRadians());
    double positionHold = cfg.holdWidthMeters();
    double headingHold = cfg.holdWidthRadians();
    if (heldGoal != null && (Math.hypot(goal.xMeters() - heldGoal.xMeters(), goal.yMeters() - heldGoal.yMeters())
        >= STOP_DEADBAND_METERS
        || Math.abs(Angles.wrap(goal.headingRadians() - heldGoal.headingRadians())) >= HEADING_DEADBAND_RADIANS)) {
      // the goal has moved (a camera's estimate firming up, a target creeping): the hold was on the old one
      holdingPosition = false;
      holdingHeading = false;
    }
    holdingPosition = d < STOP_DEADBAND_METERS || (holdingPosition && d < positionHold);
    holdingHeading = Math.abs(headingError) < HEADING_DEADBAND_RADIANS
        || (holdingHeading && Math.abs(headingError) < headingHold);
    if (!holdingPosition && !holdingHeading) {
      heldGoal = null;
    } else if (heldGoal == null) {
      heldGoal = goal;
    }
    double speed = StoppingLaw.speed(d, limiter.speed(), cfg.brakeDecel(), cfg.latencySeconds(),
        active.spec().maxMetersPerSecond(), cfg.easeInPerSecond(), holdingPosition ? positionHold : STOP_DEADBAND_METERS);
    double omega = StoppingLaw.spin(headingError, limiter.omega(), cfg.maxAlphaRadPerSecSquared(),
        cfg.latencySeconds(), cfg.maxOmegaRadPerSec(), cfg.headingEaseInPerSecond(),
        holdingHeading ? headingHold : HEADING_DEADBAND_RADIANS);
    crossTrack = 0.0;
    refX = goal.xMeters();
    refY = goal.yMeters();
    refHeading = goal.headingRadians();
    // What the stopping law calls for (the feed-forward): slowing down along the line to the goal, for the speed
    // the robot is really closing at. The command alone would hold a stopped robot still on soft velocity loops
    double slowing = StoppingLaw.slowing(speed, limiter.speed(), cfg.brakeDecel(), cfg.easeInPerSecond(),
        active.spec().maxMetersPerSecond());
    double closing = d > 1e-6 ? (vel.vxMetersPerSecond() * ex + vel.vyMetersPerSecond() * ey) / d : 0.0;
    slowing = Math.min(slowing, cfg.easeInPerSecond() * Math.max(0.0, closing));
    planAx = d > 1e-6 ? -ex / d * slowing : 0.0;
    planAy = d > 1e-6 ? -ey / d * slowing : 0.0;
    double spinSlowing = StoppingLaw.slowing(Math.abs(omega), Math.abs(limiter.omega()), cfg.maxAlphaRadPerSecSquared(),
        cfg.headingEaseInPerSecond(), cfg.maxOmegaRadPerSec());
    spinSlowing = Math.min(spinSlowing,
        cfg.headingEaseInPerSecond() * Math.max(0.0, Math.signum(headingError) * measuredOmega));
    planAlpha = -Math.signum(headingError) * spinSlowing;
    return new FieldSpeeds(d > 1e-6 ? ex / d * speed : 0.0, d > 1e-6 ? ey / d * speed : 0.0, omega);
  }

  private double clampSpin(double omega) {
    return Math.max(-cfg.maxOmegaRadPerSec(), Math.min(cfg.maxOmegaRadPerSec(), omega));
  }

  // ------------------------------------------------------------------------------ pieces

  /**
   * The output limiter's budget, m/s²: the robot's traction limit without its 10 % margin (the plan keeps
   * the margin, so feedback has that room).
   */
  static double limiterBudget(FollowerConfig cfg) {
    return cfg.robot().tractionMetersPerSecondSquared() / cfg.robot().tractionShare();
  }

  /**
   * How far ahead (plan time) the reference is read: the latency, but at least one loop. At rest the plan's
   * speed where the robot stands is zero, so with no lead at all the robot would never start.
   */
  private double readAheadSeconds() {
    return Math.max(cfg.latencySeconds(), NOMINAL_LOOP_SECONDS);
  }

  /** Further behind the path's start than this, the robot gets a run-up to it. */
  private static final double BEHIND_METERS = 0.02;

  /**
   * Put down behind the path's start (or short of it, after the path before), the robot is going by the time it gets
   * there: the same path is planned with the start speed it can reach on the way. As drawn it starts from rest, and
   * the robot would creep up to it at the speed of the plan's first few centimetres.
   */
  private void startBehind(Pose pose, FieldSpeeds velocity) {
    PathSample start = path.sample(0.0);
    double behind = (start.xMeters() - pose.xMeters()) * start.tangentX() + (start.yMeters() - pose.yMeters()) * start.tangentY();
    if (pureRotation || s > 1e-6 || !(behind > BEHIND_METERS)) {
      return;
    }
    PathSpec spec = path.spec();
    double along = Math.max(0.0, velocity.vxMetersPerSecond() * start.tangentX() + velocity.vyMetersPerSecond() * start.tangentY());
    double accel = Math.min(cfg.brakeDecel(), spec.maxMetersPerSecondSquared());
    double speed = Math.min(spec.maxMetersPerSecond(), Math.sqrt(along * along + 2.0 * accel * behind));
    active = Path.build(spec.withEndSpeeds(Math.max(start.metersPerSecond(), speed), endSpeed), cfg.robot());
  }

  private void updateProgress(Pose pose) {
    if (pureRotation && active == path) {
      s = turnProgress(pose.headingRadians());
      return;
    }
    var geometry = active.geometry();
    if (geometry.hasCusps()) {
      updateProgressAroundCusps(pose, geometry);
      return;
    }
    s = nearestAlong(pose, geometry, 0.0, geometry.lengthMeters());
  }

  /**
   * The closest point, followed along the path from the last one for as long as it gets closer. It never looks at the
   * path as a whole: where two parts of a path run side by side, a robot knocked onto the other part would carry on from
   * there, and skip or repeat what is between.
   */
  private double nearestAlong(Pose pose, PathGeometry geometry, double lo, double hi) {
    double at = s;
    double distance = Double.POSITIVE_INFINITY;
    while (true) {
      Projection near = geometry.projectWithin(pose.xMeters(), pose.yMeters(),
          Math.max(lo, at - WINDOW_METERS), Math.min(hi, at + WINDOW_METERS));
      if (!(near.distanceMeters() < distance - 1e-3)) {
        return at;
      }
      at = near.s();
      distance = near.distanceMeters();
      if (distance <= WINDOW_METERS) {
        return at; // on the path, or near it: the next loop carries on from here
      }
    }
  }

  /** After a rolling start, the read-ahead grows to the full latency over this long. */
  static final double ROLLING_LEAD_SECONDS = 0.3;

  /** Progress reads no closer to a cusp than this (its tangent is undefined), and steps past it by as much. */
  static final double CUSP_EDGE_METERS = 1e-3;

  /**
   * Progress on a path that doubles back. Around a cusp the two sides lie on top of each other, so the
   * search stays on the robot's side of it: between the last cusp passed and the next one. The robot then
   * crosses when it gets within the position tolerance of the cusp (the plan has stopped there), and
   * progress carries on from the far side.
   */
  private void updateProgressAroundCusps(Pose pose, PathGeometry geometry) {
    double next = geometry.nextCusp(s);
    double prev = geometry.previousCusp(s);
    double lo = Double.isNaN(prev) ? 0.0 : prev + CUSP_EDGE_METERS;
    double hi = Double.isNaN(next) ? geometry.lengthMeters() : next - CUSP_EDGE_METERS;
    s = nearestAlong(pose, geometry, lo, hi);
    if (!Double.isNaN(next) && next - s <= cfg.positionToleranceMeters()) {
      s = Math.min(geometry.lengthMeters(), next + CUSP_EDGE_METERS);
    }
  }

  /**
   * A turn on the spot is 1 mm long, so where the robot is says nothing about how far through the turn
   * it is: progress is where the planned heading reaches the measured one, never going back. That keeps
   * events, the speed read-ahead and the hand-over to the terminal law on the turn's own schedule.
   */
  private double turnProgress(double heading) {
    var profile = active.heading();
    double length = active.lengthMeters();
    int steps = 64;
    double prevS = s;
    double prevErr = Angles.wrap(profile.sample(s).radians() - heading);
    double best = s;
    double bestErr = Math.abs(prevErr);
    for (int i = 1; i <= steps; i++) {
      double si = s + (length - s) * i / steps;
      double err = Angles.wrap(profile.sample(si).radians() - heading);
      if (Math.signum(err) != Math.signum(prevErr) && prevErr != 0.0) {
        // the planned heading passes the measured one in [prevS, si]: bisect
        double lo = prevS;
        double hi = si;
        for (int k = 0; k < 30; k++) {
          double mid = 0.5 * (lo + hi);
          double e = Angles.wrap(profile.sample(mid).radians() - heading);
          if (Math.signum(e) == Math.signum(prevErr)) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        return 0.5 * (lo + hi);
      }
      if (Math.abs(err) < bestErr) {
        best = si;
        bestErr = Math.abs(err);
      }
      prevS = si;
      prevErr = err;
    }
    return best;
  }

  /** {@code lead}: half a loop's travel, so a rolling end hands over on the loop nearest its line, as events fire. */
  private void checkFinished(double t, Pose pose, FieldSpeeds vel, double remaining, double lead) {
    if (rollingEnd) {
      PathSample end = active.sample(active.lengthMeters());
      double past = (pose.xMeters() - end.xMeters()) * end.tangentX()
          + (pose.yMeters() - end.yMeters()) * end.tangentY();
      // at the end's line (nearest loop), once near the end (a path can start beyond that line, e.g. an
      // on-the-fly one). Waiting for the first loop past it started the next path up to a loop late, so its
      // start events fired up to a loop of travel past their point (8 cm at 4 m/s)
      if (remaining <= 1e-6 || (past + lead >= 0.0 && remaining <= WINDOW_METERS)) {
        finish();
      }
      return;
    }
    if (phase != Phase.TERMINAL) {
      return;
    }
    double d = Math.hypot(refX - pose.xMeters(), refY - pose.yMeters());
    double yaw = Math.abs(Angles.wrap(goal.headingRadians() - pose.headingRadians()));
    double speed = Math.hypot(vel.vxMetersPerSecond(), vel.vyMetersPerSecond());
    boolean ok = d < cfg.positionToleranceMeters() && yaw < cfg.headingToleranceRadians()
        && speed < cfg.settledMetersPerSecond();
    if (!ok) {
      settledSince = Double.NaN;
    } else if (Double.isNaN(settledSince)) {
      settledSince = t;
    }
    if (ok && t - settledSince >= cfg.settleSeconds() - 1e-9 && (finishGate == null || finishGate.getAsBoolean())) {
      finish();
    }
  }

  private void finish() {
    fireEventsUpTo(Double.POSITIVE_INFINITY); // skipped events still fire on a normal finish
    phase = Phase.FINISHED;
    if (!rollingEnd) {
      limiter.force(0.0, 0.0, 0.0);
    }
  }

  private void fireEventsUpTo(double sNow) {
    for (int i = 0; i < eventS.length; i++) {
      if (!eventFired[i] && eventS[i] <= sNow) {
        eventFired[i] = true;
        eventActions.get(i).run();
        for (Consumer<String> l : eventListeners) {
          l.accept(eventNames.get(i));
        }
      }
    }
  }

  // ------------------------------------------------------------------------------ moving goal

  /** Closer than this past the finish's radius, a moved goal is left to the DriveToPose finish. */
  private static final double MIN_TAIL_METERS = 0.15;

  private void pollGoal(Pose pose) {
    if (goalSupplier == null) {
      return;
    }
    Optional<Pose> next = goalSupplier.get();
    if (next.isEmpty()) {
      return; // hold the last estimate
    }
    seenGoal = frame.toRed(next.get());
    if (phase == Phase.TERMINAL) {
      goal = seenGoal; // the DriveToPose law simply drives to it
      return;
    }
    Pose g = seenGoal;
    double moved = Math.hypot(g.xMeters() - goal.xMeters(), g.yMeters() - goal.yMeters());
    double turned = Math.abs(Angles.wrap(g.headingRadians() - goal.headingRadians()));
    if (moved < cfg.goalMoveMeters() && turned < cfg.goalMoveRadians()) {
      return;
    }
    goal = g;
    if (phase == Phase.TRACKING && Math.hypot(g.xMeters() - pose.xMeters(), g.yMeters() - pose.yMeters())
        > cfg.finishRadiusMeters() + MIN_TAIL_METERS) {
      rebuildTail();
    }
  }

  /**
   * Plans the rest of the path again: one quintic piece from the robot's progress to the goal. The join
   * matches position, tangent and curvature (the new spline's first curvature is fixed); the heading blends
   * from the planned heading at the join to the goal's; the speeds start at the planned speed there and end
   * at the path's end speed (so a path that drives through its goal still does). The approach direction turns
   * with the goal: the old end tangent plus the goal's turn.
   */
  private void rebuildTail() {
    PathSample join = active.sample(s);
    PathSample oldEnd = path.sample(path.lengthMeters());
    double tangent = Angles.wrap(Math.atan2(oldEnd.tangentY(), oldEnd.tangentX())
        + (goal.headingRadians() - baseGoal.headingRadians()));
    double cx = goal.xMeters() - join.xMeters();
    double cy = goal.yMeters() - join.yMeters();
    if (Math.cos(tangent) * cx + Math.sin(tangent) * cy <= 0.0) {
      tangent = Math.atan2(cy, cx); // the goal is behind the approach direction: head straight in
    }
    PathSpec spec = active.spec();
    PathSpec tailSpec = new PathSpec(
        List.of(
            Waypoint.at(join.xMeters(), join.yMeters(), Math.atan2(join.tangentY(), join.tangentX())),
            Waypoint.at(goal.xMeters(), goal.yMeters(), tangent)),
        List.of(RotationTarget.atMeters(0.0, join.headingRadians()), RotationTarget.atWaypoint(1.0, goal.headingRadians())),
        List.of(),
        List.of(),
        spec.maxMetersPerSecond(),
        spec.maxMetersPerSecondSquared(),
        join.metersPerSecond(),
        spec.endMetersPerSecond());
    Path tail = Path.build(tailSpec, cfg.robot(), VelocityProfile.DEFAULT_GRID_METERS, join.curvature());
    // events still ahead keep their share of the distance left
    double left = active.lengthMeters() - s;
    for (int i = 0; i < eventS.length; i++) {
      if (!eventFired[i]) {
        double share = left > 1e-9 ? (eventS[i] - s) / left : 1.0;
        eventS[i] = Math.max(0.0, share) * tail.lengthMeters();
      }
    }
    active = tail;
    s = 0.0;
    lastS = 0.0;
  }

  // ------------------------------------------------------------------------------ telemetry

  public Phase phase() {
    return phase;
  }

  /** Progress along the path, metres. */
  public double progressMeters() {
    return s;
  }

  /** Metres left on the path. */
  public double remainingMeters() {
    return active.lengthMeters() - s;
  }

  /** Signed distance from the path, metres, positive to the left of travel (0 in the terminal phase). */
  public double crossTrackMeters() {
    return crossTrack;
  }

  /**
   * How far ahead of the plan's schedule the robot is, metres: progress minus where the plan is at the
   * time since the start (negative: behind). NaN before the start.
   */
  public double alongTrackMeters() {
    if (phase == Phase.IDLE) {
      return Double.NaN;
    }
    return s - active.profile().sAtTime(Math.max(0.0, lastTime - startTime));
  }

  /** The reference heading minus the measured one, radians (red frame), at the last step. */
  public double headingErrorRadians() {
    return headingError;
  }

  /** The plan's speed at the robot's progress, m/s. */
  public double plannedMetersPerSecond() {
    return phase == Phase.IDLE ? Double.NaN : active.sample(s).metersPerSecond();
  }

  /** The plan's turn rate at the robot's progress, rad/s (red frame). */
  public double plannedOmegaRadPerSec() {
    if (phase == Phase.IDLE) {
      return Double.NaN;
    }
    PathSample here = active.sample(s);
    return here.metersPerSecond() * here.headingRadiansPerMeter();
  }

  /** The measured speed over the ground at the last step, m/s. */
  public double measuredMetersPerSecond() {
    return measuredSpeed;
  }

  /** The measured turn rate at the last step, rad/s (red frame). */
  public double measuredOmegaRadPerSec() {
    return measuredOmega;
  }

  /** Seconds since the start, at the last step. */
  public double elapsedSeconds() {
    return lastTime - startTime;
  }

  /** The pose the follower is steering for this loop, in the robot's frame. */
  public Pose reference() {
    return frame.fromRed(new Pose(refX, refY, refHeading));
  }

  /** The goal pose, in the robot's frame. */
  public Pose goal() {
    return frame.fromRed(goal);
  }

  public FieldFrame frame() {
    return frame;
  }

  /** True when the path ends moving (end speed above zero): it finishes as it passes the end. */
  public boolean rollingEnd() {
    return rollingEnd;
  }

  /** The path this follower was built with. */
  public Path path() {
    return path;
  }

  /** The path being followed now: the built one, or its end re-planned to a moved goal. */
  public Path activePath() {
    return active;
  }

  /** Every event's name (the file's and code's), in the order they fire. */
  public List<String> eventNames() {
    return List.copyOf(eventNames);
  }

  /** Each event's position along the path, metres, in the order of {@link #eventNames}. */
  public double[] eventMeters() {
    return eventBaseS.clone();
  }
}
