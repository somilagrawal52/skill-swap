import { useState, useEffect, useMemo } from "react";
import { useAuth } from "../context/AuthContext";
import {
  getMutualAvailability,
  proposeSession,
  rescheduleSession,
} from "../services/api";
import {
  normalizeTimezone,
  detectBrowserTimezone,
  formatSessionInTimezone,
  formatHourLabel,
  formatExternalBookingUrl,
  getCalendarProviderName,
} from "../utils/timezone";
import {
  Calendar,
  Clock,
  Globe,
  Video,
  X,
  Check,
  Sparkles,
  ExternalLink,
  AlertCircle,
  Wand2,
  FileText,
} from "lucide-react";

const ScheduleSessionModal = ({
  isOpen,
  onClose,
  swapRequest = null,
  availableSwaps = [],
  existingSession = null,
  onSuccess,
}) => {
  const { user } = useAuth();

  const [selectedSwapId, setSelectedSwapId] = useState("");
  const [availabilityData, setAvailabilityData] = useState(null);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const [mode, setMode] = useState("mutual"); // "mutual" | "custom"
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [selectedSlotIso, setSelectedSlotIso] = useState("");
  const [customDateTime, setCustomDateTime] = useState("");
  const [meetingLink, setMeetingLink] = useState("");
  const [notes, setNotes] = useState("");
  const [externalBookingUrl, setExternalBookingUrl] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const activeSwap = useMemo(() => {
    if (swapRequest) return swapRequest;
    if (existingSession?.swapId) {
      return typeof existingSession.swapId === "object"
        ? existingSession.swapId
        : availableSwaps.find((s) => s._id === existingSession.swapId) || null;
    }
    return availableSwaps.find((s) => s._id === selectedSwapId) || availableSwaps[0] || null;
  }, [swapRequest, existingSession, availableSwaps, selectedSwapId]);

  useEffect(() => {
    if (!isOpen) return;
    setError("");
    setSelectedSlotIso("");

    if (existingSession) {
      const swapIdStr = existingSession.swapId?._id || existingSession.swapId || "";
      setSelectedSwapId(swapIdStr);
      setDurationMinutes(existingSession.durationMinutes || 60);
      setMeetingLink(existingSession.meetingLink || "");
      setNotes(existingSession.notes || "");
      setExternalBookingUrl(existingSession.externalBookingUrl || "");

      // Prefill custom datetime default to existing + 1 day for quick reschedule
      const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
      d.setMinutes(0, 0, 0);
      const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
      setCustomDateTime(localIso);
    } else if (swapRequest) {
      setSelectedSwapId(swapRequest._id);
      setDurationMinutes(user?.availability?.slotDurationMinutes || 60);
      setMeetingLink(swapRequest.meetingLink || "");
      setNotes("");
      setExternalBookingUrl("");

      const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
      d.setMinutes(0, 0, 0);
      const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
      setCustomDateTime(localIso);
    } else if (availableSwaps.length > 0) {
      setSelectedSwapId(availableSwaps[0]._id);
      setDurationMinutes(user?.availability?.slotDurationMinutes || 60);
      setMeetingLink(availableSwaps[0].meetingLink || "");
      setNotes("");
      setExternalBookingUrl("");
    }
  }, [isOpen, swapRequest, existingSession, availableSwaps, user]);

  // Fetch mutual overlapping slots whenever swapId or duration changes
  useEffect(() => {
    if (!isOpen || !selectedSwapId) return;
    let cancelled = false;

    const loadMutual = async () => {
      try {
        setLoadingSlots(true);
        const { data } = await getMutualAvailability(selectedSwapId, {
          days: 7,
          durationMinutes,
          includeFlex: true,
        });
        if (cancelled) return;
        setAvailabilityData(data);

        const defaultSlot = data.idealSlots?.[0] || data.flexSlots?.[0];
        if (defaultSlot) {
          setSelectedSlotIso(defaultSlot.startTime);
          setMode("mutual");
        } else {
          setMode("custom");
        }
      } catch (err) {
        if (!cancelled) {
          console.error("Availability load failed:", err);
          setAvailabilityData(null);
        }
      } finally {
        if (!cancelled) setLoadingSlots(false);
      }
    };

    loadMutual();
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedSwapId, durationMinutes]);

  if (!isOpen) return null;

  const myTz = normalizeTimezone(user?.timezone || detectBrowserTimezone());
  const partnerTz = normalizeTimezone(availabilityData?.partnerTimezone || "UTC");
  const partnerBookingUrl = availabilityData?.partner?.externalBookingUrl || "";

  // Group slots cleanly by date label in user's local timezone
  const allSuggestedSlots = [
    ...(availabilityData?.idealSlots || []),
    ...((availabilityData?.idealSlots?.length || 0) < 6
      ? availabilityData?.flexSlots || []
      : []),
  ].slice(0, 24);

  const customPreviewDate = customDateTime ? new Date(customDateTime) : null;
  const resolvedStartTime =
    mode === "mutual" && selectedSlotIso
      ? selectedSlotIso
      : customPreviewDate && !Number.isNaN(customPreviewDate.getTime())
      ? customPreviewDate.toISOString()
      : "";

  const handleGenerateJitsi = () => {
    const id = activeSwap?._id || existingSession?.swapId?._id || existingSession?.swapId;
    if (id) {
      setMeetingLink(`${window.location.origin}/classroom/${id}`);
    } else {
      const slug = Date.now().toString().slice(-6);
      setMeetingLink(`https://meet.jit.si/SkillSwap-Session-${slug}`);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!activeSwap && !existingSession) {
      setError("Please select an active swap first.");
      return;
    }

    if (!resolvedStartTime) {
      setError("Please select a mutual time slot or pick a custom date and time.");
      return;
    }

    if (new Date(resolvedStartTime).getTime() <= Date.now()) {
      setError("Please choose a date and time in the future.");
      return;
    }

    try {
      setSubmitting(true);
      let savedSession;
      if (existingSession) {
        const { data } = await rescheduleSession(existingSession._id, {
          startTime: resolvedStartTime,
          durationMinutes,
          meetingLink,
          notes,
          timezone: myTz,
        });
        savedSession = data;
      } else {
        const { data } = await proposeSession({
          swapId: activeSwap._id,
          startTime: resolvedStartTime,
          durationMinutes,
          meetingLink,
          notes,
          externalBookingUrl,
          timezone: myTz,
        });
        savedSession = data;
      }
      if (onSuccess) onSuccess(savedSession);
      onClose();
    } catch (err) {
      setError(err.response?.data?.msg || "Could not schedule this session. Please try another slot.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-100">
        {/* Header */}
        <div className="bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 p-6 text-white relative sticky top-0 z-10">
          <button
            onClick={onClose}
            className="absolute top-5 right-5 p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2 mb-1">
            <Calendar className="w-5 h-5 text-indigo-200" />
            <h3 className="text-lg font-black">
              {existingSession ? "Reschedule Swap Session" : "Schedule Live Swap Session"}
            </h3>
          </div>
          <p className="text-xs text-indigo-100">
            Pick a mutually available slot across timezones with automatic calendar sync & reminders.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Swap Selector (when opened standalone from /schedule without preselected swap) */}
          {!swapRequest && !existingSession && (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Select Active Skill Swap
              </label>
              {availableSwaps.length === 0 ? (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  You don't have any active swaps yet. Accept or propose a swap first!
                </div>
              ) : (
                <select
                  value={selectedSwapId}
                  onChange={(e) => setSelectedSwapId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {availableSwaps.map((s) => {
                    const p = s.fromUser?._id === user?._id ? s.toUser : s.fromUser;
                    return (
                      <option key={s._id} value={s._id}>
                        {p?.name || "Partner"} — {s.offeredSkill} ↔ {s.requestedSkill}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>
          )}

          {/* Timezone Comparison Header */}
          {availabilityData?.partner && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center flex-shrink-0">
                  <Globe className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    Your Timezone
                  </span>
                  <span className="text-xs font-bold text-slate-900">{myTz}</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Window: {formatHourLabel(availabilityData.userAvailability?.startHour ?? 9)} –{" "}
                    {formatHourLabel(availabilityData.userAvailability?.endHour ?? 18)}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <img
                  src={
                    availabilityData.partner.avatar ||
                    `https://api.dicebear.com/7.x/initials/svg?seed=${availabilityData.partner.name}`
                  }
                  alt={availabilityData.partner.name}
                  className="w-8 h-8 rounded-xl object-cover border border-slate-200 flex-shrink-0"
                />
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    {availabilityData.partner.name}'s Timezone
                  </span>
                  <span className="text-xs font-bold text-slate-900">{partnerTz}</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Window: {formatHourLabel(availabilityData.partnerAvailability?.startHour ?? 9)} –{" "}
                    {formatHourLabel(availabilityData.partnerAvailability?.endHour ?? 18)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Partner Cal.com / Calendly External Link Shortcut */}
          {partnerBookingUrl && (
            <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                  <span>
                    {availabilityData?.partner?.name} shares a{" "}
                    {getCalendarProviderName(partnerBookingUrl)} calendar
                  </span>
                </p>
                <p className="text-[11px] text-indigo-700">
                  Book directly on their external calendar or propose a native slot below.
                </p>
              </div>
              <a
                href={formatExternalBookingUrl(partnerBookingUrl, user)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-sm transition whitespace-nowrap"
              >
                <span>Open {getCalendarProviderName(partnerBookingUrl)}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* Duration & Mode Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Session Duration
              </label>
              <div className="flex items-center gap-1.5">
                {[30, 45, 60, 90].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setDurationMinutes(mins)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                      durationMinutes === mins
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Slot Picker Mode
              </label>
              <div className="inline-flex p-1 rounded-xl bg-slate-100">
                <button
                  type="button"
                  onClick={() => setMode("mutual")}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                    mode === "mutual"
                      ? "bg-white text-indigo-700 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Mutual Slots
                </button>
                <button
                  type="button"
                  onClick={() => setMode("custom")}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                    mode === "custom"
                      ? "bg-white text-indigo-700 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Custom Time
                </button>
              </div>
            </div>
          </div>

          {/* SLOT SELECTION BODY */}
          {mode === "mutual" ? (
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-700">
                  Suggested Slots (Next 7 Days)
                </span>
                <span className="text-[11px] text-slate-400">
                  Conflict-checked against both calendars
                </span>
              </div>

              {loadingSlots ? (
                <div className="py-10 text-center bg-slate-50 rounded-2xl border border-slate-200">
                  <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                  <p className="text-xs text-slate-500">Finding mutual timezone windows...</p>
                </div>
              ) : allSuggestedSlots.length === 0 ? (
                <div className="p-6 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-300 space-y-2">
                  <Clock className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-xs font-bold text-slate-700">
                    No automatic overlap found in default hours
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Because your timezones are far apart, switch to Custom Time to propose any time with live partner conversion!
                  </p>
                  <button
                    type="button"
                    onClick={() => setMode("custom")}
                    className="px-4 py-1.5 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 transition"
                  >
                    Pick Custom Date & Time →
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
                  {allSuggestedSlots.map((slot) => {
                    const isSelected = selectedSlotIso === slot.startTime;
                    const userFormatted = formatSessionInTimezone(slot.startTime, myTz);
                    const partnerFormatted = formatSessionInTimezone(slot.startTime, partnerTz);
                    return (
                      <button
                        key={slot.startTime}
                        type="button"
                        onClick={() => setSelectedSlotIso(slot.startTime)}
                        className={`p-3 rounded-2xl border text-left transition ${
                          isSelected
                            ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/20"
                            : "border-slate-200 bg-white hover:border-indigo-300 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-bold text-slate-900">
                            {userFormatted.dateLabel} • {userFormatted.timeLabel}
                          </span>
                          <span
                            className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full ${
                              slot.matchQuality === "ideal"
                                ? "bg-emerald-100 text-emerald-700"
                                : "bg-amber-100 text-amber-700"
                            }`}
                          >
                            {slot.matchQuality === "ideal" ? "Mutual Fit" : "Flex"}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Partner: {partnerFormatted.dateLabel}, {partnerFormatted.timeLabel} ({partnerFormatted.tzAbbr})
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Choose Date & Time ({myTz})
                </label>
                <input
                  type="datetime-local"
                  value={customDateTime}
                  onChange={(e) => setCustomDateTime(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  required
                />
              </div>

              {customPreviewDate && !Number.isNaN(customPreviewDate.getTime()) && (
                <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-100 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-indigo-400 block">
                      Your Local Time
                    </span>
                    <span className="font-bold text-indigo-900">
                      {formatSessionInTimezone(customPreviewDate, myTz).fullLabel}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-indigo-400 block">
                      Partner's Local Time
                    </span>
                    <span className="font-bold text-indigo-900">
                      {formatSessionInTimezone(customPreviewDate, partnerTz).fullLabel}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Meeting Link & Notes */}
          <div className="grid grid-cols-1 gap-4 pt-2 border-t border-slate-100">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5 text-slate-400" />
                  <span>Video Meeting Room Link (Optional)</span>
                </label>
                <button
                  type="button"
                  onClick={handleGenerateJitsi}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800"
                >
                  <Wand2 className="w-3 h-3" />
                  <span>Use SkillSwap Live Classroom</span>
                </button>
              </div>
              <input
                type="text"
                placeholder="https://meet.jit.si/... or Google Meet / Zoom URL"
                value={meetingLink}
                onChange={(e) => setMeetingLink(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                <span>Session Agenda & Goals (Included in Calendar Invite)</span>
              </label>
              <textarea
                rows={2}
                placeholder="e.g. 30 min Figma auto-layout critique + 30 min Node.js REST endpoint pairing"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
              ></textarea>
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || (!activeSwap && !existingSession)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md shadow-indigo-200 disabled:opacity-50 transition"
            >
              <Check className="w-4 h-4" />
              <span>
                {submitting
                  ? "Saving..."
                  : existingSession
                  ? "Send New Time Proposal"
                  : "Propose Session Slot"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ScheduleSessionModal;
