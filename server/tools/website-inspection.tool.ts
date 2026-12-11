import { BrowserService } from '../services/browser.service.js';
import { WebsiteInspection } from '../types.js';

export class WebsiteInspectionTool {
  constructor(private readonly browserService: BrowserService) {}

  async inspectWebsite(url: string): Promise<WebsiteInspection> {
    return this.browserService.inspectWebsite(url);
  }
}
