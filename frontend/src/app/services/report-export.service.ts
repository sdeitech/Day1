import { Injectable } from '@angular/core';
import type { jsPDF as JsPdf } from 'jspdf';
import { Finding, UXReport } from '../models/agent.models';

@Injectable({ providedIn: 'root' })
export class ReportExportService {
  downloadJson(report: UXReport): void {
    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json',
    });
    this.downloadBlob(blob, 'uiux-review-report.json');
  }

  async downloadPdf(report: UXReport): Promise<void> {
    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 18;
    const contentWidth = pageWidth - margin * 2;
    let y = margin;

    const ensureSpace = (height: number): void => {
      if (y + height <= pageHeight - margin) {
        return;
      }
      pdf.addPage();
      y = margin;
    };

    const writeWrapped = (
      text: string,
      fontSize: number,
      lineHeight: number,
      color: [number, number, number],
      bold = false,
    ): void => {
      pdf.setFont('helvetica', bold ? 'bold' : 'normal');
      pdf.setFontSize(fontSize);
      pdf.setTextColor(...color);
      const lines = pdf.splitTextToSize(text, contentWidth) as string[];
      const blockHeight = lines.length * lineHeight;
      ensureSpace(blockHeight);
      pdf.text(lines, margin, y);
      y += blockHeight;
    };

    const writeSection = (title: string): void => {
      ensureSpace(14);
      y += 4;
      pdf.setFillColor(109, 91, 208);
      pdf.rect(margin, y - 4, 3, 8, 'F');
      writeWrapped(title, 13, 6, [48, 44, 61], true);
      y += 2;
    };

    pdf.setFillColor(109, 91, 208);
    pdf.rect(0, 0, pageWidth, 32, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(20);
    pdf.text('AI UI/UX Review Report', margin, 20);
    y = 43;

    writeWrapped(
      report.website.title || 'Website review',
      16,
      7,
      [48, 44, 61],
      true,
    );
    y += 3;
    writeWrapped(report.website.finalUrl, 9, 4.5, [109, 91, 208]);
    y += 5;

    writeWrapped(
      `Overall UI/UX score: ${report.overallScore}/100`,
      12,
      5.5,
      [48, 44, 61],
      true,
    );
    writeWrapped(report.summary, 10, 5, [88, 84, 99]);
    y += 4;

    writeSection('Issue breakdown');
    writeWrapped(
      `Total issues: ${report.totalIssues}`,
      10,
      5,
      [48, 44, 61],
      true,
    );
    writeWrapped(
      `Critical: ${report.issueBreakdown.critical}   Medium: ${report.issueBreakdown.medium}   Minor: ${report.issueBreakdown.minor}`,
      10,
      5,
      [88, 84, 99],
    );

    writeSection('Accessibility observations');
    this.writeObservationList(pdf, report.accessibility.observations, margin, contentWidth, () => y, (value) => {
      y = value;
    }, ensureSpace);

    writeSection('Responsive design observations');
    this.writeObservationList(pdf, report.responsive.observations, margin, contentWidth, () => y, (value) => {
      y = value;
    }, ensureSpace);

    writeSection('Prioritized recommendations');
    for (const finding of report.findings) {
      this.writeFinding(pdf, finding, margin, contentWidth, () => y, (value) => {
        y = value;
      }, ensureSpace);
    }

    const generatedAt = this.formatDate(report.generatedAt);
    const pageCount = pdf.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
      pdf.setPage(page);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(120, 118, 128);
      pdf.text(`Generated ${generatedAt}`, margin, pageHeight - 10);
      pdf.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 10, {
        align: 'right',
      });
    }

    pdf.save('uiux-review-report.pdf');
  }

  private writeObservationList(
    pdf: JsPdf,
    observations: string[],
    margin: number,
    contentWidth: number,
    getY: () => number,
    setY: (value: number) => void,
    ensureSpace: (height: number) => void,
  ): void {
    if (!observations.length) {
      this.writeText(pdf, 'No observations were returned.', margin, contentWidth, getY, setY, ensureSpace, 9, 4.5);
      return;
    }

    for (const observation of observations) {
      this.writeText(pdf, `• ${observation}`, margin, contentWidth, getY, setY, ensureSpace, 9, 4.5);
    }
  }

  private writeFinding(
    pdf: JsPdf,
    finding: Finding,
    margin: number,
    contentWidth: number,
    getY: () => number,
    setY: (value: number) => void,
    ensureSpace: (height: number) => void,
  ): void {
    const severity = finding.severity.toUpperCase();
    this.writeText(pdf, `${severity}  |  ${finding.category}`, margin, contentWidth, getY, setY, ensureSpace, 8, 4, [109, 91, 208], true);
    this.writeText(pdf, finding.title, margin, contentWidth, getY, setY, ensureSpace, 11, 5, [48, 44, 61], true);
    this.writeText(pdf, finding.description, margin, contentWidth, getY, setY, ensureSpace, 9, 4.5, [88, 84, 99]);
    this.writeText(pdf, `Suggested solution: ${finding.suggestedSolution}`, margin, contentWidth, getY, setY, ensureSpace, 9, 4.5, [48, 44, 61]);
    setY(getY() + 4);
  }

  private writeText(
    pdf: JsPdf,
    text: string,
    margin: number,
    contentWidth: number,
    getY: () => number,
    setY: (value: number) => void,
    ensureSpace: (height: number) => void,
    fontSize: number,
    lineHeight: number,
    color: [number, number, number] = [88, 84, 99],
    bold = false,
  ): void {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(fontSize);
    pdf.setTextColor(...color);
    const lines = pdf.splitTextToSize(text, contentWidth) as string[];
    const blockHeight = lines.length * lineHeight;
    ensureSpace(blockHeight);
    pdf.text(lines, margin, getY());
    setY(getY() + blockHeight);
  }

  private formatDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return 'unknown date';
    }
    return date.toLocaleString();
  }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }
}
