// Timezone normalization, mutual slot matching, and RFC 5545 ICS calendar helpers

const LEGACY_TZ_MAP = {
  UTC: "UTC",
  "UTC+0": "UTC",
  "GMT (UTC+0)": "Europe/London",
  GMT: "Europe/London",
  "CET (UTC+1)": "Europe/Stockholm",
  CET: "Europe/Stockholm",
  "CEST (UTC+2)": "Europe/Berlin",
  CEST: "Europe/Berlin",
  "EET (UTC+2)": "Europe/Athens",
  EET: "Europe/Athens",
  "IST (UTC+5:30)": "Asia/Kolkata",
  IST: "Asia/Kolkata",
  "EST (UTC-5)": "America/New_York",
  EST: "America/New_York",
  "EDT (UTC-4)": "America/New_York",
  "CST (UTC-6)": "America/Chicago",
  CST: "America/Chicago",
  "CDT (UTC-5)": "America/Chicago",
  "MST (UTC-7)": "America/Denver",
  MST: "America/Denver",
  "PST (UTC-8)": "America/Los_Angeles",
  PST: "America/Los_Angeles",
  "PDT (UTC-7)": "America/Los_Angeles",
  "JST (UTC+9)": "Asia/Tokyo",
  JST: "Asia/Tokyo",
  "SGT (UTC+8)": "Asia/Singapore",
  SGT: "Asia/Singapore",
  "AEST (UTC+10)": "Australia/Sydney",
  AEST: "Australia/Sydney",
};

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function isValidIanaTimezone(tz) {
  if (!tz || typeof tz !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

function normalizeTimezone(tz) {
  if (!tz || typeof tz !== "string" || !tz.trim()) return "UTC";
  const trimmed = tz.trim();

  if (LEGACY_TZ_MAP[trimmed]) {
    return LEGACY_TZ_MAP[trimmed];
  }

  const upper = trimmed.toUpperCase();
  for (const [key, iana] of Object.entries(LEGACY_TZ_MAP)) {
    if (upper === key.toUpperCase()) return iana;
  }

  if (isValidIanaTimezone(trimmed)) {
    return new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).resolvedOptions().timeZone || trimmed;
  }

  // Fuzzy prefix fallbacks (e.g. "CET", "IST", "PST" inside free-form string)
  if (upper.includes("IST")) return "Asia/Kolkata";
  if (upper.includes("CET")) return "Europe/Stockholm";
  if (upper.includes("EST")) return "America/New_York";
  if (upper.includes("CST")) return "America/Chicago";
  if (upper.includes("PST")) return "America/Los_Angeles";
  if (upper.includes("GMT")) return "Europe/London";

  return "UTC";
}

function getLocalParts(dateInput, timeZone = "UTC") {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const tz = normalizeTimezone(timeZone);

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  });

  const parts = formatter.formatToParts(date);
  const map = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }

  const hourNum = Number(map.hour) === 24 ? 0 : Number(map.hour);
  const minuteNum = Number(map.minute);
  const weekdayNum = WEEKDAY_MAP[map.weekday] ?? 0;

  return {
    timeZone: tz,
    tzAbbr: map.timeZoneName || tz,
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    weekday: weekdayNum,
    weekdayLabel: map.weekday,
    hour: hourNum,
    minute: minuteNum,
    minutesFromMidnight: hourNum * 60 + minuteNum,
    isoDate: `${map.year}-${map.month}-${map.day}`,
    formatted: formatInTimezone(date, tz),
  };
}

function formatInTimezone(dateInput, timeZone = "UTC") {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const tz = normalizeTimezone(timeZone);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

function hasOverlap(slotStartMs, slotEndMs, busyIntervals) {
  return busyIntervals.some((b) => {
    const bStart = new Date(b.startTime).getTime();
    const bEnd = new Date(b.endTime).getTime();
    return slotStartMs < bEnd && slotEndMs > bStart;
  });
}

function getUserWindow(user) {
  const avail = user?.availability || {};
  const days =
    Array.isArray(avail.daysOfWeek) && avail.daysOfWeek.length > 0
      ? avail.daysOfWeek
      : [1, 2, 3, 4, 5];
  const startHour = typeof avail.startHour === "number" ? avail.startHour : 9;
  const endHour = typeof avail.endHour === "number" ? avail.endHour : 18;
  return {
    timezone: normalizeTimezone(user?.timezone),
    daysOfWeek: days,
    startHour: Math.max(0, Math.min(23, startHour)),
    endHour: Math.max(1, Math.min(24, endHour)),
  };
}

function computeMutualSlots({
  userA,
  userB,
  busySessionsA = [],
  busySessionsB = [],
  days = 7,
  durationMinutes = 60,
  includeFlex = false,
  fromDate = new Date(),
}) {
  const winA = getUserWindow(userA);
  const winB = getUserWindow(userB);

  const safeDays = Math.min(14, Math.max(1, Number(days) || 7));
  const safeDuration = Math.min(180, Math.max(30, Number(durationMinutes) || 60));
  const durationMs = safeDuration * 60 * 1000;

  // Start from next whole UTC hour at least 60 minutes in the future
  const startBase = new Date(fromDate.getTime() + 60 * 60 * 1000);
  startBase.setUTCMinutes(0, 0, 0);

  const totalHours = safeDays * 24;
  const idealSlots = [];
  const flexSlots = [];

  for (let h = 0; h < totalHours; h++) {
    const slotStart = new Date(startBase.getTime() + h * 60 * 60 * 1000);
    const slotEnd = new Date(slotStart.getTime() + durationMs);
    const startMs = slotStart.getTime();
    const endMs = slotEnd.getTime();

    // Conflict detection against both partners' scheduled sessions
    if (hasOverlap(startMs, endMs, busySessionsA) || hasOverlap(startMs, endMs, busySessionsB)) {
      continue;
    }

    const partsA = getLocalParts(slotStart, winA.timezone);
    const partsB = getLocalParts(slotStart, winB.timezone);

    const aFitsHours =
      winA.daysOfWeek.includes(partsA.weekday) &&
      partsA.minutesFromMidnight >= winA.startHour * 60 &&
      partsA.minutesFromMidnight + safeDuration <= winA.endHour * 60;

    const bFitsHours =
      winB.daysOfWeek.includes(partsB.weekday) &&
      partsB.minutesFromMidnight >= winB.startHour * 60 &&
      partsB.minutesFromMidnight + safeDuration <= winB.endHour * 60;

    if (aFitsHours && bFitsHours) {
      idealSlots.push({
        startTime: slotStart.toISOString(),
        endTime: slotEnd.toISOString(),
        durationMinutes: safeDuration,
        matchQuality: "ideal",
        userLocal: partsA,
        partnerLocal: partsB,
      });
    } else if (includeFlex) {
      // Reasonable waking hours (07:00 - 22:00 local) for international partners
      const aReasonable =
        partsA.minutesFromMidnight >= 7 * 60 && partsA.minutesFromMidnight + safeDuration <= 22 * 60;
      const bReasonable =
        partsB.minutesFromMidnight >= 7 * 60 && partsB.minutesFromMidnight + safeDuration <= 22 * 60;

      if (aReasonable && bReasonable && (aFitsHours || bFitsHours)) {
        flexSlots.push({
          startTime: slotStart.toISOString(),
          endTime: slotEnd.toISOString(),
          durationMinutes: safeDuration,
          matchQuality: "flexible",
          userLocal: partsA,
          partnerLocal: partsB,
        });
      }
    }
  }

  return {
    userTimezone: winA.timezone,
    partnerTimezone: winB.timezone,
    userAvailability: winA,
    partnerAvailability: winB,
    idealSlots: idealSlots.slice(0, 48),
    flexSlots: flexSlots.slice(0, 24),
  };
}

function escapeIcsText(text = "") {
  return String(text)
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function formatIcsUtcDate(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function buildIcsContent(session, { appUrl = "https://skillswap-platform-tbhb.onrender.com" } = {}) {
  const proposerName = session.proposer?.name || "Swap Proposer";
  const partnerName = session.partner?.name || "Swap Partner";
  const summary = `SkillSwap: ${session.title}`;
  const location = session.meetingLink || `${appUrl}/schedule`;

  const descriptionLines = [
    `SkillSwap Mentorship Session`,
    `Topic: ${session.skillTopic || session.title}`,
    `Participants: ${proposerName} & ${partnerName}`,
    session.meetingLink ? `Meeting Link: ${session.meetingLink}` : `Coordinate on SkillSwap: ${appUrl}/schedule`,
    session.notes ? `Agenda: ${session.notes}` : "",
    `Status: ${String(session.status || "proposed").toUpperCase()}`,
  ].filter(Boolean);

  const icsStatus =
    session.status === "cancelled"
      ? "CANCELLED"
      : session.status === "confirmed"
      ? "CONFIRMED"
      : "TENTATIVE";

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SkillSwap Platform//Session Scheduler//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:skillswap-session-${session._id}@skillswap.io`,
    `DTSTAMP:${formatIcsUtcDate(new Date())}`,
    `DTSTART:${formatIcsUtcDate(session.startTime)}`,
    `DTEND:${formatIcsUtcDate(session.endTime)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines.join("\n"))}`,
    `LOCATION:${escapeIcsText(location)}`,
    `STATUS:${icsStatus}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT24H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(`Reminder: SkillSwap "${session.title}" is tomorrow!`)}`,
    "END:VALARM",
    "BEGIN:VALARM",
    "TRIGGER:-PT15M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(`Reminder: SkillSwap "${session.title}" starts in 15 minutes!`)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.join("\r\n");
}

module.exports = {
  LEGACY_TZ_MAP,
  isValidIanaTimezone,
  normalizeTimezone,
  getLocalParts,
  formatInTimezone,
  computeMutualSlots,
  buildIcsContent,
  getUserWindow,
};
