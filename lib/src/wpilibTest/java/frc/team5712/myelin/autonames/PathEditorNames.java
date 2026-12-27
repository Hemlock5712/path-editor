// Shaped like the editor's generated file for a project with an auto (editor/app/src/io/javaEnum.ts).
package frc.team5712.myelin.autonames;

import frc.team5712.myelin.AutoId;

public final class PathEditorNames {
  private PathEditorNames() {}

  public enum Autos implements AutoId {
    TWO_SHOTS("TwoShots");

    private final String name;

    Autos(String name) {
      this.name = name;
    }

    @Override
    public String autoName() {
      return name;
    }
  }
}
