const LABELS: Record<string, string> = {
  draft: 'Draft',
  pending_confirmation: 'Awaiting confirm',
  confirming: 'Placing…',
  confirmed: 'Confirmed',
  needs_attention: 'Needs attention',
  cancelled: 'Cancelled',
  failed: 'Failed',
}

export default function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`status status-${status}`} data-testid={`status-${status}`}>
      {LABELS[status] ?? status.replace(/_/g, ' ')}
    </span>
  )
}
