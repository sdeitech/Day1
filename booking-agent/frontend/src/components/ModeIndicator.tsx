import type { AiMode } from '../types'

const LABELS: Record<AiMode, string> = {
  claude: 'Claude AI mode',
  groq: 'Groq AI mode',
  offline: 'Offline mode',
}

const TITLES: Record<AiMode, string> = {
  claude: 'Claude is handling natural-language understanding.',
  groq: 'A Groq-hosted model is handling natural-language understanding.',
  offline: 'No AI key configured (or the model was unreachable) \u2014 using the offline keyword parser.',
}

/** Shows whether the agent is answering with an AI model or the offline parser. */
export default function ModeIndicator({ mode }: { mode: AiMode }) {
  const ai = mode !== 'offline'
  return (
    <span
      className={`mode-pill ${ai ? 'mode-claude' : 'mode-offline'}`}
      title={TITLES[mode]}
      data-testid="mode-indicator"
    >
      <span className="dot" aria-hidden="true" />
      {LABELS[mode]}
    </span>
  )
}
