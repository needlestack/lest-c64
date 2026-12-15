// vice.mjs -- the ONE way this project builds a disk, launches VICE, talks to its monitor and cleans up.
//
// Seven scripts used to do each of these their own way, and the differences were bugs:
//   * bin/x64sc is a shell WRAPPER whose child is the real emulator, so killing the spawned pid left
//     the emulator running. Some tools then cleaned up with `pkill -f x64sc` (closing a VICE the user
//     had open), probe.mjs killed every x64sc that appeared during its run (a concurrent run's too),
//     and NONE survived Ctrl-C or a crash without leaking one.
//   * symbol files were read without checking they came from the build just run.
//   * the text-monitor session code existed twice, the launch flags four times.
// Everything here is shared; a tool keeps only what is specific to its job.
//
// Exports:
//   ROOT, X64                      paths
//   parseEnv(str, base)            "IDOLSEAT=1 FOO" -> an env object (bare FOO means FOO=1)
//   buildDisk(envStr, d64)         run build-iray.mjs to d64; returns { out, syms, addrOf } or exits.
//                                  syms comes from iray.syms.json only if it was written BY THIS build.
//   portHeld(port)                 pids listening on a TCP port ('' if none)
//   freePort()                     a TCP port no one is listening on, from the OS, for VICE's monitor
//   LAUNCH_FLAGS                   the drive/loader flag set every warp run needs (see the note)
//   launch(args, opts)             spawn x64sc in its own process group; returns { pid, kill }.
//                                  The group is killed on normal exit, Ctrl-C, SIGTERM, an uncaught
//                                  error, or when opts.hardCapMs expires -- never anything else.
//   runToExit(args, capMs)         launch, wait for the emulator to exit by itself (or the cap), clean up
//   textMonitor(port)              a persistent text-monitor connection: { cmd, mem, pcOf, resume, close }
//   session(port, cmds)            one-shot: connect (stops the CPU), run cmds, resume
import { fileURLToPath } from 'url';   // a FILE path: .pathname is URL-encoded (a space is %20)
import { execSync, spawn } from 'child_process';
import { readFileSync, statSync, writeFileSync, mkdtempSync, openSync, existsSync, mkdirSync, readdirSync } from 'fs';
import net from 'net';
import { tmpdir, homedir } from 'os';
import { join } from 'path';

// LEST_ROOT: the tree to build and run, when it isn't this one. regress.sh points THIS tree's tools
// at the base revision's worktree, so both sides are measured by one tool set and a tool change in
// the working tree (a new VICE path, 2026-10-15) can't make the base side fail.
export const ROOT = process.env.LEST_ROOT || fileURLToPath(new URL('..', import.meta.url));
// WINDOWS (2026-12-10): the same tools run there; IS_WIN marks the places that differ (the VICE path,
// the port check, the kill, the config header). Windows has no standard install path, so there the
// default is x64sc.exe on the PATH; X64SC names it otherwise.
export const IS_WIN = process.platform === 'win32';
// HEADLESS BY DEFAULT on the Mac (2026-12-11, the user: a regression's 50 runs each took focus). The tools run a
// VICE 3.10 configured --enable-headlessui: it has no UI at all, so it can never open a window or take
// focus. Built once in ~/Dev/vice-headless (README.md, Building). Checked against 3.9 before the switch:
// vprof's 300-frame level-1 spin identical to the cycle in every routine (only the VIC's stolen cycles
// moved, by ~40 in 300k), and an -exitscreenshot byte-identical.
// VICESHOW=1 runs the windowed 3.9 app instead, to watch a run; X64SC=<path> names any other VICE.
const VICE_HEADLESS = join(homedir(), 'Dev/vice-headless/vice-3.10/src/x64sc');
const VICE_WINDOWED = '/Applications/vice-arm64-gtk3-3.9/bin/x64sc';
export const X64 = process.env.X64SC || (IS_WIN ? 'x64sc.exe'
  : process.env.VICESHOW === '1' ? VICE_WINDOWED : VICE_HEADLESS);
// The headless build ships no ROMs: it takes Homebrew VICE's (`brew install vice`; the same ROM files).
// Read once here rather than per launch; `brew --prefix vice` is a subprocess.
// Any build under a vice-headless folder counts (X64SC may name another copy of it).
const HEADLESS = X64.includes('vice-headless');
const ROM_DIR = HEADLESS ? execSync('brew --prefix vice').toString().trim() + '/share/vice' : null;

export const parseEnv = (str, base = process.env) => {
  const env = { ...base };
  for (const kv of (str ?? '').split(/\s+/).filter(Boolean)) { const [k, v] = kv.split('='); env[k] = v ?? '1'; }
  return env;
};

export const buildDisk = (envStr, d64) => {
  const env = parseEnv(envStr, { ...process.env, D64: d64 });
  const t0 = Date.now() - 1000;          // allow for filesystem timestamp granularity
  let out = '';
  try { out = execSync('node src/build-iray.mjs 2>&1', { cwd: ROOT, env }).toString(); }
  catch (e) { out = (e.stdout ?? '').toString() + (e.stderr ?? '').toString(); }
  if (!out.split('\n').some(l => l.startsWith('ok:'))) {
    console.error('BUILD FAILED:\n  ' + out.trim().split('\n').slice(-6).join('\n  '));
    process.exit(1);
  }
  // FRESH SYMBOLS ONLY. compact.mjs rewrites iray.syms.json on every build (and deletes it when it
  // cannot produce correct addresses), so a file older than this build is from some other build.
  const symPath = join(ROOT, 'build/iray.syms.json');
  let syms = null;
  try { if (statSync(symPath).mtimeMs >= t0) syms = JSON.parse(readFileSync(symPath, 'utf8')); } catch {}
  const addrOf = n => {
    if (!syms) throw new Error('no iray.syms.json from this build -- compaction did not write one');
    if (!(n in syms)) throw new Error(`no label ${n} in this build`);
    return syms[n];
  };
  return { out, syms, addrOf };
};

// Windows has no lsof: netstat -ano lists "TCP  127.0.0.1:6510  0.0.0.0:0  LISTENING  pid"
export const portHeld = port => IS_WIN
  ? [...new Set(execSync('netstat -ano -p TCP').toString().split('\n').map(l => l.trim().split(/\s+/))
      .filter(f => f[3] === 'LISTENING' && f[1]?.endsWith(':' + port)).map(f => f[4]))].join('\n')
  : execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -t 2>/dev/null || true`).toString().trim();

// A port for one run's monitor, from the OS: listen on port 0, read the port it handed out, close.
// Every tool used a FIXED port (6510, or one derived from the pid), so a run could start while the
// last run's emulator was still letting go of it -- three of one suite's recordings failed with
// "port 6510 is held" on 2026-12-11 -- and none could run beside another, or beside an interactive
// VICE with its monitor on. Each run asks for its own now. (Between the close and VICE's bind the
// port could in principle be handed to someone else. The OS picks from a range of thousands --
// roughly in rotation on Windows, at random on macOS -- so a reuse within those milliseconds is not a
// practical worry on either.)
//
// What this gives up: a FIXED port, refused while held, also caught an emulator LEAKED by an earlier
// run (probe.mjs: one cost an afternoon of reads from the wrong machine). A fresh port can never
// connect to a leaked emulator, which was the harm; but leaked ones no longer stop the next run
// either. If runs slow down or the machine fills up: pgrep -fl x64sc.
export const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.unref();
  s.on('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

// THE DRIVE FLAGS (see probe.mjs's 2026-09-25 note): Krill's loader talks to a REAL 1541, so the true
// drive is ON and the kernal-trap loader OFF -- with the trap loader the boot stalls after the quote
// screen. -autostart-handle-tde makes autostart use that drive. Passed explicitly every time because
// VICE drops at-default resources from vicerc. NO WINDOW: the headless build has none (see X64), and its
// command line knows no -minimized; the windowed 3.9 (VICESHOW=1) starts visible, to watch a run.
// The trap device flag was renamed in 3.10: +virtualdev8 there is +trapdevice8 (same resource).
// PAL=1: run VICE as a PAL machine. The DISK is the same either way: since 2026-11-15 the game detects a PAL
// C64 at boot (the KERNAL's $02a6), so `PAL=1 node tools/fpsr.mjs "" suite` tests the one disk on PAL.
export const LAUNCH_FLAGS = [process.env.PAL === '1' ? '-pal' : '-ntsc', '-drive8truedrive',
  HEADLESS ? '+trapdevice8' : '+virtualdev8', '-autostart-handle-tde'];

// ---- process-group lifetime: one registry, cleaned on every way out ----
const live = new Set();
const killAll = () => { for (const k of [...live]) k(); };
let hooked = false;
const hookExit = () => {
  if (hooked) return; hooked = true;
  process.on('exit', killAll);                               // process.kill is synchronous: safe here
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(sig, () => { killAll(); process.exit(sig === 'SIGINT' ? 130 : 143); });
  process.on('uncaughtException', e => { killAll(); console.error(e?.stack ?? e); process.exit(1); });
  process.on('unhandledRejection', e => { killAll(); console.error(e?.stack ?? e); process.exit(1); });
};

// ---- Windows: the emulator on a desktop of its own ----
// A test VICE took the keyboard focus for its whole run even with -minimized (and windowsHide did not
// stop it: GTK activates the window after its first ShowWindow), so a key typed elsewhere during a
// suite went into the emulated C64 -- into the run. deskspawn.exe starts it on a separate desktop that
// is never displayed: nothing there can take this one's focus or input. It waits for VICE and exits
// with its code, hands VICE its stdout/stderr, and VICE is its child, so lifetimes, logs and the
// taskkill /T below are unchanged. The monitor, warp and screenshots work from VICE's own frame
// buffer: a still taken there is byte-identical to one taken on screen (2026-12-11).
// Built here on first use with the C# compiler in every Windows' .NET Framework 4; if that fails the
// launch falls back to the plain one, with a warning. VICESHOW=1 shows the emulator as before.
let deskExe;
const deskSpawn = () => {
  if (deskExe !== undefined) return deskExe;
  deskExe = null;
  if (!IS_WIN || process.env.VICESHOW === '1') return deskExe;
  try {
    const src = join(ROOT, 'tools', 'deskspawn.cs'), exe = join(ROOT, 'build', 'tmp', 'deskspawn.exe');
    let fresh = false;
    try { fresh = statSync(exe).mtimeMs >= statSync(src).mtimeMs; } catch {}
    if (!fresh) {
      mkdirSync(join(ROOT, 'build', 'tmp'), { recursive: true });
      const fw = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64');
      const v4 = readdirSync(fw).filter(d => /^v4\./.test(d)).sort().pop();
      execSync(`"${join(fw, v4, 'csc.exe')}" /nologo /out:"${exe}" "${src}"`, { stdio: 'pipe' });
    }
    deskExe = exe;
  } catch (e) {
    console.error(`vice.mjs: no deskspawn (${String(e.message).split('\n')[0]}): VICE will open on this desktop and may take the focus`);
  }
  return deskExe;
};

// opts: { config: path|true (a private empty vicerc; default true), log: path, hardCapMs, label }
// A PRIVATE config by default: the user's vicerc may enable a monitor on a port this run needs, or
// carry settings that change what the run measures.
export const launch = (args, opts = {}) => {
  hookExit();
  let cfgArgs = [];
  if (opts.config !== false) {
    const cfg = typeof opts.config === 'string' ? opts.config : join(mkdtempSync(join(tmpdir(), 'vice-')), 'vice.cfg');
    // no settings. On Windows, VICE 3.9 puts up a "no version tag found in configuration file" dialog
    // for an EMPTY file on every launch, so there it gets the version header and nothing else
    writeFileSync(cfg, IS_WIN ? '[Version]\nConfigVersion=3.9\n' : '');
    cfgArgs = ['-config', cfg];
  }
  const out = opts.log ? openSync(opts.log, 'w') : 'ignore';
  // Only the headless build is checked: a bare name (Windows' x64sc.exe) is looked up on the PATH, and
  // any other path fails loudly enough in spawn.
  if (HEADLESS && !existsSync(X64)) {
    console.error(`no VICE at ${X64} -- build it as README.md says (or VICESHOW=1 for the windowed 3.9)`);
    process.exit(2);
  }
  const romArgs = ROM_DIR ? ['-directory', ROM_DIR] : [];
  // -config MUST BE THE FIRST ARGUMENT. VICE ignores it anywhere else, then reads the user's own
  // ~/.config/vice/vicerc -- and if that says SaveResourcesOnExit=1, SAVES each run's
  // test flags into it. 2026-12-11: a wrapper that put -directory first left the user's VICE with 3.10's
  // ROM directory, no sound and a PAL video chip.
  // (deskspawn passes its arguments through in order, so -config stays first.)
  const desk = deskSpawn();
  const proc = desk ? spawn(desk, ['lestvice', X64, ...cfgArgs, ...romArgs, ...args], { stdio: ['ignore', out, out], detached: true })
    : spawn(X64, [...cfgArgs, ...romArgs, ...args], { stdio: ['ignore', out, out], detached: true });
  let dead = false, cap = null;
  const kill = () => {
    if (dead) return; dead = true; live.delete(kill);
    if (cap) clearTimeout(cap);   // THIS run's cap only: left armed, it killed the next run and the whole
                                  // tool (endcheck, 2026-11-19: run 1's 90 s cap fired inside run 2)
    // the WHOLE group: wrapper and emulator. Windows has no process groups to signal; taskkill /T
    // takes the process and its children (synchronous, so still safe in the 'exit' handler)
    if (IS_WIN) { try { execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' }); } catch {} }
    else try { process.kill(-proc.pid, 'SIGKILL'); } catch {}
  };
  live.add(kill);
  proc.on('exit', () => { /* the wrapper exited; the group may not have -- kill() still sweeps it */ });
  if (opts.hardCapMs) {
    cap = setTimeout(() => { console.error(`HARD CAP${opts.label ? ' (' + opts.label + ')' : ''}: killed after ${opts.hardCapMs / 1000}s`); kill(); process.exit(3); }, opts.hardCapMs);
    cap.unref?.();
  }
  return { pid: proc.pid, proc, kill };
};

// For screenshot-style runs that end themselves (-limitcycles / -exitscreenshot): wait for the
// emulator to exit, or kill it at the cap; either way nothing is left behind.
export const runToExit = (args, capMs, opts = {}) => new Promise(res => {
  const v = launch(args, { ...opts, hardCapMs: 0 });
  const t = setTimeout(() => { v.kill(); res(false); }, capMs);
  v.proc.on('exit', () => { clearTimeout(t); v.kill(); res(true); });
});

// ---- the text monitor (-remotemonitor) ----
// VICE's text monitor sends NOTHING on connect; the first reply is "(C:$xxxx) <output>(C:$yyyy) "
// and each later one "<output>(C:$yyyy) ". A connection stops the CPU; `x` resumes it, and a
// checkpoint hit stops it again with a fresh prompt on the same socket. So: one persistent socket,
// every command waits for the closing prompt, and the caller decides when to resume.
// C: is the computer; 8: (9:...) is a DRIVE's CPU after `device 8:`, whose prompt differs
const PR = /\((?:C|\d+):\$([0-9a-f]{4})\) $/;
export const textMonitor = async (port, { connectTries = 160, replyMs = 60000 } = {}) => {
  let sock;
  for (let k = 0; ; k++) {
    try { await new Promise((res, rej) => { sock = net.connect(port, '127.0.0.1', res); sock.on('error', rej); }); break; }
    catch { if (k >= connectTries) throw new Error(`no text monitor on port ${port}`); await new Promise(r => setTimeout(r, 250)); }
  }
  let buf = '', waiter = null;
  sock.on('data', d => { buf += d.toString(); waiter?.(); });
  const until = () => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('monitor reply timeout')), replyMs);
    waiter = () => { const m = PR.exec(buf); if (m) { clearTimeout(t); const o = buf; buf = ''; waiter = null; res(o); } };
    waiter();
  });
  const cmd = async c => { buf = ''; sock.write(c + '\n'); return until(); };
  // m a b -> bytes; the dump lines look like ">C:e000  20 20 20 20  20 ...   ascii"
  const mem = async (a, n) => {
    const o = await cmd(`m ${a.toString(16)} ${(a + n - 1).toString(16)}`), b = [];
    for (const l of o.split('\n')) {
      const m = /^>(?:C|\d+):[0-9a-f]{4}\s+((?:[0-9a-f]{2}\s+){1,16})/i.exec(l);   // C: or a drive's 8:
      if (m) b.push(...m[1].trim().split(/\s+/).map(h => parseInt(h, 16)));
    }
    return b.slice(0, n);
  };
  const pcOf = reply => parseInt((PR.exec(reply) ?? [0, 'ffff'])[1], 16);
  // resume: let the CPU run and drop the connection (the next connect stops it again)
  const resume = () => { try { sock.write('x\n'); } catch {} setTimeout(() => { try { sock.destroy(); } catch {} }, 50); };
  return { cmd, mem, pcOf, resume, close: () => { try { sock.destroy(); } catch {} } };
};
// One-shot: connect (stopping the CPU), run cmds, resume. Returns each command's output.
export const session = async (port, cmds, opts) => {
  const m = await textMonitor(port, opts), out = [];
  for (const c of cmds) out.push(await m.cmd(c));
  m.resume();
  return out;
};
