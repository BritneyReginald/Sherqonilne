"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PPE_TYPES = exports.replacementDaysFor = void 0;
// The catalogue labels cycles with 30-day months (180 days = "Every 6 months"),
// so 12 months is stored as 360 days to display as "Every 12 months".
const MONTH_DAYS = 30;
const TWELVE_MONTHS = 12 * MONTH_DAYS; // 360
const SIX_MONTHS = 6 * MONTH_DAYS; // 180
// These categories last 12 months; every other category lasts 6 months.
const TWELVE_MONTH_CATEGORIES = new Set([
    "Body Protection",
    "Footwear",
    "Head Protection",
    "Respiratory",
]);
const replacementDaysFor = (category) => TWELVE_MONTH_CATEGORIES.has(category) ? TWELVE_MONTHS : SIX_MONTHS;
exports.replacementDaysFor = replacementDaysFor;
const RAW_TYPES = [
    // Body protection
    { name: "Flame-Proof Overalls", category: "Body Protection", sizeType: "waist" },
    { name: "Reflective Vest", category: "Body Protection", sizeType: "letter" },
    { name: "Leather Aprons", category: "Body Protection", sizeType: "letter" },
    { name: "Kidney Belts", category: "Body Protection", sizeType: "letter" },
    { name: "Rain Coat", category: "Body Protection", sizeType: "letter" },
    // Footwear
    { name: "Safety Boots", category: "Footwear", sizeType: "shoe" },
    { name: "Leather Spats for Boots", category: "Footwear", sizeType: "none" },
    // Head protection
    { name: "Hard Hat", category: "Head Protection", sizeType: "none" },
    { name: "Bump Cap", category: "Head Protection", sizeType: "none" },
    { name: "Welding Helmet", category: "Head Protection", sizeType: "none" },
    // Eye & face
    { name: "Safety Goggles", category: "Eye & Face", sizeType: "none" },
    { name: "Mono Spoggles", category: "Eye & Face", sizeType: "none" },
    { name: "Welding Goggles", category: "Eye & Face", sizeType: "none" },
    { name: "Heat Face Shield", category: "Eye & Face", sizeType: "none" },
    // Hand protection
    { name: "Leather Gloves", category: "Hand Protection", sizeType: "none" },
    { name: "PVC Gloves", category: "Hand Protection", sizeType: "none" },
    { name: "Heat-Resistant Gloves", category: "Hand Protection", sizeType: "none" },
    // Respiratory & hearing
    { name: "Respirator Mask", category: "Respiratory", sizeType: "none" },
    { name: "Dust Masks", category: "Respiratory", sizeType: "none" },
    { name: "Ear Plugs", category: "Hearing", sizeType: "none" },
    // Other
    { name: "Yoke", category: "Other", sizeType: "none" },
];
exports.PPE_TYPES = RAW_TYPES.map((t) => ({
    ...t,
    replacementDays: (0, exports.replacementDaysFor)(t.category),
}));
