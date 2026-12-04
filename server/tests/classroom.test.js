// Integration Test Suite for WebRTC Video Classroom, Signaling & Collaborative Whiteboard
require("dotenv").config({ path: __dirname + "/../.env" });
const http = require("http");
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { WebSocket } = require("ws");

const app = express();
app.use(express.json());

const authRoutes = require("../routes/auth");
const classroomRoutes = require("../routes/classroom");
const { attachClassroomWebSocket } = require("../services/classroomSocket");

app.use("/api/auth", authRoutes);
app.use("/api/classroom", classroomRoutes);

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const waiters = [];
    const ws = new WebSocket(url);

    ws.on("message", (raw) => {
      const parsed = JSON.parse(raw.toString());
      const idx = waiters.findIndex((w) => w.predicate(parsed));
      if (idx >= 0) {
        const [waiter] = waiters.splice(idx, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(parsed);
      } else {
        messages.push(parsed);
      }
    });

    const waitFor = (predicate, timeoutMs = 4000) => {
      const existingIdx = messages.findIndex(predicate);
      if (existingIdx >= 0) {
        return Promise.resolve(messages.splice(existingIdx, 1)[0]);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const i = waiters.findIndex((w) => w.timer === timer);
          if (i >= 0) waiters.splice(i, 1);
          rej(new Error("Timed out waiting for WebSocket message"));
        }, timeoutMs);
        waiters.push({ predicate, resolve: res, reject: rej, timer });
      });
    };

    ws.once("open", () => resolve({ ws, waitFor }));
    ws.once("error", (err) => reject(err));
    ws.once("unexpected-response", (req, res) => {
      reject(new Error(`WS_REJECT_${res.statusCode}`));
    });
  });
}

async function runClassroomTests() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017/skill-swap");
  console.log("Connected to MongoDB for classroom test suite...");

  const server = http.createServer(app);
  const classroomWs = attachClassroomWebSocket(server);

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;
  const wsBaseUrl = `ws://localhost:${port}/ws/classroom`;

  const User = require("../Models/user");
  const SwapRequest = require("../Models/swaprequest");
  const ClassroomRoom = require("../Models/classroom");
  const Notification = require("../Models/notification");

  const apiCall = async (method, path, body = null, token = null) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    return { status: res.status, data };
  };

  let aliceSocket = null;
  let bobSocket = null;

  try {
    console.log("Running WebRTC Video Classroom & Whiteboard Integration Tests...");

    const emails = [
      "room_alice@test.io",
      "room_bob@test.io",
      "room_charlie@test.io",
    ];
    await User.deleteMany({ email: { $in: emails } });

    const passwordHash = await bcrypt.hash("Password123!", 10);
    const alice = await User.create({
      name: "Alice Mentor",
      email: "room_alice@test.io",
      password: passwordHash,
    });
    const bob = await User.create({
      name: "Bob Learner",
      email: "room_bob@test.io",
      password: passwordHash,
    });
    const charlie = await User.create({
      name: "Charlie Intruder",
      email: "room_charlie@test.io",
      password: passwordHash,
    });

    const secret = process.env.JWT_SECRET || "fallback_secret";
    const aliceToken = jwt.sign({ id: alice._id }, secret);
    const bobToken = jwt.sign({ id: bob._id }, secret);
    const charlieToken = jwt.sign({ id: charlie._id }, secret);

    const activeSwap = await SwapRequest.create({
      fromUser: alice._id,
      toUser: bob._id,
      offeredSkill: "React Custom Hooks",
      requestedSkill: "Blender 3D Lighting",
      exchangeType: "direct_barter",
      status: "accepted",
    });

    const pendingSwap = await SwapRequest.create({
      fromUser: alice._id,
      toUser: bob._id,
      offeredSkill: "GraphQL",
      requestedSkill: "SQL Tuning",
      status: "pending",
    });

    // 1. Auth & Participant Guards on REST & WebSocket
    const unauthRes = await apiCall("GET", `/api/classroom/${activeSwap._id}`);
    if (unauthRes.status !== 401) {
      throw new Error(`Expected 401 for unauthenticated classroom fetch, got ${unauthRes.status}`);
    }

    const outsiderRes = await apiCall("GET", `/api/classroom/${activeSwap._id}`, null, charlieToken);
    if (outsiderRes.status !== 403) {
      throw new Error(`Expected 403 for non-participant HTTP request, got ${outsiderRes.status}`);
    }

    const pendingRes = await apiCall("GET", `/api/classroom/${pendingSwap._id}`, null, aliceToken);
    if (pendingRes.status !== 400) {
      throw new Error(`Expected 400 for pending swap classroom access, got ${pendingRes.status}`);
    }

    let wsRejected = false;
    try {
      await connectWs(`${wsBaseUrl}?swapId=${activeSwap._id}&token=${encodeURIComponent(charlieToken)}`);
    } catch (err) {
      wsRejected = err.message.includes("WS_REJECT_403");
    }
    if (!wsRejected) {
      throw new Error("Expected unauthorized WebSocket upgrade for Charlie to be rejected with 403");
    }
    console.log("  ✓ REST (401/403/400) & WebSocket upgrade (403) security guards verified");

    // 2. Initialize Classroom Room via REST
    const roomRes = await apiCall("GET", `/api/classroom/${activeSwap._id}`, null, aliceToken);
    if (
      roomRes.status !== 200 ||
      !roomRes.data.room?.roomCode?.startsWith("ROOM-") ||
      !Array.isArray(roomRes.data.iceServers) ||
      roomRes.data.iceServers.length === 0
    ) {
      throw new Error(`Invalid classroom initialization payload: ${JSON.stringify(roomRes.data)}`);
    }
    console.log(`  ✓ Classroom initialized (${roomRes.data.room.roomCode}) with STUN ICE servers`);

    // 3. Notify Partner Invite Notification
    const notifyRes = await apiCall("POST", `/api/classroom/${activeSwap._id}/notify`, {}, aliceToken);
    if (notifyRes.status !== 201) {
      throw new Error(`Expected 201 on classroom invite notification, got ${notifyRes.status}`);
    }
    const notifDoc = await Notification.findOne({
      userId: bob._id,
      type: "classroom_invite",
    });
    if (!notifDoc || !notifDoc.link.includes(String(activeSwap._id))) {
      throw new Error("Partner did not receive classroom_invite notification with classroom link");
    }
    console.log("  ✓ Live classroom invitation notification dispatched to partner");

    // 4. Dual WebSocket Peer Connection & Deterministic Polite-Peer Role
    aliceSocket = await connectWs(
      `${wsBaseUrl}?swapId=${activeSwap._id}&token=${encodeURIComponent(aliceToken)}`
    );
    const aliceInit = await aliceSocket.waitFor((m) => m.type === "room:init");

    bobSocket = await connectWs(
      `${wsBaseUrl}?swapId=${activeSwap._id}&token=${encodeURIComponent(bobToken)}`
    );
    const bobInit = await bobSocket.waitFor((m) => m.type === "room:init");
    const peerJoinedMsg = await aliceSocket.waitFor((m) => m.type === "peer:joined");

    if (
      aliceInit.isPolite === bobInit.isPolite ||
      bobInit.onlinePeers.length !== 1 ||
      peerJoinedMsg.peer.userId !== String(bob._id)
    ) {
      throw new Error("Peer presence or symmetric WebRTC polite-peer assignment failed");
    }
    console.log(
      `  ✓ Dual WS peers synced (Alice isPolite=${aliceInit.isPolite}, Bob isPolite=${bobInit.isPolite})`
    );

    // 5. WebRTC SDP Offer/Answer & ICE Candidate Relay
    aliceSocket.ws.send(
      JSON.stringify({
        type: "rtc:ready",
        callActive: true,
        mediaState: { audioEnabled: true, videoEnabled: true, screenSharing: false },
      })
    );
    const bobReady = await bobSocket.waitFor((m) => m.type === "rtc:ready");
    if (!bobReady.callActive || !bobReady.mediaState.videoEnabled) {
      throw new Error("Partner did not receive rtc:ready state");
    }

    aliceSocket.ws.send(
      JSON.stringify({
        type: "rtc:signal",
        payload: { description: { type: "offer", sdp: "v=0-mock-offer-sdp" } },
      })
    );
    const relayedOffer = await bobSocket.waitFor((m) => m.type === "rtc:signal");
    if (relayedOffer.payload?.description?.type !== "offer") {
      throw new Error("SDP offer did not relay cleanly to Bob");
    }

    bobSocket.ws.send(
      JSON.stringify({
        type: "rtc:signal",
        payload: { candidate: { candidate: "candidate:1 1 UDP 2122252543 127.0.0.1 54321 typ host" } },
      })
    );
    const relayedIce = await aliceSocket.waitFor((m) => m.type === "rtc:signal");
    if (!relayedIce.payload?.candidate) {
      throw new Error("ICE candidate did not relay cleanly to Alice");
    }
    console.log("  ✓ WebRTC signaling (rtc:ready, SDP offer & ICE candidate relay) verified");

    // 6. Collaborative Whiteboard Real-Time Sync + Persistence + Undo + Clear
    aliceSocket.ws.send(
      JSON.stringify({
        type: "wb:stroke",
        stroke: {
          id: "stroke-test-1",
          tool: "arrow",
          color: "#4f46e5",
          width: 4,
          points: [{ x: 100, y: 120 }, { x: 400, y: 300 }],
        },
      })
    );
    const relayedStroke = await bobSocket.waitFor((m) => m.type === "wb:stroke");
    if (relayedStroke.stroke?.id !== "stroke-test-1") {
      throw new Error("Whiteboard stroke did not broadcast to partner");
    }

    // Small settle wait for async Mongo write
    await new Promise((r) => setTimeout(r, 150));
    const roomAfterStroke = await ClassroomRoom.findOne({ swapId: activeSwap._id });
    if (roomAfterStroke.strokes.length !== 1 || roomAfterStroke.strokes[0].id !== "stroke-test-1") {
      throw new Error("Whiteboard stroke was not persisted in MongoDB");
    }

    aliceSocket.ws.send(JSON.stringify({ type: "wb:undo", strokeId: "stroke-test-1" }));
    const undoMsg = await bobSocket.waitFor((m) => m.type === "wb:undo");
    if (undoMsg.strokeId !== "stroke-test-1") {
      throw new Error("Undo command did not broadcast cleanly");
    }
    await new Promise((r) => setTimeout(r, 120));
    const roomAfterUndo = await ClassroomRoom.findOne({ swapId: activeSwap._id });
    if (roomAfterUndo.strokes.length !== 0) {
      throw new Error("Undo did not remove stroke from MongoDB");
    }

    // Add stroke via REST fallback and clear via WS
    await apiCall(
      "POST",
      `/api/classroom/${activeSwap._id}/whiteboard/stroke`,
      { id: "rest-stroke-2", tool: "text", points: [{ x: 50, y: 60 }], text: "Architecture" },
      bobToken
    );
    bobSocket.ws.send(JSON.stringify({ type: "wb:clear" }));
    await aliceSocket.waitFor((m) => m.type === "wb:clear");
    await new Promise((r) => setTimeout(r, 120));
    const roomAfterClear = await ClassroomRoom.findOne({ swapId: activeSwap._id });
    if (roomAfterClear.strokes.length !== 0) {
      throw new Error("Clear command did not wipe persisted strokes");
    }
    console.log("  ✓ Collaborative Whiteboard stroke sync, undo, clear & persistence verified");

    // 7. Shared Live Code Scratchpad & In-Call Chat Persistence
    aliceSocket.ws.send(
      JSON.stringify({
        type: "pad:update",
        content: "export function useCustomSwap() { return true; }",
        language: "javascript",
      })
    );
    const padUpdate = await bobSocket.waitFor((m) => m.type === "pad:update");
    if (padUpdate.language !== "javascript" || !padUpdate.content.includes("useCustomSwap")) {
      throw new Error("Scratchpad update failed to sync");
    }

    bobSocket.ws.send(
      JSON.stringify({
        type: "chat:message",
        text: "Screen share looks super crisp!",
        clientMsgId: "cli-chat-1",
      })
    );
    const aliceChat = await aliceSocket.waitFor((m) => m.type === "chat:message");
    if (aliceChat.message?.text !== "Screen share looks super crisp!") {
      throw new Error("In-room chat message did not broadcast");
    }
    await new Promise((r) => setTimeout(r, 150));
    const finalRoom = await ClassroomRoom.findOne({ swapId: activeSwap._id });
    if (
      finalRoom.scratchpad.language !== "javascript" ||
      finalRoom.chatMessages.length !== 1 ||
      finalRoom.totalCallsCount < 1
    ) {
      throw new Error("Scratchpad, chat history, or call counter did not persist cleanly");
    }
    console.log("  ✓ Live Code Scratchpad, In-Call Chat & session counters synced & persisted");

    // 8. Peer disconnect emits peer:left
    bobSocket.ws.close();
    const leftMsg = await aliceSocket.waitFor((m) => m.type === "peer:left");
    if (leftMsg.userId !== String(bob._id)) {
      throw new Error("Peer disconnect did not broadcast peer:left");
    }
    console.log("  ✓ Graceful peer disconnect presence notification verified");

    // Cleanup test fixtures
    aliceSocket?.ws?.close();
    await ClassroomRoom.deleteMany({ swapId: { $in: [activeSwap._id, pendingSwap._id] } });
    await SwapRequest.deleteMany({ _id: { $in: [activeSwap._id, pendingSwap._id] } });
    await Notification.deleteMany({ userId: { $in: [alice._id, bob._id, charlie._id] } });
    await User.deleteMany({ email: { $in: emails } });

    console.log("✅ All WebRTC Video Classroom & Whiteboard tests passed successfully (100% assertions satisfied).");
    classroomWs.close();
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error("❌ Classroom test suite failed:", err.message);
    aliceSocket?.ws?.close();
    bobSocket?.ws?.close();
    classroomWs.close();
    server.close();
    await mongoose.disconnect();
    process.exit(1);
  }
}

runClassroomTests();
