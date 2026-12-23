// Development only: serves the robot and field models AdvantageScope has on this computer (read only) at
// /@advantagescope, so the Run page opens with them. Nothing is copied into the project or the build.

import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const PREFIX = "/@advantagescope/";

export function advantageScopeAssets(root = join(process.env.APPDATA ?? "", "AdvantageScope")): Plugin {
  /** Every servable file by URL, found afresh with each listing: nothing else is ever read. */
  let served = new Map<string, string>();
  const list = () => {
    served = new Map();
    const assets: unknown[] = [];
    for (const parent of ["userAssets", "autoAssets"]) {
      const dir = join(root, parent);
      if (!existsSync(dir)) continue;
      for (const folder of readdirSync(dir)) {
        const config = join(dir, folder, "config.json");
        if (!existsSync(config) || !existsSync(join(dir, folder, "model.glb"))) continue;
        const names = readdirSync(join(dir, folder)).filter((n) => /^model(_\d+)?\.glb$/.test(n));
        const files: Record<string, string> = {};
        const signature: string[] = [];
        for (const name of names) {
          const path = join(dir, folder, name);
          const url = `${PREFIX}${parent}/${encodeURIComponent(folder)}/${name}`;
          const s = statSync(path);
          served.set(url, path);
          files[name] = url;
          signature.push(`${name}:${s.size}:${Math.round(s.mtimeMs)}`);
        }
        try {
          assets.push({ config: JSON.parse(readFileSync(config, "utf8")), files, signature: signature.sort().join("|") });
        } catch {
          // a config that isn't JSON: AdvantageScope skips it too
        }
      }
    }
    return assets;
  };
  return {
    name: "advantagescope-dev-assets",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (!url.startsWith(PREFIX)) return next();
        if (url === `${PREFIX}index.json`) {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(list()));
          return;
        }
        if (served.size === 0) list();
        const path = served.get(url);
        if (!path) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", "model/gltf-binary");
        createReadStream(path).pipe(res);
      });
    },
  };
}
