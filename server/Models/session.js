const mongoose = require("mongoose");

const ScheduledSessionSchema = new mongoose.Schema(
  {
    swapId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SwapRequest",
      required: true,
      index: true,
    },
    proposer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    partner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    skillTopic: {
      type: String,
      default: "",
      trim: true,
    },
    startTime: {
      type: Date,
      required: true,
      index: true,
    },
    endTime: {
      type: Date,
      required: true,
    },
    durationMinutes: {
      type: Number,
      default: 60,
      min: 15,
      max: 240,
    },
    proposerTimezone: {
      type: String,
      default: "UTC",
      trim: true,
    },
    meetingLink: {
      type: String,
      default: "",
      trim: true,
    },
    notes: {
      type: String,
      default: "",
      trim: true,
    },
    externalBookingUrl: {
      type: String,
      default: "",
      trim: true,
    },
    status: {
      type: String,
      enum: ["proposed", "confirmed", "rescheduled", "cancelled", "completed"],
      default: "proposed",
      index: true,
    },
    confirmedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    confirmedAt: {
      type: Date,
    },
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    cancelReason: {
      type: String,
      default: "",
      trim: true,
    },
    reminderSent24h: {
      type: Boolean,
      default: false,
    },
    reminderSent1h: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

ScheduledSessionSchema.index({ proposer: 1, startTime: 1 });
ScheduledSessionSchema.index({ partner: 1, startTime: 1 });
ScheduledSessionSchema.index({ status: 1, startTime: 1 });

module.exports = mongoose.model("ScheduledSession", ScheduledSessionSchema);
