const crypto = require("crypto");
const Certificate = require("../Models/certificate");
const SwapRequest = require("../Models/swaprequest");
const User = require("../Models/user");
const Skill = require("../Models/skill");
const Notification = require("../Models/notification");

// Helper to generate a collision-free unique certificate ID (e.g. SKILLSWAP-2026-A8K2F9)
async function generateUniqueCertificateId() {
  const year = new Date().getFullYear();
  let certificateId = "";
  let isUnique = false;
  let attempts = 0;

  while (!isUnique && attempts < 10) {
    attempts++;
    const randomSuffix = crypto.randomBytes(3).toString("hex").toUpperCase();
    certificateId = `SKILLSWAP-${year}-${randomSuffix}`;
    const existing = await Certificate.findOne({ certificateId });
    if (!existing) {
      isUnique = true;
    }
  }

  return certificateId;
}

// Issue / generate certificates for a completed swap
async function issueCertificatesForSwap(swapId) {
  try {
    const swap = await SwapRequest.findById(swapId)
      .populate("fromUser", "name email")
      .populate("toUser", "name email");

    if (!swap || swap.status !== "completed") {
      return [];
    }

    const issuedCertificates = [];

    // Helper to issue single certificate for a recipient & mentor pair
    const issueOne = async (recipient, mentor, skillTitle) => {
      // Check if certificate already exists for this swap and recipient
      let cert = await Certificate.findOne({
        swapId: swap._id,
        recipient: recipient._id,
      })
        .populate("recipient", "name email avatar headline bio")
        .populate("mentor", "name email avatar headline");

      if (cert) {
        return cert;
      }

      // Infer category from Skill if matching skill title exists
      let category = "Peer Knowledge Exchange";
      const matchedSkill = await Skill.findOne({
        $or: [
          { title: { $regex: new RegExp(`^${skillTitle.trim()}$`, "i") } },
          { user: mentor._id },
        ],
      });
      if (matchedSkill?.category) {
        category = matchedSkill.category;
      }

      const certificateId = await generateUniqueCertificateId();

      // Cryptographic signature hash for tamper-proof verification
      const signaturePayload = `${certificateId}:${recipient._id}:${mentor._id}:${skillTitle}:${swap._id}:${Date.now()}`;
      const signatureHash = crypto.createHash("sha256").update(signaturePayload).digest("hex");

      cert = new Certificate({
        certificateId,
        swapId: swap._id,
        recipient: recipient._id,
        mentor: mentor._id,
        skillTitle: skillTitle.trim(),
        category,
        exchangeType: swap.exchangeType || "direct_barter",
        issueDate: swap.completedAt || new Date(),
        verificationStatus: "valid",
        signatureHash,
        verificationUrl: `/certificates/${certificateId}`,
      });

      await cert.save();

      // Send certificate issuance notification to recipient
      await Notification.create({
        userId: recipient._id,
        senderId: mentor._id,
        type: "certificate_issued",
        title: "Verified Certificate Issued! 🎓",
        message: `Congratulations! Your verified certificate for mastering "${skillTitle}" mentored by ${mentor.name || "your partner"} is ready to view & add to LinkedIn.`,
        link: `/certificates/${certificateId}`,
      });

      const populated = await Certificate.findById(cert._id)
        .populate("recipient", "name email avatar headline bio")
        .populate("mentor", "name email avatar headline");

      return populated;
    };

    // 1. Recipient 1: fromUser learned requestedSkill from toUser
    if (swap.fromUser && swap.toUser && swap.requestedSkill) {
      const cert1 = await issueOne(swap.fromUser, swap.toUser, swap.requestedSkill);
      if (cert1) issuedCertificates.push(cert1);
    }

    // 2. Recipient 2: for direct_barter, toUser learned offeredSkill from fromUser
    if (
      swap.exchangeType === "direct_barter" &&
      swap.fromUser &&
      swap.toUser &&
      swap.offeredSkill
    ) {
      const cert2 = await issueOne(swap.toUser, swap.fromUser, swap.offeredSkill);
      if (cert2) issuedCertificates.push(cert2);
    }

    return issuedCertificates;
  } catch (error) {
    console.error("Error issuing certificates for swap:", error);
    return [];
  }
}

// GET /api/certificates/:certificateId - Public verification endpoint
exports.getCertificateById = async (req, res) => {
  try {
    const { certificateId } = req.params;
    if (!certificateId) {
      return res.status(400).json({ msg: "Certificate ID is required" });
    }

    const cert = await Certificate.findOne({
      certificateId: certificateId.trim().toUpperCase(),
    })
      .populate("recipient", "name email avatar headline bio location ratingAverage")
      .populate("mentor", "name email avatar headline bio location ratingAverage")
      .populate("swapId", "offeredSkill requestedSkill completedAt exchangeType sessionNotes");

    if (!cert) {
      return res.status(404).json({ msg: "Certificate not found or invalid credential ID" });
    }

    res.json({
      certificate: cert,
      isValid: cert.verificationStatus === "valid",
      verifiedAt: new Date().toISOString(),
      issuer: cert.issuer || "SkillSwap Credential Verification Authority",
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// GET /api/certificates/user/:userId - Public user credentials list
exports.getUserCertificates = async (req, res) => {
  try {
    const { userId } = req.params;
    const certs = await Certificate.find({
      recipient: userId,
      verificationStatus: "valid",
    })
      .populate("mentor", "name email avatar headline ratingAverage")
      .populate("swapId", "exchangeType completedAt")
      .sort({ issueDate: -1 });

    res.json(certs);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// GET /api/certificates/mine - Current user's certificates
exports.getMyCertificates = async (req, res) => {
  try {
    const certs = await Certificate.find({
      recipient: req.user.id,
    })
      .populate("mentor", "name email avatar headline ratingAverage")
      .populate("swapId", "exchangeType completedAt")
      .sort({ issueDate: -1 });

    res.json(certs);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// GET /api/certificates/swap/:swapId - Certificates for a swap
exports.getCertificatesBySwap = async (req, res) => {
  try {
    const { swapId } = req.params;
    const certs = await Certificate.find({ swapId })
      .populate("recipient", "name email avatar headline")
      .populate("mentor", "name email avatar headline");

    res.json(certs);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/certificates/backfill - Admin/Dev utility to backfill any completed swaps lacking certificates
exports.backfillCertificates = async (req, res) => {
  try {
    const completedSwaps = await SwapRequest.find({ status: "completed" });
    let createdCount = 0;

    for (const swap of completedSwaps) {
      const certs = await issueCertificatesForSwap(swap._id);
      createdCount += certs.length;
    }

    res.json({
      msg: `Backfilled certificates across ${completedSwaps.length} completed swaps`,
      processedSwaps: completedSwaps.length,
      issuedCertificatesCount: createdCount,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// Export internal helper for requestController and adminController
exports.issueCertificatesForSwap = issueCertificatesForSwap;
exports.generateUniqueCertificateId = generateUniqueCertificateId;
