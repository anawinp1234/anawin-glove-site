import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fullSizeProducts, PREORDER_CHECKOUT } from '../src/catalog.js';
import { productJsonLd, productPath, renderSeoHead, siteJsonLd, usShippingServiceId } from '../src/seo.js';
import {
  OFFER_PAGE, applyOffer, fetchOffer, offerFromStorefront, offerPageFor, preorderOfferPages, serveProductPage
} from '../worker/product-offer.js';

const ESTIMATE = 'first week of December 2026';
// Every full-size model back in Coming Soon, so each test can enable exactly one preorder.
const comingSoonCatalog = fullSizeProducts.map(product => ({ ...product, comingSoon: true, preorder: { enabled: false, shipEstimate: null } }));
const preorderCatalog = comingSoonCatalog.map(product => product.id === 'full-mint'
  ? { ...product, comingSoon: false, preorder: { enabled: true, shipEstimate: ESTIMATE } } : product);
const storefront = (nodes, metafield) => ({ data: { product: { ...(metafield === undefined ? {} : { preorderShipEstimate: metafield === null ? null : { value: metafield } }), variants: { nodes } } } });
const variant = (amount = '295.0', availableForSale = true, currencyCode = 'USD') => ({ availableForSale, price: { amount, currencyCode } });
const memoryCache = () => {
  const map = new Map();
  return { map, match: async key => map.get(key.url)?.clone(), put: async (key, value) => { map.set(key.url, value); } };
};
const productBlock = html => JSON.parse(/<script type="application\/ld\+json" data-anawin-product[^>]*>([^<]*)<\/script>/.exec(html)[1]);

test('Coming Soon full-size pages keep Product/Offer JSON-LD absent', () => {
  for (const product of comingSoonCatalog) assert.equal(productJsonLd(productPath(product), { fullSize: comingSoonCatalog }), null);
  assert.deepEqual(preorderOfferPages(comingSoonCatalog), {});
});

test('released full-size pages publish an Offer without build-time availability, including the built HTML', () => {
  assert.equal(PREORDER_CHECKOUT.chargedInFullAtCheckout, true);
  for (const product of fullSizeProducts) {
    const path = productPath(product);
    assert.equal(productJsonLd(path).offers.price, '295.00', path);
    const built = readFileSync(new URL(`../dist${path}.html`, import.meta.url), 'utf8');
    assert.match(built, /data-anawin-product/, path);
    assert.doesNotMatch(built, /schema\.org\/(InStock|PreOrder)|Add to cart — Coming soon/, path);
  }
  assert.deepEqual(preorderOfferPages(), {});
  assert.equal(OFFER_PAGE.source, '^\\/product\\/(br16|ob16|cl16|mi26|bl50|cm24|or17)$');
});

test('released full-size offers use live availability across throw-hand variants', () => {
  const options = offerPageFor('/product/mi26');
  const unavailable = variant('295.00', false);
  assert.equal(offerFromStorefront(storefront([unavailable, variant()], ESTIMATE), options).availability,
    'https://schema.org/InStock');
  assert.equal(offerFromStorefront(storefront([unavailable, unavailable]), options).availability,
    'https://schema.org/OutOfStock');
  assert.equal(offerFromStorefront(storefront([unavailable, variant('300.00')]), options), null);
});

test('a configured preorder gets a Product offer without build-time availability or delivery time', () => {
  const data = productJsonLd('/product/mi26', { fullSize: preorderCatalog });
  assert.equal(data['@type'], 'Product');
  assert.deepEqual(data.offers, {
    '@type': 'Offer', url: 'https://anawinofficial.com/product/mi26', priceCurrency: 'USD', price: '295.00',
    shippingDetails: { '@type': 'OfferShippingDetails', hasShippingService: { '@id': 'https://anawinofficial.com/shipping#us-standard-shipping' } }
  });
  assert.equal(data.image, 'https://anawinofficial.com/images/full-size/mint-back.jpg');
  assert.doesNotMatch(JSON.stringify(data), /InStock|PreOrder|availability|deliveryTime|handlingTime|transitTime/);
  assert.equal(productJsonLd('/product/bl50', { fullSize: preorderCatalog }), null);
  const missing = preorderCatalog.map(product => product.id === 'full-mint' ? { ...product, preorder: { enabled: true, shipEstimate: ' ' } } : product);
  assert.equal(productJsonLd('/product/mi26', { fullSize: missing }), null);
  assert.equal(productJsonLd('/product/br16', { fullSize: preorderCatalog }).offers.price, '155.00', 'trainers unchanged');
});

test('every full-size offer references the shared U.S. shipping policy and claims no timing', () => {
  assert.equal(usShippingServiceId, 'https://anawinofficial.com/shipping#us-standard-shipping');
  assert.equal(siteJsonLd('/shipping').hasShippingService['@id'], usShippingServiceId, 'the reference resolves on /shipping');
  for (const product of fullSizeProducts) {
    const path = productPath(product);
    const { offers } = productJsonLd(path);
    // Google's documented cross-page form: only hasShippingService, with only @id.
    assert.deepEqual(offers.shippingDetails, { '@type': 'OfferShippingDetails', hasShippingService: { '@id': usShippingServiceId } }, path);
    assert.deepEqual(Object.keys(offers).sort(), ['@type', 'price', 'priceCurrency', 'shippingDetails', 'url'], path);
    const built = productBlock(readFileSync(new URL(`../dist${path}.html`, import.meta.url), 'utf8'));
    assert.deepEqual(built.offers, offers, `${path} built HTML`);
    assert.doesNotMatch(JSON.stringify(built), /availability|availabilityStarts|deliveryTime|handlingTime|transitTime|shippingRate|"2026/, path);
  }
});

test('the prerender refuses to ship a page that claims availability', () => {
  const source = readFileSync(new URL('../scripts/prerender.mjs', import.meta.url), 'utf8');
  assert.match(source, /if \(\/schema\\\.org\\\/\(InStock\|PreOrder\)\/\.test\(head\)\) throw/);
});

test('the Worker publishes PreOrder, never InStock, for a confirmed preorder', () => {
  const pre = { preorderEstimate: ESTIMATE };
  assert.deepEqual(offerFromStorefront(storefront([variant(), variant()], ESTIMATE), pre), { price: '295.00', currency: 'USD', availability: 'https://schema.org/PreOrder' });
  assert.equal(offerFromStorefront(storefront([variant(), variant('295.0', false)], ` ${ESTIMATE} `), pre).availability, 'https://schema.org/PreOrder');
  assert.equal(offerFromStorefront(storefront([variant('295.0', false), variant('295.0', false)], ESTIMATE), pre).availability, 'https://schema.org/OutOfStock');
  for (const payload of [
    storefront([variant()], 'mid-December 2026'), storefront([variant()], null), storefront([variant()]), storefront([variant()], '  '), storefront([]), storefront([variant('295.0'), variant('305.0')]),
    storefront([variant('295.0', true, 'CAD')]), storefront([variant('0')]), storefront([variant('295.0', 'yes')]),
    storefront(Array.from({ length: 20 }, () => variant())), { data: { product: null } }, { errors: [{ message: 'x' }] }, null
  ]) assert.equal(offerFromStorefront(payload, pre), null, JSON.stringify(payload));
  // Trainer offers are unchanged.
  assert.equal(offerFromStorefront(storefront([variant('155.0')])).availability, 'https://schema.org/InStock');
});

test('only catalog-configured preorder pages are synced, with the estimate in the cache key', async () => {
  assert.equal(offerPageFor('/product/mi26', comingSoonCatalog), null);
  assert.deepEqual(offerPageFor('/product/mi26'), { handle: 'mi26', preorderEstimate: null, multipleVariants: true });
  assert.deepEqual(offerPageFor('/product/mi26', preorderCatalog), { handle: 'mi26', preorderEstimate: ESTIMATE });
  assert.equal(offerPageFor('/product/bl50', preorderCatalog), null);
  assert.deepEqual(offerPageFor('/product/br16'), { handle: 'br16', preorderEstimate: null });
  assert.equal(offerPageFor('/product/mi26/x', preorderCatalog), null);

  const head = renderSeoHead('/product/mi26').replace(/<script type="application\/ld\+json" data-anawin-product[^>]*>[^<]*<\/script>/, '');
  const block = `<script type="application/ld+json" data-anawin-product>${JSON.stringify(productJsonLd('/product/mi26', { fullSize: preorderCatalog }))}</script>`;
  const html = `<html><head>${head}${block}</head><body>MI26</body></html>`;
  const updated = applyOffer(html, offerFromStorefront(storefront([variant(), variant()], ESTIMATE), { preorderEstimate: ESTIMATE })).html;
  assert.equal(productBlock(updated).offers.availability, 'https://schema.org/PreOrder');

  const calls = [];
  const cache = memoryCache();
  const fetchImpl = async (url, init) => { calls.push(JSON.parse(init.body)); return new Response(JSON.stringify(storefront([variant(), variant()], ESTIMATE))); };
  const assets = { async fetch() { return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } }); } };
  const env = { PRODUCT_OFFER_SYNC: 'on', SHOPIFY_STORE_DOMAIN: 'ignvv0-zh.myshopify.com', ASSETS: assets };
  const served = await serveProductPage(new Request('https://anawinofficial.com/product/mi26'), env, { fetchImpl, cache, catalog: preorderCatalog, log: () => {} });
  assert.equal(productBlock(await served.text()).offers.availability, 'https://schema.org/PreOrder');
  assert.match(calls[0].query, /preorderShipEstimate: metafield\(namespace: "custom", key: "preorder_ship_estimate"\)/);
  assert.deepEqual([...cache.map.keys()], ['https://product-offer.internal/2026-07/US/mi26/preorder/first%20week%20of%20December%202026']);

  // A mismatched Shopify estimate leaves the page exactly as built.
  const mismatch = async () => new Response(JSON.stringify(storefront([variant()], 'mid-December 2026')));
  assert.deepEqual(await fetchOffer('mi26', env, { fetchImpl: mismatch, cache: memoryCache(), preorderEstimate: ESTIMATE }), { offer: null, cached: false });
  const asBuilt = await serveProductPage(new Request('https://anawinofficial.com/product/mi26'), env, { fetchImpl: mismatch, cache: memoryCache(), catalog: preorderCatalog, log: () => {} });
  assert.equal(await asBuilt.text(), html);
});
