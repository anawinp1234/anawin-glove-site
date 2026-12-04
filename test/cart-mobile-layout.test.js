import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import postcss from 'postcss';

const css = postcss.parse(readFileSync(new URL('../src/style.css', import.meta.url), 'utf8'));

function matchesViewport(query, { width, height }) {
  return query.split(' and ').every(condition => {
    const maximum = /^\(max-(width|height):\s*(\d+)px\)$/.exec(condition);
    if (maximum) return (maximum[1] === 'width' ? width : height) <= Number(maximum[2]);
    const widthLimit = /^\(width\s*<\s*(\d+)px\)$/.exec(condition);
    return widthLimit !== null && width < Number(widthLimit[1]);
  });
}

function declarations(selector, viewport = { width: 1440, height: 900 }) {
  const properties = new Map();
  css.walkRules(rule => {
    if (rule.parent.type === 'atrule' && !matchesViewport(rule.parent.params, viewport)) return;
    if (rule.selectors.includes(selector)) {
      rule.walkDecls(({ prop, value }) => properties.set(prop, value));
    }
  });
  return properties;
}

test('narrow cart gives the quantity control the whole flexible details column', () => {
  const narrow = { width: 320, height: 568 };
  const tracks = declarations('.cart-item', narrow).get('grid-template-columns');
  const imageWidth = declarations('.cart-item img', narrow).get('width');
  assert.equal(tracks, `${imageWidth} minmax(0, 1fr)`);
  assert.equal(declarations('.cart-item-side', narrow).get('grid-column'), '1 / -1');

  const buttons = declarations('.quantity button');
  for (const dimension of ['width', 'height']) {
    assert.ok(parseFloat(buttons.get(dimension)) >= 44, `quantity button ${dimension}`);
  }
});

test('short collapsed cart reserves scroll space for both merchandise and footer controls', () => {
  const short = { width: 320, height: 568 };
  const drawer = '.cart-drawer:not(.is-editing-service, .is-discount-open)';
  const body = declarations(`${drawer} .cart-body`, short);
  const footer = declarations(`${drawer} .cart-foot`, short);
  const checkout = declarations(`${drawer} .cart-foot > button`, short);
  assert.match(body.get('min-height'), /^min\(\d+px, \d+dvh\)$/);
  assert.equal(checkout.get('position'), 'sticky');
  assert.ok(checkout.has('bottom'));
  const extreme = { ...short, height: 240 };
  assert.equal(declarations(`${drawer} .cart-foot > button`, extreme).get('position'), 'static');
  const [top, bottom] = footer.get('scroll-padding-block').split(' ');
  assert.ok(parseFloat(top) > 0 && parseFloat(bottom) > 0);
  const editorFooter = declarations('.cart-drawer:is(.is-editing-service,.is-discount-open) .cart-foot');
  assert.equal(editorFooter.get('overflow'), 'visible');
});
