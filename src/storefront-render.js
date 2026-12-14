import { BREAK_IN_LEVELS, FULL_SIZE_SHAPING_FIELDS, GLOVE_WEARING_STYLES, PREORDER_BREAK_IN_NOTE, PREORDER_BREAK_IN_TIMING, PREORDER_LABEL, PREORDER_PAYMENT_NOTE, WRIST_FITS, fullSizeBreakInService, fullSizeProducts, preorderConfigured, preorderShipLine, preorderState, purchasePrice, throwHandLabels } from './catalog.js';
import { announcement as defaultAnnouncement } from './announcement.js';
import { communityItems } from './community.js';
import { customerReviews, productReviewSummary } from './reviews.js';
import { productReviewKey, shopifyProductId } from './judgeme.js';
import { validProductReviewLink } from './review-links.js';
import { warrantyParagraphs, careIntro, careSections, breakInIntro, breakInSections, preorderShippingSection, preorderFaqItems, preorderPlacedOrderFaqItems, preorderProcessingNote } from './policy-content.js';
import { normalizePath, productPath, routeMetadata } from './seo.js';
import { productInfo } from './product-info.js';
import { stickyPurchaseAccent } from './sticky-purchase.js';

const discordInviteUrl = 'https://discord.com/invite/acstj7uMt';
const otherGlovePairings = {
  brown: 'full-camel',
  blue: 'full-mint',
  black: 'full-black',
  'full-mint': 'blue',
  'full-black': 'black',
  'full-camel': 'brown',
  'full-orange': 'blue'
};

const formatMoney = (value, currency, minimumFractionDigits) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency, minimumFractionDigits, maximumFractionDigits: 2
}).format(value);
export const money = (value, currency = 'USD') => formatMoney(value, currency, 0);
export const cartMoney = (value, currency = 'USD') => formatMoney(value, currency, 2);
export const escapeHtml = value => String(value).replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);

// The full-size "Your setup" dropdown: one row per choice, unanswered choices marked. main.js re-renders it as choices change.
// breakIn is null without the service, else { placement, closure, shaping: [[label, value]], firmness, notes }.
// preorder: the page shows a ship estimate, so break-in time is described as beyond that estimate.
export function fullSizeSetupDetails({ model, hand, wrist, breakIn, servicePrice, total, currency = 'USD', preorder = false }) {
  const rows = [['Glove', model], ['Throw hand', hand], ['Wrist fit', wrist],
    ['Break-in', breakIn ? `Full-Service Break-In · +${money(servicePrice, currency)}` : 'None', breakIn ? preorder ? PREORDER_BREAK_IN_TIMING : 'Adds 2–5 business days' : '']];
  if (breakIn) rows.push(['Finger placement', breakIn.placement], ['Thumb closure', breakIn.closure], ...breakIn.shaping,
    ['Firmness', breakIn.firmness], ...(breakIn.notes ? [['Notes', 'Added']] : []));
  const missing = rows.filter(([, value]) => !value).length;
  return {
    rows: rows.map(([label, value, note], index) => `<div class="full-size-setup-row${index === 4 ? ' is-service' : ''}"><dt>${escapeHtml(label)}</dt><dd${value ? '' : ' class="is-missing"'}>${escapeHtml(value || 'Choose one')}${note ? `<small>${escapeHtml(note)}</small>` : ''}</dd></div>`).join(''),
    status: missing ? `${missing} choice${missing === 1 ? '' : 's'} left` : 'All set',
    total: money(total, currency)
  };
}
// Starts with the visible word so voice-control users can say “Cart”.
export const cartTriggerLabel = count => `Cart, ${count} ${count === 1 ? 'item' : 'items'}`;

// Trainers are sold in one throw hand; name the other so left-handed throwers are not left guessing.
const trainerHandOrientation = product => {
  const otherHand = product.throwingHand === 'Right' ? 'Left' : 'Right';
  return `<dl class="hand-orientation"><div><dt>Throw hand</dt><dd>${escapeHtml(product.throwingHand)}-Hand Throw<small>Worn on the ${escapeHtml(product.wornOnHand.toLowerCase())} hand</small></dd></div><div><dt>${otherHand}-Hand Throw</dt><dd class="hand-unavailable">Not available</dd></div></dl>`;
};
const policyParagraphs = paragraphs => paragraphs.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`).join('');
const policyList = items => `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
const careItem = item => {
  const separator = item.indexOf('. ');
  return separator > 0 ? `<li><strong>${escapeHtml(item.slice(0, separator + 1))}</strong>${escapeHtml(item.slice(separator + 1))}</li>` : `<li>${escapeHtml(item)}</li>`;
};
const carePageContent = () => careSections.map(section => `<section><h2>${escapeHtml(section.heading)}</h2>${section.intro ? `<p>${escapeHtml(section.intro)}</p>` : ''}${section.paragraphs ? policyParagraphs(section.paragraphs) : `<ul>${section.items.map(careItem).join('')}</ul>`}</section>`).join('');
const breakInPageContent = () => breakInSections.map(section => `<section><h2>${escapeHtml(section.heading)}</h2>${section.paragraphs ? section.paragraphs.map((paragraph, index) => `<p>${section.emphasis === index ? `<strong>${escapeHtml(paragraph)}</strong>` : escapeHtml(paragraph)}</p>`).join('') : ''}${section.items ? policyList(section.items) : ''}${section.after ? policyParagraphs(section.after) : ''}</section>`).join('');
// Size & Fit, Description, and Details; every section starts collapsed.
const accordionChevron = '<svg class="pdp-accordion-chevron" width="20" height="20" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
export function productAccordions(product) {
  const info = productInfo[product.id];
  if (!info) return '';
  const sections = [
    ['size-fit', 'Size &amp; Fit', `<dl class="pdp-fit">${info.sizeFit.rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>`],
    ['description', 'Description', `<p>${escapeHtml(info.description)}</p>`],
    ['details', 'Details', `<ul>${info.details.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`]
  ];
  return `<section class="pdp-accordions" aria-label="Product information">${sections.map(([id, heading, body]) => `<div class="pdp-accordion"><h2 class="pdp-accordion-heading"><button type="button" class="pdp-accordion-trigger" id="pdp-${id}-trigger" aria-expanded="false" aria-controls="pdp-${id}" data-pdp-accordion>${heading}${accordionChevron}</button></h2><div class="pdp-accordion-panel" id="pdp-${id}" role="region" aria-labelledby="pdp-${id}-trigger" inert><div class="pdp-accordion-content">${body}</div></div></div>`).join('')}</section>`;
}
export const arrow = () => `<svg class="link-arrow" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2 10 10 2M4 2h6v6" /></svg>`;
export function newsletterFormMarkup(prefix) {
  return `<form class="newsletter-form" data-newsletter-form novalidate><div class="newsletter-fields"><label class="visually-hidden" for="${prefix}-email">Email address</label><div class="newsletter-controls"><input id="${prefix}-email" name="email" type="email" inputmode="email" autocomplete="email" placeholder="Email address" required aria-describedby="${prefix}-message"><button type="submit">SIGN UP</button></div>
    <label class="newsletter-consent"><input id="${prefix}-consent" name="consent" type="checkbox" required aria-describedby="${prefix}-message"><span>I agree to receive marketing emails from ANAWIN. I can unsubscribe at any time.</span></label></div><div class="newsletter-success" hidden><h3 id="${prefix}-success-heading" tabindex="-1">THANK YOU FOR JOINING</h3><p id="${prefix}-success-copy">Existing email preferences are preserved.</p></div><p id="${prefix}-message" class="newsletter-message" aria-live="polite"></p></form>`;
}
export function newsletterPopupMarkup() {
  return `<dialog class="newsletter-dialog" aria-labelledby="newsletter-popup-heading" aria-describedby="newsletter-popup-copy"><div class="newsletter-dialog-inner"><div class="newsletter-dialog-top"><p class="eyebrow">ANAWIN / Email</p><button type="button" class="newsletter-dialog-close" data-newsletter-close aria-label="Close newsletter signup">CLOSE</button></div><h2 id="newsletter-popup-heading">JOIN OUR<br>NEWSLETTER</h2><p id="newsletter-popup-copy" class="newsletter-dialog-copy">Be the first to hear about new gloves, releases, and what’s next.</p>${newsletterFormMarkup('newsletter-popup')}</div></dialog>`;
}
const cardImageSizes = '(max-width: 760px) calc(100vw - 32px), calc((100vw - 80px) / 3)';
const galleryImageSizes = '(max-width: 760px) 90vw, 30vw';
// Gallery photo 1 is fetched first at high priority; later photos are ordinary lazy pictures.
// Mobile deferral of photos 2+ happens only in gallery-loading.js once the app is running.
// An AVIF source is offered only on lead photos: gallery-loading.js holds photos 2+ through their
// first <source>, so a second source there would escape the hold.
const avifSource = (srcset, sizes) => srcset ? `<source type="image/avif" srcset="${srcset}" sizes="${sizes}">` : '';
function pictureMarkup({ srcset, avifSrcset = '', sizes, src, alt, width, height, loading, gallery = null }) {
  const lead = gallery?.index === 0;
  const attrs = lead ? 'loading="eager" fetchpriority="high"' : `loading="${gallery ? 'lazy' : loading}"`;
  return `<picture>${lead ? avifSource(avifSrcset, sizes) : ''}<source type="image/webp" srcset="${srcset}" sizes="${sizes}"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${width}" height="${height}" ${attrs} /></picture>`;
}

function productImage(src, alt, sizes, loading, card = false, gallery = null) {
  const name = src.split('/').pop().replace(/\.PNG$/, '');
  const fullWidth = name === 'black1' ? 1045 : 1254;
  const fullHeight = name === 'black1' ? 1044 : 1254;
  // Scope the P3 correction to the gallery, preserving cards and recommendations.
  const p3Gallery = name === 'black1' && sizes === galleryImageSizes;
  const optimized = (width, type = 'webp') => {
    if (p3Gallery) return width === fullWidth
      ? `/images/optimized/black1-zoom-1045.${type}`
      : `/images/optimized/black1-p3-${width}.${type}`;
    return `/images/optimized/${name}-${width}.${type}`;
  };
  const widths = [480, ...(card ? [768] : []), 960, fullWidth];
  const srcset = widths.map(width => `${optimized(width)} ${width}w`).join(', ');
  // Phase 4 part 2: BR16-TR's P3 lead photo is also offered as 4:4:4 AVIF with the same ICC profile.
  // It is numerically at least as similar to the source as the approved q95 WebP (which stays as the
  // fallback), but has not been approved on a colour-managed device. A failed decode falls back to WebP.
  const avifSrcset = p3Gallery ? widths.map(width => `${optimized(width, 'avif')} ${width}w`).join(', ') : '';
  return pictureMarkup({ srcset, avifSrcset, sizes, src, alt, width: fullWidth, height: fullHeight, loading, gallery });
}

// Full-size photos are square, white-backed, and stored in /images/full-size/.
function fullSizePhoto(image, alt, sizes, loading, gallery = null) {
  const widths = [...new Set([480, 960].filter(width => width < image.width).concat(image.width))];
  const srcset = widths.map(width => `/images/full-size/${image.name}-${width}.webp ${width}w`).join(', ');
  return pictureMarkup({ srcset, sizes, src: image.src, alt, width: image.width, height: image.width, loading, gallery });
}
const fullSizeZoomSource = image => `/images/full-size/${image.name}-${image.width}.webp`;
const gloveThumbnail = (product, alt, sizes, loading, card = false) => product.line === 'full-size'
  ? fullSizePhoto(product.images[0], alt, sizes, loading)
  : productImage(product.images[0], alt, sizes, loading, card);

function responsivePhoto(src, name, widths, sizes, alt, width, height, loading, className = '', fetchPriority = '', avif = false) {
  const set = type => widths.map(candidate => `/images/optimized/${name}-${candidate}.${type} ${candidate}w`).join(', ');
  const srcset = set('webp');
  return `<picture>${avif ? avifSource(set('avif'), sizes) : ''}<source type="image/webp" srcset="${srcset}" sizes="${sizes}"><img class="${className}" src="${src}" alt="${escapeHtml(alt)}" width="${width}" height="${height}" loading="${loading}"${fetchPriority ? ` fetchpriority="${fetchPriority}"` : ''} /></picture>`;
}

function wordmark(sizes, loading = 'eager') {
  const widths = [160, 320, 480, 720, 960, 1193];
  const srcset = widths.map(width => `/images/optimized/anawin-wordmark-${width}.webp ${width}w`).join(', ');
  return `<picture><source type="image/webp" srcset="${srcset}" sizes="${sizes}"><img src="/images/anawin-wordmark.png" alt="ANAWIN" width="1193" height="141" loading="${loading}" /></picture>`;
}
export function createStorefrontRenderer({ products, breakInService, fullSizeService = fullSizeBreakInService, commerceLoading = false, commerceError = '', commerceRetry = false, cartCount = () => 0, announcement = defaultAnnouncement, reviews = customerReviews, reviewData = null }) {
const galleryLoading = i => ({ index: i });
const reviewSummary = product => reviewData?.[productReviewKey(product)] || productReviewSummary(reviews, productReviewKey(product));
function headerInfoMenus() {
  return `<details class="header-info"><summary>Help</summary><div class="header-info-links"><a href="/faq" data-link>FAQ</a><a href="/shipping" data-link>Shipping</a><a href="/returns" data-link>Returns &amp; Refunds</a><a href="/warranty" data-link>Warranty</a></div></details>
    <details class="header-info"><summary>Care</summary><div class="header-info-links"><a href="/care" data-link>Glove Care</a><a href="/break-in" data-link>Break-In Guide</a></div></details>`;
}

function header() {
  const announcementBar = announcement.enabled === true
    ? `<aside class="announcement-bar" aria-label="Store announcement"><p>${escapeHtml(announcement.message)}</p></aside>`
    : '';
  return `<a class="skip-link" href="#main-content" data-skip-link>Skip to content</a><div class="site-header-stack">${announcementBar}<header class="site-header">
    <a class="wordmark" href="/" data-link aria-label="ANAWIN home">${wordmark('(max-width: 760px) 112px, 132px')}</a>
    <nav class="desktop-nav" aria-label="Main navigation"><a href="/shop" data-link>Shop</a><a href="/about" data-link>About</a><a href="/community" data-link>Community</a>${headerInfoMenus()}</nav>
    <button class="mobile-menu-toggle" type="button" aria-expanded="false" aria-controls="mobile-menu">Menu</button>
    <nav class="mobile-nav" id="mobile-menu" aria-label="Mobile navigation" hidden><a href="/shop" data-link>Shop</a><a href="/about" data-link>About</a><a href="/community" data-link>Community</a>${headerInfoMenus()}<button type="button" data-cart>Cart</button></nav>
    <button class="cart-trigger" data-cart aria-label="${cartTriggerLabel(cartCount())}">Cart <span class="cart-count">(${cartCount()})</span></button>
  </header></div>`;
}

function commerceNotice() {
  if (commerceLoading) return `<div class="commerce-notice" role="status">Connecting to product inventory…</div>`;
  if (commerceError) return `<div class="commerce-notice commerce-notice-error" role="alert">${escapeHtml(commerceError)}${commerceRetry ? ' <button type="button" data-retry-commerce>Try again</button>' : ''}</div>`;
  return '';
}

function footerGroup(id, title, links) {
  return `<section class="footer-group"><h2 class="footer-heading eyebrow"><span class="footer-heading-label">${title}</span><button class="footer-toggle" type="button" aria-expanded="false" aria-controls="footer-${id}">${title}<svg class="footer-chevron" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button></h2><div class="footer-panel" id="footer-${id}"><div class="footer-links">${links}</div></div></section>`;
}

function footer() {
  return `<footer><div class="footer-mark"><a href="/" data-link aria-label="ANAWIN home" style="display:block">${wordmark('calc(100vw - 56px)', 'lazy')}</a></div><div class="footer-grid">
    ${footerGroup('navigation', 'Navigation', `<a href="/shop" data-link>Shop</a><a href="/about" data-link>About</a><a href="/community" data-link>Community</a>`)}
    ${footerGroup('connect', 'Connect', `<a href="${discordInviteUrl}" target="_blank" rel="noreferrer">Join our Discord</a><a href="mailto:support@anawinofficial.com">support@anawinofficial.com</a><a href="https://www.instagram.com/anawinofficial" target="_blank" rel="noreferrer">Instagram — @anawinofficial</a><a href="https://www.tiktok.com/@anawinofficial" target="_blank" rel="noreferrer">TikTok — @anawinofficial</a>`)}
    ${footerGroup('information', 'Information', `<a href="/faq" data-link>FAQ</a><a href="/shipping" data-link>Shipping Policy</a><a href="/returns" data-link>Returns &amp; Refunds Policy</a><a href="/warranty" data-link>Warranty</a><a href="/care" data-link>Glove Care</a><a href="/break-in" data-link>Break-In Guide</a><a href="https://checkout.shopify.com/84529185016/policies/46558740728.html?locale=en" target="_blank" rel="noreferrer">Privacy Policy</a><a href="https://checkout.shopify.com/84529185016/policies/47782691064.html?locale=en" target="_blank" rel="noreferrer">Terms of Service</a>`)}
  </div><div class="legal"><span>© ${new Date().getFullYear()} ANAWIN</span> <span>Baseball gloves</span></div></footer>`;
}

function productCard(product, index, eagerFirst) {
  const availability = product.available ? '' : '<span class="sold-out">Sold out</span>';
  return `<article class="product-card reveal" data-product="${escapeHtml(product.id)}" style="--delay:${index * 80}ms;--card-accent:${escapeHtml(product.accentColor || '#111111')}">
    <a href="${productPath(product)}" data-link class="product-image" aria-label="View ${escapeHtml(product.name)}: ${escapeHtml(product.tone)} glove">${productImage(product.images[0], `${product.tone} ANAWIN glove`, cardImageSizes, eagerFirst && index === 0 ? 'eager' : 'lazy', true)}<span class="view-product">View ${arrow()}</span></a>
    <div class="product-meta"><div><h3><a href="${productPath(product)}" data-link>${escapeHtml(product.name)}</a></h3><p>${escapeHtml(product.descriptor)}</p><p>${escapeHtml(product.tone)}</p><div data-review-slot="${escapeHtml(productReviewKey(product))}"${reviewSummary(product).status === 'loading' ? ' class="review-slot-loading"' : ''}>${productCardRatingMarkup(product)}</div>${availability}</div><strong>${money(product.price, product.currencyCode)}</strong></div>
  </article>`;
}

// Shopify-loaded data (availability, preorder estimate) when present; otherwise the catalog entry.
const liveProduct = product => products.find(item => item.id === product.id) || product;
const AVAILABLE_NOW = 'Available Now';
function fullSizeCardStatus(product) {
  const live = liveProduct(product);
  if (live.comingSoon) return 'Coming soon';
  if (commerceError) return 'Currently unavailable';
  if (commerceLoading) return preorderConfigured(live) ? PREORDER_LABEL : 'Checking availability…';
  const preorder = preorderState(live);
  if (preorder.status === 'active') return PREORDER_LABEL;
  return preorder.status === 'inactive' && live.available ? AVAILABLE_NOW : 'Currently unavailable';
}
const preorderActive = () => !commerceError && fullSizeProducts.some(product => preorderState(liveProduct(product)).status === 'active');
// Otherwise, while the catalog still sells preorders (Shopify loading, failing or blocking them), only the
// placed-order guidance shows: no estimate, payment note or wording that a new preorder can be placed.
const preorderGuidance = () => preorderActive() ? 'active' : fullSizeProducts.some(product => preorderConfigured(liveProduct(product))) ? 'placed' : null;
const fullSizeCue = () => `${fullSizeProducts.length} full-size gloves${fullSizeProducts.every(product => product.comingSoon) ? ' · Coming soon' : ''}`;

function fullSizeCard(product, index) {
  return `<article class="product-card full-size-card reveal" data-product="${escapeHtml(product.id)}" style="--delay:${index * 80}ms;--card-accent:${escapeHtml(product.accentColor)}">
    <a href="${productPath(product)}" data-link class="product-image" aria-label="View ${escapeHtml(product.name)} full-size glove: ${escapeHtml(product.tone)}">${gloveThumbnail(product, `${product.tone} full-size ANAWIN glove`, fullSizeCardSizes, 'lazy')}<span class="view-product">View ${arrow()}</span></a>
    <div class="product-meta"><div><h3><a href="${productPath(product)}" data-link>${escapeHtml(product.name)}</a></h3><p>${escapeHtml(product.tone)}</p></div><strong class="coming-soon-label">${fullSizeCardStatus(product)}</strong></div>
  </article>`;
}
const fullSizeCardSizes = '(max-width: 760px) calc(100vw - 32px), calc((100vw - 92px) / 4)';
const fullSizeGrid = () => `<div class="product-grid full-size-grid">${fullSizeProducts.map(fullSizeCard).join('')}</div>`;

const productGrid = (eagerFirst = false) => `<div class="product-grid">${products.filter(product => product.line !== 'full-size').map((product, index) => productCard(product, index, eagerFirst)).join('')}</div>`;

function ratingStars(rating) {
  const filled = Math.round(rating);
  return `<span class="rating-stars" role="img" aria-label="${rating.toFixed(1)} out of 5 stars"><span aria-hidden="true">${'★'.repeat(filled)}</span><span class="rating-stars-empty" aria-hidden="true">${'★'.repeat(5 - filled)}</span></span>`;
}

function productCardRatingMarkup(product) {
  const summary = reviewSummary(product);
  if (!summary.count || !Number.isFinite(summary.average)) return '';
  return `<p class="product-card-rating" aria-label="${summary.average.toFixed(1)} out of 5 stars, based on ${summary.count} ${summary.count === 1 ? 'review' : 'reviews'}">${ratingStars(summary.average)} <span>${summary.average.toFixed(1)} (${summary.count})</span></p>`;
}

function reviewMedia(media = []) {
  const safeUrl = url => typeof url === 'string' && (/^https:\/\//.test(url) || /^\/(?!\/)/.test(url));
  const items = media.filter(item => safeUrl(item.url)).map(item => item.type === 'image'
    ? `<img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.alt || 'Customer review photo')}" loading="lazy">`
    : item.type === 'video' ? `<video controls preload="none" aria-label="${escapeHtml(item.alt || 'Customer review video')}"${safeUrl(item.poster) ? ` poster="${escapeHtml(item.poster)}"` : ''}><source src="${escapeHtml(item.url)}"></video>` : '').filter(Boolean);
  return items.length ? `<div class="customer-review-media">${items.join('')}</div>` : '';
}

function reviewEntry(review, product) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(review.date) && !Number.isNaN(Date.parse(`${review.date}T00:00:00Z`))
    ? `<time datetime="${review.date}">${new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${review.date}T00:00:00Z`))}</time>` : '';
  return `<li class="customer-review"><article>${ratingStars(review.rating)}<div class="customer-review-meta">${review.customer ? `<strong>${escapeHtml(review.customer)}</strong>` : ''}${review.verified === true ? '<span>Verified purchase</span>' : ''}${date}</div>${review.title ? `<h3>${escapeHtml(review.title)}</h3>` : ''}<p class="customer-review-body">${escapeHtml(review.body || '')}</p><p class="customer-review-product">${escapeHtml(product.name)}</p>${reviewMedia(review.media)}</article></li>`;
}

function productReviewsSection(product) {
  const summary = reviewSummary(product);
  const start = `<section class="pdp-reviews" data-review-product="${escapeHtml(productReviewKey(product))}" aria-labelledby="customer-reviews-heading"><p class="eyebrow">ANAWIN / ${escapeHtml(product.name)}</p><h2 id="customer-reviews-heading">CUSTOMER REVIEWS</h2>`;
  const writeUrl = validProductReviewLink(summary.writeReviewUrl, shopifyProductId(product.shopifyProductGid));
  const action = writeUrl ? `<a class="review-write-link" href="${escapeHtml(writeUrl)}" target="_blank" rel="noopener noreferrer">WRITE A REVIEW</a>` : '';
  if (summary.status === 'loading') return `${start}<div class="pdp-reviews-empty"><p>Loading customer reviews…</p>${action}</div></section>`;
  if (summary.status === 'unavailable') return `${start}<div class="pdp-reviews-empty"><p>Reviews are temporarily unavailable.</p>${action}</div></section>`;
  if (!summary.count) return `${start}<div class="pdp-reviews-empty"><p>No reviews yet.</p><p>Be the first to review this glove.</p>${action}</div></section>`;
  if (summary.detailUnavailable) return `${start}<div class="pdp-reviews-empty"><p>Review details are temporarily unavailable.</p>${action}</div></section>`;
  const breakdown = summary.distribution && [5, 4, 3, 2, 1].map(rating => {
    const count = summary.distribution[rating];
    const percent = Math.round(count / summary.count * 100);
    return `<li><span>${rating} stars</span><progress value="${count}" max="${summary.count}" aria-label="${rating} stars: ${count} ${count === 1 ? 'review' : 'reviews'} (${percent}%)"></progress><span>${count}</span></li>`;
  }).join('');
  return `${start}${action}<div class="pdp-review-summary"><div class="pdp-review-average"><strong>${summary.average.toFixed(1)} <span>out of 5</span></strong>${ratingStars(summary.average)}<p>Based on ${summary.count} ${summary.count === 1 ? 'review' : 'reviews'}</p></div>${breakdown ? `<div class="pdp-review-breakdown"><h3>Rating breakdown</h3><ul>${breakdown}</ul></div>` : ''}</div>${summary.reviews?.length ? `<ol class="customer-review-list">${summary.reviews.map(review => reviewEntry(review, product)).join('')}</ol>` : ''}${summary.moreAvailable ? '<p class="review-list-note">Showing recent reviews.</p>' : ''}</section>`;
}

function communitySection() {
  const entries = communityItems.filter(item => item.approved === true && item.image && item.alt);
  if (!entries.length) return '';
  return `<section class="community" aria-labelledby="community-heading"><div class="community-heading"><p class="eyebrow">ANAWIN / Community</p><h2 id="community-heading">COMMUNITY</h2></div><div class="community-grid">${entries.map(item => {
    const image = `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.alt)}" loading="lazy" />`;
    const product = item.productId && products.find(product => product.id === item.productId);
    const photo = product ? `<a href="${productPath(product)}" data-link aria-label="View ${escapeHtml(product.name)}: ${escapeHtml(item.alt)}">${image}</a>` : image;
    const caption = item.quote || item.displayName ? `<figcaption>${item.quote ? `<p>${escapeHtml(item.quote)}</p>` : ''}${item.displayName ? `<span>${escapeHtml(item.displayName)}</span>` : ''}</figcaption>` : '';
    return `<figure class="community-item">${photo}${caption}</figure>`;
  }).join('')}</div></section>`;
}

function discordButton() {
  return `<a class="community-button" href="${discordInviteUrl}" target="_blank" rel="noopener noreferrer">JOIN THE DISCORD ${arrow()}</a>`;
}

// Include the approved 1.22× zoom; narrow desktop panels also cover a 560px minimum height.
const communityPhotoSizes = '(max-width: 760px) 122vw, (max-width: 840px) 513px, 61vw';
function communityPhoto(loading) {
  return responsivePhoto('/images/optimized/glovesonfield-1086.webp', 'glovesonfield', [480, 600, 768, 960, 1086], communityPhotoSizes, 'Close-up of colorful ANAWIN baseball gloves on grass beside an infield', 1086, 1448, loading, '', loading === 'eager' ? 'high' : '');
}

function communityPage() {
  return `<main class="community-page"><section class="community-hero" aria-labelledby="community-page-heading"><div class="community-hero-photo">${communityPhoto('eager')}</div><div class="community-hero-copy"><p class="eyebrow">ANAWIN COMMUNITY</p><h1 id="community-page-heading">BUILT FOR<br>THE GAME.<br>BUILT WITH YOU.</h1><p class="community-description">Built for the baseball community. Built with the baseball community.</p>${discordButton()}</div></section>
    <div class="community-pillars"><section aria-labelledby="community-talk"><h2 id="community-talk">TALK WITH THE ANAWIN TEAM</h2><p>Ask us about leather, patterns, break-in, anything. Literally anything.</p></section><section aria-labelledby="community-share"><h2 id="community-share">VOTE ON WHAT’S NEXT</h2><p>Colorways, patterns, and new models get tested in the server first.</p></section><section aria-labelledby="community-shape"><h2 id="community-shape">MEET THE COMMUNITY</h2><p>Connect with other players and glove fans who love the game as much as you do.</p></section></div>
    <section class="community-invitation" aria-labelledby="community-invitation-heading"><p class="eyebrow">ANAWIN / DISCORD</p><h2 id="community-invitation-heading">BUILD THE NEXT GLOVE WITH US.</h2><p class="community-description">We read everything. Join the Discord to talk directly with the team and help decide what we make next!</p>${discordButton()}</section></main>`;
}

function home() {
  return `<main><section class="hero">${responsivePhoto('/images/hero-background.jpg', 'hero-background', [480, 640, 800, 960, 1200, 1350], '100vw', '', 1350, 1800, 'eager', 'hero-background', 'high', true)}<div class="hero-copy"><p class="eyebrow">ANAWIN / Baseball gloves</p><h1>COMMUNITY<br><em>BUILT</em></h1></div><a href="/shop" data-link class="hero-cta">View all gloves ${arrow()}</a></section>
    <section class="collection full-size-collection" aria-labelledby="full-size-heading"><div class="section-heading"><div><p class="eyebrow">New / Full-size</p><p class="collection-cue">${fullSizeCue()}</p></div><h2 id="full-size-heading">FULL-SIZE<br><em>GLOVES</em></h2></div>${fullSizeGrid()}</section>
    <section class="collection"><div class="section-heading"><div><p class="eyebrow">Collection</p><p class="collection-cue">3 trainer gloves</p></div><h2>MINI<br><em>GLOVES</em></h2></div>${productGrid()}</section>
    <section class="community-spotlight" aria-labelledby="discord-heading"><div class="community-spotlight-copy"><p class="eyebrow">ANAWIN COMMUNITY</p><h2 id="discord-heading">BUILT<br>WITH YOU.</h2><p class="community-description">Talk directly with us, vote on what we make next, and connect with other players.</p><div class="community-actions">${discordButton()}<a class="community-explore" href="/community" data-link>See what members get ${arrow()}</a></div></div><div class="community-spotlight-photo">${communityPhoto('lazy')}</div></section>
    ${communitySection()}<section class="statement"><p class="eyebrow">ANAWIN / Baseball gloves</p><div class="statement-mark"><picture><source type="image/webp" srcset="/images/optimized/anawin-mark-240.webp 240w, /images/optimized/anawin-mark-480.webp 480w, /images/optimized/anawin-mark-860.webp 860w" sizes="(max-width: 760px) 55vw, min(38vw, 430px)"><img src="/images/anawin-mark.png" alt="ANAWIN emblem" width="1200" height="800" loading="lazy" /></picture></div><a href="/about" data-link>About ANAWIN ${arrow()}</a></section>
    <section class="newsletter" aria-labelledby="newsletter-heading"><div class="newsletter-copy"><p class="eyebrow">ANAWIN / Email</p><h2 id="newsletter-heading">JOIN OUR<br>NEWSLETTER</h2><p>Be the first to hear about new gloves, releases, and what’s next.</p></div>${newsletterFormMarkup('newsletter')}</section></main>`;
}

const shop = () => `<main><section class="page-intro"><p class="eyebrow">Shop</p><h1>ALL<br><em>GLOVES</em></h1></section><section class="shop-products full-size-collection" aria-labelledby="shop-full-size-heading"><h2 id="shop-full-size-heading" class="shop-line-heading">FULL-SIZE GLOVES</h2><p class="collection-cue">${fullSizeCue()}</p>${fullSizeGrid()}</section><section class="shop-products" aria-labelledby="shop-products-heading"><h2 id="shop-products-heading" class="shop-line-heading">MINI GLOVES</h2><p class="collection-cue">3 trainer gloves</p>${productGrid(true)}</section></main>`;

// Coming-soon page: approved product details and an email signup until launch.
// Selection box outlines run through every colorway color, not just the accent.
const outlineStyle = product => product.swatches?.length > 1
  ? `--pdp-outline:linear-gradient(90deg,${product.swatches.map(escapeHtml).join(',')});` : '';

// Free with or without break-in; regular is the strap as it ships.
function wristFitChoices() {
  return `<fieldset class="wrist-fit"><legend>Wrist fit <span>Free</span></legend>${WRIST_FITS.map(option => `<label class="break-in-choice"><input type="radio" name="wrist-fit" value="${option.value}"${option.value === 'regular' ? ' checked' : ''}><span><strong>${escapeHtml(option.label)} (${escapeHtml(option.range)})</strong><small>${escapeHtml(option.note)}</small></span></label>`).join('')}</fieldset>`;
}

function fullSizeBreakInDetails(product, preorderView = null, showsEstimate = false) {
  const service = fullSizeService;
  const firmnessHelp = { Firm: 'Arrives with a structured feel and more break-in left to do.', Medium: 'Arrives easier to close while keeping some structure.', 'Game Ready': 'Arrives with the softest feel and easiest closure.' };
  const choices = (name, values) => values.map(value => `<label class="break-in-choice"><input type="radio" name="${name}" value="${escapeHtml(value)}"${['full-size-closure-point', ...FULL_SIZE_SHAPING_FIELDS.map(field => field.name)].includes(name) ? ` aria-describedby="${name}-help"` : ''}><span><strong>${escapeHtml(value)}</strong>${name === 'full-size-firmness' ? `<small>${escapeHtml(firmnessHelp[value])}</small>` : ''}</span></label>`).join('');
  const fieldError = name => `<p id="${name}-error" class="full-size-field-error" data-full-size-field-error="${name}" role="alert" hidden></p>`;
  const group = (name, legend, values, help = '') => `<fieldset><legend>${escapeHtml(legend)}</legend>${help ? `<p id="${name}-help" class="full-size-shaping-help">${escapeHtml(help)}</p>` : ''}${choices(name, values)}${fieldError(name)}</fieldset>`;
  return `<section class="full-size-service" aria-label="Full-Service Break-In">
    <label class="service-option"><input type="checkbox" data-full-size-break-in ${preorderView && preorderView !== 'open' || product.comingSoon === false && (commerceLoading || Boolean(commerceError) || !product.available || service.available === false) ? 'disabled' : ''} aria-controls="full-size-break-in-options" aria-expanded="false" aria-describedby="full-size-break-in-description full-size-break-in-timing"><span class="service-content"><span class="service-heading"><strong>${escapeHtml(service.name)}</strong><b>+${money(service.price, service.currencyCode)}</b></span><small id="full-size-break-in-description">${escapeHtml(service.copy)}</small><small class="service-timing" id="full-size-break-in-timing">${showsEstimate ? escapeHtml(PREORDER_BREAK_IN_NOTE) : 'Adds 2–5 business days'}</small></span></label>
    ${product.comingSoon ? '<p class="full-size-service-availability">Available to add when this glove launches.</p>' : service.available === false && !commerceLoading ? '<p class="full-size-service-availability">Break-In Service is currently unavailable.</p>' : ''}
    <section id="full-size-break-in-options" class="break-in-customization" data-full-size-customization hidden aria-labelledby="full-size-service-heading"><h2 id="full-size-service-heading">Customize Your Break-In</h2><p class="full-size-selected-glove">${escapeHtml(product.title)} · <span data-full-size-selected-hand>Choose throw hand above</span></p>
      ${group('full-size-wearing-style', 'How do you wear your glove?', service.wearingStyles)}
      <div class="break-in-text-field" data-full-size-other-placement hidden><label for="full-size-finger-placement">Describe your finger placement (required)</label><textarea id="full-size-finger-placement" name="full-size-finger-placement" rows="3" maxlength="2000"></textarea>${fieldError('full-size-finger-placement')}</div>
      ${group('full-size-closure-point', 'Where should the thumb meet when the glove closes?', service.closurePoints, 'Recommend for me lets the ANAWIN team choose the closure.')}
      ${FULL_SIZE_SHAPING_FIELDS.map(field => group(field.name, field.label, field.choices, field.key === 'fingerShape'
        ? 'Recommend for me lets the ANAWIN team choose the finger form.'
        : 'None leaves this area’s existing shape unchanged. Recommend for me lets the ANAWIN team choose the shape.')).join('')}
      ${group('full-size-firmness', 'How firm do you want the glove?', service.firmness)}
      <div class="break-in-text-field"><label for="full-size-break-in-notes">Anything else we should know?</label><p id="full-size-break-in-notes-help">${escapeHtml(service.notes)}</p><textarea id="full-size-break-in-notes" name="full-size-break-in-notes" rows="4" maxlength="2000" aria-describedby="full-size-break-in-notes-help"></textarea></div>
    </section></section>`;
}

// Preorder views: 'open' (Shopify confirmed), 'checking' (not yet loaded) or 'unavailable' (fails closed).
// 'checking' already reads as a preorder with the catalog estimate; only Shopify's confirmation enables the button.
function fullSizePreorderView(product) {
  const preorder = preorderState(product);
  if (preorder.status === 'inactive') return { view: null };
  if (commerceLoading) return preorderConfigured(product) ? { view: 'checking', estimate: product.preorder.shipEstimate.trim() } : { view: 'checking' };
  return !commerceError && preorder.status === 'active' ? { view: 'open', estimate: preorder.estimate } : { view: 'unavailable' };
}

function fullSizePurchase(product, purchasable, { view, estimate }) {
  const preorderNotes = () => `<p id="full-size-ship-estimate" class="preorder-ship-estimate">${escapeHtml(preorderShipLine(estimate))}</p>
      <p id="full-size-payment-note" class="preorder-payment-note">${escapeHtml(PREORDER_PAYMENT_NOTE)}</p>`;
  if (view === 'open') return `${preorderNotes()}
      <button type="button" class="add-button" data-add="${escapeHtml(product.id)}" aria-describedby="full-size-ship-estimate full-size-payment-note full-size-setup-summary">${PREORDER_LABEL}</button>`;
  if (view === 'checking' && estimate) return `${preorderNotes()}
      <button type="button" class="add-button" disabled aria-busy="true" aria-describedby="full-size-ship-estimate full-size-payment-note full-size-setup-summary">${PREORDER_LABEL}</button>`;
  if (view === 'checking') return '<button type="button" class="add-button" disabled aria-describedby="full-size-setup-summary">Checking availability…</button>';
  if (view === 'unavailable') return `<p id="full-size-preorder-status" class="purchase-status">${escapeHtml(product.name)} isn’t available to order right now. Sign up below to hear when it is.</p>
      <button type="button" class="add-button" disabled aria-describedby="full-size-preorder-status full-size-setup-summary">Unavailable</button>`;
  if (!product.comingSoon && !purchasable) {
    return `<button type="button" class="add-button" disabled aria-describedby="full-size-setup-summary">${commerceLoading ? 'Checking availability…' : 'Unavailable'}</button>`;
  }
  return purchasable ? `<button type="button" class="add-button" data-add="${escapeHtml(product.id)}" aria-describedby="full-size-setup-summary">Add to cart</button>` : '<button type="button" class="add-button" disabled aria-describedby="full-size-setup-summary">Add to cart — Coming soon</button>';
}

function fullSizePage(product) {
  // A model sold in one throw hand (CM24-JP) starts with that hand chosen.
  const onlyHand = product.throwHands.length === 1 ? throwHandLabels[product.throwHands[0]] : '';
  const preorder = fullSizePreorderView(product);
  const purchasable = preorder.view ? preorder.view === 'open' : product.comingSoon === false && product.available && !commerceLoading && !commerceError;
  const availabilityLabel = preorder.view === 'open' || preorder.view === 'checking' && preorder.estimate ? `<p class="preorder-status"><span class="preorder-badge">${PREORDER_LABEL}</span></p>`
    : preorder.view === 'checking' ? ''
      : preorder.view === 'unavailable' ? '<p class="coming-soon-price">Currently unavailable</p>'
        : `<p class="coming-soon-price">${fullSizeCardStatus(product)}</p>`;
  const accentStyle = `--pdp-accent:${escapeHtml(product.accentColor)};--pdp-accent-background:${escapeHtml(product.accentBackground)};${outlineStyle(product)}`;
  const count = product.images.length;
  const modelSwitcher = `<nav class="model-switcher" aria-label="Full-size glove colorways"><span class="model-switcher-label">Colorways</span><div class="model-switcher-options">${fullSizeProducts.map(model => model.id === product.id
    ? `<span class="model-switcher-current" aria-current="page" data-product="${escapeHtml(model.id)}">${escapeHtml(model.name)} <small>Current</small></span>`
    : `<a href="${productPath(model)}" data-link data-product="${escapeHtml(model.id)}">${escapeHtml(model.name)}</a>`).join('')}</div></nav>`;
  const trainer = products.find(other => other.id === otherGlovePairings[product.id]);
  const others = [...fullSizeProducts.filter(other => other.id !== product.id), ...(trainer ? [trainer] : [])];
  return `<main class="pdp full-size-pdp" style="${accentStyle}"><div class="pdp-main"><div class="pdp-gallery-wrap"><section class="pdp-gallery" aria-label="Product images">${product.images.map((image, i) => `<button class="gallery-image" data-image="${fullSizeZoomSource(image)}" aria-label="View image ${i + 1}">${fullSizePhoto(image, image.alt, galleryImageSizes, 'lazy', galleryLoading(i))}</button>`).join('')}</section><div class="gallery-pagination"><span class="gallery-status" aria-live="polite">Image 1 of ${count}</span><div class="gallery-dots" aria-label="Select product image">${product.images.map((_, i) => `<button type="button" class="gallery-dot" data-gallery-index="${i}" aria-label="Show image ${i + 1} of ${count}" ${i === 0 ? 'aria-current="true"' : ''}></button>`).join('')}</div></div></div>
    <aside class="pdp-info"><p class="eyebrow">FULL-SIZE GLOVE</p><h1>${escapeHtml(product.name)}</h1><p class="product-descriptor">${escapeHtml(product.descriptor)}</p><p class="price">${money(product.price, product.currencyCode)}</p>${availabilityLabel}<p class="hand-orientation">${escapeHtml(product.throwHands.join(' or '))}</p><p class="product-pitch">${escapeHtml(product.pitch)}</p>${modelSwitcher}<div class="pdp-colorway"><span class="pdp-colorway-label">Colorway</span><div class="pdp-colorway-detail"><span class="pdp-swatch-combined" aria-hidden="true">${product.swatches.map(color => `<span style="--swatch-color:${escapeHtml(color)}"></span>`).join('')}</span><p class="tone">${escapeHtml(product.tone)}</p></div></div>
      <fieldset class="full-size-throw-hand"><legend>Throw hand</legend>${product.throwHands.map(hand => `<label class="break-in-choice"><input type="radio" name="full-size-throw-hand" value="${escapeHtml(throwHandLabels[hand])}"${onlyHand ? ' checked' : ''}><span><strong>${escapeHtml(throwHandLabels[hand])}</strong></span></label>`).join('')}<p id="full-size-throw-hand-error" class="full-size-field-error" data-full-size-field-error="full-size-throw-hand" role="alert" hidden></p></fieldset>
      ${wristFitChoices()}
      ${fullSizeBreakInDetails(product, preorder.view, Boolean(preorder.estimate))}
      ${(({ rows, status, total }) => `<details class="full-size-setup" data-full-size-setup><summary><span class="full-size-setup-heading"><strong>Your setup</strong><small data-full-size-setup-status>${status}</small></span><span class="full-size-setup-total"><strong data-full-size-setup-total>${total}</strong><small>before shipping &amp; tax</small></span><span class="accordion-indicator" aria-hidden="true"></span></summary><dl class="full-size-setup-list" data-full-size-setup-list>${rows}</dl></details>`)(fullSizeSetupDetails({ model: product.title, hand: onlyHand, wrist: 'Regular', breakIn: null, servicePrice: fullSizeService.price, total: purchasePrice(product, fullSizeService, false), currency: product.currencyCode, preorder: Boolean(preorder.estimate) }))}
      <p id="full-size-setup-summary" class="visually-hidden" data-full-size-setup-summary data-price="${product.price}" data-currency="${escapeHtml(product.currencyCode)}" data-model="${escapeHtml(product.title)}"${preorder.estimate ? ' data-preorder' : ''} role="status" aria-live="polite" aria-atomic="true">Your setup: ${escapeHtml(product.title)} · Throw hand: ${escapeHtml(onlyHand || 'Choose one')} · Wrist fit: Regular · No break-in service. Total before shipping/tax: ${money(purchasePrice(product, fullSizeService, false), product.currencyCode)}.</p>
      <p data-full-size-error role="alert" tabindex="-1" hidden></p>
      ${fullSizePurchase(product, purchasable, preorder)}
      ${purchasable || commerceLoading || preorder.estimate ? '' : `<section class="pdp-notify" aria-labelledby="notify-heading"><h2 id="notify-heading">${product.comingSoon ? 'Get notified at launch' : 'Get notified when available'}</h2><p>Be the first to hear when the full-size ${escapeHtml(product.name)} glove is available.</p>${newsletterFormMarkup(`notify-${product.color}`)}</section>`}
      ${productAccordions(product)}

      <div class="purchase-trust" aria-label="Store information"><p><a href="/shipping" data-link>Free U.S. shipping</a> <span aria-hidden="true">·</span> <a href="/returns" data-link>30-day returns</a> <span aria-hidden="true">·</span> <a href="/warranty" data-link>1-year limited warranty</a></p></div>
      <details><summary>Break-in &amp; care <span class="accordion-indicator" aria-hidden="true"></span></summary><p>${escapeHtml(careIntro)}</p><div class="pdp-policy-links"><a href="/break-in" data-link>Break-In Guide</a><a href="/care" data-link>Glove Care</a></div></details>
      <details><summary>Shipping & returns <span class="accordion-indicator" aria-hidden="true"></span></summary><p>Free U.S. standard shipping. International shipping available to Canada, Australia, New Zealand, Japan, South Korea, the Philippines, Mexico, Brazil, and Austria. Eligible returns are accepted within 30 days of delivery.</p><div class="pdp-policy-links"><a href="/shipping" data-link>Shipping Policy</a><a href="/returns" data-link>Returns &amp; Refunds Policy</a></div></details>
    </aside></div><section class="other-gloves" aria-labelledby="other-gloves-heading"><h2 id="other-gloves-heading">OTHER GLOVES</h2><div class="other-gloves-grid">${others.map(gloveLinkCard).join('')}</div></section></main>`;
}

function productPage(product) {
  if (!product) return notFound();
  if (product.line === 'full-size') return fullSizePage(product);
  const unavailable = commerceLoading || Boolean(commerceError) || !product.available;
  const serviceDisabled = unavailable || breakInService.available === false;
  const buttonLabel = commerceLoading ? 'Checking availability…' : commerceError ? 'Unavailable' : product.available ? 'Add to cart' : 'Sold out';
  const purchaseStatus = commerceLoading ? 'Checking glove and Break-In Service availability…' : commerceError ? 'Unable to confirm availability. Add to Cart is disabled.' : breakInService.available === false ? 'Break-In Service is unavailable.' : '';
  const accentStyle = `${product.accentColor ? `--pdp-accent:${escapeHtml(product.accentColor)};` : ''}${product.accentBackground ? `--pdp-accent-background:${escapeHtml(product.accentBackground)};` : ''}${outlineStyle(product)}`;
  const fullSizeGlove = fullSizeProducts.find(other => other.id === otherGlovePairings[product.id]);
  const otherGloves = [...products.filter(other => other.line !== 'full-size' && other.id !== product.id), ...(fullSizeGlove ? [fullSizeGlove] : [])];
  const modelSwitcher = `<nav class="model-switcher" aria-label="Glove models"><span class="model-switcher-label">Models</span><div class="model-switcher-options">${products.filter(model => model.line !== 'full-size').map(model => model.id === product.id
    ? `<span class="model-switcher-current" aria-current="page" data-product="${escapeHtml(model.id)}">${escapeHtml(model.name)} <small>Current</small></span>`
    : `<a href="${productPath(model)}" data-link data-product="${escapeHtml(model.id)}">${escapeHtml(model.name)}</a>`).join('')}</div></nav>`;
  return `<main class="pdp" data-product="${escapeHtml(product.id)}" style="${accentStyle}"><div class="pdp-main"><div class="pdp-gallery-wrap"><section class="pdp-gallery" aria-label="Product images">${product.images.map((src, i) => `<button class="gallery-image" data-image="${src}" aria-label="View image ${i + 1}">${productImage(src, `${product.tone} glove view ${i + 1}`, galleryImageSizes, 'lazy', false, galleryLoading(i))}</button>`).join('')}</section>${product.images.length > 1 ? `<div class="gallery-pagination"><span class="gallery-status" aria-live="polite">Image 1 of ${product.images.length}</span><div class="gallery-dots" aria-label="Select product image">${product.images.map((_, i) => `<button type="button" class="gallery-dot" data-gallery-index="${i}" aria-label="Show image ${i + 1} of ${product.images.length}" ${i === 0 ? 'aria-current="true"' : ''}></button>`).join('')}</div></div>` : ''}</div>
    <aside class="pdp-info"><p class="eyebrow">MINI GLOVE</p><h1>${escapeHtml(product.name)}</h1><p class="product-descriptor">${escapeHtml(product.descriptor)}</p><p class="price">${money(product.price, product.currencyCode)}</p><p class="product-pitch">${escapeHtml(product.pitch)}</p>${modelSwitcher}<div class="pdp-colorway"><span class="pdp-colorway-label">Colorway</span><div class="pdp-colorway-detail"><span class="pdp-swatch-combined" aria-hidden="true">${(product.swatches || []).map(color => `<span style="--swatch-color:${escapeHtml(color)}"></span>`).join('')}</span><p class="tone">${escapeHtml(product.tone)}</p></div></div>
      ${trainerHandOrientation(product)}
      ${wristFitChoices()}
      <label class="service-option"><input type="checkbox" data-break-in aria-describedby="break-in-description break-in-timing" ${serviceDisabled ? 'disabled' : ''}/><span class="service-content"><span class="service-heading"><strong>Break-in service</strong><b>+${money(breakInService.price, breakInService.currencyCode)}</b></span><small id="break-in-description">Have your glove loosened and shaped by hand so it arrives easier to close and ready for practice.</small><small class="service-timing" id="break-in-timing">Adds 2–5 business days.</small></span></label>
      <section class="break-in-customization" data-break-in-customization hidden aria-labelledby="break-in-customization-heading"><h2 id="break-in-customization-heading">Customize Your Break-In</h2>
        <fieldset><legend>How broken in do you want your glove?</legend>
          <label class="break-in-choice"><input type="radio" name="break-in-level" value="Firm (40%)"><span><strong>Firm (40%)</strong><small>Maintains stiffness and structure.</small></span></label>
          <label class="break-in-choice"><input type="radio" name="break-in-level" value="Medium (65%)" checked><span><strong>Medium (65%) <em>Recommended</em></strong><small>Balanced feel, some break-in remaining.</small></span></label>
          <label class="break-in-choice"><input type="radio" name="break-in-level" value="Game Ready (90%)"><span><strong>Game Ready (90%)</strong><small>Softest feel, easiest closure.</small></span></label>
        </fieldset><fieldset><legend>How do you wear your glove?</legend>
          <label class="break-in-choice"><input type="radio" name="glove-wearing-style" value="Traditional" checked><span><strong>Traditional</strong><small>One finger in each stall.</small></span></label>
          <label class="break-in-choice"><input type="radio" name="glove-wearing-style" value="Two in the Pinky (TIP)"><span><strong>Two in the Pinky (TIP)</strong><small>Two fingers in the pinky stall.</small></span></label>
        </fieldset><p class="break-in-disclaimer">Break-in percentages are approximate. Your glove's final feel develops with use.</p></section>
      ${purchaseStatus ? `<p class="purchase-status${commerceError ? ' purchase-status-error' : ''}">${purchaseStatus}</p>` : ''}
      <button class="add-button" data-add="${product.id}" ${unavailable ? 'disabled' : ''}>${buttonLabel} <span data-add-price>${money(purchasePrice(product, breakInService, false), product.currencyCode)}</span></button>
      <div class="purchase-trust" aria-label="Purchase information"><p><a href="/shipping" data-link>Processes in 1–3 business days</a> <span aria-hidden="true">·</span> <a href="/returns" data-link>30-day returns</a> <span aria-hidden="true">·</span> <a href="/warranty" data-link>1-year limited warranty</a> <span aria-hidden="true">·</span> <a href="/care" data-link>Care</a></p><p data-service-delay hidden>Break-In Service selected <span aria-hidden="true">·</span> adds 2–5 business days.</p></div>
      ${productAccordions(product)}
      <details><summary>Break-in &amp; care <span class="accordion-indicator" aria-hidden="true"></span></summary><p>${escapeHtml(careIntro)}</p><div class="pdp-policy-links"><a href="/break-in" data-link>Break-In Guide</a><a href="/care" data-link>Glove Care</a></div></details>
      <details><summary>Shipping & returns <span class="accordion-indicator" aria-hidden="true"></span></summary><p>Free U.S. standard shipping. International shipping available to Canada, Australia, New Zealand, Japan, South Korea, the Philippines, Mexico, Brazil, and Austria. International rates are calculated at checkout. In-stock orders process in 1–3 business days; Break-In Service adds 2–5 business days. U.S. standard delivery is typically 3–7 business days after shipment. Eligible returns are accepted within 30 days of delivery. Prepaid return labels are provided for eligible U.S. returns.</p><div class="pdp-policy-links"><a href="/shipping" data-link>Shipping Policy</a><a href="/returns" data-link>Returns &amp; Refunds Policy</a></div></details>
      <details><summary>Warranty <span class="accordion-indicator" aria-hidden="true"></span></summary><p>${escapeHtml(warrantyParagraphs[0])}</p><div class="pdp-policy-links"><a href="/warranty" data-link>Full Warranty</a></div></details>
    </aside></div><div class="mobile-purchase" data-sticky-purchase hidden style="--sticky-accent:${escapeHtml(stickyPurchaseAccent(product))}"><span class="mobile-purchase-price" data-sticky-price aria-label="Selected price">${commerceLoading ? 'Checking price…' : commerceError ? 'Price unavailable' : money(product.price, product.currencyCode)}</span><button type="button" data-sticky-add aria-label="${escapeHtml(buttonLabel)} ${escapeHtml(product.name)}" ${unavailable ? 'disabled' : ''}>${escapeHtml(buttonLabel)}</button></div>${productReviewsSection(product)}${otherGloves.length ? `<section class="other-gloves" aria-labelledby="other-gloves-heading"><h2 id="other-gloves-heading">OTHER GLOVES</h2><div class="other-gloves-grid">${otherGloves.map(gloveLinkCard).join('')}</div></section>` : ''}</main>`;
}

function gloveLinkCard(product) {
  const role = product.line === 'full-size' ? product.specs.find(([label]) => label === 'Position')[1] : product.descriptor;
  return `<a class="other-glove-card" href="${productPath(product)}" data-link data-product="${escapeHtml(product.id)}">${gloveThumbnail(product, '', '(max-width: 760px) 92px, 120px', 'lazy')}<span class="other-glove-meta"><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(`${role} · ${product.tone}`)}</small>${product.line === 'full-size' ? `<small class="other-glove-status">${fullSizeCardStatus(product)}</small>` : ''}</span>${arrow()}</a>`;
}

function about() {
  return `<main><section class="about-hero"><h1>ABOUT<br><em>ANAWIN</em></h1><div class="about-image">${responsivePhoto('/images/cherry_pink.png', 'cherry_pink', [720, 1200, 1448], '100vw', 'Cherry-pink ANAWIN glove among flowers', 1448, 1086, 'eager')}</div></section>
    <section class="origin"><p class="eyebrow">Company</p><div><h2>OUR STORY</h2><p>ANAWIN started with two best friends and a shared love for baseball. We met in sixth grade and have been close ever since, spending countless hours playing catch, throwing sliders into the dirt, talking baseball, and competing over just about everything.</p><p>Baseball has always been part of our friendship, so building ANAWIN felt natural. We wanted to bring more energy and attention back to the game we grew up loving, and to make gloves that reflect how we grew up around it: competitive, creative, and authentic.</p><p><strong>We’re building ANAWIN from the ground up, and we’ve been documenting each and every step. We want you to be part of the journey and what comes next.</strong></p></div></section>
    <section class="founders founders-editorial" aria-labelledby="founders-heading">
      <div class="founders-heading"><p class="eyebrow">ANAWIN / Co-founders</p><h2 id="founders-heading"><em>FOUNDERS</em></h2></div>
      <div class="founders-layout">
        <article class="founder-profile" aria-labelledby="founder-ray">
          <div class="founder-portrait">${responsivePhoto('/images/ray_headshot.png', 'ray_headshot', [480, 960, 1778], '(max-width: 760px) min(300px, calc(100vw - 32px)), min(420px, calc((100vw - 80px) / 2))', 'Ray Lopez, co-founder of ANAWIN', 1778, 1812, 'lazy')}</div>
          <div class="founder-details"><p class="founder-role">CO-FOUNDER</p><h3 id="founder-ray">RAY LOPEZ</h3><div class="founder-bio"><p>Growing up with a father who played professional baseball, Ray developed a love for the game that eventually led him to start ANAWIN.</p><ul><li>Finance and Sports Business student at Arizona State University</li><li>Former Finance Intern with the Arizona Diamondbacks</li><li>Building ANAWIN alongside the baseball community, with their ideas helping shape each product</li></ul></div></div>
        </article>
        <article class="founder-profile" aria-labelledby="founder-anawin">
          <div class="founder-portrait">${responsivePhoto('/images/anawin_headshot-gray.png', 'anawin_headshot-gray', [480, 960, 1254], '(max-width: 760px) min(300px, calc(100vw - 32px)), min(420px, calc((100vw - 80px) / 2))', 'Anawin Pikulthong, co-founder of ANAWIN', 1254, 1254, 'lazy')}</div>
          <div class="founder-details"><p class="founder-role">CO-FOUNDER</p><h3 id="founder-anawin">ANAWIN PIKULTHONG</h3><div class="founder-bio"><p>With a background in competitive golf, Anawin brings a mix of athlete experience and a passion for equipment to building ANAWIN.</p><ul><li>Data Science student at Arizona State University</li><li>Former Marketing Analytics Intern at TaylorMade Golf</li><li>Former Division 1 Golfer at Arizona State University</li></ul></div></div>
        </article>
      </div>
    </section>
    <section class="philosophy" aria-labelledby="about-build-heading"><p class="eyebrow">ANAWIN / How we build</p><h2 id="about-build-heading">HOW WE<br>BUILD GLOVES</h2><div class="story-copy about-principles">
      <section><h3>Made for a purpose</h3><p>Every glove starts with how it will be used. Our 10.25-inch trainers are made to make defensive reps more demanding. Our Kip Series full-size gloves are built for specific positions: pitcher, infield, and outfield.</p></section>
      <section><h3>Clear about what goes into it</h3><p>Our trainers use U.S. steerhide, and the Kip Series uses Japanese Kip leather. Every product page lists the size, web, lining, and throwing hand, so you know exactly what you are getting.</p></section>
      <section><h3>Shaped by the community</h3><p>Colorways, patterns, and new models are tested with our Discord community before they are released. Your feedback helps decide what we make next.</p></section>
      <section><h3>Backed after you buy</h3><p>Our team can break in your glove before it ships. Eligible gloves can be returned within 30 days of delivery, including gloves we broke in, and every ANAWIN glove has a 1-year limited warranty against manufacturing defects.</p></section>
    </div></section>
    <section class="about-next" aria-label="Keep exploring"><a href="/shop" data-link>Shop gloves ${arrow()}</a><a href="/faq" data-link>Read the FAQ ${arrow()}</a><a href="/community" data-link>Join the community ${arrow()}</a></section></main>`;
}

const supportEmail = '<a href="mailto:support@anawinofficial.com">support@anawinofficial.com</a>';
const faqGroups = () => [
  ['Sizing & fit', [
    ['What size are the trainer gloves?', `<p>The BR16-TR, OB16-TR, and CL16-TR are all 10.25-inch defensive training gloves. They come in one size.</p>`],
    ['What sizes are the full-size gloves?', `<p>The Kip Series includes four Japanese Kip leather gloves${fullSizeProducts.every(product => product.comingSoon) ? ', all coming soon' : ''}:</p><ul>${fullSizeProducts.map(product => `<li><a href="${productPath(product)}" data-link>${escapeHtml(product.name)}</a>: ${escapeHtml(product.specs.find(([label]) => label === 'Size')[1])}, ${escapeHtml(product.specs.find(([label]) => label === 'Position')[1].toLowerCase())}</li>`).join('')}</ul>`],
    ['What is wrist fit?', `<p>Every glove ships with a regular wrist strap, about a 7–7.5 inch opening. If you have smaller or narrower hands, you can choose Tightened when you order, and our team will tighten the strap to about a 6.5–7 inch opening. Wrist fit is free.</p>`]
  ]],
  ['Throwing hand', [
    ['Which throwing hand should I choose?', `<p>Choose the hand you throw with. The glove is worn on your other hand. A right-hand throw glove is worn on the left hand, and a left-hand throw glove is worn on the right hand.</p>`],
    ['Do you make left-hand throw gloves?', `<p>The BR16-TR, OB16-TR, and CL16-TR trainers are right-hand throw only. In the Kip Series, the MI26-JP, BL50-JP, and OR17-JP come in right-hand and left-hand throw. The CM24-JP is right-hand throw only.</p>`]
  ]],
  ['Trainer gloves', [
    ['What is a trainer glove for?', `<p>A trainer glove is smaller than a game glove, so you have to field the ball cleanly and get it out quickly. Our 10.25-inch trainers are made for defensive work: cleaner transfers, more precise fielding mechanics, and better control.</p>`],
    ['Is a trainer the right glove for me?', `<p>If you want a glove for drills and focused defensive reps, yes. If you want a glove for a specific position, look at the full-size <a href="/shop" data-link>Kip Series</a>.</p>`]
  ]],
  ['Break-in', [
    ['What does the Break-In Service do?', `<p>${escapeHtml(breakInService.copy)}</p><p>For trainers, choose a break-in level (${escapeHtml(BREAK_IN_LEVELS.join(', '))}) and a wearing style (${escapeHtml(GLOVE_WEARING_STYLES.join(' or '))}). The price is shown on each product page.</p>`],
    ['Why does the full-size Full-Service Break-In cost more?', `<p>Because it does more than loosen the leather. Our trainer Break-In Service softens the glove so it is easier to close. The Full-Service Break-In is custom work: our team breaks in your glove and forms it around how you wear it and how you play.</p><p>When you order, you tell us:</p><ul><li>How you wear the glove, including where your fingers go and whether your index finger sits inside or outside</li><li>Where you want your thumb to meet when the glove closes</li><li>How you want the thumb, pinky, and fingers shaped</li><li>How firm you want it</li><li>Anything else, like a glove you are used to or how you like your pocket shaped</li></ul><p>We shape the glove to match your choices, so it arrives formed for you instead of just softened. Not sure about an option? Choose “Recommend for me” and we will decide for you.</p>`],
    ['Can I break in the glove myself?', `<p>Yes. Our <a href="/break-in" data-link>Break-In Guide</a> walks through the process step by step, and the <a href="/care" data-link>Glove Care</a> guide covers cleaning, drying, conditioning, and storage.</p>`]
  ]],
  ['Shipping', [
    ['Where do you ship?', `<p>We ship to the United States, Canada, Australia, New Zealand, Japan, South Korea, the Philippines, Mexico, Brazil, and Austria. U.S. standard shipping is free. International rates are calculated at checkout.</p>`],
    ['How long will my order take?', `<p>In-stock orders are processed within 1–3 business days. Break-In Service adds 2–5 business days to in-stock orders.${preorderGuidance() ? ` ${escapeHtml(preorderProcessingNote)}` : ''} U.S. standard shipping usually arrives 3–7 business days after the order ships. International delivery times vary, and available estimates are shown at checkout.</p><p>See the <a href="/shipping" data-link>Shipping Policy</a> for details.</p>`]
  ]],
  ...(preorderGuidance() ? [['Preorders', (preorderActive() ? preorderFaqItems : preorderPlacedOrderFaqItems).map(({ question, paragraphs }) => [question, paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join('')])
    .concat(preorderActive() ? [['How do I pay for a preorder?', `<p>${escapeHtml(PREORDER_PAYMENT_NOTE)}</p>`]] : [])]] : []),
  ['Returns & exchanges', [
    ['What is your return policy?', `<p>Eligible gloves can be returned within 30 days of delivery. They must be unused or only lightly tried on, free from game or practice use, and free from alterations or damage. Gloves that received our Break-In Service can still be returned if they meet these requirements.</p><p>To start a return, email ${supportEmail} with your order number and the reason for the return. Eligible U.S. returns get a prepaid return label. Approved refunds are issued within 3–5 business days after we receive and inspect the glove.</p><p>See the <a href="/returns" data-link>Returns &amp; Refunds Policy</a> for details.</p>`],
    ['Can I exchange my glove?', `<p>For exchange requests, contact the ANAWIN team at ${supportEmail}.</p><p>For returns, see the <a href="/returns" data-link>Returns &amp; Refunds Policy</a>.</p>`],
    ['My order arrived damaged or incorrect. What should I do?', `<p>Email ${supportEmail} as soon as possible with your order number so we can review it and make it right.</p>`]
  ]],
  ['Free product', [
    ['How can I get free ANAWIN product?', `<p>Free product opportunities are shared with our Discord community. <a href="${discordInviteUrl}" target="_blank" rel="noreferrer">Join the ANAWIN Discord</a> so you don’t miss them.</p>`]
  ]],
  ['Warranty', [
    ['What does the warranty cover?', `<p>${escapeHtml(warrantyParagraphs[0])} It does not cover normal wear, cosmetic changes from use, misuse, improper care, or damage from improper break-in methods.</p>`],
    ['How do I make a warranty claim?', `<p>Email ${supportEmail} with your order number, a description of the issue, and clear photos of the glove. See the <a href="/warranty" data-link>Warranty</a> page for details.</p>`]
  ]]
];

function faqPage() {
  return `<main class="policy-page faq-page"><h1>FAQ</h1><p class="faq-intro">Answers to common questions about sizing, throwing hand, break-in, shipping, returns, warranty, and free product. Still have a question? Email ${supportEmail}.</p>${faqGroups().map(([heading, items]) => `<section><h2>${escapeHtml(heading)}</h2>${items.map(([question, answer]) => `<div class="faq-item"><h3>${escapeHtml(question)}</h3>${answer}</div>`).join('')}</section>`).join('')}</main>`;
}

function shippingPolicy() {
  return `<main class="policy-page shipping-policy"><h1>Shipping Policy</h1>
    <p>We currently ship to the United States, Canada, Australia, New Zealand, Japan, South Korea, the Philippines, Mexico, Brazil, and Austria.</p>
    <section><h2>United States</h2><p>Standard Shipping — FREE</p></section>
    <section><h2>Canada, Australia, New Zealand, Japan, South Korea, the Philippines, Mexico, Brazil &amp; Austria</h2><p>International shipping rates and available services are calculated at checkout based on destination and shipping method.</p></section>
    <section><h2>Processing Times</h2><p>In-stock orders are processed within 1–3 business days.</p><p>Break-In Service adds 2–5 business days to in-stock orders.</p>${preorderGuidance() ? `<p>${escapeHtml(preorderProcessingNote)}</p>` : ''}<p>Business days exclude weekends and holidays.</p></section>
    ${preorderGuidance() ? `<section class="preorder-policy"><h2>${escapeHtml(preorderShippingSection.heading)}</h2>${(preorderActive() ? [...preorderShippingSection.paragraphs, PREORDER_PAYMENT_NOTE] : preorderShippingSection.placedOrderParagraphs).map(text => `<p>${escapeHtml(text)}</p>`).join('')}</section>` : ''}
    <section><h2>Delivery Estimates</h2><p>U.S. standard shipping is typically delivered in 3–7 business days after shipment.</p><p>International delivery times vary by destination and shipping service. Available transit estimates are shown at checkout.</p><p>Delivery estimates begin once the carrier has received the package and may vary due to carrier delays, weather, holidays, or other circumstances outside ANAWIN's control.</p></section>
    <section><h2>International Orders</h2><p>Applicable duties, taxes, and import charges are shown at checkout when available.</p></section>
    <section><h2>Tracking</h2><p>When available, tracking information will be provided after the order ships.</p></section>
    <section><h2>Incorrect or Damaged Orders</h2><p>If an order arrives damaged, defective, or incorrect, email <a href="mailto:support@anawinofficial.com">support@anawinofficial.com</a> as soon as possible so the issue can be reviewed and resolved.</p></section>
  </main>`;
}

function returnsPolicy() {
  return `<main class="policy-page"><h1>Returns &amp; Refunds Policy</h1>
    <section><h2>30-Day Returns</h2><p>Eligible items may be returned within 30 days of delivery.</p><p>To qualify for a return, the glove must be:</p><ul><li>unused or only lightly tried on</li><li>free from game or practice use</li><li>free from alterations or customer-caused damage</li></ul><p>Original packaging should be included when reasonably possible.</p></section>
    <section><h2>Start a Return</h2><p>To request a return, email <a href="mailto:support@anawinofficial.com">support@anawinofficial.com</a> with your order number and the reason for the return.</p></section>
    <section><h2>Break-In Service</h2><p>Gloves that receive ANAWIN Break-In Service remain eligible for return, provided they otherwise meet the return requirements above.</p></section>
    <section><h2>Return Shipping</h2><p>For eligible U.S. returns, ANAWIN will provide a prepaid return shipping label.</p></section>
    <section><h2>Original Shipping Charges</h2><p>Original shipping charges are non-refundable, except when the order was defective, damaged, or incorrect.</p></section>
    <section><h2>Non-Returnable Items</h2><p>There are currently no product categories designated as non-returnable.</p></section>
    <section><h2>Refunds</h2><p>After a returned item is received and inspected, approved refunds will be issued within 3–5 business days.</p><p>The time it takes for the refund to appear in the customer's account after issuance may depend on the bank or payment provider.</p></section>
  </main>`;
}

function warrantyPolicy() {
  return `<main class="policy-page"><h1>Warranty</h1><section><h2>1-Year Limited Warranty</h2>${policyParagraphs(warrantyParagraphs)}</section><section><h2>Make a Warranty Claim</h2><p>Email <a href="mailto:support@anawinofficial.com">support@anawinofficial.com</a> with your order number, a description of the issue, and clear photos of the glove.</p></section></main>`;
}

function carePolicy() {
  return `<main class="policy-page"><h1>Care</h1><section><h2>Glove Care</h2><p>${escapeHtml(careIntro)}</p></section>${carePageContent()}</main>`;
}

function breakInPolicy() {
  return `<main class="policy-page"><h1>Breaking In Your Glove</h1><section><p>${escapeHtml(breakInIntro)}</p></section>${breakInPageContent()}</main>`;
}

const notFound = () => `<main class="not-found"><p class="eyebrow">Error / 404</p><h1>PAGE NOT<br><em>FOUND.</em></h1><p class="not-found-copy">This page doesn’t exist or has moved. Our gloves are right here:</p><section class="not-found-gloves" aria-labelledby="not-found-gloves-heading"><h2 id="not-found-gloves-heading" class="visually-hidden">ANAWIN gloves</h2><div class="other-gloves-grid">${products.map(gloveLinkCard).join('')}</div></section><a href="/" data-link>Return home ${arrow()}</a></main>`;

// Every view starts with its <main>; give it the skip link's target.
const withMainTarget = markup => markup.replace(/^<main\b/, '<main id="main-content" tabindex="-1"');

function route(pathname) {
  return withMainTarget(routeView(pathname));
}

function routeView(pathname) {
  const path = normalizePath(pathname);
  if (!routeMetadata(path)) return notFound();
  if (path === '/') return home();
  if (path === '/shop') return shop();
  if (path === '/about') return about();
  if (path === '/community') return communityPage();
  if (path === '/faq') return faqPage();
  if (path === '/shipping') return shippingPolicy();
  if (path === '/returns') return returnsPolicy();
  if (path === '/warranty') return warrantyPolicy();
  if (path === '/care') return carePolicy();
  if (path === '/break-in') return breakInPolicy();
  const product = [...products, ...fullSizeProducts].find(item => productPath(item) === path);
  if (product) return productPage(product);
  return notFound();
}

  return { header, commerceNotice, footer, route, notFound, productCardRatingMarkup, productReviewsSection };
}

// Enhance the rendered footer; without JavaScript all destinations stay visible.
export function installFooterAccordion(footer, { windowRef = window, documentRef = document } = {}) {
  if (!footer) return () => {};
  const media = windowRef.matchMedia('(max-width: 760px)');
  const groups = [...footer.querySelectorAll('.footer-group')].map(group => ({
    trigger: group.querySelector('.footer-toggle'),
    panel: group.querySelector('.footer-panel'),
  }));
  function setExpanded({ trigger, panel }, expanded) {
    if (!expanded && panel.contains(documentRef.activeElement)) trigger.focus({ preventScroll: true });
    trigger.setAttribute('aria-expanded', String(expanded));
    panel.inert = media.matches && !expanded;
    if (panel.inert) panel.setAttribute('aria-hidden', 'true');
    else panel.removeAttribute('aria-hidden');
    panel.classList.toggle('is-expanded', expanded);
  }
  function syncLayout() {
    if (media.matches) footer.classList.add('footer-mobile');
    // Move focus before CSS hides the control when leaving the mobile layout.
    if (!media.matches) {
      for (const { trigger, panel } of groups) {
        panel.inert = false;
        if (documentRef.activeElement === trigger) panel.querySelector('a')?.focus({ preventScroll: true });
      }
    }
    for (const group of groups) setExpanded(group, !media.matches);
    footer.classList.toggle('footer-mobile', media.matches);
  }
  const handlers = groups.map(group => {
    const toggle = () => {
      if (!media.matches) return;
      const expand = group.trigger.getAttribute('aria-expanded') !== 'true';
      for (const candidate of groups) setExpanded(candidate, candidate === group && expand);
    };
    group.trigger.addEventListener('click', toggle);
    return toggle;
  });
  syncLayout();
  footer.classList.add('has-footer-accordion');
  media.addEventListener('change', syncLayout);
  return () => {
    media.removeEventListener('change', syncLayout);
    groups.forEach(({ trigger }, index) => trigger.removeEventListener('click', handlers[index]));
  };
}
