package frc.team5712.path.core;

import java.util.Arrays;

/** Puts doubles in an array in order: how a path or a planner's setup goes to Rust ({@link RustLibrary}). */
public final class NumberWriter {
  private double[] numbers = new double[128];
  private int count;

  public void add(double... more) {
    if (count + more.length > numbers.length) {
      numbers = Arrays.copyOf(numbers, 2 * (count + more.length));
    }
    System.arraycopy(more, 0, numbers, count, more.length);
    count += more.length;
  }

  public int count() {
    return count;
  }

  public double[] numbers() {
    return Arrays.copyOf(numbers, count);
  }
}
