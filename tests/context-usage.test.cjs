const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const metrics = {};
new Function('exports', ts.transpileModule(fs.readFileSync('src/generationMetrics.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(metrics);
const model = { providerId: 'p', modelId: 'm', contextLength: 1000 };
const user = { role: 'user', text: 'hello', model };
const reply = { role: 'assistant', text: 'yes', contextTokens: 300 };
const usage = (messages, selected = model) => metrics.contextUsage(messages, selected);

test('empty chats and models without a valid cloud limit have no ring', () => {
  assert.equal(usage([]), null);
  for (const contextLength of [undefined, 0, -1, Infinity]) {
    assert.equal(usage([user], { ...model, contextLength }), null);
  }
});
test('latest matching total covers previous turns exactly once', () => {
  const result = usage([user, reply, user, { ...reply, contextTokens: 625 }]);
  assert.deepEqual(result, { used: 625, limit: 1000, estimated: false });
});
test('new turns estimate only the suffix and exclude failed assistant messages', () => {
  const result = usage([user,reply,user,{role:'assistant',text:'partial',streaming:true}]);
  assert.ok(result.estimated && result.used > 300 && result.used < 330);
  assert.deepEqual(usage([user,reply,user,{...reply,error:'failed'}]), usage([user,reply,user]));
});
test('changing model or provider discards incompatible token counts', () => {
  for (const change of [{modelId:'other'}, {providerId:'other'}]) {
    const result = usage([user,reply],{...model,...change,contextLength:2000});
    assert.equal(result.limit, 2000);
    assert.ok(result.estimated && result.used < 300);
  }
});
