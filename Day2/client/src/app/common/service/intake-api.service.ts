import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SILENT_ERRORS } from '../interceptors/api-error.interceptor';
import { AppConfig, Mode, UseCaseId } from '../models/config.interface';
import { Evidence, InputItem, IntakeDocument, IntakeRecord, IntakeResult, SavedRecord, Segment, Validation } from '../models/intake.interface';

/** What the backend needs to know about the current record besides its values. */
export interface IntakeContext {
  inputs: InputItem[];
  evidence: Evidence[];
  edited: string[];
  notes: string[];
}

/** Thin typed wrapper around the backend's /api endpoints. */
@Injectable({ providedIn: 'root' })
export class IntakeApiService {
  private readonly http = inject(HttpClient);
  private readonly api = environment.apiUrl;
  private readonly silent = { context: new HttpContext().set(SILENT_ERRORS, true) };

  config(): Promise<AppConfig> {
    return firstValueFrom(this.http.get<AppConfig>(this.api + 'config', this.silent));
  }

  /** Failures are shown in the conversation, not as toasts. */
  extract(mode: Mode, current: { useCase: UseCaseId; record: IntakeRecord } | null, ctx: IntakeContext): Promise<IntakeResult> {
    return firstValueFrom(this.http.post<IntakeResult>(this.api + 'extract', { mode, current, ...ctx }, this.silent));
  }

  validate(useCase: UseCaseId, record: IntakeRecord, ctx: IntakeContext): Promise<{ record: IntakeRecord; validation: Validation; document: IntakeDocument }> {
    return firstValueFrom(
      this.http.post<{ record: IntakeRecord; validation: Validation; document: IntakeDocument }>(this.api + 'validate', { useCase, record, ...ctx }, this.silent),
    );
  }

  transcribe(audio: string, mimeType: string, language: string): Promise<{ text: string; segments?: Segment[] }> {
    return firstValueFrom(this.http.post<{ text: string; segments?: Segment[] }>(this.api + 'transcribe', { audio, mimeType, language }));
  }

  records(): Promise<SavedRecord[]> {
    return firstValueFrom(this.http.get<SavedRecord[]>(this.api + 'records', this.silent));
  }

  save(body: { id: string | null; useCase: UseCaseId; record: IntakeRecord } & IntakeContext): Promise<SavedRecord> {
    return firstValueFrom(this.http.post<SavedRecord>(this.api + 'records/save', body));
  }

  delete(id: string): Promise<{ ok: boolean }> {
    return firstValueFrom(this.http.post<{ ok: boolean }>(this.api + 'records/delete', { id }));
  }
}
