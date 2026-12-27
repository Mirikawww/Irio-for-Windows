const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');

function load(file, imports, storage) {
  const source = fs.readFileSync('src/' + file + '.ts', 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText;
  const api = {};
  new Function('exports', 'require', 'localStorage', js)(api, name => imports[name], storage);
  return api;
}

test('composer lists enabled models once per provider without exposing credentials or key slots', async () => {
  const store = load('providerStore', { '@tauri-apps/api/core': { isTauri: () => false } });
  const base = { id: 'example', name: 'Example Primary', enabled: true, apiKey: 'fixture',
    modelCache: { models: ['a','b','a'], disabledModels: ['b'], metadata: { a: { contextLength: 128000 } } } };
  store.providerStore.previewProviders = [base,
    { ...base, id: 'example:key:1', name: 'Example Backup' },
    { ...base, id: 'disabled', enabled: false }, { ...base, id: 'empty', apiKey: '' }];
  assert.deepEqual(await store.loadComposerModels(), [
    { providerId: 'example', provider: 'Example Primary', modelId: 'a', name: 'a', contextLength: 128000 },
    { providerId: 'example:key:1', provider: 'Example Backup', modelId: 'a', name: 'a', contextLength: 128000 },
  ]);
});

test('old selections follow the split provider and new choices omit key indexes', () => {
  const models = ['example', 'example:key:1'].map(providerId => ({ providerId, modelId: 'a' }));
  for (const index of [0, 1]) {
    let value = { providerId: 'example', keyIndex: index, modelId: 'a', effort: 'Medium' };
    const storage = { getItem: () => JSON.stringify(value), setItem: (_, text) => { value = JSON.parse(text); } };
    const hooks = { useState: initial => [typeof initial === 'function' ? initial() :
      Array.isArray(initial) ? models : 'ready', () => {}], useEffect: () => {} };
    const selection = load('modelSelection', { react: hooks, './components/EffortSlider': { effortLevels: ['Medium'] } }, storage);
    const state = selection.useModelSelection(false);
    assert.equal(state.selected, models[index]);
    state.choose(state.selected, 'Medium');
    assert.deepEqual(value, { ...models[index], effort: 'Medium' });
    assert.equal(selection.useModelSelection(false).selected, models[index]);
  }
});
