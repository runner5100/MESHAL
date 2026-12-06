// Find how to start a command-line tool on this system, without a shell.
// On Windows, npm installs CLIs (codex, and claude when installed with npm) as .cmd shims. Node cannot start
// a .cmd without a shell, and going through cmd.exe would mean quoting every argument for it. npm's shim
// only runs a JavaScript file with node, so we run that file with this node directly. Native .exe installs
// (Claude Code's own Windows installer) start as they are.
import fs from "node:fs";
import path from "node:path";

export function resolveBin(bin, { platform = process.platform, env = process.env, exists = fs.existsSync, read = (f) => fs.readFileSync(f, "utf8") } = {}) {
  if (platform !== "win32") return { cmd: bin, pre: [] };
  const p = path.win32;
  const exts = (env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean).map((e) => e.toLowerCase());
  const dirs = p.isAbsolute(bin) || bin.includes("\\") || bin.includes("/") ? [""] : (env.PATH || env.Path || "").split(";").filter(Boolean);
  for (const d of dirs) {
    const base = d ? p.join(d, bin) : bin;
    for (const ext of ["", ...exts]) {
      const f = base + ext;
      if (!ext && !p.extname(bin)) continue; // "codex" alone is not a file on Windows; try codex.exe, codex.cmd, ...
      if (!exists(f)) continue;
      const e = p.extname(f).toLowerCase();
      if (e === ".cmd" || e === ".bat") {
        // npm cmd-shim: "%dp0%\node_modules\...\cli.js" %*   (older shims and hand-made ones: "%~dp0\cli.js")
        const targets = [...read(f).matchAll(/"%(?:~dp0|dp0%)\\?([^"]+?\.(?:c|m)?js|[^"]+?\.exe)"/gi)].map((x) => x[1]);
        const js = targets.find((t) => /\.(?:c|m)?js$/i.test(t));
        if (js) return { cmd: process.execPath, pre: [p.join(p.dirname(f), js)] };
        // shims for packages that ship a native program: "%dp0%\node_modules\...\claude.exe" %*
        const exe = targets.find((t) => !/(^|\\)node\.exe$/i.test(t));
        if (exe) return { cmd: p.join(p.dirname(f), exe), pre: [] };
        return { cmd: f, pre: [], shell: true }; // unknown shim: last resort
      }
      return { cmd: f, pre: [] };
    }
  }
  return { cmd: bin, pre: [] };
}
