/**
 * Running the MCP server on stdin/stdout for one workspace. The workspace is, in order:
 * --workspace <dir> (or --vault), $THOUGHTWELL_WORKSPACE, or the folder the desktop app last opened.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { VaultService } from '@notes/vault';
import { createServer } from './server.js';

/** Where the desktop app keeps settings.json (Electron's userData for "Thoughtwell"). */
export function defaultSettingsDir(): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Thoughtwell');
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Thoughtwell');
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'Thoughtwell');
}

export function findWorkspace(argv: string[], settingsDir = defaultSettingsDir()): string | null {
  for (const flag of ['--workspace', '--vault']) {
    const i = argv.indexOf(flag);
    if (i >= 0 && argv[i + 1]) return argv[i + 1]!;
  }
  if (process.env.THOUGHTWELL_WORKSPACE) return process.env.THOUGHTWELL_WORKSPACE;
  try {
    const s = JSON.parse(readFileSync(join(settingsDir, 'settings.json'), 'utf8')) as { workspacePath?: string };
    return s.workspacePath ?? null;
  } catch {
    return null;
  }
}

/** Runs until the client closes stdin. Logs go to stderr; stdout carries only the protocol. */
export async function runStdio(workspacePath: string, opts: { version?: string } = {}): Promise<void> {
  const service = await VaultService.open(workspacePath, { watch: true });
  const server = createServer(service, { version: opts.version });
  const transport = new StdioServerTransport();
  const done = new Promise<void>((resolve) => {
    transport.onclose = () => resolve();
    process.stdin.once('end', () => resolve());
  });
  await server.connect(transport);
  console.error(`Thoughtwell MCP server ready for ${service.root}`);
  await done;
  await server.close().catch(() => {});
  await service.close();
}

