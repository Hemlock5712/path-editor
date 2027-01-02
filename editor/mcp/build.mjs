// Builds dist/viewer.html (the viewer, all in one page) and dist/myelin-mcp.mjs (the server, with that page and the path
// maths in it): one file to run, with nothing to install beside it. dist/launcher.mjs is what the Claude app starts, which
// keeps that file up to date (src/launcher.ts).
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const file = (path) => join(here, path);
const text = (path) => readFileSync(file(path), "utf8");
mkdirSync(file("dist"), { recursive: true });

const font = readFileSync(file("../app/node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2")).toString("base64");
const picture = `data:image/webp;base64,${readFileSync(file("src/viewer/field-2026.webp")).toString("base64")}`;
const script = await build({
  entryPoints: [file("src/viewer/viewer.ts")],
  bundle: true,
  write: false,
  minify: true,
  format: "iife",
  target: "es2022",
  legalComments: "none",
  define: { FIGTREE: JSON.stringify(font), FIELD_PICTURE: JSON.stringify(picture) },
  // the page may not run WebAssembly, which is what meshoptimizer's own reader is
  alias: { meshoptimizer: file("src/viewer/meshopt.ts") },
});
const styles = await build({
  stdin: {
    contents: `${text("../app/src/theme.css")}\n${text("../app/src/run3d/run.css")}\n${text("../app/src/plan/player.css")}\n${text("src/viewer/viewer.css")}`,
    loader: "css",
  },
  write: false,
  minify: true,
});
const page = text("src/viewer/viewer.html")
  .replace("/*STYLE*/", () => styles.outputFiles[0].text)
  .replace("/*SCRIPT*/", () => script.outputFiles[0].text.replaceAll("</script", "<\\/script"));
writeFileSync(file("dist/viewer.html"), page);

const server = await build({
  entryPoints: [file("src/main.ts")],
  outfile: file("dist/myelin-mcp.mjs"),
  bundle: true,
  minify: false, // so a team can read what it installs
  platform: "node",
  format: "esm",
  target: "node22",
  loader: { ".wasm": "binary", ".robot": "binary", ".html": "text" },
  legalComments: "none",
  metafile: true,
  banner: { js: 'import { createRequire as $makeRequire } from "node:module"; const require = $makeRequire(import.meta.url);' },
});
const publicKey = text("release/public-key.txt").trim();
if (!publicKey) console.warn("release/public-key.txt is empty, so this build can't update itself. See README.md, Releasing.");
await build({
  entryPoints: [file("src/launcher.ts")],
  outfile: file("dist/launcher.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  define: {
    PUBLIC_KEY: JSON.stringify(publicKey),
    // vercel.json sends this on to where releases are, so that can move
    FEED: JSON.stringify("https://paths.frc5712.com/claude-release.json"),
    BUNDLED: JSON.stringify(JSON.parse(text("package.json")).version),
  },
});
const kb = (n) => `${Math.round(n / 1024)} KB`;
console.log(`dist/viewer.html ${kb(page.length)}, dist/myelin-mcp.mjs ${kb(Object.values(server.metafile.outputs)[0].bytes)}`);
