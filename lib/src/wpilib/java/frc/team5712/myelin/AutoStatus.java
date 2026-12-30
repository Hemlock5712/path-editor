package frc.team5712.myelin;

/**
 * Where a {@link Myelin#auto} is, for robot code that logs its own way ({@link Myelin#withAutoListener}). It is handed
 * over when a step starts or ends.
 *
 * @param name the running auto's name, "" when none is
 * @param steps its steps in order, {@code "path: ToReef"} or {@code "command: Shoot"}
 * @param step the step running now, "" when none is
 * @param started how many steps have started
 * @param ended how many have run to their end. A step cut short is started and never ended
 */
public record AutoStatus(String name, String[] steps, String step, int started, int ended) {}
