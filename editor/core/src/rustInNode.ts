// Import this first in Node (tests, tools) to load the Rust library from editor/core/wasm.
import { readFileSync } from "node:fs";
import { useRust } from "./rust.ts";

useRust(new WebAssembly.Module(readFileSync(new URL("../wasm/myelin_core.wasm", import.meta.url))));
