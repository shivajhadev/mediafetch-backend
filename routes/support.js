const express = require('express');
const router = express.Router();

// Support email (optional — configure nodemailer if you want actual emails)
const SUPPORT_EMAIL = 'info.shiyos@gmail.com';

// ─── POST /api/support ────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  const { name, email, message } = req.body;

  if (!email || !message) {
    return res.status(400).json({ error: 'Email and message are required.' });
  }

  // Email validation
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  // Log to console (always)
  console.log('\n📩 [Support Message Received]');
  console.log(`   From   : ${name || 'Anonymous'} <${email}>`);
  console.log(`   Message: ${message}`);
  console.log(`   Time   : ${new Date().toLocaleString('en-IN')}\n`);

  // ─── Optional: nodemailer email forwarding ────────────────────────────────
  // Uncomment and configure SMTP credentials to enable actual email delivery:
  //
  // const nodemailer = require('nodemailer');
  // const transporter = nodemailer.createTransport({
  //   service: 'gmail',
  //   auth: { user: 'your@gmail.com', pass: 'your_app_password' }
  // });
  // await transporter.sendMail({
  //   from: `"Shiyos Media Support" <your@gmail.com>`,
  //   to: SUPPORT_EMAIL,
  //   subject: `[Shiyos Media Support] from ${name || email}`,
  //   text: `Name: ${name || 'Not provided'}\nEmail: ${email}\n\nMessage:\n${message}`
  // });
  // ─────────────────────────────────────────────────────────────────────────

  res.json({
    success: true,
    message: "Thanks! We've received your message and will get back to you within 24 hours."
  });
});

module.exports = router;
