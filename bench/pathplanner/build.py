"""Build PathPlannerLib's core from source and the bench's wrapper round it (PPServer.java).

    python bench/pathplanner/build.py path/to/pathplanner      # a checkout of mjansen4857/pathplanner, branch new-path

Needs JAVA_HOME at a JDK 25. Writes bench/out/pathplanner/ (gitignored): the classes, and launch.json with the
classpath, the native libraries' folder and the commit, which followers/pathplanner_lib.py reads.
"""

import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "out", "pathplanner")
INIT = """allprojects { afterEvaluate { p -> if (p.name == 'core') p.tasks.register('benchClasspath') { doLast {
println 'CP=' + p.sourceSets.main.runtimeClasspath.files.findAll { it.name.endsWith('.jar') }.join(File.pathSeparator) } } } }
"""


def main(repo):
    lib = os.path.join(os.path.abspath(repo), "pathplannerlib")
    os.makedirs(OUT, exist_ok=True)
    init = os.path.join(OUT, "classpath.init.gradle")
    with open(init, "w") as fh:
        fh.write(INIT)
    gradlew = os.path.join(lib, "gradlew.bat" if os.name == "nt" else "gradlew")
    text = subprocess.run([gradlew, "-q", "-I", init, ":core:jar", ":core:extractTestJni", ":core:benchClasspath"],
                          cwd=lib, check=True, capture_output=True, text=True).stdout
    deps = next(line[3:] for line in text.splitlines() if line.startswith("CP="))
    libs = os.path.join(lib, "core", "build", "libs")
    jar = next(os.path.join(libs, f) for f in os.listdir(libs)
               if f.endswith(".jar") and "sources" not in f and "javadoc" not in f)
    cp = os.pathsep.join([jar, deps])
    subprocess.run([os.path.join(os.environ["JAVA_HOME"], "bin", "javac"), "-d", OUT, "-cp", cp,
                    os.path.join(HERE, "PPServer.java")], check=True)
    commit = subprocess.run(["git", "-C", repo, "log", "-1", "--format=%H %cI"], check=True, capture_output=True,
                            text=True).stdout.strip()
    with open(os.path.join(OUT, "launch.json"), "w") as fh:
        json.dump({"classpath": os.pathsep.join([OUT, cp]), "natives": os.path.join(lib, "core", "build", "testJni"),
                   "commit": commit}, fh, indent=1)
    print("built", commit)


if __name__ == "__main__":
    main(sys.argv[1])
