import { Component, Input } from '@angular/core';
import {
  AgentActivityEvent,
  AgentPhase,
} from '../../models/agent.models';

interface ActivityStep {
  phase: AgentPhase;
  label: string;
}

@Component({
  selector: 'app-agent-activity',
  templateUrl: './agent-activity.html',
  styleUrl: './agent-activity.scss',
})
export class AgentActivity {
  @Input() events: AgentActivityEvent[] = [];

  protected readonly steps: ActivityStep[] = [
    { phase: 'understanding', label: 'Understanding request' },
    { phase: 'opening', label: 'Opening website' },
    { phase: 'inspecting', label: 'Inspecting page structure' },
    { phase: 'collecting', label: 'Collecting UI information' },
    { phase: 'analyzing', label: 'Analyzing design consistency' },
    { phase: 'generating', label: 'Generating recommendations' },
  ];

  protected statusFor(phase: AgentPhase): string {
    const event = [...this.events]
      .reverse()
      .find((candidate) => candidate.phase === phase);
    return event?.status ?? 'pending';
  }

  protected detailFor(phase: AgentPhase): string {
    const event = [...this.events]
      .reverse()
      .find((candidate) => candidate.phase === phase);
    return event?.detail ?? event?.message ?? '';
  }
}
