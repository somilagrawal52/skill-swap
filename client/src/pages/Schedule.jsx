import { useState, useEffect, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  getMySessions,
  getMyAvailability,
  updateMyAvailability,
  confirmSession,
  cancelSession,
  completeSession,
  downloadSessionIcs,
  getIncomingRequests,
  getSentRequests,
  syncSessionReminders,
} from "../services/api";
import ScheduleSessionModal from "../components/ScheduleSessionModal";
import {
  DAYS_OF_WEEK,
  detectBrowserTimezone,
  normalizeTimezone,
  getTimezoneOptions,
  formatSessionInTimezone,
  formatHourLabel,
  getRelativeCountdown,
  getGoogleCalendarUrl,
  getOutlookCalendarUrl,
} from "../utils/timezone";
import {
  Calendar,
  Clock,
  Globe,
  Check,
  X,
  RefreshCw,
  Video,
  Download,
  ExternalLink,
  Bell,
  Plus,
  Settings,
  CheckCircle2,
  AlertCircle,
  CalendarPlus,
  Link as LinkIcon,
} from "lucide-react";

const Schedule = () => {
  const { user, refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState("sessions"); // "sessions" | "history" | "availability"
  const [sessions, setSessions] = useState([]);
  const [activeSwaps, setActiveSwaps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [toast, setToast] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalSwap, setModalSwap] = useState(null);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);

  // Availability settings state
  const [timezone, setTimezone] = useState(normalizeTimezone(user?.timezone || detectBrowserTimezone()));
  const [daysOfWeek, setDaysOfWeek] = useState([1, 2, 3, 4, 5]);
  const [startHour, setStartHour] = useState(9);
  const [endHour, setEndHour] = useState(18);
  const [slotDurationMinutes, setSlotDurationMinutes] = useState(60);
  const [preferredCalendarUrl, setPreferredCalendarUrl] = useState("");
  const [savingAvail, setSavingAvail] = useState(false);

  const browserTz = detectBrowserTimezone();

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 5000);
  };

  const loadScheduleData = useCallback(async () => {
    try {
      setLoading(true);
      const [sessionsRes, availRes, incomingRes, sentRes] = await Promise.all([
        getMySessions(),
        getMyAvailability(),
        getIncomingRequests(),
        getSentRequests(),
      ]);

      setSessions(sessionsRes.data || []);

      const acceptedSwaps = [
        ...(incomingRes.data || []),
        ...(sentRes.data || []),
      ].filter((s) => s.status === "accepted");
      setActiveSwaps(acceptedSwaps);

      if (availRes.data) {
        setTimezone(normalizeTimezone(availRes.data.timezone || browserTz));
        const av = availRes.data.availability || {};
        setDaysOfWeek(av.daysOfWeek?.length ? av.daysOfWeek : [1, 2, 3, 4, 5]);
        setStartHour(av.startHour ?? 9);
        setEndHour(av.endHour ?? 18);
        setSlotDurationMinutes(av.slotDurationMinutes ?? 60);
        setPreferredCalendarUrl(av.preferredCalendarUrl || "");
      }

      // Auto-open schedule modal if ?swap=<id> is provided
      const targetSwapId = searchParams.get("swap");
      if (targetSwapId) {
        const match = acceptedSwaps.find((s) => s._id === targetSwapId);
        if (match) {
          setModalSwap(match);
          setRescheduleTarget(null);
          setModalOpen(true);
          searchParams.delete("swap");
          setSearchParams(searchParams, { replace: true });
        }
      }
    } catch (err) {
      console.error("Error loading schedule data:", err);
      setErrorMsg("Unable to load scheduling data right now.");
    } finally {
      setLoading(false);
    }
  }, [browserTz, searchParams, setSearchParams]);

  useEffect(() => {
    loadScheduleData();
  }, [loadScheduleData]);

  const handleQuickTimezoneSync = async () => {
    try {
      setSavingAvail(true);
      await updateMyAvailability({ timezone: browserTz });
      setTimezone(browserTz);
      await refreshUser();
      showToast(`Timezone synced to ${browserTz}`);
    } catch (err) {
      setErrorMsg(err.response?.data?.msg || "Failed to sync browser timezone.");
    } finally {
      setSavingAvail(false);
    }
  };

  const handleSaveAvailability = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    try {
      setSavingAvail(true);
      await updateMyAvailability({
        timezone,
        daysOfWeek,
        startHour: Number(startHour),
        endHour: Number(endHour),
        slotDurationMinutes: Number(slotDurationMinutes),
        preferredCalendarUrl,
      });
      await refreshUser();
      showToast("Weekly availability, timezone, and external calendar link saved!");
    } catch (err) {
      setErrorMsg(err.response?.data?.msg || "Failed to save availability settings.");
    } finally {
      setSavingAvail(false);
    }
  };

  const toggleDay = (dayVal) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(dayVal)) {
        if (prev.length === 1) return prev; // Keep at least 1 active day
        return prev.filter((d) => d !== dayVal);
      }
      return [...prev, dayVal].sort((a, b) => a - b);
    });
  };

  const handleConfirm = async (sessionId) => {
    try {
      setActionLoadingId(sessionId);
      await confirmSession(sessionId);
      showToast("Session confirmed! You can now export it to Google Calendar, Outlook, or .ics.");
      await loadScheduleData();
    } catch (err) {
      setErrorMsg(err.response?.data?.msg || "Could not confirm session.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleCancel = async (sessionId) => {
    const reason = window.prompt("Optional reason for cancelling this session:", "");
    if (reason === null) return; // clicked Cancel on prompt
    try {
      setActionLoadingId(sessionId);
      await cancelSession(sessionId, reason);
      showToast("Scheduled session cancelled and partner notified.");
      await loadScheduleData();
    } catch (err) {
      setErrorMsg(err.response?.data?.msg || "Could not cancel session.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleCompleteSession = async (sessionId) => {
    try {
      setActionLoadingId(sessionId);
      await completeSession(sessionId);
      showToast("Session marked as completed.");
      await loadScheduleData();
    } catch (err) {
      setErrorMsg(err.response?.data?.msg || "Could not update session.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDownloadIcs = async (sessionId, title) => {
    try {
      const response = await downloadSessionIcs(sessionId);
      const blob = new Blob([response.data], { type: "text/calendar;charset=utf-8" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeName = (title || "skillswap-session")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .slice(0, 40);
      link.href = url;
      link.setAttribute("download", `${safeName}.ics`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      showToast("Calendar invite (.ics) with 24h & 15m reminders downloaded!");
    } catch (err) {
      setErrorMsg("Failed to download .ics invite.");
    }
  };

  const handleCheckRemindersNow = async () => {
    try {
      const { data } = await syncSessionReminders();
      if (data.processedCount > 0) {
        showToast(`Dispatched ${data.processedCount} upcoming session reminder notification(s)!`);
      } else {
        showToast("Reminder check complete — all upcoming sessions are up to date.");
      }
    } catch {
      setErrorMsg("Failed to run reminder check.");
    }
  };

  const upcomingSessions = sessions.filter((s) =>
    ["proposed", "rescheduled", "confirmed"].includes(s.status)
  );
  const pastSessions = sessions.filter((s) =>
    ["completed", "cancelled"].includes(s.status)
  );
  const confirmedUpcoming = upcomingSessions.filter((s) => s.status === "confirmed");
  const awaitingMyAction = upcomingSessions.filter(
    (s) =>
      ["proposed", "rescheduled"].includes(s.status) &&
      s.partner?._id === user?._id
  );

  const tzOptions = getTimezoneOptions(timezone);

  return (
    <div className="min-h-screen bg-slate-50 py-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-100 text-indigo-700 text-xs font-bold uppercase tracking-wider mb-2">
              <Calendar className="w-3.5 h-3.5" />
              <span>Calendar & Timezone Sync</span>
            </div>
            <h1 className="text-3xl font-black text-slate-900 tracking-tight">
              Session Scheduler & Availability
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Coordinate barter sessions across timezones with mutual slots, Google/Outlook/.ics export, and reminders.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={handleCheckRemindersNow}
              className="px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-sm transition flex items-center gap-1.5"
              title="Check upcoming session reminders"
            >
              <Bell className="w-3.5 h-3.5 text-amber-500" />
              <span>Sync Reminders</span>
            </button>

            <button
              onClick={() => {
                setModalSwap(null);
                setRescheduleTarget(null);
                setModalOpen(true);
              }}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md shadow-indigo-100 transition flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Schedule Session</span>
            </button>
          </div>
        </div>

        {/* Browser Timezone Mismatch Banner */}
        {timezone !== browserTz && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-amber-900">
              <Globe className="w-4 h-4 text-amber-600 flex-shrink-0" />
              <span>
                Your profile timezone is set to <strong>{timezone}</strong>, while your browser detects{" "}
                <strong>{browserTz}</strong>.
              </span>
            </div>
            <button
              onClick={handleQuickTimezoneSync}
              disabled={savingAvail}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-amber-900 bg-amber-200/70 hover:bg-amber-200 transition whitespace-nowrap"
            >
              Sync to {browserTz}
            </button>
          </div>
        )}

        {/* Toast & Error Alerts */}
        {toast && (
          <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-2 text-xs text-emerald-800 shadow-sm">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span className="font-semibold">{toast}</span>
          </div>
        )}
        {errorMsg && (
          <div className="mb-6 p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between gap-2 text-xs text-rose-800 shadow-sm">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
              <span className="font-semibold">{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg("")} className="text-rose-500 hover:text-rose-700">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-500 uppercase">Confirmed Sessions</span>
              <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">{confirmedUpcoming.length}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Locked on calendar with reminders</p>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-500 uppercase">Needs Confirmation</span>
              <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900">{awaitingMyAction.length}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Partner slot proposals awaiting you</p>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-500 uppercase">Your Active Timezone</span>
              <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
                <Globe className="w-4 h-4" />
              </div>
            </div>
            <p className="text-lg font-black text-slate-900 truncate">{timezone}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Window: {formatHourLabel(startHour)} – {formatHourLabel(endHour)}
            </p>
          </div>
        </div>

        {/* Main Card & Navigation Tabs */}
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="flex items-center border-b border-slate-200 overflow-x-auto px-6 pt-4 gap-2">
            <button
              onClick={() => setActiveTab("sessions")}
              className={`flex items-center gap-2 pb-4 px-3 text-xs font-bold whitespace-nowrap border-b-2 transition ${
                activeTab === "sessions"
                  ? "border-indigo-600 text-indigo-600"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Calendar className="w-4 h-4" />
              <span>Upcoming & Proposed ({upcomingSessions.length})</span>
            </button>

            <button
              onClick={() => setActiveTab("history")}
              className={`flex items-center gap-2 pb-4 px-3 text-xs font-bold whitespace-nowrap border-b-2 transition ${
                activeTab === "history"
                  ? "border-indigo-600 text-indigo-600"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Past & Cancelled ({pastSessions.length})</span>
            </button>

            <button
              onClick={() => setActiveTab("availability")}
              className={`flex items-center gap-2 pb-4 px-3 text-xs font-bold whitespace-nowrap border-b-2 transition ${
                activeTab === "availability"
                  ? "border-indigo-600 text-indigo-600"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>Availability & Calendar Links</span>
            </button>
          </div>

          <div className="p-6">
            {loading ? (
              <div className="py-16 text-center">
                <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
                <p className="text-xs text-slate-500">Loading your synchronized calendar...</p>
              </div>
            ) : (
              <>
                {/* TAB 1: UPCOMING & PROPOSED SESSIONS */}
                {activeTab === "sessions" && (
                  <div>
                    {upcomingSessions.length === 0 ? (
                      <div className="py-14 text-center">
                        <CalendarPlus className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                        <h3 className="text-sm font-bold text-slate-800">No upcoming scheduled sessions</h3>
                        <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto mb-5">
                          Pick a mutually available time slot for any active swap and sync it straight to Google Calendar, Outlook, or Apple Calendar.
                        </p>
                        {activeSwaps.length > 0 ? (
                          <button
                            onClick={() => {
                              setModalSwap(null);
                              setRescheduleTarget(null);
                              setModalOpen(true);
                            }}
                            className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition"
                          >
                            Schedule Session Now
                          </button>
                        ) : (
                          <Link
                            to="/dashboard"
                            className="px-5 py-2.5 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 transition inline-block"
                          >
                            View Swaps on Dashboard →
                          </Link>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {upcomingSessions.map((session) => {
                          const iAmProposer = session.proposer?._id === user?._id;
                          const otherUser = iAmProposer ? session.partner : session.proposer;
                          const needsMyConfirmation =
                            !iAmProposer && ["proposed", "rescheduled"].includes(session.status);

                          const myFormatted = formatSessionInTimezone(session.startTime, timezone);
                          const partnerTz = normalizeTimezone(otherUser?.timezone || "UTC");
                          const partnerFormatted = formatSessionInTimezone(session.startTime, partnerTz);
                          const countdown = getRelativeCountdown(session.startTime);

                          return (
                            <div
                              key={session._id}
                              className={`p-5 rounded-2xl border transition ${
                                needsMyConfirmation
                                  ? "bg-amber-50/40 border-amber-300"
                                  : session.status === "confirmed"
                                  ? "bg-white border-emerald-200 shadow-sm"
                                  : "bg-slate-50 border-slate-200"
                              }`}
                            >
                              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                {/* Left Details */}
                                <div className="flex items-start gap-4 flex-1">
                                  <img
                                    src={
                                      otherUser?.avatar ||
                                      `https://api.dicebear.com/7.x/initials/svg?seed=${otherUser?.name || "User"}`
                                    }
                                    alt={otherUser?.name}
                                    className="w-12 h-12 rounded-2xl object-cover border border-slate-200 flex-shrink-0"
                                  />
                                  <div className="space-y-1.5 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <h3 className="text-sm font-black text-slate-900">
                                        {session.title}
                                      </h3>
                                      {session.status === "confirmed" ? (
                                        <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                          Confirmed
                                        </span>
                                      ) : needsMyConfirmation ? (
                                        <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 animate-pulse">
                                          Action Required: Confirm Slot
                                        </span>
                                      ) : (
                                        <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                                          Awaiting {otherUser?.name?.split(" ")[0]}
                                        </span>
                                      )}
                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                                        {session.durationMinutes} min • {countdown}
                                      </span>
                                    </div>

                                    <p className="text-xs text-slate-600">
                                      With <span className="font-bold text-slate-800">{otherUser?.name}</span>
                                      {session.skillTopic && session.skillTopic !== session.title && (
                                        <span> • Topic: {session.skillTopic}</span>
                                      )}
                                    </p>

                                    {/* Dual Timezone Display */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-w-xl">
                                      <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs">
                                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                                          Your Local Time ({timezone})
                                        </span>
                                        <span className="font-bold text-slate-900">{myFormatted.fullLabel}</span>
                                      </div>
                                      <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs">
                                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                                          Partner Time ({partnerTz})
                                        </span>
                                        <span className="font-semibold text-slate-700">{partnerFormatted.fullLabel}</span>
                                      </div>
                                    </div>

                                    {session.notes && (
                                      <p className="text-xs text-slate-600 bg-white/80 px-3 py-2 rounded-xl border border-slate-200/60 mt-1">
                                        {session.notes}
                                      </p>
                                    )}

                                    {session.meetingLink && (
                                      <div className="pt-1">
                                        <a
                                          href={
                                            session.meetingLink.startsWith("http")
                                              ? session.meetingLink
                                              : `https://${session.meetingLink}`
                                          }
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:underline"
                                        >
                                          <Video className="w-3.5 h-3.5" />
                                          <span>Join Video Session</span>
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {/* Right Action Controls */}
                                <div className="flex flex-col items-stretch sm:items-end gap-2.5">
                                  {/* Primary Actions */}
                                  <div className="flex flex-wrap items-center gap-2 justify-end">
                                    {(session.swapId?._id || session.swapId) && (
                                      <Link
                                        to={`/classroom/${session.swapId?._id || session.swapId}`}
                                        className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-sm transition flex items-center gap-1.5"
                                      >
                                        <Video className="w-3.5 h-3.5" />
                                        <span>Enter Classroom</span>
                                      </Link>
                                    )}

                                    {needsMyConfirmation && (
                                      <button
                                        onClick={() => handleConfirm(session._id)}
                                        disabled={actionLoadingId === session._id}
                                        className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition flex items-center gap-1.5"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                        <span>Confirm Slot</span>
                                      </button>
                                    )}

                                    <button
                                      onClick={() => {
                                        setModalSwap(null);
                                        setRescheduleTarget(session);
                                        setModalOpen(true);
                                      }}
                                      disabled={actionLoadingId === session._id}
                                      className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition flex items-center gap-1.5"
                                    >
                                      <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                                      <span>Reschedule</span>
                                    </button>

                                    {session.status === "confirmed" && (
                                      <button
                                        onClick={() => handleCompleteSession(session._id)}
                                        disabled={actionLoadingId === session._id}
                                        className="px-3.5 py-2 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 transition"
                                      >
                                        Mark Done
                                      </button>
                                    )}

                                    <button
                                      onClick={() => handleCancel(session._id)}
                                      disabled={actionLoadingId === session._id}
                                      className="px-3 py-2 rounded-xl text-xs font-bold text-rose-600 bg-white border border-rose-200 hover:bg-rose-50 transition"
                                    >
                                      Cancel
                                    </button>
                                  </div>

                                  {/* Calendar Export Row */}
                                  <div className="flex flex-wrap items-center gap-1.5 justify-end">
                                    <a
                                      href={getGoogleCalendarUrl(session)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition flex items-center gap-1"
                                      title="Add to Google Calendar"
                                    >
                                      <CalendarPlus className="w-3 h-3 text-indigo-600" />
                                      <span>Google Cal</span>
                                    </a>

                                    <a
                                      href={getOutlookCalendarUrl(session)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition flex items-center gap-1"
                                      title="Add to Outlook Calendar"
                                    >
                                      <ExternalLink className="w-3 h-3 text-sky-600" />
                                      <span>Outlook</span>
                                    </a>

                                    <button
                                      onClick={() => handleDownloadIcs(session._id, session.title)}
                                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition flex items-center gap-1"
                                      title="Download .ics invite with 24h & 15m reminders"
                                    >
                                      <Download className="w-3 h-3 text-emerald-600" />
                                      <span>Download .ics</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: PAST & CANCELLED */}
                {activeTab === "history" && (
                  <div>
                    {pastSessions.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-400">
                        No past or cancelled sessions recorded yet.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {pastSessions.map((session) => {
                          const iAmProposer = session.proposer?._id === user?._id;
                          const otherUser = iAmProposer ? session.partner : session.proposer;
                          const formatted = formatSessionInTimezone(session.startTime, timezone);
                          return (
                            <div
                              key={session._id}
                              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <h4 className="text-xs font-bold text-slate-800">{session.title}</h4>
                                  <span
                                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                      session.status === "completed"
                                        ? "bg-emerald-100 text-emerald-700"
                                        : "bg-rose-100 text-rose-700"
                                    }`}
                                  >
                                    {session.status}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  Partner: {otherUser?.name} • {formatted.fullLabel}
                                </p>
                                {session.cancelReason && (
                                  <p className="text-[11px] text-rose-600 mt-0.5">
                                    Reason: {session.cancelReason}
                                  </p>
                                )}
                              </div>
                              <span className="text-[11px] text-slate-400">
                                {session.durationMinutes} min
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 3: WEEKLY AVAILABILITY & EXTERNAL CALENDAR LINK */}
                {activeTab === "availability" && (
                  <form onSubmit={handleSaveAvailability} className="max-w-3xl space-y-6">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Your Teaching & Learning Availability
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Used automatically to match mutually convenient time slots with global swap partners.
                      </p>
                    </div>

                    {/* Timezone Picker */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5 text-indigo-600" />
                          <span>Primary IANA Timezone</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => setTimezone(browserTz)}
                          className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800"
                        >
                          Use Browser Detected ({browserTz})
                        </button>
                      </div>
                      <select
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        {tzOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Weekly Days */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-2">
                        Available Days of the Week
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {DAYS_OF_WEEK.map((day) => {
                          const selected = daysOfWeek.includes(day.value);
                          return (
                            <button
                              key={day.value}
                              type="button"
                              onClick={() => toggleDay(day.value)}
                              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                                selected
                                  ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                              }`}
                            >
                              {day.short}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Hour Window & Duration */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1.5">
                          Earliest Start Hour
                        </label>
                        <select
                          value={startHour}
                          onChange={(e) => setStartHour(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800"
                        >
                          {Array.from({ length: 24 }, (_, h) => (
                            <option key={h} value={h}>
                              {formatHourLabel(h)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1.5">
                          Latest End Hour
                        </label>
                        <select
                          value={endHour}
                          onChange={(e) => setEndHour(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800"
                        >
                          {Array.from({ length: 24 }, (_, i) => i + 1)
                            .filter((h) => h > startHour)
                            .map((h) => (
                              <option key={h} value={h}>
                                {h === 24 ? "12:00 AM (Next Day)" : formatHourLabel(h)}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1.5">
                          Default Session Length
                        </label>
                        <select
                          value={slotDurationMinutes}
                          onChange={(e) => setSlotDurationMinutes(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800"
                        >
                          <option value={30}>30 minutes</option>
                          <option value={45}>45 minutes</option>
                          <option value={60}>60 minutes</option>
                          <option value={90}>90 minutes</option>
                        </select>
                      </div>
                    </div>

                    {/* Cal.com / Calendly Link */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                        <LinkIcon className="w-3.5 h-3.5 text-slate-400" />
                        <span>Cal.com or Calendly Booking URL (Optional)</span>
                      </label>
                      <input
                        type="text"
                        placeholder="https://cal.com/yourname or https://calendly.com/yourname"
                        value={preferredCalendarUrl}
                        onChange={(e) => setPreferredCalendarUrl(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <p className="text-[11px] text-slate-400 mt-1">
                        Synced with your public profile so partners can also book directly via your Cal.com / Calendly link.
                      </p>
                    </div>

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={savingAvail}
                        className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md shadow-indigo-100 disabled:opacity-50 transition flex items-center gap-2"
                      >
                        <Check className="w-4 h-4" />
                        <span>{savingAvail ? "Saving Preferences..." : "Save Availability Settings"}</span>
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Mutual Slot Scheduler Modal */}
      <ScheduleSessionModal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setModalSwap(null);
          setRescheduleTarget(null);
        }}
        swapRequest={modalSwap}
        availableSwaps={activeSwaps}
        existingSession={rescheduleTarget}
        onSuccess={() => {
          showToast(
            rescheduleTarget
              ? "New session time proposed! Partner notified."
              : "Session proposal sent! Waiting for partner confirmation."
          );
          loadScheduleData();
        }}
      />
    </div>
  );
};

export default Schedule;
