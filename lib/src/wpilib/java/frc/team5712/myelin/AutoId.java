package frc.team5712.myelin;

/**
 * An auto by name, checked by the compiler: the editor generates an enum of every auto
 * ({@code PathEditorNames.Autos}) that implements this, as it does for paths ({@link PathId}).
 */
public interface AutoId {
  /** The auto file's name without {@code .auto.json}. */
  String autoName();
}
