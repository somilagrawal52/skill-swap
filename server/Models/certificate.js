const mongoose = require("mongoose");

const CertificateSchema = new mongoose.Schema(
  {
    certificateId: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    swapId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SwapRequest",
      required: true,
      index: true,
    },
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    mentor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    skillTitle: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      default: "Knowledge Exchange",
      trim: true,
    },
    exchangeType: {
      type: String,
      enum: ["direct_barter", "credit_exchange"],
      default: "direct_barter",
    },
    issueDate: {
      type: Date,
      default: Date.now,
    },
    verificationStatus: {
      type: String,
      enum: ["valid", "revoked"],
      default: "valid",
    },
    rating: {
      type: Number,
      min: 1,
      max: 5,
    },
    signatureHash: {
      type: String,
      trim: true,
    },
    issuer: {
      type: String,
      default: "SkillSwap Credential Verification Authority",
    },
    verificationUrl: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

// Prevent duplicate certificates for the same recipient on the same swap
CertificateSchema.index({ swapId: 1, recipient: 1 }, { unique: true });
CertificateSchema.index({ recipient: 1, issueDate: -1 });

module.exports = mongoose.model("Certificate", CertificateSchema);
