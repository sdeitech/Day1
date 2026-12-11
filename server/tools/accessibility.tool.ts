import {
  AccessibilityIssue,
  AccessibilityResult,
  WebsiteInspection,
} from '../types.js';

export class AccessibilityTool {
  analyze(pageData: WebsiteInspection): AccessibilityResult {
    const issues: AccessibilityIssue[] = [];

    const missingAltImages = pageData.images.filter(
      (image) => !image.hasAltAttribute || !image.alt.trim(),
    );
    if (missingAltImages.length) {
      issues.push({
        title: 'Images are missing alternative text',
        description: `${missingAltImages.length} image(s) do not have useful alternative text.`,
        severity: 'critical',
        category: 'Accessibility',
        suggestedSolution:
          'Add concise alt text describing the purpose of each informative image; use alt="" for decorative images.',
      });
    }

    const h1Count = pageData.headings.filter(
      (heading) => heading.level === 1,
    ).length;
    if (h1Count !== 1) {
      issues.push({
        title: 'Heading hierarchy needs correction',
        description:
          h1Count === 0
            ? 'The page does not contain an H1 heading.'
            : `The page contains ${h1Count} H1 headings; a single primary heading is preferred.`,
        severity: 'medium',
        category: 'Accessibility',
        suggestedSolution:
          'Use one descriptive H1 and nest H2-H6 headings in logical order.',
      });
    }

    const skippedHeading = pageData.headings.some((heading, index) => {
      if (index === 0) {
        return heading.level !== 1;
      }
      return heading.level > pageData.headings[index - 1].level + 1;
    });
    if (skippedHeading) {
      issues.push({
        title: 'Heading levels are skipped',
        description:
          'A heading level jumps from one level to a much deeper level.',
        severity: 'medium',
        category: 'Accessibility',
        suggestedSolution:
          'Do not skip heading levels; use the next level in sequence.',
      });
    }

    const unlabeledButtons = pageData.buttons.filter(
      (button) =>
        !button.text.trim() &&
        !button.ariaLabel.trim() &&
        !button.title.trim(),
    );
    if (unlabeledButtons.length) {
      issues.push({
        title: 'Buttons lack accessible labels',
        description: `${unlabeledButtons.length} button(s) have no visible text, aria-label, or title.`,
        severity: 'critical',
        category: 'Accessibility',
        suggestedSolution:
          'Add visible text or a concise aria-label to every icon-only button.',
      });
    }

    const inputs = pageData.forms.flatMap((form) => form.inputs);
    const unlabeledInputs = inputs.filter(
      (input) =>
        !['hidden', 'button', 'submit', 'reset'].includes(input.type) &&
        !input.labelText.trim() &&
        !input.ariaLabel.trim() &&
        !input.placeholder.trim(),
    );
    if (unlabeledInputs.length) {
      issues.push({
        title: 'Form controls lack associated labels',
        description: `${unlabeledInputs.length} form control(s) have no associated label or accessible name.`,
        severity: 'critical',
        category: 'Accessibility',
        suggestedSolution:
          'Associate a label element with every form control and provide a clear accessible name.',
      });
    }

    const observations = [
      `${pageData.images.length} image(s) checked for alternative text.`,
      `${pageData.headings.length} heading(s) checked for hierarchy.`,
      `${pageData.buttons.length} button(s) checked for accessible labels.`,
      `${inputs.length} form control(s) checked for labels.`,
    ];

    return {
      issues,
      observations,
      checked: {
        images: pageData.images.length,
        headings: pageData.headings.length,
        buttons: pageData.buttons.length,
        inputs: inputs.length,
      },
    };
  }
}
