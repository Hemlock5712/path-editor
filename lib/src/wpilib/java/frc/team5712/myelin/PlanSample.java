package frc.team5712.myelin;

import java.nio.ByteBuffer;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.util.struct.Struct;

/**
 * One sample of a plan ({@link PathPlan}), 48 bytes as {@link #struct} logs it.
 *
 * @param distance along the path, m
 * @param pose in the field frame the robot runs the path in
 * @param time since the path's start, s
 * @param speed m/s
 */
public record PlanSample(double distance, Pose2d pose, double time, double speed) {
  /** Written by hand: one made from a record by reflection can take over 100 ms the first time it is logged. */
  public static final Struct<PlanSample> struct = new Struct<>() {
    @Override
    public Class<PlanSample> getTypeClass() {
      return PlanSample.class;
    }

    @Override
    public String getTypeName() {
      return "MyelinPlanSample";
    }

    @Override
    public int getSize() {
      return 3 * DOUBLE_SIZE + Pose2d.struct.getSize();
    }

    @Override
    public String getSchema() {
      return "double distance;Pose2d pose;double time;double speed";
    }

    @Override
    public Struct<?>[] getNested() {
      return new Struct<?>[] {Pose2d.struct};
    }

    @Override
    public PlanSample unpack(ByteBuffer bb) {
      return new PlanSample(bb.getDouble(), Pose2d.struct.unpack(bb), bb.getDouble(), bb.getDouble());
    }

    @Override
    public void pack(ByteBuffer bb, PlanSample value) {
      bb.putDouble(value.distance);
      Pose2d.struct.pack(bb, value.pose);
      bb.putDouble(value.time);
      bb.putDouble(value.speed);
    }

    @Override
    public boolean isImmutable() {
      return true;
    }
  };
}
