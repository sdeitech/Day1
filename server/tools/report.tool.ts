import { LlmService } from '../services/llm.service.js';
import { InspectionData, UXReport } from '../types.js';

export class ReportTool {
  constructor(private readonly llmService: LlmService) {}

  async generateUXReport(inspectionData: InspectionData): Promise<UXReport> {
    return this.llmService.generateReport(inspectionData);
  }
}
