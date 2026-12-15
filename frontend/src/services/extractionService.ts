import { api } from './api'
import type { ExtractionConfig, ExtractionSessionDetail, ExtractionSessionSummary, InputMode, Page } from '../types'

export const extractionService = {
  config: () => api.get<ExtractionConfig>('/api/extractions/config').then((r) => r.data),
  list: (params: { schema?: string; page?: number; size?: number }) =>
    api.get<Page<ExtractionSessionSummary>>('/api/extractions', { params }).then((r) => r.data),
  get: (id: number) => api.get<ExtractionSessionDetail>(`/api/extractions/${id}`).then((r) => r.data),
  create: (schemaId: string, text: string, mode: InputMode) =>
    api.post<ExtractionSessionDetail>('/api/extractions', { schemaId, text, mode }).then((r) => r.data),
  addInput: (id: number, text: string, mode: InputMode) =>
    api.post<ExtractionSessionDetail>(`/api/extractions/${id}/inputs`, { text, mode }).then((r) => r.data),
  remove: (id: number) => api.delete(`/api/extractions/${id}`),
  transcribe: (audio: Blob, schemaId?: string, filename = 'recording') => {
    const form = new FormData()
    form.append('file', audio, filename)
    if (schemaId) form.append('schemaId', schemaId)
    return api
      .post<{ text: string }>('/api/extractions/transcribe', form, { timeout: 180_000 })
      .then((r) => r.data.text)
  },
}
