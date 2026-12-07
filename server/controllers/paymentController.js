const crypto = require("crypto");
const Stripe = require("stripe");
const User = require("../Models/user");
const CreditTransaction = require("../Models/transaction");
const Notification = require("../Models/notification");
const { CREDIT_PACKAGES, getPackageById } = require("../Config/creditPackages");

function getStripeClient() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !key.trim()) return null;
  return new Stripe(key.trim());
}

function isLemonConfigured() {
  return Boolean(
    process.env.LEMONSQUEEZY_API_KEY?.trim() &&
      process.env.LEMONSQUEEZY_STORE_ID?.trim()
  );
}

function isSandboxAllowed() {
  return process.env.PAYMENT_SANDBOX_MODE !== "false";
}

function generateReceiptNumber() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randPart = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `SS-PAY-${datePart}-${randPart}`;
}

function getClientOrigin(req) {
  if (req.headers.origin) {
    return req.headers.origin.replace(/\/+$/, "");
  }
  if (process.env.RENDER_EXTERNAL_URL) {
    return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, "");
  }
  return `${req.protocol}://${req.get("host")}`;
}

/**
 * Atomically marks a pending/failed purchase transaction as paid, credits user balance,
 * optionally upgrades Pro status, and sends an in-app notification. Strictly idempotent.
 */
async function fulfillPurchaseTransaction(transactionId, details = {}) {
  const tx = await CreditTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      transactionType: "purchase",
      status: { $in: ["pending", "failed"] },
    },
    {
      status: "paid",
      paidAt: new Date(),
      ...(details.gatewayReference ? { gatewayReference: details.gatewayReference } : {}),
      ...(details.paymentMethodLabel ? { paymentMethodLabel: details.paymentMethodLabel } : {}),
      ...(details.externalSessionId ? { externalSessionId: details.externalSessionId } : {}),
    },
    { new: true }
  );

  if (!tx) {
    const existing = await CreditTransaction.findById(transactionId);
    if (!existing) return { notFound: true };
    const currentUser = await User.findById(existing.userId);
    return {
      alreadyProcessed: existing.status === "paid",
      transaction: existing,
      user: currentUser,
    };
  }

  const updateOps = {
    $inc: { credits: tx.creditsDelta },
  };
  if (tx.grantsPro) {
    updateOps.$set = { isProMember: true };
    updateOps.$addToSet = { badges: "Pro Supporter" };
  }

  const updatedUser = await User.findByIdAndUpdate(tx.userId, updateOps, { new: true });

  await Notification.create({
    userId: tx.userId,
    type: "credit_update",
    title: tx.grantsPro ? "Pro Pass & Skill Credits Activated! 🪙✨" : "Skill Credits Added! 🪙",
    message: `+${tx.creditsDelta} Skill Credits (${tx.packageName}) added to your wallet. Receipt: ${tx.receiptNumber}. New balance: ${updatedUser?.credits ?? tx.creditsDelta}.`,
    link: "/credits",
  });

  return {
    alreadyProcessed: false,
    transaction: tx,
    user: updatedUser,
  };
}

// Helper for recording internal barter/admin ledger entries cleanly
async function recordLedgerEntry({
  userId,
  transactionType,
  packageName,
  creditsDelta,
  swapId = null,
  notes = "",
}) {
  try {
    await CreditTransaction.create({
      userId,
      transactionType,
      provider: "platform",
      packageName,
      creditsDelta,
      amountCents: 0,
      currency: "USD",
      status: "paid",
      receiptNumber: generateReceiptNumber(),
      paymentMethodLabel: "SkillSwap Karma Ledger",
      swapId,
      notes,
      paidAt: new Date(),
    });
  } catch (err) {
    console.error("Ledger record warning:", err.message);
  }
}

// GET /api/payments/config - Public catalog & enabled payment gateways
exports.getPaymentConfig = async (req, res) => {
  const stripeEnabled = Boolean(getStripeClient());
  const lemonEnabled = isLemonConfigured();
  const sandboxEnabled = isSandboxAllowed();

  res.json({
    packages: CREDIT_PACKAGES,
    currency: "USD",
    providers: {
      stripe: { enabled: stripeEnabled, label: "Stripe (Card / Apple Pay / Google Pay)" },
      lemonsqueezy: { enabled: lemonEnabled, label: "LemonSqueezy Checkout" },
      sandbox: {
        enabled: sandboxEnabled,
        label: "Instant Testnet / Demo Card Checkout",
      },
    },
    defaultProvider: stripeEnabled ? "stripe" : lemonEnabled ? "lemonsqueezy" : "sandbox",
  });
};

// GET /api/payments/history - Authenticated wallet & billing ledger
exports.getWalletHistory = async (req, res) => {
  try {
    const [user, transactions] = await Promise.all([
      User.findById(req.user.id).select("name email credits isProMember badges"),
      CreditTransaction.find({ userId: req.user.id })
        .sort({ createdAt: -1 })
        .limit(100),
    ]);

    if (!user) {
      return res.status(404).json({ msg: "User not found" });
    }

    const paidPurchases = transactions.filter(
      (t) => t.transactionType === "purchase" && t.status === "paid"
    );
    const totalSpentCents = paidPurchases.reduce((acc, t) => acc + (t.amountCents || 0), 0);
    const totalPurchasedCredits = paidPurchases.reduce((acc, t) => acc + (t.creditsDelta || 0), 0);
    const totalSwapCreditsEarned = transactions
      .filter((t) => t.transactionType === "swap_earn" && t.status === "paid")
      .reduce((acc, t) => acc + (t.creditsDelta || 0), 0);

    res.json({
      wallet: {
        credits: user.credits ?? 0,
        isProMember: Boolean(user.isProMember),
        badges: user.badges || [],
        totalSpentUsd: Number((totalSpentCents / 100).toFixed(2)),
        totalPurchasedCredits,
        totalSwapCreditsEarned,
        paidOrdersCount: paidPurchases.length,
      },
      transactions,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/payments/checkout - Initialize a credit pack checkout session
exports.createCheckoutSession = async (req, res) => {
  try {
    const { packageId, provider = "auto" } = req.body || {};
    const pkg = getPackageById(packageId);
    if (!pkg) {
      return res.status(400).json({ msg: "Invalid credit package selected" });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ msg: "User not found" });
    }

    const stripe = getStripeClient();
    const lemonReady = isLemonConfigured();
    const sandboxReady = isSandboxAllowed();

    let resolvedProvider = provider;
    if (provider === "auto") {
      resolvedProvider = stripe ? "stripe" : lemonReady ? "lemonsqueezy" : "sandbox";
    }

    if (resolvedProvider === "stripe" && !stripe) {
      return res.status(400).json({
        msg: "Stripe API key is not configured on this server. Select Sandbox Checkout or configure STRIPE_SECRET_KEY.",
      });
    }
    if (resolvedProvider === "lemonsqueezy" && !lemonReady) {
      return res.status(400).json({
        msg: "LemonSqueezy API credentials are not configured on this server.",
      });
    }
    if (resolvedProvider === "sandbox" && !sandboxReady) {
      return res.status(403).json({
        msg: "Sandbox checkout is disabled in strict live payment mode.",
      });
    }
    if (!["stripe", "lemonsqueezy", "sandbox"].includes(resolvedProvider)) {
      return res.status(400).json({ msg: "Unsupported payment provider" });
    }

    const receiptNumber = generateReceiptNumber();
    const origin = getClientOrigin(req);

    // Create pending transaction first so webhook & success URL both share deterministic order ID
    const tx = await CreditTransaction.create({
      userId: user._id,
      transactionType: "purchase",
      provider: resolvedProvider,
      packageId: pkg.id,
      packageName: `${pkg.name} (${pkg.credits} Credits)`,
      creditsDelta: pkg.credits,
      grantsPro: Boolean(pkg.grantsPro),
      amountCents: pkg.priceCents,
      currency: pkg.currency,
      status: "pending",
      receiptNumber,
      notes: pkg.description,
    });

    // 1. Live Stripe Checkout Session (dynamic payment methods managed via Stripe Dashboard)
    if (resolvedProvider === "stripe") {
      let session;
      try {
        session = await stripe.checkout.sessions.create({
          mode: "payment",
          customer_email: user.email,
          line_items: [
            {
              price_data: {
                currency: pkg.currency.toLowerCase(),
                product_data: {
                  name: `SkillSwap ${pkg.name} — ${pkg.credits} Skill Credits`,
                  description: pkg.description,
                },
                unit_amount: pkg.priceCents,
              },
              quantity: 1,
            },
          ],
          metadata: {
            orderId: String(tx._id),
            userId: String(user._id),
            packageId: pkg.id,
            credits: String(pkg.credits),
            grantsPro: pkg.grantsPro ? "true" : "false",
          },
          success_url: `${origin}/credits?checkout=success&transactionId=${tx._id}&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${origin}/credits?checkout=cancelled&transactionId=${tx._id}`,
        });
      } catch (stripeErr) {
        tx.status = "failed";
        tx.notes = stripeErr.message || "Stripe checkout session initialization failed";
        await tx.save();
        return res.status(stripeErr.statusCode || 502).json({
          msg: stripeErr.message || "Failed to initialize Stripe checkout session",
        });
      }

      tx.externalSessionId = session.id;
      await tx.save();

      return res.status(201).json({
        provider: "stripe",
        checkoutUrl: session.url,
        sessionId: session.id,
        transactionId: tx._id,
        receiptNumber: tx.receiptNumber,
        package: pkg,
      });
    }

    // 2. Live LemonSqueezy Hosted Checkout
    if (resolvedProvider === "lemonsqueezy") {
      const variantId = process.env[pkg.lemonVariantEnvKey];
      if (!variantId) {
        tx.status = "failed";
        tx.notes = `Missing variant env var ${pkg.lemonVariantEnvKey}`;
        await tx.save();
        return res.status(400).json({
          msg: `LemonSqueezy variant ID (${pkg.lemonVariantEnvKey}) is not configured.`,
        });
      }

      const lemonRes = await fetch("https://api.lemonsqueezy.com/v1/checkouts", {
        method: "POST",
        headers: {
          Accept: "application/vnd.api+json",
          "Content-Type": "application/vnd.api+json",
          Authorization: `Bearer ${process.env.LEMONSQUEEZY_API_KEY}`,
        },
        body: JSON.stringify({
          data: {
            type: "checkouts",
            attributes: {
              checkout_options: {
                embed: false,
                media: false,
              },
              checkout_data: {
                email: user.email,
                name: user.name,
                custom: {
                  order_id: String(tx._id),
                  user_id: String(user._id),
                  package_id: pkg.id,
                },
              },
              product_options: {
                redirect_url: `${origin}/credits?checkout=success&transactionId=${tx._id}`,
              },
            },
            relationships: {
              store: {
                data: {
                  type: "stores",
                  id: String(process.env.LEMONSQUEEZY_STORE_ID),
                },
              },
              variant: {
                data: {
                  type: "variants",
                  id: String(variantId),
                },
              },
            },
          },
        }),
      });

      const lemonJson = await lemonRes.json();
      if (!lemonRes.ok || !lemonJson?.data?.attributes?.url) {
        tx.status = "failed";
        await tx.save();
        return res.status(502).json({
          msg: "Failed to initialize LemonSqueezy checkout",
        });
      }

      tx.externalSessionId = lemonJson.data.id;
      await tx.save();

      return res.status(201).json({
        provider: "lemonsqueezy",
        checkoutUrl: lemonJson.data.attributes.url,
        sessionId: lemonJson.data.id,
        transactionId: tx._id,
        receiptNumber: tx.receiptNumber,
        package: pkg,
      });
    }

    // 3. Sandbox Interactive Card / Wallet Checkout Mode
    tx.externalSessionId = `sbx_${crypto.randomBytes(8).toString("hex")}`;
    await tx.save();

    return res.status(201).json({
      provider: "sandbox",
      checkoutUrl: null,
      sessionId: tx.externalSessionId,
      transactionId: tx._id,
      receiptNumber: tx.receiptNumber,
      package: pkg,
      transaction: tx,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/payments/verify-session - Verifies and fulfills completed or sandbox sessions
exports.verifyCheckoutSession = async (req, res) => {
  try {
    const {
      transactionId,
      sessionId,
      simulateResult = "paid",
      paymentMethodLabel = "Visa •••• 4242",
    } = req.body || {};

    if (!transactionId && !sessionId) {
      return res.status(400).json({ msg: "transactionId or sessionId is required" });
    }

    const query = transactionId
      ? { _id: transactionId }
      : { externalSessionId: sessionId };

    const tx = await CreditTransaction.findOne(query);
    if (!tx) {
      return res.status(404).json({ msg: "Transaction order not found" });
    }

    if (tx.userId.toString() !== req.user.id) {
      return res.status(403).json({ msg: "You do not have access to this transaction" });
    }

    if (tx.status === "paid") {
      const user = await User.findById(req.user.id);
      return res.json({
        alreadyProcessed: true,
        status: "paid",
        transaction: tx,
        user,
      });
    }

    if (tx.provider === "stripe") {
      const stripe = getStripeClient();
      if (!stripe) {
        return res.status(400).json({ msg: "Stripe is not configured" });
      }
      const session = await stripe.checkout.sessions.retrieve(
        sessionId || tx.externalSessionId
      );
      if (session.payment_status !== "paid") {
        return res.status(402).json({
          msg: "Payment has not completed yet on Stripe",
          paymentStatus: session.payment_status,
        });
      }

      const result = await fulfillPurchaseTransaction(tx._id, {
        gatewayReference: session.payment_intent || session.id,
        paymentMethodLabel: "Stripe Card / Wallet",
      });
      return res.json({ status: "paid", ...result });
    }

    if (tx.provider === "lemonsqueezy") {
      return res.json({
        status: tx.status,
        msg: "Awaiting LemonSqueezy webhook confirmation",
        transaction: tx,
      });
    }

    // Sandbox verification path
    if (!isSandboxAllowed()) {
      return res.status(403).json({ msg: "Sandbox verification is disabled" });
    }

    if (simulateResult === "cancel") {
      tx.status = "cancelled";
      await tx.save();
      return res.json({
        status: "cancelled",
        cancelled: true,
        transaction: tx,
      });
    }

    const result = await fulfillPurchaseTransaction(tx._id, {
      gatewayReference: `SBX-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
      paymentMethodLabel: String(paymentMethodLabel).trim() || "Sandbox Card •••• 4242",
    });

    return res.json({
      status: "paid",
      ...result,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/payments/webhooks/stripe - Signed Stripe webhook handler
exports.handleStripeWebhook = async (req, res) => {
  try {
    const sig = req.headers["stripe-signature"];
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!sig || !webhookSecret) {
      return res.status(400).json({ msg: "Missing Stripe webhook signature or secret" });
    }

    const stripe = getStripeClient() || new Stripe("sk_test_webhook_verify_only");
    const rawPayload = req.rawBody || JSON.stringify(req.body);

    let event;
    try {
      event = stripe.webhooks.constructEvent(rawPayload, sig, webhookSecret);
    } catch (err) {
      return res.status(400).json({ msg: `Webhook signature verification failed: ${err.message}` });
    }

    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data.object;
      const orderId = session?.metadata?.orderId;
      let tx = orderId ? await CreditTransaction.findById(orderId) : null;
      if (!tx && session?.id) {
        tx = await CreditTransaction.findOne({ externalSessionId: session.id });
      }

      if (tx) {
        await fulfillPurchaseTransaction(tx._id, {
          externalSessionId: session.id,
          gatewayReference: session.payment_intent || session.id,
          paymentMethodLabel: "Stripe Checkout",
        });
      }
    }

    res.json({ received: true, eventType: event.type });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/payments/webhooks/lemonsqueezy - Signed LemonSqueezy webhook handler
exports.handleLemonSqueezyWebhook = async (req, res) => {
  try {
    const signature = req.headers["x-signature"];
    const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;

    if (!signature || !secret) {
      return res.status(400).json({ msg: "Missing LemonSqueezy X-Signature header or secret" });
    }

    const rawPayload = req.rawBody || Buffer.from(JSON.stringify(req.body), "utf8");
    const digest = crypto.createHmac("sha256", secret).update(rawPayload).digest("hex");

    const sigBuf = Buffer.from(String(signature), "utf8");
    const digestBuf = Buffer.from(digest, "utf8");

    if (sigBuf.length !== digestBuf.length || !crypto.timingSafeEqual(digestBuf, sigBuf)) {
      return res.status(400).json({ msg: "Invalid LemonSqueezy webhook signature" });
    }

    const eventName = req.body?.meta?.event_name;
    const customData = req.body?.meta?.custom_data || {};
    const orderStatus = req.body?.data?.attributes?.status;

    if (eventName === "order_created" && (!orderStatus || orderStatus === "paid")) {
      const orderId = customData.order_id;
      if (orderId) {
        await fulfillPurchaseTransaction(orderId, {
          gatewayReference: String(req.body?.data?.id || "LS-ORDER"),
          paymentMethodLabel: "LemonSqueezy Checkout",
        });
      }
    }

    res.json({ received: true, eventName });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// GET /api/payments/receipt/:transactionId
exports.getReceipt = async (req, res) => {
  try {
    const tx = await CreditTransaction.findById(req.params.transactionId).populate(
      "userId",
      "name email location"
    );
    if (!tx) return res.status(404).json({ msg: "Receipt not found" });

    if (tx.userId?._id?.toString() !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({ msg: "Access denied" });
    }

    res.json(tx);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

exports.fulfillPurchaseTransaction = fulfillPurchaseTransaction;
exports.recordLedgerEntry = recordLedgerEntry;
