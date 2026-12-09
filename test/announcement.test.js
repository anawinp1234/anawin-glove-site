import test from 'node:test';
import assert from 'node:assert/strict';
import { announcement } from '../src/announcement.js';
import { breakInService, localProducts } from '../src/catalog.js';
import { createStorefrontRenderer } from '../src/storefront-render.js';

const renderer = config => createStorefrontRenderer({
  products: localProducts,
  breakInService,
  announcement: config
});

test('the Black Friday announcement appears above the header when enabled', () => {
  const html = renderer(announcement).header();
  assert.equal(announcement.message, 'CHRISTMAS SALE: $20 OFF ALL GLOVES WITH CODE ELFONTHESHELF · FREE U.S. SHIPPING');
  assert.ok(html.startsWith('<a class="skip-link" href="#main-content" data-skip-link>Skip to content</a><div class="site-header-stack"><aside class="announcement-bar"'));
  assert.match(html, /<aside class="announcement-bar" aria-label="Store announcement"><p>CHRISTMAS SALE: \$20 OFF ALL GLOVES WITH CODE ELFONTHESHELF · FREE U\.S\. SHIPPING<\/p><\/aside>/);
  assert.ok(html.indexOf(announcement.message) < html.indexOf('<header class="site-header">'));
  assert.equal(announcement.enabled, true);
});

test('the disabled announcement removes its markup without changing the header', () => {
  const enabled = renderer(announcement).header();
  const disabled = renderer({ ...announcement, enabled: false }).header();
  assert.ok(disabled.startsWith('<a class="skip-link" href="#main-content" data-skip-link>Skip to content</a><div class="site-header-stack"><header class="site-header">'));
  assert.equal(disabled, '<a class="skip-link" href="#main-content" data-skip-link>Skip to content</a><div class="site-header-stack">' + enabled.slice(enabled.indexOf('<header class="site-header">')));
});

test('announcement text is escaped', () => {
  const html = renderer({ enabled: true, message: '<script>alert(1)</script>' }).header();
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!html.includes('<script>'));
});
