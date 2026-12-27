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

function loadComponent(name, imports) {
  const js = ts.transpileModule(fs.readFileSync('src/' + name + '.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const out = {};
  new Function('exports', 'require', js)(out, id => imports[id] ?? require(id));
  return out;
}

test('context tooltip only shows token counts for measured, estimated and over-limit usage', () => {
  const { ContextRing } = loadComponent('ContextRing', { './generationMetrics': metrics });
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const render = (messages, language = 'zh') => renderToStaticMarkup(createElement(ContextRing, { messages, language, model }));
  assert.equal(render([]), '');
  const html = render([user, reply]);
  assert.ok(html.includes('data-tooltip="300 / 1,000 tokens"'));
  assert.ok(render([user]).includes('data-tooltip="2 / 1,000 tokens"'));
  const full = render([user, { ...reply, contextTokens: 1100 }], 'en');
  assert.ok(full.includes('data-tooltip="1,100 / 1,000 tokens"'));
  assert.ok(full.includes('data-level="full"') && full.includes('stroke-dashoffset="0"'));
});

test('appearance switch forwards changes in both directions', () => {
  const { AppearanceSettings } = loadComponent('AppearanceSettings', {
    '@tauri-apps/api/core': { isTauri: () => false }, './appearance': {interfaceCopy: {zh:{}}},
    './components': { Switch: 'switch', SettingsCard: 'card', SettingsRow: 'row', SettingsDropdown: 'dropdown', ThemeSelector: 'theme' },
  });
  for (const enabled of [false,true]) {
    let value;
    const tree = AppearanceSettings({ language:'zh', contextRing:enabled, onContextRingChange: next => {value = next;} });
    const toggle = tree.props.children.props.children.find(row => row?.props?.children?.type === 'switch').props.children;
    assert.equal(toggle.props.checked, enabled);
    toggle.props.onToggle();
    assert.equal(value, !enabled);
  }
});
