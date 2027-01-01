import type {
  Category,
  SignalLabel,
  ScoringComponents,
  ScoringInput,
} from "./types";

const WEIGHTS = {
  corroboration: 0.45,
  reportingMomentum: 0.25,
  freshness: 0.2,
  geographicReach: 0.1,
} as const;

const SUSTAINED_COVERAGE_HOURS = 2;

const CATEGORY_COLORS: Record<Category, string> = {
  Politics: "#a78bfa",
  Economy: "#3b82f6",
  "Conflict and security": "#fb4d5f",
  "Crime and justice": "#f97316",
  Environment: "#22c55e",
  "Weather and disasters": "#f59e0b",
  Health: "#ec4899",
  "Science and technology": "#06b6d4",
  "Society and education": "#818cf8",
  "Travel and transport": "#14b8a6",
  "Culture and entertainment": "#d946ef",
  Sports: "#84cc16",
  "Food and agriculture": "#facc15",
  "Local affairs": "#38bdf8",
  Other: "#94a3b8",
};

const clamp = (value: number, min = 0, max = 100) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : 0));

export function signalLabel(score: number): SignalLabel {
  const safeScore = clamp(score);
  if (safeScore >= 75) return "Very strong";
  if (safeScore >= 55) return "Strong";
  if (safeScore >= 35) return "Building";
  return "Early";
}

export function calculateNewsSignal(input: Partial<ScoringInput>): {
  score: number;
  label: SignalLabel;
  components: ScoringComponents;
} {
  const sourceCount = Math.max(0, input.reportingOriginCount ?? input.independentSourceCount ?? 0);
  const corroboration = clamp(
    (Math.log2(sourceCount + 1) / Math.log2(9)) * 100,
  );
  const mentionedCountryCount = Math.max(0, input.mentionedCountryCount ?? input.affectedCountryCount ?? 0);
  const geographicReach =
    mentionedCountryCount <= 1
      ? 0
      : clamp(((mentionedCountryCount - 1) / 5) * 100);
  const freshness = clamp(100 - ((input.ageHours ?? 168) / 168) * 100);
  const sustainedCoverage = clamp(
    (input.coverageWindowHours ?? 0) / SUSTAINED_COVERAGE_HOURS,
    0,
    1,
  );
  const reportingMomentum = sourceCount > 1
    ? clamp(((input.articlesPerHour ?? 0) / 3) * 100) * sustainedCoverage
    : 0;

  const components: ScoringComponents = {
    corroboration:
      Math.round(corroboration * WEIGHTS.corroboration * 10) / 10,
    reportingMomentum:
      Math.round(reportingMomentum * WEIGHTS.reportingMomentum * 10) / 10,
    freshness: Math.round(freshness * WEIGHTS.freshness * 10) / 10,
    geographicReach:
      Math.round(geographicReach * WEIGHTS.geographicReach * 10) / 10,
  };

  const score = Math.round(
    clamp(
      components.corroboration +
        components.reportingMomentum +
        components.freshness +
        components.geographicReach,
    ),
  );

  return { score, label: signalLabel(score), components };
}

export function mapStyleForEvent(
  category?: Category,
  importanceScore = 0,
): { fillColor: string; fillOpacity: number } {
  // Preserve the established call signature while keeping category colors exact.
  void importanceScore;
  if (!category) return { fillColor: "#303a47", fillOpacity: 0.82 };
  return {
    fillColor: CATEGORY_COLORS[category],
    fillOpacity: 0.94,
  };
}

export function categoryColor(category: Category) {
  return CATEGORY_COLORS[category];
}

export const scoringWeights = WEIGHTS;
