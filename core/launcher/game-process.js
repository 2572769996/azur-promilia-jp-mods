'use strict';
// Keep the official launcher's checks/arguments and detach only the JP game
// process created inside its game-start handler. No shell command is built.
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const GAME_EXE = 'AzurPromiliaJP.exe';
const START_ARG = '-start=azurpromilia_launcher';

function startArgs(args) {
  const out = [...(args || [])];
  if (!out.some((v) => typeof v === 'string' && /^-start=/i.test(v))) out.push(START_ARG);
  return out;
}

function install({ childProcess, shell, log = () => {} }) {
  const scope = new AsyncLocalStorage();
  const originalSpawn = childProcess.spawn;
  const originalExecFile = childProcess.execFile;
  const originalOpenPath = shell.openPath;
  const normalized = (file) => {
    if (typeof file !== 'string') return '';
    const full = path.resolve(file);
    return process.platform === 'win32' ? full.toLowerCase() : full;
  };
  const context = (file) => {
    const ctx = scope.getStore();
    return ctx && normalized(file) === normalized(ctx.exe) ? ctx : null;
  };
  const detached = (file, args, options, ctx) => {
    const child = originalSpawn.call(childProcess, file, startArgs(args), {
      ...options, cwd: options.cwd || path.dirname(ctx.exe), shell: false,
      detached: true, stdio: 'ignore', windowsHide: options.windowsHide === true,
    });
    child.once('spawn', () => {
      ctx.started = true;
      child.unref();
      log(`Started the game independently of the launcher (pid ${child.pid}).`);
    });
    // The official handler also observes this error. This listener keeps a
    // detached child safe when the caller uses shell.openPath instead.
    child.on('error', (e) => log(`The detached game process could not start: ${e.message}`));
    return child;
  };

  childProcess.spawn = function (file, args, options) {
    const ctx = context(file);
    if (!ctx) return originalSpawn.apply(this, arguments);
    if (!Array.isArray(args)) { options = args || {}; args = []; }
    return detached(file, args, options || {}, ctx);
  };

  childProcess.execFile = function (file, args, options, callback) {
    const ctx = context(file);
    if (!ctx) return originalExecFile.apply(this, arguments);
    if (!Array.isArray(args)) { callback = options; options = args; args = []; }
    if (typeof options === 'function') { callback = options; options = {}; }
    const child = detached(file, args, options || {}, ctx);
    // The current official launcher uses events, but preserve the callback
    // overload too. Captured output is intentionally empty (no parent pipes).
    if (typeof callback === 'function') {
      let done = false;
      const finish = (error) => {
        if (done) return;
        done = true;
        const empty = options && options.encoding === 'buffer' ? Buffer.alloc(0) : '';
        callback(error, empty, empty);
      };
      child.once('error', finish);
      child.once('close', (code, signal) => {
        const e = code || signal ? Object.assign(new Error(`Game exited (${code === null ? signal : code}).`), { code, signal }) : null;
        finish(e);
      });
    }
    return child;
  };

  shell.openPath = function (file) {
    const ctx = context(file);
    if (!ctx) return originalOpenPath.apply(this, arguments);
    return new Promise((resolve) => {
      let child;
      try { child = detached(file, [], {}, ctx); } catch (e) { resolve(e.message); return; }
      child.once('spawn', () => resolve(''));
      child.once('error', (e) => resolve(e.message));
    });
  };

  return {
    async run(data, listener) {
      const name = data && typeof data.name === 'string' ? data.name.replace(/\.exe$/i, '') + '.exe' : '';
      if (name.toLowerCase() !== GAME_EXE.toLowerCase() || !data || typeof data.path !== 'string' || !path.isAbsolute(data.path)) {
        return { result: await listener(), started: false };
      }
      const ctx = { exe: path.join(data.path, GAME_EXE), started: false };
      const result = await scope.run(ctx, listener);
      return { result, started: ctx.started };
    },
  };
}

// Never close on a mere Start click, a failed official check, a rejected launch,
// or a game which has already exited. Re-read the preference after the delay.
function closeAfterStart({ result, started }, { app, enabled, gameRunning, log = () => {}, schedule = setTimeout }) {
  if (result !== true || !started || !enabled()) return null;
  const timer = schedule(() => {
    if (!enabled() || !gameRunning()) return;
    log('Closing the launcher after a successful independent game start.');
    app.quit();
  }, 2000);
  if (timer && timer.unref) timer.unref();
  return timer;
}

module.exports = { install, startArgs, closeAfterStart };
