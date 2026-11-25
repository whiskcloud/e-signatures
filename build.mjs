// Builds the app into dist/: the server and the migration, each one file with its
// dependencies inside (so the image needs no node_modules), the page scripts and the fonts.
// The type check is `npm run typecheck`; this only builds.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

await build({
  entryPoints: ["src/index.ts", "src/migrate.ts"],
  outdir: "dist",
  bundle: true,
  // Libraries loaded only when needed (pdf-lib, the storage client) go in their own files.
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: "linked",
  legalComments: "none",
  logLevel: "warning",
  // Some dependencies are CommonJS and call require(); an ES module bundle has none of its own.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});

await build({
  entryPoints: ["src/client/app.ts", "src/client/preview.ts", "src/client/sign.ts", "src/client/verify.ts"],
  outdir: "dist/public",
  bundle: true,
  splitting: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  minify: true,
  chunkNames: "chunk-[hash]",
  legalComments: "none",
  logLevel: "warning",
});

await mkdir("dist/fonts", { recursive: true });
const copies = [
  ["node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2", "dist/fonts/figtree-latin-wght-normal.woff2"],
  ["node_modules/@fontsource-variable/figtree/files/figtree-latin-ext-wght-normal.woff2", "dist/fonts/figtree-latin-ext-wght-normal.woff2"],
  ["node_modules/@fontsource/caveat/files/caveat-latin-600-normal.woff2", "dist/fonts/caveat-latin-600-normal.woff2"],
  ["node_modules/@fontsource/caveat/files/caveat-latin-ext-600-normal.woff2", "dist/fonts/caveat-latin-ext-600-normal.woff2"],
  ["node_modules/@expo-google-fonts/figtree/400Regular/Figtree_400Regular.ttf", "dist/fonts/Figtree_400Regular.ttf"],
  ["node_modules/@expo-google-fonts/figtree/600SemiBold/Figtree_600SemiBold.ttf", "dist/fonts/Figtree_600SemiBold.ttf"],
  ["node_modules/@expo-google-fonts/figtree/400Regular_Italic/Figtree_400Regular_Italic.ttf", "dist/fonts/Figtree_400Regular_Italic.ttf"],
];
await Promise.all(copies.map(([from, to]) => copyFile(from, to)));
