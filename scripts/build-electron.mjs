import { build } from "esbuild";
import { mkdirSync } from "node:fs";

mkdirSync("dist-electron", { recursive: true });

await Promise.all([
  build({
    entryPoints: ["electron/main.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: "dist-electron/main.cjs",
    external: ["electron"],
    minify: true,
    sourcemap: false
  }),
  build({
    entryPoints: ["electron/preload.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: "dist-electron/preload.cjs",
    external: ["electron"],
    minify: true,
    sourcemap: false
  }),
  build({
    entryPoints: ["electron/hub-mcp-entry.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: "dist-electron/hub-mcp.cjs",
    minify: true,
    sourcemap: false
  }),
  build({
    entryPoints: ["electron/hub-relay-entry.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: "dist-electron/hub-relay.cjs",
    minify: true,
    sourcemap: false
  })
]);
