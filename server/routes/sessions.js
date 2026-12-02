const router = require("express").Router();
const auth = require("../middlewares/authMiddleware");
const {
  getMyAvailability,
  updateMyAvailability,
  getMutualAvailability,
  getSessionSummaryCounts,
  syncReminders,
  getMySessions,
  proposeSession,
  confirmSession,
  rescheduleSession,
  cancelSession,
  completeSession,
  downloadSessionIcs,
} = require("../controllers/sessionController");

// Static & availability routes (must precede :sessionId routes)
router.get("/availability/me", auth, getMyAvailability);
router.put("/availability/me", auth, updateMyAvailability);
router.get("/availability/:swapId", auth, getMutualAvailability);
router.get("/summary/counts", auth, getSessionSummaryCounts);
router.post("/reminders/sync", auth, syncReminders);

// Session CRUD & Lifecycle
router.get("/", auth, getMySessions);
router.post("/", auth, proposeSession);
router.get("/:sessionId/ics", auth, downloadSessionIcs);
router.put("/:sessionId/confirm", auth, confirmSession);
router.put("/:sessionId/reschedule", auth, rescheduleSession);
router.put("/:sessionId/cancel", auth, cancelSession);
router.put("/:sessionId/complete", auth, completeSession);

module.exports = router;
