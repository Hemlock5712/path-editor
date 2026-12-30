#!/bin/sh
# Vercel's build step (vercel.json), after tools/vercel-install.sh. One deployment serves the editor at /, the docs at /docs,
# and at /myelin.mcpb Myelin for the Claude app, built from the same commit as the page that links to it.
set -e
export CARGO_HOME="$PWD/.rust/cargo" RUSTUP_HOME="$PWD/.rust/rustup"
export PATH="$CARGO_HOME/bin:$PATH"
npm --prefix editor/app run build
npm --prefix editor/mcp run mcpb
npm --prefix docs run build
node tools/merge-docs.mjs
cp editor/mcp/dist/myelin.mcpb editor/app/dist/
