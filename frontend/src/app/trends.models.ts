export interface GapRow { gap: string; found: number; action: string; }
export interface SplitInfo { trainFrom: string; trainTo: string; testFrom: string; testTo: string; trainRows: number; testRows: number; note: string; }
export interface ModelInfo { key: string; name: string; description: string; defaultThreshold: number; }

// ---- HSS
export interface HssOverview { patients: number; rawReadings: number; cleanReadings: number; patientDays: number; from: string; to: string; riskDayRatePct: number; }
export interface FeatureRow { feature: string; today: number; avg7: number; change: number; }
export interface HssExample { patient: string; date: string; rows: FeatureRow[]; riskToday: number; baselinePrediction: number; actual: number; modelProbability: number; note: string; }
export interface HssTestRow { p: string; d: string; y: number; b: number; pr: number[]; }
export interface WeightRow { feature: string; weight: number; }
export interface ReviewRow { patient: string; date: string; probability: number; reasons: string[]; hrToday: number; sbpToday: number; spo2Today: number; }

export interface HssResult {
  spo2Limit: number; sbpLimit: number; overview: HssOverview; gaps: GapRow[]; split: SplitInfo;
  testRiskDays: number; alwaysNoRiskAccuracy: number; features: string[]; example: HssExample; models: ModelInfo[];
  test: HssTestRow[]; weights: WeightRow[]; review: ReviewRow[]; reviewDate: string;
}

export interface DailyPoint { date: string; hr: number | null; sbp: number | null; spo2: number | null; risk: boolean; device: string; }
export interface PatientSeries { patient: string; spo2Limit: number; sbpLimit: number; days: DailyPoint[]; patients: string[]; }

// ---- ESS
export interface EssOverview { flowers: number; rows: number; from: string; to: string; days: number; }
export interface EssFeatureRow { feature: string; value: string; meaning: string; }
export interface EssExample { flower: string; targetDate: string; rows: EssFeatureRow[]; baseline: number; actual: number; forecasts: Record<string, number>; }
export interface EssModelScore { key: string; name: string; mae: number; wape: number; maeByFlower: Record<string, number>; }
export interface EssTestRow { d: string; f: string; a: number; b: number; lr: number; rf: number; gb: number; s: number; }
export interface EssTomorrow { flower: string; date: string; baseline: number; lr: number; rf: number; gb: number; }
export interface EssPoint { f: string; d: string; u: number; s: number; e: string | null; }
export interface EssEvent { date: string; name: string; }

export interface EssResult {
  overview: EssOverview; gaps: GapRow[]; split: SplitInfo; features: string[]; example: EssExample; models: EssModelScore[];
  bestImprovementPct: number; bestModel: string; test: EssTestRow[]; tomorrow: EssTomorrow[]; series: EssPoint[]; events: EssEvent[]; stockoutExample: string;
}
