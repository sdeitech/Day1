import { Component, Input } from '@angular/core';
import { Finding } from '../../models/agent.models';

@Component({
  selector: 'app-recommendation-list',
  templateUrl: './recommendation-list.html',
  styleUrl: './recommendation-list.scss',
})
export class RecommendationList {
  @Input() findings: Finding[] = [];

  protected severityClass(severity: Finding['severity']): string {
    return `severity-${severity}`;
  }
}
