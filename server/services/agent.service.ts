import {
  AgentActivityEvent,
  AgentPhase,
  InspectionData,
  UXReport,
  WebsiteInspection,
} from '../types.js';
import { validatePublicUrl } from '../utils/url-safety.js';
import { AccessibilityTool } from '../tools/accessibility.tool.js';
import { ReportTool } from '../tools/report.tool.js';
import { ResponsiveAnalysisTool } from '../tools/responsive-analysis.tool.js';
import { WebsiteInspectionTool } from '../tools/website-inspection.tool.js';
import { BrowserService } from './browser.service.js';
import {
  LlmMessage,
  LlmService,
} from './llm.service.js';

export type AgentEventCallback = (event: AgentActivityEvent) => void;

const SYSTEM_PROMPT = `You are an AI UI/UX review agent. Use the available tools to inspect the requested website and generate evidence-based recommendations.

Execution rules:
1. Call inspectWebsite with the requested URL.
2. Call analyzeAccessibility with the collected website data.
3. Call analyzeResponsiveLayout with the requested URL.
4. Call generateUXReport only after the website, accessibility, and responsive data are available.
5. Use the tool results as evidence. Never invent UI observations.
6. Return the report tool result as the final answer.

The backend enforces a maximum tool-call limit.`;

export class AgentService {
  private readonly maxToolCalls: number;
  private readonly websiteInspectionTool: WebsiteInspectionTool;
  private readonly accessibilityTool: AccessibilityTool;
  private readonly responsiveAnalysisTool: ResponsiveAnalysisTool;
  private readonly reportTool: ReportTool;

  constructor(
    private readonly llmService: LlmService,
    private readonly browserService: BrowserService,
  ) {
    const configuredLimit = Number(process.env.AGENT_MAX_TOOL_CALLS ?? 8);
    this.maxToolCalls = Math.min(
      12,
      Math.max(1, Number.isFinite(configuredLimit) ? configuredLimit : 8),
    );
    this.websiteInspectionTool = new WebsiteInspectionTool(browserService);
    this.accessibilityTool = new AccessibilityTool();
    this.responsiveAnalysisTool = new ResponsiveAnalysisTool(browserService);
    this.reportTool = new ReportTool(llmService);
  }

  async run(
    requestedUrl: string,
    onEvent: AgentEventCallback,
  ): Promise<UXReport> {
    this.emit(onEvent, 'understanding', 'running', 'Understanding the request');
    const normalizedUrl = await validatePublicUrl(requestedUrl);
    this.emit(
      onEvent,
      'understanding',
      'completed',
      'Website URL validated',
      normalizedUrl,
    );

    const messages: LlmMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Inspect and review this website: ${normalizedUrl}`,
      },
    ];
    const inspectionData: InspectionData = {};
    let toolCallCount = 0;
    let response = await this.llmService.createAgentResponse(messages);

    while (true) {
      const toolCalls = response.toolCalls;

      if (!toolCalls?.length) {
        throw new Error(
          'The agent stopped before generating a UI/UX report. Please try again.',
        );
      }

      messages.push({
        role: 'assistant',
        content: response.text,
        toolCalls,
      });

      for (const toolCall of toolCalls) {
        if (toolCallCount >= this.maxToolCalls) {
          break;
        }
        toolCallCount += 1;

        let toolResult: unknown;
        try {
          const args = toolCall.arguments;
          toolResult = await this.executeTool(
            toolCall.name,
            args,
            inspectionData,
            onEvent,
          );
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Tool execution failed.';
          toolResult = { error: message };
          this.emit(
            onEvent,
            'analyzing',
            'error',
            'A tool call failed',
            message,
          );
        }

        if (
          toolCall.name === 'generateUXReport' &&
          this.isUxReport(toolResult)
        ) {
          this.emit(
            onEvent,
            'generating',
            'completed',
            'Structured UI/UX report generated',
          );
          return toolResult;
        }

        messages.push({
          role: 'tool',
          toolCallId: toolCall.id,
          content: JSON.stringify(toolResult),
        });
      }

      if (toolCallCount >= this.maxToolCalls) {
        if (!inspectionData.website) {
          throw new Error(
            'The agent reached its tool-call limit before inspecting the website.',
          );
        }
        this.emit(
          onEvent,
          'generating',
          'running',
          'Generating report from collected evidence',
        );
        const report = await this.reportTool.generateUXReport(inspectionData);
        this.emit(
          onEvent,
          'generating',
          'completed',
          'Structured UI/UX report generated',
        );
        return report;
      }

      response = await this.llmService.createAgentResponse(messages);
    }
  }

  private async executeTool(
    name: string,
    args: Record<string, unknown>,
    inspectionData: InspectionData,
    onEvent: AgentEventCallback,
  ): Promise<unknown> {
    switch (name) {
      case 'inspectWebsite': {
        if (typeof args.url !== 'string') {
          throw new Error('A website URL is required for website inspection.');
        }
        const url = args.url;
        this.emit(
          onEvent,
          'opening',
          'running',
          'Opening website in Chromium',
          url,
        );
        const website = await this.websiteInspectionTool.inspectWebsite(url);
        inspectionData.website = website;
        this.emit(
          onEvent,
          'opening',
          'completed',
          'Website opened',
          website.finalUrl,
        );
        this.emit(
          onEvent,
          'inspecting',
          'running',
          'Inspecting page structure',
        );
        this.emit(
          onEvent,
          'inspecting',
          'completed',
          'Page structure collected',
          `${website.headings.length} headings, ${website.links.length} links, ${website.buttons.length} buttons, ${website.images.length} images`,
        );
        return website;
      }
      case 'analyzeAccessibility': {
        if (!inspectionData.website) {
          throw new Error(
            'Website inspection data is required before accessibility analysis.',
          );
        }
        this.emit(
          onEvent,
          'collecting',
          'running',
          'Collecting accessibility information',
        );
        const accessibility = this.accessibilityTool.analyze(
          inspectionData.website,
        );
        inspectionData.accessibility = accessibility;
        this.emit(
          onEvent,
          'collecting',
          'completed',
          'Accessibility information collected',
        );
        this.emit(
          onEvent,
          'analyzing',
          'running',
          'Analyzing design consistency',
        );
        this.emit(
          onEvent,
          'analyzing',
          'completed',
          'Accessibility analysis completed',
        );
        return accessibility;
      }
      case 'analyzeResponsiveLayout': {
        const url =
          typeof args.url === 'string' ? args.url : inspectionData.website?.finalUrl;
        if (!url) {
          throw new Error('A website URL is required for responsive analysis.');
        }
        this.emit(
          onEvent,
          'collecting',
          'running',
          'Collecting responsive layout information',
        );
        const responsive =
          await this.responsiveAnalysisTool.analyzeResponsiveLayout(url);
        inspectionData.responsive = responsive;
        this.emit(
          onEvent,
          'collecting',
          'completed',
          'Desktop, tablet, and mobile layouts collected',
        );
        this.emit(
          onEvent,
          'analyzing',
          'running',
          'Analyzing responsive behavior',
        );
        this.emit(
          onEvent,
          'analyzing',
          'completed',
          'Responsive analysis completed',
        );
        return responsive;
      }
      case 'generateUXReport': {
        if (
          !inspectionData.website ||
          !inspectionData.accessibility ||
          !inspectionData.responsive
        ) {
          throw new Error(
            'Website, accessibility, and responsive inspection data are required before report generation.',
          );
        }
        this.emit(
          onEvent,
          'generating',
          'running',
          'Generating evidence-based recommendations',
        );
        return this.reportTool.generateUXReport(inspectionData);
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  private emit(
    callback: AgentEventCallback,
    phase: AgentPhase,
    status: AgentActivityEvent['status'],
    message: string,
    detail?: string,
  ): void {
    callback({ type: 'activity', phase, status, message, detail });
  }

  private isUxReport(value: unknown): value is UXReport {
    if (!value || typeof value !== 'object') {
      return false;
    }
    const report = value as Partial<UXReport>;
    return (
      typeof report.overallScore === 'number' &&
      Array.isArray(report.findings) &&
      Boolean(report.website)
    );
  }
}
