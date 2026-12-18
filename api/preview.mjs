import { smtpConfigured, sendPreviewConfirmation } from './order-confirmation.mjs';
import { readFile, readdir } from 'node:fs/promises';

export const isTestKey = key => typeof key === 'string' && /^(?:rk|sk)_test_/.test(key);

export function previewPaymentConfig(config, sendMail) {
  if (!isTestKey(config.stripeKey)) return null;
  return {
    siteOrigin: config.backendOrigin,
    backendOrigin: config.backendOrigin,
    allowedOrigins: [config.backendOrigin],
    p24: config.p24,
    stripeKey: config.stripeKey,
    reportP24Error: config.reportP24Error,
    p24SessionPrefix: 'axiv2',
    p24EnablePromotions: true,
    p24ReturnPath: '/preview/success',
    p24NotificationPath: '/preview/p24/notification',
    sendPreviewMail: smtpConfigured(config.smtp)
      ? details => sendPreviewConfirmation(details, config.smtp, sendMail) : null
  };
}

const PREVIEW_ASSET_VERSION = process.env.RENDER_GIT_COMMIT
  ? process.env.RENDER_GIT_COMMIT.slice(0, 12)
  : '20261209-gallery-preview-v1';

function previewAssetPath(value) {
  const match = value.match(/^([^?#]*)([?#].*)?$/);
  let filename = match?.[1] || value;
  try { filename = decodeURIComponent(filename); } catch { /* Whitelista odrzuci nieprawidłowy adres. */ }
  return '/preview/assets/' + encodeURIComponent(filename) + (match?.[2] || '?v=' + PREVIEW_ASSET_VERSION);
}

export function renderPreviewHtml(source, siteOrigin) {
  let html = source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, script => script.includes('var GA_ID') ? '' : script)
    .replace(/<script\b[^>]*\bdata-analytics\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\b(src|href|data-full|data-alt-full|data-ref)="([^"]+)"/g, (full, attribute, value) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) return full;
      if (/\.(?:png|jpe?g|webp|avif|svg|gif|ico)(?:[?#]|$)/i.test(value)) {
        const rewritten = attribute === 'data-ref'
          ? value.split(',').map(previewAssetPath).join(',')
          : previewAssetPath(value);
        return attribute + '="' + rewritten + '"';
      }
      if (value === 'regulamin.html') {
        return attribute + '="' + new URL(value, siteOrigin + '/').href + '"';
      }
      return full;
    })
    .replace(/<title>[\s\S]*?<\/title>/i, '<title>TEST — nowy formularz AXI3D</title>')
    .replace('</head>', `<meta name="robots" content="noindex,nofollow">
<style>
#cookie-banner{display:none!important}
</style></head>`);
  return html;
}

const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "frame-ancestors 'none'"
};

// Ścisła lista plików: podgląd nigdy nie udostępnia katalogu api, .env ani repozytorium.
const modules = {
  '/preview/order-form.mjs': new URL('../order-form.mjs', import.meta.url),
  '/preview/pricing.mjs': new URL('../pricing.mjs', import.meta.url)
};

const assetTypes = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'], ['.avif', 'image/avif'],
  ['.svg', 'image/svg+xml'], ['.gif', 'image/gif'], ['.ico', 'image/x-icon']
]);
const assetRoot = new URL('../', import.meta.url);
const assets = new Map((await readdir(assetRoot, { withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => [entry, entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase()])
  .filter(([, extension]) => assetTypes.has(extension))
  .map(([entry, extension]) => [
    '/preview/assets/' + encodeURIComponent(entry.name),
    { file: new URL(entry.name, assetRoot), type: assetTypes.get(extension) }
  ]));

export async function previewResponse(pathname, method, config) {
  if (!isTestKey(config.stripeKey)) return new Response('Podgląd testowy jest wyłączony.', { status: 404, headers });
  if (!['GET', 'HEAD'].includes(method)) return new Response(null, { status: 405, headers });
  const send = (body, type) => new Response(method === 'HEAD' ? null : body, { headers: { ...headers, 'Content-Type': type + '; charset=utf-8' } });
  if (pathname === '/preview') return new Response(null, { status: 307, headers: { ...headers, Location: '/preview/' } });
  if (pathname === '/preview/' || pathname === '/preview/index.html') {
    return send(renderPreviewHtml(await readFile(new URL('../index.html', import.meta.url), 'utf8'), config.siteOrigin), 'text/html');
  }
  if (assets.has(pathname)) {
    const asset = assets.get(pathname);
    return new Response(method === 'HEAD' ? null : await readFile(asset.file), {
      headers: { ...headers, 'Content-Type': asset.type }
    });
  }
  if (Object.hasOwn(modules, pathname)) return send(await readFile(modules[pathname], 'utf8'), 'text/javascript');
  if (pathname === '/preview/checkout-config.js') {
    return send("window.AXI_PREVIEW_MODE = true;\nwindow.AXI_CHECKOUT_ENDPOINT = window.location.origin + '/preview/checkout-session';\n", 'text/javascript');
  }
  if (pathname === '/preview/success') {
    return send(`<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Test zakończony — AXI3D</title>
<body style="margin:0;padding:10vh 8%;background:#141922;color:#f2f2ed;font:18px/1.7 sans-serif">
<h1>Powrót z płatności testowej</h1><p>To był test — nie pobrano prawdziwych pieniędzy i nie rozpoczynamy realizacji figurki.</p>
<p>Podgląd nie wysyła zgłoszeń ani zdjęć do Basin.</p>
<p role="status" id="payment">Sprawdzamy wynik płatności w Przelewy24…</p>
<script>
const session = new URLSearchParams(location.search).get('sessionId');
const payment = document.getElementById('payment');
let verified = false;
async function check(attempt) {
  if (!session) { payment.textContent = 'Brakuje identyfikatora płatności.'; return; }
  try {
    const response = await fetch('/preview/p24/status?sessionId=' + encodeURIComponent(session), {cache:'no-store'});
    const result = await response.json();
    if (response.ok && result.verified && result.status === 'paid') {
      verified = true;
      const messages = {
        sent: 'Serwer pocztowy przyjął e-mail z potwierdzeniem.',
        pending: 'Wysyłamy e-mail z potwierdzeniem…',
        failed: 'Nie udało się wysłać e-maila z potwierdzeniem.',
        unavailable: 'Wysyłka e-maila dla tej sesji jest niedostępna.'
      };
      payment.textContent = 'Przelewy24 potwierdziły płatność testową. ' + messages[result.mailStatus];
      if (result.mailStatus !== 'pending') return;
    } else if (result.status === 'returned') {
      payment.textContent = 'Płatność testowa została zwrócona.';
      return;
    }
  } catch { /* Retry temporary connection errors. */ }
  if (attempt < 50) setTimeout(() => check(attempt + 1), 2500);
  else payment.textContent = verified ? 'Płatność potwierdzona. Odśwież stronę, aby sprawdzić wysyłkę e-maila.'
    : 'Brak potwierdzenia płatności. Odśwież stronę, aby sprawdzić ponownie.';
}
check(1);
</script>
<a href="/preview/#zamow" style="color:#ffd881">Wróć do formularza testowego</a></body></html>`, 'text/html');
  }
  return new Response('Nie znaleziono.', { status: 404, headers });
}
