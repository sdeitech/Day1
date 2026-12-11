import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-website-analyzer',
  imports: [FormsModule],
  templateUrl: './website-analyzer.html',
  styleUrl: './website-analyzer.scss',
})
export class WebsiteAnalyzer {
  @Input() isAnalyzing = false;
  @Output() analyze = new EventEmitter<string>();

  protected url = '';
  protected validationError = '';

  protected submit(): void {
    const trimmedUrl = this.url.trim();
    try {
      const parsed = new URL(trimmedUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error();
      }
      this.validationError = '';
      this.analyze.emit(parsed.href);
    } catch {
      this.validationError =
        'Enter a valid absolute HTTP or HTTPS website URL.';
    }
  }
}
