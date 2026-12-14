import { useEffect, useState } from 'react'
import { api } from '../api'
import type { FaultSetting, Scenario } from '../types'

interface Props {
  onNotice: (text: string) => void
  onReconciled: () => void
}

/**
 * Test Tools: arm a provider fault for the next relevant provider call.
 * These only affect the signed-in user's own simulated provider.
 */
export default function TestTools({ onNotice, onReconciled }: Props) {
  const [scenarios, setScenarios] = useState<Scenario[]>([])
  const [current, setCurrent] = useState<FaultSetting | null>(null)
  const [scenario, setScenario] = useState('none')
  const [domain, setDomain] = useState<string>('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [list, active] = await Promise.all([api.scenarios(), api.getFault()])
        if (cancelled) return
        setScenarios(list.scenarios)
        setCurrent(active)
        setScenario(active.scenario)
        setDomain(active.domain ?? '')
      } catch {
        /* Test Tools are optional; ignore load failures. */
      }
    })()
    return () => { cancelled = true }
  }, [])

  async function arm() {
    setBusy(true)
    try {
      const result = await api.setFault(scenario, domain || null, true)
      setCurrent(result)
      onNotice(
        result.scenario === 'none'
          ? 'Fault simulation cleared — provider calls will now behave normally.'
          : `Armed "${result.scenario}" for the next provider call.`,
      )
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Could not arm the scenario')
    } finally {
      setBusy(false)
    }
  }

  async function reconcile() {
    setBusy(true)
    try {
      const result = await api.reconcile()
      onNotice(
        `Reconciliation: checked ${result.checked}, resolved ${result.resolved}, ` +
        `still pending ${result.still_pending}.`,
      )
      onReconciled()
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Reconciliation failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-label="Test tools">
      <div className="panel-head">
        <h2>Test tools</h2>
        <span className="count">MOCK</span>
      </div>

      <div className="test-tools">
        {current && current.scenario !== 'none' && (
          <div className="armed" data-testid="armed-scenario">
            Armed: {current.scenario}{current.domain ? ` (${current.domain})` : ''}
          </div>
        )}

        <label htmlFor="scenario-select">
          Provider failure scenario
          <select
            id="scenario-select"
            value={scenario}
            onChange={(e) => setScenario(e.target.value)}
            disabled={busy}
          >
            {scenarios.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </label>

        <label htmlFor="domain-select">
          Apply to
          <select
            id="domain-select"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            disabled={busy}
          >
            <option value="">Both domains</option>
            <option value="flower">Flower bookings</option>
            <option value="doctor">Doctor appointments</option>
          </select>
        </label>

        <div className="row">
          <button type="button" className="btn btn-primary btn-sm" onClick={arm} disabled={busy}>
            Arm scenario
          </button>
          <button type="button" className="btn btn-sm" onClick={reconcile} disabled={busy}>
            Run reconciliation
          </button>
        </div>

        <p className="hint">
          The scenario fires once, on the next matching provider call, then resets. Duplicate
          confirmation is tested by pressing Confirm twice — the Idempotency-Key makes the second
          press a no-op.
        </p>
      </div>
    </section>
  )
}
