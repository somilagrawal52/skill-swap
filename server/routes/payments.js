const router = require("express").Router();
const auth = require("../middlewares/authMiddleware");
const {
  getPaymentConfig,
  getWalletHistory,
  createCheckoutSession,
  verifyCheckoutSession,
  handleStripeWebhook,
  handleLemonSqueezyWebhook,
  getReceipt,
} = require("../controllers/paymentController");

// Public catalog & signed payment webhooks
router.get("/config", getPaymentConfig);
router.post("/webhooks/stripe", handleStripeWebhook);
router.post("/webhooks/lemonsqueezy", handleLemonSqueezyWebhook);

// Protected wallet & checkout endpoints
router.get("/history", auth, getWalletHistory);
router.post("/checkout", auth, createCheckoutSession);
router.post("/verify-session", auth, verifyCheckoutSession);
router.get("/receipt/:transactionId", auth, getReceipt);

module.exports = router;
