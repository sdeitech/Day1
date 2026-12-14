import type { ChatMessage, ChatOption, ConfirmationCard } from '../types'
import ConfirmationCardView from './ConfirmationCardView'

interface Props {
  message: ChatMessage
  onOption: (option: ChatOption) => void
  onConfirm: (card: ConfirmationCard) => Promise<void>
  optionsDisabled?: boolean
}

export default function MessageBubble({ message, onOption, onConfirm, optionsDisabled }: Props) {
  const initial = message.role === 'user' ? 'You' : message.role === 'system' ? '!' : 'BA'

  return (
    <div className={`msg-row ${message.role}`} data-testid={`msg-${message.role}`}>
      {message.role !== 'system' && (
        <div className="msg-avatar" aria-hidden="true">
          {initial === 'You' ? 'Y' : initial}
        </div>
      )}
      <div>
        <div className="bubble">
          {message.pending ? (
            <span className="typing" data-testid="typing-indicator" aria-label="Agent is typing">
              <span /><span /><span />
            </span>
          ) : (
            message.content
          )}
        </div>

        {message.card && (
          <ConfirmationCardView card={message.card} onConfirm={onConfirm} disabled={optionsDisabled} />
        )}

        {!!message.options?.length && (
          <div className="options">
            {message.options.map((option) => (
              <button
                key={option.value}
                type="button"
                className="chip"
                onClick={() => onOption(option)}
                disabled={optionsDisabled}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
