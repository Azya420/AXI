import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm';

const config = window.AXI_SUPABASE;
const byId = id => document.getElementById(id);
const elements = {
  confirmationMark: byId('confirmation-mark'), confirmationEyebrow: byId('confirmation-eyebrow'),
  paymentTitle: byId('payment-title'), paymentMessage: byId('payment-message'), paymentStatus: byId('payment-status'),
  accountTrigger: byId('account-trigger'), accountCard: byId('account-card'), accountStatus: byId('account-status'),
  authArea: byId('auth-area'), successActions: byId('success-actions'), registerTab: byId('register-tab'), loginTab: byId('login-tab'),
  registerPanel: byId('register-panel'), loginPanel: byId('login-panel'), registerForm: byId('register-form'), loginForm: byId('login-form')
};
const sessionId = new URLSearchParams(location.search).get('sessionId') || '';
let order = null;
let supabase = null;
let accountError = '';
let orderClaimed = false;

function validConfig(value) {
  try { return value?.url && new URL(value.url).hostname.endsWith('.supabase.co') && /^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(value.publishableKey); } catch { return false; }
}
function setStatus(message, type = '') {
  elements.accountStatus.textContent = message;
  elements.accountStatus.className = 'status' + (type ? ' ' + type : '');
  elements.accountStatus.hidden = !message;
}
function setBusy(form, busy) {
  for (const control of form.elements) control.disabled = busy || control.readOnly;
}
function showTab(name) {
  const register = name === 'register';
  elements.registerTab.setAttribute('aria-selected', String(register));
  elements.loginTab.setAttribute('aria-selected', String(!register));
  elements.registerPanel.hidden = !register;
  elements.loginPanel.hidden = register;
  setStatus('');
}
function revealAccount() {
  if (orderClaimed) {
    location.assign('/preview/konto.html');
    return;
  }
  elements.accountCard.hidden = false;
  elements.accountTrigger.setAttribute('aria-expanded', 'true');
  if (accountError) setStatus(accountError, 'error');
  elements.accountCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  window.setTimeout(() => elements.accountCard.querySelector('button, input')?.focus(), 350);
}
function passwordError(password) {
  if (password.length < 8) return 'Hasło musi mieć co najmniej 8 znaków.';
  if (!/[a-z]/.test(password)) return 'Hasło musi zawierać małą literę.';
  if (!/[A-Z]/.test(password)) return 'Hasło musi zawierać wielką literę.';
  if (!/[0-9]/.test(password)) return 'Hasło musi zawierać cyfrę.';
  return '';
}
function friendlyError(error) {
  const message = String(error?.message || '').toLowerCase();
  if (message.includes('invalid login credentials')) return 'Nieprawidłowy e-mail lub hasło.';
  if (message.includes('user already registered')) return 'Konto z tym adresem już istnieje. Wybierz „Mam już konto”.';
  if (message.includes('rate limit') || message.includes('too many')) return 'Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie.';
  return 'Nie udało się wykonać tej operacji. Spróbuj ponownie.';
}
async function api(body, accessToken = '') {
  const response = await fetch('/preview/order-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Nie udało się wykonać operacji.');
  return data;
}
async function claim(session, rememberData) {
  setStatus('Przypisujemy zamówienie do konta…');
  const result = await api({ action: 'claim', sessionId, rememberData }, session.access_token);
  orderClaimed = true;
  elements.authArea.hidden = true;
  elements.successActions.hidden = false;
  elements.accountTrigger.textContent = 'Zobacz historię zamówień';
  elements.accountTrigger.setAttribute('aria-expanded', 'false');
  setStatus(result.remembered ? 'Zamówienie przypisano do konta, a dane zapisano na przyszłość.' : 'Zamówienie przypisano do konta.', 'success');
}
async function inspectPayment() {
  if (!/^axitest\.[0-9a-f-]{36}\.\d{2,9}\.[0-9a-f]{24}$/i.test(sessionId)) throw new Error('Brakuje prawidłowego identyfikatora płatności testowej Przelewy24.');
  order = await api({ action: 'inspect', sessionId });
  elements.confirmationMark.textContent = '✓';
  elements.confirmationEyebrow.textContent = 'Płatność przyjęta';
  elements.paymentTitle.textContent = 'Dziękujemy za zamówienie!';
  elements.paymentMessage.textContent = 'Twoja płatność została przyjęta. W ciągu 3 dni roboczych otrzymasz na maila nagranie poglądowe swojej figurki.';
  elements.paymentStatus.hidden = true;
  elements.paymentStatus.textContent = '';
  elements.registerForm.elements.email.value = order.customerEmail;
  elements.loginForm.elements.email.value = order.customerEmail;
  elements.accountTrigger.hidden = false;
}
function showPaymentError(error) {
  elements.confirmationMark.textContent = '!';
  elements.confirmationEyebrow.textContent = 'Płatność niepotwierdzona';
  elements.paymentTitle.textContent = 'Nie udało się potwierdzić zamówienia';
  elements.paymentMessage.textContent = 'Jeśli środki zostały pobrane, napisz na kontakt@axi3d.pl i podaj numer zamówienia.';
  elements.paymentStatus.hidden = false;
  elements.paymentStatus.className = 'payment-status error';
  elements.paymentStatus.textContent = error.message || 'Spróbuj odświeżyć stronę za chwilę.';
}

elements.accountTrigger.addEventListener('click', revealAccount);
elements.registerTab.addEventListener('click', () => showTab('register'));
elements.loginTab.addEventListener('click', () => showTab('login'));

elements.registerForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!supabase) return setStatus(accountError || 'System kont jest chwilowo niedostępny.', 'error');
  const form = event.currentTarget;
  const password = form.elements.password.value;
  const error = passwordError(password);
  if (error) return setStatus(error, 'error');
  if (password !== form.elements['password-confirm'].value) return setStatus('Wpisane hasła nie są takie same.', 'error');
  setBusy(form, true); setStatus('Tworzymy konto…');
  try {
    const { data, error: signUpError } = await supabase.auth.signUp({ email: order.customerEmail, password });
    if (signUpError) throw signUpError;
    if (!data.session) throw new Error('Konto utworzono, ale automatyczne logowanie jest wyłączone. Zaloguj się w drugiej zakładce.');
    await claim(data.session, form.elements.remember.checked);
  } catch (error) { setStatus(error.message.startsWith('Konto utworzono') ? error.message : friendlyError(error), 'error'); }
  finally { setBusy(form, false); }
});

elements.loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!supabase) return setStatus(accountError || 'System kont jest chwilowo niedostępny.', 'error');
  const form = event.currentTarget;
  setBusy(form, true); setStatus('Logujemy i przypisujemy zamówienie…');
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email: order.customerEmail, password: form.elements.password.value });
    if (error) throw error;
    await claim(data.session, form.elements.remember.checked);
  } catch (error) { setStatus(error.message?.startsWith('Nie udało') || error.message?.startsWith('E-mail') ? error.message : friendlyError(error), 'error'); }
  finally { setBusy(form, false); }
});

try {
  await inspectPayment();
} catch (error) {
  showPaymentError(error);
}

if (order) {
  if (!validConfig(config)) {
    accountError = 'System kont nie jest jeszcze skonfigurowany na serwerze testowym.';
  } else {
    supabase = createClient(config.url, config.publishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) await claim(session, false);
    } catch (error) {
      accountError = error.message + ' Wyloguj się w panelu konta i zaloguj adresem użytym w tym zamówieniu.';
      elements.authArea.hidden = false;
      setStatus(accountError, 'error');
    }
  }
}
