/**
 * The save file store (ADR 0007): one JSON snapshot of the whole desk, written through a
 * temporary file and a rename, guarded by a lock file next to it.
 */
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type SaveFile = {
  /** The snapshot on disk when the file was opened, or null when there was no file yet. */
  saved: unknown;
  /** Writes the snapshot to a temporary file, then renames it over the old one. Throws if that fails. */
  save(snapshot: unknown): void;
  /** Lets go of the lock file. */
  release(): void;
};

/** Why Order Desk can't use a save file: the message names the file and says what to do. */
export class SaveFileError extends Error {}

/**
 * Opens the save file at `path` for a snapshot of `version`. Throws a SaveFileError, and writes
 * nothing, if the file can't be read or holds another version.
 */
export function openSaveFile(path: string, { version }: { version: number }): SaveFile {
  const lock = takeLock(path);
  let saved: unknown;
  try {
    saved = readSnapshot(path, version);
  } catch (error) {
    lock.release();
    throw error;
  }
  const temp = `${path}.tmp`;
  return {
    saved,
    save(snapshot) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(temp, JSON.stringify(snapshot));
      renameSync(temp, path);
    },
    release: lock.release,
  };
}

/**
 * Creates `<path>.lock` holding this process id, so a second Order Desk on the same file refuses
 * to start. A lock left by a process that is no longer running is taken over.
 */
function takeLock(path: string): { release(): void } {
  const lockPath = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = openSync(lockPath, "wx");
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt > 0) throw error;
      const owner = Number(readFileSync(lockPath, "utf8").trim());
      if (isRunning(owner)) {
        throw new SaveFileError(
          `Another Order Desk (process ${owner}) is already using the save file ${path}. Stop it first, or choose another save file. If no Order Desk is running, delete ${lockPath}.`,
        );
      }
      rmSync(lockPath, { force: true });
    }
  }
  let held = true;
  return {
    release() {
      if (held) rmSync(lockPath, { force: true });
      held = false;
    },
  };
}

function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readSnapshot(path: string, version: number): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new SaveFileError(
      `The save file ${path} can't be read (${(error as Error).message}). Order Desk has not changed it.`,
    );
  }
  let snapshot: unknown;
  try {
    snapshot = JSON.parse(text);
  } catch (error) {
    throw new SaveFileError(
      `The save file ${path} can't be read: it is not valid JSON (${(error as Error).message}). Order Desk has not changed it; move or delete it to start a new desk.`,
    );
  }
  const found =
    typeof snapshot === "object" && snapshot !== null && "version" in snapshot ? snapshot.version : undefined;
  if (found !== version) {
    throw new SaveFileError(
      `The save file ${path} is ${found === undefined ? "not an Order Desk snapshot (it has no version)" : `version ${JSON.stringify(found)}`}, but this Order Desk reads only version ${version}. Order Desk has not changed it; move or delete it to start a new desk.`,
    );
  }
  return snapshot;
}
