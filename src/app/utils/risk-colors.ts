/**
 * Single source of truth for risk rating colours.
 *
 * The Methodology page, Before Controls, After Controls and the Summary
 * table all take their colours from here, so they can never drift apart.
 * The colours are the ones the Methodology page shows.
 */

export interface RiskLegendRow {
  category: string;
  range: string;
}

/** Rows of the "Risk Rating Categories" table, highest risk first. */
export const RISK_RATING_LEGEND: RiskLegendRow[] = [
  { category: "Critical", range: "25" },
  { category: "High Risk", range: "15 – 24" },
  { category: "Substantial Risk", range: "12 – 14" },
  { category: "Possible Risk", range: "4 – 11" },
  { category: "Low Risk", range: "1 – 3" },
];

// Full class names are written out (never built up from pieces) so
// Tailwind can see and generate them.
export const RISK_RATING_COLORS: Record<string, string> = {
  Critical: "bg-red-600 text-white",
  "High Risk": "bg-orange-600 text-white",
  "Substantial Risk": "bg-yellow-300 text-gray-900",
  "Possible Risk": "bg-green-600 text-white",
  "Low Risk": "bg-green-300 text-gray-900",
};

const NO_RATING = "bg-gray-200 text-gray-700";

/** Tailwind classes (background + text) for a rating such as "High Risk". */
export const riskRatingColor = (rating?: string | null): string =>
  (rating && RISK_RATING_COLORS[rating]) || NO_RATING;