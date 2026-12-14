import test from 'node:test';
import { createLockManager, shopifyFixture, recoveryBindingOf } from '../test-support/shopify-fixture.js';
// Unresolved per-operation safety records currently in shared storage.
const unsafeOps = storage => Array.from({ length: storage.length }, (_, index) => storage.key(index))
  .filter(key => key.startsWith('anawin-shopify-unsafe-op:')).map(key => ({ key, ...JSON.parse(storage.getItem(key)) }));
import assert from 'node:assert/strict';
import { checkoutCartIsComplete, createCheckoutVerifier } from '../test-support/commerce-profiles.js';
import { breakInService, gloveServiceAttributes, localProducts, purchasePrice, serviceAttributes } from '../src/catalog.js';
import {
  cartEntryTotal,
  cartUnitPrice,
  commerceErrorMessage,
  createLocalCommerce,
  createShopifyCommerce,
  migrateLocalCart,
  shopifyRequest,
  ShopifyRequestError,
  validateShopifyConfig
} from '../src/commerce.js';

class MemoryStorage {
  constructor(initial = {}) { this.values = new Map(Object.entries(initial)); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

test('each glove has product-level hand orientation', () => {
  assert.equal(localProducts.length, 3);
  for (const product of localProducts) {
    assert.equal(product.throwingHand, 'Right');
    assert.equal(product.wornOnHand, 'Left');
  }
});

test('purchase price follows each glove and the selected service price', () => {
  for (const product of localProducts) {
    assert.equal(purchasePrice(product, breakInService, false), 155);
    assert.equal(purchasePrice(product, breakInService, true), 175);
    assert.equal(purchasePrice(product, breakInService, false), 155);
  }
  assert.equal(purchasePrice({ price: 160 }, { price: 25 }, true), 185);
});

test('migrates the original local cart without an arbitrary quantity cap', () => {
  assert.deepEqual(migrateLocalCart({ black: 12, 'breakin-black': 1, blue: -2 }), {
    version: 2,
    items: { black: { quantity: 12, breakInQuantity: 12 } }
  });
});

test('local cart keeps break-in quantity synchronized when quantity changes', async () => {
  const storage = new MemoryStorage();
  const commerce = createLocalCommerce(storage);
  let cart = await commerce.addProduct('black', true);
  assert.equal(cart.subtotal, 175);
  assert.equal(cart.lines.find(line => line.isBreakIn).quantity, 1);

  cart = await commerce.setQuantity('black', 3);
  assert.equal(cart.subtotal, 525);
  assert.equal(cart.lines.find(line => line.isBreakIn).quantity, 3);

  cart = await commerce.removeProduct('black');
  assert.deepEqual(cart.lines, []);
});

test('local additions and quantity updates have no hidden nine-item ceiling', async () => {
  const commerce = createLocalCommerce(new MemoryStorage());
  let cart;
  for (let i = 0; i < 10; i++) cart = await commerce.addProduct('black', false);
  assert.equal(cart.lines[0].quantity, 10);
  cart = await commerce.setQuantity('black', 11);
  assert.equal(cart.lines[0].quantity, 11);
  cart = await commerce.setQuantity('black', 9);
  assert.equal(cart.lines[0].quantity, 9);
  await assert.rejects(commerce.setQuantity('black', 1.5), /non-negative whole number/);
  await assert.rejects(commerce.setQuantity('black', -1), /non-negative whole number/);
});

test('local preview keeps service preferences after reload', async () => {
  const storage = new MemoryStorage();
  const commerce = createLocalCommerce(storage);
  await commerce.addProduct('black', true, { level: 'Game Ready (90%)', wearingStyle: 'Two in the Pinky (TIP)' });
  const restored = await createLocalCommerce(storage).getCart();
  assert.deepEqual(restored.lines.find(line => line.isBreakIn).attributes,
    serviceAttributes({ level: 'Game Ready (90%)', wearingStyle: 'Two in the Pinky (TIP)' }));
});

test('local cart recovers from malformed persisted JSON', async () => {
  const commerce = createLocalCommerce(new MemoryStorage({ 'anawin-cart': '{broken' }));
  assert.deepEqual((await commerce.getCart()).lines, []);
});

test('break-in options require supported customer selections', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  await assert.rejects(commerce.addProduct('black', true, { level: '100%', wearingStyle: 'Traditional' }), /Select a break-in level/);
  assert.equal((await commerce.getCart()).lines.length, 0);
});

test('different break-in preferences stay with their Shopify child lines and survive reload', async () => {
  const { commerce, restore, requests } = shopifyFixture();
  await commerce.listProducts();
  await commerce.addProduct('black', true, { level: 'Firm (40%)', wearingStyle: 'Traditional' });
  const cart = await commerce.addProduct('black', true, { level: 'Game Ready (90%)', wearingStyle: 'Two in the Pinky (TIP)' });
  assert.equal(cart.subtotal, 350);
  assert.equal(cart.lines.filter(line => !line.isBreakIn).length, 2);
  const pairs = cart.lines.filter(line => !line.isBreakIn).map(parent => ({
    parent, child: cart.lines.find(line => line.parentLineId === parent.remoteLineId)
  }));
  assert.deepEqual(pairs.map(({ child }) => child.attributes.find(attribute => attribute.key === 'Break-In Level').value).sort(),
    ['Firm (40%)', 'Game Ready (90%)']);
  assert.deepEqual(pairs.map(({ child }) => child.attributes.find(attribute => attribute.key === 'Glove Wearing Style').value).sort(),
    ['Traditional', 'Two in the Pinky (TIP)']);
  for (const { parent, child } of pairs) {
    assert.equal(parent.attributes.find(attribute => attribute.key === '_anawin_break_in_level').value,
      child.attributes.find(attribute => attribute.key === 'Break-In Level').value);
    assert.equal(parent.attributes.find(attribute => attribute.key === '_anawin_wearing_style').value,
      child.attributes.find(attribute => attribute.key === 'Glove Wearing Style').value);
  }
  assert.deepEqual((await restore().getCart()).lines, cart.lines);
  assert.ok(requests.filter(item => item.query.includes('AddLines')).some(item =>
    item.variables.lines.some(line => line.parent?.lineId)));
  const selected = pairs.find(({ child }) => child.attributes.some(attribute => attribute.value === 'Game Ready (90%)'));
  const repeated = await commerce.addProduct('black', true, { level: 'Firm (40%)', wearingStyle: 'Traditional' });
  assert.equal(repeated.subtotal, 525);
  assert.equal(repeated.lines.filter(line => !line.isBreakIn).length, 2);
  assert.equal(repeated.lines.find(line => line.isBreakIn && line.attributes.some(attribute => attribute.value === 'Firm (40%)')).quantity, 2);
  const increased = await commerce.setLineQuantity(selected.parent.remoteLineId, 2);
  assert.equal(increased.subtotal, 700);
  assert.equal(increased.lines.find(line => line.parentLineId === selected.parent.remoteLineId).quantity, 2);
  const removed = await commerce.removeBreakIn(selected.parent.remoteLineId);
  assert.equal(removed.subtotal, 680);
  assert.equal(removed.lines.filter(line => line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 3);
  assert.ok(removed.lines.some(line => !line.isBreakIn && line.attributes.some(attribute => attribute.value === 'none')));
});

test('Shopify cart reads fail closed when customization disappears from both lines', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', true);
  fixture.lines.find(line => !line.parentRelationship).attributes = [
    { key: '_anawin_service', value: 'break-in' }
  ];
  fixture.lines.find(line => line.parentRelationship).attributes = [];
  const restored = await fixture.restore().getCart();
  assert.equal(restored.incomplete, true);
  assert.equal(restored.lines.length, 2);
  assert.equal(restored.recoveryAvailable, false);
  assert.equal(restored.gloveOnlyRecoveryAvailable, true);
  await assert.rejects(fixture.restore().recoverCart(), error => error.code === 'recovery-ambiguous');
  const recovered = await fixture.restore().recoverCart({ withoutBreakIn: true });
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 155);
  assert.equal(recovered.lines.some(line => line.isBreakIn), false);
  assert.notEqual(recovered.id, restored.id);
});

test('a failed second step of a distinct preference add blocks checkout without a false success', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', true);
  fixture.failNextMutation(2);
  await assert.rejects(fixture.commerce.addProduct('black', true,
    { level: 'Firm (40%)', wearingStyle: 'Traditional' }));
  const cart = await fixture.restore().getCart();
  assert.equal(cart.incomplete, true);
  assert.equal(fixture.commerce.readCartSafety().unsafeId, cart.id);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 175);
  assert.deepEqual(recovered.lines.find(line => line.isBreakIn).attributes, serviceAttributes());
});

test('an interrupted repeat of one preference recovers the last complete cart', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', true);
  await fixture.commerce.addProduct('black', true, { level: 'Firm (40%)', wearingStyle: 'Traditional' });
  fixture.failNextMutation(2);
  await assert.rejects(fixture.commerce.addProduct('black', true));
  const blocked = await fixture.restore().getCart();
  assert.equal(blocked.incomplete, true);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.subtotal, 350);
  assert.equal(recovered.incomplete, false);
});

test('an interrupted parent and service quantity sync recovers the verified quantities', async () => {
  const fixture = shopifyFixture({ autoSyncChild: false });
  await fixture.commerce.listProducts();
  const before = await fixture.commerce.addProduct('black', true,
    { level: 'Game Ready (90%)', wearingStyle: 'Two in the Pinky (TIP)' });
  const parent = before.lines.find(line => !line.isBreakIn);
  fixture.failNextMutation(2);
  await assert.rejects(fixture.commerce.setLineQuantity(parent.remoteLineId, 2));
  const blocked = await fixture.restore().getCart();
  assert.equal(blocked.incomplete, true);
  assert.equal(blocked.recoveryAvailable, true);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 175);
  assert.equal(recovered.lines.find(line => !line.isBreakIn).quantity, 1);
  assert.deepEqual(recovered.lines.find(line => line.isBreakIn).attributes,
    serviceAttributes({ level: 'Game Ready (90%)', wearingStyle: 'Two in the Pinky (TIP)' }));
});

test('a mismatched final quantity read cannot be auto-recovered or checked out', async () => {
  const fixture = shopifyFixture({ autoSyncChild: false });
  await fixture.commerce.listProducts();
  const before = await fixture.commerce.addProduct('black', true);
  fixture.observeQueries(({ lines }) => {
    const parent = lines.find(line => !line.parentRelationship);
    const child = lines.find(line => line.parentRelationship);
    if (parent?.quantity === 2 && child?.quantity === 2) child.quantity = 1;
  });
  // Task 2H: each step's fresh read is checked, so the mismatch is caught at the service step or the final read.
  await assert.rejects(fixture.commerce.setLineQuantity(before.lines.find(line => !line.isBreakIn).remoteLineId, 2),
    /did not (preserve|update)/);
  const blocked = await fixture.restore().getCart();
  assert.equal(blocked.incomplete, true);
  assert.equal(blocked.recoveryAvailable, false);
});

test('post-write preference mismatch keeps the prior recovery baseline and blocks checkout', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const before = await fixture.commerce.addProduct('black', true);
  fixture.observeQueries(({ lines, storage }) => {
    if (lines.filter(line => !line.parentRelationship).length !== 2 ||
      lines.filter(line => line.parentRelationship).length !== 2) return;
    assert.equal(fixture.commerce.readCartSafety().unsafeId, before.id);
    const addedParent = lines.find(line => !line.parentRelationship &&
      line.attributes.some(attribute => attribute.value === 'Game Ready (90%)'));
    if (!addedParent) return;
    addedParent.attributes.find(attribute => attribute.key === '_anawin_break_in_level').value = 'Firm (40%)';
    lines.find(line => line.parentRelationship?.parent.id === addedParent.id)
      .attributes.find(attribute => attribute.key === 'Break-In Level').value = 'Firm (40%)';
  });
  await assert.rejects(fixture.commerce.addProduct('black', true,
    { level: 'Game Ready (90%)', wearingStyle: 'Traditional' }), /did not preserve/);
  const pending = unsafeOps(fixture.storage).find(record => record.before);
  assert.equal(pending.before.lines.length, before.lines.length);
  const blocked = await fixture.restore().getCart();
  assert.equal(blocked.incomplete, true);
  assert.equal(blocked.recoveryAvailable, false);
  await assert.rejects(fixture.restore().recoverCart(), error => error.code === 'recovery-ambiguous');
});

test('Shopify mode requires public connection details and every product handle', () => {
  assert.equal(validateShopifyConfig({ VITE_COMMERCE_MODE: 'local' }), null);
  assert.throws(() => validateShopifyConfig({ VITE_COMMERCE_MODE: 'shopify' }), /domain/);
  assert.throws(() => validateShopifyConfig({
    VITE_COMMERCE_MODE: 'shopify',
    VITE_SHOPIFY_STORE_DOMAIN: 'ignvv0-zh.myshopify.com',
  }), /token/);
  assert.throws(() => validateShopifyConfig({
    VITE_COMMERCE_MODE: 'shopify',
    VITE_SHOPIFY_STORE_DOMAIN: 'ignvv0-zh.myshopify.com',
    VITE_SHOPIFY_STOREFRONT_TOKEN: 'public-token'
  }), /handles/);
  assert.equal(validateShopifyConfig({
    VITE_COMMERCE_MODE: 'shopify',
    VITE_SHOPIFY_STORE_DOMAIN: 'ignvv0-zh.myshopify.com',
    VITE_SHOPIFY_STOREFRONT_TOKEN: 'public-token',
    VITE_SHOPIFY_BR16_HANDLE: 'br16',
    VITE_SHOPIFY_OB16_HANDLE: 'ob16',
    VITE_SHOPIFY_CL16_HANDLE: 'cl16'
  }).breakInHandle, '');
});

test('Shopify request surfaces HTTP and GraphQL errors', async () => {
  const config = { domain: 'store.myshopify.com', apiVersion: '2026-07', accessToken: 'public-token' };
  await assert.rejects(shopifyRequest(config, 'query {}', {}, async () => ({ ok: false, status: 503 })), /503/);
  await assert.rejects(shopifyRequest(config, 'query {}', {}, async () => ({
    ok: true,
    json: async () => ({ errors: [{ message: 'Not permitted' }] })
  })), /Not permitted/);
});

test('a timed-out Shopify request aborts, clears loading, and can be retried safely', async () => {
  const config = { domain: 'store.myshopify.com', apiVersion: '2026-07', accessToken: 'public-token', timeoutMs: 20 };
  let calls = 0;
  let signal;
  const fetchImpl = async (_url, options) => {
    calls++;
    signal = options.signal;
    if (calls === 1) return new Promise(() => {});
    return { ok: true, json: async () => ({ data: { ready: true } }) };
  };
  await assert.rejects(shopifyRequest(config, 'query {}', {}, fetchImpl), error => error.code === 'timeout');
  assert.equal(signal.aborted, true);
  assert.match(commerceErrorMessage(new ShopifyRequestError('timeout', 'timeout')), /taking too long/);
  assert.deepEqual(await shopifyRequest(config, 'query {}', {}, fetchImpl), { ready: true });
  assert.equal(calls, 2);
});


test('same-cart Shopify mutations publish a cross-tab revision signal', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const first = await fixture.commerce.addProduct('black', false);
  const before = fixture.storage.getItem('anawin-shopify-cart-revision');
  await fixture.commerce.setLineQuantity(first.lines[0].remoteLineId, 2);
  assert.notEqual(fixture.storage.getItem('anawin-shopify-cart-revision'), before);
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), first.id);
});

test('read-only Shopify cart verification preserves revision and glove relationships', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const added = await fixture.commerce.addProduct('blue', true);
  const revision = fixture.commerce.readCartSafety().revision;
  const mutationCount = fixture.requests.filter(request => /mutation\s/.test(request.query)).length;
  for (let attempt = 0; attempt < 3; attempt++) {
    const checked = await fixture.commerce.getCart();
    const glove = checked.lines.find(line => !line.isBreakIn);
    const service = checked.lines.find(line => line.isBreakIn);
    assert.equal(glove.quantity, 1);
    assert.equal(service.quantity, glove.quantity);
    assert.equal(service.parentLineId, glove.remoteLineId);
    assert.equal(checked.incomplete, false);
    assert.equal(fixture.commerce.readCartSafety().revision, revision);
  }
  assert.equal(added.lines.length, 2);
  assert.equal(fixture.requests.filter(request => /mutation\s/.test(request.query)).length, mutationCount);
});

// Task 2G: userErrors beside a returned cart are not a rejection; the cart's ID is journaled and checked before another
// create. Here Shopify has no such cart, so the check drops the candidate and the shopper's retry creates one cart.
test('failed first cart creation keeps the cart empty and a deliberate retry adds one glove', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  fixture.failNextMutation();
  await assert.rejects(fixture.commerce.addProduct('black', false), error => error.code === 'uncertain-create' && /Partial mutation failed/.test(error.message));
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), null);
  await assert.rejects(fixture.commerce.addProduct('black', false), error => error.code === 'create-unresolved');
  const checked = await fixture.commerce.reconcileUnconfirmedCart();
  assert.deepEqual(checked.lines, []);
  assert.equal(checked.unconfirmedCandidate, undefined);
  const empty = await fixture.commerce.startNewCart();
  assert.deepEqual(empty.lines, []);
  assert.notEqual(empty.incomplete, true);
  assert.match(commerceErrorMessage(new Error('rejected'), 'add'), /Couldn’t add to cart/);
  const cart = await fixture.commerce.addProduct('black', false);
  assert.equal(cart.lines.length, 1);
  assert.equal(cart.subtotal, 155);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 2);
});

test('a confirmed expired cart is recreated and the first Add to Cart succeeds', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const expired = await fixture.commerce.addProduct('black', false);
  fixture.expireCart();

  const added = await fixture.commerce.addProduct('blue', false);

  assert.notEqual(added.id, expired.id);
  assert.equal(added.lines.length, 1);
  assert.equal(added.lines[0].productId, 'blue');
  assert.equal(added.lines[0].quantity, 1);
  assert.equal(added.subtotal, 155);
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), added.id);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 2);
  assert.equal(fixture.requests.filter(request => request.query.includes('AddLines')).length, 0);
});

test('an expired cart recreates the requested glove with its selected Break-In Service', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const expired = await fixture.commerce.addProduct('black', false);
  fixture.expireCart();

  const added = await fixture.commerce.addProduct('brown', true,
    { level: 'Game Ready (90%)', wearingStyle: 'Two in the Pinky (TIP)' });

  assert.notEqual(added.id, expired.id);
  const glove = added.lines.find(line => !line.isBreakIn);
  const service = added.lines.find(line => line.isBreakIn);
  assert.equal(glove.productId, 'brown');
  assert.equal(glove.quantity, 1);
  assert.equal(service.quantity, 1);
  assert.equal(service.parentLineId, glove.remoteLineId);
  assert.equal(service.attributes.find(attribute => attribute.key === 'Break-In Level').value, 'Game Ready (90%)');
  assert.equal(service.attributes.find(attribute => attribute.key === 'Glove Wearing Style').value, 'Two in the Pinky (TIP)');
  assert.equal(added.subtotal, 175);
  assert.equal(added.incomplete, false);
});

test('a failed create after an expired-cart read is surfaced without replaying it', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.expireCart();
  fixture.failNextMutation();

  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain-create' && /Partial mutation failed/.test(error.message));
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), null);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 2);
  assert.equal(fixture.requests.filter(request => request.query.includes('AddLines')).length, 0);
  // Task 2G: the returned cart is journaled, so no create is replayed until it is checked; Shopify has no such cart.
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'create-unresolved');
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 2);
  await fixture.commerce.reconcileUnconfirmedCart();
  await fixture.commerce.startNewCart();

  const retried = await fixture.commerce.addProduct('blue', false);
  assert.equal(retried.lines.length, 1);
  assert.equal(retried.lines[0].productId, 'blue');
  assert.equal(retried.subtotal, 155);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 3);
});

test('an uncertain create after an expired-cart read is not blindly retried', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.expireCart();
  fixture.failAfterNextMutation();

  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain-create');
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), null);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 2);
  assert.equal(fixture.requests.filter(request => request.query.includes('AddLines')).length, 0);
});

test('a verified live cart receives an addition through cartLinesAdd', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const before = await fixture.commerce.addProduct('black', false);

  const after = await fixture.commerce.addProduct('blue', false);

  assert.equal(after.id, before.id);
  assert.equal(after.lines.length, 2);
  assert.equal(after.subtotal, 310);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 1);
  assert.equal(fixture.requests.filter(request => request.query.includes('AddLines')).length, 1);
});

test('failed addition to an existing cart preserves items and retries only after rejection', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const original = await fixture.commerce.addProduct('black', false);
  fixture.failNextMutation();
  await assert.rejects(fixture.commerce.addProduct('blue', false), /Partial mutation failed/);
  const unchanged = await fixture.commerce.getCart();
  assert.equal(unchanged.subtotal, 155);
  assert.equal(unchanged.checkoutUrl, original.checkoutUrl);
  assert.equal(unchanged.incomplete, false);
  const retried = await fixture.commerce.addProduct('blue', false);
  assert.equal(retried.subtotal, 310);
  assert.equal(retried.lines.filter(line => !line.isBreakIn).length, 2);
});

test('an applied uncertain add remains isolated until the customer recovers a verified cart', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.failAfterNextMutation();
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain');
  assert.equal((await fixture.commerce.getCart()).incomplete, true);
  assert.ok(unsafeOps(fixture.storage).length);
  const mutationsBeforeCheck = fixture.requests.filter(item => /mutation /.test(item.query)).length;
  const checked = await fixture.restore().refreshCart();
  assert.equal(checked.incomplete, true);
  assert.equal(checked.recoveryAvailable, true);
  assert.equal(checked.subtotal, 310);
  assert.ok(unsafeOps(fixture.storage).length);
  assert.equal(fixture.requests.filter(item => /mutation /.test(item.query)).length, mutationsBeforeCheck);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 310);
  assert.notEqual(recovered.id, checked.id);
  assert.equal(unsafeOps(fixture.storage).length, 0);
});

test('an unresolved cart mutation blocks another add until its outcome is known', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain');
  fixture.setApiError(false);
  const checked = await fixture.commerce.refreshCart();
  assert.equal(checked.subtotal, 155);
  assert.equal(checked.incomplete, true);
  const mutationsBeforeRetry = fixture.requests.filter(item => /mutation /.test(item.query)).length;
  await assert.rejects(fixture.commerce.addProduct('blue', false), /cart is incomplete/);
  assert.equal(fixture.requests.filter(item => /mutation /.test(item.query)).length, mutationsBeforeRetry);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 155);
  const retried = await fixture.commerce.addProduct('blue', false);
  assert.equal(retried.subtotal, 310);
});

test('an uncertain add to an existing empty cart stays blocked after a read', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  await fixture.commerce.removeProduct('black');
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain');
  fixture.setApiError(false);
  const empty = await fixture.restore().getCart();
  assert.equal(empty.lines.length, 0);
  assert.equal(empty.incomplete, true);
  await assert.rejects(fixture.commerce.addProduct('blue', false), /cart is incomplete/);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.lines.length, 0);
  assert.equal(recovered.incomplete, false);
});

// Task 2H (rows 1 and 9): an HTTP status after invocation never establishes the outcome, so a 422 leaves the write
// unresolved: checkout and further writes stay blocked, and only recovery from fresh reads continues.
test('an HTTP rejection after dispatch stays unresolved; nothing is resent and recovery continues from fresh reads', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.rejectNextMutation();
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain');
  const cart = await fixture.commerce.getCart();
  assert.equal(cart.incomplete, true);
  assert.equal(cart.subtotal, 155);
  assert.equal(fixture.storage.getItem('anawin-shopify-unsafe-cart-id'), null);
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'cart-unresolved');
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal((await fixture.commerce.addProduct('blue', false)).subtotal, 310);
});

test('a Shopify user error with changed cart contents is treated as uncertain', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.partialUserErrorNextMutation();
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain');
  const blocked = await fixture.commerce.refreshCart();
  assert.equal(blocked.incomplete, true);
  assert.equal(blocked.subtotal, 310);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 310);
});

for (const applied of [false, true]) {
  test(`${applied ? 'applied' : 'unapplied'} timed-out addition recovers without replaying the old mutation`, async () => {
    const fixture = shopifyFixture({ timeoutMs: 20 });
    await fixture.commerce.listProducts();
    await fixture.commerce.addProduct('black', false);
    const reachedMutation = applied ? fixture.delayNextMutationResponse() : fixture.delayNextMutation();
    const attempt = fixture.commerce.addProduct('blue', false).catch(error => error);
    await reachedMutation;
    assert.equal((await attempt).code, 'uncertain');
    const observed = await fixture.restore().refreshCart();
    assert.equal(observed.incomplete, true);
    assert.equal(observed.subtotal, applied ? 310 : 155);
    const recovered = await fixture.restore().recoverCart();
    assert.equal(recovered.incomplete, false);
    assert.equal(recovered.subtotal, applied ? 310 : 155);
    fixture.releaseDelayedMutation();
    await new Promise(resolve => setTimeout(resolve, 0));
    const active = await fixture.restore().getCart();
    assert.equal(active.id, recovered.id);
    assert.equal(active.subtotal, recovered.subtotal);
    if (!applied) {
      const retried = await fixture.commerce.addProduct('blue', false);
      assert.equal(retried.subtotal, 310);
      assert.equal(retried.lines.filter(line => line.productId === 'blue' && !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 1);
    }
  });
}

for (const [label, target, applied] of [
  ['quantity increase', 2, false], ['quantity decrease', 1, true]
]) {
  test(`a failed ${label} recovers into a separate Shopify cart`, async () => {
    const fixture = shopifyFixture();
    await fixture.commerce.listProducts();
    await fixture.commerce.addProduct('black', true);
    if (applied) await fixture.commerce.setLineQuantity((await fixture.commerce.getCart()).lines.find(line => !line.isBreakIn).remoteLineId, 2);
    const before = await fixture.commerce.getCart();
    const parent = before.lines.find(line => !line.isBreakIn);
    fixture.failAfterNextMutation();
    await assert.rejects(fixture.commerce.setLineQuantity(parent.remoteLineId, target), error => error.code === 'uncertain');
    const blocked = await fixture.restore().refreshCart();
    assert.equal(blocked.incomplete, true);
    assert.equal(blocked.recoveryAvailable, true);
    const recovered = await fixture.restore().recoverCart();
    assert.equal(recovered.incomplete, false);
    assert.equal(recovered.lines.find(line => !line.isBreakIn).quantity, target);
    assert.equal(recovered.lines.find(line => line.isBreakIn).quantity, target);
    assert.notEqual(recovered.id, before.id);
  });
}

test('a failed removal preserves the verified remaining items after reload', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', true);
  await fixture.commerce.addProduct('blue', false);
  const before = await fixture.commerce.getCart();
  fixture.failAfterNextMutation();
  await assert.rejects(fixture.commerce.removeLine(before.lines.find(line => line.productId === 'black' && !line.isBreakIn).remoteLineId),
    error => error.code === 'uncertain');
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.lines.length, 1);
  assert.equal(recovered.lines[0].productId, 'blue');
  assert.equal(recovered.subtotal, 155);
});

test('a partial Break-In change recovers the last consistent glove-only cart', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  const before = await fixture.commerce.getCart();
  fixture.failAfterNextMutation();
  await assert.rejects(fixture.commerce.addBreakIn(before.lines[0].remoteLineId), error => error.code === 'uncertain');
  const partial = await fixture.restore().refreshCart();
  assert.equal(partial.incomplete, true);
  assert.equal(partial.recoveryAvailable, true);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 155);
  assert.equal(recovered.lines.filter(line => line.isBreakIn).length, 0);
});

test('an incomplete cart cannot drop another tab’s confirmed glove from an older snapshot', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const original = await fixture.commerce.addProduct('black', false);
  // Writers sharing this storage are refused by the pending record; only one outside the journal can overlap.
  const otherTab = fixture.detached();
  await otherTab.listProducts();
  const reached = fixture.delayNextMutation();
  const changingService = fixture.commerce.addBreakIn(original.lines[0].remoteLineId).catch(error => error);
  await reached;
  const confirmed = await otherTab.addProduct('blue', false);
  assert.equal(confirmed.subtotal, 310);
  fixture.failNextMutation();
  fixture.releaseDelayedMutation();
  await changingService;
  await assert.rejects(fixture.restore().recoverCart(), error => error.code === 'recovery-ambiguous');
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), original.id);
  assert.equal(fixture.commerce.readCartSafety().unsafeId, original.id);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 1);
});

test('an outdated snapshot cannot overwrite another tab’s confirmed quantity', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  const original = await fixture.commerce.addProduct('blue', false);
  const black = original.lines.find(line => line.productId === 'black' && !line.isBreakIn);
  const blue = original.lines.find(line => line.productId === 'blue' && !line.isBreakIn);
  // Writers sharing this storage are refused by the pending record; only one outside the journal can overlap.
  const otherTab = fixture.detached();
  await otherTab.listProducts();
  const reached = fixture.delayNextMutation();
  const changingService = fixture.commerce.addBreakIn(black.remoteLineId).catch(error => error);
  await reached;
  const confirmed = await otherTab.setLineQuantity(blue.remoteLineId, 2);
  assert.equal(confirmed.lines.find(line => line.productId === 'blue').quantity, 2);
  fixture.failNextMutation();
  fixture.releaseDelayedMutation();
  await changingService;
  await assert.rejects(fixture.restore().recoverCart(), error => error.code === 'recovery-ambiguous');
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), original.id);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 1);
});

test('an outdated snapshot cannot remove another tab’s confirmed Break-In association', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  const original = await fixture.commerce.addProduct('blue', false);
  const black = original.lines.find(line => line.productId === 'black' && !line.isBreakIn);
  const blue = original.lines.find(line => line.productId === 'blue' && !line.isBreakIn);
  // Writers sharing this storage are refused by the pending record; only one outside the journal can overlap.
  const otherTab = fixture.detached();
  await otherTab.listProducts();
  await otherTab.getBreakInService();
  const reached = fixture.delayNextMutation();
  const changingService = fixture.commerce.addBreakIn(black.remoteLineId).catch(error => error);
  await reached;
  const confirmed = await otherTab.addBreakIn(blue.remoteLineId);
  assert.equal(confirmed.lines.filter(line => line.isBreakIn).length, 1);
  fixture.failNextMutation();
  fixture.releaseDelayedMutation();
  await changingService;
  await assert.rejects(fixture.restore().recoverCart(), error => error.code === 'recovery-ambiguous');
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), original.id);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 1);
});

test('failed Break-In removal recovers mixed serviced and unserviced lines with correct parents', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', true);
  await fixture.commerce.addProduct('black', false);
  await fixture.commerce.addProduct('blue', true);
  const before = await fixture.commerce.getCart();
  const servicedBlack = before.lines.find(line => line.productId === 'black' && !line.isBreakIn && line.serviceConfiguration === 'break-in');
  fixture.failAfterNextMutation();
  await assert.rejects(fixture.commerce.removeBreakIn(servicedBlack.remoteLineId), error => error.code === 'uncertain');
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 505);
  assert.equal(recovered.lines.filter(line => !line.isBreakIn).length, 3);
  assert.equal(recovered.lines.filter(line => line.isBreakIn).length, 2);
  for (const child of recovered.lines.filter(line => line.isBreakIn)) {
    const parent = recovered.lines.find(line => line.remoteLineId === child.parentLineId);
    assert.equal(parent.serviceConfiguration, 'break-in');
    assert.equal(parent.productId, child.productId);
  }
});

test('an explicit glove-only recovery can omit unavailable Break-In without dropping gloves', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', true);
  await fixture.commerce.addProduct('black', false);
  await fixture.commerce.addProduct('blue', true);
  const before = await fixture.commerce.getCart();
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.addProduct('brown', false), error => error.code === 'uncertain');
  fixture.setApiError(false);
  const blocked = await fixture.restore().refreshCart();
  assert.equal(blocked.recoveryHasBreakIn, true);
  const recovered = await fixture.restore().recoverCart({ withoutBreakIn: true });
  assert.equal(recovered.incomplete, false);
  assert.equal(recovered.subtotal, 465);
  assert.equal(recovered.lines.filter(line => !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 3);
  assert.equal(recovered.lines.filter(line => line.isBreakIn).length, 0);
  assert.notEqual(recovered.id, before.id);
});

test('failed recovery leaves the original cart and unresolved state available for another attempt', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const original = await fixture.commerce.addProduct('black', false);
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain');
  await assert.rejects(fixture.commerce.recoverCart(), /503/);
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), original.id);
  assert.ok(unsafeOps(fixture.storage).length);
  fixture.setApiError(false);
  // The unanswered create may exist, so it is not sent again without an explicit fresh attempt.
  await assert.rejects(fixture.restore().recoverCart(), error => error.code === 'recovery-unconfirmed');
  assert.equal((await fixture.restore().recoverCart({ binding: await recoveryBindingOf(fixture), abandonUnconfirmed: true })).incomplete, false);
});

test('Web Locks allow only one simultaneous recovery into an active replacement cart', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const original = await fixture.commerce.addProduct('black', false);
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain');
  fixture.setApiError(false);
  const firstTab = fixture.restore();
  const secondTab = fixture.restore();
  const [first, second] = await Promise.allSettled([firstTab.recoverCart(), secondTab.recoverCart()]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.equal(second.reason.code, 'recovery-ambiguous');
  assert.notEqual(first.value.id, original.id);
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), first.value.id);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 2);
});

test('recovery without Web Locks creates no replacement and preserves the original', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const original = await fixture.commerce.addProduct('black', false);
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.addProduct('blue', false), error => error.code === 'uncertain');
  fixture.setApiError(false);
  const lockless = createShopifyCommerce(fixture.config, fixture.storage, fixture.fetchImpl, null);
  await assert.rejects(lockless.recoverCart(), error => error.code === 'recovery-lock-unavailable');
  assert.match(commerceErrorMessage(new ShopifyRequestError('lock', 'recovery-lock-unavailable')), /browser that supports Web Locks/);
  assert.equal(fixture.storage.getItem('anawin-shopify-cart-id'), original.id);
  assert.equal(fixture.commerce.readCartSafety().unsafeId, original.id);
  assert.equal(fixture.requests.filter(request => request.query.includes('CreateCart')).length, 1);
});

test('two tabs cannot mistake one addition for a timed-out addition from the other tab', async () => {
  const fixture = shopifyFixture({ timeoutMs: 20 });
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  // Writers sharing this storage are refused by the pending record; only one outside the journal can overlap.
  const otherTab = fixture.detached();
  await otherTab.listProducts();
  const reachedMutation = fixture.delayNextMutation();
  const delayed = fixture.commerce.addProduct('blue', false).catch(error => error);
  await reachedMutation;
  assert.equal((await otherTab.addProduct('blue', false)).subtotal, 310);
  assert.equal((await delayed).code, 'uncertain');
  const blocked = await fixture.restore().refreshCart();
  assert.equal(blocked.incomplete, true);
  const recovered = await fixture.restore().recoverCart();
  assert.equal(recovered.lines.filter(line => line.productId === 'blue' && !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 1);
  fixture.releaseDelayedMutation();
  await new Promise(resolve => setTimeout(resolve, 0));
  const active = await fixture.restore().getCart();
  assert.equal(active.id, recovered.id);
  assert.equal(active.lines.filter(line => line.productId === 'blue' && !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 1);
});

test('recovery cannot retire another tab’s active operation', async () => {
  const fixture = shopifyFixture({ timeoutMs: 1000 });
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  const otherTab = fixture.restore();
  await otherTab.listProducts();
  const reachedMutation = fixture.delayNextMutation();
  const delayed = otherTab.addProduct('blue', false).catch(error => error);
  await reachedMutation;
  // A coordinated tab would wait for the lock; a writer outside it is refused by the pending record.
  const writer = fixture.uncoordinated();
  await writer.listProducts();
  await assert.rejects(writer.addProduct('brown', false), error => error.code === 'cart-unresolved');
  const records = unsafeOps(fixture.storage).map(record => record.key);
  await assert.rejects(fixture.restore().recoverCart(), error => error.code === 'recovery-ambiguous');
  assert.deepEqual(unsafeOps(fixture.storage).map(record => record.key), records);
  fixture.releaseDelayedMutation();
  await delayed;
  const recovered = await fixture.restore().recoverCart();
  const active = await fixture.restore().getCart();
  assert.equal(active.id, recovered.id);
  assert.equal(active.subtotal, 310);
  assert.equal(active.lines.some(line => line.productId === 'blue'), true);
});

for (const serviceState of ['missing', 'failed', 'sold-out', 'missing-handle', 'invalid-price']) {
  test(`${serviceState} Break-In Service leaves all gloves purchasable without service`, async () => {
    const fixture = shopifyFixture({ serviceState, serviceHandle: serviceState === 'missing-handle' ? '' : 'break-in' });
    const products = await fixture.commerce.listProducts();
    assert.equal(products.length, 3);
    assert.ok(products.every(product => product.available));
    assert.equal((await fixture.commerce.getBreakInService()).available, false);
    const cart = await fixture.commerce.addProduct('black', false);
    assert.equal(cart.subtotal, 155);
    assert.equal(cart.lines.filter(line => line.isBreakIn).length, 0);
    await assert.rejects(fixture.commerce.addProduct('blue', true), /not currently available/);
    assert.equal((await fixture.commerce.getCart()).subtotal, 155);
  });
}

test('adds a glove without service using Shopify price and checkout', async () => {
  const fixture = shopifyFixture();
  const { commerce, requests } = fixture;
  const product = (await commerce.listProducts()).find(item => item.id === 'black');
  assert.equal(product.throwingHand, 'Right');
  assert.equal(product.wornOnHand, 'Left');
  assert.equal(product.accentColor, localProducts.find(item => item.id === 'black').accentColor);
  assert.equal(product.accentBackground, localProducts.find(item => item.id === 'black').accentBackground);
  assert.equal(product.shopifyProductGid, 'gid://product/br16');
  const cart = await commerce.addProduct('black', false);
  assert.equal(cart.subtotal, 155);
  assert.equal(cart.checkoutUrl, 'https://ignvv0-zh.myshopify.com/cart/c/c1?key=k1');
  assert.equal(cart.lines.length, 1);
  assert.deepEqual(requests.find(item => item.query.includes('CreateCart')).variables.input.lines,
    [{ merchandiseId: 'gid://variant/br16', quantity: 1, attributes: [{ key: '_anawin_service', value: 'none' }] }]);
});

test('all three available gloves remain purchasable with the normal $20 Break-In option', async () => {
  const fixture = shopifyFixture();
  const products = await fixture.commerce.listProducts();
  assert.deepEqual(products.map(product => [product.name, product.price, product.available]), [
    ['CL16-TR', 155, true], ['OB16-TR', 155, true], ['BR16-TR', 155, true]
  ]);
  assert.equal((await fixture.commerce.getBreakInService()).price, 20);
  await fixture.commerce.addProduct('black', true);
  await fixture.commerce.addProduct('blue', false);
  const cart = await fixture.commerce.addProduct('brown', false);
  assert.equal(cart.subtotal, 485);
  assert.equal(cart.lines.filter(line => !line.isBreakIn).length, 3);
  assert.equal(cart.lines.filter(line => line.isBreakIn).length, 1);
});

test('adds a native nested Break-in line and restores its parent relationship', async () => {
  const { commerce, storage, requests, restore } = shopifyFixture();
  const products = await commerce.listProducts();
  assert.deepEqual(products.map(product => product.id), ['brown', 'blue', 'black']);
  assert.equal(products.find(product => product.id === 'black').merchandiseId, 'gid://variant/br16');
  assert.equal((await commerce.getBreakInService()).price, 20);
  const cart = await commerce.addProduct('black', true);
  assert.equal(cart.subtotal, 175);
  assert.equal(cart.lines.length, 2);
  assert.equal(cart.lines.find(line => line.isBreakIn).productId, 'black');
  assert.equal(cart.lines.find(line => line.isBreakIn).parentLineId, cart.lines.find(line => !line.isBreakIn).remoteLineId);
  assert.deepEqual(requests.find(item => item.query.includes('CreateCart')).variables.input.lines[1], {
    merchandiseId: 'gid://variant/service', quantity: 1, attributes: serviceAttributes(), parent: { merchandiseId: 'gid://variant/br16' }
  });
  assert.equal(storage.getItem('anawin-shopify-cart-id'), 'gid://shopify/Cart/c1?key=k1');
  const restored = await restore().getCart();
  assert.deepEqual(restored.lines, cart.lines);
});

test('updates a parent, follows Shopify child quantity, and removes only parents', async () => {
  const { commerce, requests } = shopifyFixture();
  await commerce.listProducts();
  await commerce.addProduct('black', true);
  let cart = await commerce.setQuantity('black', 3);
  assert.equal(cart.subtotal, 525);
  assert.equal(cart.lines.find(line => line.isBreakIn).quantity, 3);
  assert.equal(requests.filter(item => item.query.includes('UpdateLines')).length, 1);
  cart = await commerce.removeProduct('black');
  assert.deepEqual(cart.lines, []);
  assert.deepEqual(requests.find(item => item.query.includes('RemoveLines')).variables.lineIds, ['line-1']);
});

test('Shopify quantity changes preserve direction through 8, 9, 10, and 11 for serviced and plain gloves', async () => {
  for (const includeBreakIn of [false, true]) {
    const fixture = shopifyFixture();
    await fixture.commerce.listProducts();
    let cart;
    for (let i = 0; i < 8; i++) cart = await fixture.commerce.addProduct('black', includeBreakIn);
    let parent = cart.lines.find(line => !line.isBreakIn);
    cart = await fixture.commerce.setLineQuantity(parent.remoteLineId, 9);
    parent = cart.lines.find(line => !line.isBreakIn);
    assert.equal(parent.quantity, 9, '8 → 9');
    cart = await fixture.commerce.setLineQuantity(parent.remoteLineId, 10);
    parent = cart.lines.find(line => !line.isBreakIn);
    assert.equal(parent.quantity, 10, '9 → 10');
    cart = await fixture.commerce.setLineQuantity(parent.remoteLineId, 11);
    parent = cart.lines.find(line => !line.isBreakIn);
    assert.equal(parent.quantity, 11, '10 → 11');
    cart = await fixture.commerce.setLineQuantity(parent.remoteLineId, 10);
    parent = cart.lines.find(line => !line.isBreakIn);
    assert.equal(parent.quantity, 10, '11 → 10');
    cart = await fixture.commerce.setLineQuantity(parent.remoteLineId, 9);
    parent = cart.lines.find(line => !line.isBreakIn);
    assert.equal(parent.quantity, 9, '10 → 9');
    const service = cart.lines.find(line => line.isBreakIn);
    if (includeBreakIn) {
      assert.equal(service.quantity, 9);
      assert.equal(service.parentLineId, parent.remoteLineId);
      assert.equal(service.attributes.find(item => item.key === 'Break-In Level')?.value, 'Medium (65%)');
    } else assert.equal(service, undefined);
    assert.equal(cart.incomplete, false);
  }
});

test('ten repeated Shopify additions followed by quantity increase produce eleven gloves', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  let cart;
  for (let i = 0; i < 10; i++) cart = await fixture.commerce.addProduct('blue', false);
  let parent = cart.lines.find(line => !line.isBreakIn);
  assert.equal(parent.quantity, 10);
  cart = await fixture.commerce.setLineQuantity(parent.remoteLineId, parent.quantity + 1);
  parent = cart.lines.find(line => !line.isBreakIn);
  assert.equal(parent.quantity, 11);
});

test('Shopify-rejected quantity changes and failed requests never report a changed cart', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const initial = await fixture.commerce.addProduct('black', true);
  const parent = initial.lines.find(line => !line.isBreakIn);
  fixture.setUserError('Quantity unavailable');
  await assert.rejects(fixture.commerce.setLineQuantity(parent.remoteLineId, 2), /Quantity unavailable/);
  fixture.setUserError('');
  let cart = await fixture.commerce.getCart();
  assert.equal(cart.lines.find(line => !line.isBreakIn).quantity, 1);
  assert.equal(cart.lines.find(line => line.isBreakIn).quantity, 1);
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.setLineQuantity(parent.remoteLineId, 2));
  fixture.setApiError(false);
  assert.equal(fixture.lines.find(line => !line.parentRelationship).quantity, 1);
  assert.equal(fixture.lines.find(line => line.parentRelationship).quantity, 1);
  cart = await fixture.restore().recoverCart();
  assert.equal(cart.lines.find(line => !line.isBreakIn).quantity, 1);
  assert.equal(cart.lines.find(line => line.isBreakIn).quantity, 1);
});

test('updates a child only when Shopify leaves it out of sync and permits it', async () => {
  const { commerce, requests } = shopifyFixture({ autoSyncChild: false });
  await commerce.listProducts();
  await commerce.addProduct('black', true);
  const cart = await commerce.setQuantity('black', 2);
  assert.equal(cart.subtotal, 350);
  assert.equal(requests.filter(item => item.query.includes('UpdateLines')).length, 2);
});

test('repeated additions keep same-choice lines together and different choices separate', async () => {
  const { commerce, requests } = shopifyFixture();
  await commerce.listProducts();
  await commerce.addProduct('black', true);
  await commerce.addProduct('black', true);
  await commerce.addProduct('black', false);
  const cart = await commerce.addProduct('black', false);
  assert.equal(cart.lines.filter(line => !line.isBreakIn).length, 2);
  assert.equal(cart.lines.find(line => line.isBreakIn).quantity, 2);
  assert.equal(cart.lines.filter(line => !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 4);
  assert.equal(cart.subtotal, 660);
  assert.equal(requests.filter(item => item.query.includes('AddLines')).length, 4);
  await assert.rejects(commerce.setQuantity('black', 3), /specific glove cart entry/);
});

async function mixedCartFixture(options) {
  const fixture = shopifyFixture(options);
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', true);
  const cart = await fixture.commerce.addProduct('black', false);
  const child = cart.lines.find(line => line.isBreakIn);
  const serviced = cart.lines.find(line => line.remoteLineId === child.parentLineId);
  const unserviced = cart.lines.find(line => !line.isBreakIn && line.remoteLineId !== serviced.remoteLineId);
  return { ...fixture, cart, servicedId: serviced.remoteLineId, unservicedId: unserviced.remoteLineId };
}

function mixedQuantities(cart, servicedId, unservicedId) {
  return {
    serviced: cart.lines.find(line => line.remoteLineId === servicedId)?.quantity || 0,
    unserviced: cart.lines.find(line => line.remoteLineId === unservicedId)?.quantity || 0,
    service: cart.lines.find(line => line.isBreakIn && line.parentLineId === servicedId)?.quantity || 0
  };
}

function entryUnitPrice(cart, parentId) {
  const parent = cart.lines.find(line => line.remoteLineId === parentId);
  const service = cart.lines.find(line => line.isBreakIn && line.parentLineId === parentId);
  return cartUnitPrice(parent, service);
}

function entryTotal(cart, parentId) {
  const parent = cart.lines.find(line => line.remoteLineId === parentId);
  const service = cart.lines.find(line => line.isBreakIn && line.parentLineId === parentId);
  return cartEntryTotal(parent, service);
}

test('Shopify cart entry totals cover one and two gloves with and without service', async () => {
  for (const withService of [false, true]) {
    const { commerce } = shopifyFixture();
    await commerce.listProducts();
    const first = await commerce.addProduct('black', withService);
    const parentId = first.lines.find(line => !line.isBreakIn).remoteLineId;
    assert.deepEqual(entryTotal(first, parentId), { amount: withService ? 175 : 155, currencyCode: 'USD' });
    const second = await commerce.setLineQuantity(parentId, 2);
    assert.deepEqual(entryTotal(second, parentId), { amount: withService ? 350 : 310, currencyCode: 'USD' });
    assert.equal(second.subtotal, withService ? 350 : 310);
    const backToOne = await commerce.setLineQuantity(parentId, 1);
    assert.equal(entryTotal(backToOne, parentId).amount, withService ? 175 : 155);
  }
});

test('Shopify entry total refreshes after whole-line service changes', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  const plain = await commerce.addProduct('black', false);
  const parentId = plain.lines[0].remoteLineId;
  assert.equal(entryTotal(plain, parentId).amount, 155);
  const serviced = await commerce.addBreakIn(parentId);
  assert.equal(entryTotal(serviced, parentId).amount, 175);
  const removed = await commerce.removeBreakIn(parentId);
  assert.equal(entryTotal(removed, parentId).amount, 155);
});

test('line total uses Shopify discounts and cart prices rather than variant prices', async () => {
  const { commerce } = shopifyFixture({ cartPrices: { br16: '160.00', 'break-in': '25.00' },
    discountedPrices: { br16: '145.00', 'break-in': '18.00' }, subtotalOverride: 999 });
  await commerce.listProducts();
  const cart = await commerce.addProduct('black', true);
  const parent = cart.lines.find(line => !line.isBreakIn);
  assert.equal(parent.unitPrice.amount, 160);
  assert.equal(parent.lineTotal.amount, 145);
  assert.equal(cart.lines.find(line => line.isBreakIn).lineTotal.amount, 18);
  assert.deepEqual(entryTotal(cart, parent.remoteLineId), { amount: 163, currencyCode: 'USD' });
  assert.equal(cart.subtotal, 999);
});

test('Shopify cart query normalizes code applicability and separate glove/service allocations', async () => {
  const { commerce, requests } = shopifyFixture({
    discountedPrices: { br16: '140.00' },
    discountCodes: [{ code: 'LAUNCH10', applicable: true }, { code: 'EXPIRED', applicable: false }],
    discountApplications: [{ code: 'LAUNCH10', targetType: 'LINE_ITEM', value: {
      __typename: 'PricingPercentageValue', percentage: 10
    } }],
    discountAllocations: { br16: [{ discountedAmount: { amount: '15.00', currencyCode: 'USD' },
      targetType: 'LINE_ITEM', sourceDiscountApplication: { code: 'LAUNCH10' } }] }
  });
  await commerce.listProducts();
  const cart = await commerce.addProduct('black', true);
  assert.deepEqual(cart.discountCodes, [{ code: 'LAUNCH10', applicable: true }, { code: 'EXPIRED', applicable: false }]);
  assert.deepEqual(cart.discountApplications, [{ code: 'LAUNCH10', targetType: 'LINE_ITEM', percentage: 10 }]);
  const parent = cart.lines.find(line => !line.isBreakIn);
  const child = cart.lines.find(line => line.isBreakIn);
  assert.deepEqual(parent.lineSubtotal, { amount: 155, currencyCode: 'USD' });
  assert.deepEqual(parent.lineTotal, { amount: 140, currencyCode: 'USD' });
  assert.deepEqual(parent.allDiscountAllocations, [{ amount: { amount: 15, currencyCode: 'USD' },
    targetType: 'LINE_ITEM', code: 'LAUNCH10' }]);
  assert.deepEqual(child.allDiscountAllocations, []);
  assert.equal(cart.subtotal, 160);
  // Task 2H: allocations are read per documented implementer (code or title), applications by __typename.
  assert.ok(requests.some(({ query }) => query.includes('... on CartCodeDiscountAllocation { code }') && query.includes('__typename')));
});

test('line total currency mismatch blocks checkout without combining money', async () => {
  const currencies = {};
  const { commerce } = shopifyFixture({ currencies });
  await commerce.listProducts();
  const before = await commerce.addProduct('black', true);
  const parentId = before.lines.find(line => !line.isBreakIn).remoteLineId;
  currencies['break-in'] = 'CAD';
  // Task 2H (row 3): mixed currency is invalid data, so the read rejects and nothing is combined or checked out.
  assert.ok(parentId);
  await assert.rejects(commerce.getCart(), error => error.code === 'cart-unverified');
});

test('unserviced glove unit price comes from its Shopify cart line', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  const cart = await commerce.addProduct('black', false);
  assert.deepEqual(entryUnitPrice(cart, cart.lines[0].remoteLineId), { amount: 155, currencyCode: 'USD' });
  assert.equal(cart.incomplete, false);
});

test('serviced glove unit price combines its Shopify parent and child prices', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  const cart = await commerce.addProduct('black', true);
  const parent = cart.lines.find(line => !line.isBreakIn);
  assert.deepEqual(parent.unitPrice, { amount: 155, currencyCode: 'USD' });
  assert.deepEqual(cart.lines.find(line => line.isBreakIn).unitPrice, { amount: 20, currencyCode: 'USD' });
  assert.deepEqual(entryUnitPrice(cart, parent.remoteLineId), { amount: 175, currencyCode: 'USD' });
});

test('adding service updates the selected glove unit price after Shopify confirms it', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  const before = await commerce.addProduct('black', false);
  const parentId = before.lines[0].remoteLineId;
  assert.equal(entryUnitPrice(before, parentId).amount, 155);
  const after = await commerce.addBreakIn(parentId);
  assert.equal(entryUnitPrice(after, parentId).amount, 175);
  assert.equal(after.subtotal, 175);
});

test('removing service updates the selected glove unit price after Shopify confirms it', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  const before = await commerce.addProduct('black', true);
  const parentId = before.lines.find(line => !line.isBreakIn).remoteLineId;
  assert.equal(entryUnitPrice(before, parentId).amount, 175);
  const after = await commerce.removeBreakIn(parentId);
  assert.equal(entryUnitPrice(after, parentId).amount, 155);
  assert.equal(after.subtotal, 155);
});

test('quantity two keeps the Shopify unit price rather than the extended total', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  const first = await commerce.addProduct('black', true);
  const parentId = first.lines.find(line => !line.isBreakIn).remoteLineId;
  const cart = await commerce.setLineQuantity(parentId, 2);
  assert.equal(cart.lines.find(line => line.remoteLineId === parentId).quantity, 2);
  assert.equal(cart.lines.find(line => line.isBreakIn).quantity, 2);
  assert.equal(entryUnitPrice(cart, parentId).amount, 175);
  assert.equal(cart.subtotal, 350);
});

test('mixed serviced and unserviced entries use only their own child prices', async () => {
  const { cart, servicedId, unservicedId } = await mixedCartFixture();
  assert.equal(entryUnitPrice(cart, servicedId).amount, 175);
  assert.equal(entryUnitPrice(cart, unservicedId).amount, 155);
  assert.equal(cart.subtotal, 330);
});

test('nonstandard Shopify cart prices determine the displayed unit price', async () => {
  const { commerce } = shopifyFixture({ cartPrices: { br16: '160.00', 'break-in': '25.00' } });
  await commerce.listProducts();
  assert.equal((await commerce.getBreakInService()).price, 20);
  const unserviced = await commerce.addProduct('black', false);
  assert.equal(entryUnitPrice(unserviced, unserviced.lines[0].remoteLineId).amount, 160);
  const cart = await commerce.addProduct('black', true);
  const serviced = cart.lines.find(line => !line.isBreakIn && line.serviceConfiguration === 'break-in');
  assert.equal(entryUnitPrice(cart, serviced.remoteLineId).amount, 185);
  assert.equal(cart.subtotal, 345);
});

test('currency mismatch leaves the combined price unavailable and blocks checkout', async () => {
  const currencies = {};
  const { commerce } = shopifyFixture({ currencies });
  await commerce.listProducts();
  const before = await commerce.addProduct('black', true);
  const parentId = before.lines.find(line => !line.isBreakIn).remoteLineId;
  currencies['break-in'] = 'CAD';
  // Task 2H (row 3): a cart has one currency; mixed currency is invalid, so the read rejects.
  assert.ok(parentId);
  await assert.rejects(commerce.getCart(), error => error.code === 'cart-unverified');
});

test('one serviced and one unserviced BR16 have separate parent cart-line identities', async () => {
  const { cart, servicedId, unservicedId } = await mixedCartFixture();
  assert.notEqual(servicedId, unservicedId);
  assert.deepEqual(mixedQuantities(cart, servicedId, unservicedId), { serviced: 1, unserviced: 1, service: 1 });
  assert.equal(cart.subtotal, 330);
});

test('adding unserviced then serviced BR16 keeps distinct Shopify parent attributes', async () => {
  const { commerce, restore, requests } = shopifyFixture();
  await commerce.listProducts();
  await commerce.addProduct('black', false);
  const cart = await commerce.addProduct('black', true);
  const parents = cart.lines.filter(line => !line.isBreakIn);
  assert.equal(parents.length, 2);
  assert.deepEqual(parents.map(line => line.serviceConfiguration), ['none', 'break-in']);
  assert.equal(cart.subtotal, 330);
  assert.equal(cart.lines.find(line => line.isBreakIn).parentLineId, parents[1].remoteLineId);
  assert.equal(requests.filter(item => item.query.includes('AddLines'))[0].variables.lines[0].attributes[0].value, 'break-in');
  assert.equal((await restore().getCart()).incomplete, false);
});

test('adding serviced then unserviced BR16 keeps distinct Shopify parent attributes', async () => {
  const { commerce, restore } = shopifyFixture();
  await commerce.listProducts();
  await commerce.addProduct('black', true);
  const cart = await commerce.addProduct('black', false);
  assert.deepEqual(cart.lines.filter(line => !line.isBreakIn).map(line => line.serviceConfiguration), ['break-in', 'none']);
  assert.equal(cart.subtotal, 330);
  assert.equal((await restore().getCart()).incomplete, false);
});

test('repeated unserviced additions combine by attribute without a service child', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  await commerce.addProduct('black', false);
  const cart = await commerce.addProduct('black', false);
  assert.equal(cart.lines.length, 1);
  assert.equal(cart.lines[0].quantity, 2);
  assert.equal(cart.lines[0].serviceConfiguration, 'none');
  assert.equal(cart.subtotal, 310);
});

test('repeated serviced additions combine with matching nested child quantity', async () => {
  const { commerce } = shopifyFixture();
  await commerce.listProducts();
  await commerce.addProduct('black', true);
  const cart = await commerce.addProduct('black', true);
  assert.equal(cart.lines.filter(line => !line.isBreakIn).length, 1);
  assert.equal(cart.lines.find(line => !line.isBreakIn).quantity, 2);
  assert.equal(cart.lines.find(line => line.isBreakIn).quantity, 2);
  assert.equal(cart.subtotal, 350);
});

test('incrementing the serviced BR16 changes only its parent and nested child', async () => {
  const { commerce, requests, servicedId, unservicedId } = await mixedCartFixture({ autoSyncChild: false });
  const cart = await commerce.setLineQuantity(servicedId, 2);
  assert.deepEqual(mixedQuantities(cart, servicedId, unservicedId), { serviced: 2, unserviced: 1, service: 2 });
  assert.equal(cart.subtotal, 505);
  assert.deepEqual(requests.filter(item => item.query.includes('UpdateLines')).map(item => item.variables.lines[0].id), [servicedId, 'line-2']);
});

test('incrementing the unserviced BR16 never updates Break-in Service', async () => {
  const { commerce, requests, servicedId, unservicedId } = await mixedCartFixture();
  const cart = await commerce.setLineQuantity(unservicedId, 2);
  assert.deepEqual(mixedQuantities(cart, servicedId, unservicedId), { serviced: 1, unserviced: 2, service: 1 });
  assert.equal(cart.subtotal, 485);
  assert.deepEqual(requests.filter(item => item.query.includes('UpdateLines')).map(item => item.variables.lines[0].id), [unservicedId]);
});

test('decrementing the serviced BR16 synchronizes only its nested child', async () => {
  const { commerce, servicedId, unservicedId } = await mixedCartFixture({ autoSyncChild: false });
  await commerce.setLineQuantity(servicedId, 2);
  const cart = await commerce.setLineQuantity(servicedId, 1);
  assert.deepEqual(mixedQuantities(cart, servicedId, unservicedId), { serviced: 1, unserviced: 1, service: 1 });
  assert.equal(cart.subtotal, 330);
});

test('decrementing the unserviced BR16 leaves the serviced line unchanged', async () => {
  const { commerce, servicedId, unservicedId } = await mixedCartFixture();
  await commerce.setLineQuantity(unservicedId, 2);
  const cart = await commerce.setLineQuantity(unservicedId, 1);
  assert.deepEqual(mixedQuantities(cart, servicedId, unservicedId), { serviced: 1, unserviced: 1, service: 1 });
  assert.equal(cart.subtotal, 330);
});

test('removing the serviced parent cascades its child and retains unserviced BR16', async () => {
  const { commerce, requests, servicedId, unservicedId } = await mixedCartFixture();
  const cart = await commerce.removeLine(servicedId);
  assert.deepEqual(mixedQuantities(cart, servicedId, unservicedId), { serviced: 0, unserviced: 1, service: 0 });
  assert.equal(cart.subtotal, 155);
  assert.deepEqual(requests.find(item => item.query.includes('RemoveLines')).variables.lineIds, [servicedId]);
});

test('removing the unserviced parent retains serviced BR16 and its child', async () => {
  const { commerce, requests, servicedId, unservicedId } = await mixedCartFixture();
  const cart = await commerce.removeLine(unservicedId);
  assert.deepEqual(mixedQuantities(cart, servicedId, unservicedId), { serviced: 1, unserviced: 0, service: 1 });
  assert.equal(cart.subtotal, 175);
  assert.deepEqual(requests.find(item => item.query.includes('RemoveLines')).variables.lineIds, [unservicedId]);
});

test('restoring a mixed BR16 cart preserves both parent IDs and child mapping', async () => {
  const { restore, servicedId, unservicedId } = await mixedCartFixture();
  const cart = await restore().getCart();
  assert.deepEqual(mixedQuantities(cart, servicedId, unservicedId), { serviced: 1, unserviced: 1, service: 1 });
  assert.equal(cart.incomplete, false);
});

test('removing service from one glove retains it and uses Shopify subtotal', async () => {
  const { commerce, requests } = shopifyFixture();
  await commerce.listProducts();
  const before = await commerce.addProduct('black', true);
  const parent = before.lines.find(line => !line.isBreakIn);
  const child = before.lines.find(line => line.isBreakIn);
  const after = await commerce.removeBreakIn(parent.remoteLineId);
  assert.equal(before.subtotal, 175);
  assert.equal(after.subtotal, 155);
  assert.equal(after.lines.find(line => !line.isBreakIn).quantity, 1);
  assert.equal(after.lines.some(line => line.isBreakIn), false);
  assert.deepEqual(requests.find(item => item.query.includes('RemoveLines')).variables.lineIds, [child.remoteLineId]);
});

test('removing service from two gloves changes only one glove', async () => {
  const { commerce, restore } = shopifyFixture();
  await commerce.listProducts();
  const first = await commerce.addProduct('black', true);
  const parentId = first.lines.find(line => !line.isBreakIn).remoteLineId;
  const before = await commerce.setLineQuantity(parentId, 2);
  assert.equal(before.subtotal, 350);
  const after = await commerce.removeBreakIn(parentId);
  assert.equal(after.subtotal, 330);
  assert.deepEqual(after.lines.filter(line => !line.isBreakIn).map(line => [line.serviceConfiguration, line.quantity]),
    [['break-in', 1], ['none', 1]]);
  assert.equal(after.lines.find(line => line.isBreakIn).quantity, 1);
  assert.deepEqual((await restore().getCart()).lines, after.lines);
});

test('adding service to one existing glove uses parent.lineId and Shopify subtotal', async () => {
  const { commerce, requests, restore } = shopifyFixture();
  await commerce.listProducts();
  const before = await commerce.addProduct('black', false);
  const parentId = before.lines[0].remoteLineId;
  const after = await commerce.addBreakIn(parentId);
  assert.equal(before.subtotal, 155);
  assert.equal(after.subtotal, 175);
  assert.equal(after.lines.find(line => line.isBreakIn).parentLineId, parentId);
  assert.deepEqual(requests.filter(item => item.query.includes('AddLines')).at(-1).variables.lines,
    [{ merchandiseId: 'gid://variant/service', quantity: 1, attributes: serviceAttributes(), parent: { lineId: parentId } }]);
  assert.deepEqual((await restore().getCart()).lines, after.lines);
});

test('adding service to two existing gloves changes only one glove', async () => {
  const { commerce, requests } = shopifyFixture();
  await commerce.listProducts();
  const first = await commerce.addProduct('black', false);
  const parentId = first.lines[0].remoteLineId;
  const before = await commerce.setLineQuantity(parentId, 2);
  assert.equal(before.subtotal, 310);
  const after = await commerce.addBreakIn(parentId);
  assert.equal(after.subtotal, 330);
  assert.equal(after.lines.find(line => line.isBreakIn).quantity, 1);
  assert.deepEqual(requests.filter(item => item.query.includes('AddLines')).at(-1).variables.lines,
    [{ merchandiseId: 'gid://variant/service', quantity: 1,
      attributes: serviceAttributes(), parent: { lineId: after.lines.find(line => line.serviceConfiguration === 'break-in').remoteLineId } }]);
});

test('adding service targets only the chosen unserviced BR16 parent', async () => {
  const { commerce, servicedId, unservicedId, requests } = await mixedCartFixture();
  const after = await commerce.addBreakIn(unservicedId);
  const children = after.lines.filter(line => line.isBreakIn);
  assert.equal(children.reduce((sum, line) => sum + line.quantity, 0), 2);
  assert.equal(after.lines.filter(line => !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 2);
  assert.equal(after.subtotal, 350);
  assert.ok(requests.some(item => item.query.includes('UpdateLines') &&
    item.variables.lines[0].id === unservicedId &&
    item.variables.lines[0].attributes[0].value === 'break-in'));
  assert.equal(after.lines.some(line => line.remoteLineId === servicedId || line.remoteLineId === unservicedId), true);
});

test('removing service targets only the chosen serviced BR16 parent', async () => {
  const { commerce, servicedId, unservicedId } = await mixedCartFixture();
  const after = await commerce.removeBreakIn(servicedId);
  assert.equal(after.subtotal, 310);
  assert.equal(after.lines.some(line => line.isBreakIn), false);
  assert.equal(after.lines.filter(line => !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 2);
  assert.equal(after.lines.some(line => line.remoteLineId === unservicedId), true);
});

test('service removal accepts Shopify merging equivalent unserviced parents', async () => {
  const { commerce, restore, servicedId } = await mixedCartFixture();
  const after = await commerce.removeBreakIn(servicedId);
  assert.equal(after.subtotal, 310);
  assert.equal(after.lines.filter(line => !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 2);
  assert.equal(after.lines.some(line => line.isBreakIn), false);
  assert.deepEqual((await restore().getCart()).lines, after.lines);
});

test('service addition accepts Shopify merging the selected parent into an equivalent serviced entry', async () => {
  const { commerce, restore, unservicedId } = await mixedCartFixture();
  const after = await commerce.addBreakIn(unservicedId);
  assert.equal(after.subtotal, 350);
  assert.equal(after.lines.filter(line => !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 2);
  assert.equal(after.lines.find(line => line.isBreakIn).quantity, 2);
  assert.deepEqual((await restore().getCart()).lines, after.lines);
});

test('service addition re-reads a re-keyed parent ID before attaching its child', async () => {
  const { commerce, requests, restore } = shopifyFixture({ rekeyOnAttributeUpdate: true });
  await commerce.listProducts();
  const before = await commerce.addProduct('black', false);
  const oldId = before.lines[0].remoteLineId;
  const after = await commerce.addBreakIn(oldId);
  const parent = after.lines.find(line => !line.isBreakIn);
  assert.notEqual(parent.remoteLineId, oldId);
  assert.deepEqual(requests.filter(item => item.query.includes('AddLines')).at(-1).variables.lines[0].parent,
    { lineId: parent.remoteLineId });
  assert.equal(after.lines.find(line => line.isBreakIn).parentLineId, parent.remoteLineId);
  assert.equal((await restore().getCart()).incomplete, false);
});

test('service removal re-reads a re-keyed parent and may consolidate unserviced lines', async () => {
  const { commerce, servicedId, restore } = await mixedCartFixture({ rekeyOnAttributeUpdate: true });
  const after = await commerce.removeBreakIn(servicedId);
  assert.equal(after.subtotal, 310);
  assert.equal(after.lines.filter(line => !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0), 2);
  assert.equal(after.lines.some(line => line.isBreakIn), false);
  assert.equal((await restore().getCart()).incomplete, false);
});

async function splitFixture(withService, quantity, options = {}) {
  const fixture = shopifyFixture(options);
  await fixture.commerce.listProducts();
  const first = await fixture.commerce.addProduct('black', withService);
  let cart = first;
  if (options.rekeyOnQuantityUpdate) {
    for (let count = 1; count < quantity; count++) cart = await fixture.commerce.addProduct('black', withService);
  } else if (quantity > 1) {
    cart = await fixture.commerce.setLineQuantity(first.lines.find(line => !line.isBreakIn).remoteLineId, quantity);
  }
  const parentId = cart.lines.find(line => !line.isBreakIn).remoteLineId;
  return { fixture, cart, parentId };
}

function assertServiceChildrenMatch(cart) {
  for (const parent of cart.lines.filter(line => !line.isBreakIn)) {
    const children = cart.lines.filter(line => line.isBreakIn && line.parentLineId === parent.remoteLineId);
    assert.equal(children.length, parent.serviceConfiguration === 'break-in' ? 1 : 0);
    if (children.length) assert.equal(children[0].quantity, parent.quantity);
  }
}

function gloveCount(cart) {
  return cart.lines.filter(line => !line.isBreakIn).reduce((sum, line) => sum + line.quantity, 0);
}

test('serviced quantity two splits into one serviced and one unserviced glove', async () => {
  const { fixture, cart: before, parentId } = await splitFixture(true, 2);
  const markerAtMutation = [];
  fixture.observeMutations(({ storage }) => markerAtMutation.push(fixture.commerce.readCartSafety().unsafeId));
  const after = await fixture.commerce.removeBreakIn(parentId);
  assert.deepEqual(after.lines.filter(line => !line.isBreakIn).map(line => [line.serviceConfiguration, line.quantity]),
    [['break-in', 1], ['none', 1]]);
  assertServiceChildrenMatch(after);
  assert.equal(gloveCount(before), gloveCount(after));
  assert.equal(after.subtotal, 330);
  assert.equal(entryTotal(after, after.lines.find(line => line.serviceConfiguration === 'break-in').remoteLineId).amount, 175);
  assert.equal(entryTotal(after, after.lines.find(line => line.serviceConfiguration === 'none').remoteLineId).amount, 155);
  assert.ok(markerAtMutation.every(value => value === after.id));
  assert.equal(fixture.storage.getItem('anawin-shopify-unsafe-cart-id'), null);
  assert.equal((await fixture.restore().getCart()).incomplete, false);
});

test('unserviced quantity two splits into one unserviced and one serviced glove', async () => {
  const { fixture, cart: before, parentId } = await splitFixture(false, 2);
  const markerAtMutation = [];
  fixture.observeMutations(({ storage }) => markerAtMutation.push(fixture.commerce.readCartSafety().unsafeId));
  const after = await fixture.commerce.addBreakIn(parentId);
  assert.deepEqual(after.lines.filter(line => !line.isBreakIn).map(line => [line.serviceConfiguration, line.quantity]),
    [['none', 1], ['break-in', 1]]);
  assertServiceChildrenMatch(after);
  assert.equal(gloveCount(before), gloveCount(after));
  assert.equal(after.subtotal, 330);
  assert.ok(markerAtMutation.every(value => value === after.id));
  assert.equal(fixture.storage.getItem('anawin-shopify-unsafe-cart-id'), null);
  assert.equal((await fixture.restore().getCart()).incomplete, false);
});

test('serviced quantity three removes service from exactly one glove', async () => {
  const { fixture, parentId } = await splitFixture(true, 3, { autoSyncChild: false });
  const after = await fixture.commerce.removeBreakIn(parentId);
  assert.equal(after.lines.find(line => line.serviceConfiguration === 'break-in').quantity, 2);
  assert.equal(after.lines.find(line => line.serviceConfiguration === 'none').quantity, 1);
  assertServiceChildrenMatch(after);
  assert.equal(gloveCount(after), 3);
  assert.equal(after.subtotal, 505);
});

test('split destination keeps source merchandise and non-service attributes', async () => {
  const { fixture, parentId } = await splitFixture(true, 2);
  const source = fixture.lines.find(line => line.id === parentId);
  source.attributes.push({ key: 'gift-note', value: 'practice' });
  const after = await fixture.commerce.removeBreakIn(parentId);
  const destination = after.lines.find(line => line.serviceConfiguration === 'none');
  assert.equal(destination.merchandiseId, after.lines.find(line => line.serviceConfiguration === 'break-in').merchandiseId);
  assert.deepEqual(destination.attributes, [{ key: 'gift-note', value: 'practice' }, { key: '_anawin_service', value: 'none' }]);
  assertServiceChildrenMatch(after);
});

test('adding service to one glove preserves its other source attributes', async () => {
  const { fixture, parentId } = await splitFixture(false, 2);
  fixture.lines.find(line => line.id === parentId).attributes.push({ key: 'gift-note', value: 'practice' });
  const after = await fixture.commerce.addBreakIn(parentId);
  const destination = after.lines.find(line => line.serviceConfiguration === 'break-in');
  assert.deepEqual(destination.attributes, [{ key: 'gift-note', value: 'practice' },
    ...gloveServiceAttributes()]);
  assert.equal(destination.merchandiseId, after.lines.find(line => line.serviceConfiguration === 'none').merchandiseId);
  assertServiceChildrenMatch(after);
});

test('one serviced glove merges into an existing compatible unserviced line', async () => {
  const { fixture, parentId } = await splitFixture(true, 2);
  const mixed = await fixture.commerce.addProduct('black', false);
  const existing = mixed.lines.find(line => line.serviceConfiguration === 'none');
  const after = await fixture.commerce.removeBreakIn(parentId);
  assert.equal(after.lines.filter(line => line.serviceConfiguration === 'none').length, 1);
  assert.equal(after.lines.find(line => line.serviceConfiguration === 'none').remoteLineId, existing.remoteLineId);
  assert.equal(after.lines.find(line => line.serviceConfiguration === 'none').quantity, 2);
  assert.equal(after.lines.find(line => line.serviceConfiguration === 'break-in').quantity, 1);
  assertServiceChildrenMatch(after);
  assert.equal(gloveCount(after), 3);
  assert.equal(after.subtotal, 485);
});

test('one unserviced glove merges into an existing compatible serviced line', async () => {
  const { fixture, parentId } = await splitFixture(false, 2);
  const mixed = await fixture.commerce.addProduct('black', true);
  const existing = mixed.lines.find(line => line.serviceConfiguration === 'break-in');
  const after = await fixture.commerce.addBreakIn(parentId);
  assert.equal(after.lines.filter(line => line.serviceConfiguration === 'break-in').length, 1);
  assert.equal(after.lines.find(line => line.serviceConfiguration === 'break-in').remoteLineId, existing.remoteLineId);
  assert.equal(after.lines.find(line => line.serviceConfiguration === 'break-in').quantity, 2);
  assert.equal(after.lines.find(line => line.serviceConfiguration === 'none').quantity, 1);
  assertServiceChildrenMatch(after);
  assert.equal(gloveCount(after), 3);
  assert.equal(after.subtotal, 505);
});

for (const withService of [false, true]) {
  test(`split follows re-keyed line IDs when ${withService ? 'removing' : 'adding'} service`, async () => {
    const { fixture, parentId } = await splitFixture(withService, 2,
      { rekeyOnAdd: true, rekeyOnQuantityUpdate: true, autoSyncChild: false });
    const after = withService ? await fixture.commerce.removeBreakIn(parentId) : await fixture.commerce.addBreakIn(parentId);
    assert.equal(after.incomplete, false);
    assert.equal(gloveCount(after), 2);
    assertServiceChildrenMatch(after);
    assert.equal((await fixture.restore().getCart()).incomplete, false);
  });
}

for (const withService of [false, true]) {
  for (const boundary of [1, 2, 3]) {
    test(`split ${withService ? 'removal' : 'addition'} failure at mutation ${boundary} stays safe`, async () => {
      const { fixture, parentId } = await splitFixture(withService, 2, { autoSyncChild: false });
      fixture.failNextMutation(boundary);
      await assert.rejects(withService ? fixture.commerce.removeBreakIn(parentId) : fixture.commerce.addBreakIn(parentId),
        /Partial mutation failed/);
      const restored = await fixture.restore().getCart();
      assert.equal(restored.incomplete, boundary !== 1);
      if (boundary === 1) assertServiceChildrenMatch(restored);
      assert.equal(fixture.commerce.readCartSafety().unsafeId, boundary === 1 ? null : restored.id);
    });
  }
}

for (const withService of [false, true]) {
  test(`uncertain split ${withService ? 'removal' : 'addition'} leaves checkout blocked after refresh`, async () => {
    const { fixture, parentId } = await splitFixture(withService, 2);
    fixture.failAfterNextMutation();
    await assert.rejects(withService ? fixture.commerce.removeBreakIn(parentId) : fixture.commerce.addBreakIn(parentId), /503/);
    assert.equal((await fixture.restore().getCart()).incomplete, true);
    assert.equal(fixture.commerce.readCartSafety().unsafeId, 'gid://shopify/Cart/c1?key=k1');
  });
}

test('native child and parent attribute disagreement blocks checkout after restoration', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const cart = await fixture.commerce.addProduct('black', true);
  const parentId = cart.lines.find(line => !line.isBreakIn).remoteLineId;
  fixture.lines.find(line => line.id === parentId).attributes[0].value = 'none';
  assert.equal((await fixture.restore().getCart()).incomplete, true);
  fixture.lines.find(line => line.id === parentId).attributes[0].value = 'break-in';
  fixture.lines.find(line => line.id === parentId).attributes = [];
  assert.equal((await fixture.restore().getCart()).incomplete, true);
});

test('partial service addition failure remains fail-closed after refresh', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const before = await fixture.commerce.addProduct('black', false);
  fixture.failNextMutation(2);
  await assert.rejects(fixture.commerce.addBreakIn(before.lines[0].remoteLineId), /Partial mutation failed/);
  const restored = await fixture.restore().getCart();
  assert.equal(restored.incomplete, true);
  assert.equal(restored.lines[0].serviceConfiguration, 'break-in');
  assert.equal(restored.lines.some(line => line.isBreakIn), false);
});

test('partial service removal failure remains fail-closed after refresh', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const before = await fixture.commerce.addProduct('black', true);
  fixture.failNextMutation(2);
  await assert.rejects(fixture.commerce.removeBreakIn(before.lines.find(line => !line.isBreakIn).remoteLineId),
    /Partial mutation failed/);
  const restored = await fixture.restore().getCart();
  assert.equal(restored.incomplete, true);
  assert.equal(restored.lines[0].serviceConfiguration, 'break-in');
  assert.equal(restored.lines.some(line => line.isBreakIn), false);
});

test('service mutations surface Shopify user and API errors without changing cart', async () => {
  const fixture = await mixedCartFixture();
  fixture.setUserError('Service unavailable');
  await assert.rejects(fixture.commerce.addBreakIn(fixture.unservicedId), /Service unavailable/);
  await assert.rejects(fixture.commerce.removeBreakIn(fixture.servicedId), /Service unavailable/);
  fixture.setUserError('');
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.addBreakIn(fixture.unservicedId), /503/);
  await assert.rejects(fixture.commerce.removeBreakIn(fixture.servicedId), /cart is incomplete/);
  const cart = await fixture.commerce.getCart();
  assert.equal(cart.incomplete, true);
  assert.equal(cart.subtotal, 330);
  assert.deepEqual(mixedQuantities(cart, fixture.servicedId, fixture.unservicedId), { serviced: 1, unserviced: 1, service: 1 });
});

test('Shopify user errors leave the cart intact', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.setUserError('Quantity unavailable');
  await assert.rejects(fixture.commerce.setQuantity('black', 2), /Quantity unavailable/);
  assert.equal((await fixture.commerce.getCart()).subtotal, 155);
});

const discountMoney = amount => ({ amount: String(amount), currencyCode: 'USD' });
const discountScenario = codes => {
  const launch = codes.some(code => code.toLowerCase() === 'launch10');
  const extra = codes.some(code => code.toLowerCase() === 'extra');
  const amount = (launch ? 15 : 0) + (extra ? 5 : 0);
  return {
    discountCodes: codes.map(code => ({ code, applicable: ['launch10', 'extra'].includes(code.toLowerCase()) })),
    discountApplications: codes.filter(code => ['launch10', 'extra'].includes(code.toLowerCase()))
      .map(code => ({ code, targetType: 'LINE_ITEM', value: { __typename: 'PricingPercentageValue', percentage: 10 } })),
    discountedPrices: { br16: String(155 - amount) },
    discountAllocations: amount ? { br16: codes.filter(code => ['launch10', 'extra'].includes(code.toLowerCase()))
      .map(code => ({ discountedAmount: discountMoney(code.toLowerCase() === 'extra' ? 5 : 15),
        targetType: 'LINE_ITEM', sourceDiscountApplication: { code } })) } : {}
  };
};

test('applying and removing a code use Shopify cart prices and preserve checkout URL', async () => {
  const fixture = shopifyFixture({ discountScenario });
  await fixture.commerce.listProducts();
  const before = await fixture.commerce.addProduct('black', false);
  const applied = await fixture.commerce.applyDiscountCode('  LAUNCH10  ');
  assert.equal(applied.discountCodes[0].applicable, true);
  assert.equal(applied.lines[0].lineTotal.amount, 140);
  assert.equal(applied.checkoutUrl, before.checkoutUrl);
  assert.deepEqual(fixture.requests.find(item => item.query.includes('UpdateDiscountCodes')).variables,
    { cartId: before.id, discountCodes: ['LAUNCH10'] });
  const restored = await fixture.commerce.removeDiscountCode('launch10');
  assert.deepEqual(restored.discountCodes, []);
  assert.equal(restored.lines[0].lineTotal.amount, 155);
  assert.equal(restored.checkoutUrl, before.checkoutUrl);
  assert.deepEqual(fixture.requests.filter(item => item.query.includes('UpdateDiscountCodes')).at(-1).variables,
    { cartId: before.id, discountCodes: [] });
});

test('non-applicable code is retained as non-applicable without altering Shopify prices', async () => {
  const fixture = shopifyFixture({ discountScenario });
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  const cart = await fixture.commerce.applyDiscountCode('NOPE');
  assert.deepEqual(cart.discountCodes, [{ code: 'NOPE', applicable: false }]);
  assert.equal(cart.lines[0].lineTotal.amount, 155);
  assert.equal(cart.subtotal, 155);
  assert.equal((await fixture.commerce.removeDiscountCode('NOPE')).discountCodes.length, 0);
});

test('existing codes survive additions and removing one preserves the other', async () => {
  const fixture = shopifyFixture({ discountScenario });
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  await fixture.commerce.applyDiscountCode('LAUNCH10');
  const two = await fixture.commerce.applyDiscountCode('EXTRA');
  assert.deepEqual(two.discountCodes.map(item => item.code), ['LAUNCH10', 'EXTRA']);
  assert.equal(two.lines[0].lineTotal.amount, 135);
  const one = await fixture.commerce.removeDiscountCode('launch10');
  assert.deepEqual(one.discountCodes.map(item => item.code), ['EXTRA']);
  assert.equal(one.lines[0].lineTotal.amount, 150);
  const mutationVariables = fixture.requests.filter(item => item.query.includes('UpdateDiscountCodes')).map(item => item.variables.discountCodes);
  assert.deepEqual(mutationVariables, [['LAUNCH10'], ['LAUNCH10', 'EXTRA'], ['EXTRA']]);
});

test('duplicate codes are ignored regardless of case or surrounding spaces', async () => {
  const fixture = shopifyFixture({ discountScenario });
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  await fixture.commerce.applyDiscountCode('LAUNCH10');
  const duplicate = await fixture.commerce.applyDiscountCode('  launch10 ');
  assert.equal(duplicate.discountCodes.length, 1);
  assert.equal(fixture.requests.filter(item => item.query.includes('UpdateDiscountCodes')).length, 1);
});

test('discount user errors and API failures are surfaced without invented savings', async () => {
  const fixture = shopifyFixture({ discountScenario });
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.setUserError('Discount unavailable');
  await assert.rejects(fixture.commerce.applyDiscountCode('LAUNCH10'), /Discount unavailable/);
  fixture.setUserError('');
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.applyDiscountCode('LAUNCH10'), /503/);
  fixture.setApiError(false);
  const cart = await fixture.commerce.getCart();
  assert.equal(cart.subtotal, 155);
  assert.deepEqual(cart.discountCodes, []);
});

test('Shopify discount warnings remain available alongside the returned cart', async () => {
  const fixture = shopifyFixture({ discountScenario,
    discountWarnings: [{ code: 'DISCOUNT_CODE_NOT_HONOURED', message: 'Some discounts were not honored.' }] });
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  const cart = await fixture.commerce.applyDiscountCode('NOPE');
  assert.equal(cart.discountCodes[0].applicable, false);
  assert.deepEqual(cart.discountWarnings, ['Some discounts were not honored.']);
});

// Purchase-readiness: optional service lookups overlap the required glove lookups.
function gatedProductFetch(fixture, gatedHandles) {
  const started = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const fetchImpl = async (url, request) => {
    const { variables } = JSON.parse(request.body);
    if (variables?.handle) started.push(variables.handle);
    if (gatedHandles.includes(variables?.handle)) await gate;
    return fixture.fetchImpl(url, request);
  };
  return { started, release, fetchImpl };
}

test('service lookups start alongside glove lookups instead of after them', async () => {
  for (const fullSize of [false, true]) {
    const fixture = shopifyFixture({ fullSize });
    const gated = gatedProductFetch(fixture, Object.values(fixture.config.handles));
    const commerce = createShopifyCommerce(fixture.config, fixture.storage, gated.fetchImpl, fixture.locks);
    const listing = commerce.listProducts();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.ok(gated.started.includes('break-in'), 'trainer service lookup starts before gloves resolve');
    assert.equal(gated.started.includes('full-size-glove-break-in-service'), fullSize, 'full-size service lookup only when full-size gloves are configured');
    gated.release();
    await listing;
    assert.equal((await commerce.getBreakInService()).available, true);
    if (fullSize) assert.equal((await commerce.getFullSizeBreakInService()).available, true);
    const serviceLookups = handle => gated.started.filter(item => item === handle).length;
    assert.equal(serviceLookups('break-in'), 1, 'prefetched service is reused, not requested twice');
    assert.equal(serviceLookups('full-size-glove-break-in-service'), fullSize ? 1 : 0);
  }
});

test('a prefetched service is still validated against the loaded glove currency', async () => {
  const { commerce } = shopifyFixture({ currencies: { 'break-in': 'CAD' } });
  await commerce.listProducts();
  const service = await commerce.getBreakInService();
  assert.equal(service.available, false);
  await assert.rejects(commerce.addProduct('black', true), /Break-in service is not currently available/);
  assert.equal((await commerce.addProduct('black', false)).lines.length, 1, 'glove-only purchase still works');
});

test('a failed prefetched service lookup disables only the service and is retried on the next load', async () => {
  for (const serviceState of ['failed', 'missing', 'sold-out', 'invalid-price']) {
    const fixture = shopifyFixture({ serviceState });
    const raw = createShopifyCommerce(fixture.config, fixture.storage, fixture.fetchImpl, fixture.locks);
    await raw.listProducts();
    assert.equal((await raw.getBreakInService()).available, false, serviceState);
    const lookups = () => fixture.requests.filter(({ variables }) => variables?.handle === 'break-in').length;
    assert.equal(lookups(), 1, serviceState);
    await raw.getBreakInService();
    assert.equal(lookups(), 2, `${serviceState}: a later call fetches fresh state`);
    await raw.listProducts();
    assert.equal(lookups(), 3, `${serviceState}: each product load starts a new lookup`);
  }
});

async function withoutUnhandledRejections(run) {
  const unhandled = [];
  const listener = error => unhandled.push(error);
  process.on('unhandledRejection', listener);
  try {
    await run();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(unhandled, [], 'no unhandled rejection');
  } finally { process.off('unhandledRejection', listener); }
}

test('a service lookup rejected before glove lookups resolve is contained and keeps glove-only purchases', async () => {
  for (const failure of ['network', 'http']) await withoutUnhandledRejections(async () => {
    const fixture = shopifyFixture();
    const gated = gatedProductFetch(fixture, Object.values(fixture.config.handles));
    const fetchImpl = async (url, request) => {
      if (JSON.parse(request.body).variables?.handle === 'break-in') {
        if (failure === 'network') throw new TypeError('Failed to fetch');
        return { ok: false, status: 503 };
      }
      return gated.fetchImpl(url, request);
    };
    const commerce = createShopifyCommerce(fixture.config, fixture.storage, fetchImpl, fixture.locks);
    const listing = commerce.listProducts();
    for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); // service settles first
    gated.release();
    await listing;
    assert.equal((await commerce.getBreakInService()).available, false, failure);
    await assert.rejects(commerce.addProduct('black', true), /Break-in service is not currently available/);
    const cart = await commerce.addProduct('black', false);
    assert.equal(cart.lines.length, 1); assert.equal(cart.incomplete, false);
  });
});

test('an early full-size service rejection leaves the trainer service and full-size glove-only paths intact', async () => {
  await withoutUnhandledRejections(async () => {
    const fixture = shopifyFixture({ fullSize: true });
    const gated = gatedProductFetch(fixture, Object.values(fixture.config.handles));
    const commerce = createShopifyCommerce(fixture.config, fixture.storage, async (url, request) => {
      if (JSON.parse(request.body).variables?.handle === 'full-size-glove-break-in-service') throw new TypeError('Failed to fetch');
      return gated.fetchImpl(url, request);
    }, fixture.locks);
    const listing = commerce.listProducts();
    for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
    gated.release();
    await listing;
    assert.equal((await commerce.getBreakInService()).available, true);
    assert.equal((await commerce.getFullSizeBreakInService()).available, false);
    const cart = await commerce.addProduct('full-mint', false, undefined, 'gid://variant/mi26-right');
    assert.equal(cart.incomplete, false);
  });
});

test('a product-loading failure leaves no reusable prefetch, and a retry loads products and services fresh', async () => {
  await withoutUnhandledRejections(async () => {
    const fixture = shopifyFixture();
    let failGlove = true;
    const commerce = createShopifyCommerce(fixture.config, fixture.storage, async (url, request) => {
      if (JSON.parse(request.body).variables?.handle === 'ob16' && failGlove) return { ok: false, status: 503 };
      return fixture.fetchImpl(url, request);
    }, fixture.locks);
    await assert.rejects(commerce.listProducts(), /503/);
    failGlove = false;
    const products = await commerce.listProducts();
    assert.deepEqual(products.filter(product => product.line !== 'full-size').map(product => product.available), [true, true, true]);
    assert.equal((await commerce.getBreakInService()).available, true);
    const lookups = fixture.requests.filter(({ variables }) => variables?.handle === 'break-in').length;
    assert.equal(lookups, 2, 'the retry starts its own service lookup');
    const cart = await commerce.addProduct('black', true);
    assert.equal(cart.lines.length, 2);
    assert.equal(cart.lines.find(line => line.isBreakIn).parentLineId, cart.lines.find(line => !line.isBreakIn).remoteLineId);
  });
});

const stockSafety = fixture => fixture.commerce.readCartSafety();
const gloveLine = (cart, productId) => cart.lines.find(line => !line.isBreakIn && line.productId === productId);

test('stock limit: a definitive Shopify rejection keeps the verified cart usable and says so', async () => {
  const fixture = shopifyFixture({ stock: { cl16: 3 } });
  await fixture.commerce.listProducts();
  let cart = await fixture.commerce.addProduct('brown', false);
  cart = await fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 3);
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 4),
      error => error.code === 'stock-limit' && error.message === 'No more CL16-TR available right now. Your cart still has 3.');
    const safety = stockSafety(fixture);
    assert.notEqual(safety.unsafeId, safety.id, 'no unresolved mutation is recorded');
    assert.notEqual(safety.pendingCartId, safety.id);
    cart = await fixture.commerce.getCart();
    assert.equal(cart.incomplete, false);
    assert.equal(gloveLine(cart, 'brown').quantity, 3);
    assert.equal(checkoutCartIsComplete(cart), true);
  }
  assert.equal(commerceErrorMessage({ code: 'stock-limit', message: 'No more CL16 available right now. Your cart still has 3.' }, 'cart'),
    'No more CL16 available right now. Your cart still has 3.');
  // The same cart keeps working afterwards.
  cart = await fixture.commerce.addProduct('black', false);
  assert.equal(gloveLine(cart, 'black').quantity, 1);
  assert.equal(checkoutCartIsComplete(cart), true);
  // Adding the capped glove again from its page is the same definitive rejection.
  await assert.rejects(fixture.commerce.addProduct('brown', false), error => error.code === 'stock-limit');
  assert.equal((await fixture.commerce.getCart()).incomplete, false);
});

test('stock limit on a glove with Break-In service clears the pre-flight lock and keeps the pair intact', async () => {
  const fixture = shopifyFixture({ stock: { br16: 2 } });
  await fixture.commerce.listProducts();
  let cart = await fixture.commerce.addProduct('black', true, { level: 'Medium (65%)', wearingStyle: 'Traditional' });
  cart = await fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2);
  const service = () => cart.lines.find(line => line.isBreakIn && line.parentLineId === gloveLine(cart, 'black').remoteLineId);
  assert.equal(service().quantity, 2);
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 3), error => error.code === 'stock-limit');
  cart = await fixture.commerce.getCart();
  assert.equal(cart.incomplete, false);
  assert.equal(gloveLine(cart, 'black').quantity, 2);
  assert.equal(service().quantity, 2);
  assert.equal(checkoutCartIsComplete(cart), true);
  // A serviced add of the same glove at its limit is rejected the same way.
  await assert.rejects(fixture.commerce.addProduct('black', true, { level: 'Medium (65%)', wearingStyle: 'Traditional' }), error => error.code === 'stock-limit');
  cart = await fixture.commerce.getCart();
  assert.equal(cart.incomplete, false);
  assert.equal(service().quantity, 2);
});

test('stock limit keeps applied discounts and totals', async () => {
  const fixture = shopifyFixture({ stock: { br16: 1 }, discountScenario: codes => ({
    discountCodes: codes.map(code => ({ code, applicable: true })), discountedPrices: codes.length ? { br16: '140.00' } : {},
    discountAllocations: codes.length ? { br16: [{ discountedAmount: { amount: '15', currencyCode: 'USD' }, targetType: 'LINE_ITEM', sourceDiscountApplication: { code: codes[0] } }] } : {}
  }) });
  await fixture.commerce.listProducts();
  let cart = await fixture.commerce.addProduct('black', false);
  cart = await fixture.commerce.applyDiscountCode('LAUNCH10');
  const before = { codes: cart.discountCodes, total: gloveLine(cart, 'black').lineTotal.amount };
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2), error => error.code === 'stock-limit');
  cart = await fixture.commerce.getCart();
  assert.deepEqual(cart.discountCodes, before.codes);
  assert.equal(gloveLine(cart, 'black').lineTotal.amount, before.total);
});

test('a stock warning with any other cart change is never treated as success or as a clean rejection', async () => {
  const fixture = shopifyFixture({ stock: { cl16: 5 } });
  await fixture.commerce.listProducts();
  let cart = await fixture.commerce.addProduct('brown', false);
  cart = await fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 3);
  // Availability drops below the cart quantity: Shopify caps the line to 2 when 4 is requested.
  fixture.setStock('cl16', 2);
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 4), error => error.code !== 'stock-limit');
  cart = await fixture.commerce.getCart();
  assert.equal(cart.incomplete, true, 'the changed cart stays unresolved');
  assert.equal(checkoutCartIsComplete(cart), false, 'checkout stays blocked');
  assert.equal(stockSafety(fixture).unsafeId, cart.id);
  assert.equal(cart.recoveryAvailable, true, 'a verified-items recovery is offered');
});

test('a network failure on a quantity change at the limit stays uncertain rather than a stock rejection', async () => {
  const fixture = shopifyFixture({ stock: { cl16: 1 } });
  await fixture.commerce.listProducts();
  const cart = await fixture.commerce.addProduct('brown', false);
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 2), error => error.code === 'uncertain');
  fixture.setApiError(false);
  assert.equal((await fixture.commerce.getCart()).incomplete, true);
});

// Cross-tab safety: two commerce instances share one storage and one Shopify cart, like two tabs.
const UNSAFE_KEY = 'anawin-shopify-unsafe-cart-id';
const PENDING_KEY = 'anawin-shopify-pending-mutation';
const verifierFor = commerce => createCheckoutVerifier({ getCart: () => commerce.getCart(), readSafety: () => commerce.readCartSafety() });
async function stockLimitedCart() {
  const fixture = shopifyFixture({ stock: { cl16: 2, br16: 2 } });
  await fixture.commerce.listProducts();
  let cart = await fixture.commerce.addProduct('brown', false);
  cart = await fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 2);
  cart = await fixture.commerce.addProduct('black', true, { level: 'Medium (65%)', wearingStyle: 'Traditional' });
  return { fixture, cart };
}

test('cross-tab: a stock rejection never lifts another tab’s unresolved change, and checkout stays blocked', async () => {
  const { fixture, cart } = await stockLimitedCart();
  const otherTab = fixture.restore();
  // Tab A asks for one more CL16; Shopify holds it at 2 and the response is delayed in flight.
  const reached = fixture.delayNextMutationResponse();
  const rejecting = fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 3).catch(error => error);
  await reached;
  // Meanwhile tab B, outside the lock, leaves an unresolved record for the same cart.
  fixture.storage.setItem('anawin-shopify-unsafe-op:tab-b', opRecord(cart.id, 'quantity update'));
  assert.equal(fixture.commerce.readCartSafety().unsafeId, cart.id);
  fixture.releaseDelayedMutation();
  assert.equal((await rejecting).code, 'stock-limit', 'tab A still gets the truthful stock message');
  assert.equal(fixture.commerce.readCartSafety().unsafeId, cart.id, 'tab B’s unresolved change still blocks the cart');
  for (const tab of [fixture.commerce, otherTab]) {
    const current = await tab.getCart();
    assert.equal(current.incomplete, true);
    assert.equal(checkoutCartIsComplete(current), false);
    assert.equal((await verifierFor(tab)(current)).status, 'blocked');
  }
});

test('cross-tab: a serviced rejection removes only its own record while another tab’s record stays', async () => {
  const { fixture, cart } = await stockLimitedCart();
  let cartNow = await fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2);
  fixture.observeMutations(({ field, storage }) => {
    if (field !== 'cartLinesUpdate') return;
    fixture.observeMutations(null);
    // Tab A's own record exists now (one root record per operation); tab B writes its own record for the same cart.
    assert.equal(unsafeOps(storage).length, 1);
    storage.setItem('anawin-shopify-unsafe-op:tab-b', JSON.stringify({ cartId: storage.getItem('anawin-shopify-cart-id'), kind: 'removal', kinds: ['removal'], status: 'unresolved', createdAt: Date.now() }));
  });
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cartNow, 'black').remoteLineId, 3), error => error.code === 'stock-limit');
  assert.deepEqual(unsafeOps(fixture.storage).map(record => record.key), ['anawin-shopify-unsafe-op:tab-b']);
  cartNow = await fixture.commerce.getCart();
  assert.equal(cartNow.incomplete, true);
  assert.equal(cartNow.uncertainMutation, 'removal');
  assert.equal((await verifierFor(fixture.commerce)(cartNow)).status, 'blocked');
});

test('a legacy shared record, written by an earlier version, is never lifted by an operation', async () => {
  for (const replacement of [{ kind: 'legacy addition', status: 'unresolved' }, { kind: 'other', status: 'unresolved', owners: ['tab-b'] }]) {
    const { fixture, cart } = await stockLimitedCart();
    const serviced = await fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2);
    fixture.observeMutations(({ field, storage }) => {
      if (field !== 'cartLinesUpdate') return;
      fixture.observeMutations(null);
      storage.setItem(PENDING_KEY, JSON.stringify({ cartId: storage.getItem('anawin-shopify-cart-id'), ...replacement }));
    });
    await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(serviced, 'black').remoteLineId, 3), error => error.code === 'stock-limit');
    assert.equal(fixture.commerce.readCartSafety().unsafeId, serviced.id);
    assert.equal((await fixture.commerce.getCart()).incomplete, true);
  }
});

test('a plain add rejected for stock leaves another tab’s unresolved change in place', async () => {
  const { fixture, cart } = await stockLimitedCart();
  fixture.observeMutations(({ field, storage }) => {
    if (field !== 'cartLinesAdd') return;
    fixture.observeMutations(null);
    storage.setItem(UNSAFE_KEY, cart.id);
    storage.setItem(PENDING_KEY, JSON.stringify({ cartId: cart.id, kind: 'removal', status: 'unresolved', owners: ['tab-b'] }));
  });
  await assert.rejects(fixture.commerce.addProduct('brown', false), error => error.code === 'stock-limit');
  assert.equal(fixture.commerce.readCartSafety().unsafeId, cart.id);
  assert.equal(checkoutCartIsComplete(await fixture.commerce.getCart()), false);
});

test('a stock warning for a different line is not a rejection of this change', async () => {
  const { fixture, cart } = await stockLimitedCart();
  const otherLine = gloveLine(cart, 'black').remoteLineId;
  fixture.transformNextMutationResponse(payload => { payload.warnings = payload.warnings.map(warning => ({ ...warning, target: otherLine })); });
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 3), error => error.code !== 'stock-limit');
  const current = await fixture.commerce.getCart();
  assert.equal(current.incomplete, true, 'unattributed outcome stays blocked');
  assert.equal(checkoutCartIsComplete(current), false);
});

test('Shopify’s response and a fresh read must both match the cart before a rejection is accepted', async () => {
  // The response claims a different quantity than Shopify actually stored.
  const first = await stockLimitedCart();
  first.fixture.transformNextMutationResponse(payload => {
    const node = payload.cart.lines.nodes.find(line => line.merchandise.product.handle === 'cl16');
    node.quantity = 1;
  });
  await assert.rejects(first.fixture.commerce.setLineQuantity(gloveLine(first.cart, 'brown').remoteLineId, 3), error => error.code !== 'stock-limit');
  assert.equal((await first.fixture.commerce.getCart()).incomplete, true);

  // The response matches, but the fresh read shows a change that landed in between.
  const second = await stockLimitedCart();
  let mutated = false;
  second.fixture.observeMutations(({ field }) => { if (field === 'cartLinesUpdate') mutated = true; });
  second.fixture.observeQueries(({ lines }) => {
    if (!mutated) return;
    mutated = false;
    const black = lines.find(line => line.merchandise.product.handle === 'br16' && !line.parentRelationship);
    black.quantity = 2;
  });
  await assert.rejects(second.fixture.commerce.setLineQuantity(gloveLine(second.cart, 'brown').remoteLineId, 3), error => error.code !== 'stock-limit');
  const current = await second.fixture.commerce.getCart();
  assert.equal(current.incomplete, true);
  assert.equal(checkoutCartIsComplete(current), false);
});

test('owner tokens: a successful serviced change still unlocks its own cart, and a timeout keeps it locked', async () => {
  const { fixture, cart } = await stockLimitedCart();
  let current = await fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2);
  assert.equal(current.incomplete, false);
  assert.equal(fixture.storage.getItem(UNSAFE_KEY), null);
  fixture.setApiError(true);
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(current, 'black').remoteLineId, 1), error => error.code === 'uncertain');
  fixture.setApiError(false);
  current = await fixture.commerce.getCart();
  assert.equal(current.incomplete, true);
  assert.equal((await verifierFor(fixture.commerce)(current)).status, 'blocked');
});

// Per-operation safety records: deterministic interleavings of two tabs sharing one storage.
const opRecord = (cartId, kind, extra = {}) => JSON.stringify({ cartId, kind, kinds: [kind], status: 'unresolved', createdAt: Date.now(), ...extra });

test('journal: a writer sharing this storage is refused while another tab’s write is pending', async () => {
  const { fixture, cart } = await stockLimitedCart();
  // A writer outside the lock still sees the journal.
  const otherTab = fixture.uncoordinated();
  await otherTab.listProducts();
  // Tab A's plain update is applied by Shopify but its response is held in flight.
  const reached = fixture.delayNextMutationResponse();
  const pendingA = fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 1).catch(error => error);
  await reached;
  // Tab B sees A's pending record and sends nothing.
  const requestCount = fixture.requests.length;
  await assert.rejects(otherTab.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2), error => error.code === 'cart-unresolved');
  assert.equal(fixture.requests.length, requestCount);
  // Tab A's response then arrives without a cart, which is unresolved.
  fixture.transformNextMutationResponse(payload => { payload.cart = null; });
  fixture.releaseDelayedMutation();
  assert.equal((await pendingA).code, 'uncertain');
  const records = unsafeOps(fixture.storage);
  assert.ok(records.every(record => record.cartId === cart.id));
  assert.equal(records.filter(record => record.kind === 'setLineQuantity').length, 1);
  // A reloaded tab sees both, from storage alone.
  const reloaded = fixture.restore();
  const current = await reloaded.getCart();
  assert.equal(current.incomplete, true);
  assert.equal((await verifierFor(reloaded)(current)).status, 'blocked');
});

test('journal: a record another tab writes during the checkout check blocks that checkout', async () => {
  const { fixture, cart } = await stockLimitedCart();
  const verify = verifierFor(fixture.commerce);
  let injected = false;
  fixture.observeQueries(({ storage }) => {
    if (injected) return;
    injected = true;
    storage.setItem('anawin-shopify-unsafe-op:tab-b', opRecord(cart.id, 'addition'));
  });
  assert.equal((await verify(cart)).status, 'blocked');
});

test('journal: several unresolved operations combine, and one recovery retires all of them', async () => {
  const { fixture, cart } = await stockLimitedCart();
  fixture.storage.setItem('anawin-shopify-unsafe-op:tab-a', opRecord(cart.id, 'quantity update'));
  fixture.storage.setItem('anawin-shopify-unsafe-op:tab-b', opRecord(cart.id, 'removal'));
  fixture.storage.setItem('anawin-shopify-unsafe-op:old-cart', opRecord('gid://shopify/Cart/cother?key=kother', 'addition'));
  const blocked = await fixture.restore().getCart();
  assert.equal(blocked.incomplete, true);
  assert.equal(blocked.uncertainMutation, 'quantity update, removal');
  assert.equal(blocked.recoveryAvailable, true);
  const recovered = await fixture.restore().recoverCart();
  assert.notEqual(recovered.id, cart.id);
  assert.equal(recovered.incomplete, false);
  assert.deepEqual(unsafeOps(fixture.storage).map(record => record.key), ['anawin-shopify-unsafe-op:old-cart'], 'only the recovered cart’s records are retired');
  assert.equal(checkoutCartIsComplete(await fixture.restore().getCart()), true);
});

test('journal: a legacy shared record blocks the cart until recovery retires it', async () => {
  const { fixture, cart } = await stockLimitedCart();
  fixture.storage.setItem('anawin-shopify-unsafe-cart-id', cart.id);
  fixture.storage.setItem('anawin-shopify-pending-mutation', JSON.stringify({ cartId: cart.id, status: 'unresolved', kind: 'removal', kinds: ['removal'] }));
  const tab = fixture.restore();
  await tab.listProducts();
  const blocked = await tab.getCart();
  assert.equal(blocked.incomplete, true);
  assert.equal(tab.readCartSafety().unsafeId, cart.id);
  await assert.rejects(tab.addProduct('blue', false), /incomplete/);
  assert.ok(fixture.storage.getItem('anawin-shopify-pending-mutation'), 'an operation never lifts the legacy record');
  await tab.recoverCart();
  assert.equal(fixture.storage.getItem('anawin-shopify-pending-mutation'), null);
  assert.equal((await tab.getCart()).incomplete, false);
});

test('journal: unreadable records, a leftover summary flag, or unreadable storage all fail closed', async () => {
  const malformed = await stockLimitedCart();
  malformed.fixture.storage.setItem('anawin-shopify-unsafe-op:broken', '{not json');
  assert.equal((await malformed.fixture.restore().getCart()).incomplete, true);
  // Task 2H: repair of arbitrary malformed journals is deferred; an unreadable record blocks, and recovery refuses it.
  await assert.rejects(malformed.fixture.restore().recoverCart(), error => error.code === 'recovery-ambiguous');
  assert.equal(malformed.fixture.storage.getItem('anawin-shopify-unsafe-op:broken'), '{not json');

  const leftover = await stockLimitedCart();
  leftover.fixture.storage.setItem('anawin-shopify-unsafe-cart-id', leftover.cart.id);
  const flagged = await leftover.fixture.restore().getCart();
  assert.equal(flagged.incomplete, true);
  assert.equal(flagged.recoveryAvailable, true);

  const unreadable = await stockLimitedCart();
  const tab = unreadable.fixture.restore();
  unreadable.fixture.storage.key = () => { throw new Error('SecurityError'); };
  assert.equal(tab.readCartSafety().unsafeId, unreadable.cart.id);
  assert.equal((await tab.getCart()).incomplete, true);
});

test('journal: if storage refuses a journal write, nothing is sent, no phantom block is left, and checkout stays blocked', async () => {
  const { fixture, cart } = await stockLimitedCart();
  const setItem = fixture.storage.setItem.bind(fixture.storage);
  fixture.storage.setItem = (key, value) => {
    if (key.startsWith('anawin-shopify-unsafe-op:')) throw new Error('QuotaExceededError');
    return setItem(key, value);
  };
  fixture.setApiError(true);
  const requestCount = fixture.requests.length;
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'brown').remoteLineId, 1), error => error.code === 'storage-unavailable');
  assert.equal(fixture.requests.length, requestCount, 'storage failure prevents dispatch');
  fixture.setApiError(false);
  assert.equal(unsafeOps(fixture.storage).length, 0);
  // Nothing was sent, so the cart is not marked unresolved; checkout still cannot save its freeze.
  const current = await fixture.commerce.getCart();
  assert.equal(current.incomplete, false);
  assert.equal(fixture.commerce.readCartSafety().unsafeId, null);
  let navigated = false;
  assert.equal((await fixture.commerce.checkout(current, {}, () => { navigated = true; })).status, 'blocked');
  assert.equal(navigated, false);
});

test('journal: successful completion preserves another operation without inventing a shared summary', async () => {
  const { fixture, cart } = await stockLimitedCart();
  fixture.observeMutations(({ field, storage }) => {
    if (field !== 'cartLinesUpdate') return;
    fixture.observeMutations(null);
    storage.setItem('anawin-shopify-unsafe-op:tab-b', opRecord(cart.id, 'addition'));
  });
  // A successful serviced change removes its own record only.
  await fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2).catch(() => {});
  assert.deepEqual(unsafeOps(fixture.storage).map(record => record.key), ['anawin-shopify-unsafe-op:tab-b']);
  assert.equal(fixture.commerce.readCartSafety().unsafeId, cart.id);
  fixture.storage.removeItem('anawin-shopify-unsafe-op:tab-b');
  assert.equal(fixture.storage.getItem(UNSAFE_KEY), null);
  assert.equal((await fixture.restore().getCart()).incomplete, false, 'both owners definitively completed their operations');
});

test('journal: empty-cart reads never retire another tab’s operation records', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  // This tab sees no cart; another tab has just stored its new cart and an unresolved record for it.
  let interleaved = false;
  fixture.observeQueries(() => {});
  const storage = fixture.storage;
  const getItem = storage.getItem.bind(storage);
  storage.getItem = key => {
    if (!interleaved && key.startsWith('anawin-shopify-unsafe-op:')) {
      interleaved = true;
      storage.setItem('anawin-shopify-cart-id', 'gid://shopify/Cart/cnew?key=knew');
    }
    return getItem(key);
  };
  storage.setItem('anawin-shopify-unsafe-op:tab-b', JSON.stringify({ cartId: 'gid://shopify/Cart/cnew?key=knew', kind: 'addition', kinds: ['addition'], status: 'unresolved' }));
  storage.setItem('anawin-shopify-unsafe-op:stale', JSON.stringify({ cartId: 'gid://shopify/Cart/cold?key=kold', kind: 'removal', kinds: ['removal'], status: 'unresolved' }));
  await fixture.commerce.getCart();
  assert.ok(getItem('anawin-shopify-unsafe-op:tab-b'), 'the new cart’s record survives');
  assert.ok(getItem('anawin-shopify-unsafe-op:stale'), 'inactive records require explicit recovery, not a racy empty-cart cleanup');
});

for (const serviced of [false, true]) {
  test(`pending journal blocks another tab during ${serviced ? 'serviced' : 'plain'} quantity mutation`, async () => {
    const fixture = shopifyFixture({ autoSyncChild: false });
    await fixture.commerce.listProducts();
    let cart = await fixture.commerce.addProduct('black', serviced);
    const other = fixture.restore();
    const reached = fixture.delayNextMutation();
    const operation = fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2);
    await reached;
    const own = unsafeOps(fixture.storage).filter(record => ['pending', 'prepared', 'armed'].includes(record.status));
    assert.equal(own.length, 1);
    assert.equal(own[0].before.id, cart.id, 'the pre-request snapshot survives a reload or crash');
    assert.equal(own[0].before.lines.length, cart.lines.length);
    assert.equal((await verifierFor(other)(cart)).status, 'blocked');
    await assert.rejects(other.recoverCart(), error => error.code === 'recovery-ambiguous');
    assert.ok(fixture.storage.getItem(own[0].key));
    fixture.releaseDelayedMutation();
    await operation;
    assert.equal(fixture.storage.getItem(own[0].key), null);
    cart = await other.getCart();
    assert.equal(cart.incomplete, false);
    assert.equal(gloveLine(cart, 'black').quantity, 2);
    assert.equal((await verifierFor(other)(cart)).status, 'ready');
  });
}

test('plain addition is recorded before Shopify receives it and clears only its own record', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const cart = await fixture.commerce.addProduct('black', false);
  const reached = fixture.delayNextMutation();
  const addition = fixture.commerce.addProduct('blue', false);
  await reached;
  assert.equal((await verifierFor(fixture.restore())(cart)).status, 'blocked');
  const own = unsafeOps(fixture.storage).find(record => ['pending', 'prepared', 'armed'].includes(record.status));
  fixture.storage.setItem('anawin-shopify-unsafe-op:other', opRecord(cart.id, 'other operation'));
  fixture.releaseDelayedMutation();
  await addition;
  assert.equal(fixture.storage.getItem(own.key), null);
  assert.ok(fixture.storage.getItem('anawin-shopify-unsafe-op:other'));
  assert.equal((await verifierFor(fixture.restore())(cart)).status, 'blocked');
});

test('reload recovers an abandoned pending record under the exclusive recovery lock', async () => {
  const { fixture, cart } = await stockLimitedCart();
  fixture.storage.setItem('anawin-shopify-unsafe-op:abandoned', opRecord(cart.id, 'addition', { status: 'pending' }));
  const reloaded = fixture.restore();
  assert.equal((await verifierFor(reloaded)(cart)).status, 'blocked');
  const recovered = await reloaded.recoverCart();
  assert.notEqual(recovered.id, cart.id);
  assert.equal(recovered.incomplete, false);
  assert.equal(fixture.storage.getItem('anawin-shopify-unsafe-op:abandoned'), null);
});

test('unavailable or non-enumerable storage refuses mutations before any Shopify request', async () => {
  for (const storage of [undefined, { getItem: () => 'gid://shopify/Cart/c1?key=k1' }]) {
    let requests = 0;
    const commerce = createShopifyCommerce(shopifyFixture().config, storage, () => { requests++; throw new Error('Unexpected request'); }, createLockManager());
    await assert.rejects(commerce.addProduct('black', false), error => error.code === 'storage-unavailable' && /storage/i.test(error.message));
    assert.equal(requests, 0);
  }
});

test('a mutation can start after a ready verdict: readiness is not an atomic navigation lease', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const cart = await fixture.commerce.addProduct('black', false);
  assert.equal((await verifierFor(fixture.restore())(cart)).status, 'ready');
  const reached = fixture.delayNextMutation();
  const operation = fixture.commerce.addProduct('blue', false);
  await reached;
  assert.equal(fixture.restore().readCartSafety().unsafeId, cart.id);
  fixture.releaseDelayedMutation();
  await operation;
});

test('a second writer is refused while another operation’s record is pending', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  const cart = await fixture.commerce.addProduct('black', false);
  // A writer outside the lock still sees the journal.
  const other = fixture.uncoordinated();
  await other.listProducts();
  const reached = fixture.delayNextMutation();
  const first = fixture.commerce.addProduct('blue', false);
  await reached;
  const firstRecord = unsafeOps(fixture.storage).find(record => ['pending', 'prepared', 'armed'].includes(record.status));
  const requestCount = fixture.requests.length;
  await assert.rejects(other.addProduct('brown', false), error => error.code === 'cart-unresolved');
  assert.equal(fixture.requests.length, requestCount);
  assert.deepEqual(unsafeOps(fixture.storage).map(record => record.key), [firstRecord.key]);
  assert.equal((await verifierFor(other)(cart)).status, 'blocked');
  fixture.releaseDelayedMutation();
  assert.equal((await first).incomplete, false);
  assert.equal(fixture.storage.getItem(firstRecord.key), null);
});

test('expired-cart recreation marks the replacement globally before the create request', async () => {
  const fixture = shopifyFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.addProduct('black', false);
  fixture.expireCart();
  const reached = fixture.delayNextMutationResponse();
  const addition = fixture.commerce.addProduct('blue', false);
  await reached;
  const pending = unsafeOps(fixture.storage).find(record => ['pending', 'prepared', 'armed'].includes(record.status));
  assert.equal(pending.cartId, '*');
  // Simulate observing the replacement ID before the operation's final validation completes.
  fixture.storage.setItem('anawin-shopify-cart-id', 'gid://shopify/Cart/creplacement?key=kreplacement');
  assert.equal(fixture.restore().readCartSafety().unsafeId, 'gid://shopify/Cart/creplacement?key=kreplacement');
  fixture.storage.removeItem('anawin-shopify-cart-id');
  fixture.releaseDelayedMutation();
  const cart = await addition;
  assert.equal(cart.incomplete, false);
  assert.equal(fixture.storage.getItem(pending.key), null);
});

test('a refused write during another operation and a later stock rejection leave no shared checkout block', async () => {
  const fixture = shopifyFixture({ stock: { br16: 1 } });
  await fixture.commerce.listProducts();
  let cart = await fixture.commerce.addProduct('black', true);
  cart = await fixture.commerce.addProduct('blue', false);
  // A writer outside the lock; this tab still sees its journal record.
  const other = fixture.uncoordinated();
  await other.listProducts();
  const reached = fixture.delayNextMutation();
  const updating = other.setLineQuantity(gloveLine(cart, 'blue').remoteLineId, 2);
  await reached;
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2),
    error => error.code === 'cart-unresolved', 'refused while the other operation is pending');
  assert.equal((await verifierFor(fixture.commerce)(cart)).status, 'blocked', 'the other operation is still active');
  fixture.releaseDelayedMutation();
  await updating;
  // Once it completes, the serviced stock rejection leaves no record of its own.
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2),
    error => error.code === 'stock-limit');
  const current = await fixture.commerce.getCart();
  assert.equal(gloveLine(current, 'blue').quantity, 2);
  assertServiceChildrenMatch(current);
  assert.equal(current.incomplete, false);
  assert.equal(fixture.storage.getItem(UNSAFE_KEY), null);
  assert.deepEqual(unsafeOps(fixture.storage).filter(record => record.status !== 'terminal'), []);
  assert.equal((await verifierFor(fixture.commerce)(current)).status, 'ready');
});

const checkoutFixture = () => shopifyFixture({ checkoutHost: 'ignvv0-zh.myshopify.com' });

test('checkout holds an exclusive lock through verification and freezes before navigation', async () => {
  const fixture = checkoutFixture();
  await fixture.commerce.listProducts();
  const cart = await fixture.commerce.addProduct('black', true);
  const other = fixture.restore();
  await other.listProducts();
  const countBefore = fixture.requests.filter(r => r.query.startsWith('mutation')).length;
  let queued;
  fixture.observeQueries(() => {
    fixture.observeQueries(null);
    // Deterministically start another tab's add after verification begins, before its final read.
    queued = other.addProduct('blue', false).catch(error => error);
  });
  let navigationCount = 0;
  const result = await fixture.commerce.checkout(cart, {}, url => {
    navigationCount++;
    assert.match(url, /^https:\/\/ignvv0-zh\.myshopify\.com\//);
    assert.equal(fixture.commerce.readCartSafety().unsafeId, cart.id, 'freeze exists before navigation');
  });
  assert.equal(result.status, 'navigating');
  assert.equal(navigationCount, 1);
  assert.match((await queued).message, /incomplete/);
  assert.equal(fixture.requests.filter(r => r.query.startsWith('mutation')).length, countBefore, 'queued mutation is never sent');
  const records = unsafeOps(fixture.storage);
  assert.equal(records.length, 1);
  assert.equal(records[0].kind, 'checkout handoff');
  assert.equal((await verifierFor(other)(cart)).status, 'blocked');
});

test('checkout cannot approve a cart while another tab has an active mutation', async () => {
  const fixture = checkoutFixture();
  await fixture.commerce.listProducts();
  const cart = await fixture.commerce.addProduct('black', false);
  const reached = fixture.delayNextMutation();
  const adding = fixture.commerce.addProduct('blue', false);
  await reached;
  let navigated = false;
  const result = await fixture.restore().checkout(cart, {}, () => { navigated = true; });
  assert.equal(result.status, 'blocked');
  assert.equal(navigated, false);
  assert.equal(unsafeOps(fixture.storage).some(record => record.kind === 'checkout handoff'), false);
  fixture.releaseDelayedMutation();
  await adding;
});

test('a checkout freeze survives reload and editing requires a separate recovery cart', async () => {
  const fixture = checkoutFixture();
  await fixture.commerce.listProducts();
  let cart = await fixture.commerce.addProduct('black', true);
  cart = await fixture.commerce.applyDiscountCode('LAUNCH10');
  assert.equal((await fixture.commerce.checkout(cart, {}, () => {})).status, 'navigating');
  const reloaded = fixture.restore();
  await reloaded.listProducts();
  await assert.rejects(reloaded.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2), /incomplete/);
  assert.equal((await reloaded.getCart()).incomplete, true);
  const recovered = await reloaded.recoverCart();
  assert.notEqual(recovered.id, cart.id);
  assert.equal(recovered.incomplete, false);
  assertServiceChildrenMatch(recovered);
  assert.deepEqual(recovered.discountCodes, cart.discountCodes);
  assert.deepEqual(fixture.requests.filter(r => r.query.includes('CreateCart')).at(-1).variables.input.discountCodes, ['LAUNCH10']);
  const updated = await reloaded.setLineQuantity(gloveLine(recovered, 'black').remoteLineId, 2);
  assert.equal(gloveLine(updated, 'black').quantity, 2);
  assertServiceChildrenMatch(updated);
  assert.equal(fixture.requests.filter(r => r.query.includes('UpdateLines') && r.variables.cartId === cart.id).length, 0);
});

test('a cancelled navigation leaves the same tab frozen until it recovers into a new cart', async () => {
  const fixture = checkoutFixture();
  await fixture.commerce.listProducts();
  await fixture.commerce.getBreakInService();
  const cart = await fixture.commerce.addProduct('black', true);
  // A cancelled leave-page prompt returns from location.assign without throwing.
  assert.equal((await fixture.commerce.checkout(cart, {}, () => {})).status, 'navigating');
  const frozen = await fixture.commerce.getCart();
  assert.equal(frozen.id, cart.id);
  assert.equal(frozen.incomplete, true);
  assert.equal(frozen.recoveryAvailable, true);
  assert.equal(frozen.recoveryHasBreakIn, true);
  assert.match(frozen.uncertainMutation, /checkout handoff/);
  assert.equal(checkoutCartIsComplete(frozen), false);
  // A second attempt from a stale displayed cart never navigates again.
  let navigated = false;
  assert.equal((await fixture.commerce.checkout(cart, {}, () => { navigated = true; })).status, 'blocked');
  assert.equal(navigated, false);
  await assert.rejects(fixture.commerce.setLineQuantity(gloveLine(cart, 'black').remoteLineId, 2), /incomplete/);
  assert.equal(unsafeOps(fixture.storage).filter(record => record.kind === 'checkout handoff').length, 1);
  const recovered = await fixture.commerce.recoverCart();
  assert.notEqual(recovered.id, cart.id);
  assert.equal(recovered.incomplete, false);
  assertServiceChildrenMatch(recovered);
  assert.deepEqual(unsafeOps(fixture.storage).filter(record => record.status !== 'terminal'), []);
  // The replacement goes through review, then its own handoff freezes only that cart.
  assert.equal((await fixture.commerce.checkout(recovered, { requireReview: true }, () => { navigated = true; })).status, 'review');
  assert.equal((await fixture.commerce.checkout(recovered, {}, () => { navigated = true; })).status, 'navigating');
  assert.equal(navigated, true);
  assert.deepEqual(unsafeOps(fixture.storage).map(record => [record.cartId, record.kind]), [[recovered.id, 'checkout handoff']]);
});

// Task 2H: an unapproved checkout URL makes the read invalid, so it is injected on reads of an approved cart.
test('checkout URL restrictions and review never persist a checkout freeze', async () => {
  for (const approved of [false, true]) {
    const fixture = checkoutFixture();
    await fixture.commerce.listProducts();
    const cart = await fixture.commerce.addProduct('black', false);
    let navigated = false;
    const checking = approved ? fixture.commerce : createShopifyCommerce(fixture.config, fixture.storage, async (url, options) => {
      const response = await fixture.fetchImpl(url, options);
      if (!JSON.parse(options.body).query.startsWith('query Cart(')) return response;
      const envelope = await response.json();
      if (envelope.data?.cart) envelope.data.cart.checkoutUrl = 'https://store.myshopify.com/checkouts/1';
      return { ok: true, status: 200, json: async () => envelope };
    }, fixture.locks);
    if (!approved) await checking.listProducts();
    const result = await checking.checkout(cart, { requireReview: approved }, () => { navigated = true; });
    assert.equal(result.status, approved ? 'review' : 'blocked');
    assert.equal(navigated, false);
    assert.deepEqual(unsafeOps(fixture.storage).filter(record => record.status !== 'terminal'), []);
    assert.equal((await fixture.commerce.getCart()).incomplete, false);
  }
});

test('checkout fails closed without Web Locks or reliable safety storage', async () => {
  for (const failure of ['locks', 'storage', 'listing', 'silent-write', 'revision']) {
    const fixture = checkoutFixture();
    await fixture.commerce.listProducts();
    const cart = await fixture.commerce.addProduct('black', false);
    // The cart was built in a browser with Web Locks; this tab has none.
    if (failure === 'locks') {
      const lockless = createShopifyCommerce(fixture.config, fixture.storage, fixture.fetchImpl, null);
      await lockless.listProducts();
      fixture.commerce = lockless;
    }
    if (failure === 'listing') fixture.storage.key = () => { throw new Error('SecurityError'); };
    if (['storage', 'silent-write', 'revision'].includes(failure)) {
      const write = fixture.storage.setItem.bind(fixture.storage);
      fixture.storage.setItem = (key, value) => {
        if (key.startsWith('anawin-shopify-unsafe-op:')) {
          if (failure === 'storage') throw new Error('QuotaExceededError');
          if (failure === 'silent-write') return;
        }
        if (failure === 'revision' && key === 'anawin-shopify-cart-revision') throw new Error('SecurityError');
        write(key, value);
      };
    }
    let navigated = false;
    assert.equal((await fixture.commerce.checkout(cart, {}, () => { navigated = true; })).status, 'blocked');
    assert.equal(navigated, false);
  }
});

// Task 2H: once the navigation callback has been invoked the freeze stays, even when it throws; nothing else is touched.
test('a failed local navigation keeps its own freeze and touches no other record', async () => {
  const fixture = checkoutFixture();
  await fixture.commerce.listProducts();
  const cart = await fixture.commerce.addProduct('black', false);
  const result = await fixture.commerce.checkout(cart, {}, () => {
    fixture.storage.setItem('anawin-shopify-unsafe-op:other', opRecord(cart.id, 'other change'));
    throw new Error('Navigation rejected');
  });
  assert.equal(result.status, 'blocked');
  assert.deepEqual(unsafeOps(fixture.storage).map(record => record.kind).sort(), ['checkout handoff', 'other change']);
  assert.equal((await fixture.restore().getCart()).incomplete, true);
});
