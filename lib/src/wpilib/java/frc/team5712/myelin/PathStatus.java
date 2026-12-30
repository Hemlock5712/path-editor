package frc.team5712.myelin;

import frc.team5712.path.follow.PathFollower;
import java.nio.ByteBuffer;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.util.struct.Struct;

/**
 * One loop of a running path, as numbers: what the library publishes under {@code /Telemetry/Path/<name>/},
 * handed to robot code so it can log them its own way ({@link Myelin#withStatusListener}), e.g. as
 * AdvantageKit outputs that a replay regenerates. It has no text, so {@link #struct} logs all of it as one value; the
 * path's name is in {@link PathPlan}.
 *
 * @param run which run this is, counted from 1 since the robot code started
 * @param phase the follower's phase
 * @param progressMeters how far along the path the robot is
 * @param remainingMeters how far is left
 * @param crossTrackMeters how far off the path, to its left
 * @param alongTrackMeters how far ahead of the plan's schedule
 * @param headingErrorRadians the planned heading less the measured one
 * @param metersPerSecond the measured speed
 * @param plannedMetersPerSecond the plan's speed here
 * @param omegaRadPerSec the measured turn rate
 * @param plannedOmegaRadPerSec the plan's turn rate here
 * @param elapsedSeconds since the path started
 * @param eventsFired how many of the path's events have fired
 * @param reference the pose the follower is steering to, in the field frame the robot's pose is in
 * @param goal the path's end (a moving goal's latest), in the same frame
 */
public record PathStatus(
    int run,
    PathFollower.Phase phase,
    double progressMeters,
    double remainingMeters,
    double crossTrackMeters,
    double alongTrackMeters,
    double headingErrorRadians,
    double metersPerSecond,
    double plannedMetersPerSecond,
    double omegaRadPerSec,
    double plannedOmegaRadPerSec,
    double elapsedSeconds,
    int eventsFired,
    Pose2d reference,
    Pose2d goal) {
  /** Written by hand: AdvantageKit's own, made by reflection, took 17 ms on a laptop the first time it was logged. */
  public static final Struct<PathStatus> struct = new Struct<>() {
    private static final PathFollower.Phase[] PHASES = PathFollower.Phase.values();

    @Override
    public Class<PathStatus> getTypeClass() {
      return PathStatus.class;
    }

    @Override
    public String getTypeName() {
      return "MyelinPathStatus";
    }

    @Override
    public int getSize() {
      return 3 * INT32_SIZE + 10 * DOUBLE_SIZE + 2 * Pose2d.struct.getSize();
    }

    @Override
    public String getSchema() {
      StringBuilder phases = new StringBuilder();
      for (PathFollower.Phase p : PHASES) {
        phases.append(phases.isEmpty() ? "" : ", ").append(p.name()).append('=').append(p.ordinal());
      }
      return "int32 run;enum {" + phases + "} int32 phase;double progress;double remaining;double crossTrack;"
          + "double alongTrack;double headingError;double speed;double plannedSpeed;double omega;double plannedOmega;"
          + "double elapsed;int32 eventsFired;Pose2d reference;Pose2d goal";
    }

    @Override
    public Struct<?>[] getNested() {
      return new Struct<?>[] {Pose2d.struct};
    }

    @Override
    public PathStatus unpack(ByteBuffer bb) {
      return new PathStatus(bb.getInt(), PHASES[bb.getInt()], bb.getDouble(), bb.getDouble(), bb.getDouble(),
          bb.getDouble(), bb.getDouble(), bb.getDouble(), bb.getDouble(), bb.getDouble(), bb.getDouble(), bb.getDouble(),
          bb.getInt(), Pose2d.struct.unpack(bb), Pose2d.struct.unpack(bb));
    }

    @Override
    public void pack(ByteBuffer bb, PathStatus value) {
      bb.putInt(value.run);
      bb.putInt(value.phase.ordinal());
      bb.putDouble(value.progressMeters);
      bb.putDouble(value.remainingMeters);
      bb.putDouble(value.crossTrackMeters);
      bb.putDouble(value.alongTrackMeters);
      bb.putDouble(value.headingErrorRadians);
      bb.putDouble(value.metersPerSecond);
      bb.putDouble(value.plannedMetersPerSecond);
      bb.putDouble(value.omegaRadPerSec);
      bb.putDouble(value.plannedOmegaRadPerSec);
      bb.putDouble(value.elapsedSeconds);
      bb.putInt(value.eventsFired);
      Pose2d.struct.pack(bb, value.reference);
      Pose2d.struct.pack(bb, value.goal);
    }

    @Override
    public boolean isImmutable() {
      return true;
    }
  };
}
