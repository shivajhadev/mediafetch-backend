const express = require('express');
const crypto  = require('crypto');
const router  = express.Router();

// ─── Razorpay credentials (backend only — NEVER sent to frontend) ──────────────
const RAZORPAY_KEY_ID     = process.env.RAZORPAY_KEY_ID     || 'rzp_live_SOi4Ez46jAX9wN';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '9TEhJVRp55mQM2f7wO5dkZg6';

// Lazy-load Razorpay so missing package doesn't crash server on startup
let Razorpay;
function getRazorpay() {
  if (!Razorpay) {
    try { Razorpay = require('razorpay'); }
    catch (e) {
      throw new Error('razorpay package not installed. Run: npm install razorpay');
    }
  }
  return new Razorpay({ key_id: RAZORPAY_KEY_ID, key_secret: RAZORPAY_KEY_SECRET });
}

// ─── POST /api/payment/create-order ───────────────────────────────────────────
// Called when user clicks "Proceed to Pay" — creates a Razorpay order
router.post('/create-order', async (req, res) => {
  const { amount, plan, name, email, phone } = req.body;

  if (!amount || !plan) {
    return res.status(400).json({ error: 'amount and plan are required.' });
  }
  if (!email || !phone) {
    return res.status(400).json({ error: 'email and phone are required.' });
  }

  try {
    const rzp = getRazorpay();

    const order = await rzp.orders.create({
      amount:   parseInt(amount),   // in paise (₹49 = 4900)
      currency: 'INR',
      receipt:  `mediafetch_${Date.now()}`,
      notes: {
        plan,
        customerName:  name  || '',
        customerEmail: email || '',
        customerPhone: phone || ''
      }
    });

    console.log(`[payment] Order created: ${order.id} for ${plan} ₹${amount / 100}`);

    res.json({
      orderId:   order.id,
      amount:    order.amount,
      currency:  order.currency,
      keyId:     RAZORPAY_KEY_ID    // safe to send key_id (public), NOT key_secret
    });

  } catch (err) {
    console.error('[payment/create-order]', err.message);
    res.status(500).json({ error: 'Failed to create payment order. ' + err.message });
  }
});

// ─── POST /api/payment/verify ─────────────────────────────────────────────────
// Called after successful Razorpay payment — verifies the signature
router.post('/verify', (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return res.status(400).json({ success: false, error: 'Missing payment fields.' });
  }

  // HMAC-SHA256 verification
  const body    = razorpay_order_id + '|' + razorpay_payment_id;
  const expected = crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(body)
    .digest('hex');

  if (expected === razorpay_signature) {
    console.log(`[payment] ✅ Verified: ${razorpay_payment_id}`);
    // TODO: Save to DB, activate premium for user here
    res.json({ success: true, paymentId: razorpay_payment_id });
  } else {
    console.warn(`[payment] ❌ Signature mismatch for ${razorpay_payment_id}`);
    res.status(400).json({ success: false, error: 'Payment verification failed. Contact support.' });
  }
});

module.exports = router;
