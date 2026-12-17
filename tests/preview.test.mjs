import test from 'node:test';
import assert from 'node:assert/strict';
import { isTestKey, previewResponse, renderPreviewHtml } from '../api/preview.mjs';
import { handleCheckout, stripeParameters } from '../api/checkout.mjs';

import { PRICING_VERSION } from '../pricing.mjs';

const config = { stripeKey: 'rk_test_fixture', siteOrigin: 'https://axi3d.pl' };
const previewAssetVersion = process.env.RENDER_GIT_COMMIT
  ? process.env.RENDER_GIT_COMMIT.slice(0, 12)
  : '20261209-gallery-preview-v1';
const previewAsset = filename => `/preview/assets/${filename}?v=${previewAssetVersion}`;
test('preview assets require a test key and never expose arbitrary repository files', async () => {
  assert.ok(isTestKey('sk_test_fixture'));
  for (const stripeKey of [undefined, '', 'pk_test_fixture', 'rk_live_fixture', 'sk_live_fixture']) {
    assert.ok(!isTestKey(stripeKey));
    for (const path of ['/preview/', '/preview/order-form.mjs', '/preview/checkout-config.js']) {
      assert.equal((await previewResponse(path, 'GET', { ...config, stripeKey })).status, 404);
    }
  }
  for (const path of ['/preview/.env', '/preview/api/server.mjs', '/preview/../api/checkout.mjs', '/preview/constructor']) {
    assert.equal((await previewResponse(path, 'GET', config)).status, 404);
  }
  assert.equal((await previewResponse('/preview/', 'POST', config)).status, 405);
});
test('preview renders the actual form, preserves navigation, loads branch images and excludes analytics', async () => {
  const response = await previewResponse('/preview/', 'GET', config);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const html = await response.text();
  assert.doesNotMatch(html, /PODGLĄD TESTOWY/);
  assert.match(html, /id="add-figurine-btn"/);
  assert.match(html, /class="photo-upload-button" for="photos">Dodaj zdjęcie<\/label>/);
  assert.match(html, /<body id="top">/);
  assert.match(html, /<a class="logo" href="#top" aria-label="AXI — przejdź na górę strony">/);
  assert.ok(!html.includes('id="figurine-sale"'));
  assert.ok(!html.includes('Na wszystkie figurki. Rabat naliczamy automatycznie.'));
  assert.match(html, /id="promo-spotlight"/);
  assert.match(html, /Im więcej figurek, tym taniej/);
  assert.match(html, /id="promo-pair-price"/);
  assert.match(html, /id="promo-bulk-price"/);
  assert.match(html, /class="journey-price-sticker"/);
  assert.match(html, /\.journey-source \.journey-media img\{\s*object-fit:contain;/);
  assert.match(html, /id="journey-min-price">66 zł/);
  assert.match(html, /10\+ projektów/);
  assert.doesNotMatch(html, /id="promo-countdown"/);
  assert.match(html, /Rabat ilościowy/);
  assert.match(html, /id="discount-step-price-5">od 70 zł/);
  assert.match(html, /id="discount-step-price-10">od 66 zł/);
  assert.ok(html.indexOf('id="promo-spotlight"') < html.indexOf('<form id="commission-form"'));
  assert.ok(!html.includes('id="shipping-cost-label"'));
  assert.ok(!html.includes('preview-send-basin'));
  assert.ok(html.includes(`src="${previewAsset('logo%20white.png')}"`));
  assert.ok(html.includes(`data-alt-full="${previewAsset('DUCHZDJFIG.png')}"`));
  assert.ok(html.includes(`data-alt-full="${previewAsset('KAMIENNYWOJOWNIKZDJFIG.png')}"`));
  assert.ok(html.includes(`data-alt-full="${previewAsset('PTAKZDJFIG.png')}"`));
  assert.ok(html.includes(`data-ref="${previewAsset('ANIOLZDJKLIENTA.avif')}"`));
  assert.ok(html.includes(`data-alt-full="${previewAsset('ANIOLZDJFIG.png')}"`));
  assert.match(html, /<h3>Anioł<\/h3>/);
  assert.match(html, /var lbImg = document\.getElementById\('lightbox-img'\);[\s\S]*var lbPhotoTimer = null;/);
  assert.match(html, /var lbPhotoRequestId = 0;/);
  assert.match(html, /function loadLightboxPhoto\(src, requestId\)[\s\S]*lbImg\.getAttribute\('src'\) !== src/);
  assert.match(html, /function openLightbox\(card\)[\s\S]*lbImg\.classList\.add\('is-switching'\);[\s\S]*lbImg\.removeAttribute\('src'\);/);
  assert.match(html, /function closeLightbox\(\)[\s\S]*lbPhotoRequestId \+= 1;[\s\S]*lbImg\.removeAttribute\('src'\);/);
  assert.match(html, /\.lightbox-media img\{ width:100%; height:100%; object-fit:contain; display:block; \}/);
  assert.match(html, /\.lightbox-photo-nav svg\{[\s\S]*stroke-linecap:round;/);
  assert.match(html, /id="lightbox-photo-next"[\s\S]*<path d="M9 18l6-6-6-6"><\/path>/);
  assert.doesNotMatch(html, /scale\(\.985\)/);
  assert.match(html, /href="#zamow"/);
  assert.ok(!html.includes('data-field="sale-badge"'));
  assert.match(html, /Paczkomat InPost \(16,49 zł\)/);
  assert.match(html, /Na adres \(19,49 zł\)/);
  assert.match(html, /src="order-form\.mjs\?v=[A-Za-z0-9-]+"/);
  assert.ok(!html.includes('var GA_ID'));
  assert.ok(!html.includes('googletagmanager.com'));
  assert.ok(!html.includes('tracking.js'));
  assert.ok(!html.includes('connect.facebook.net'));
  assert.ok(!html.includes('1665983241581980'));
  assert.ok(!html.includes(config.stripeKey));
  assert.match(await (await previewResponse('/preview/checkout-config.js', 'GET', config)).text(), /AXI_PREVIEW_MODE = true/);
  assert.equal(await (await previewResponse('/preview/order-form.mjs', 'HEAD', config)).text(), '');
  assert.equal((await previewResponse('/preview', 'GET', config)).headers.get('Location'), '/preview/');
});
test('preview does not rewrite remote references or empty image placeholders', () => {
  const html = renderPreviewHtml('<html><head></head><body><img src=""><img src="https://cdn.example/photo.png"><a href="regulamin.html">Regulamin</a></body></html>', config.siteOrigin);
  assert.match(html, /src=""/);
  assert.match(html, /src="https:\/\/cdn.example\/photo.png"/);
  assert.match(html, /href="https:\/\/axi3d.pl\/regulamin.html"/);
});
test('preview serves only whitelisted image assets from the gallery branch', async () => {
  const html = renderPreviewHtml('<img src="logo%20white.png" data-alt-full="DUCHZDJFIG.png" data-ref="DUCHMIN.png,PTAKMIN.png">', config.siteOrigin);
  assert.ok(html.includes(`src="${previewAsset('logo%20white.png')}"`));
  assert.ok(html.includes(`data-alt-full="${previewAsset('DUCHZDJFIG.png')}"`));
  assert.ok(html.includes(`data-ref="${previewAsset('DUCHMIN.png')},${previewAsset('PTAKMIN.png')}"`));
  const image = await previewResponse('/preview/assets/logo%20white.png', 'GET', config);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('Content-Type'), 'image/png');
  assert.ok((await image.arrayBuffer()).byteLength > 100);
  const avif = await previewResponse('/preview/assets/ANIOLZDJKLIENTA.avif', 'GET', config);
  assert.equal(avif.status, 200);
  assert.equal(avif.headers.get('Content-Type'), 'image/avif');
  assert.ok((await avif.arrayBuffer()).byteLength > 100);
  assert.equal((await previewResponse('/preview/assets/api%2Fserver.mjs', 'GET', config)).status, 404);
});
test('preview checkout returns to preview and rejects any non-test Stripe session', async () => {
  const order = { pricingVersion: PRICING_VERSION, termsAccepted: true, orderId: '3b6ad9b4-1c7d-42e2-b05d-3475a78c4d1e', email: 'test@example.com', customerName: 'Jan Kowalski', deliveryDestination: 'GLI01 — Rynek 1, Gliwice', deliveryMethod: 'locker', items: [{ size: 32 }] };
  const origin = 'https://axi-checkout.onrender.com';
  const params = stripeParameters(order, origin, true);
  assert.equal(params.get('success_url'), origin + '/preview/success');
  assert.equal(params.get('cancel_url'), origin + '/preview/#zamow');
  assert.equal(params.get('metadata[preview]'), 'true');
  const request = () => new Request(origin + '/preview/checkout-session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(order) });
  const previewConfig = { ...config, preview: true, siteOrigin: origin, allowedOrigins: [origin] };
  for (const livemode of [true, undefined, false]) {
    const response = await handleCheckout(request(), previewConfig, async () => Response.json({ livemode, url: 'https://checkout.stripe.com/c/pay/cs_test_preview', amount_subtotal: 11800, amount_total: 13449, currency: 'pln', total_details: { amount_discount: 0, amount_shipping: 1649 } }));
    assert.equal(response.status, livemode === false ? 200 : 502);
  }
});

