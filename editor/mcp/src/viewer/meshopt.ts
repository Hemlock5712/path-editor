// Stands in for meshoptimizer in the viewer's page (build.mjs): its reader in plain JavaScript. The page only reads a
// packed robot; packing and slimming one are the editor's.

// @ts-expect-error it has no types; the package's own are for the WebAssembly one
export { MeshoptDecoder } from "../../../app/node_modules/meshoptimizer/meshopt_decoder_reference.js";
export const MeshoptEncoder = null;
export const MeshoptSimplifier = null;
