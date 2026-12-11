import { IconBag, IconBuilding, IconFlower, IconRobot, IconStethoscope } from '../icons.jsx'

const DOMAIN_META = {
  clinic: { Icon: IconStethoscope, color: '#0891b2' },
  hotel: { Icon: IconBuilding, color: '#d97706' },
  florist: { Icon: IconFlower, color: '#db2777' },
  retail: { Icon: IconBag, color: '#4f46e5' },
}

export default function DomainPicker({ domains, selected, onSelect, onStart, disabled }) {
  return (
    <div>
      <div className="domain-grid" role="radiogroup" aria-label="Choose a use case">
        {domains.map((domain) => {
          const meta = DOMAIN_META[domain.key] ?? { Icon: IconRobot, color: '#4f46e5' }
          const Icon = meta.Icon
          return (
            <button
              type="button"
              key={domain.key}
              className={`domain-card${domain.key === selected ? ' selected' : ''}`}
              style={{ '--domain-color': meta.color }}
              onClick={() => onSelect(domain.key)}
              disabled={disabled}
              role="radio"
              aria-checked={domain.key === selected}
            >
              <span className="domain-card-icon" aria-hidden="true">
                <Icon />
              </span>
              <span className="domain-card-label">{domain.label}</span>
              <span className="domain-card-fields">{domain.required_fields.join(' · ')}</span>
            </button>
          )
        })}
      </div>
      <button type="button" className="start-button" onClick={onStart} disabled={disabled}>
        Start conversation →
      </button>
    </div>
  )
}
