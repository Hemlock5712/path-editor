"""Build BLine-Lib from source and the bench's wrapper round it (BLineServer.java).

    python bench/bline/build.py path/to/BLine-Lib      # a checkout of edanliahovetsky/BLine-Lib, a 2027 tag

Needs JAVA_HOME at a JDK 25. The classpath is its tests': WPILib's geometry needs jars that a robot project brings.
Writes bench/out/bline/ (gitignored): the classes, and launch.json with the classpath and the commit, which
followers/bline_lib.py reads.
"""

import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "out", "bline")
INIT = """allprojects { afterEvaluate { p -> p.tasks.register('benchClasspath') { doLast {
println 'CP=' + p.sourceSets.test.runtimeClasspath.files.findAll { it.name.endsWith('.jar') }.join(File.pathSeparator)
println 'JAR=' + p.tasks.jar.archiveFile.get().asFile } } } }
"""


def main(repo):
    repo = os.path.abspath(repo)
    os.makedirs(OUT, exist_ok=True)
    init = os.path.join(OUT, "classpath.init.gradle")
    with open(init, "w") as fh:
        fh.write(INIT)
    gradlew = os.path.join(repo, "gradlew.bat" if os.name == "nt" else "gradlew")
    text = subprocess.run([gradlew, "-q", "-I", init, "jar", "benchClasspath"], cwd=repo, check=True,
                          capture_output=True, text=True).stdout
    got = dict(line.split("=", 1) for line in text.splitlines() if line.startswith(("CP=", "JAR=")))
    cp = os.pathsep.join([got["JAR"], got["CP"]])
    subprocess.run([os.path.join(os.environ["JAVA_HOME"], "bin", "javac"), "-d", OUT, "-cp", cp,
                    os.path.join(HERE, "BLineServer.java")], check=True)
    commit = subprocess.run(["git", "-C", repo, "log", "-1", "--format=%H %cI"], check=True, capture_output=True,
                            text=True).stdout.strip()
    with open(os.path.join(OUT, "launch.json"), "w") as fh:
        json.dump({"classpath": os.pathsep.join([OUT, cp]), "commit": commit}, fh, indent=1)
    print("built", commit)


if __name__ == "__main__":
    main(sys.argv[1])
