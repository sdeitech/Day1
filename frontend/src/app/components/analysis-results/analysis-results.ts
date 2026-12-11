import { DatePipe } from '@angular/common';
import { Component, Input } from '@angular/core';
import { UXReport } from '../../models/agent.models';

@Component({
  selector: 'app-analysis-results',
  imports: [DatePipe],
  templateUrl: './analysis-results.html',
  styleUrl: './analysis-results.scss',
})
export class AnalysisResults {
  @Input() report: UXReport | null = null;

  protected scoreClass(): string {
    if (!this.report) {
      return '';
    }
    if (this.report.overallScore >= 80) {
      return 'score-good';
    }
    if (this.report.overallScore >= 60) {
      return 'score-medium';
    }
    return 'score-low';
  }
}
