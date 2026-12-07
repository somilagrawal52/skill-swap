// Authoritative Skill Credit Packs & Pro Pass catalog (never trust client pricing)
const CREDIT_PACKAGES = [
  {
    id: "starter_5",
    name: "Starter Pack",
    badge: "Quick Top-Up",
    credits: 5,
    bonusCredits: 0,
    priceCents: 900,
    priceUsd: 9,
    currency: "USD",
    grantsPro: false,
    popular: false,
    description: "Book up to 5 expert mentorship sessions without waiting for reciprocal barters.",
    features: [
      "5 Skill Credits added instantly",
      "Never expire — use with any mentor",
      "Includes WebRTC Video Classroom & Whiteboard",
      "Verified completion certificates included",
    ],
    lemonVariantEnvKey: "LEMONSQUEEZY_VARIANT_STARTER",
  },
  {
    id: "learner_15",
    name: "Learner Growth Pack",
    badge: "Most Popular",
    credits: 15,
    bonusCredits: 3,
    priceCents: 1900,
    priceUsd: 19,
    currency: "USD",
    grantsPro: false,
    popular: true,
    description: "Best value for deep multi-week skill mastery across coding, design, and languages.",
    features: [
      "15 Skill Credits (includes +3 bonus credits)",
      "Save ~30% per mentorship session",
      "Unlimited direct messaging & scheduling",
      "Downloadable receipt & ledger history",
    ],
    lemonVariantEnvKey: "LEMONSQUEEZY_VARIANT_GROWTH",
  },
  {
    id: "pro_bundle_40",
    name: "Pro Mentor & Learner Pass",
    badge: "Lifetime Pro Badge",
    credits: 40,
    bonusCredits: 10,
    priceCents: 3900,
    priceUsd: 39,
    currency: "USD",
    grantsPro: true,
    popular: false,
    description: "Massive credit bank plus permanent Pro Supporter status on your profile and skills.",
    features: [
      "40 Skill Credits (includes +10 bonus credits)",
      "Permanent Pro Member status & profile badge",
      "Lowest per-session rate ($0.98 / credit)",
      "Full access to LinkedIn verified credentials",
    ],
    lemonVariantEnvKey: "LEMONSQUEEZY_VARIANT_PRO",
  },
];

function getPackageById(packageId) {
  return CREDIT_PACKAGES.find((p) => p.id === packageId) || null;
}

module.exports = {
  CREDIT_PACKAGES,
  getPackageById,
};
