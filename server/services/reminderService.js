const ScheduledSession = require("../Models/session");
const Notification = require("../Models/notification");
const { formatInTimezone } = require("../utils/timezone");

let reminderInterval = null;

/**
 * Checks upcoming confirmed sessions and dispatches idempotent 24h and 1h reminders
 * formatted in each participant's configured timezone.
 */
async function processSessionReminders(filterUserId = null) {
  const now = new Date();
  const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const in1Hour = new Date(now.getTime() + 60 * 60 * 1000);

  const query = {
    status: "confirmed",
    startTime: { $gt: now, $lte: in24Hours },
    $or: [{ reminderSent24h: false }, { reminderSent1h: false }],
  };

  if (filterUserId) {
    query.$and = [
      {
        $or: [{ proposer: filterUserId }, { partner: filterUserId }],
      },
    ];
  }

  const candidates = await ScheduledSession.find(query)
    .populate("proposer", "name timezone")
    .populate("partner", "name timezone");

  const dispatched = [];

  for (const session of candidates) {
    const startMs = new Date(session.startTime).getTime();
    const isWithin1h = startMs <= in1Hour.getTime();

    if (isWithin1h && !session.reminderSent1h) {
      // Atomic guard to prevent duplicate reminders under concurrent requests
      const updated = await ScheduledSession.findOneAndUpdate(
        { _id: session._id, reminderSent1h: false },
        { reminderSent1h: true, reminderSent24h: true },
        { new: true }
      );
      if (updated) {
        const participants = [
          { recipient: session.proposer, other: session.partner },
          { recipient: session.partner, other: session.proposer },
        ];

        for (const { recipient, other } of participants) {
          if (!recipient?._id) continue;
          const localTime = formatInTimezone(session.startTime, recipient.timezone || "UTC");
          await Notification.create({
            userId: recipient._id,
            senderId: other?._id,
            type: "session_reminder",
            title: "Session Starting Soon (< 1 Hour) ⏰",
            message: `Your SkillSwap session "${session.title}" with ${other?.name || "your partner"} starts at ${localTime}.`,
            link: "/schedule",
          });
        }

        dispatched.push({ sessionId: session._id, tier: "1h" });
      }
      continue;
    }

    if (!isWithin1h && !session.reminderSent24h) {
      const updated = await ScheduledSession.findOneAndUpdate(
        { _id: session._id, reminderSent24h: false },
        { reminderSent24h: true },
        { new: true }
      );
      if (updated) {
        const participants = [
          { recipient: session.proposer, other: session.partner },
          { recipient: session.partner, other: session.proposer },
        ];

        for (const { recipient, other } of participants) {
          if (!recipient?._id) continue;
          const localTime = formatInTimezone(session.startTime, recipient.timezone || "UTC");
          await Notification.create({
            userId: recipient._id,
            senderId: other?._id,
            type: "session_reminder",
            title: "Upcoming SkillSwap Session Tomorrow 📅",
            message: `Reminder: Your session "${session.title}" with ${other?.name || "your partner"} is scheduled for ${localTime}.`,
            link: "/schedule",
          });
        }

        dispatched.push({ sessionId: session._id, tier: "24h" });
      }
    }
  }

  return dispatched;
}

function startReminderScheduler() {
  if (reminderInterval || process.env.NODE_ENV === "test") return;

  // Poll every 5 minutes cleanly without keeping the process alive on shutdown
  reminderInterval = setInterval(() => {
    processSessionReminders().catch((err) => {
      console.error("Session reminder scheduler error:", err.message);
    });
  }, 5 * 60 * 1000);

  if (typeof reminderInterval.unref === "function") {
    reminderInterval.unref();
  }
}

function stopReminderScheduler() {
  if (reminderInterval) {
    clearInterval(reminderInterval);
    reminderInterval = null;
  }
}

module.exports = {
  processSessionReminders,
  startReminderScheduler,
  stopReminderScheduler,
};
