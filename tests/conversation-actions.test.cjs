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
test('pins persist without reordering recent history and unpin restores the original position', async () => {
  rows.clear();
  rows.set('old',{ ...chat('old'), updatedAt: 1 });
  rows.set('new',{ ...chat('new'), updatedAt: 2 });
  await api.setConversationPin('old', 20);
  await api.setConversationPin('new', 10);
  const groups = api.groupConversations(await api.loadConversations());
  assert.deepEqual(groups.pinned.map(c => c.id), ['old','new']);
  assert.equal(groups.regular.length, 0);
  await api.setConversationPin('old', undefined);
  await api.setConversationPin('new', undefined);
  assert.deepEqual(api.groupConversations(await api.loadConversations()).regular.map(c => c.id), ['new','old']);
});
test('a delete follows outstanding writes and leaves other chats intact', async () => {
  rows.clear();
  await Promise.all([api.saveConversation(chat('A')), api.setConversationPin('A', 1),
    api.saveConversation(chat('B')), api.deleteConversation('A')]);
  assert.deepEqual((await api.loadConversations()).map(c => c.id), ['B']);
});

test('only the pinned heading has a pin icon and each group offers the matching context actions', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const load = (file, components) => {
    const exports = {};
    const output = ts.transpileModule(require('node:fs').readFileSync(file, 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    new Function('exports', 'require', output)(exports, name => name === './components' ? components : require(name));
    return exports;
  };
  const { ConversationGroup } = load('src/ConversationGroup.tsx', load('src/components/SettingsEntry.tsx'));
  for (const pinned of [true, false]) {
    const html = renderToStaticMarkup(React.createElement(ConversationGroup, {
      pinned, title: pinned ? '置顶' : '对话', language: 'zh', currentId: 'A', chats: [chat('A'), chat('B')], expanded: pinned,
    }));
    const [heading, rest] = html.split('</h2>');
    assert.equal(heading.includes('lucide-pin'), pinned);
    assert.ok(!rest.includes('lucide-pin'));
    assert.equal(rest.includes('inert='), !pinned);
    assert.ok(rest.includes(pinned ? '>取消置顶<' : '>置顶<'));
    assert.ok(rest.includes('>删除<'));
    assert.equal(rest.match(/aria-haspopup="menu"/g).length, 2);
  }
});
