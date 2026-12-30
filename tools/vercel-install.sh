#!/bin/sh
# Vercel's install step (vercel.json): the npm packages, and Rust, which builds rust/ for the browser. Vercel's build
# machines have no Rust; tools/vercel-build.sh puts this one on the PATH.
set -e
export CARGO_HOME="$PWD/.rust/cargo" RUSTUP_HOME="$PWD/.rust/rustup"
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs |
  sh -s -- -y --no-modify-path --profile minimal --default-toolchain 1.99.1 --target wasm32-unknown-unknown
npm ci --prefix editor/core
npm ci --prefix editor/app
npm ci --prefix editor/mcp
npm ci --prefix docs
