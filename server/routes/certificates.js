const router = require("express").Router();
const auth = require("../middlewares/authMiddleware");
const {
  getCertificateById,
  getUserCertificates,
  getMyCertificates,
  getCertificatesBySwap,
  backfillCertificates,
} = require("../controllers/certificateController");

// Protected endpoints (must precede parameterized routes)
router.get("/mine", auth, getMyCertificates);
router.get("/swap/:swapId", auth, getCertificatesBySwap);
router.post("/backfill", auth, backfillCertificates);

// Public endpoints
router.get("/user/:userId", getUserCertificates);
router.get("/:certificateId", getCertificateById);

module.exports = router;
