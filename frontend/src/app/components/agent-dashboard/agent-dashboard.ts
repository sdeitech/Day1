import { Component, computed, signal } from '@angular/core';
import {
  AgentActivityEvent,
  AgentStreamEvent,
  UXReport,
} from '../../models/agent.models';
import { AgentService } from '../../services/agent.service';
import { ReportExportService } from '../../services/report-export.service';
import { AgentActivity } from '../agent-activity/agent-activity';
import { AnalysisResults } from '../analysis-results/analysis-results';
import { RecommendationList } from '../recommendation-list/recommendation-list';
import { WebsiteAnalyzer } from '../website-analyzer/website-analyzer';

@Component({
  selector: 'app-agent-dashboard',
  imports: [
    WebsiteAnalyzer,
    AgentActivity,
    AnalysisResults,
    RecommendationList,
  ],
  templateUrl: './agent-dashboard.html',
  styleUrl: './agent-dashboard.scss',
})
export class AgentDashboard {
  protected readonly isAnalyzing = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly report = signal<UXReport | null>(null);
  protected readonly activityEvents = signal<AgentActivityEvent[]>([]);
  protected readonly progress = computed(() => {
    const completed = this.activityEvents().filter(
      (event) => event.status === 'completed',
    ).length;
    return Math.min(100, Math.round((completed / 6) * 100));
  });
  protected readonly currentStatus = computed(() => {
    const events = this.activityEvents();
    if (!events.length) {
      return 'Ready to inspect';
    }
    return events[events.length - 1].message;
  });

  constructor(
    private readonly agentService: AgentService,
    private readonly reportExportService: ReportExportService,
  ) {}

  protected async analyze(url: string): Promise<void> {
    this.isAnalyzing.set(true);
    this.error.set(null);
    this.report.set(null);
    this.activityEvents.set([]);

    try {
      const report = await this.agentService.analyze(url, (event) =>
        this.handleStreamEvent(event),
      );
      this.report.set(report);
    } catch (caught) {
      this.error.set(
        caught instanceof Error
          ? caught.message
          : 'The website analysis failed.',
      );
    } finally {
      this.isAnalyzing.set(false);
    }
  }

  protected downloadReport(): void {
    const report = this.report();
    if (!report) {
      return;
    }
    this.reportExportService.downloadJson(report);
  }

  protected async downloadPdf(): Promise<void> {
    const report = this.report();
    if (!report) {
      return;
    }
    await this.reportExportService.downloadPdf(report);
  }

  private handleStreamEvent(event: AgentStreamEvent): void {
    if (event.type === 'activity') {
      this.activityEvents.update((events) => [...events, event]);
    }
  }
}
