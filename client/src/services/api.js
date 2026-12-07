import axios from "axios";

const getBaseUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  // When hosted on the same origin in production, use relative /api path
  if (import.meta.env.PROD) {
    return "/api";
  }
  return "http://localhost:5000/api";
};

const API = axios.create({
  baseURL: getBaseUrl(),
});

API.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default API;

// ================= AUTH & PROFILE =================
export const loginUser = (email, password) => API.post("/auth/login", { email, password });
export const registerUser = (name, email, password) => API.post("/auth/register", { name, email, password });
export const getMyProfile = () => API.get("/auth/me");
export const updateMyProfile = (profileData) => API.put("/auth/profile", profileData);
export const getUserProfile = (userId) => API.get(`/auth/profile/${userId}`);

// ================= SKILLS =================
export const getAllSkills = (params = {}) => API.get("/skills/all", { params });
export const getUserSkills = (userId) => API.get(`/skills/user/${userId}`);
export const createSkill = (skillData) => API.post("/skills/create", skillData);
export const updateSkill = (id, skillData) => API.put(`/skills/${id}`, skillData);
export const deleteSkill = (id) => API.delete(`/skills/${id}`);
export const searchUsersBySkill = (query) => API.get("/skills/search", { params: { q: query } });
export const getSmartMatches = () => API.get("/skills/matches");

// ================= SWAP REQUESTS =================
export const sendSwapRequest = (toUser, offeredSkill, requestedSkill, message = "", exchangeType = "direct_barter") =>
  API.post("/requests/send", { toUser, offeredSkill, requestedSkill, message, exchangeType });

export const getMyRequests = () => API.get("/requests/incoming");
export const getIncomingRequests = () => API.get("/requests/incoming");
export const getSentRequests = () => API.get("/requests/sent");
export const respondSwapRequest = (requestId, status) =>
  API.put(`/requests/respond/${requestId}`, { status });
export const cancelSwapRequest = (requestId) =>
  API.put(`/requests/cancel/${requestId}`);
export const completeSwapRequest = (requestId) =>
  API.put(`/requests/complete/${requestId}`);
export const updateSessionNotes = (requestId, { sessionNotes, meetingLink }) =>
  API.put(`/requests/notes/${requestId}`, { sessionNotes, meetingLink });

// ================= REVIEWS =================
export const createReview = (swapRequestId, rating, comment) =>
  API.post("/reviews", { swapRequestId, rating, comment });
export const getUserReviews = (userId) => API.get(`/reviews/user/${userId}`);

// ================= NOTIFICATIONS =================
export const getNotifications = () => API.get("/notifications");
export const markNotificationRead = (id) => API.put(`/notifications/${id}/read`);
export const markAllNotificationsRead = () => API.put("/notifications/read-all");

// ================= MESSAGES & CHAT =================
export const sendMessage = (recipientId, content, swapRequestId = null) =>
  API.post("/messages/send", { recipientId, content, swapRequestId });
export const getConversations = () => API.get("/messages/conversations");
export const getMessagesWithUser = (userId) => API.get(`/messages/${userId}`);
export const getMessagesBySwap = (swapId) => API.get(`/messages/swap/${swapId}`);
export const markMessagesAsRead = (userId) => API.put(`/messages/read/${userId}`);
export const getUnreadMessageCount = () => API.get("/messages/unread/count");

// ================= USERS / COMMUNITY =================
export const getCommunityUsers = (params = {}) => API.get("/users", { params });

// ================= ADMIN MANAGEMENT =================
export const getAdminMetrics = () => API.get("/admin/metrics");
export const getAdminUsers = (params = {}) => API.get("/admin/users", { params });
export const toggleAdminUserBan = (id, banReason) => API.patch(`/admin/users/${id}/ban`, { banReason });
export const adjustAdminUserCredits = (id, amount, reason) => API.patch(`/admin/users/${id}/credits`, { amount, reason });
export const toggleAdminUserRole = (id, role) => API.patch(`/admin/users/${id}/role`, { role });

export const getAdminSkills = (params = {}) => API.get("/admin/skills", { params });
export const toggleAdminSkillFeatured = (id) => API.patch(`/admin/skills/${id}/feature`);
export const updateAdminSkillStatus = (id, status) => API.patch(`/admin/skills/${id}/status`, { status });
export const deleteAdminSkill = (id) => API.delete(`/admin/skills/${id}`);

export const getAdminSwaps = (params = {}) => API.get("/admin/swaps", { params });
export const resolveAdminSwap = (id, resolution, notes) => API.post(`/admin/swaps/${id}/resolve`, { resolution, notes });

// ================= CERTIFICATES & CREDENTIALS =================
export const getCertificateById = (certificateId) => API.get(`/certificates/${certificateId}`);
export const getUserCertificates = (userId) => API.get(`/certificates/user/${userId}`);
export const getMyCertificates = () => API.get("/certificates/mine");
export const getCertificatesBySwap = (swapId) => API.get(`/certificates/swap/${swapId}`);

// ================= SCHEDULING & TIMEZONE SYNC =================
export const getMyAvailability = () => API.get("/sessions/availability/me");
export const updateMyAvailability = (data) => API.put("/sessions/availability/me", data);
export const getMutualAvailability = (swapId, params = {}) =>
  API.get(`/sessions/availability/${swapId}`, { params });
export const getSessionSummaryCounts = () => API.get("/sessions/summary/counts");
export const syncSessionReminders = () => API.post("/sessions/reminders/sync");
export const getMySessions = (params = {}) => API.get("/sessions", { params });
export const proposeSession = (sessionData) => API.post("/sessions", sessionData);
export const confirmSession = (sessionId, data = {}) =>
  API.put(`/sessions/${sessionId}/confirm`, data);
export const rescheduleSession = (sessionId, data) =>
  API.put(`/sessions/${sessionId}/reschedule`, data);
export const cancelSession = (sessionId, cancelReason = "") =>
  API.put(`/sessions/${sessionId}/cancel`, { cancelReason });
export const completeSession = (sessionId) => API.put(`/sessions/${sessionId}/complete`);
export const downloadSessionIcs = (sessionId) =>
  API.get(`/sessions/${sessionId}/ics`, { responseType: "blob" });

// ================= VIDEO CLASSROOM & WHITEBOARD =================
export const getClassroomRoom = (swapId) => API.get(`/classroom/${swapId}`);
export const addWhiteboardStroke = (swapId, stroke) =>
  API.post(`/classroom/${swapId}/whiteboard/stroke`, stroke);
export const clearClassroomWhiteboard = (swapId) =>
  API.delete(`/classroom/${swapId}/whiteboard`);
export const updateClassroomScratchpad = (swapId, { content, language }) =>
  API.put(`/classroom/${swapId}/scratchpad`, { content, language });
export const notifyClassroomPartner = (swapId) =>
  API.post(`/classroom/${swapId}/notify`);

export const getClassroomWsUrl = (swapId, token) => {
  let wsOrigin = "";
  if (import.meta.env.VITE_WS_URL) {
    wsOrigin = import.meta.env.VITE_WS_URL.replace(/\/+$/, "");
  } else if (import.meta.env.VITE_API_URL) {
    wsOrigin = import.meta.env.VITE_API_URL.replace(/\/api\/?$/, "").replace(/^http/, "ws");
  } else if (import.meta.env.PROD) {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    wsOrigin = `${proto}//${window.location.host}`;
  } else {
    wsOrigin = "ws://localhost:5000";
  }
  return `${wsOrigin}/ws/classroom?swapId=${encodeURIComponent(swapId)}&token=${encodeURIComponent(token)}`;
};

// ================= CREDITS WALLET & CHECKOUT =================
export const getPaymentConfig = () => API.get("/payments/config");
export const getWalletHistory = () => API.get("/payments/history");
export const createPaymentCheckout = (packageId, provider = "auto") =>
  API.post("/payments/checkout", { packageId, provider });
export const verifyPaymentSession = (payload) =>
  API.post("/payments/verify-session", payload);
export const getPaymentReceipt = (transactionId) =>
  API.get(`/payments/receipt/${transactionId}`);
