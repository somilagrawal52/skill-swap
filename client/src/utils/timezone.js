// Frontend timezone conversion, browser detection, and external calendar link builders

export const LEGACY_TZ_MAP = {
  UTC: "UTC",
  "UTC+0": "UTC",
  "GMT (UTC+0)": "Europe/London",
  GMT: "Europe/London",
  "CET (UTC+1)": "Europe/Stockholm",
  CET: "Europe/Stockholm",
  "CEST (UTC+2)": "Europe/Berlin",
  CEST: "Europe/Berlin",
  "EET (UTC+2)": "Europe/Athens",
  "IST (UTC+5:30)": "Asia/Kolkata",
  IST: "Asia/Kolkata",
  "EST (UTC-5)": "America/New_York",
  EST: "America/New_York",
  "CST (UTC-6)": "America/Chicago",
  CST: "America/Chicago",
  "MST (UTC-7)": "America/Denver",
  MST: "America/Denver",
  "PST (UTC-8)": "America/Los_Angeles",
  PST: "America/Los_Angeles",
  "JST (UTC+9)": "Asia/Tokyo",
  JST: "Asia/Tokyo",
  "SGT (UTC+8)": "Asia/Singapore",
  SGT: "Asia/Singapore",
  "AEST (UTC+10)": "Australia/Sydney",
  AEST: "Australia/Sydney",
};

export const BASE_TIMEZONE_OPTIONS = [
  { value: "UTC", label: "UTC — Coordinated Universal Time" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (Pacific Time)" },
  { value: "America/Denver", label: "America/Denver (Mountain Time)" },
  { value: "America/Chicago", label: "America/Chicago (Central Time)" },
  { value: "America/New_York", label: "America/New_York (Eastern Time)" },
  { value: "America/Toronto", label: "America/Toronto (Eastern Time)" },
  { value: "America/Sao_Paulo", label: "America/Sao_Paulo (Brasília Time)" },
  { value: "Europe/London", label: "Europe/London (GMT / BST)" },
  { value: "Europe/Paris", label: "Europe/Paris (CET / CEST)" },
  { value: "Europe/Berlin", label: "Europe/Berlin (CET / CEST)" },
  { value: "Europe/Madrid", label: "Europe/Madrid (CET / CEST)" },
  { value: "Europe/Stockholm", label: "Europe/Stockholm (CET / CEST)" },
  { value: "Asia/Dubai", label: "Asia/Dubai (GST UTC+4)" },
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST UTC+5:30)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT UTC+8)" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo (JST UTC+9)" },
  { value: "Asia/Seoul", label: "Asia/Seoul (KST UTC+9)" },
  { value: "Australia/Sydney", label: "Australia/Sydney (AEST / AEDT)" },
  { value: "Pacific/Auckland", label: "Pacific/Auckland (NZST)" },
];

export const DAYS_OF_WEEK = [
  { value: 0, short: "Sun", label: "Sunday" },
  { value: 1, short: "Mon", label: "Monday" },
  { value: 2, short: "Tue", label: "Tuesday" },
  { value: 3, short: "Wed", label: "Wednesday" },
  { value: 4, short: "Thu", label: "Thursday" },
  { value: 5, short: "Fri", label: "Friday" },
  { value: 6, short: "Sat", label: "Saturday" },
];

export function isValidTimezone(tz) {
  if (!tz || typeof tz !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimezone(tz) {
  if (!tz || typeof tz !== "string" || !tz.trim()) {
    return detectBrowserTimezone();
  }
  const trimmed = tz.trim();
  if (LEGACY_TZ_MAP[trimmed]) return LEGACY_TZ_MAP[trimmed];

  const upper = trimmed.toUpperCase();
  for (const [k, v] of Object.entries(LEGACY_TZ_MAP)) {
    if (upper === k.toUpperCase()) return v;
  }

  if (isValidTimezone(trimmed)) {
    return new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).resolvedOptions().timeZone || trimmed;
  }

  if (upper.includes("IST")) return "Asia/Kolkata";
  if (upper.includes("CET")) return "Europe/Stockholm";
  if (upper.includes("EST")) return "America/New_York";
  if (upper.includes("CST")) return "America/Chicago";
  if (upper.includes("PST")) return "America/Los_Angeles";
  if (upper.includes("GMT")) return "Europe/London";

  return "UTC";
}

export function detectBrowserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function getTimezoneOptions(extraTz = null) {
  const browserTz = detectBrowserTimezone();
  const options = [...BASE_TIMEZONE_OPTIONS];
  const addIfMissing = (tz) => {
    const clean = normalizeTimezone(tz);
    if (clean && !options.some((o) => o.value === clean)) {
      options.unshift({ value: clean, label: `${clean} (Detected)` });
    }
  };
  addIfMissing(browserTz);
  if (extraTz) addIfMissing(extraTz);
  return options;
}

export function formatSessionInTimezone(dateInput, timeZone) {
  if (!dateInput) return { dateLabel: "", timeLabel: "", fullLabel: "", tzAbbr: "UTC" };
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    return { dateLabel: "", timeLabel: "", fullLabel: "", tzAbbr: "UTC" };
  }

  const tz = normalizeTimezone(timeZone);

  const dateLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);

  const timeParts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).formatToParts(date);

  const tzAbbr = timeParts.find((p) => p.type === "timeZoneName")?.value || tz;

  const timeLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);

  return {
    dateLabel,
    timeLabel,
    tzAbbr,
    fullLabel: `${dateLabel} • ${timeLabel} (${tzAbbr})`,
  };
}

export function formatHourLabel(hour) {
  const h = Number(hour) % 24;
  if (h === 0) return "12:00 AM";
  if (h < 12) return `${h}:00 AM`;
  if (h === 12) return "12:00 PM";
  return `${h - 12}:00 PM`;
}

export function getRelativeCountdown(dateInput) {
  if (!dateInput) return "";
  const diffMs = new Date(dateInput).getTime() - Date.now();
  if (diffMs < 0) return "Started / Past";

  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `Starts in ${Math.max(1, mins)}m`;

  const hours = Math.floor(mins / 60);
  if (hours < 24) return `In ${hours}h ${mins % 60}m`;

  const days = Math.floor(hours / 24);
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}

function formatGoogleCalTimestamp(dateInput) {
  return new Date(dateInput).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function getGoogleCalendarUrl(session) {
  if (!session?.startTime || !session?.endTime) return "#";
  const proposerName = session.proposer?.name || "Peer Mentor";
  const partnerName = session.partner?.name || "Swap Partner";
  const details = [
    `SkillSwap Peer Mentorship Session`,
    `Topic: ${session.skillTopic || session.title}`,
    `Participants: ${proposerName} & ${partnerName}`,
    session.meetingLink ? `Meeting Link: ${session.meetingLink}` : "",
    session.notes ? `Agenda: ${session.notes}` : "",
    `Manage on SkillSwap: ${window.location.origin}/schedule`,
  ]
    .filter(Boolean)
    .join("\n");

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `SkillSwap: ${session.title}`,
    dates: `${formatGoogleCalTimestamp(session.startTime)}/${formatGoogleCalTimestamp(session.endTime)}`,
    details,
    location: session.meetingLink || `${window.location.origin}/schedule`,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function getOutlookCalendarUrl(session) {
  if (!session?.startTime || !session?.endTime) return "#";
  const proposerName = session.proposer?.name || "Peer Mentor";
  const partnerName = session.partner?.name || "Swap Partner";
  const body = [
    `SkillSwap Peer Mentorship Session`,
    `Topic: ${session.skillTopic || session.title}`,
    `Participants: ${proposerName} & ${partnerName}`,
    session.meetingLink ? `Meeting Link: ${session.meetingLink}` : "",
    session.notes ? `Agenda: ${session.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const params = new URLSearchParams({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: `SkillSwap: ${session.title}`,
    startdt: new Date(session.startTime).toISOString(),
    enddt: new Date(session.endTime).toISOString(),
    body,
    location: session.meetingLink || `${window.location.origin}/schedule`,
  });

  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString()}`;
}

export function formatExternalBookingUrl(rawUrl, currentUser = null) {
  if (!rawUrl || !rawUrl.trim()) return "";
  let clean = rawUrl.trim();
  if (!/^https?:\/\//i.test(clean)) {
    clean = `https://${clean}`;
  }
  try {
    const parsed = new URL(clean);
    if (currentUser?.name && !parsed.searchParams.has("name")) {
      parsed.searchParams.set("name", currentUser.name);
    }
    if (currentUser?.email && !parsed.searchParams.has("email")) {
      parsed.searchParams.set("email", currentUser.email);
    }
    return parsed.toString();
  } catch {
    return clean;
  }
}

export function getCalendarProviderName(url = "") {
  const lower = url.toLowerCase();
  if (lower.includes("cal.com")) return "Cal.com";
  if (lower.includes("calendly.com")) return "Calendly";
  return "Calendar Booking";
}
