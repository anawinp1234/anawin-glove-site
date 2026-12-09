import test from 'node:test';
import assert from 'node:assert/strict';
import { cartLineIdentity, commerceErrorMessage, createShopifyCommerce, UNSAFE_RECORD_PREFIX } from '../src/commerce.js';
import { cartGid, shopifyFixture } from '../test-support/shopify-fixture.js';

const pointer = 'anawin-shopify-cart-id';
const revision = 'anawin-shopify-cart-revision';
const legacy = 'anawin-shopify-unsafe-cart-id';
const records = storage => [...storage.values].filter(([key]) => key.startsWith(UNSAFE_RECORD_PREFIX));
const parent = cart => cart.lines.find(line => !line.isBreakIn);
const increment = (commerce, cart) => commerce.adjustLineQuantity(parent(cart).remoteLineId, 1,
  { quantity: parent(cart).quantity, identity: cartLineIdentity(cart.lines, parent(cart)) });
const quantities = cart => cart.lines.map(line => line.quantity);
const mutation = request => /^\s*mutation\b/.test(request.query);

async function setup() {
  const fixture = shopifyFixture({ autoSyncChild: false });
  await fixture.commerce.listProducts();
  let terminal;
  const setItem = fixture.storage.setItem.bind(fixture.storage);
  fixture.storage.setItem = (key, raw) => {
    setItem(key, raw);
    if (key.startsWith(UNSAFE_RECORD_PREFIX) && JSON.parse(raw).status === 'terminal') terminal = [key, raw];
  };
  const cart = await fixture.commerce.addProduct('black', true);
  fixture.storage.setItem = setItem;
  return { fixture, cart, terminal };
}

function makeTab(fixture, storage = fixture.storage) {
  const requests = [];
  let intercept;
  const commerce = createShopifyCommerce(fixture.config, storage, async (url, options) => {
    const request = JSON.parse(options.body);
    if (/^\s*(?:mutation|query Cart)\b/.test(request.query)) requests.push(request);
    const response = await fixture.fetchImpl(url, options);
    return await intercept?.(request, response) ?? response;
  }, fixture.locks);
  return { commerce, requests, intercept: fn => { intercept = fn; } };
}

async function observe(fixture, label, requests, expected, count, eligible) {
  const writes = requests.filter(mutation);
  const start = fixture.requests.length;
  const fresh = fixture.restore();
  const final = await fresh.getCart();
  const journal = records(fixture.storage).map(([key, raw]) => {
    let parsed;
    try { parsed = JSON.parse(raw); } catch { parsed = { status: 'malformed' }; }
    return { owner: key.slice(UNSAFE_RECORD_PREFIX.length), status: parsed.status, dispatched: parsed.dispatched };
  });
  let navigations = 0;
  const checkout = await fresh.checkout(final, {}, () => { navigations++; });
  const verification = fixture.requests.slice(start);
  assert.equal(verification.filter(mutation).length, 0);
  if (process.env.D6_TRACE === '1') console.log(JSON.stringify({
    label, requests: requests.length, writes: writes.length, quantities: quantities(final), journal,
    verificationReads: verification.filter(request => /query Cart\(/.test(request.query)).length,
    complete: fresh.isCheckoutComplete(final), checkout: checkout.status, navigations
  }));
  assert.equal(writes.length, count);
  assert.deepEqual(quantities(final), expected);
  if (final.lines.length === 2) assert.equal(final.lines[1].parentLineId, final.lines[0].remoteLineId);
  assert.equal(fresh.isCheckoutComplete(final), eligible);
  assert.equal(checkout.status, eligible ? 'navigating' : 'blocked');
  assert.equal(navigations, eligible ? 1 : 0);
  return journal;
}

for (const timing of ['immediate', 'before dispatch', 'between writes', 'reappears']) {
  test(`D6 overlap: foreign terminal journal deletion ${timing}`, async () => {
    const { fixture, cart } = await setup();
    const physical = fixture.storage;
    let delayed;
    let retired;
    const remove = physical.removeItem.bind(physical);
    physical.removeItem = key => {
      const raw = physical.getItem(key);
      if (timing !== 'immediate' && !delayed && !retired && key.startsWith(UNSAFE_RECORD_PREFIX) &&
        JSON.parse(raw)?.kind === 'adjustLineQuantity') delayed = [key, raw];
      remove(key);
    };
    const view = () => new Map([...physical.values, ...(delayed ? [delayed] : [])]);
    const renderer = {
      getItem: key => view().get(key) ?? null,
      setItem: (...args) => physical.setItem(...args),
      removeItem: (...args) => physical.removeItem(...args),
      get length() { return view().size; },
      key: index => [...view().keys()][index] ?? null
    };
    const B = makeTab(fixture, renderer);
    B.intercept(request => {
      if (!retired && delayed && (timing === 'between writes' ? mutation(request) : !mutation(request))) {
        retired = delayed;
        delayed = null;
      } else if (retired && timing === 'reappears' && mutation(request)) {
        physical.setItem(...retired);
      }
    });
    const start = fixture.requests.length;
    const [a, b] = await Promise.allSettled([increment(fixture.commerce, cart), increment(B.commerce, cart)]);
    const requests = fixture.requests.slice(start);
    assert.equal(a.status, 'fulfilled');
    assert.deepEqual(quantities(a.value), [2, 2]);
    if (timing === 'reappears') {
      assert.equal(b.reason?.code, 'cart-changed');
      assert.equal(physical.getItem(retired[0]), retired[1]);
      const journal = await observe(fixture, timing, requests, [3, 2], 3, false);
      assert.deepEqual(journal.map(record => record.status).sort(), ['terminal', 'unresolved']);
      assert.equal(B.requests.length, 3);
      return;
    }
    // Emit baseline failure evidence before asserting candidate postconditions.
    if (process.env.D6_TRACE === '1') console.log(JSON.stringify({ timing, tabA: a.status, tabB: b.status,
      refusal: b.reason?.code, writes: requests.filter(mutation).length, requests: requests.length,
      journal: records(physical).map(([, raw]) => { const record = JSON.parse(raw); return [record.status, record.dispatched]; }) }));
    assert.equal(b.status, 'fulfilled', b.reason?.message);
    assert.equal(b.value.rebased, true);
    assert.deepEqual(quantities(b.value), [3, 3]);
    assert.deepEqual([...view()].filter(([key]) => key.startsWith(UNSAFE_RECORD_PREFIX)), []);
    assert.deepEqual(await observe(fixture, timing, requests, [3, 3], 4, true), []);
    assert.equal(B.requests.length, 6);
    assert.equal(requests.length, 16);
  });
}

test('D6 overlap: a valid foreign prepared record can retire before dispatch', async () => {
  const { fixture, cart, terminal } = await setup();
  const [key, raw] = terminal;
  const { owner, v, kind, kinds, createdAt } = JSON.parse(raw);
  fixture.storage.setItem(key, JSON.stringify({ owner, v, kind, kinds, createdAt, cartId: cart.id,
    status: 'prepared', dispatched: false, steps: [] }));
  const tab = makeTab(fixture);
  // The hook is only needed on the first read.
  const remove = fixture.storage.removeItem.bind(fixture.storage);
  tab.intercept(() => { remove(key); tab.intercept(null); });
  assert.deepEqual(quantities(await increment(tab.commerce, cart)), [2, 2]);
  assert.deepEqual(await observe(fixture, 'prepared retirement', tab.requests, [2, 2], 2, true), []);
  assert.equal(tab.requests.length, 6);
});

const rawWith = (raw, fields) => JSON.stringify({ ...JSON.parse(raw), ...fields });

const hostile = [
  ['new foreign journal', null, ({ storage, key, raw }) => storage.setItem(key, raw), 'terminal', true],
  ['foreign bytes changed', { status: 'pending', cartId: cartGid(8) }, ({ storage, key, raw }) => storage.setItem(key, rawWith(storage.getItem(key), { kind: 'other' })), 'pending', true],
  ['terminal rewrite', {}, ({ storage, key, raw }) => storage.setItem(key, rawWith(raw, { resolvedAt: 1 })), 'terminal', true],
  ['unresolved disappearance', { status: 'unresolved', cartId: cartGid(8) }, ({ storage, key }) => storage.removeItem(key), null, true],
  ['armed disappearance', { status: 'armed', cartId: cartGid(8) }, ({ storage, key }) => storage.removeItem(key), null, true],
  ['invalid terminal evidence disappears', { before: [] }, ({ storage, key }) => storage.removeItem(key), null, true],
  ['invalid terminal disappearance', { steps: null }, ({ storage, key }) => storage.removeItem(key), null, true],
  ['legacy appearance', null, ({ storage, cart }) => storage.setItem(legacy, cart.id), null, false],
  ['legacy change', 'legacy', ({ storage, cart }) => storage.setItem(legacy, cart.id), null, false],
  ['pointer change', null, ({ storage }) => storage.setItem(pointer, cartGid(9)), null, false],
  ['revision change', null, ({ storage }) => storage.setItem(revision, 'unexpected-revision'), null, true],
  ['own bytes changed', null, ({ storage, own, ownRaw }) => storage.setItem(own, rawWith(ownRaw, { extra: 'changed' })), 'prepared', true],
  ['own disappearance', null, ({ storage, own }) => storage.removeItem(own), null, true],
  ['own key replaced with another owner', null, ({ storage, own, ownRaw }) => storage.setItem(own, rawWith(ownRaw,
    { owner: 'replacement', status: 'unresolved', dispatched: true })), 'unresolved', false]
];

for (const [label, initial, change, status, eligible] of hostile) {
  test(`D6 fails closed before dispatch: ${label}`, async () => {
    const { fixture, cart, terminal: [key, raw] } = await setup();
    const storage = fixture.storage;
    if (initial === 'legacy') storage.setItem(legacy, cartGid(8));
    else if (initial) storage.setItem(key, rawWith(raw, initial));
    const tab = makeTab(fixture);
    let changed;
    tab.intercept(request => {
      assert.equal(mutation(request), false);
      const [own, ownRaw] = records(storage).find(([candidate]) => candidate !== key);
      change({ storage, cart, key, raw, own, ownRaw });
      changed = records(storage).filter(([candidate, value]) => candidate !== own || value !== ownRaw);
      tab.intercept(null);
    });
    await assert.rejects(increment(tab.commerce, cart), label.startsWith('legacy')
      ? /cart is incomplete/ : { code: 'cart-changed' });
    assert.deepEqual(records(storage), changed, 'only an exact, still-owned prepared journal may retire');
    assert.equal(tab.requests.length, 1);
    const journal = await observe(fixture, label, tab.requests, label === 'pointer change' ? [] : [1, 1], 0, eligible);
    assert.deepEqual(journal.map(record => record.status), status ? [status] : []);
  });
}

test('D6 preserves replacement bytes introduced at the exact cleanup check', async () => {
  const { fixture, cart } = await setup();
  const storage = fixture.storage;
  const tab = makeTab(fixture);
  let own;
  let replacement;
  let reads = 0;
  tab.intercept(() => {
    [[own]] = records(storage);
    const get = storage.getItem.bind(storage);
    replacement = rawWith(get(own), { owner: 'foreign', status: 'unresolved', dispatched: true });
    storage.setItem(revision, 'foreign-revision');
    storage.getItem = key => {
      if (key === own && ++reads === 3) storage.setItem(key, replacement);
      return get(key);
    };
    tab.intercept(null);
  });
  await assert.rejects(increment(tab.commerce, cart), { code: 'cart-changed' });
  assert.deepEqual(records(storage), [[own, replacement]]);
  assert.equal(tab.requests.length, 1);
  const journal = await observe(fixture, 'replacement at cleanup', tab.requests, [1, 1], 0, false);
  assert.equal(journal[0].status, 'unresolved');
});

test('D6 malformed JSON gates at admission before any read or mutation', async () => {
  const { fixture, cart } = await setup();
  const key = UNSAFE_RECORD_PREFIX + 'invalid-json';
  fixture.storage.setItem(key, '{');
  const tab = makeTab(fixture);
  await assert.rejects(increment(tab.commerce, cart), { code: 'cart-unresolved' });
  assert.equal(tab.requests.length, 0);
  assert.deepEqual(records(fixture.storage), [[key, '{']]);
  assert.equal((await observe(fixture, 'malformed admission', tab.requests, [1, 1], 0, false))[0].status, 'malformed');
});

for (const failure of ['unexpected journal', 'ambiguous response', 'intermediate mismatch']) {
  test(`D6 retains dispatched journal and blocks checkout after ${failure}`, async () => {
    const { fixture, cart, terminal: [key, raw] } = await setup();
    const tab = makeTab(fixture);
    if (failure === 'ambiguous response') fixture.faultAfterSave({ kind: 'lost' });
    if (failure === 'unexpected journal') tab.intercept(request => {
      if (mutation(request)) fixture.storage.setItem(key, raw);
    });
    if (failure === 'intermediate mismatch') tab.intercept(async (request, response) => {
      if (mutation(request) || tab.requests.length !== 3) return response;
      const body = await response.json();
      body.data.cart.attributes.push({ key: 'foreign', value: 'unexpected' });
      return { ...response, json: async () => body };
    });
    await assert.rejects(increment(tab.commerce, cart), error => {
      assert.equal(error.code, { 'unexpected journal': 'cart-changed', 'ambiguous response': 'uncertain',
        'intermediate mismatch': 'cart-unverified' }[failure]);
      assert.match(commerceErrorMessage(error, 'cart'), /cart|Shopify/i);
      return true;
    });
    assert.equal(tab.requests.length, failure === 'ambiguous response' ? 2 : 3);
    const journal = await observe(fixture, failure, tab.requests, [2, 1], 1, false);
    assert.equal(journal.filter(record => record.status === 'unresolved' && record.dispatched).length, 1);
    assert.deepEqual(journal.map(record => record.status).sort(), failure === 'unexpected journal'
      ? ['terminal', 'unresolved'] : ['unresolved']);
  });
}
