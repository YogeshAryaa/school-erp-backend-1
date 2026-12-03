import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/AppError.js';

const hmac = (secret, raw) => crypto.createHmac('sha256', secret).update(raw).digest('hex');
export function signaturesMatch(raw, given, secret) {
  if (!raw || typeof given !== 'string' || !secret) return false;
  const a = Buffer.from(hmac(secret, raw)); const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Normalises provider events (Razorpay shape) to { type, orderId, providerPaymentId, amountPaise, currency, refundId }. Unknown events -> null. */
export function parseEvent(body) {
  const e = body?.event;
  const pay = body?.payload?.payment?.entity; const ref = body?.payload?.refund?.entity;
  if (e === 'payment.captured' && pay) return { type: 'payment.captured', orderId: pay.order_id, providerPaymentId: pay.id, amountPaise: pay.amount, currency: pay.currency };
  if (e === 'payment.failed' && pay) return { type: 'payment.failed', orderId: pay.order_id, providerPaymentId: pay.id, amountPaise: pay.amount, currency: pay.currency };
  if (e === 'refund.processed' && ref) return { type: 'refund.processed', refundId: ref.id, providerPaymentId: ref.payment_id, amountPaise: ref.amount };
  return null;
}

function verifyWebhook(raw, headers) {
  const sig = headers['x-razorpay-signature'];
  if (!signaturesMatch(raw, sig, env.PAYMENT_WEBHOOK_SECRET)) return { valid: false };
  let body; try { body = JSON.parse(raw.toString('utf8')); } catch { return { valid: false }; }
  const eventId = headers['x-razorpay-event-id'] || crypto.createHash('sha256').update(raw).digest('hex');
  return { valid: true, eventId, event: parseEvent(body) };
}

/** Local stand-in: no network, deterministic ids. Refused in production by env validation. */
const mock = {
  name: 'mock',
  async createOrder({ receipt }) { return { orderId: `order_mock_${receipt}`, keyId: 'mock_key' }; },
  async refund({ amountPaise, receipt }) { return { refundId: `rfnd_mock_${receipt}`, status: 'processing', amountPaise }; },
  verifyWebhook,
};

const razorpay = {
  name: 'razorpay',
  async call(path, payload) {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64')}` }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', json?.error?.description ?? 'Payment provider rejected the request.');
    return json;
  },
  async createOrder({ amountPaise, currency, receipt, notes }) { const o = await this.call('/orders', { amount: amountPaise, currency, receipt, notes }); return { orderId: o.id, keyId: env.RAZORPAY_KEY_ID }; },
  async refund({ providerPaymentId, amountPaise, receipt }) { const r = await this.call(`/payments/${providerPaymentId}/refund`, { amount: amountPaise, receipt }); return { refundId: r.id, status: r.status === 'processed' ? 'processed' : 'processing', amountPaise }; },
  verifyWebhook,
};

export const getProvider = () => (env.PAYMENT_PROVIDER === 'razorpay' ? razorpay : mock);
export { hmac };
