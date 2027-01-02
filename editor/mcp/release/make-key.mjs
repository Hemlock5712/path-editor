// Makes the key that signs releases, once: node release/make-key.mjs <where to keep the private key>
// The public half goes in public-key.txt, to be committed. Losing the private half means every team installs again by hand.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
if (!process.argv[2]) throw new Error("usage: node release/make-key.mjs <where to keep the private key>");
const asked = resolve(process.argv[2]);
// through any links: on a Mac /var is one
const to = join(realpathSync(dirname(asked)), basename(asked));
const inside = relative(realpathSync(resolve(here, "../../..")), to);
if (!inside.startsWith("..") && !isAbsolute(inside)) throw new Error("Keep the private key outside this repository.");
const pub = resolve(here, "public-key.txt");
if (existsSync(pub) && readFileSync(pub, "utf8").trim()) throw new Error("There is a key already: installed copies trust only that one.");
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
writeFileSync(to, privateKey.export({ format: "pem", type: "pkcs8" }), { flag: "wx", mode: 0o600 });
writeFileSync(pub, publicKey.export({ format: "der", type: "spki" }).toString("base64") + "\n");
console.log(`The private key is in ${to}. Back it up offline, and give it to GitHub as MYELIN_SIGNING_KEY.\nCommit release/public-key.txt.`);
