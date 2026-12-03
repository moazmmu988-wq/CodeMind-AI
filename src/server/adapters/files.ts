import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

/** Content storage port (files of a project). A Cloudflare R2 adapter could implement the same interface. */
export interface FileStore {
  write(projectId: string, path: string, data: Buffer | string): Promise<void>;
  read(projectId: string, path: string): Promise<Buffer | null>;
  remove(projectId: string, path: string): Promise<void>;
  removeProject(projectId: string): Promise<void>;
}

const ID_RE = /^[0-9a-f-]{36}$/;

export function fsFileStore(root: string): FileStore {
  const base = resolve(root);
  const loc = (projectId: string, path: string) => {
    if (!ID_RE.test(projectId)) throw new Error("bad project id");
    const dir = join(base, projectId);
    const full = resolve(dir, path);
    // Defense in depth: callers already validated the path.
    if (!full.startsWith(dir + sep)) throw new Error("path escapes project directory");
    return full;
  };
  return {
    async write(projectId, path, data) {
      const full = loc(projectId, path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, data);
    },
    async read(projectId, path) {
      try {
        const full = loc(projectId, path);
        if (!(await stat(full)).isFile()) return null;
        return await readFile(full);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async remove(projectId, path) { await rm(loc(projectId, path), { force: true }); },
    async removeProject(projectId) {
      if (!ID_RE.test(projectId)) throw new Error("bad project id");
      await rm(join(base, projectId), { recursive: true, force: true });
    },
  };
}
