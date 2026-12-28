package frc.team5712.myelin;

import frc.team5712.path.core.Json;
import frc.team5712.path.core.PathFile;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * An auto as the editor saves it ({@code <name>.auto.json}, beside the paths): paths and commands, run one after
 * another. How long the editor takes a command to be isn't in it: on the robot the command decides when it is done.
 *
 * @param resetPose whether it starts by setting the robot's pose to its first path's start. A file that doesn't say does
 */
record AutoFile(List<Step> steps, boolean resetPose) {
  static final int SCHEMA = 1;

  /** One step: a path's file name, or the name of a command bound with {@link MyelinBase#on}. The other is null. */
  record Step(String path, String command) {}

  /** Reads the file's text. Anything it doesn't know throws, so an auto is never run with a step missing. */
  static AutoFile read(String json) {
    Map<String, Object> root = PathFile.asMap(Json.parse(json), "auto file");
    double schema = PathFile.number(root, "schema", Double.NaN);
    if (schema != SCHEMA) {
      throw new IllegalArgumentException("auto schema " + schema + " (this Myelin reads " + SCHEMA + ")");
    }
    if (!(root.get("steps") instanceof List<?> list)) {
      throw new IllegalArgumentException("'steps' must be a list");
    }
    List<Step> steps = new ArrayList<>();
    for (Object o : list) {
      Map<String, Object> m = PathFile.asMap(o, "step " + (steps.size() + 1));
      if (m.size() != 1) {
        throw new IllegalArgumentException("step " + (steps.size() + 1) + " must have one of 'path' and 'command'");
      }
      if (m.get("path") instanceof String path) {
        steps.add(new Step(path, null));
      } else if (m.get("command") instanceof String command) {
        steps.add(new Step(null, command));
      } else {
        throw new IllegalArgumentException("step " + (steps.size() + 1) + " is neither a path nor a command");
      }
    }
    if (!(root.getOrDefault("resetPose", true) instanceof Boolean resetPose)) {
      throw new IllegalArgumentException("'resetPose' must be true or false");
    }
    return new AutoFile(List.copyOf(steps), resetPose);
  }
}
