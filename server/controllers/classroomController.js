const crypto = require("crypto");
const ClassroomRoom = require("../Models/classroom");
const SwapRequest = require("../Models/swaprequest");
const Notification = require("../Models/notification");

const DEFAULT_ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
];

const USER_FIELDS = "name email avatar headline location timezone ratingAverage";

function generateRoomCode() {
  return `ROOM-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

async function authorizeSwapParticipant(swapId, userId) {
  const swap = await SwapRequest.findById(swapId)
    .populate("fromUser", USER_FIELDS)
    .populate("toUser", USER_FIELDS);

  if (!swap) {
    return { errorStatus: 404, errorMsg: "Swap not found" };
  }

  const isFrom = swap.fromUser?._id?.toString() === userId;
  const isTo = swap.toUser?._id?.toString() === userId;
  if (!isFrom && !isTo) {
    return { errorStatus: 403, errorMsg: "You are not a participant in this swap classroom" };
  }

  if (!["accepted", "completed"].includes(swap.status)) {
    return {
      errorStatus: 400,
      errorMsg: "Video classrooms are available once a swap proposal is accepted",
    };
  }

  const me = isFrom ? swap.fromUser : swap.toUser;
  const partner = isFrom ? swap.toUser : swap.fromUser;
  return { swap, me, partner };
}

async function getOrCreateClassroomRoom(swap) {
  let room = await ClassroomRoom.findOne({ swapId: swap._id });
  if (!room) {
    room = await ClassroomRoom.create({
      swapId: swap._id,
      roomCode: generateRoomCode(),
      scratchpad: {
        content: `# ${swap.offeredSkill} ↔ ${swap.requestedSkill}\n\nWelcome to your live SkillSwap collaboration pad!\nUse this space to share code snippets, links, and key takeaways.\n`,
        language: "markdown",
      },
    });
  }
  return room;
}

// GET /api/classroom/:swapId - Fetch or initialize classroom workspace & ICE servers
exports.getClassroomRoom = async (req, res) => {
  try {
    const { swapId } = req.params;
    const authResult = await authorizeSwapParticipant(swapId, req.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ msg: authResult.errorMsg });
    }

    const { swap, me, partner } = authResult;
    const room = await getOrCreateClassroomRoom(swap);

    res.json({
      room,
      swap: {
        _id: swap._id,
        offeredSkill: swap.offeredSkill,
        requestedSkill: swap.requestedSkill,
        exchangeType: swap.exchangeType,
        status: swap.status,
        sessionNotes: swap.sessionNotes,
        meetingLink: swap.meetingLink,
        nextSessionAt: swap.nextSessionAt,
      },
      me,
      partner,
      iceServers: DEFAULT_ICE_SERVERS,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/classroom/:swapId/whiteboard/stroke - Persist a stroke via REST fallback
exports.addWhiteboardStroke = async (req, res) => {
  try {
    const { swapId } = req.params;
    const authResult = await authorizeSwapParticipant(swapId, req.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ msg: authResult.errorMsg });
    }

    const { id, tool = "pen", color = "#4f46e5", width = 3, points = [], text = "" } = req.body || {};
    if ((!Array.isArray(points) || points.length === 0) && !text?.trim()) {
      return res.status(400).json({ msg: "Stroke points or text content is required" });
    }

    const room = await getOrCreateClassroomRoom(authResult.swap);
    const stroke = {
      id: id || crypto.randomUUID(),
      tool,
      color,
      width: Math.min(40, Math.max(1, Number(width) || 3)),
      points,
      text: text || "",
      authorId: req.user.id,
      createdAt: new Date(),
    };

    room.strokes.push(stroke);
    if (room.strokes.length > 500) {
      room.strokes = room.strokes.slice(-500);
    }
    room.lastActiveAt = new Date();
    await room.save();

    res.status(201).json({ stroke, totalStrokes: room.strokes.length });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// DELETE /api/classroom/:swapId/whiteboard - Clear whiteboard strokes
exports.clearWhiteboard = async (req, res) => {
  try {
    const { swapId } = req.params;
    const authResult = await authorizeSwapParticipant(swapId, req.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ msg: authResult.errorMsg });
    }

    const room = await getOrCreateClassroomRoom(authResult.swap);
    room.strokes = [];
    room.lastActiveAt = new Date();
    await room.save();

    res.json({ msg: "Whiteboard cleared", strokes: [] });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// PUT /api/classroom/:swapId/scratchpad - Update collaborative code/lesson pad
exports.updateScratchpad = async (req, res) => {
  try {
    const { swapId } = req.params;
    const authResult = await authorizeSwapParticipant(swapId, req.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ msg: authResult.errorMsg });
    }

    const { content = "", language } = req.body || {};
    const room = await getOrCreateClassroomRoom(authResult.swap);

    room.scratchpad = {
      content: String(content),
      language: language || room.scratchpad?.language || "markdown",
      updatedBy: req.user.id,
      updatedAt: new Date(),
    };
    room.lastActiveAt = new Date();
    await room.save();

    res.json({ scratchpad: room.scratchpad });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/classroom/:swapId/notify - Ring/Invite partner to enter live video classroom
exports.notifyPartnerToJoin = async (req, res) => {
  try {
    const { swapId } = req.params;
    const authResult = await authorizeSwapParticipant(swapId, req.user.id);
    if (authResult.errorStatus) {
      return res.status(authResult.errorStatus).json({ msg: authResult.errorMsg });
    }

    const { swap, me, partner } = authResult;
    const notification = await Notification.create({
      userId: partner._id,
      senderId: me._id,
      type: "classroom_invite",
      title: `${me.name} is waiting in the Video Classroom! 🎥`,
      message: `Join the live WebRTC Video & Whiteboard session for "${swap.offeredSkill} ↔ ${swap.requestedSkill}".`,
      link: `/classroom/${swap._id}`,
    });

    res.status(201).json({
      msg: `Live classroom invitation sent to ${partner.name}`,
      notification,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

exports.authorizeSwapParticipant = authorizeSwapParticipant;
exports.getOrCreateClassroomRoom = getOrCreateClassroomRoom;
