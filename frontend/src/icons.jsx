// Small, dependency-free set of inline line icons (consistent 24x24,
// round-cap stroke style) so the UI doesn't rely on emoji, which
// render inconsistently across platforms/fonts.

const base = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

export function IconSparkles(props) {
  return (
    <svg {...base} {...props}>
      <path d="M12 3v4M12 17v4M4.5 10.5h4M15.5 10.5h4M6 6l2 2M16 6l-2 2M6 15l2-2M16 15l-2-2" />
      <circle cx="12" cy="10.5" r="2.4" />
    </svg>
  )
}

export function IconStethoscope(props) {
  return (
    <svg {...base} {...props}>
      <path d="M5 3v6a4 4 0 0 0 8 0V3" />
      <path d="M9 13v2a5 5 0 0 0 10 0v-2.5" />
      <circle cx="19" cy="9" r="2" />
    </svg>
  )
}

export function IconBuilding(props) {
  return (
    <svg {...base} {...props}>
      <rect x="4" y="3" width="16" height="18" rx="1.5" />
      <path d="M9 8h1.5M13.5 8H15M9 12h1.5M13.5 12H15M9 16h1.5M13.5 16H15" />
      <path d="M10 21v-3h4v3" />
    </svg>
  )
}

export function IconFlower(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="2.2" />
      <path d="M12 9.3a2.6 2.6 0 1 1 0-5.2 2.6 2.6 0 0 1 0 5.2Z" />
      <path d="M12 19.9a2.6 2.6 0 1 1 0-5.2 2.6 2.6 0 0 1 0 5.2Z" />
      <path d="M14.7 12a2.6 2.6 0 1 1 5.2 0 2.6 2.6 0 0 1-5.2 0Z" />
      <path d="M4.1 12a2.6 2.6 0 1 1 5.2 0 2.6 2.6 0 0 1-5.2 0Z" />
      <path d="M12 14.2V20" />
    </svg>
  )
}

export function IconBag(props) {
  return (
    <svg {...base} {...props}>
      <path d="M6 8h12l1 12.5a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 20.5L6 8Z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </svg>
  )
}

export function IconRobot(props) {
  return (
    <svg {...base} {...props}>
      <rect x="4" y="8" width="16" height="12" rx="2.5" />
      <path d="M12 8V4" />
      <circle cx="12" cy="3" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="9" cy="13.5" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="13.5" r="1.2" fill="currentColor" stroke="none" />
      <path d="M9 17.5h6" />
      <path d="M2 12.5h2M20 12.5h2" />
    </svg>
  )
}

export function IconUser(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="8" r="3.3" />
      <path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7" />
    </svg>
  )
}

export function IconAlert(props) {
  return (
    <svg {...base} {...props}>
      <path d="M10.3 3.9 2.6 17a1.8 1.8 0 0 0 1.6 2.7h15.6a1.8 1.8 0 0 0 1.6-2.7L13.7 3.9a1.8 1.8 0 0 0-3.4 0Z" />
      <path d="M12 9.5v4M12 16.8v.1" />
    </svg>
  )
}

export function IconMic(props) {
  return (
    <svg {...base} {...props}>
      <rect x="9" y="2.5" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21M9 21h6" />
    </svg>
  )
}

export function IconStop(props) {
  return (
    <svg {...base} {...props}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconSend(props) {
  return (
    <svg {...base} {...props}>
      <path d="M4 12 20 4l-6.5 16-2.5-6.5L4 12Z" />
    </svg>
  )
}

export function IconVolumeOn(props) {
  return (
    <svg {...base} {...props}>
      <path d="M4 10v4h3.5L13 18V6L7.5 10H4Z" />
      <path d="M16.5 9a4 4 0 0 1 0 6M19 7a7.5 7.5 0 0 1 0 10" />
    </svg>
  )
}

export function IconVolumeOff(props) {
  return (
    <svg {...base} {...props}>
      <path d="M4 10v4h3.5L13 18V6L7.5 10H4Z" />
      <path d="M16.5 10.5l4 3M20.5 10.5l-4 3" />
    </svg>
  )
}

export function IconRefresh(props) {
  return (
    <svg {...base} {...props}>
      <path d="M4 10a8 8 0 0 1 13.7-5.3L20 7" />
      <path d="M20 3v4.5h-4.5" />
      <path d="M20 14a8 8 0 0 1-13.7 5.3L4 17" />
      <path d="M4 21v-4.5h4.5" />
    </svg>
  )
}

export function IconClipboard(props) {
  return (
    <svg {...base} {...props}>
      <rect x="5.5" y="4.5" width="13" height="16" rx="1.8" />
      <rect x="9" y="2.5" width="6" height="3.2" rx="1" />
      <path d="M8.5 11h7M8.5 14.5h7M8.5 18h4.5" />
    </svg>
  )
}

export function IconGlobe(props) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </svg>
  )
}
