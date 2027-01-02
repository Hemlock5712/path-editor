package frc.team5712.myelin;

/**
 * An event name, checked by the compiler: the editor generates {@code PathEditorNames.Events}, every event
 * name its paths use, implementing this. Bind them with {@link Myelin#on}: one with no command stops the robot code as it
 * starts, unless {@link Myelin#allowUnboundEvents()} is called.
 */
public interface EventId {
  /** The event's name as the path files spell it. */
  String eventName();
}
