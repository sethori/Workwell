// Bundles the Electron main process (with the vault and shared packages) and the preload script.
import { build } from 'esbuild';
import { copyFileSync } from 'node:fs';

const common = { bundle: true, platform: 'node', target: 'node20', sourcemap: true, external: ['electron', 'fsevents'], logLevel: 'info' };

await build({
  ...common,
  entryPoints: ['src/main.ts'],
  format: 'esm',
  outfile: 'dist/main.mjs',
  // Lets bundled CommonJS packages call require() inside an ES module.
  banner: { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
});

// The MCP server without Electron, run with ELECTRON_RUN_AS_NODE on Windows (see src/mcp-node.ts).
await build({
  ...common,
  entryPoints: ['src/mcp-node.ts'],
  format: 'esm',
  outfile: 'dist/mcp.mjs',
  banner: { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
});

// A sandboxed preload must be a single CommonJS file.
await build({ ...common, entryPoints: ['src/preload.ts'], format: 'cjs', outfile: 'dist/preload.cjs' });

// The window icon, loaded from next to main.mjs (dist/ is packaged into the app).
copyFileSync('build/icons/512x512.png', 'dist/icon.png');
