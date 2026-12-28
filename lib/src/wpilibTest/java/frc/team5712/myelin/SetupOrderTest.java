package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import frc.team5712.path.core.PathFile;
import frc.team5712.path.core.PathSpec;
import frc.team5712.path.core.Waypoint;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.wpilib.math.geometry.Pose2d;
import org.wpilib.math.geometry.Rotation2d;
import org.wpilib.math.geometry.Translation2d;

/** What robot code reads back matches where the robot goes, and a library with no drivetrain still gives commands. */
class SetupOrderTest {
  /** A named point comes back where it was drawn, and driving to it by name ends on it. */
  @Test
  void aNamedPointIsWhereDrivingToItEnds(@TempDir File dir) throws IOException {
    Files.writeString(dir.toPath().resolve(".pathproject.json"),
        "{\"schema\": 3, \"namedPoints\": [{\"name\": \"Depot\", \"x\": 2.0, \"y\": 1.0}]}", StandardCharsets.UTF_8);
    PathFile.write(PathSpec.of(List.of(Waypoint.at(-2, 0, 0), Waypoint.at(0, 0, 0))).withLimits(4, 6),
        dir.toPath().resolve("Any.path.json"));

    Bot bot = new Bot(new Pose2d());
    Myelin myelin = bot.myelinWithField(dir);
    Translation2d depot = myelin.point("Depot");
    assertEquals(2.0, depot.getX(), 1e-12);
    assertEquals(1.0, depot.getY(), 1e-12);

    bot.run(myelin.driveTo("Depot", Rotation2d.ZERO), 8.0);
    assertEquals(0.0, bot.pose.getTranslation().getDistance(depot), 0.02,
        "driving to the point by name ends on the point it reports");
  }

  /** A library loaded without a drivetrain (as a robot project's own tests load it) still gives commands. */
  @Test
  void aLibraryWithNoDrivetrainRequiresNothing(@TempDir File dir) throws IOException {
    PathFile.write(PathSpec.of(List.of(Waypoint.at(-2, 0, 0), Waypoint.at(0, 0, 0))).withLimits(4, 6),
        dir.toPath().resolve("Any.path.json"));
    Myelin myelin = Myelin.load(dir, null, () -> new Pose2d(), p -> {}, () -> new org.wpilib.math.kinematics.ChassisVelocities(),
        v -> {});
    assertTrue(myelin.follow("Any").requirements().isEmpty());
    assertTrue(myelin.driveTo(new Pose2d()).requirements().isEmpty());
  }
}
