const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
function load(name, imports = {}) {
  const api = {};
  const source = fs.readFileSync('src/' + name + '.ts', 'utf8');
  const js = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
  new Function('exports', 'require', js)(api, id => imports[id]);
  return api;
}
const metrics = load('generationMetrics');
const { activeMessages, needsCompression, compressedContext, summarize } = load('contextCompression', {
  '@tauri-apps/api/core': { Channel: class {}, invoke: (...args) => request(...args) },
  './generationMetrics': metrics, './generationRequest': load('generationRequest'),
});
const model = { providerId: 'p', modelId: 'm', contextLength: 1000 };
const user = { role: 'user', text: 'prior question', model };
const reply = { role: 'assistant', text: 'prior answer', contextTokens: 850 };
const chat = {id: 'test', messages: [user, reply]};
test('85% triggers compression independently of display settings, without rounding', () => {
  assert.equal(needsCompression(chat, model), true);
  assert.equal(needsCompression({...chat, messages:[user,{...reply,contextTokens:849}]}, model), false);
  assert.equal(needsCompression(chat, {...model,contextLength:undefined}), false);
  assert.equal(needsCompression({...chat,messages:[]},model), false);
});
test('summaries replace only prior request context and preserve all markers and original messages', () => {
  const compression = compressedContext(chat, 'first summary', model);
  const next = {...chat,compression};
  assert.deepEqual(compression.markers,[2]);
  assert.equal(needsCompression(next,model), false);
  const recent = {...user,text:'new question'};
  const resumed = {...next, messages:[...chat.messages, recent]};
  const active = activeMessages(resumed);
  assert.ok(JSON.stringify(active).includes('first summary'));
  assert.ok(!JSON.stringify(active).includes('prior question'));
  assert.equal(active.at(-1),recent);
  assert.equal(metrics.contextUsage(active,model).used < 100,true);
  const again = {...resumed,messages:[...resumed.messages,reply]};
  assert.deepEqual(compressedContext(again,'second summary',model).markers,[2,4]);
  assert.deepEqual(chat.messages,[user,reply]);
  assert.equal(compressedContext(chat,'  ',model),null);
  assert.equal(compressedContext(chat,'x'.repeat(4000),model),null);
});

let request;
test('summary uses the selected provider, ignores unrelated events and never enters the visible history', async () => {
  request = async (cmd, args) => {
    assert.equal(cmd, 'generate_response');
    assert.equal(args.modelId, 'm');
    assert.equal(args.providerId, 'p');
    assert.equal(args.messages.length, 3);
    const emit = data => args.onEvent.onmessage({conversationId: 'test', requestId: 'summary', ...data});
    emit({kind:'delta',delta:'wrong',requestId:'other'});
    emit({kind:'delta',delta:'wrong',conversationId:'other'});
    emit({kind:'delta',delta:'useful '});
    emit({kind:'delta',delta:'summary'});
    emit({kind:'done'});
  };
  const result = await summarize(chat, model, 'summary', new AbortController().signal);
  assert.deepEqual(result, {markers:[2],summary:'useful summary'});
  assert.equal(chat.messages.length,2);
});
test('cancellation and errors leave history intact', async () => {
  const controller = new AbortController();
  request = async () => controller.abort();
  await assert.rejects(summarize(chat,model,'summary',controller.signal), {name:'AbortError'});
  request = async () => { throw Error('offline'); };
  await assert.rejects(summarize(chat,model,'summary', new AbortController().signal), /offline/);
  assert.equal(chat.compression, undefined);
});
