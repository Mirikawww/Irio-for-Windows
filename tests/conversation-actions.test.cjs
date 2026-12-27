const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const source = require('node:fs').readFileSync('src/conversations.ts','utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const api = {};
const rows = new Map();
const db = { transaction() {
  const tx = { objectStore: () => ({
    put: row => rows.set(row.id, structuredClone(row)),
    delete: id => rows.delete(id),
    get: id => request(rows.get(id)),
    getAll: () => request([...rows.values()]),
  }) };
  function request(result) {
    const req = { result: structuredClone(result) };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  }
  setImmediate(() => tx.oncomplete?.());
  return tx;
}};
const indexedDB = { open() { const req = { result: db }; queueMicrotask(() => req.onsuccess()); return req; } };
new Function('exports','require','indexedDB',code)(api,require,indexedDB);
const chat = id => ({ id, title: id, messages: [{ role: 'user', text: id }] });
test('a delete follows outstanding writes and leaves other chats intact', async () => {
  rows.clear();
  await Promise.all([api.saveConversation(chat('A')),
    api.saveConversation(chat('B')), api.deleteConversation('A')]);
  assert.deepEqual((await api.loadConversations()).map(c => c.id), ['B']);
});
