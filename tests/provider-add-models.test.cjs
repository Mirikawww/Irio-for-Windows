const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const text = require('node:fs').readFileSync('src/ProviderSettings.tsx', 'utf8');
const source = text.slice(text.indexOf('  async function addProvider('), text.indexOf('  function saveModelCache('));
const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const provider = { id: 'new', enabled: true, apiKey: 'fixture', protocol: 'RESPONSES', endpoint: 'https://example.com' };
function setup(saved, invoke) {
  const store = { pendingWrite: Promise.resolve() };
  const cache = [], errors = [], latest = { current: [] };
  const env = { latestProviders: latest, pickAvatarHue: () => 12, providerStore: store,
    isTauri: () => true, invoke, mounted: { current: true }, refreshing: { current: new Set() },
    setFetchingIds() {}, setModelError: error => errors.push(error), modelQueryIdentity: JSON.stringify,
    saveModelCache: (item, result) => cache.push([item.id, result.models]),
    persist: async items => { latest.current = items; return saved; } };
  const add = new Function(...Object.keys(env), code + '\nreturn addProvider;')(...Object.values(env));
  return { add, store, cache, errors };
}
test('adding a provider starts one background refresh only after persistence', async () => {
  let finish;
  const calls = [];
  const h = setup(true, (command, args) => {
    calls.push([command, args]);
    return new Promise(resolve => { finish = resolve; });
  });
  const saved = h.add(provider);
  assert.deepEqual(calls, []);
  assert.equal(await saved, true);
  await Promise.resolve();
  assert.deepEqual(calls, [['fetch_provider_models', { providerId: 'new', endpoint: provider.endpoint, protocol: 'RESPONSES' }]]);
  finish({status:'loaded', models:['example']});
  await h.store.pendingWrite;
  assert.deepEqual(h.cache, [['new', ['example']]]);
});
test('disabled, keyless and unsaved providers do not request models', async () => {
  let calls = 0;
  for (const [saved, item] of [[false,provider],[true,{...provider,apiKey:''}],[true,{...provider,enabled:false}]]) {
    const h = setup(saved, () => calls++);
    assert.equal(await h.add(item), saved);
    await h.store.pendingWrite;
  }
  assert.equal(calls, 0);
});
test('refresh failure leaves the new provider saved and reports the failure', async () => {
  const h = setup(true, async () => { throw Error('offline'); });
  assert.equal(await h.add(provider), true);
  await h.store.pendingWrite;
  assert.ok(h.errors.some(Boolean));
  assert.equal(h.cache.length, 0);
});
