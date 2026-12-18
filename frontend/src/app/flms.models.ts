export interface FlmsUser { id: string; name: string; role: string; tenant: string; tenantName: string; dbFile: string; scope: string; }

export interface PortfolioRow {
  code: string; name: string; bu: string; pm: string; status: string; plannedStart: string; plannedEnd: string; budget: number; actualCost: number; percentComplete: number;
  pmEnd: string; pmCost: number; pmAsOf: string; pmNote: string;
  aiEnd: string; aiCost: number; aiBaseEnd: string; aiBaseCost: number; riskDays: number; riskCost: number; cpi: number; spi: number; rag: 'Green' | 'Amber' | 'Red'; aiRunAt: string;
  pmDelayDays: number; pmOver: number; aiDelayDays: number; aiOver: number; aiOverPct: number; gapEndDays: number; gapCost: number;
}

export interface ActivityRow { milestone: string; name: string; plannedStart: string; plannedEnd: string; critical: boolean; plannedPct: number; actualPct: number; plannedCost: number; actualCost: number; cpi: number; behind: boolean; }
export interface RiskRow { title: string; owner: string; probability: number; impactDays: number; impactCost: number; expectedDays: number; expectedCost: number; status: string; }
export interface CurvePoint { week: string; pv: number | null; ev: number | null; ac: number | null; aiForecast: number | null; pmForecast: number | null; }
export interface ActionRow { id: number; title: string; detail: string; basis: string; savesDays: number; savesCost: number; decision: string; editedText: string | null; decidedBy: string | null; }
export interface ForecastHistoryRow { runAt: string; end: string; cost: number; }

export interface ProjectDetail {
  row: PortfolioRow; activities: ActivityRow[]; risks: RiskRow[]; curve: CurvePoint[]; assumptions: string[]; actions: ActionRow[]; history: ForecastHistoryRow[]; canDecide: boolean; asOf: string;
}

export interface RunResult { projects: number; aiForecastsWritten: number; actionsWritten: number; milliseconds: number; approvedBefore: string; approvedAfter: string; approvedUnchanged: boolean; runAt: string; tenant: string; dbFile: string; }

export interface SummaryProject { code: string; name: string; pm: string; rag: string; delayDays: number; overPct: number; reason: string; }
export interface SummaryBu { bu: string; green: number; amber: number; red: number; attention: SummaryProject[]; }
export interface WeeklySummary { asOf: string; audience: string; bus: SummaryBu[]; }

export interface AskResult { status: 'answered' | 'not_found' | 'clarify'; answer: string; sources: string[]; projectCode: string | null; intent: string; }

export interface BacktestRow {
  code: string; name: string; evalDate: string; plannedEnd: string; actualEnd: string; budget: number; actualCost: number;
  pmEnd: string; pmCost: number; aiEnd: string; aiCost: number; pmDaysError: number; aiDaysError: number; pmCostErrorPct: number; aiCostErrorPct: number;
}
export interface BacktestResult { rows: BacktestRow[]; pmCostMape: number; aiCostMape: number; pmDaysMae: number; aiDaysMae: number; }

export interface TableInfo { name: string; kind: string; rows: number; }
export interface SafetyInfo { tenant: string; tenantName: string; dbFile: string; tables: TableInfo[]; approvedChecksum: string; lastRun: RunResult | null; otherTenantSampleCodes: string[]; }
