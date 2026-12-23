package frc.team5712.path.core;

import java.util.Arrays;

/** Reads doubles off an array in order: how a path built by the Rust planner arrives ({@link Path#read}). */
public final class NumberReader {
  private final double[] numbers;
  private int at;

  public NumberReader(double[] numbers) {
    this.numbers = numbers;
  }

  public double next() {
    return numbers[at++];
  }

  public int count() {
    return (int) next();
  }

  public double[] next(int count) {
    double[] out = Arrays.copyOfRange(numbers, at, at + count);
    at += count;
    return out;
  }

  /** Everything has been read. */
  public boolean atEnd() {
    return at == numbers.length;
  }
}
