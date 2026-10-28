/* Separate, server-confirmed SOL payment, scoped to the selected token profile. */
(() => {
  'use strict';
  const TREASURY = '9HAuev1R43e2bNChfZV5Nj4HnEezsBc9qNbzSSYh1K75';
  const LEGACY_STORAGE = 'mintbyte_test_payment_v1';
  const NETWORKS = new Set(['devnet', 'mainnet-beta']);
  const STATUSES = new Set(['awaiting_payment', 'partially_paid', 'paid', 'expired', 'late_payment', 'manual_review']);
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 // Manual incoming-payment review is separate from forwarding status.
 const SUPPORT_URL='https://t.me/Specmintsup';
 function validateReview(order){
   const review=order.manualReview;
   if(review==null)return;
   if(typeof review!=='object'||Array.isArray(review)||review.kind!=='payment'||!['pending','approved','rejected'].includes(review.status)||review.supportUrl!==SUPPORT_URL||typeof review.reasonCode!=='string'||!/^[a-z0-9_]{1,64}$/.test(review.reasonCode)||(review.status==='pending'?review.decidedAt!==null:typeof review.decidedAt!=='string'||!Number.isFinite(Date.parse(review.decidedAt))))throw Error('Unable to verify the manual review status. Keep your order ID and contact support.');
   if(review.status==='approved'?order.paymentStatus!=='paid':!['manual_review','late_payment'].includes(order.paymentStatus))throw Error('The payment review status is inconsistent. Keep your order ID and contact support.');
 }
  let active = null;
  const read = key => { try { return JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { return null; } };
  const save = (key, value) => { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch {} };
  const forget = key => { try { sessionStorage.removeItem(key); } catch {} };
  const integer = value => typeof value === 'string' && /^\d+$/.test(value);
  const format = value => {
    const n = BigInt(value);
    return `${n / 1000000000n}.${(n % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '').padEnd(2, '0')}`;
  };
  function lamports(value) {
    if (typeof value !== 'string' || !/^\d+(\.\d{1,9})?$/.test(value)) throw Error('Invalid payment amount.');
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 1000000000n + BigInt(fraction.padEnd(9, '0'));
  }
  function randomKey() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  function validateSettings(value, quoted = false) {
    if (!value || !NETWORKS.has(value.network) || value.treasuryAddress !== TREASURY || typeof value.acceptingPayments !== 'boolean' || value.pricingMode !== 'launch-percentage' || value.minPercent !== 30 || value.maxPercent !== 50 || (!quoted && (value.amountLamports !== null || value.amountSol !== null))) throw Error('Unable to verify payment settings.');
    return value;
  }
  function validateQuote(value, settings, tokenId) {
    validateSettings(value, true);
    if (!integer(value.amountLamports) || BigInt(value.amountLamports) <= 0n || lamports(value.amountSol) !== BigInt(value.amountLamports) || !Number.isInteger(value.percent) || value.percent < 30 || value.percent > 50) throw Error('Unable to verify the exact payment quote.');
    if (value.network !== settings.network || value.tokenId !== tokenId || !integer(value.launchAmountLamports) || BigInt(value.launchAmountLamports) <= 0n || !integer(value.minAmountLamports) || !integer(value.maxAmountLamports) || BigInt(value.minAmountLamports) <= 0n || BigInt(value.minAmountLamports) !== BigInt(value.launchAmountLamports) * 30n / 100n || BigInt(value.maxAmountLamports) !== BigInt(value.launchAmountLamports) * 50n / 100n || BigInt(value.amountLamports) !== BigInt(value.launchAmountLamports) * BigInt(value.percent) / 100n) throw Error('Unable to verify the token launch price.');
    return value;
  }
  function validateInvoice(value, network, previous, tokenId, requirePricing = false) {
    if (!value || typeof value.id !== 'string' || !UUID.test(value.id) || value.kind !== 'test_payment' || value.fulfillmentStatus !== 'not_applicable' || value.network !== network || !NETWORKS.has(value.network) || value.treasuryAddress !== TREASURY || typeof value.depositAddress !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.depositAddress) || !integer(value.amountLamports) || BigInt(value.amountLamports) <= 0n || !integer(value.receivedLamports) || !STATUSES.has(value.paymentStatus) || !Number.isFinite(Date.parse(value.expiresAt))) throw Error('Unable to verify this invoice. Do not send a payment.');
    const uri = new URL(value.paymentUri);
    if (lamports(value.amountSol) !== BigInt(value.amountLamports) || uri.protocol !== 'solana:' || uri.pathname !== value.depositAddress || uri.hash || uri.searchParams.getAll('amount').length !== 1 || lamports(uri.searchParams.get('amount')) !== BigInt(value.amountLamports) || [...uri.searchParams.keys()].some(key => !['amount', 'label', 'message'].includes(key))) throw Error('The payment link address or amount does not match the invoice.');
    const hasPricing = value.launchAmountLamports != null || value.percent != null || value.tokenId != null;
    if (requirePricing || hasPricing) {
      if (!integer(value.launchAmountLamports) || BigInt(value.launchAmountLamports) <= 0n || !Number.isInteger(value.percent) || value.percent < 30 || value.percent > 50 || typeof value.tokenId !== 'string' || !value.tokenId || (tokenId && value.tokenId !== tokenId) || BigInt(value.amountLamports) !== BigInt(value.launchAmountLamports) * BigInt(value.percent) / 100n) throw Error('The invoice amount or token does not match the payment terms.');
    }
    if (value.paymentStatus === 'paid' && BigInt(value.receivedLamports) < BigInt(value.amountLamports)) throw Error('The payment amount has not been confirmed.');
    if (previous && ['id', 'depositAddress', 'amountLamports', 'network', 'expiresAt', 'launchAmountLamports', 'percent', 'tokenId', 'launchOrderId'].some(key => previous[key] !== value[key])) throw Error('Invoice details have changed. Do not send a payment.');
    validateReview(value);
    return value;
  }
  async function request(path, {method = 'GET', body, token} = {}) {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(path, {method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: {Accept: 'application/json', ...(body ? {'Content-Type': 'application/json'} : {}), ...(token ? {Authorization: 'Bearer ' + token} : {})}, ...(body ? {body: JSON.stringify(body)} : {})});
      let data;
      try { data = await response.json(); } catch { throw Error('The payment service did not respond. Please try again.'); }
      if (!response.ok) throw Error(typeof data.error === 'string' ? data.error : 'Payments are temporarily unavailable.');
      return data;
    } finally { clearTimeout(timeout); }
  }
  function open(token = {}, options = {}) {
    const available = () => typeof options.isAvailable !== 'function' || options.isAvailable() === true;
    if (!available()) return;
    if (active) { active.dialog.focus(); return; }
    const tokenId = typeof token.id === 'string' ? token.id : '';
    const storageKey = 'mintbyte_test_payment_v2:' + encodeURIComponent(tokenId);
    const context = {tokenId, ...(token.paymentOrderId ? {launchOrderId: token.paymentOrderId} : {}), config: Object.fromEntries(['name', 'symbol', 'supply', 'decimals', 'logoMode', 'modules', 'authorities', 'initialLiquidity', 'marketMakerConfig'].filter(key => token[key] !== undefined).map(key => [key, token[key]]))};
    const priorFocus = document.activeElement, priorOverflow = document.body.style.overflow;
    const state = {closed: false, busy: false, settings: null, quote: null, session: null, order: null, timer: null, clock: null, failures: 0, qrUrl: null, legacy: false};
    const dialog = document.createElement('dialog');
    state.dialog = dialog; active = state;
    dialog.className = 'sm-checkout mb-test-dialog'; dialog.lang = 'en';
    dialog.setAttribute('aria-labelledby', 'mb-test-title'); dialog.setAttribute('tabindex', '-1');
    dialog.innerHTML = '<header class="sm-pay-header"><div class="sm-pay-brand"><span class="sm-pay-brand-mark" aria-hidden="true"></span><div><span class="sm-pay-eyebrow">MINTBYTE / CHECKOUT</span><h2 id="mb-test-title">Separate payment</h2></div></div><button class="sm-pay-close" type="button" aria-label="Close payment">Ã—</button></header><div class="sm-pay-body mb-test-body"></div><p class="sm-pay-feedback mb-test-feedback" role="status" aria-live="polite"></p><footer class="sm-pay-footer"><span class="sm-pay-security-dot" aria-hidden="true"></span><span>Payments on Solana</span></footer>';
    const body = dialog.querySelector('.sm-pay-body'), feedback = dialog.querySelector('.sm-pay-feedback');
    const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
    const button = (label, action, secondary = false) => { const node = el('button', 'sm-pay-button mb-test-button' + (secondary ? ' secondary' : ''), label); node.type = 'button'; node.addEventListener('click', action); return node; };
    const note = (text, cls = '') => el('p', 'sm-pay-note mb-test-note ' + cls, text);
    const notify = text => { if (!state.closed) feedback.textContent = text; };
    const close = () => dialog.close();
    const back = () => button('Back', close, true);
    const actions = (...buttons) => { const node = el('div', 'sm-pay-actions mb-test-actions'); node.append(...buttons); return node; };
    function network() { const node = el('div', 'sm-pay-network'); node.append(el('span', 'sm-pay-sol-mark', 'â‰‹'), el('strong', '', 'SOL'), el('span', 'sm-pay-network-name', state.settings?.network === 'mainnet-beta' ? 'Solana mainnet' : 'Solana devnet Â· SOL')); return node; }
    function freeQr() { if (state.qrUrl) { URL.revokeObjectURL(state.qrUrl); state.qrUrl = null; } }
    function stop() { clearTimeout(state.timer); clearInterval(state.clock); freeQr(); }
    function stage(value) { dialog.dataset.stage = value; dialog.dataset.paymentStage = value; }
    dialog.querySelector('.sm-pay-close').addEventListener('click', close);
    dialog.addEventListener('close', () => {
      state.closed = true; stop(); dialog.remove(); document.body.style.overflow = priorOverflow;
      if (active === state) active = null;
      if (priorFocus?.isConnected) priorFocus.focus({preventScroll: true});
    }, {once: true});
    document.body.appendChild(dialog); document.body.style.overflow = 'hidden'; dialog.showModal();
    function setBody(...nodes) { if (!state.closed) body.replaceChildren(...nodes); }
    function summary(amount) {
      const source = state.order || state.quote;
      const name = source?.tokenName || (state.legacy ? 'Previous payment' : token.name) || 'Token';
      const symbol = source?.tokenSymbol || (state.legacy ? '' : token.symbol) || 'TOKEN';
      const node = el('section', 'sm-pay-summary mb-test-summary');
      const identity = el('div', 'sm-pay-token'), details = el('div');
      details.append(el('strong', '', name), el('small', '', symbol + ' / PAYMENT'));
      identity.append(el('span', 'sm-pay-token-mark', symbol.slice(0, 2)), details);
      const row = el('div', 'sm-pay-amount-row'); row.append(el('strong', 'sm-pay-amount mb-test-amount', amount), el('span', 'sm-pay-currency', 'SOL'));
      node.append(identity, el('div', 'sm-pay-label', 'AMOUNT TO PAY'), row);
      return node;
    }
    function pricing() {
      const order = state.order;
      return order?.percent != null ? note(order.percent + '% of this tokenâ€™s ' + format(order.launchAmountLamports) + ' SOL launch price. This payment does not withdraw funds, unlock liquidity, or move the token to another pool.', 'mb-test-pricing') : note('Previous invoice: the original amount is unchanged. This payment does not withdraw funds or unlock liquidity.', 'mb-test-pricing');
    }
    function intro(message = '') {
      if (state.closed) return;
      stop(); stage('intro');
      const pay = button('Create invoice', createInvoice); pay.disabled = !state.settings?.acceptingPayments || !state.quote || state.busy || !available();
      const nodes = [];
      if (state.quote) nodes.push(summary(format(state.quote.amountLamports)), network(), note('This is a separate one-time payment. The server selects a rate from 30â€“50% of the launch price: ' + state.quote.percent + '% of this tokenâ€™s ' + format(state.quote.launchAmountLamports) + ' SOL launch price.', 'mb-test-copy mb-test-launch-price'));
      nodes.push(note('This checkout does not withdraw funds, unlock liquidity, or move the token to another pool. No withdrawal is performed by this payment.', 'mb-test-copy'));
      nodes.push(note('Payment is verified automatically after your transfer is confirmed. This is a separate one-time payment.', 'mb-test-copy'));
      if (!available()) nodes.push(note('This token has been liquidated. New payments are unavailable.', 'mb-test-unavailable'));
      if (message) nodes.push(note(message));
      else if (state.busy) nodes.push(note('Checking the launch priceâ€¦'));
      else if (!state.settings?.acceptingPayments) nodes.push(note('Payments are temporarily unavailable. Please retry the connection.'));
      nodes.push(actions(pay, back()));
      if (!state.busy && (!state.settings?.acceptingPayments || !state.quote)) nodes.push(button('Retry connection', () => void connect(), true));
      const legacy = read(LEGACY_STORAGE);
      if (legacy?.id && legacy.accessToken) nodes.push(button('View previous invoice', () => void openLegacy(), true));
      setBody(...nodes);
    }
    async function createInvoice() {
      if (!available()) { intro(); return; }
      if (state.busy || state.closed || !state.settings?.acceptingPayments || !state.quote || !state.session?.idempotencyKey) return;
      state.busy = true; body.querySelector('.mb-test-button').disabled = true; notify('Creating your invoiceâ€¦');
      try {
        const raw = await request('/api/test/orders', {method: 'POST', body: {...state.session.request, idempotencyKey: state.session.idempotencyKey}});
        const order = validateInvoice(raw, state.settings.network, null, tokenId, true);
        if (['amountLamports', 'launchAmountLamports', 'percent'].some(key => order[key] !== state.quote[key])) throw Error('The invoice does not match your quoted amount. Do not send a payment.');
        if (typeof raw.accessToken !== 'string' || raw.accessToken.length < 16) throw Error('Unable to save access to your invoice. Please retry.');
        state.session = {...state.session, id: order.id, accessToken: raw.accessToken};
        // A response received after closing still belongs to this profile only.
        if (read(storageKey)?.idempotencyKey === state.session.idempotencyKey) save(storageKey, state.session);
        if (state.closed) return;
        state.order = order; state.busy = false; notify(''); render(); schedule();
      } catch (error) {
        state.busy = false;
        if (!state.closed) { intro(); notify(error.message || 'Unable to create an invoice. Please retry.'); }
      } finally { state.busy = false; }
    }
    function qr(order) {
      const wrap = el('div', 'sm-pay-qr-wrap mb-test-qr-wrap');
      if (typeof order.qrSvg !== 'string' || !order.qrSvg.includes('<svg') || typeof URL.createObjectURL !== 'function') { wrap.append(note('Copy the address and amount.')); return wrap; }
      const image = el('img', 'sm-pay-qr mb-test-qr');
      state.qrUrl = URL.createObjectURL(new Blob([order.qrSvg], {type: 'image/svg+xml'}));
      image.src = state.qrUrl; image.width = 164; image.height = 164; image.alt = 'Payment QR code for this invoice address and amount';
      image.addEventListener('error', () => { image.hidden = true; notify('The QR code could not load. Copy the address and amount.'); }, {once: true});
      wrap.append(image); return wrap;
    }
    async function copyAddress(value) {
      try { await navigator.clipboard.writeText(value); notify('Address copied.'); }
      catch { const address = body.querySelector('.mb-test-address code'); if (address) { const range = document.createRange(); range.selectNodeContents(address); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); } notify('Address selected. Copy it manually.'); }
    }
    async function copyOrderId(value) {
      try { await navigator.clipboard.writeText(value); notify('Order ID copied.'); }
      catch { const node = body.querySelector('.mb-test-order-id'); if (node) { const range = document.createRange(); range.selectNodeContents(node); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); } notify('Select and copy the order ID above.'); }
    }
    function reset() {
      if (state.busy || (!state.legacy && !available())) return;
      stop(); if (!state.legacy) forget(storageKey);
      state.legacy = false; state.order = null; state.session = null; state.quote = null; notify(''); void connect();
    }
    function newPaymentButton(label, secondary = false) {
      const control = button(label, reset, secondary); control.classList.add('mb-test-new-payment'); control.disabled = !available(); return control;
    }
    function render() {
      if (state.closed || !state.order) return;
      freeQr(); clearInterval(state.clock);
      const order = state.order, paid = order.paymentStatus === 'paid', partial = order.paymentStatus === 'partially_paid';
      const payable = Date.now() < Date.parse(order.expiresAt) && ['awaiting_payment', 'partially_paid'].includes(order.paymentStatus);
      stage(paid ? 'paid' : 'invoice');
      setBody(summary(format(order.amountLamports)), network());
      const review = order.manualReview;
      if (review && review.status !== 'approved') {
        const rejected = review.status === 'rejected';
        stage(rejected ? 'review_rejected' : 'review_pending');
        body.querySelector('.sm-pay-label').textContent = 'INVOICE AMOUNT';
        body.append(el('h3', 'sm-pay-state-title mb-test-state', rejected ? 'Manual review result' : 'Manual verification in progress'), note(rejected ? 'Manual verification failed. Please contact support.' : 'Automatic verification could not determine the result. Your payment is being reviewed. Do not send another payment.', 'center'), el('code', 'mb-test-order-id', 'Order ID: ' + order.id), note('Last observed balance: ' + format(order.receivedLamports) + ' SOL'));
        const support = el('a', 'sm-pay-button mb-test-button', 'Contact support'); support.href = SUPPORT_URL; support.target = '_blank'; support.rel = 'noopener noreferrer'; body.append(support);
        if (!rejected) { const check = button('Check payment', () => poll(true), true); check.classList.add('mb-test-check', 'sm-pay-check'); body.append(check); }
        body.append(actions(button('Copy order ID', () => void copyOrderId(order.id), true), button('Close', close, true)));
        notify(''); return;
      }
      if (paid) {
        const manuallyApproved = review?.status === 'approved';
        body.append(el('div', 'sm-pay-success mb-test-success', 'âœ“'), el('h3', 'sm-pay-state-title mb-test-state', manuallyApproved ? 'Manual verification approved' : 'Payment confirmed'), pricing(), note('Received: ' + format(order.receivedLamports) + ' SOL', 'center'), el('code', 'mb-test-order-id', 'Order ID: ' + order.id), actions(...(state.legacy ? [button('Back to token payment', reset)] : []), button('Close', close, true)));
        notify(manuallyApproved ? 'Your payment was accepted after manual review.' : 'Payment confirmed.'); return;
      }
      const check = button('Check payment', () => poll(true)); check.classList.add('mb-test-check', 'sm-pay-check');
      if (payable && !partial) body.append(qr(order));
      if (payable) {
        const address = el('div', 'sm-pay-address mb-test-address');
        address.append(el('span', 'sm-pay-label', 'SOL DEPOSIT ADDRESS'), el('code', '', order.depositAddress), button('Copy address', () => copyAddress(order.depositAddress), true));
        body.append(address, check);
        const countdown = el('p', 'sm-pay-expiry mb-test-countdown'); body.append(countdown);
        body.append(note('Send ' + (partial ? 'only the remaining amount' : 'the exact amount') + ' on ' + (order.network === 'mainnet-beta' ? 'Solana mainnet.' : 'Solana devnet.'), 'sm-pay-instructions'));
        const tick = () => { const seconds = Math.max(0, Math.ceil((Date.parse(order.expiresAt) - Date.now()) / 1000)); countdown.textContent = 'Time remaining ' + String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0'); if (!seconds) { clearInterval(state.clock); render(); void poll(); return false; } return true; };
        if (!tick()) return;
        state.clock = setInterval(tick, 1000);
      } else {
        const messages = {expired: 'This invoice has expired. Do not send SOL to it. If you already sent a payment, wait for verification.', late_payment: 'Payment arrived after the invoice expired. Save your order ID and contact support.', manual_review: 'This payment needs review. Save your order ID and contact support.'};
        body.append(note(messages[order.paymentStatus] || 'The payment window has expired. Do not send another payment; wait for verification.'), check);
      }
      const status = el('div', 'sm-pay-status'), details = el('div');
      details.append(el('strong', 'mb-test-state', partial ? 'Partial payment received' : payable ? 'Waiting for payment' : 'Payment verification'), el('small', '', 'Your payment status updates automatically.'));
      status.append(el('span', 'sm-pay-status-dot'), details); body.append(status);
      if (partial) {
        const remaining = BigInt(order.amountLamports) - BigInt(order.receivedLamports);
        body.append(note('Received: ' + format(order.receivedLamports) + ' SOL. Remaining: ' + format(remaining > 0n ? remaining : 0n) + ' SOL.'));
      }
      body.append(pricing(), el('code', 'mb-test-order-id', 'Order ID: ' + order.id), back());
      if (state.legacy) body.append(button('Back to token payment', reset, true));
      else if (order.paymentStatus === 'expired' && order.receivedLamports === '0' && state.settings.acceptingPayments) body.append(newPaymentButton('Create new invoice', true));
    }
    async function poll(manual = false) {
      if (state.closed || state.busy || !state.session?.id || state.order?.paymentStatus === 'paid' || state.order?.manualReview?.status === 'rejected') return;
      clearTimeout(state.timer); state.busy = true;
      const check = body.querySelector('.mb-test-check'); if (check) check.disabled = true;
      if (manual) notify('Checking payment statusâ€¦');
      try {
        const raw = await request('/api/orders/' + encodeURIComponent(state.session.id), {token: state.session.accessToken});
        const order = validateInvoice(raw, state.session.network, state.order, state.legacy ? null : tokenId);
        if (order.id !== state.session.id) throw Error('The invoice ID does not match.');
        if (state.closed) return;
        state.failures = 0;
        const changed = order.paymentStatus !== state.order.paymentStatus || order.receivedLamports !== state.order.receivedLamports || JSON.stringify(order.manualReview) !== JSON.stringify(state.order.manualReview);
        state.order = order;
        if (changed) render();
        if (order.paymentStatus !== 'paid') notify(order.manualReview?.status === 'rejected' ? '' : manual ? (order.manualReview?.status === 'pending' ? 'Manual verification is in progress.' : 'Waiting for confirmation. Your payment status will update automatically.') : '');
      } catch (error) { state.failures++; notify('Unable to refresh payment status. Your invoice is saved. ' + (manual ? error.message : 'We will retry automatically.')); }
      finally { state.busy = false; const current = body.querySelector('.mb-test-check'); if (current) current.disabled = false; schedule(); }
    }
    function schedule() {
      clearTimeout(state.timer);
      if (state.closed || !state.session?.id || state.order?.paymentStatus === 'paid' || state.order?.manualReview?.status === 'rejected') return;
      state.timer = setTimeout(() => { if (document.hidden) schedule(); else void poll(); }, Math.min(30000, 5000 * Math.max(1, state.failures)));
    }
    async function restore(saved, legacy = false) {
      if (!UUID.test(saved.id) || !NETWORKS.has(saved.network) || (!legacy && (saved.network !== state.settings.network || saved.tokenId !== tokenId))) throw Error('The saved invoice belongs to a different network or token. It has been kept for review.');
      const order = validateInvoice(await request('/api/orders/' + encodeURIComponent(saved.id), {token: saved.accessToken}), saved.network, null, legacy ? null : tokenId);
      if (order.id !== saved.id) throw Error('The invoice ID does not match.');
      if (state.closed) return;
      state.session = saved; state.order = order; state.legacy = legacy;
      if (legacy) state.settings = {...state.settings, network: saved.network};
      state.busy = false; render(); schedule();
    }
    async function openLegacy() {
      if (state.busy || state.closed) return;
      const saved = read(LEGACY_STORAGE); if (!saved?.id || !saved.accessToken) return;
      state.busy = true; notify('Opening the previous invoice, which is not linked to this tokenâ€¦');
      try { await restore(saved, true); notify('Previous invoice. It is not linked to the current token profile.'); }
      catch (error) { notify(error.message || 'Unable to load the previous invoice.'); }
      finally { state.busy = false; }
    }
    async function connect() {
      state.busy = true; state.quote = null; intro();
      try {
        if (!tokenId) throw Error('Open from a specific token profile.');
        const settings = validateSettings(await request('/api/test/config'));
        if (state.closed) return;
        state.settings = settings;
        const saved = read(storageKey);
        if (saved?.id && saved.accessToken) { await restore(saved); return; }
        // A failed creation retains its original request for an idempotent retry.
        if (saved && (saved.tokenId !== tokenId || saved.network !== settings.network || (saved.request && saved.request.tokenId !== tokenId))) throw Error('The saved payment attempt belongs to a different network or token.');
        state.session = {idempotencyKey: saved?.idempotencyKey || randomKey(), network: settings.network, tokenId, request: saved?.request || context};
        // The same persisted request and key select the quote and create its invoice.
        save(storageKey, state.session);
        state.quote = validateQuote(await request('/api/test/quote', {method: 'POST', body: {...state.session.request, idempotencyKey: state.session.idempotencyKey}}), settings, tokenId);
        if (state.closed) return;
        state.settings = {...settings, acceptingPayments: settings.acceptingPayments && state.quote.acceptingPayments};
        state.busy = false; intro();
      } catch (error) {
        if (!state.closed) { state.settings = null; state.quote = null; state.busy = false; intro(error.message || 'Unable to connect to the payment service.'); }
      } finally { state.busy = false; }
    }
    state.refreshAvailability = () => {
      if (state.closed) return;
      if (!state.order) { intro(); return; }
      // A closed market blocks new invoices while existing payment checks continue.
      for (const control of body.querySelectorAll('.mb-test-new-payment')) control.disabled = !available();
    };
    void connect();
  }
  const refreshAvailability = () => active?.refreshAvailability?.();
  window.MintbyteTestPayment = Object.freeze({open, refreshAvailability});
})();