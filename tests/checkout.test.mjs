import test from 'node:test';
import assert from 'node:assert/strict';
import { handleCheckout, validateOrder, stripeParameters } from '../api/checkout.mjs';
import { getPrice, getItemSubtotal, PRICING_VERSION, SHIPPING_AMOUNT } from '../pricing.mjs';

const id = '081d9e64-638e-4a29-882e-39f5212cf96b';
const order = { pricingVersion: PRICING_VERSION, termsAccepted: true, orderId: id, email: 'test@example.com', customerName: 'Jan Kowalski', deliveryDestination: 'GLI01 — Rynek 1, Gliwice', deliveryMethod: 'locker', items: [{ size: 32 }, { size: 80 }, { size: 120 }] };
const config = { stripeKey: 'test-only-not-a-real-key', siteOrigin: 'https://axi3d.pl', allowedOrigins: ['https://axi3d.pl'] };
const request = (body = order, headers = {}) => new Request('https://example.com/checkout-session', { method: 'POST', headers: { Origin: 'https://axi3d.pl', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('three figurines use quantity prices plus one 16,49 zł shipping rate', () => {
  const params = stripeParameters(validateOrder(order), config.siteOrigin);
  assert.equal(params.get('line_items[0][price_data][unit_amount]'), '7800');
  assert.equal(params.get('line_items[1][price_data][unit_amount]'), '12600');
  assert.equal(params.get('line_items[2][price_data][unit_amount]'), '18000');
  assert.equal(params.get('line_items[2][quantity]'), '1');
  assert.equal(params.get('line_items[2][price_data][currency]'), 'pln');
  assert.equal(params.get('payment_intent_data[metadata][order_id]'), id);
  assert.equal(params.get('client_reference_id'), id);
  assert.equal(params.get('metadata[bulk_pricing_applied]'), 'true');
  assert.equal(params.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '1649');
  assert.equal(params.get('shipping_options[0][shipping_rate_data][fixed_amount][currency]'), 'pln');
  assert.equal(params.get('shipping_options[0][shipping_rate_data][display_name]'), 'Paczkomat InPost');
  assert.equal(params.get('metadata[shipping_method]'), 'locker');
  const address = stripeParameters(validateOrder({ ...order, deliveryMethod: 'address' }), config.siteOrigin);
  assert.equal(address.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '1949');
  assert.equal(address.get('shipping_options[0][shipping_rate_data][display_name]'), 'Dostawa na adres');
});
test('checkout keeps code entry on the website while preserving shipping and tax rules', () => {
  const params = stripeParameters(validateOrder(order), config.siteOrigin);
  assert.equal(params.get('automatic_tax[enabled]'), 'false');
  assert.equal(params.get('allow_promotion_codes'), 'false');
  assert.ok(![...params.keys()].some(key => key.startsWith('discounts[')), 'customer-entered codes must not conflict with an automatic discount');
  assert.equal(params.get('invoice_creation[enabled]'), 'false');
  assert.equal(params.get('billing_address_collection'), 'auto');
  assert.equal(params.get('customer_creation'), 'if_required');
  assert.equal(params.get('mode'), 'payment');
  assert.equal(params.get('payment_method_collection'), null, 'subscription-only setting must be omitted for one-time payments');
  assert.ok(![...params.keys()].some(key => /tax_rates|payment_method_types/.test(key)));
});
test('client prices, quantities and redirect URLs cannot override server values', () => {
  const validated = validateOrder({ ...order, success_url: 'https://attacker.example', items: [{ size: 250, amount: 1, quantity: -8 }] });
  const params = stripeParameters(validated, config.siteOrigin);
  assert.equal(params.get('line_items[0][price_data][unit_amount]'), '33600');
  assert.equal(params.get('line_items[0][quantity]'), '1');
  assert.equal(params.get('success_url'), 'https://axi3d.pl/dziekujemy.html?session_id={CHECKOUT_SESSION_ID}');
});
test('multiple figures in the same bracket remain separate paid items', () => {
  const params = stripeParameters(validateOrder({ ...order, items: [{ size: 32 }, { size: 42 }] }), config.siteOrigin);
  assert.equal(params.get('line_items[0][price_data][unit_amount]'), '10600');
  assert.equal(params.get('line_items[1][price_data][unit_amount]'), '10600');
});
test('one design with three identical prints charges the first figurine plus two cheap copies', () => {
  const params = stripeParameters(validateOrder({ ...order, items: [{ size: 32, copies: 3 }] }), config.siteOrigin);
  assert.equal(params.get('line_items[0][price_data][unit_amount]'), '11800');
  assert.equal(params.get('line_items[0][quantity]'), '1');
  assert.equal(params.get('line_items[1][price_data][unit_amount]'), '1000');
  assert.equal(params.get('line_items[1][quantity]'), '2');
  assert.match(params.get('line_items[1][price_data][product_data][name]'), /Dodatkowy identyczny wydruk/);
  assert.equal(params.get('metadata[figurine_count]'), '3');
  assert.equal(params.get('metadata[design_count]'), '1');
  assert.equal(params.get('metadata[bulk_pricing_applied]'), 'false');
});
test('reject empty, oversized, fractional, string, out-of-range orders', () => {
  for (const items of [[], Array(21).fill({ size: 32 }), [{ size: 19 }], [{ size: 251 }], [{ size: 32.4 }], [{ size: '32' }], [null]]) {
    assert.throws(() => validateOrder({ ...order, items }));
  }
  assert.equal(validateOrder({ ...order, items: [{ size: 32, copies: 1000 }] }).items[0].copies, 1000);
  for (const copies of [0, 1.5, '2', -1, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => validateOrder({ ...order, items: [{ size: 32, copies }] }));
  assert.throws(() => validateOrder({ ...order, email: 'invalid' }));
  assert.throws(() => validateOrder({ ...order, orderId: 'invalid' }));
  for (const deliveryMethod of [undefined, '', 'courier', 1]) assert.throws(() => validateOrder({ ...order, deliveryMethod }));
  for (let size = 20; size <= 250; size++) assert.ok(getPrice(size), `missing price: ${size}`);
  for (const size of [20, 60, 70, 100, 110, 150, 160, 200, 210, 250]) assert.ok(getPrice(size));
});
test('advanced settings are validated and stored in Stripe metadata', () => {
  const customized = validateOrder({ ...order, items: [
    { size: 32, baseMode: 'custom', baseStyle: 'decorated', baseDiameter: 36.5, baseHeight: 4, charactersPerBase: 3, measurementPoint: 'eyes' },
    { size: 80, baseMode: 'none', measurementPoint: 'highest' }
  ] });
  const params = stripeParameters(customized, config.siteOrigin);
  assert.deepEqual(JSON.parse(params.get('metadata[order_item_1]')), {
    size: 32, copies: 1, description: '', baseMode: 'custom', baseStyle: 'decorated', baseDiameter: 36.5, baseHeight: 4, charactersPerBase: 3, measurementPoint: 'eyes'
  });
  assert.deepEqual(JSON.parse(params.get('metadata[order_item_2]')), {
    size: 80, copies: 1, description: '', baseMode: 'none', baseDiameter: null, baseHeight: null, charactersPerBase: null, measurementPoint: 'highest'
  });
  assert.deepEqual(validateOrder({ ...order, items: [{ size: 32 }] }).items[0], {
    size: 32, copies: 1, description: '', baseMode: 'standard', baseDiameter: null, baseHeight: null, charactersPerBase: 1, measurementPoint: 'head'
  });
  const whole = { size: 32, measurementPoint: 'withBase' };
  const custom = { ...whole, baseMode: 'custom', baseDiameter: 30, baseHeight: 4 };
  assert.deepEqual(validateOrder({ ...order, items: [whole, custom] }).items.map(item => item.measurementPoint), ['withBase', 'withBase']);
  for (const item of [
    { ...whole, baseMode: 'none' },
    { size: 32, baseMode: 'none', baseStyle: 'basic' },
    { size: 32, baseStyle: 'unknown' },
    ...[0, -1, 1.5, null, '2'].map(charactersPerBase => ({ ...whole, charactersPerBase })),
    { ...custom, baseHeight: 32 },
    { size: 32, baseMode: 'custom', baseDiameter: 30, measurementPoint: 'head' },
    { size: 32, baseMode: 'custom', baseDiameter: 0, baseHeight: 3, measurementPoint: 'head' },
    { size: 32, baseMode: 'custom', baseDiameter: 30, baseHeight: 101, measurementPoint: 'head' },
    { size: 32, baseMode: 'invalid', measurementPoint: 'head' },
    { size: 32, baseMode: 'standard', measurementPoint: 'feet' }
  ]) assert.throws(() => validateOrder({ ...order, items: [item] }));
});
test('retries use stable idempotency and changed orders use a different key', async () => {
  const keys = [];
  const stripe = async (url, options) => {
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(options.headers.Authorization, 'Bearer ' + config.stripeKey);
    assert.equal(options.body.get('allow_promotion_codes'), 'false');
    keys.push(options.headers['Idempotency-Key']);
    const subtotal = [...options.body.entries()].filter(([key]) => key.endsWith('[unit_amount]')).reduce((sum, [, value]) => sum + Number(value), 0);
    return Response.json({ url: 'https://checkout.stripe.com/c/pay/test-session', amount_subtotal: subtotal, amount_total: subtotal + SHIPPING_AMOUNT, currency: 'pln', total_details: { amount_discount: 0, amount_shipping: SHIPPING_AMOUNT } });
  };
  for (const body of [order, order, { ...order, items: [{ size: 250 }] }]) {
    const response = await handleCheckout(request(body), config, stripe);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), config.siteOrigin);
    const result = await response.json();
    assert.equal(result.url, 'https://checkout.stripe.com/c/pay/test-session');
    assert.equal(result.checkoutVersion, 5);
    assert.equal(result.deliveryMethod, body.deliveryMethod);
    assert.equal(result.discount, 0);
    assert.equal(result.shippingAmount, SHIPPING_AMOUNT);
    assert.equal(result.total, body.items.reduce((sum, item) => sum + getItemSubtotal(item.size, item.copies ?? 1, body.items.length), 0) + SHIPPING_AMOUNT);
  }
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
});
test('verified Stripe payment returns actual paid value and safe GA4 item data', async () => {
  const sessionId = 'cs_live_AnalyticsFixture123';
  const stripe = async (url, options) => {
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions/' + sessionId + '?expand[]=line_items');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer ' + config.stripeKey);
    return Response.json({
      id: sessionId,
      payment_status: 'paid',
      client_reference_id: id,
      amount_total: 54000,
      currency: 'pln',
      line_items: { data: [
        { description: 'Figurka 1 — 32 mm', amount_total: 18000, quantity: 1 },
        { description: 'Figurka 2 — 120 mm', amount_total: 36000, quantity: 2 }
      ] }
    });
  };
  const response = await handleCheckout(request({ action: 'verify_payment', sessionId }), config, stripe);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    paid: true,
    transactionId: sessionId,
    orderId: id,
    value: 540,
    currency: 'PLN',
    items: [
      { item_id: 'axi-figurine-1', item_name: 'Figurka 1 — 32 mm', price: 180, quantity: 1 },
      { item_id: 'axi-figurine-2', item_name: 'Figurka 2 — 120 mm', price: 180, quantity: 2 }
    ]
  });
});
test('payment verification rejects test sessions on the live endpoint', async () => {
  const never = () => { throw new Error('Unexpected Stripe request'); };
  const response = await handleCheckout(request({ action: 'verify_payment', sessionId: 'cs_test_wrong123' }), config, never);
  assert.equal(response.status, 502);
  assert.match(await response.text(), /Nie udało się potwierdzić płatności/);
});
test('reject bad origin, content type, missing configuration and oversized body before Stripe', async () => {
  const never = () => { throw new Error('Unexpected Stripe request'); };
  assert.equal((await handleCheckout(request(order, { Origin: 'https://attacker.example' }), config, never)).status, 403);
  assert.equal((await handleCheckout(request(order, { 'Content-Type': 'text/plain' }), config, never)).status, 415);
  assert.equal((await handleCheckout(request(), { ...config, stripeKey: '' }, never)).status, 503);
  assert.equal((await handleCheckout(request({ ...order, excess: 'a'.repeat(9000) }), config, never)).status, 413);
  assert.equal((await handleCheckout(request({ ...order, items: [] }), config, never)).status, 400);
  const preflight = new Request('https://example.com/checkout-session', { method: 'OPTIONS', headers: { Origin: config.siteOrigin } });
  assert.equal((await handleCheckout(preflight, config, never)).status, 204);
});
test('Stripe failure and unsafe redirect do not leak provider errors or secrets', async () => {
  for (const stripe of [
    async () => Response.json({ error: { message: 'sensitive details ' + config.stripeKey } }, { status: 401 }),
    async () => Response.json({ url: 'https://attacker.example/pay' }),
    async () => { throw new Error(config.stripeKey); }
  ]) {
    const response = await handleCheckout(request(), config, stripe);
    assert.equal(response.status, 502);
    assert.ok(!(await response.text()).includes(config.stripeKey));
  }
});
test('server diagnostics identify Stripe failures without storing response bodies, keys or customer data', async () => {
  const logs = [];
  const loggedConfig = { ...config, reportStripeError: event => logs.push(event) };
  for (const status of [400, 401, 403, 429, 500]) {
    const stripe = async () => Response.json({ error: { message: config.stripeKey + ' ' + order.email } }, { status, headers: { 'Request-Id': 'req_CheckoutDiagnostic123' } });
    const response = await handleCheckout(request(), loggedConfig, stripe);
    assert.equal(response.status, 502);
    assert.deepEqual(logs.at(-1), { event: 'stripe_http_error', status, requestId: 'req_CheckoutDiagnostic123' });
    assert.ok(!(await response.text()).includes('req_CheckoutDiagnostic123'));
  }
  await handleCheckout(request(), loggedConfig, async () => { throw new Error(config.stripeKey); });
  assert.deepEqual(logs.at(-1), { event: 'stripe_transport_error' });
  await handleCheckout(request(), loggedConfig, async () => Response.json({}, { status: 401, headers: { 'Request-Id': 'invalid ' + config.stripeKey } }));
  assert.deepEqual(logs.at(-1), { event: 'stripe_http_error', status: 401 });
  assert.ok(!JSON.stringify(logs).includes(config.stripeKey));
  assert.ok(!JSON.stringify(logs).includes(order.email));
});

