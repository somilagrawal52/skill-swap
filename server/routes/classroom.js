const router = require("express").Router();
const auth = require("../middlewares/authMiddleware");
const {
  getClassroomRoom,
  addWhiteboardStroke,
  clearWhiteboard,
  updateScratchpad,
  notifyPartnerToJoin,
} = require("../controllers/classroomController");

router.get("/:swapId", auth, getClassroomRoom);
router.post("/:swapId/whiteboard/stroke", auth, addWhiteboardStroke);
router.delete("/:swapId/whiteboard", auth, clearWhiteboard);
router.put("/:swapId/scratchpad", auth, updateScratchpad);
router.post("/:swapId/notify", auth, notifyPartnerToJoin);

module.exports = router;
