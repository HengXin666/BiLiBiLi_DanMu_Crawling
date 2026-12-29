import { readFileSync } from "node:fs";
import { build } from "esbuild";

const dependency = import.meta.resolve("@ani-uni/dan-any/package.json");
const wasm = readFileSync(new URL("./moonbit-dist/full/dan-any-full.gc.wasm", dependency));
const [entry, outfile] = process.argv.slice(2);

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["node:sqlite"],
  banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
  define: { BDC_DAN_ANY_WASM: JSON.stringify(wasm.toString("base64")) },
});
