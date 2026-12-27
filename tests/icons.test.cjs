const assert = require('node:assert/strict');
const test = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { icons, load } = require('./load-icons.cjs');

test('interface icons preserve dimensions, accessibility and custom CSS classes', () => {
  for (const [name, Icon] of Object.entries(icons)) {
    const markup = renderToStaticMarkup(React.createElement(Icon, { size: 16, className: 'sample' }));
    assert.match(markup, /viewBox="0 0 24 24" width="16" height="16"/);
    assert.ok(markup.includes('data-icon="' + name + '"'));
    assert.ok(markup.includes('class="irio-icon sample"'));
    assert.ok(markup.includes('aria-hidden="true"'));
    assert.ok(markup.includes('vector-effect="non-scaling-stroke"'));
    assert.ok(markup.includes('stroke-width="1.5"'));
    assert.ok(renderToStaticMarkup(React.createElement(Icon, { size: 14 })).includes('stroke-width="1.35"'));
  }
});

test('brand artwork keeps its local paint references and falls back to the custom model icon', () => {
  const brands = load('modelBrands.tsx');
  const { ModelIcon } = load('ModelIcon.tsx', { './modelBrands': brands, './index': icons });
  for (const [index, brand] of brands.modelBrands.entries()) {
    const markup = renderToStaticMarkup(brand.render('test-' + index));
    assert.match(markup, /^<svg /);
    for (const [,ref] of markup.matchAll(/url\(#([^)]+)\)/g)) {
      assert.ok(markup.includes('id="' + ref + '"'), ref);
    }
  }
  const render = model => renderToStaticMarkup(React.createElement(ModelIcon, { model }));
  assert.match(render('gpt-4.1'), /OpenAI/);
  assert.match(render('unknown-test-model'), /data-icon="Model"/);
});
