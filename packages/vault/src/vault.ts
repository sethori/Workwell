import { constants, existsSync, realpathSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, open, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { ATTACHMENTS_DIR, DIRS, fileKind, safeFileName, type Entry } from '@workwell/shared';

export type { Entry };
import { starterFiles } from './templates.js';

export class VaultError extends Error {
  constructor(
    public readonly code: 'outside' | 'not_found' | 'exists' | 'conflict' | 'invalid' | 'protected',
    message: string,
  ) {
    super(message);
  }
}

/**
 * A file's version for conflict checks: inode, size and modified time. Linux file
 * times tick in coarse steps (a few ms), so two quick writes can share an mtime;
 * our atomic writes always make a new inode, and in-place writes by other tools
 * change the size or the time.
 */
export function versionOf(info: { ino: number; size: number; mtimeMs: number }): string {
  return `${info.ino}:${info.size}:${info.mtimeMs}`;
}

/**
 * Windows refuses to rename over a file that another process has open for a moment (antivirus
 * scanning a new file, a sync tool, the search indexer), so retry briefly before giving up.
 */
async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
    }
  }
}

/** Notes bigger than this are listed but not read into the search index. */
export const MAX_INDEXED_BYTES = 4 * 1024 * 1024;

const toPosix = (p: string) => p.split(sep).join('/');

/** Hidden files and folders (.git, .obsidian, .workwell, editor swap files) are left out. */
export function isHidden(rel: string): boolean {
  return rel.split('/').some((part) => part.startsWith('.') || part === 'node_modules' || part.endsWith('~'));
}

/**
 * A workspace folder on disk. Every path from outside is relative to it and
 * checked so it cannot reach outside the folder, including through symlinks.
 */
export class Vault {
  readonly root: string;
  private readonly realRoot: string;

  private constructor(root: string) {
    this.root = resolve(root);
    this.realRoot = realpathSync(this.root);
  }

  /** Opens (and if needed creates) a workspace, adding any missing standard folders, and starter files to a new one. */
  static async open(root: string): Promise<Vault> {
    await mkdir(root, { recursive: true });
    const v = new Vault(root);
    // Starter files go only into a new workspace, so deleting the example template keeps it deleted.
    const fresh = !existsSync(join(v.root, DIRS.workflows));
    for (const dir of Object.values(DIRS)) await mkdir(join(v.root, dir), { recursive: true });
    for (const [rel, content] of Object.entries(fresh ? starterFiles() : {})) {
      await mkdir(dirname(join(v.root, rel)), { recursive: true });
      // 'wx' fails if the file exists, so nothing of yours is replaced.
      await writeFile(join(v.root, rel), content, { flag: 'wx' }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'EEXIST') throw e;
      });
    }
    return v;
  }

  /** Absolute path for a vault-relative one. Throws if it would leave the vault. */
  resolve(rel: string): string {
    if (typeof rel !== 'string' || rel.includes('\0')) throw new VaultError('invalid', 'Invalid path');
    const abs = resolve(this.root, rel.replace(/^\/+/, ''));
    if (abs !== this.root && !abs.startsWith(this.root + sep)) throw new VaultError('outside', 'That path is outside the workspace');
    // Follow symlinks on the part that exists, so a link cannot point out of the vault.
    let probe = abs;
    while (!existsSync(probe) && probe !== this.root) probe = dirname(probe);
    const real = realpathSync(probe);
    if (real !== this.realRoot && !real.startsWith(this.realRoot + sep)) throw new VaultError('outside', 'That path is outside the workspace');
    return abs;
  }

  rel(abs: string): string {
    return toPosix(relative(this.root, abs));
  }

  /** Every visible file and folder (under a folder, or everywhere), sorted by path. */
  async list(under = ''): Promise<Entry[]> {
    const out: Entry[] = [];
    const walk = async (absDir: string): Promise<void> => {
      const items = await readdir(absDir, { withFileTypes: true }).catch(() => []);
      for (const it of items) {
        const abs = join(absDir, it.name);
        const rel = this.rel(abs);
        if (isHidden(rel)) continue;
        const info = await stat(abs).catch(() => null);
        if (!info) continue;
        if (info.isDirectory()) {
          if (it.isSymbolicLink()) continue; // never walk out of the vault, or in circles
          out.push({ path: rel, name: it.name, kind: 'dir', size: 0, mtime: info.mtimeMs });
          await walk(abs);
        } else if (info.isFile()) {
          out.push({ path: rel, name: it.name, kind: fileKind(it.name), size: info.size, mtime: info.mtimeMs });
        }
      }
    };
    await walk(this.resolve(under));
    return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
  }

  async read(rel: string): Promise<{ content: string; version: string }> {
    const abs = this.resolve(rel);
    const info = await stat(abs).catch(() => null);
    if (!info?.isFile()) throw new VaultError('not_found', `${rel} no longer exists`);
    return { content: await readFile(abs, 'utf8'), version: versionOf(info) };
  }

  async readBytes(rel: string): Promise<Buffer> {
    return readFile(this.resolve(rel));
  }

  /**
   * Writes a text file atomically (temporary file, then rename), so an agent
   * reading at the same moment never sees half a note. With expectedVersion
   * (from read), refuses to overwrite a file someone else changed since.
   */
  async write(rel: string, content: string | Uint8Array, opts: { expectedVersion?: string | null; create?: boolean } = {}): Promise<{ version: string }> {
    const abs = this.resolve(rel);
    const current = await stat(abs).catch(() => null);
    if (opts.create && current) throw new VaultError('exists', `${rel} already exists`);
    if (opts.expectedVersion != null && current && versionOf(current) !== opts.expectedVersion) {
      throw new VaultError('conflict', `${rel} was changed by someone else`);
    }
    if (opts.expectedVersion != null && !current) throw new VaultError('conflict', `${rel} was moved or deleted by someone else`);
    await mkdir(dirname(abs), { recursive: true });
    const tmp = join(dirname(abs), `.${basename(abs)}.${randomBytes(4).toString('hex')}.tmp`);
    const fh = await open(tmp, 'w', current ? current.mode & 0o777 : 0o644);
    try {
      await fh.writeFile(content);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await renameRetrying(tmp, abs).catch(async (e) => {
      await unlink(tmp).catch(() => {});
      throw e;
    });
    return { version: versionOf(await stat(abs)) };
  }

  /** A free path like "Folder/Name.md", "Folder/Name 2.md"… */
  async uniquePath(dirRel: string, fileName: string): Promise<string> {
    const ext = extname(fileName);
    const stem = fileName.slice(0, fileName.length - ext.length) || 'Untitled';
    for (let n = 1; n < 10_000; n++) {
      const candidate = toPosix(join(dirRel, n === 1 ? `${stem}${ext}` : `${stem} ${n}${ext}`));
      if (!existsSync(this.resolve(candidate))) return candidate;
    }
    throw new VaultError('exists', 'Could not find a free file name');
  }

  async createNote(dirRel: string, title: string, body?: string): Promise<string> {
    const name = safeFileName(title);
    const path = await this.uniquePath(dirRel, `${name}.md`);
    await this.write(path, body ?? '', { create: true });
    return path;
  }

  async createFolder(dirRel: string, name: string): Promise<string> {
    const path = await this.uniquePath(dirRel, safeFileName(name));
    await mkdir(this.resolve(path));
    return path;
  }

  private guard(rel: string) {
    const clean = rel.replace(/^\/+|\/+$/g, '');
    if (clean === '' || (Object.values(DIRS) as string[]).includes(clean)) {
      throw new VaultError('protected', `The ${Object.values(DIRS).join(', ')} folders can't be moved, renamed or deleted`);
    }
  }

  /** Renames or moves a file or folder. Never replaces an existing one. */
  async move(fromRel: string, toRel: string): Promise<string> {
    this.guard(fromRel);
    const from = this.resolve(fromRel);
    const to = this.resolve(toRel);
    if (!(await lstat(from).catch(() => null))) throw new VaultError('not_found', `${fromRel} no longer exists`);
    if (to === from) return this.rel(to);
    if (to.startsWith(from + sep)) throw new VaultError('invalid', 'A folder cannot be moved into itself');
    // Case-only renames on case-insensitive disks look like the target exists.
    const sameFile = from.toLowerCase() === to.toLowerCase();
    if (!sameFile && (await lstat(to).catch(() => null))) throw new VaultError('exists', `${toRel} already exists`);
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
    return this.rel(to);
  }

  /** The path to delete, checked. Deleting itself goes to the system trash (done by the desktop app). */
  checkDeletable(rel: string): string {
    this.guard(rel);
    return this.resolve(rel);
  }

  /** Saves bytes into the attachments folder beside a note and returns the link to use in that note. */
  async saveAttachment(notePath: string, fileName: string, bytes: Uint8Array): Promise<{ path: string; link: string }> {
    const noteDir = toPosix(dirname(notePath)) === '.' ? '' : toPosix(dirname(notePath));
    const dir = noteDir ? `${noteDir}/${ATTACHMENTS_DIR}` : ATTACHMENTS_DIR;
    const path = await this.uniquePath(dir, safeFileName(fileName));
    await this.write(path, bytes, { create: true });
    return { path, link: encodeURI(path.slice(noteDir ? noteDir.length + 1 : 0)) };
  }

  /** Copies files or folders from elsewhere on the computer into the workspace. */
  async importPaths(absPaths: string[], destDir: string): Promise<string[]> {
    this.resolve(destDir);
    const out: string[] = [];
    for (const src of absPaths) {
      const info = await stat(src).catch(() => null);
      if (!info) continue;
      const target = await this.uniquePath(destDir, basename(src));
      const abs = this.resolve(target);
      await mkdir(dirname(abs), { recursive: true });
      if (info.isDirectory()) await cp(src, abs, { recursive: true, errorOnExist: true, force: false });
      else await copyFile(src, abs, constants.COPYFILE_EXCL);
      out.push(target);
    }
    return out;
  }

  async exists(rel: string): Promise<boolean> {
    return Boolean(await stat(this.resolve(rel)).catch(() => null));
  }
}
