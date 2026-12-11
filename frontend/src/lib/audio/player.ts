/** Gapless, ordered playback of the agent's speech chunks, with instant stop for barge-in. */
export class SpeechPlayer {
  readonly analyser: AnalyserNode
  private ctx: AudioContext
  private out: GainNode
  private chain: Promise<void> = Promise.resolve()
  private sources = new Set<AudioBufferSourceNode>()
  private nextStart = 0
  private generation = 0
  private doneTurns = new Set<string>()
  private activeTurn: string | null = null
  onStart: () => void = () => {}
  onIdle: () => void = () => {}

  constructor(ctx: AudioContext) {
    this.ctx = ctx
    this.out = ctx.createGain()
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 512
    this.analyser.smoothingTimeConstant = 0.75
    this.out.connect(this.analyser)
    this.analyser.connect(ctx.destination)
  }

  get playing(): boolean {
    return this.sources.size > 0
  }

  /** Raw 16-bit little-endian mono PCM (streamed realtime audio): no decoding step, minimal latency. */
  enqueuePcm(turnId: string, base64: string, sampleRate: number): void {
    const gen = this.generation
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const samples = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2))
    const buffer = this.ctx.createBuffer(1, samples.length, sampleRate)
    const ch = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) ch[i] = samples[i] / 0x8000
    this.chain = this.chain.then(() => {
      if (gen !== this.generation) return
      this.play(turnId, buffer)
    })
  }

  private play(turnId: string, buffer: AudioBuffer): void {
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.connect(this.out)
    const startAt = Math.max(this.ctx.currentTime + 0.05, this.nextStart)
    this.nextStart = startAt + buffer.duration
    if (this.idleTimer) window.clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (this.sources.size === 0) this.onStart()
    this.activeTurn = turnId
    this.sources.add(src)
    src.onended = () => {
      this.sources.delete(src)
      this.checkIdle()
    }
    src.start(startAt)
  }

  enqueue(turnId: string, base64: string): void {
    const gen = this.generation
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    this.chain = this.chain.then(async () => {
      if (gen !== this.generation) return
      let buffer: AudioBuffer
      try {
        buffer = await this.ctx.decodeAudioData(bytes.buffer)
      } catch {
        return
      }
      if (gen !== this.generation) return
      this.play(turnId, buffer)
    })
  }

  /** Server finished sending audio for this turn; fire onIdle once the queue drains. */
  markDone(turnId: string): void {
    this.chain = this.chain.then(() => {
      this.doneTurns.add(turnId)
      this.checkIdle()
    })
  }

  stop(): void {
    this.generation++
    for (const s of this.sources) {
      s.onended = null
      try {
        s.stop()
      } catch {
        /* already stopped */
      }
    }
    this.sources.clear()
    this.nextStart = 0
    this.chain = Promise.resolve()
  }

  private idleTimer: number | null = null

  /**
   * Idle as soon as the turn is marked done, or after a short quiet gap when the server's end-of-turn signal
   * lags behind the audio (realtime streams). The gap avoids flicker between streamed chunks.
   */
  private checkIdle(): void {
    if (this.sources.size > 0) return
    if (this.idleTimer) window.clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (!this.activeTurn || this.doneTurns.has(this.activeTurn)) {
      this.activeTurn = null
      this.onIdle()
      return
    }
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null
      if (this.sources.size === 0 && this.activeTurn) {
        this.activeTurn = null
        this.onIdle()
      }
    }, 700)
  }
}
