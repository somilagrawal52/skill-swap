const ScheduledSession = require("../Models/session");
const SwapRequest = require("../Models/swaprequest");
const User = require("../Models/user");
const Notification = require("../Models/notification");
const {
  normalizeTimezone,
  isValidIanaTimezone,
  LEGACY_TZ_MAP,
  formatInTimezone,
  computeMutualSlots,
  buildIcsContent,
} = require("../utils/timezone");
const { processSessionReminders } = require("../services/reminderService");

const USER_POPULATE_FIELDS = "name email avatar headline timezone availability contactInfo location";

async function syncSwapNextSession(swapId) {
  if (!swapId) return null;
  const now = new Date();
  const nextConfirmed = await ScheduledSession.findOne({
    swapId,
    status: "confirmed",
    startTime: { $gt: now },
  }).sort({ startTime: 1 });

  await SwapRequest.findByIdAndUpdate(swapId, {
    nextSessionAt: nextConfirmed ? nextConfirmed.startTime : null,
  });
  return nextConfirmed ? nextConfirmed.startTime : null;
}

async function findConfirmedConflict(userIds, startTime, endTime, excludeSessionId = null) {
  const query = {
    status: "confirmed",
    startTime: { $lt: endTime },
    endTime: { $gt: startTime },
    $or: [
      { proposer: { $in: userIds } },
      { partner: { $in: userIds } },
    ],
  };
  if (excludeSessionId) {
    query._id = { $ne: excludeSessionId };
  }
  return ScheduledSession.findOne(query)
    .populate("proposer", "name")
    .populate("partner", "name");
}

// GET /api/sessions/availability/me
exports.getMyAvailability = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("timezone availability contactInfo");
    if (!user) return res.status(404).json({ msg: "User not found" });

    res.json({
      timezone: normalizeTimezone(user.timezone),
      rawTimezone: user.timezone || "UTC",
      availability: {
        daysOfWeek: user.availability?.daysOfWeek?.length
          ? user.availability.daysOfWeek
          : [1, 2, 3, 4, 5],
        startHour: user.availability?.startHour ?? 9,
        endHour: user.availability?.endHour ?? 18,
        slotDurationMinutes: user.availability?.slotDurationMinutes ?? 60,
        preferredCalendarUrl:
          user.availability?.preferredCalendarUrl || user.contactInfo?.calendly || "",
      },
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// PUT /api/sessions/availability/me
exports.updateMyAvailability = async (req, res) => {
  try {
    const {
      timezone,
      daysOfWeek,
      startHour,
      endHour,
      slotDurationMinutes,
      preferredCalendarUrl,
    } = req.body;

    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ msg: "User not found" });

    if (timezone !== undefined) {
      const trimmedTz = String(timezone).trim();
      const mapped = LEGACY_TZ_MAP[trimmedTz] || trimmedTz;
      if (!isValidIanaTimezone(mapped)) {
        return res.status(400).json({ msg: "Please provide a valid IANA timezone (e.g. America/New_York, Asia/Kolkata)" });
      }
      user.timezone = normalizeTimezone(mapped);
    }

    const currentAvail = user.availability ? user.availability.toObject?.() || { ...user.availability } : {};
    const nextAvail = { ...currentAvail };

    if (daysOfWeek !== undefined) {
      if (!Array.isArray(daysOfWeek) || daysOfWeek.length === 0) {
        return res.status(400).json({ msg: "Select at least one available day of the week" });
      }
      const validDays = [...new Set(daysOfWeek.map(Number))].filter(
        (d) => Number.isInteger(d) && d >= 0 && d <= 6
      );
      if (validDays.length === 0) {
        return res.status(400).json({ msg: "Invalid daysOfWeek values (expected integers 0-6)" });
      }
      nextAvail.daysOfWeek = validDays.sort((a, b) => a - b);
    }

    const resolvedStart = startHour !== undefined ? Number(startHour) : (currentAvail.startHour ?? 9);
    const resolvedEnd = endHour !== undefined ? Number(endHour) : (currentAvail.endHour ?? 18);

    if (
      !Number.isInteger(resolvedStart) ||
      !Number.isInteger(resolvedEnd) ||
      resolvedStart < 0 ||
      resolvedStart > 23 ||
      resolvedEnd < 1 ||
      resolvedEnd > 24 ||
      resolvedEnd <= resolvedStart
    ) {
      return res.status(400).json({ msg: "End hour must be later than start hour (0-24)" });
    }
    nextAvail.startHour = resolvedStart;
    nextAvail.endHour = resolvedEnd;

    if (slotDurationMinutes !== undefined) {
      const dur = Number(slotDurationMinutes);
      if (![15, 30, 45, 60, 90, 120].includes(dur)) {
        return res.status(400).json({ msg: "Slot duration must be 15, 30, 45, 60, 90, or 120 minutes" });
      }
      nextAvail.slotDurationMinutes = dur;
    }

    if (preferredCalendarUrl !== undefined) {
      const cleanUrl = String(preferredCalendarUrl).trim();
      nextAvail.preferredCalendarUrl = cleanUrl;
      user.contactInfo = {
        ...(user.contactInfo?.toObject?.() || user.contactInfo || {}),
        calendly: cleanUrl,
      };
    }

    user.availability = nextAvail;
    await user.save();

    res.json({
      msg: "Availability and timezone preferences saved",
      timezone: user.timezone,
      availability: user.availability,
      user,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// GET /api/sessions/availability/:swapId
exports.getMutualAvailability = async (req, res) => {
  try {
    const { swapId } = req.params;
    const { days = 7, durationMinutes = 60, includeFlex = "true" } = req.query;

    const swap = await SwapRequest.findById(swapId)
      .populate("fromUser", USER_POPULATE_FIELDS)
      .populate("toUser", USER_POPULATE_FIELDS);

    if (!swap) return res.status(404).json({ msg: "Swap request not found" });

    const isFrom = swap.fromUser?._id?.toString() === req.user.id;
    const isTo = swap.toUser?._id?.toString() === req.user.id;
    if (!isFrom && !isTo) {
      return res.status(403).json({ msg: "You are not a participant in this swap" });
    }

    const me = isFrom ? swap.fromUser : swap.toUser;
    const partner = isFrom ? swap.toUser : swap.fromUser;

    const now = new Date();
    const horizon = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);

    const activeStatuses = ["proposed", "rescheduled", "confirmed"];
    const [busyMe, busyPartner] = await Promise.all([
      ScheduledSession.find({
        status: { $in: activeStatuses },
        endTime: { $gt: now },
        startTime: { $lt: horizon },
        $or: [{ proposer: me._id }, { partner: me._id }],
      }).select("startTime endTime status"),
      ScheduledSession.find({
        status: { $in: activeStatuses },
        endTime: { $gt: now },
        startTime: { $lt: horizon },
        $or: [{ proposer: partner._id }, { partner: partner._id }],
      }).select("startTime endTime status"),
    ]);

    const slotsData = computeMutualSlots({
      userA: me,
      userB: partner,
      busySessionsA: busyMe,
      busySessionsB: busyPartner,
      days: Number(days) || 7,
      durationMinutes: Number(durationMinutes) || 60,
      includeFlex: includeFlex !== "false",
      fromDate: now,
    });

    const partnerBookingUrl =
      partner?.availability?.preferredCalendarUrl || partner?.contactInfo?.calendly || "";

    res.json({
      swap: {
        _id: swap._id,
        offeredSkill: swap.offeredSkill,
        requestedSkill: swap.requestedSkill,
        meetingLink: swap.meetingLink,
        status: swap.status,
      },
      me: {
        _id: me._id,
        name: me.name,
        timezone: normalizeTimezone(me.timezone),
        availability: me.availability,
      },
      partner: {
        _id: partner._id,
        name: partner.name,
        avatar: partner.avatar,
        headline: partner.headline,
        timezone: normalizeTimezone(partner.timezone),
        rawTimezone: partner.timezone,
        availability: partner.availability,
        externalBookingUrl: partnerBookingUrl,
      },
      ...slotsData,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// GET /api/sessions/summary/counts
exports.getSessionSummaryCounts = async (req, res) => {
  try {
    const now = new Date();
    const [awaitingConfirmationCount, upcomingConfirmedCount] = await Promise.all([
      ScheduledSession.countDocuments({
        partner: req.user.id,
        status: { $in: ["proposed", "rescheduled"] },
        startTime: { $gt: now },
      }),
      ScheduledSession.countDocuments({
        $or: [{ proposer: req.user.id }, { partner: req.user.id }],
        status: "confirmed",
        startTime: { $gt: now },
      }),
    ]);

    res.json({
      awaitingConfirmationCount,
      upcomingConfirmedCount,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/sessions/reminders/sync
exports.syncReminders = async (req, res) => {
  try {
    const dispatched = await processSessionReminders(req.user.id);
    res.json({
      processedCount: dispatched.length,
      dispatched,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// GET /api/sessions
exports.getMySessions = async (req, res) => {
  try {
    // Run idempotent reminder check for this user
    await processSessionReminders(req.user.id).catch(() => {});

    const { status, swapId, upcoming } = req.query;
    const filter = {
      $or: [{ proposer: req.user.id }, { partner: req.user.id }],
    };

    if (status) {
      filter.status = status;
    }
    if (swapId) {
      filter.swapId = swapId;
    }
    if (upcoming === "true") {
      filter.startTime = { $gt: new Date() };
      filter.status = { $in: ["proposed", "rescheduled", "confirmed"] };
    }

    const sessions = await ScheduledSession.find(filter)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS)
      .populate("swapId", "offeredSkill requestedSkill status exchangeType meetingLink")
      .sort({ startTime: 1 });

    res.json(sessions);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// POST /api/sessions
exports.proposeSession = async (req, res) => {
  try {
    const {
      swapId,
      startTime,
      durationMinutes = 60,
      title,
      skillTopic,
      meetingLink,
      notes,
      externalBookingUrl,
      timezone,
    } = req.body;

    if (!swapId || !startTime) {
      return res.status(400).json({ msg: "Swap ID and session startTime are required" });
    }

    const swap = await SwapRequest.findById(swapId)
      .populate("fromUser", USER_POPULATE_FIELDS)
      .populate("toUser", USER_POPULATE_FIELDS);

    if (!swap) {
      return res.status(404).json({ msg: "Swap request not found" });
    }

    const isFrom = swap.fromUser?._id?.toString() === req.user.id;
    const isTo = swap.toUser?._id?.toString() === req.user.id;
    if (!isFrom && !isTo) {
      return res.status(403).json({ msg: "You are not a participant in this swap" });
    }

    if (swap.status !== "accepted") {
      return res.status(400).json({
        msg: "Sessions can only be scheduled for active (accepted) skill swaps",
      });
    }

    const parsedStart = new Date(startTime);
    if (Number.isNaN(parsedStart.getTime())) {
      return res.status(400).json({ msg: "Invalid startTime format" });
    }

    if (parsedStart.getTime() <= Date.now()) {
      return res.status(400).json({ msg: "Session startTime must be in the future" });
    }

    const duration = Math.min(240, Math.max(15, Number(durationMinutes) || 60));
    const parsedEnd = new Date(parsedStart.getTime() + duration * 60 * 1000);

    const proposerUser = isFrom ? swap.fromUser : swap.toUser;
    const partnerUser = isFrom ? swap.toUser : swap.fromUser;

    // Check against already confirmed sessions for both users
    const conflict = await findConfirmedConflict(
      [proposerUser._id, partnerUser._id],
      parsedStart,
      parsedEnd
    );
    if (conflict) {
      return res.status(409).json({
        msg: `Time slot conflicts with an already confirmed session ("${conflict.title}"). Please select another slot.`,
      });
    }

    const defaultTopic = `${swap.offeredSkill} ↔ ${swap.requestedSkill}`;
    const resolvedTitle = title?.trim() || defaultTopic;
    const resolvedLink = (meetingLink !== undefined ? meetingLink : swap.meetingLink || "").trim();

    const session = await ScheduledSession.create({
      swapId: swap._id,
      proposer: proposerUser._id,
      partner: partnerUser._id,
      title: resolvedTitle,
      skillTopic: skillTopic?.trim() || defaultTopic,
      startTime: parsedStart,
      endTime: parsedEnd,
      durationMinutes: duration,
      proposerTimezone: normalizeTimezone(timezone || proposerUser.timezone),
      meetingLink: resolvedLink,
      notes: notes?.trim() || "",
      externalBookingUrl: externalBookingUrl?.trim() || "",
      status: "proposed",
    });

    const partnerLocalTime = formatInTimezone(parsedStart, partnerUser.timezone || "UTC");
    await Notification.create({
      userId: partnerUser._id,
      senderId: proposerUser._id,
      type: "session_proposed",
      title: "New Session Time Proposed 📅",
      message: `${proposerUser.name} proposed a ${duration}-min session for "${resolvedTitle}" on ${partnerLocalTime}.`,
      link: "/schedule",
    });

    const populated = await ScheduledSession.findById(session._id)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS)
      .populate("swapId", "offeredSkill requestedSkill status exchangeType meetingLink");

    res.status(201).json(populated);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// PUT /api/sessions/:sessionId/confirm
exports.confirmSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { meetingLink } = req.body || {};

    const session = await ScheduledSession.findById(sessionId)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS);

    if (!session) return res.status(404).json({ msg: "Scheduled session not found" });

    const isParticipant =
      session.proposer?._id?.toString() === req.user.id ||
      session.partner?._id?.toString() === req.user.id;

    if (!isParticipant) {
      return res.status(403).json({ msg: "You are not a participant in this session" });
    }

    if (session.partner?._id?.toString() !== req.user.id) {
      return res.status(403).json({
        msg: "Waiting for your partner to confirm the slot you proposed",
      });
    }

    if (!["proposed", "rescheduled"].includes(session.status)) {
      return res.status(400).json({
        msg: `Cannot confirm a session that is already ${session.status}`,
      });
    }

    // Conflict guard before locking confirmation
    const conflict = await findConfirmedConflict(
      [session.proposer._id, session.partner._id],
      session.startTime,
      session.endTime,
      session._id
    );
    if (conflict) {
      return res.status(409).json({
        msg: `This slot now overlaps a confirmed session ("${conflict.title}"). Please reschedule instead.`,
      });
    }

    session.status = "confirmed";
    session.confirmedBy = req.user.id;
    session.confirmedAt = new Date();
    if (meetingLink !== undefined && meetingLink.trim()) {
      session.meetingLink = meetingLink.trim();
    }
    await session.save();

    // Update parent SwapRequest metadata
    await syncSwapNextSession(session.swapId);
    if (session.meetingLink) {
      await SwapRequest.findOneAndUpdate(
        { _id: session.swapId, $or: [{ meetingLink: "" }, { meetingLink: { $exists: false } }] },
        { meetingLink: session.meetingLink }
      );
    }

    const proposerLocalTime = formatInTimezone(
      session.startTime,
      session.proposer?.timezone || "UTC"
    );
    await Notification.create({
      userId: session.proposer._id,
      senderId: req.user.id,
      type: "session_confirmed",
      title: "Session Confirmed! ✅",
      message: `${session.partner.name} confirmed "${session.title}" for ${proposerLocalTime}. Add it to your calendar!`,
      link: "/schedule",
    });

    const populated = await ScheduledSession.findById(session._id)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS)
      .populate("swapId", "offeredSkill requestedSkill status exchangeType meetingLink");

    res.json(populated);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// PUT /api/sessions/:sessionId/reschedule
exports.rescheduleSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { startTime, durationMinutes, meetingLink, notes, timezone } = req.body;

    if (!startTime) {
      return res.status(400).json({ msg: "New startTime is required to reschedule" });
    }

    const session = await ScheduledSession.findById(sessionId)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS);

    if (!session) return res.status(404).json({ msg: "Scheduled session not found" });

    const isProposer = session.proposer?._id?.toString() === req.user.id;
    const isPartner = session.partner?._id?.toString() === req.user.id;
    if (!isProposer && !isPartner) {
      return res.status(403).json({ msg: "You are not a participant in this session" });
    }

    if (["cancelled", "completed"].includes(session.status)) {
      return res.status(400).json({ msg: `Cannot reschedule a ${session.status} session` });
    }

    const parsedStart = new Date(startTime);
    if (Number.isNaN(parsedStart.getTime()) || parsedStart.getTime() <= Date.now()) {
      return res.status(400).json({ msg: "New session startTime must be a valid future time" });
    }

    const duration = durationMinutes
      ? Math.min(240, Math.max(15, Number(durationMinutes)))
      : session.durationMinutes || 60;
    const parsedEnd = new Date(parsedStart.getTime() + duration * 60 * 1000);

    const conflict = await findConfirmedConflict(
      [session.proposer._id, session.partner._id],
      parsedStart,
      parsedEnd,
      session._id
    );
    if (conflict) {
      return res.status(409).json({
        msg: `Requested time conflicts with confirmed session "${conflict.title}"`,
      });
    }

    const requesterUser = isProposer ? session.proposer : session.partner;
    const recipientUser = isProposer ? session.partner : session.proposer;

    session.proposer = requesterUser._id;
    session.partner = recipientUser._id;
    session.startTime = parsedStart;
    session.endTime = parsedEnd;
    session.durationMinutes = duration;
    session.proposerTimezone = normalizeTimezone(timezone || requesterUser.timezone);
    if (meetingLink !== undefined) session.meetingLink = meetingLink.trim();
    if (notes !== undefined) session.notes = notes.trim();
    session.status = "rescheduled";
    session.confirmedBy = undefined;
    session.confirmedAt = undefined;
    session.reminderSent24h = false;
    session.reminderSent1h = false;

    await session.save();
    await syncSwapNextSession(session.swapId);

    const recipientLocalTime = formatInTimezone(parsedStart, recipientUser.timezone || "UTC");
    await Notification.create({
      userId: recipientUser._id,
      senderId: requesterUser._id,
      type: "session_rescheduled",
      title: "Session Rescheduled 🔄",
      message: `${requesterUser.name} proposed a new time for "${session.title}": ${recipientLocalTime}. Please review & confirm.`,
      link: "/schedule",
    });

    const populated = await ScheduledSession.findById(session._id)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS)
      .populate("swapId", "offeredSkill requestedSkill status exchangeType meetingLink");

    res.json(populated);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// PUT /api/sessions/:sessionId/cancel
exports.cancelSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { cancelReason } = req.body || {};

    const session = await ScheduledSession.findById(sessionId)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS);

    if (!session) return res.status(404).json({ msg: "Scheduled session not found" });

    const isProposer = session.proposer?._id?.toString() === req.user.id;
    const isPartner = session.partner?._id?.toString() === req.user.id;
    if (!isProposer && !isPartner) {
      return res.status(403).json({ msg: "You are not a participant in this session" });
    }

    if (["cancelled", "completed"].includes(session.status)) {
      return res.status(400).json({ msg: `Session is already ${session.status}` });
    }

    session.status = "cancelled";
    session.cancelledBy = req.user.id;
    session.cancelReason = cancelReason?.trim() || "";
    await session.save();

    await syncSwapNextSession(session.swapId);

    const actor = isProposer ? session.proposer : session.partner;
    const recipient = isProposer ? session.partner : session.proposer;

    await Notification.create({
      userId: recipient._id,
      senderId: actor._id,
      type: "session_cancelled",
      title: "Scheduled Session Cancelled",
      message: `${actor.name} cancelled the session "${session.title}"${session.cancelReason ? ` (${session.cancelReason})` : ""}.`,
      link: "/schedule",
    });

    const populated = await ScheduledSession.findById(session._id)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS)
      .populate("swapId", "offeredSkill requestedSkill status exchangeType meetingLink");

    res.json(populated);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// PUT /api/sessions/:sessionId/complete
exports.completeSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = await ScheduledSession.findById(sessionId);
    if (!session) return res.status(404).json({ msg: "Scheduled session not found" });

    const isParticipant =
      session.proposer.toString() === req.user.id ||
      session.partner.toString() === req.user.id;

    if (!isParticipant) {
      return res.status(403).json({ msg: "You are not a participant in this session" });
    }

    if (session.status === "cancelled") {
      return res.status(400).json({ msg: "Cannot mark a cancelled session as completed" });
    }

    session.status = "completed";
    await session.save();
    await syncSwapNextSession(session.swapId);

    const populated = await ScheduledSession.findById(session._id)
      .populate("proposer", USER_POPULATE_FIELDS)
      .populate("partner", USER_POPULATE_FIELDS)
      .populate("swapId", "offeredSkill requestedSkill status exchangeType meetingLink");

    res.json(populated);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};

// GET /api/sessions/:sessionId/ics
exports.downloadSessionIcs = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = await ScheduledSession.findById(sessionId)
      .populate("proposer", "name email timezone")
      .populate("partner", "name email timezone");

    if (!session) return res.status(404).json({ msg: "Scheduled session not found" });

    const isParticipant =
      session.proposer?._id?.toString() === req.user.id ||
      session.partner?._id?.toString() === req.user.id;

    if (!isParticipant) {
      return res.status(403).json({ msg: "Access denied" });
    }

    const appUrl =
      process.env.RENDER_EXTERNAL_URL ||
      `${req.protocol}://${req.get("host")}`;

    const icsData = buildIcsContent(session, { appUrl });

    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="skillswap-session-${session._id}.ics"`
    );
    res.send(icsData);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
};
