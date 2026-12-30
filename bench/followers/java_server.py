"""A rival's own Java library behind a JSON-lines pipe: one process per bench worker.

`<folder>/build.py` builds it and writes bench/out/<folder>/launch.json; its Java main reads a message a line and
answers each with a line.
"""

import atexit
import json
import os
import subprocess

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "out")


class JavaServer:
    def __init__(self, folder, main):
        self.main = main
        with open(os.path.join(OUT, folder, "launch.json")) as fh:
            launch = json.load(fh)
        java = os.path.join(os.environ["JAVA_HOME"], "bin", "java")
        natives = launch.get("natives")
        # where one native library looks for the next
        look = "PATH" if os.name == "nt" else "LD_LIBRARY_PATH"
        env = dict(os.environ, **{look: os.pathsep.join(filter(None, [natives, os.environ.get(look)]))}) if natives else None
        self.log = open(os.path.join(OUT, f"{main.lower()}-{os.getpid()}.log"), "a")
        self.p = subprocess.Popen(
            [java, "-Xmx160m", "-XX:+UseSerialGC", "-XX:CICompilerCount=2", "--enable-native-access=ALL-UNNAMED",
             *(["-Djava.library.path=" + natives] if natives else []), "-cp", launch["classpath"], main],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log, text=True, encoding="utf-8", bufsize=1,
            env=env)
        atexit.register(self.close)

    def alive(self):
        return self.p.poll() is None

    def call(self, **msg):
        self.p.stdin.write(json.dumps(msg) + "\n")
        self.p.stdin.flush()
        while True:
            line = self.p.stdout.readline()
            if not line:
                raise RuntimeError(f"{self.main} exited: see " + self.log.name)
            if line.startswith("{"):
                break
            self.log.write("stdout: " + line)  # WPILib's native code prints there too
        reply = json.loads(line)
        if "error" in reply:
            raise RuntimeError(f"{self.main}: " + reply["error"])
        return reply

    def close(self):
        if self.alive():
            self.p.stdin.write('{"op":"quit"}\n')
            self.p.stdin.flush()
            self.p.wait(timeout=5)
