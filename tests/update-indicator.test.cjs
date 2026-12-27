const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');
const source = fs.readFileSync('src/UpdateIndicator.tsx', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
}}).outputText;

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function mount(invoke) {
  const slots = [], events = new Map(), timers = new Set();
  let cursor;
  const hooks = {
    useState(value) {
      const i = cursor++;
      slots[i] ??= { value: typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }];
    },
    useRef(current) { return slots[cursor++] ??= { current }; },
    useEffect(effect, deps) {
      const i = cursor++, old = slots[i];
      if (old && deps.every((v, j) => Object.is(v, old.deps[j]))) return;
      old?.cleanup?.();
      slots[i] = { deps, cleanup: effect() };
    },
  };
  const env = {
    addEventListener: (name, cb) => events.set(name, cb), removeEventListener: name => events.delete(name),
    setInterval: cb => { timers.add(cb); return cb; }, clearInterval: cb => timers.delete(cb),
  };
  const modules = {
    react: hooks, 'react/jsx-runtime': { jsx: (_, props) => props },
    '@tauri-apps/api/core': { invoke },
    '@tauri-apps/api/event': { listen: async (name, cb) => { events.set(name, cb); return () => events.delete(name); } },
    './updateChannel': { readStoredUpdateChannel: () => 'release', updateChannelChangedEvent: 'channel' },
  };
  const api = {};
  new Function('exports', 'require', 'window', 'document', compiled)(api, name => modules[name], env, env);
  return {
    render() { cursor = 0; return api.UpdateIndicator({ language: 'zh', version: '1.0.0' }); },
    tick() { for (const cb of timers) cb(); },
    change(detail) { events.get('channel')({ detail }); },
    progress(version, received, total) { events.get('windows-build-download')?.({ payload: { version, kind: 'progress', received, total } }); },
  };
}

const available = { updateAvailable: true, latestVersion: '2.0.0', downloaded: false };
test('stays hidden until a channel check finds a published update', async () => {
  let published = false;
  const h = mount(async (command, args) => {
    assert.equal(command, 'check_windows_update');
    assert.deepEqual(args, { currentVersion: '1.0.0', channel: 'release' });
    return published ? available : { updateAvailable: false };
  });
  assert.equal(h.render(), null);
  await Promise.resolve();
  assert.equal(h.render(), null);
  published = true;
  h.tick();
  await Promise.resolve();
  assert.equal(h.render().phase, 'ready');
});

test('ignores stale channel checks and never displays a running build', async () => {
  const first = deferred();
  const h = mount(async (_, args) => args.channel === 'release' ? first.promise : { updateAvailable: false, buildingVersion: '3.0.0' });
  assert.equal(h.render(), null);
  h.change('nightly'); h.render();
  first.resolve(available); await first.promise; await Promise.resolve(); await Promise.resolve();
  assert.equal(h.render(), null);
});

test('only the active version drives progress; cancellation returns to ready', async () => {
  const download = deferred(), calls = [];
  const h = mount(async (command, args) => {
    calls.push(command);
    if (command === 'check_windows_update') return available;
    if (command === 'download_windows_build') { assert.equal(args.version, '2.0.0'); return download.promise; }
    if (command === 'cancel_windows_build_download') download.reject(Error('已取消下载'));
  });
  h.render(); await Promise.resolve();
  const start = h.render().onAction;
  const task = start(); await start();
  assert.equal(h.render().phase, 'downloading');
  h.progress('2.0.0', 1, 4); h.progress('3.0.0', 4, 4);
  assert.equal(h.render().percent, 25);
  await h.render().onAction(); await task;
  assert.equal(h.render().phase, 'ready');
  assert.deepEqual(calls, ['check_windows_update', 'download_windows_build', 'cancel_windows_build_download', 'check_windows_update']);
});

test('download failure can retry; installation requires another explicit click', async () => {
  let attempts = 0, installs = 0;
  const h = mount(async command => {
    if (command === 'check_windows_update') return available;
    if (command === 'download_windows_build' && ++attempts === 1) throw Error('offline');
    if (command === 'install_windows_build') { installs++; throw Error('failed'); }
  });
  h.render(); await Promise.resolve();
  await h.render().onAction(); assert.equal(h.render().phase, 'retry');
  await h.render().onAction(); assert.equal(h.render().phase, 'downloaded');
  assert.equal(installs, 0);
  await h.render().onAction(); assert.equal(h.render().phase, 'retryInstall');
  assert.equal(installs, 1);
});
