// Command-line entry: node/tsx src/cli.ts [--workspace <folder>]
import { findWorkspace, runStdio } from './stdio.js';

const workspace = findWorkspace(process.argv.slice(2));
if (!workspace) {
  console.error('No workspace found. Pass --workspace <folder>, set THOUGHTWELL_WORKSPACE, or open a workspace in the Thoughtwell app once.');
  process.exit(2);
}
runStdio(workspace).then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
