const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { WebSocketServer, WebSocket } = require("ws");
const User = require("../Models/user");
const ClassroomRoom = require("../Models/classroom");
const {
  authorizeSwapParticipant,
  getOrCreateClassroomRoom,
} = require("../controllers/classroomController");

function rejectUpgrade(socket, statusCode, statusText) {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\n\r\n`);
  } catch {
    // ignore socket write error
  }
  socket.destroy();
}

function attachClassroomWebSocket(httpServer) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map(); // swapId -> Set<ClientMeta>

  const broadcastToRoom = (swapId, payload, excludeWs = null) => {
    const roomSet = rooms.get(swapId);
    if (!roomSet) return;
    const raw = JSON.stringify(payload);
    for (const client of roomSet) {
      if (client.ws !== excludeWs && client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(raw);
      }
    }
  };

  // Heartbeat keepalive so proxies (Render, Nginx) don't drop idle WebSockets
  const heartbeat = setInterval(() => {
    for (const roomSet of rooms.values()) {
      for (const client of roomSet) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 30000);
  if (typeof heartbeat.unref === "function") {
    heartbeat.unref();
  }

  httpServer.on("upgrade", async (req, socket, head) => {
    try {
      const parsedUrl = new URL(req.url || "/", "http://localhost");
      if (parsedUrl.pathname !== "/ws/classroom") {
        return; // Leave other upgrade paths untouched
      }

      const token = parsedUrl.searchParams.get("token");
      const swapId = parsedUrl.searchParams.get("swapId");

      if (!token || !swapId) {
        return rejectUpgrade(socket, 401, "Unauthorized");
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch {
        return rejectUpgrade(socket, 401, "Invalid Token");
      }

      const user = await User.findById(decoded.id).select("name avatar isBanned");
      if (!user || user.isBanned) {
        return rejectUpgrade(socket, 403, "Forbidden");
      }

      const authResult = await authorizeSwapParticipant(swapId, String(user._id));
      if (authResult.errorStatus) {
        return rejectUpgrade(socket, authResult.errorStatus, "Access Denied");
      }

      // Ensure room record exists in DB
      await getOrCreateClassroomRoom(authResult.swap);

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, {
          swapId: String(authResult.swap._id),
          me: authResult.me,
          partner: authResult.partner,
        });
      });
    } catch (err) {
      console.error("Classroom WebSocket upgrade error:", err.message);
      rejectUpgrade(socket, 500, "Internal Server Error");
    }
  });

  wss.on("connection", (ws, context) => {
    const { swapId, me, partner } = context;
    const userId = String(me._id);
    const partnerId = String(partner._id);

    if (!rooms.has(swapId)) {
      rooms.set(swapId, new Set());
    }
    const roomSet = rooms.get(swapId);

    const clientMeta = {
      ws,
      swapId,
      userId,
      name: me.name,
      avatar: me.avatar || "",
      isAlive: true,
      callActive: false,
      mediaState: {
        audioEnabled: false,
        videoEnabled: false,
        screenSharing: false,
      },
    };

    roomSet.add(clientMeta);

    ws.on("pong", () => {
      clientMeta.isAlive = true;
    });

    // Notify newcomer about online peers and deterministic WebRTC polite role
    const onlinePeers = [];
    for (const peer of roomSet) {
      if (peer.ws !== ws) {
        onlinePeers.push({
          userId: peer.userId,
          name: peer.name,
          avatar: peer.avatar,
          callActive: peer.callActive,
          mediaState: peer.mediaState,
        });
      }
    }

    const isPolite = userId < partnerId;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: "room:init",
          userId,
          partnerId,
          isPolite,
          onlinePeers,
        })
      );
    }

    // Notify existing room members
    broadcastToRoom(
      swapId,
      {
        type: "peer:joined",
        peer: {
          userId,
          name: clientMeta.name,
          avatar: clientMeta.avatar,
          callActive: clientMeta.callActive,
          mediaState: clientMeta.mediaState,
        },
      },
      ws
    );

    ws.on("message", async (rawData) => {
      let msg;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== "string") return;

      try {
        switch (msg.type) {
          case "ping": {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
            }
            break;
          }

          case "rtc:ready": {
            const wasActive = clientMeta.callActive;
            clientMeta.callActive = msg.callActive !== false;
            if (msg.mediaState) {
              clientMeta.mediaState = { ...clientMeta.mediaState, ...msg.mediaState };
            }
            broadcastToRoom(
              swapId,
              {
                type: "rtc:ready",
                userId,
                name: clientMeta.name,
                callActive: clientMeta.callActive,
                mediaState: clientMeta.mediaState,
              },
              ws
            );
            if (!wasActive && clientMeta.callActive) {
              await ClassroomRoom.findOneAndUpdate(
                { swapId },
                { $inc: { totalCallsCount: 1 }, lastActiveAt: new Date() }
              );
            }
            break;
          }

          case "rtc:signal": {
            // Relay SDP offer/answer or ICE candidate directly to peer
            broadcastToRoom(
              swapId,
              {
                type: "rtc:signal",
                fromUserId: userId,
                payload: msg.payload,
              },
              ws
            );
            break;
          }

          case "rtc:leave": {
            clientMeta.callActive = false;
            clientMeta.mediaState = {
              audioEnabled: false,
              videoEnabled: false,
              screenSharing: false,
            };
            broadcastToRoom(
              swapId,
              {
                type: "rtc:leave",
                userId,
              },
              ws
            );
            break;
          }

          case "media:state": {
            if (msg.mediaState && typeof msg.mediaState === "object") {
              clientMeta.mediaState = { ...clientMeta.mediaState, ...msg.mediaState };
              broadcastToRoom(
                swapId,
                {
                  type: "media:state",
                  userId,
                  mediaState: clientMeta.mediaState,
                },
                ws
              );
            }
            break;
          }

          case "wb:cursor": {
            broadcastToRoom(
              swapId,
              {
                type: "wb:cursor",
                userId,
                name: clientMeta.name,
                x: Number(msg.x) || 0,
                y: Number(msg.y) || 0,
                visible: msg.visible !== false,
              },
              ws
            );
            break;
          }

          case "wb:stroke": {
            const s = msg.stroke;
            if (!s) break;
            const cleanStroke = {
              id: s.id || crypto.randomUUID(),
              tool: s.tool || "pen",
              color: s.color || "#4f46e5",
              width: Math.min(40, Math.max(1, Number(s.width) || 3)),
              points: Array.isArray(s.points) ? s.points.slice(0, 2000) : [],
              text: typeof s.text === "string" ? s.text.slice(0, 500) : "",
              authorId: me._id,
              createdAt: new Date(),
            };

            broadcastToRoom(swapId, { type: "wb:stroke", stroke: cleanStroke }, ws);

            await ClassroomRoom.findOneAndUpdate(
              { swapId },
              {
                $push: {
                  strokes: {
                    $each: [cleanStroke],
                    $slice: -500,
                  },
                },
                lastActiveAt: new Date(),
              }
            );
            break;
          }

          case "wb:undo": {
            const targetStrokeId = msg.strokeId;
            if (targetStrokeId) {
              await ClassroomRoom.findOneAndUpdate(
                { swapId },
                {
                  $pull: { strokes: { id: targetStrokeId } },
                  lastActiveAt: new Date(),
                }
              );
              broadcastToRoom(
                swapId,
                { type: "wb:undo", strokeId: targetStrokeId, byUserId: userId },
                ws
              );
            }
            break;
          }

          case "wb:clear": {
            await ClassroomRoom.findOneAndUpdate(
              { swapId },
              { strokes: [], lastActiveAt: new Date() }
            );
            broadcastToRoom(swapId, { type: "wb:clear", byUserId: userId }, ws);
            break;
          }

          case "pad:update": {
            const content = typeof msg.content === "string" ? msg.content : "";
            const language = typeof msg.language === "string" ? msg.language : "markdown";
            const updatedAt = new Date();

            broadcastToRoom(
              swapId,
              {
                type: "pad:update",
                userId,
                content,
                language,
                updatedAt: updatedAt.toISOString(),
              },
              ws
            );

            await ClassroomRoom.findOneAndUpdate(
              { swapId },
              {
                scratchpad: {
                  content,
                  language,
                  updatedBy: me._id,
                  updatedAt,
                },
                lastActiveAt: updatedAt,
              }
            );
            break;
          }

          case "chat:message": {
            const cleanText = typeof msg.text === "string" ? msg.text.trim() : "";
            if (!cleanText) break;

            const chatItem = {
              id: msg.clientMsgId || crypto.randomUUID(),
              senderId: me._id,
              senderName: clientMeta.name,
              senderAvatar: clientMeta.avatar,
              text: cleanText.slice(0, 2000),
              timestamp: new Date(),
            };

            broadcastToRoom(
              swapId,
              {
                type: "chat:message",
                message: chatItem,
                clientMsgId: msg.clientMsgId,
              },
              null
            );

            await ClassroomRoom.findOneAndUpdate(
              { swapId },
              {
                $push: {
                  chatMessages: {
                    $each: [chatItem],
                    $slice: -200,
                  },
                },
                lastActiveAt: new Date(),
              }
            );
            break;
          }

          default:
            break;
        }
      } catch (err) {
        console.error("Classroom WS message error:", err.message);
      }
    });

    const handleDisconnect = () => {
      const set = rooms.get(swapId);
      if (set) {
        set.delete(clientMeta);
        if (set.size === 0) {
          rooms.delete(swapId);
        } else {
          broadcastToRoom(
            swapId,
            {
              type: "peer:left",
              userId,
              name: clientMeta.name,
            },
            null
          );
        }
      }
    };

    ws.on("close", handleDisconnect);
    ws.on("error", handleDisconnect);
  });

  const close = () => {
    clearInterval(heartbeat);
    for (const roomSet of rooms.values()) {
      for (const client of roomSet) {
        try {
          client.ws.close(1001, "Server shutting down");
        } catch {
          // ignore
        }
      }
    }
    rooms.clear();
    wss.close();
  };

  return { wss, close };
}

module.exports = { attachClassroomWebSocket };
