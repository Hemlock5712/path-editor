package frc.team5712.myelin;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * Which version of a file this is: the first {@link #LENGTH} characters of the id git gives its contents. So {@code git
 * show <hash>}, in the robot project, prints the exact file that drove, once it has been committed.
 */
final class FileHash {
  static final int LENGTH = 10;

  private FileHash() {}

  /** The hash of a file's text. Windows line ends count as plain ones, as they do in git. */
  static String of(String text) {
    byte[] content = text.replace("\r\n", "\n").getBytes(StandardCharsets.UTF_8);
    try {
      MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
      sha1.update(("blob " + content.length + "\0").getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(sha1.digest(content)).substring(0, LENGTH);
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e); // every Java has SHA-1
    }
  }
}
