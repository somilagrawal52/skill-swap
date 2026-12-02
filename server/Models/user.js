const mongoose = require("mongoose");

const UserSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
    headline: { type: String, default: "" },
    bio: { type: String, default: "" },
    avatar: { type: String, default: "" },
    location: { type: String, default: "" },
    timezone: { type: String, default: "UTC" },
    availability: {
      daysOfWeek: {
        type: [Number],
        default: [1, 2, 3, 4, 5], // 0=Sun .. 6=Sat
      },
      startHour: { type: Number, default: 9, min: 0, max: 23 },
      endHour: { type: Number, default: 18, min: 1, max: 24 },
      slotDurationMinutes: { type: Number, default: 60, min: 15, max: 180 },
      preferredCalendarUrl: { type: String, default: "", trim: true }, // Cal.com or Calendly URL
    },
    contactInfo: {
      email: { type: String, default: "" },
      discord: { type: String, default: "" },
      linkedin: { type: String, default: "" },
      github: { type: String, default: "" },
      calendly: { type: String, default: "" },
    },
    skillsOffered: [{ type: String, trim: true }],
    skillsNeeded: [{ type: String, trim: true }],
    ratingAverage: { type: Number, default: 5.0, min: 0, max: 5 },
    ratingCount: { type: Number, default: 0 },
    completedSwapsCount: { type: Number, default: 0 },
    // Commercialization & Economics: Asynchronous Karma / SkillCoin Credit Bank
    credits: { type: Number, default: 3, min: 0 },
    isProMember: { type: Boolean, default: false },
    badges: [{ type: String }],
    // Administration & Moderation
    role: { type: String, enum: ["user", "admin"], default: "user" },
    isBanned: { type: Boolean, default: false },
    banReason: { type: String, default: "" },
  },
  {
    timestamps: true,
  }
);

// Indexes for high-throughput queries
UserSchema.index({ ratingAverage: -1, completedSwapsCount: -1 });
UserSchema.index({ skillsOffered: 1 });
UserSchema.index({ skillsNeeded: 1 });

// Never expose password hash in JSON output
UserSchema.set("toJSON", {
  transform: (doc, ret) => {
    delete ret.password;
    return ret;
  },
});

module.exports = mongoose.model("User", UserSchema);
