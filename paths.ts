import * as fs from "node:fs/promises";
import * as path from "node:path";
export function requireSafe(ok: unknown): asserts ok {
  if (!ok) throw Error("denied");
}
export function component(name: string) {
  requireSafe(name.toLowerCase() !== "btw-aside");
  requireSafe(
    !/[<>:"|?*\x00-\x1f]|[ .]$/.test(name) &&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name),
  );
  requireSafe(
    !/^(\.|node_modules$|appdata$|user data$|firefox$|chromium$|chrome$|edge$|profiles$|key4\.db|web data|history$|local storage|session storage|windows$|system32$|keychains?$|credentials?|secrets?|auth\.json|id_(rsa|ed25519|ecdsa|dsa)|login data|cookies|local state|places\.sqlite|logins\.json|known_hosts)|\.(pem|pfx|key|kdbx|p12|ppk|jks|sqlite|db)$/i.test(
      name,
    ),
  );
}
export async function projectPath(
  cwd: string,
  raw: unknown,
  signal: AbortSignal,
  allowNew = false,
) {
  // Reject redirected working directories, including replaced project roots.
  requireSafe(!path.resolve(cwd).startsWith("\\\\"));
  const root = await fs.realpath(cwd);
  requireSafe(
    !root.split(path.sep).some((part) => part.toLowerCase() === "btw-aside"),
  );
  requireSafe(path.relative(root, path.resolve(cwd)) === "");
  requireSafe(root !== path.parse(root).root && !root.startsWith("\\\\"));
  requireSafe(
    !/(?:^|[\\/])(?:\.ssh|\.pi|\.aws|\.gnupg|AppData|Keychains|User Data|\.mozilla|\.config[\\/](?:chromium|google-chrome))(?:[\\/]|$)/i.test(
      root,
    ),
  );

  requireSafe(
    typeof raw === "string" &&
      !path.isAbsolute(raw) &&
      !raw.startsWith("\\") &&
      !raw.includes(":"),
  );
  const pieces = raw.split(/[\\/]/).filter((x) => x && x !== ".");
  requireSafe(pieces.length < 64);
  async function inspect(file: string) {
    signal.throwIfAborted();
    const rel = path.relative(root, file);
    requireSafe(!path.isAbsolute(rel) && !rel.startsWith(".."));
    const stat = await fs.lstat(file);
    requireSafe(
      !stat.isSymbolicLink() &&
        (stat.isDirectory() || (stat.isFile() && stat.nlink === 1)),
    );
    requireSafe((await fs.realpath(file)) === file);
    return stat;
  }
  let target = root,
    exists = true;
  for (const part of pieces) {
    component(part);
    target = path.join(target, part);
    try {
      await inspect(target);
    } catch (err) {
      if (
        allowNew &&
        part === pieces.at(-1) &&
        target === path.join(root, ...pieces) &&
        (err as NodeJS.ErrnoException).code === "ENOENT"
      ) {
        await inspect(path.dirname(target));
        exists = false;
      } else throw err;
    }
  }
  let bytes = 0;
  async function readFile(file: string) {
    const st = await inspect(file);
    requireSafe(
      st.isFile() &&
        st.size <= 1024 * 1024 &&
        (bytes += st.size) <= 8 * 1024 * 1024,
    );
    const fd = await fs.open(file, "r");
    try {
      const opened = await fd.stat();
      requireSafe(
        opened.isFile() &&
          opened.dev === st.dev &&
          opened.ino === st.ino &&
          opened.nlink === 1,
      );
      await inspect(file);
      const buf = Buffer.alloc(st.size);
      let pos = 0;
      while (pos < buf.length) {
        signal.throwIfAborted();
        const { bytesRead } = await fd.read(buf, pos, buf.length - pos, pos);
        if (!bytesRead) break;
        pos += bytesRead;
      }
      const b = buf.subarray(0, pos);
      requireSafe(!b.includes(0));
      return b;
    } finally {
      await fd.close();
    }
  }
  return {
    root,
    target,
    exists,
    inspect,
    readFile,
    overBudget: () => bytes > 8388608,
  };
}
