import { useEffect, useRef } from 'react'

/** Live bar visualiser for either the microphone or the agent's voice. */
export function Waveform({ analyser, color, active, bars = 32 }: { analyser: AnalyserNode | null; color: string; active: boolean; bars?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const g = canvas.getContext('2d')!
    const data = new Uint8Array(analyser?.frequencyBinCount ?? 256)
    let raf = 0
    let t = 0
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== w * dpr) {
        canvas.width = w * dpr
        canvas.height = h * dpr
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      if (analyser && active) analyser.getByteFrequencyData(data)
      const gap = 3
      const bw = (w - gap * (bars - 1)) / bars
      t += 0.04
      for (let i = 0; i < bars; i++) {
        const bin = Math.floor((i / bars) * data.length * 0.6)
        const v = active && analyser ? data[bin] / 255 : 0.06 + 0.04 * Math.sin(t + i * 0.5)
        const bh = Math.max(4, v * h * 0.95)
        g.fillStyle = color
        g.globalAlpha = active ? 0.55 + v * 0.45 : 0.35
        const x = i * (bw + gap)
        const y = (h - bh) / 2
        g.beginPath()
        g.roundRect(x, y, bw, bh, bw / 2)
        g.fill()
      }
      raf = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [analyser, color, active, bars])

  return <canvas ref={canvasRef} className="h-16 w-full" aria-hidden />
}
