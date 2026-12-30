// A Rust robot project keeps its paths in deploy/paths, where a Java one has src/main/deploy/paths. The rest of
// the editor names files as a Java project does; RustFiles moves them to where the Rust project has them.

import type { ProjectFiles } from "./files.ts";

const JAVA_DEPLOY = "src/main/deploy";
const RUST_DEPLOY = "deploy";

export class RustFiles implements ProjectFiles {
  readonly rust = true;

  constructor(private readonly root: ProjectFiles) {}

  get label(): string {
    return this.root.label;
  }

  list(dir: string): Promise<string[]> {
    return this.root.list(rustPath(dir));
  }

  read(path: string): Promise<string | null> {
    return this.root.read(rustPath(path));
  }

  write(path: string, text: string): Promise<void> {
    return this.root.write(rustPath(path), text);
  }

  remove(path: string): Promise<void> {
    return this.root.remove(rustPath(path));
  }
}

/** Where a Rust project has a file (or folder) that a Java project has at `path`. */
export function rustPath(path: string): string {
  return path === JAVA_DEPLOY || path.startsWith(`${JAVA_DEPLOY}/`) ? RUST_DEPLOY + path.slice(JAVA_DEPLOY.length) : path;
}

/** The project's files, found where its language keeps them: Rust if it has a Cargo.toml and no Gradle build or Java paths. */
export async function withLayout(files: ProjectFiles): Promise<ProjectFiles> {
  if ((await files.read("Cargo.toml")) === null) return files;
  for (const gradle of ["build.gradle", "build.gradle.kts"]) if ((await files.read(gradle)) !== null) return files;
  if ((await files.list(`${JAVA_DEPLOY}/paths`)).length > 0) return files;
  return new RustFiles(files);
}
