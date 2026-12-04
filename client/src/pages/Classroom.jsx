import { useState, useEffect, useRef, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  getClassroomRoom,
  getClassroomWsUrl,
  notifyClassroomPartner,
  completeSwapRequest,
  updateClassroomScratchpad,
  addWhiteboardStroke,
  clearClassroomWhiteboard,
} from "../services/api";
import CollaborativeWhiteboard from "../components/CollaborativeWhiteboard";
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  MonitorUp,
  MonitorOff,
  PhoneCall,
  PhoneOff,
  PenTool,
  Code2,
  MessageSquare,
  Send,
  BellRing,
  ArrowLeft,
  Columns,
  Maximize2,
  CheckCircle2,
  Copy,
  Check,
  Download,
  ExternalLink,
  AlertCircle,
  Wifi,
} from "lucide-react";

const Classroom = () => {
  const { swapId } = useParams();
  const navigate = useNavigate();
  const { user, token, refreshUser } = useAuth();

  // Room & swap state
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [swap, setSwap] = useState(null);
  const [partner, setPartner] = useState(null);
  const [roomCode, setRoomCode] = useState("");
  const [iceServers, setIceServers] = useState([]);
  const [toast, setToast] = useState("");

  // Layout & Panels
  const [layoutMode, setLayoutMode] = useState("split"); // "split" | "board" | "video"
  const [workspaceTab, setWorkspaceTab] = useState("whiteboard"); // "whiteboard" | "scratchpad"
  const [chatOpen, setChatOpen] = useState(true);
  const [unreadChat, setUnreadChat] = useState(0);

  // Realtime WS & Peer presence
  const [wsConnected, setWsConnected] = useState(false);
  const [isPolite, setIsPolite] = useState(false);
  const [partnerOnline, setPartnerOnline] = useState(false);
  const [partnerCallActive, setPartnerCallActive] = useState(false);
  const [partnerMediaState, setPartnerMediaState] = useState({
    audioEnabled: false,
    videoEnabled: false,
    screenSharing: false,
  });

  // WebRTC Local & Remote Media State
  const [callActive, setCallActive] = useState(false);
  const [rtcState, setRtcState] = useState("standby"); // standby | connecting | connected | disconnected
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [mediaNotice, setMediaNotice] = useState("");
  const [callSeconds, setCallSeconds] = useState(0);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);

  // Whiteboard, Scratchpad & Chat
  const [strokes, setStrokes] = useState([]);
  const [remoteCursor, setRemoteCursor] = useState(null);
  const [scratchpadContent, setScratchpadContent] = useState("");
  const [scratchpadLang, setScratchpadLang] = useState("markdown");
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [copiedPad, setCopiedPad] = useState(false);
  const [ringing, setRinging] = useState(false);

  // Refs for WebRTC + WS + Videos
  const wsRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const chatEndRef = useRef(null);

  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  const isPoliteRef = useRef(false);
  const callActiveRef = useRef(false);
  const iceServersRef = useRef([]);
  const pendingSignalsRef = useRef([]);
  const padDebounceRef = useRef(null);

  useEffect(() => {
    isPoliteRef.current = isPolite;
  }, [isPolite]);

  useEffect(() => {
    callActiveRef.current = callActive;
  }, [callActive]);

  useEffect(() => {
    iceServersRef.current = iceServers;
  }, [iceServers]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 4500);
  }, []);

  const sendWs = useCallback((obj) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }, []);

  // Re-attach streams whenever layout mounts/remounts video elements
  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = screenSharing
        ? screenStreamRef.current
        : localStreamRef.current;
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
  }, [callActive, screenSharing, layoutMode, hasRemoteStream]);

  // Call duration timer
  useEffect(() => {
    if (!callActive) {
      setCallSeconds(0);
      return;
    }
    const timer = setInterval(() => {
      setCallSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [callActive]);

  // Auto-scroll classroom chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages.length]);

  const formatDuration = (secs) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  };

  // Load classroom room state over REST
  useEffect(() => {
    let cancelled = false;
    const initRoom = async () => {
      try {
        setLoading(true);
        setError("");
        const { data } = await getClassroomRoom(swapId);
        if (cancelled) return;

        setSwap(data.swap);
        setPartner(data.partner);
        setRoomCode(data.room.roomCode);
        setStrokes(data.room.strokes || []);
        setScratchpadContent(data.room.scratchpad?.content || "");
        setScratchpadLang(data.room.scratchpad?.language || "markdown");
        setChatMessages(data.room.chatMessages || []);
        setIceServers(data.iceServers || []);
      } catch (err) {
        if (!cancelled) {
          setError(
            err.response?.data?.msg ||
              "Could not access this video classroom. Make sure this swap has been accepted."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    if (swapId) initRoom();
    return () => {
      cancelled = true;
    };
  }, [swapId]);

  // Process incoming WebRTC SDP / ICE using MDN Perfect Negotiation
  const handleRtcSignal = useCallback(
    async (payload) => {
      const pc = pcRef.current;
      if (!pc) {
        // Buffer signal until user clicks Join/Start Call and initializes RTCPeerConnection
        if (payload?.description?.type === "offer") {
          pendingSignalsRef.current = [{ payload }];
        } else {
          pendingSignalsRef.current.push({ payload });
        }
        return;
      }

      try {
        const { description, candidate } = payload || {};
        if (description) {
          const offerCollision =
            description.type === "offer" &&
            (makingOfferRef.current || pc.signalingState !== "stable");

          ignoreOfferRef.current = !isPoliteRef.current && offerCollision;
          if (ignoreOfferRef.current) return;

          await pc.setRemoteDescription(description);
          if (description.type === "offer") {
            await pc.setLocalDescription();
            sendWs({
              type: "rtc:signal",
              payload: { description: pc.localDescription },
            });
          }
        } else if (candidate) {
          try {
            await pc.addIceCandidate(candidate);
          } catch (iceErr) {
            if (!ignoreOfferRef.current) {
              console.warn("ICE candidate warning:", iceErr);
            }
          }
        }
      } catch (err) {
        console.error("WebRTC signal processing error:", err);
      }
    },
    [sendWs]
  );

  // Trigger offer manually when a partner joins after us
  const sendRenegotiationOffer = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || pc.signalingState !== "stable") return;
    try {
      makingOfferRef.current = true;
      const offer = await pc.createOffer({ iceRestart: pc.connectionState === "failed" });
      await pc.setLocalDescription(offer);
      sendWs({
        type: "rtc:signal",
        payload: { description: pc.localDescription },
      });
    } catch (err) {
      console.error("Offer creation error:", err);
    } finally {
      makingOfferRef.current = false;
    }
  }, [sendWs]);

  // Establish WebSocket room connection
  useEffect(() => {
    if (!swap || !token) return;

    const wsUrl = getClassroomWsUrl(swapId, token);
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
    };

    ws.onmessage = async (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      switch (msg.type) {
        case "room:init": {
          setIsPolite(Boolean(msg.isPolite));
          if (msg.onlinePeers?.length > 0) {
            setPartnerOnline(true);
            const p = msg.onlinePeers[0];
            setPartnerCallActive(Boolean(p.callActive));
            if (p.mediaState) setPartnerMediaState(p.mediaState);
          }
          break;
        }

        case "peer:joined": {
          setPartnerOnline(true);
          if (msg.peer) {
            setPartnerCallActive(Boolean(msg.peer.callActive));
            if (msg.peer.mediaState) setPartnerMediaState(msg.peer.mediaState);
          }
          showToast(`${msg.peer?.name || "Your partner"} entered the classroom!`);
          break;
        }

        case "peer:left": {
          setPartnerOnline(false);
          setPartnerCallActive(false);
          setRemoteCursor(null);
          setHasRemoteStream(false);
          setRtcState(callActiveRef.current ? "connecting" : "standby");
          break;
        }

        case "rtc:ready": {
          setPartnerCallActive(Boolean(msg.callActive));
          if (msg.mediaState) setPartnerMediaState(msg.mediaState);
          if (callActiveRef.current && msg.callActive && pcRef.current) {
            if (!isPoliteRef.current || pcRef.current.connectionState !== "connected") {
              await sendRenegotiationOffer();
            }
          }
          break;
        }

        case "rtc:signal": {
          await handleRtcSignal(msg.payload);
          break;
        }

        case "rtc:leave": {
          setPartnerCallActive(false);
          setHasRemoteStream(false);
          if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
          remoteStreamRef.current = null;
          setRtcState(callActiveRef.current ? "connecting" : "standby");
          break;
        }

        case "media:state": {
          if (msg.mediaState) setPartnerMediaState(msg.mediaState);
          break;
        }

        case "wb:stroke": {
          if (msg.stroke) {
            setStrokes((prev) =>
              prev.some((s) => s.id === msg.stroke.id) ? prev : [...prev, msg.stroke]
            );
          }
          break;
        }

        case "wb:undo": {
          if (msg.strokeId) {
            setStrokes((prev) => prev.filter((s) => s.id !== msg.strokeId));
          }
          break;
        }

        case "wb:clear": {
          setStrokes([]);
          break;
        }

        case "wb:cursor": {
          setRemoteCursor({
            x: msg.x,
            y: msg.y,
            name: msg.name,
            visible: msg.visible,
          });
          break;
        }

        case "pad:update": {
          if (msg.content !== undefined) setScratchpadContent(msg.content);
          if (msg.language) setScratchpadLang(msg.language);
          break;
        }

        case "chat:message": {
          if (msg.message) {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev, msg.message];
            });
            if (String(msg.message.senderId) !== String(user?._id)) {
              setChatOpen((currentlyOpen) => {
                if (!currentlyOpen) setUnreadChat((u) => u + 1);
                return currentlyOpen;
              });
            }
          }
          break;
        }

        default:
          break;
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [swap, swapId, token, user?._id, handleRtcSignal, sendRenegotiationOffer, showToast]);

  // Clean up WebRTC & local media tracks
  const leaveVideoCall = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteStreamRef.current = null;
    pendingSignalsRef.current = [];
    setHasRemoteStream(false);
    setScreenSharing(false);
    setCallActive(false);
    setRtcState("standby");
    setMediaNotice("");
    sendWs({ type: "rtc:leave" });
  }, [sendWs]);

  // Ensure unmount stops camera/mic cleanly
  useEffect(() => {
    return () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (pcRef.current) {
        pcRef.current.close();
      }
    };
  }, []);

  // Start or Join WebRTC P2P Video/Audio Call
  const handleStartCall = async (withMedia = true) => {
    setMediaNotice("");
    let stream = null;
    let micOk = false;
    let camOk = false;

    if (withMedia && navigator.mediaDevices?.getUserMedia) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        micOk = stream.getAudioTracks().length > 0;
        camOk = stream.getVideoTracks().length > 0;
      } catch {
        // Try audio-only fallback if camera blocked/absent
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
          micOk = stream.getAudioTracks().length > 0;
          setMediaNotice("Camera unavailable — joined with Audio + Whiteboard mode.");
        } catch {
          setMediaNotice("No camera/mic access detected — joined in Listen & Whiteboard mode.");
        }
      }
    } else if (!withMedia) {
      setMediaNotice("Joined in Listen & Whiteboard Studio mode (mic/cam muted).");
    }

    localStreamRef.current = stream;
    setAudioEnabled(micOk);
    setVideoEnabled(camOk);
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }

    // Create RTCPeerConnection
    const pc = new RTCPeerConnection({
      iceServers: iceServersRef.current.length
        ? iceServersRef.current
        : [{ urls: "stun:stun.l.google.com:19302" }],
    });
    pcRef.current = pc;

    const remoteStream = new MediaStream();
    remoteStreamRef.current = remoteStream;

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        event.streams[0].getTracks().forEach((track) => {
          if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
            remoteStream.addTrack(track);
          }
        });
      } else {
        remoteStream.addTrack(event.track);
      }
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
      }
      setHasRemoteStream(true);
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendWs({
          type: "rtc:signal",
          payload: { candidate: event.candidate },
        });
      }
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === "connected") setRtcState("connected");
      else if (st === "connecting" || st === "new") setRtcState("connecting");
      else if (st === "disconnected" || st === "failed") setRtcState("disconnected");
    };

    pc.onnegotiationneeded = async () => {
      try {
        makingOfferRef.current = true;
        await pc.setLocalDescription();
        sendWs({
          type: "rtc:signal",
          payload: { description: pc.localDescription },
        });
      } catch (err) {
        console.error("Negotiation error:", err);
      } finally {
        makingOfferRef.current = false;
      }
    };

    if (stream) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    } else {
      // Allow receiving partner's audio/video even in listen-only mode
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });
    }

    setCallActive(true);
    setRtcState("connecting");

    const mediaState = {
      audioEnabled: micOk,
      videoEnabled: camOk,
      screenSharing: false,
    };
    sendWs({ type: "rtc:ready", callActive: true, mediaState });

    // Drain any buffered incoming offer/ICE signals
    if (pendingSignalsRef.current.length > 0) {
      const queued = [...pendingSignalsRef.current];
      pendingSignalsRef.current = [];
      for (const item of queued) {
        await handleRtcSignal(item.payload);
      }
    }
  };

  // Toggle Microphone
  const handleToggleAudio = () => {
    const tracks = localStreamRef.current?.getAudioTracks() || [];
    if (tracks.length === 0) {
      showToast("No active microphone track found.");
      return;
    }
    const next = !audioEnabled;
    tracks.forEach((t) => {
      t.enabled = next;
    });
    setAudioEnabled(next);
    sendWs({
      type: "media:state",
      mediaState: { audioEnabled: next, videoEnabled, screenSharing },
    });
  };

  // Toggle Camera
  const handleToggleVideo = () => {
    const tracks = localStreamRef.current?.getVideoTracks() || [];
    if (tracks.length === 0) {
      showToast("No camera track found.");
      return;
    }
    const next = !videoEnabled;
    tracks.forEach((t) => {
      t.enabled = next;
    });
    setVideoEnabled(next);
    sendWs({
      type: "media:state",
      mediaState: { audioEnabled, videoEnabled: next, screenSharing },
    });
  };

  // Stop Screen Share and revert to camera
  const stopScreenShare = useCallback(async () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    const camTrack = localStreamRef.current?.getVideoTracks()?.[0] || null;
    if (pcRef.current) {
      const videoSender = pcRef.current
        .getSenders()
        .find((s) => s.track?.kind === "video" || s.track === null);
      if (videoSender) {
        await videoSender.replaceTrack(camTrack);
      }
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    setScreenSharing(false);
    sendWs({
      type: "media:state",
      mediaState: { audioEnabled, videoEnabled, screenSharing: false },
    });
  }, [audioEnabled, videoEnabled, sendWs]);

  // Start Screen Share
  const handleToggleScreenShare = async () => {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      showToast("Screen sharing is not supported in this browser.");
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      screenStreamRef.current = displayStream;

      screenTrack.onended = () => {
        stopScreenShare();
      };

      if (pcRef.current) {
        const videoSender = pcRef.current.getSenders().find((s) => s.track?.kind === "video");
        if (videoSender) {
          await videoSender.replaceTrack(screenTrack);
        } else {
          pcRef.current.addTrack(screenTrack, displayStream);
        }
      }

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
      }

      setScreenSharing(true);
      sendWs({
        type: "media:state",
        mediaState: { audioEnabled, videoEnabled, screenSharing: true },
      });
    } catch {
      // User dismissed screen picker
    }
  };

  // Whiteboard Actions (WebSocket + REST fallback)
  const handleCommitStroke = async (stroke) => {
    const strokeWithAuthor = { ...stroke, authorId: user?._id };
    setStrokes((prev) => [...prev, strokeWithAuthor]);
    const sentOverWs = sendWs({ type: "wb:stroke", stroke: strokeWithAuthor });
    if (!sentOverWs) {
      try {
        await addWhiteboardStroke(swapId, strokeWithAuthor);
      } catch (err) {
        console.error("REST whiteboard fallback failed:", err);
      }
    }
  };

  const handleUndoStroke = () => {
    if (strokes.length === 0) return;
    // Prefer undoing caller's latest stroke, fallback to very last stroke
    const reversedIdx = [...strokes]
      .reverse()
      .findIndex((s) => String(s.authorId) === String(user?._id));
    const targetIndex = reversedIdx >= 0 ? strokes.length - 1 - reversedIdx : strokes.length - 1;
    const targetStroke = strokes[targetIndex];
    if (!targetStroke) return;

    setStrokes((prev) => prev.filter((s) => s.id !== targetStroke.id));
    sendWs({ type: "wb:undo", strokeId: targetStroke.id });
  };

  const handleClearBoard = async () => {
    setStrokes([]);
    const sentOverWs = sendWs({ type: "wb:clear" });
    if (!sentOverWs) {
      await clearClassroomWhiteboard(swapId).catch(() => {});
    }
  };

  const handleCursorMove = (x, y, visible) => {
    sendWs({ type: "wb:cursor", x, y, visible });
  };

  // Shared Code / Lesson Pad Change
  const handleScratchpadChange = (newVal, newLang = scratchpadLang) => {
    setScratchpadContent(newVal);
    setScratchpadLang(newLang);

    if (padDebounceRef.current) clearTimeout(padDebounceRef.current);
    padDebounceRef.current = setTimeout(() => {
      const sent = sendWs({ type: "pad:update", content: newVal, language: newLang });
      if (!sent) {
        updateClassroomScratchpad(swapId, { content: newVal, language: newLang }).catch(() => {});
      }
    }, 180);
  };

  const handleCopyPad = () => {
    navigator.clipboard.writeText(scratchpadContent);
    setCopiedPad(true);
    setTimeout(() => setCopiedPad(false), 2000);
  };

  const handleDownloadNotes = () => {
    const blob = new Blob([scratchpadContent], { type: "text/markdown;charset=utf-8" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `skillswap-notes-${roomCode || "session"}.md`;
    link.click();
    window.URL.revokeObjectURL(url);
  };

  // In-Call Chat Submit
  const handleSendChat = (e) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    setChatInput("");
    const clientMsgId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    sendWs({ type: "chat:message", text, clientMsgId });
  };

  // Invite Partner Notification
  const handleRingPartner = async () => {
    try {
      setRinging(true);
      const { data } = await notifyClassroomPartner(swapId);
      showToast(data.msg || "Classroom invitation sent!");
    } catch (err) {
      showToast(err.response?.data?.msg || "Could not notify partner.");
    } finally {
      setRinging(false);
    }
  };

  // Complete Swap right from Classroom
  const handleCompleteSwapFromRoom = async () => {
    if (
      !window.confirm(
        "Mark this skill swap as completed? This will unlock reviews and automatically generate verified certificates!"
      )
    ) {
      return;
    }
    try {
      const { data } = await completeSwapRequest(swapId);
      setSwap((prev) => ({ ...prev, status: "completed" }));
      await refreshUser();
      if (data.certificates?.length > 0) {
        const myCert =
          data.certificates.find((c) => String(c.recipient?._id || c.recipient) === String(user?._id)) ||
          data.certificates[0];
        showToast("Swap completed & verified certificate issued! Opening dashboard...");
        setTimeout(() => navigate(`/certificates/${myCert.certificateId}`), 1500);
      } else {
        showToast("Swap marked complete!");
      }
    } catch (err) {
      showToast(err.response?.data?.msg || "Could not complete swap.");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4">
        <div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mb-3"></div>
        <p className="text-xs text-slate-300 font-semibold">Initializing WebRTC Video Studio...</p>
      </div>
    );
  }

  if (error || !swap) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center">
          <AlertCircle className="w-12 h-12 text-rose-500 mx-auto mb-3" />
          <h2 className="text-lg font-black mb-2">Classroom Unavailable</h2>
          <p className="text-xs text-slate-400 mb-6">{error || "Room not found."}</p>
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-xs font-bold hover:bg-indigo-700 transition"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-slate-950 text-slate-100 flex flex-col">
      {/* ================= TOP STUDIO BAR ================= */}
      <div className="bg-slate-900 border-b border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Back + Swap Info */}
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/dashboard"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
            title="Return to Dashboard"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-black text-white truncate">
                {swap.offeredSkill} ↔ {swap.requestedSkill}
              </h1>
              <span className="hidden sm:inline-block text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-800 text-indigo-300 border border-slate-700">
                {roomCode}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  wsConnected
                    ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                    : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                }`}
              >
                <Wifi className="w-3 h-3" />
                <span>{wsConnected ? "Live Sync" : "Reconnecting"}</span>
              </span>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  partnerOnline ? "bg-emerald-400 animate-pulse" : "bg-slate-600"
                }`}
              />
              <span>
                {partner?.name}:{" "}
                <strong className={partnerOnline ? "text-emerald-300" : "text-slate-400"}>
                  {partnerCallActive
                    ? "In Video Call"
                    : partnerOnline
                    ? "In Classroom"
                    : "Offline / Not Joined Yet"}
                </strong>
              </span>
              {swap.meetingLink && (
                <a
                  href={swap.meetingLink}
                  target="_blank"
                  rel="noreferrer"
                  className="hidden md:inline-flex items-center gap-1 text-indigo-400 hover:underline ml-2"
                >
                  <span>External Link</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Right Controls: View Layout + Invite + Chat + Complete */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Layout Switcher */}
          <div className="hidden md:inline-flex p-1 rounded-xl bg-slate-800 border border-slate-700">
            <button
              type="button"
              onClick={() => setLayoutMode("split")}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition ${
                layoutMode === "split" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Columns className="w-3 h-3" /> Split
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode("board")}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition ${
                layoutMode === "board" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <PenTool className="w-3 h-3" /> Board Focus
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode("video")}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition ${
                layoutMode === "video" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Maximize2 className="w-3 h-3" /> Video Focus
            </button>
          </div>

          {!partnerOnline && (
            <button
              type="button"
              onClick={handleRingPartner}
              disabled={ringing}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 transition flex items-center gap-1.5"
            >
              <BellRing className="w-3.5 h-3.5" />
              <span>{ringing ? "Notifying..." : "Invite Partner"}</span>
            </button>
          )}

          {swap.status === "accepted" && (
            <button
              type="button"
              onClick={handleCompleteSwapFromRoom}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Complete Swap</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setChatOpen(!chatOpen);
              setUnreadChat(0);
            }}
            className={`relative px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
              chatOpen
                ? "bg-indigo-600 border-indigo-500 text-white"
                : "bg-slate-800 border-slate-700 text-slate-300 hover:text-white"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Chat</span>
            {!chatOpen && unreadChat > 0 && (
              <span className="w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] flex items-center justify-center">
                {unreadChat}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Notifications / Notices Bar */}
      {(toast || mediaNotice) && (
        <div className="bg-indigo-950/80 border-b border-indigo-800/70 px-4 py-2 text-xs text-indigo-200 flex items-center justify-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 text-indigo-400" />
          <span>{toast || mediaNotice}</span>
        </div>
      )}

      {/* ================= MAIN STUDIO STAGE ================= */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* LEFT / VIDEO COLUMN */}
        <div
          className={`flex flex-col bg-slate-900/60 border-b lg:border-b-0 lg:border-r border-slate-800 p-3 gap-3 ${
            layoutMode === "video"
              ? "flex-1"
              : layoutMode === "board"
              ? "lg:w-72"
              : "lg:w-[380px] xl:w-[420px]"
          }`}
        >
          {/* Remote Partner Video / Lobby Stage */}
          <div
            className={`relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 shadow-lg flex items-center justify-center ${
              layoutMode === "video" ? "flex-1 min-h-[340px]" : "aspect-video"
            }`}
          >
            {/* Always mounted remote <video> so incoming tracks play immediately */}
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className={`w-full h-full object-cover ${hasRemoteStream && partnerCallActive ? "block" : "hidden"}`}
            />

            {(!hasRemoteStream || !partnerCallActive) && (
              <div className="text-center p-6 space-y-2">
                <img
                  src={
                    partner?.avatar ||
                    `https://api.dicebear.com/7.x/initials/svg?seed=${partner?.name || "Partner"}`
                  }
                  alt={partner?.name}
                  className="w-16 h-16 rounded-2xl object-cover border-2 border-slate-700 mx-auto"
                />
                <p className="text-sm font-bold text-white">{partner?.name}</p>
                <p className="text-[11px] text-slate-400">
                  {partnerCallActive
                    ? partnerMediaState.videoEnabled
                      ? "Connecting peer video stream..."
                      : "Partner camera is muted (Audio / Screen Mode)"
                    : partnerOnline
                    ? "Partner is in the studio — click Join Call below!"
                    : "Waiting for partner to join the video room..."}
                </p>
              </div>
            )}

            {/* Overlay Partner Name + Mute Badges */}
            <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
              <span className="px-2.5 py-1 rounded-lg bg-slate-950/80 backdrop-blur text-[11px] font-bold text-white flex items-center gap-1.5">
                <span>{partner?.name?.split(" ")[0]}</span>
                {partnerCallActive && !partnerMediaState.audioEnabled && (
                  <MicOff className="w-3 h-3 text-rose-400" />
                )}
                {partnerMediaState.screenSharing && (
                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-600 text-white">
                    Sharing Screen
                  </span>
                )}
              </span>

              {callActive && (
                <span className="px-2 py-0.5 rounded-lg bg-slate-950/80 text-[10px] font-mono font-bold text-emerald-400">
                  {formatDuration(callSeconds)} • {rtcState === "connected" ? "P2P HD" : rtcState}
                </span>
              )}
            </div>
          </div>

          {/* Local Camera / Pre-Join Studio Card */}
          <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 aspect-video flex items-center justify-center">
            {callActive ? (
              <>
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover ${screenSharing ? "" : "-scale-x-100"} ${
                    videoEnabled || screenSharing ? "block" : "hidden"
                  }`}
                />
                {!videoEnabled && !screenSharing && (
                  <div className="text-center p-4">
                    <div className="w-12 h-12 rounded-2xl bg-slate-800 text-slate-400 flex items-center justify-center mx-auto mb-2">
                      <VideoOff className="w-6 h-6" />
                    </div>
                    <p className="text-xs font-semibold text-slate-400">Your camera is off</p>
                  </div>
                )}
                <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-slate-950/80 text-[11px] font-bold text-slate-200">
                  You {screenSharing ? "(Screen Share)" : ""}
                </span>
              </>
            ) : (
              <div className="text-center p-5 space-y-3">
                <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center mx-auto">
                  <Video className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-bold text-white">1-Click WebRTC Video Call</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Start camera & mic, or join in Whiteboard Listen Mode.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStartCall(true)}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-950/50 transition flex items-center gap-1.5"
                  >
                    <PhoneCall className="w-3.5 h-3.5" />
                    <span>{partnerCallActive ? "Join Live Call" : "Start Video Call"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartCall(false)}
                    className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
                  >
                    Audio-Only / Listen
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Floating Call Controls */}
          {callActive && (
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-2.5 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleToggleAudio}
                className={`p-3 rounded-xl transition ${
                  audioEnabled
                    ? "bg-slate-800 hover:bg-slate-700 text-white"
                    : "bg-rose-600 hover:bg-rose-500 text-white"
                }`}
                title={audioEnabled ? "Mute Microphone" : "Unmute Microphone"}
              >
                {audioEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={handleToggleVideo}
                className={`p-3 rounded-xl transition ${
                  videoEnabled
                    ? "bg-slate-800 hover:bg-slate-700 text-white"
                    : "bg-rose-600 hover:bg-rose-500 text-white"
                }`}
                title={videoEnabled ? "Turn Camera Off" : "Turn Camera On"}
              >
                {videoEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={handleToggleScreenShare}
                className={`p-3 rounded-xl transition ${
                  screenSharing
                    ? "bg-indigo-600 hover:bg-indigo-500 text-white"
                    : "bg-slate-800 hover:bg-slate-700 text-slate-200"
                }`}
                title={screenSharing ? "Stop Screen Share" : "Share Screen"}
              >
                {screenSharing ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={leaveVideoCall}
                className="px-4 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 transition"
                title="Leave Video Call"
              >
                <PhoneOff className="w-4 h-4" />
                <span>End</span>
              </button>
            </div>
          )}
        </div>

        {/* CENTER / COLLABORATIVE WHITEBOARD & SCRATCHPAD */}
        {layoutMode !== "video" && (
          <div className="flex-1 flex flex-col p-3 gap-2.5 min-w-0">
            {/* Workspace Sub-tabs */}
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex p-1 rounded-xl bg-slate-900 border border-slate-800">
                <button
                  type="button"
                  onClick={() => setWorkspaceTab("whiteboard")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                    workspaceTab === "whiteboard"
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Shared Whiteboard</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWorkspaceTab("scratchpad")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                    workspaceTab === "scratchpad"
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Live Code & Notes Pad</span>
                </button>
              </div>

              <span className="text-[11px] text-slate-400 hidden sm:inline">
                {workspaceTab === "whiteboard"
                  ? `${strokes.length} synced element${strokes.length === 1 ? "" : "s"}`
                  : "Auto-synced live between both partners"}
              </span>
            </div>

            {workspaceTab === "whiteboard" ? (
              <div className="flex-1 min-h-[380px]">
                <CollaborativeWhiteboard
                  strokes={strokes}
                  remoteCursor={remoteCursor}
                  onCommitStroke={handleCommitStroke}
                  onUndoLast={handleUndoStroke}
                  onClearBoard={handleClearBoard}
                  onCursorMove={handleCursorMove}
                />
              </div>
            ) : (
              <div className="flex-1 flex flex-col bg-slate-900 rounded-2xl border border-slate-700/80 overflow-hidden min-h-[380px]">
                <div className="bg-slate-800/90 border-b border-slate-700 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-300">Syntax / Format:</span>
                    <select
                      value={scratchpadLang}
                      onChange={(e) => handleScratchpadChange(scratchpadContent, e.target.value)}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-semibold text-white"
                    >
                      <option value="markdown">Markdown Notes</option>
                      <option value="javascript">JavaScript / React</option>
                      <option value="python">Python</option>
                      <option value="html">HTML / CSS</option>
                      <option value="sql">SQL</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyPad}
                      className="px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-bold text-white flex items-center gap-1 transition"
                    >
                      {copiedPad ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadNotes}
                      className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white flex items-center gap-1 transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export .md</span>
                    </button>
                  </div>
                </div>

                <textarea
                  value={scratchpadContent}
                  onChange={(e) => handleScratchpadChange(e.target.value)}
                  placeholder="Write code snippets, terminal commands, step-by-step instructions, or vocabulary notes collaboratively in real time..."
                  className="flex-1 w-full bg-slate-950 text-emerald-300 font-mono text-xs sm:text-sm p-4 focus:outline-none resize-none leading-relaxed"
                />
              </div>
            )}
          </div>
        )}

        {/* RIGHT / IN-CALL CHAT DRAWER */}
        {chatOpen && (
          <div className="lg:w-80 bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-800 flex flex-col max-h-96 lg:max-h-none">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-indigo-400" />
                <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                  Classroom Chat
                </h3>
              </div>
              <span className="text-[10px] font-semibold text-slate-400">
                Saved to session
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {chatMessages.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No messages in this classroom yet. Drop links, questions, or quick feedback here!
                </div>
              ) : (
                chatMessages.map((m) => {
                  const isMine = String(m.senderId) === String(user?._id);
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
                    >
                      <span className="text-[10px] text-slate-500 mb-0.5 px-1">
                        {isMine ? "You" : m.senderName?.split(" ")[0]} •{" "}
                        {new Date(m.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      <div
                        className={`px-3 py-2 rounded-2xl text-xs max-w-[85%] break-words ${
                          isMine
                            ? "bg-indigo-600 text-white rounded-br-sm"
                            : "bg-slate-800 text-slate-200 border border-slate-700 rounded-bl-sm"
                        }`}
                      >
                        {m.text}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={handleSendChat}
              className="p-3 border-t border-slate-800 flex items-center gap-2 bg-slate-950/60"
            >
              <input
                type="text"
                placeholder="Type a message or URL..."
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={!chatInput.trim()}
                className="p-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40 transition"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};

export default Classroom;
