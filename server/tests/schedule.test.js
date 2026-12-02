// Integration Test Suite for SkillSwap Calendar Scheduling, Timezone Sync & Reminders
require("dotenv").config({ path: __dirname + "/../.env" });
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

const app = express();
app.use(express.json());

const authRoutes = require("../routes/auth");
const requestRoutes = require("../routes/requests");
const sessionRoutes = require("../routes/sessions");
const notificationRoutes = require("../routes/notifications");

app.use("/api/auth", authRoutes);
app.use("/api/requests", requestRoutes);
app.use("/api/sessions", sessionRoutes);
app.use("/api/notifications", notificationRoutes);

async function runScheduleTests() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017/skill-swap");
  console.log("Connected to MongoDB for schedule test suite...");

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  const User = require("../Models/user");
  const SwapRequest = require("../Models/swaprequest");
  const ScheduledSession = require("../Models/session");
  const Notification = require("../Models/notification");
  const { normalizeTimezone, computeMutualSlots } = require("../utils/timezone");

  const apiCall = async (method, path, body = null, token = null) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const contentType = res.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await res.json()
      : await res.text();
    return { status: res.status, headers: res.headers, data };
  };

  try {
    console.log("Running Calendar Scheduling & Timezone Sync Integration Tests...");

    // 0. Unit assertions on timezone normalization
    if (normalizeTimezone("CET (UTC+1)") !== "Europe/Stockholm") {
      throw new Error("Expected legacy CET string to normalize to Europe/Stockholm");
    }
    if (normalizeTimezone("IST (UTC+5:30)") !== "Asia/Kolkata") {
      throw new Error("Expected legacy IST string to normalize to Asia/Kolkata");
    }
    console.log("  ✓ Legacy & IANA timezone normalization verified");

    // Setup test users in distinct timezones
    const emails = [
      "sched_alice@test.io",
      "sched_bob@test.io",
      "sched_charlie@test.io",
    ];
    await User.deleteMany({ email: { $in: emails } });

    const passwordHash = await bcrypt.hash("Password123!", 10);
    const alice = await User.create({
      name: "Alice Stockholm",
      email: "sched_alice@test.io",
      password: passwordHash,
      timezone: "Europe/Stockholm",
      availability: {
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startHour: 10,
        endHour: 19,
        slotDurationMinutes: 60,
      },
    });
    const bob = await User.create({
      name: "Bob Austin",
      email: "sched_bob@test.io",
      password: passwordHash,
      timezone: "America/Chicago",
      availability: {
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startHour: 8,
        endHour: 17,
        slotDurationMinutes: 60,
        preferredCalendarUrl: "https://cal.com/bob-austin",
      },
    });
    const charlie = await User.create({
      name: "Charlie Outsider",
      email: "sched_charlie@test.io",
      password: passwordHash,
      timezone: "UTC",
    });

    const secret = process.env.JWT_SECRET || "fallback_secret";
    const aliceToken = jwt.sign({ id: alice._id }, secret);
    const bobToken = jwt.sign({ id: bob._id }, secret);
    const charlieToken = jwt.sign({ id: charlie._id }, secret);

    await SwapRequest.deleteMany({
      $or: [{ fromUser: alice._id }, { toUser: bob._id }, { fromUser: charlie._id }],
    });
    await ScheduledSession.deleteMany({
      $or: [
        { proposer: { $in: [alice._id, bob._id, charlie._id] } },
        { partner: { $in: [alice._id, bob._id, charlie._id] } },
      ],
    });
    await Notification.deleteMany({
      userId: { $in: [alice._id, bob._id, charlie._id] },
    });

    // 1. Unauthenticated access rejected with 401
    const unauthRes = await apiCall("GET", "/api/sessions");
    if (unauthRes.status !== 401) {
      throw new Error(`Expected 401 for unauthenticated sessions request, got ${unauthRes.status}`);
    }
    console.log("  ✓ Unauthenticated session requests rejected with HTTP 401");

    // 2. Availability preferences update & validation
    const badAvailRes = await apiCall(
      "PUT",
      "/api/sessions/availability/me",
      { startHour: 18, endHour: 9 },
      aliceToken
    );
    if (badAvailRes.status !== 400) {
      throw new Error(`Expected 400 for invalid hour range, got ${badAvailRes.status}`);
    }

    const availUpdateRes = await apiCall(
      "PUT",
      "/api/sessions/availability/me",
      {
        timezone: "Europe/Stockholm",
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startHour: 10,
        endHour: 19,
        slotDurationMinutes: 60,
        preferredCalendarUrl: "https://cal.com/alice-design",
      },
      aliceToken
    );
    if (availUpdateRes.status !== 200 || availUpdateRes.data.timezone !== "Europe/Stockholm") {
      throw new Error(`Expected 200 updating availability, got ${availUpdateRes.status}`);
    }
    console.log("  ✓ Availability preferences & timezone validation verified (HTTP 200)");

    // 3. Create accepted barter swap and pending swap
    const activeSwap = await SwapRequest.create({
      fromUser: alice._id,
      toUser: bob._id,
      offeredSkill: "Design Systems",
      requestedSkill: "Kubernetes Deployments",
      exchangeType: "direct_barter",
      status: "accepted",
      meetingLink: "https://meet.jit.si/SkillSwap-Test-Room",
    });

    const pendingSwap = await SwapRequest.create({
      fromUser: alice._id,
      toUser: bob._id,
      offeredSkill: "CSS Grid",
      requestedSkill: "Go Concurrency",
      exchangeType: "direct_barter",
      status: "pending",
    });

    // 4. Compute mutual slots across Stockholm (UTC+1/+2) & Chicago (UTC-6/-5)
    const mutualRes = await apiCall(
      "GET",
      `/api/sessions/availability/${activeSwap._id}?days=5&durationMinutes=60`,
      null,
      aliceToken
    );
    if (mutualRes.status !== 200 || !Array.isArray(mutualRes.data.idealSlots) || mutualRes.data.idealSlots.length === 0) {
      throw new Error(`Expected overlapping mutual slots between Stockholm & Chicago, got ${JSON.stringify(mutualRes.data)}`);
    }
    if (mutualRes.data.partner.externalBookingUrl !== "https://cal.com/bob-austin") {
      throw new Error("Partner external Cal.com booking URL not returned");
    }
    const chosenSlot = mutualRes.data.idealSlots[0];
    if (
      chosenSlot.userLocal.hour < 10 ||
      chosenSlot.userLocal.hour >= 19 ||
      chosenSlot.partnerLocal.hour < 8 ||
      chosenSlot.partnerLocal.hour >= 17
    ) {
      throw new Error(`Mutual slot outside configured hours: ${JSON.stringify(chosenSlot)}`);
    }
    console.log(
      `  ✓ Computed mutual Stockholm ↔ Chicago slot: ${chosenSlot.userLocal.formatted} / ${chosenSlot.partnerLocal.formatted}`
    );

    // 5. Guards: pending swap, past date, non-participant
    const pendingAttempt = await apiCall(
      "POST",
      "/api/sessions",
      { swapId: pendingSwap._id, startTime: chosenSlot.startTime },
      aliceToken
    );
    if (pendingAttempt.status !== 400) {
      throw new Error(`Expected 400 scheduling on pending swap, got ${pendingAttempt.status}`);
    }

    const pastAttempt = await apiCall(
      "POST",
      "/api/sessions",
      { swapId: activeSwap._id, startTime: new Date(Date.now() - 3600000).toISOString() },
      aliceToken
    );
    if (pastAttempt.status !== 400) {
      throw new Error(`Expected 400 scheduling in the past, got ${pastAttempt.status}`);
    }

    const outsiderAttempt = await apiCall(
      "POST",
      "/api/sessions",
      { swapId: activeSwap._id, startTime: chosenSlot.startTime },
      charlieToken
    );
    if (outsiderAttempt.status !== 403) {
      throw new Error(`Expected 403 for non-participant, got ${outsiderAttempt.status}`);
    }
    console.log("  ✓ Guards enforced: pending swap (400), past time (400), outsider (403)");

    // 6. Propose session (Alice -> Bob)
    const proposeRes = await apiCall(
      "POST",
      "/api/sessions",
      {
        swapId: activeSwap._id,
        startTime: chosenSlot.startTime,
        durationMinutes: 60,
        notes: "Introductory Docker & Figma tokens pairing",
      },
      aliceToken
    );
    if (proposeRes.status !== 201 || proposeRes.data.status !== "proposed") {
      throw new Error(`Expected 201 proposed session, got ${proposeRes.status}`);
    }
    const sessionId = proposeRes.data._id;

    const bobPropNotif = await Notification.findOne({ userId: bob._id, type: "session_proposed" });
    if (!bobPropNotif) {
      throw new Error("Partner did not receive session_proposed notification");
    }
    console.log("  ✓ Session proposed (HTTP 201) & timezone-aware proposal notification sent");

    // 7. Proposer cannot confirm own proposal; Partner confirms -> updates SwapRequest.nextSessionAt
    const selfConfirmRes = await apiCall("PUT", `/api/sessions/${sessionId}/confirm`, {}, aliceToken);
    if (selfConfirmRes.status !== 403) {
      throw new Error(`Expected 403 when proposer self-confirms, got ${selfConfirmRes.status}`);
    }

    const confirmRes = await apiCall("PUT", `/api/sessions/${sessionId}/confirm`, {}, bobToken);
    if (confirmRes.status !== 200 || confirmRes.data.status !== "confirmed") {
      throw new Error(`Expected 200 confirmed session, got ${confirmRes.status}`);
    }

    const refreshedSwap = await SwapRequest.findById(activeSwap._id);
    if (!refreshedSwap.nextSessionAt) {
      throw new Error("Expected SwapRequest.nextSessionAt to sync upon confirmation");
    }
    console.log("  ✓ Partner confirmed slot (HTTP 200) & SwapRequest.nextSessionAt synced");

    // 8. Conflict protection (409) & mutual availability exclusion
    const overlapAttempt = await apiCall(
      "POST",
      "/api/sessions",
      { swapId: activeSwap._id, startTime: chosenSlot.startTime, durationMinutes: 60 },
      bobToken
    );
    if (overlapAttempt.status !== 409) {
      throw new Error(`Expected 409 Conflict for overlapping confirmed slot, got ${overlapAttempt.status}`);
    }

    const updatedMutual = await apiCall(
      "GET",
      `/api/sessions/availability/${activeSwap._id}?days=5&durationMinutes=60`,
      null,
      aliceToken
    );
    if (updatedMutual.data.idealSlots.some((s) => s.startTime === chosenSlot.startTime)) {
      throw new Error("Confirmed slot should be excluded from available mutual slots");
    }
    console.log("  ✓ Double-booking rejected with HTTP 409 & booked slot excluded from availability");

    // 9. Reschedule flow (Bob proposes new slot -> Alice confirms)
    const secondSlot = updatedMutual.data.idealSlots[0] || {
      startTime: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    };
    const reschedRes = await apiCall(
      "PUT",
      `/api/sessions/${sessionId}/reschedule`,
      { startTime: secondSlot.startTime, durationMinutes: 45, notes: "Moved to 45m sprint" },
      bobToken
    );
    if (reschedRes.status !== 200 || reschedRes.data.status !== "rescheduled") {
      throw new Error(`Expected 200 rescheduled status, got ${reschedRes.status}`);
    }

    const aliceConfirmRes = await apiCall("PUT", `/api/sessions/${sessionId}/confirm`, {}, aliceToken);
    if (aliceConfirmRes.status !== 200 || aliceConfirmRes.data.status !== "confirmed") {
      throw new Error(`Expected Alice to confirm rescheduled slot, got ${aliceConfirmRes.status}`);
    }
    console.log("  ✓ Bidirectional reschedule -> partner re-confirmation flow verified");

    // 10. ICS Calendar Download with VALARM reminders
    const icsRes = await apiCall("GET", `/api/sessions/${sessionId}/ics`, null, aliceToken);
    if (
      icsRes.status !== 200 ||
      !String(icsRes.data).includes("BEGIN:VCALENDAR") ||
      !String(icsRes.data).includes("TRIGGER:-PT24H") ||
      !String(icsRes.data).includes("TRIGGER:-PT15M") ||
      !String(icsRes.data).includes("STATUS:CONFIRMED")
    ) {
      throw new Error("Invalid RFC 5545 .ics calendar payload");
    }
    console.log("  ✓ RFC 5545 .ics calendar invite generated with 24h & 15m VALARM triggers");

    // 11. Automated In-App Reminders (24h & 1h idempotency)
    // Move session to 10 hours from now and test 24h reminder sync
    await ScheduledSession.findByIdAndUpdate(sessionId, {
      startTime: new Date(Date.now() + 10 * 60 * 60 * 1000),
      endTime: new Date(Date.now() + 10.75 * 60 * 60 * 1000),
      reminderSent24h: false,
      reminderSent1h: false,
    });

    const reminderSync1 = await apiCall("POST", "/api/sessions/reminders/sync", {}, aliceToken);
    if (reminderSync1.status !== 200 || reminderSync1.data.processedCount !== 1) {
      throw new Error(`Expected 1 dispatched 24h reminder, got ${JSON.stringify(reminderSync1.data)}`);
    }
    const reminderSync2 = await apiCall("POST", "/api/sessions/reminders/sync", {}, aliceToken);
    if (reminderSync2.data.processedCount !== 0) {
      throw new Error("Expected idempotent reminder check to skip already-sent 24h alert");
    }

    // Move session to 30 mins from now and verify urgent 1h reminder fires
    await ScheduledSession.findByIdAndUpdate(sessionId, {
      startTime: new Date(Date.now() + 30 * 60 * 1000),
      endTime: new Date(Date.now() + 75 * 60 * 1000),
    });
    const reminderSync3 = await apiCall("POST", "/api/sessions/reminders/sync", {}, bobToken);
    if (
      reminderSync3.data.processedCount !== 1 ||
      reminderSync3.data.dispatched[0].tier !== "1h"
    ) {
      throw new Error(`Expected 1h urgent reminder, got ${JSON.stringify(reminderSync3.data)}`);
    }
    console.log("  ✓ Automated 24h & 1h timezone-formatted reminders verified & strictly idempotent");

    // 12. Cancel session & clear SwapRequest.nextSessionAt
    const cancelRes = await apiCall(
      "PUT",
      `/api/sessions/${sessionId}/cancel`,
      { cancelReason: "Schedule conflict resolved" },
      aliceToken
    );
    if (cancelRes.status !== 200 || cancelRes.data.status !== "cancelled") {
      throw new Error(`Expected 200 cancelled session, got ${cancelRes.status}`);
    }
    const clearedSwap = await SwapRequest.findById(activeSwap._id);
    if (clearedSwap.nextSessionAt !== null) {
      throw new Error("Expected SwapRequest.nextSessionAt to clear when only confirmed session cancelled");
    }
    console.log("  ✓ Session cancellation & SwapRequest.nextSessionAt cleanup verified");

    // Cleanup test fixtures
    await SwapRequest.deleteMany({ _id: { $in: [activeSwap._id, pendingSwap._id] } });
    await ScheduledSession.deleteMany({ _id: sessionId });
    await Notification.deleteMany({ userId: { $in: [alice._id, bob._id, charlie._id] } });
    await User.deleteMany({ email: { $in: emails } });

    console.log("✅ All Calendar Scheduling & Timezone Sync tests passed successfully (100% assertions satisfied).");
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error("❌ Schedule test suite failed:", err.message);
    server.close();
    await mongoose.disconnect();
    process.exit(1);
  }
}

runScheduleTests();
