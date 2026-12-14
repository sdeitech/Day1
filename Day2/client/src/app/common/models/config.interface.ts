import { IconName } from '../utils/icons';

export type UseCaseId = 'medical' | 'logistics';
export type Mode = UseCaseId | 'auto';

export type FieldType = 'string' | 'integer' | 'number' | 'boolean' | 'date' | 'enum' | 'list' | 'group' | 'table';

/** One form field, as defined on the server (server/schemas). */
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: string[];
  unit?: string;
  hint: string;
  question?: string;
  placeholder?: string;
  fields?: FieldDef[];
  span?: 1 | 2;
}

export interface SectionDef {
  title: string;
  icon: IconName;
  fields: FieldDef[];
}

export interface UseCaseDef {
  id: UseCaseId;
  title: string;
  subtitle: string;
  icon: IconName;
  noun: string;
  titleField: string;
  subtitleFields: string[];
  sections: SectionDef[];
  samples: { label: string; text: string }[];
}

/** GET /api/config */
export interface AppConfig {
  provider: 'gemini' | 'openai' | 'anthropic';
  model: string;
  keyReady: boolean;
  /** Whether the backend can transcribe uploaded / recorded audio. */
  audioUpload: boolean;
  useCases: UseCaseDef[];
}
