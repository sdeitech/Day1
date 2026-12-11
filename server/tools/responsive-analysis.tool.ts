import { BrowserService } from '../services/browser.service.js';
import { ResponsiveResult } from '../types.js';

export class ResponsiveAnalysisTool {
  constructor(private readonly browserService: BrowserService) {}

  analyzeResponsiveLayout(url: string): Promise<ResponsiveResult> {
    return this.browserService.inspectResponsive(url);
  }
}
