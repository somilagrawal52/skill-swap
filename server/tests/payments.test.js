// Integration Test Suite for SkillSwap Credit Packs, Stripe/LemonSqueezy Webhooks & Checkout
require("dotenv").config({ path: __dirname + "/../.env" });
const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const Stripe = require("stripe");

const app = express();
app.use(
  express.json({
    verify: (req, res, buf) => {
      if (req.originalUrl && req.originalUrl.startsWith("/api/payments/webhooks")) {
        req.rawBody = buf;
      }
    },
  })
);

const paymentRoutes = require("../routes/payments");
const adminRoutes = require("../routes/admin");
app.use("/api/payments", paymentRoutes);
app.use("/api/admin", adminRoutes);

async function runPaymentTests() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017/skill-swap");
  console.log("Connected to MongoDB for payments test suite...");

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  const User = require("../Models/user");
  const CreditTransaction = require("../Models/transaction");
  const Notification = require("../Models/notification");

  const apiCall = async (method, path, body = null, token = null, extraHeaders = {}) => {
    const rawBody = body ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(rawBody ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extraHeaders,
      },
      ...(rawBody ? { body: rawBody } : {}),
    });
    const data = await res.json();
    return { status: res.status, data };
  };

  const origStripeSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const origLemonSecret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;

  try {
    console.log("Running Credit Checkout, Pro Pass & Webhook Integration Tests...");

    const emails = ["pay_alice@test.io", "pay_bob@test.io", "pay_admin@test.io"];
    await User.deleteMany({ email: { $in: emails } });

    const passwordHash = await bcrypt.hash("Password123!", 10);
    const alice = await User.create({
      name: "Alice Buyer",
      email: "pay_alice@test.io",
      password: passwordHash,
      credits: 3,
      isProMember: false,
    });
    const bob = await User.create({
      name: "Bob Other",
      email: "pay_bob@test.io",
      password: passwordHash,
      credits: 3,
    });
    const admin = await User.create({
      name: "Pay Admin",
      email: "pay_admin@test.io",
      password: passwordHash,
      role: "admin",
      credits: 100,
    });

    const secret = process.env.JWT_SECRET || "fallback_secret";
    const aliceToken = jwt.sign({ id: alice._id }, secret);
    const bobToken = jwt.sign({ id: bob._id }, secret);
    const adminToken = jwt.sign({ id: admin._id }, secret);

    await CreditTransaction.deleteMany({ userId: { $in: [alice._id, bob._id] } });
    await Notification.deleteMany({ userId: { $in: [alice._id, bob._id] } });

    // 1. Public Payment Config Catalog
    const cfgRes = await apiCall("GET", "/api/payments/config");
    if (
      cfgRes.status !== 200 ||
      !Array.isArray(cfgRes.data.packages) ||
      cfgRes.data.packages.length !== 3 ||
      !cfgRes.data.providers?.sandbox?.enabled
    ) {
      throw new Error(`Invalid payment config payload: ${JSON.stringify(cfgRes.data)}`);
    }
    console.log("  ✓ Payment config returns 3 authoritative credit packs & gateway capabilities");

    // 2. Unauthenticated & Validation Guards
    const unauthHist = await apiCall("GET", "/api/payments/history");
    if (unauthHist.status !== 401) {
      throw new Error(`Expected 401 on unauthenticated wallet history, got ${unauthHist.status}`);
    }

    const badPkg = await apiCall("POST", "/api/payments/checkout", { packageId: "free_9999" }, aliceToken);
    if (badPkg.status !== 400) {
      throw new Error(`Expected 400 for invalid package ID, got ${badPkg.status}`);
    }
    console.log("  ✓ Auth guard (401) & authoritative package validation (400) verified");

    // 3. Sandbox Checkout -> Verify -> Idempotency -> Notification -> Receipt Ownership
    const chkRes = await apiCall(
      "POST",
      "/api/payments/checkout",
      { packageId: "learner_15", provider: "sandbox" },
      aliceToken
    );
    if (chkRes.status !== 201 || !chkRes.data.transactionId || chkRes.data.provider !== "sandbox") {
      throw new Error(`Expected 201 sandbox checkout session, got ${chkRes.status}`);
    }
    const txId1 = chkRes.data.transactionId;

    // Cross-user access rejection (Bob cannot verify or read Alice's transaction)
    const bobVerifyAttempt = await apiCall(
      "POST",
      "/api/payments/verify-session",
      { transactionId: txId1 },
      bobToken
    );
    if (bobVerifyAttempt.status !== 403) {
      throw new Error(`Expected 403 when Bob verifies Alice's order, got ${bobVerifyAttempt.status}`);
    }

    // Alice completes Sandbox checkout
    const verify1 = await apiCall(
      "POST",
      "/api/payments/verify-session",
      { transactionId: txId1, paymentMethodLabel: "Visa •••• 4242" },
      aliceToken
    );
    if (verify1.status !== 200 || verify1.data.user.credits !== 18) {
      throw new Error(`Expected Alice credits to become 3 + 15 = 18, got ${verify1.data?.user?.credits}`);
    }

    // Replaying verify-session must be strictly idempotent
    const verifyReplay = await apiCall(
      "POST",
      "/api/payments/verify-session",
      { transactionId: txId1 },
      aliceToken
    );
    if (verifyReplay.status !== 200 || !verifyReplay.data.alreadyProcessed || verifyReplay.data.user.credits !== 18) {
      throw new Error("Replay of verify-session violated idempotency or double-credited user!");
    }

    const creditNotif = await Notification.findOne({ userId: alice._id, type: "credit_update" });
    if (!creditNotif) {
      throw new Error("Expected credit_update notification upon purchase");
    }

    const receiptCheck = await apiCall("GET", `/api/payments/receipt/${txId1}`, null, aliceToken);
    if (receiptCheck.status !== 200 || receiptCheck.data.amountCents !== 1900) {
      throw new Error("Receipt fetch failed or returned incorrect amountCents");
    }
    console.log("  ✓ Sandbox checkout (+15 credits), cross-user 403 guard & replay idempotency verified");

    // 4. Cancelled Sandbox Order Test
    const cancelInit = await apiCall(
      "POST",
      "/api/payments/checkout",
      { packageId: "starter_5", provider: "sandbox" },
      aliceToken
    );
    const cancelRes = await apiCall(
      "POST",
      "/api/payments/verify-session",
      { transactionId: cancelInit.data.transactionId, simulateResult: "cancel" },
      aliceToken
    );
    if (cancelRes.status !== 200 || !cancelRes.data.cancelled) {
      throw new Error("Expected sandbox cancel simulation to mark transaction cancelled");
    }
    const aliceCheckAfterCancel = await User.findById(alice._id);
    if (aliceCheckAfterCancel.credits !== 18) {
      throw new Error("Cancelled order unexpectedly altered credits");
    }
    console.log("  ✓ Cancelled checkout leaves credit balance unchanged");

    // 5. Pro Pass Bundle Activation (40 Credits + isProMember + Badge)
    const proChk = await apiCall(
      "POST",
      "/api/payments/checkout",
      { packageId: "pro_bundle_40", provider: "sandbox" },
      aliceToken
    );
    const proVerify = await apiCall(
      "POST",
      "/api/payments/verify-session",
      { transactionId: proChk.data.transactionId, paymentMethodLabel: "Apple Pay Demo" },
      aliceToken
    );
    if (
      proVerify.status !== 200 ||
      proVerify.data.user.credits !== 58 ||
      !proVerify.data.user.isProMember ||
      !proVerify.data.user.badges.includes("Pro Supporter")
    ) {
      throw new Error(`Pro bundle did not grant +40 credits and Pro status cleanly: ${JSON.stringify(proVerify.data.user)}`);
    }
    console.log("  ✓ Pro Mentor & Learner Pass granted +40 credits, isProMember=true & Pro Supporter badge");

    // 6. Cryptographic Stripe Webhook Signature Verification & Fulfillment
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_skillswap_1234567890";
    const stripeTx = await CreditTransaction.create({
      userId: bob._id,
      transactionType: "purchase",
      provider: "stripe",
      packageId: "starter_5",
      packageName: "Starter Pack (5 Credits)",
      creditsDelta: 5,
      amountCents: 900,
      currency: "USD",
      status: "pending",
      receiptNumber: `SS-PAY-TEST-${Date.now()}`,
      externalSessionId: "cs_test_stripe_session_999",
    });

    const stripePayloadStr = JSON.stringify({
      id: "evt_test_1",
      object: "event",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_stripe_session_999",
          payment_intent: "pi_test_999",
          payment_status: "paid",
          metadata: { orderId: String(stripeTx._id) },
        },
      },
    });

    // Bad signature rejected with 400
    const badStripeSigRes = await apiCall(
      "POST",
      "/api/payments/webhooks/stripe",
      stripePayloadStr,
      null,
      { "stripe-signature": "t=12345,v1=invalid_signature" }
    );
    if (badStripeSigRes.status !== 400) {
      throw new Error(`Expected 400 on invalid Stripe signature, got ${badStripeSigRes.status}`);
    }

    // Valid signed Stripe event fulfills transaction
    const stripeClient = new Stripe("sk_test_mock");
    const validStripeHeader = stripeClient.webhooks.generateTestHeaderString({
      payload: stripePayloadStr,
      secret: process.env.STRIPE_WEBHOOK_SECRET,
    });
    const validStripeRes = await apiCall(
      "POST",
      "/api/payments/webhooks/stripe",
      stripePayloadStr,
      null,
      { "stripe-signature": validStripeHeader }
    );
    if (validStripeRes.status !== 200 || !validStripeRes.data.received) {
      throw new Error(`Expected 200 on signed Stripe webhook, got ${validStripeRes.status}`);
    }

    // Replay same Stripe event -> must remain idempotent (Bob = 3 + 5 = 8)
    await apiCall(
      "POST",
      "/api/payments/webhooks/stripe",
      stripePayloadStr,
      null,
      { "stripe-signature": validStripeHeader }
    );
    const bobAfterStripe = await User.findById(bob._id);
    if (bobAfterStripe.credits !== 8) {
      throw new Error(`Expected Bob credits = 8 after Stripe webhook + replay, got ${bobAfterStripe.credits}`);
    }
    console.log("  ✓ Cryptographic Stripe webhook signature verification & idempotent fulfillment passed");

    // 7. Cryptographic LemonSqueezy HMAC-SHA256 Webhook Verification
    process.env.LEMONSQUEEZY_WEBHOOK_SECRET = "ls_test_secret_987654";
    const lemonTx = await CreditTransaction.create({
      userId: bob._id,
      transactionType: "purchase",
      provider: "lemonsqueezy",
      packageId: "starter_5",
      packageName: "Starter Pack (5 Credits)",
      creditsDelta: 5,
      amountCents: 900,
      currency: "USD",
      status: "pending",
      receiptNumber: `SS-PAY-LS-${Date.now()}`,
      externalSessionId: "ls_chk_888",
    });

    const lemonPayloadStr = JSON.stringify({
      meta: {
        event_name: "order_created",
        custom_data: { order_id: String(lemonTx._id) },
      },
      data: {
        id: "ls_order_555",
        attributes: { status: "paid" },
      },
    });

    const badLemonRes = await apiCall(
      "POST",
      "/api/payments/webhooks/lemonsqueezy",
      lemonPayloadStr,
      null,
      { "x-signature": "deadbeef" }
    );
    if (badLemonRes.status !== 400) {
      throw new Error(`Expected 400 on invalid LemonSqueezy HMAC signature, got ${badLemonRes.status}`);
    }

    const validLemonSig = crypto
      .createHmac("sha256", process.env.LEMONSQUEEZY_WEBHOOK_SECRET)
      .update(Buffer.from(lemonPayloadStr, "utf8"))
      .digest("hex");

    const validLemonRes = await apiCall(
      "POST",
      "/api/payments/webhooks/lemonsqueezy",
      lemonPayloadStr,
      null,
      { "x-signature": validLemonSig }
    );
    if (validLemonRes.status !== 200 || !validLemonRes.data.received) {
      throw new Error(`Expected 200 on signed LemonSqueezy webhook, got ${validLemonRes.status}`);
    }

    const bobAfterLemon = await User.findById(bob._id);
    if (bobAfterLemon.credits !== 13) {
      throw new Error(`Expected Bob credits = 13 after LemonSqueezy order, got ${bobAfterLemon.credits}`);
    }
    console.log("  ✓ Cryptographic LemonSqueezy X-Signature HMAC verification & fulfillment passed");

    // 8. Wallet History & Admin Revenue KPIs Check
    const walletRes = await apiCall("GET", "/api/payments/history", null, aliceToken);
    if (
      walletRes.status !== 200 ||
      walletRes.data.wallet.totalSpentUsd !== 58 ||
      walletRes.data.wallet.totalPurchasedCredits !== 55 ||
      walletRes.data.wallet.paidOrdersCount !== 2
    ) {
      throw new Error(`Unexpected Alice wallet summary: ${JSON.stringify(walletRes.data.wallet)}`);
    }

    const adminMetrics = await apiCall("GET", "/api/admin/metrics", null, adminToken);
    if (adminMetrics.status !== 200 || (adminMetrics.data.overview.totalRevenueUsd || 0) < 76) {
      throw new Error(`Admin metrics did not reflect paid order revenue: ${JSON.stringify(adminMetrics.data.overview)}`);
    }
    console.log("  ✓ Wallet ledger summary & Admin revenue KPI aggregation verified");

    // Cleanup test fixtures
    await CreditTransaction.deleteMany({ userId: { $in: [alice._id, bob._id] } });
    await Notification.deleteMany({ userId: { $in: [alice._id, bob._id] } });
    await User.deleteMany({ email: { $in: emails } });

    console.log("✅ All Credit Checkout, Pro Pass & Webhook tests passed successfully (100% assertions satisfied).");
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error("❌ Payments test suite failed:", err.message);
    server.close();
    await mongoose.disconnect();
    process.exit(1);
  } finally {
    if (origStripeSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = origStripeSecret;

    if (origLemonSecret === undefined) delete process.env.LEMONSQUEEZY_WEBHOOK_SECRET;
    else process.env.LEMONSQUEEZY_WEBHOOK_SECRET = origLemonSecret;
  }
}

runPaymentTests();
