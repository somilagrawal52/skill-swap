const mongoose = require("mongoose");

const CreditTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    transactionType: {
      type: String,
      enum: ["purchase", "swap_earn", "swap_spend", "admin_adjustment", "refund"],
      default: "purchase",
      index: true,
    },
    provider: {
      type: String,
      enum: ["stripe", "lemonsqueezy", "sandbox", "platform"],
      default: "sandbox",
    },
    packageId: {
      type: String,
      default: "",
      trim: true,
    },
    packageName: {
      type: String,
      required: true,
      trim: true,
    },
    creditsDelta: {
      type: Number,
      required: true,
    },
    grantsPro: {
      type: Boolean,
      default: false,
    },
    amountCents: {
      type: Number,
      default: 0,
      min: 0,
    },
    currency: {
      type: String,
      default: "USD",
      uppercase: true,
    },
    status: {
      type: String,
      enum: ["pending", "paid", "cancelled", "failed", "refunded"],
      default: "pending",
      index: true,
    },
    receiptNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    externalSessionId: {
      type: String,
      trim: true,
      sparse: true,
      index: true,
    },
    gatewayReference: {
      type: String,
      default: "",
      trim: true,
    },
    paymentMethodLabel: {
      type: String,
      default: "",
      trim: true,
    },
    swapId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SwapRequest",
    },
    notes: {
      type: String,
      default: "",
      trim: true,
    },
    paidAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

CreditTransactionSchema.index({ userId: 1, createdAt: -1 });
CreditTransactionSchema.index({ transactionType: 1, status: 1 });

module.exports = mongoose.model("CreditTransaction", CreditTransactionSchema);
