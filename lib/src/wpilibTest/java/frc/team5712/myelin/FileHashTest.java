package frc.team5712.myelin;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class FileHashTest {
  /** The hash is the start of git's id for the file, whichever line ends it was checked out with. */
  @Test
  void aHashFindsTheFileInGit() {
    assertEquals("ce01362503", FileHash.of("hello\n"), "printf 'hello\\n' | git hash-object --stdin");
    assertEquals(FileHash.of("{\n}\n"), FileHash.of("{\r\n}\r\n"));
  }
}
