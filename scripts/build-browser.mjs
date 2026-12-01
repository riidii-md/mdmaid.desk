import { build } from "esbuild";

await build({
  entryPoints: ["scripts/excalidraw-runtime.mjs"],
  outfile: "dist/excalidraw-runtime.js",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "inline",
});
