const mongoose = require("mongoose");

const StrokePointSchema = new mongoose.Schema(
  {
    x: { type: Number, required: true },
    y: { type: Number, required: true },
  },
  { _id: false }
);

const WhiteboardStrokeSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    tool: {
      type: String,
      enum: ["pen", "highlighter", "line", "rect", "circle", "arrow", "text", "eraser"],
      default: "pen",
    },
    color: { type: String, default: "#4f46e5" },
    width: { type: Number, default: 3, min: 1, max: 40 },
    points: { type: [StrokePointSchema], default: [] },
    text: { type: String, default: "" },
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const ClassroomMessageSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    senderName: { type: String, required: true },
    senderAvatar: { type: String, default: "" },
    text: { type: String, required: true, trim: true },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const ClassroomRoomSchema = new mongoose.Schema(
  {
    swapId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SwapRequest",
      required: true,
      unique: true,
      index: true,
    },
    roomCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    strokes: {
      type: [WhiteboardStrokeSchema],
      default: [],
    },
    scratchpad: {
      content: { type: String, default: "" },
      language: { type: String, default: "markdown" },
      updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      updatedAt: { type: Date, default: Date.now },
    },
    chatMessages: {
      type: [ClassroomMessageSchema],
      default: [],
    },
    totalCallsCount: {
      type: Number,
      default: 0,
    },
    lastActiveAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("ClassroomRoom", ClassroomRoomSchema);
