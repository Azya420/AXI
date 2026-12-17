import test from 'node:test';
import assert from 'node:assert/strict';
import { getPrice, getItemSubtotal, PRICING_VERSION, SHIPPING_AMOUNT } from '../pricing.mjs';
import { handleCheckout } from '../api/checkout.mjs';

const config = { stripeKey: 'not-a-real-key', siteOrigin: 'https://axi3d.pl', allowedOrigins: ['https://axi3d.pl'] };
const order = { pricingVersion: PRICING_VERSION, termsAccepted: true,
  orderId: '081d9e64-638e-4a29-882e-39f5212cf96b', email: 'test@example.com',
  customerName: 'Jan Kowalski', deliveryDestination: 'GLI01 — Rynek 1, Gliwice',
  deliveryMethod: 'locker',
  items: [20, 61, 101, 151, 201].map(size => ({ size, amount: 1, quantity: 100, discount: 99 })) };
const request = body => new Request('https://api.example/checkout-session', {
  method: 'POST', headers: { Origin: config.siteOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});

test('all 231 integer sizes use the correct price on both sides of each project threshold', () => {
  for (const [min, max, single, pair, three, five, ten] of [
    [20, 60, 11800, 10600, 7800, 7000, 6600],
    [61, 100, 15100, 13900, 12600, 11800, 11400],
    [101, 150, 21000, 19800, 18000, 17200, 16800],
    [151, 200, 26900, 25700, 23400, 22600, 22200],
    [201, 250, 33600, 32400, 29400, 28600, 28200]
  ]) {
    for (let size = min; size <= max; size++) {
      assert.equal(getPrice(size).regularAmount, single);
      for (let count = 1; count <= 20; count++) {
        const amount = count >= 10 ? ten : count >= 5 ? five : count >= 3 ? three : count === 2 ? pair : single;
        assert.equal(getPrice(size, count).amount, amount, count + ' designs at ' + size + ' mm');
      }
    }
  }
  for (const size of [19, 251, 60.5, NaN, Infinity, '61', null]) assert.equal(getPrice(size), null);
});

test('two different projects use the dedicated prices in Stripe', async () => {
  const pairOrder = { ...order, items: [{ size: 32 }, { size: 120 }] };
  const response = await handleCheckout(request(pairOrder), config, async (url, options) => {
    assert.equal(options.body.get('line_items[0][price_data][unit_amount]'), '10600');
    assert.equal(options.body.get('line_items[1][price_data][unit_amount]'), '19800');
    assert.match(options.body.get('line_items[0][price_data][product_data][name]'), /cena za 2 projekty/);
    return Response.json({ url: 'https://checkout.stripe.com/c/pay/cs_live_Pair123', currency: 'pln',
      amount_subtotal: 30400, amount_total: 32049, total_details: { amount_discount: 0, amount_shipping: SHIPPING_AMOUNT } });
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.subtotal, 30400);
  assert.equal(data.bulkDiscount, 2400);
  assert.equal(data.bulkPricing, false);
});

test('every additional identical print uses the requested size-bracket price', () => {
  for (const [size, additional] of [[20, 1000], [61, 2000], [101, 4000], [151, 8000], [201, 15000]]) {
    assert.equal(getPrice(size).additionalCopyAmount, additional);
    assert.equal(getItemSubtotal(size, 3), getPrice(size).amount + 2 * additional);
  }
  assert.equal(getItemSubtotal(32, 1000), 1010800);
  for (const copies of [0, 1.5, '2', Number.MAX_SAFE_INTEGER + 1]) assert.equal(getItemSubtotal(32, copies), null);
});

test('all five 5+ line items plus shipping total 888,49 zł in Stripe', async () => {
  let calls = 0;
  const response = await handleCheckout(request(order), config, async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(options.method, 'POST');
    for (const [i, amount] of ['7000', '11800', '17200', '22600', '28600'].entries()) {
      assert.equal(options.body.get('line_items[' + i + '][price_data][unit_amount]'), amount);
      assert.equal(options.body.get('line_items[' + i + '][quantity]'), '1');
    }
    assert.equal(options.body.get('metadata[automatic_discount_percent]'), '0');
    assert.equal(options.body.get('metadata[regular_subtotal]'), '108400');
    assert.equal(options.body.get('metadata[pricing_version]'), PRICING_VERSION);
    assert.equal(options.body.get('metadata[shipping_amount]'), '1649');
    assert.equal(options.body.get('metadata[bulk_pricing_applied]'), 'true');
    assert.ok(![...options.body.keys()].some(key => key.startsWith('discounts[')));
    return Response.json({ url: 'https://checkout.stripe.com/c/pay/cs_live_Fixture123', currency: 'pln',
      amount_subtotal: 87200, amount_total: 88849, total_details: { amount_discount: 0, amount_shipping: SHIPPING_AMOUNT } });
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  const data = await response.json();
  assert.equal(data.total, 88849);
  assert.equal(data.shippingAmount, SHIPPING_AMOUNT);
  assert.equal(data.deliveryMethod, 'locker');
  assert.equal(data.regularSubtotal, 108400);
  assert.equal(data.saleSubtotal, 108400);
  assert.equal(data.automaticDiscount, 0);
  assert.equal(data.bulkDiscount, 21200);
  assert.equal(data.bulkPricing, true);
  assert.equal(data.discount, 0);
});

test('an old or missing pricing version blocks payment before contacting Stripe', async () => {
  for (const pricingVersion of [undefined, null, '', '2026-08-30', 1]) {
    let calls = 0;
    const response = await handleCheckout(request({ ...order, pricingVersion }), config, async () => { calls++; });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'pricing_changed');
    assert.equal(calls, 0);
  }
});
