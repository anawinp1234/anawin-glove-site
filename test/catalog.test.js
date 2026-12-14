import test from 'node:test';
import assert from 'node:assert/strict';
import { breakInService, localProducts } from '../src/catalog.js';
import { createStorefrontRenderer } from '../src/storefront-render.js';
import { productPath } from '../src/seo.js';
import { warrantyParagraphs } from '../src/policy-content.js';

test('PDP product data keeps verified training descriptors and accent colors', () => {
  const expectedAccents = { black: '#d3423e', blue: '#2560ae', brown: '#9a622d' };

  const renderer = createStorefrontRenderer({ products: localProducts, breakInService });
  const shop = renderer.route('/shop');
  const expectedNames = { black: 'BR16-TR', blue: 'OB16-TR', brown: 'CL16-TR' };

  for (const product of localProducts) {
    assert.equal(product.name, expectedNames[product.id]);
    assert.ok(shop.includes(`>${product.name}</a></h3><p>10.25-inch Defensive Trainer</p>`));
    assert.ok(renderer.route(productPath(product)).includes(
      `<h1>${product.name}</h1><p class="product-descriptor">10.25-inch Defensive Trainer</p>`
    ));
    assert.equal(product.descriptor, '10.25-inch Defensive Trainer');
    assert.equal(product.accentColor, expectedAccents[product.id]);
  }
});

test('the displayed warranty duration is explicitly supported by policy content', () => {
  assert.match(warrantyParagraphs[0], /1-year limited warranty/i);
});
