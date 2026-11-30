// The MCP server as a plain Node program, with no Electron. On Windows, Electron's main process
// can't read stdin, so `Workwell.exe --mcp` starts this file with ELECTRON_RUN_AS_NODE=1 (see main.ts)
// and the agent's stdio passes straight through to it.
import { findWorkspace, runStdio } from '@workwell/mcp';

const dir = findWorkspace(process.argv, process.env.WORKWELL_SETTINGS_DIR);
if (!dir) {
  console.error('Workwell: no workspace found. Open Workwell once to choose one, or pass --workspace <folder>.');
  process.exit(2);
}
runStdio(dir, { version: process.env.WORKWELL_VERSION }).then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
