// Signs a built server for release, so that installed copies will run it:
//   MYELIN_SIGNING_KEY="$(cat key.pem)" node release/sign.mjs <server.mjs> <version> <its address once released> <release.json>
// .github/workflows/claude-release.yml runs it. It needs no packages, so nothing else runs beside the key.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const [server, version, url, out] = process.argv.slice(2);
if (!out || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("usage: sign.mjs <server.mjs> <version> <url> <release.json>");
if (!process.env.MYELIN_SIGNING_KEY) throw new Error("MYELIN_SIGNING_KEY isn't set: see editor/mcp/README.md, Releasing");
const key = createPrivateKey(process.env.MYELIN_SIGNING_KEY);
const mine = createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64");
const theirs = process.env.MYELIN_PUBLIC_KEY ?? readFileSync(new URL("public-key.txt", import.meta.url), "utf8").trim();
if (mine !== theirs) throw new Error("This key isn't the one installed copies trust (release/public-key.txt): they would refuse the release.");

// `launcher` is the LAUNCHER in src/launcher.ts that this server needs
const release = JSON.stringify({ version, launcher: 1, url, sha256: createHash("sha256").update(readFileSync(server)).digest("hex") });
writeFileSync(out, JSON.stringify({ release, signature: sign(null, Buffer.from(release), key).toString("base64") }) + "\n");
console.log(`signed ${version}`);
