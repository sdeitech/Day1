/**
 * Microphone capture with on-device voice activity detection (VAD).
 *
 * Audio frames come from an AudioWorklet, are resampled to 16 kHz mono PCM16 and streamed out while the
 * patient is speaking. A short pre-roll is kept so the first syllable is never clipped.
 */

const WORKLET_SOURCE = `
class PcmTap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) this.port.postMessage(ch.slice(0))
    return true
  }
}
registerProcessor('pcm-tap', PcmTap)
`

export const TARGET_RATE = 16000
const FRAME_MS = 20
const FRAME_SAMPLES = (TARGET_RATE * FRAME_MS) / 1000 // 320
const PREROLL_FRAMES = 15 // 300 ms
const START_FRAMES = 3 // 60 ms above threshold to start
const BARGE_IN_FRAMES = 12 // 240 ms of louder speech while the agent talks
const END_SILENCE_FRAMES = 40 // 800 ms of silence ends the utterance
const MAX_UTTERANCE_FRAMES = (30 * 1000) / FRAME_MS

export interface MicCallbacks {
  onSpeechStart: (bargeIn: boolean) => void
  onAudio: (pcm16: ArrayBuffer) => void
  onSpeechEnd: () => void
}

export class MicCapture {
  readonly analyser: AnalyserNode
  private ctx: AudioContext
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private node: AudioWorkletNode | null = null
  private sink: GainNode
  private cb: MicCallbacks

  private resampleBuf: number[] = []
  private resamplePos = 0
  private frame: Int16Array = new Int16Array(FRAME_SAMPLES)
  private frameFill = 0
  private frameSumSq = 0

  private preroll: ArrayBuffer[] = []
  private speaking = false
  private aboveCount = 0
  private silenceCount = 0
  private utteranceFrames = 0
  private noiseFloor = 0.005

  muted = false
  /** True while the agent's voice is playing: the VAD then needs louder, longer speech (barge-in). */
  agentSpeaking = false

  constructor(ctx: AudioContext, cb: MicCallbacks) {
    this.ctx = ctx
    this.cb = cb
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 512
    this.analyser.smoothingTimeConstant = 0.7
    this.sink = ctx.createGain()
    this.sink.gain.value = 0
    this.sink.connect(ctx.destination)
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    })
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }))
    try {
      await this.ctx.audioWorklet.addModule(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    this.source = this.ctx.createMediaStreamSource(this.stream)
    this.node = new AudioWorkletNode(this.ctx, 'pcm-tap')
    this.node.port.onmessage = (e: MessageEvent<Float32Array>) => this.ingest(e.data)
    this.source.connect(this.analyser)
    this.source.connect(this.node)
    this.node.connect(this.sink) // keeps the worklet pulling audio; output is silent
  }

  stop(): void {
    if (this.speaking) this.cb.onSpeechEnd()
    this.speaking = false
    this.node?.port.close()
    this.node?.disconnect()
    this.source?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.node = null
    this.source = null
    this.stream = null
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !muted))
    if (muted && this.speaking) this.finishUtterance()
  }

  /** Linear-interpolation resampler from the device rate to 16 kHz, then 20 ms framing. */
  private ingest(input: Float32Array): void {
    const ratio = this.ctx.sampleRate / TARGET_RATE
    for (let i = 0; i < input.length; i++) this.resampleBuf.push(input[i])
    while (this.resamplePos + 1 < this.resampleBuf.length) {
      const i = Math.floor(this.resamplePos)
      const frac = this.resamplePos - i
      const s = this.resampleBuf[i] * (1 - frac) + this.resampleBuf[i + 1] * frac
      this.pushSample(s)
      this.resamplePos += ratio
    }
    const consumed = Math.floor(this.resamplePos)
    this.resampleBuf = this.resampleBuf.slice(consumed)
    this.resamplePos -= consumed
  }

  private pushSample(s: number): void {
    const clamped = Math.max(-1, Math.min(1, s))
    this.frame[this.frameFill++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    this.frameSumSq += clamped * clamped
    if (this.frameFill === FRAME_SAMPLES) {
      const rms = Math.sqrt(this.frameSumSq / FRAME_SAMPLES)
      this.onFrame(this.frame.buffer.slice(0) as ArrayBuffer, rms)
      this.frameFill = 0
      this.frameSumSq = 0
    }
  }

  private onFrame(pcm: ArrayBuffer, rms: number): void {
    if (this.muted) return
    const threshold = Math.max(0.012, this.noiseFloor * 3) * (this.agentSpeaking ? 1.8 : 1)
    const needed = this.agentSpeaking ? BARGE_IN_FRAMES : START_FRAMES

    if (!this.speaking) {
      this.preroll.push(pcm)
      if (this.preroll.length > PREROLL_FRAMES) this.preroll.shift()
      if (rms > threshold) {
        this.aboveCount++
      } else {
        this.aboveCount = 0
        this.noiseFloor = this.noiseFloor * 0.95 + rms * 0.05
      }
      if (this.aboveCount >= needed) {
        this.speaking = true
        this.silenceCount = 0
        this.utteranceFrames = 0
        this.cb.onSpeechStart(this.agentSpeaking)
        for (const p of this.preroll) this.cb.onAudio(p)
        this.preroll = []
      }
      return
    }

    this.cb.onAudio(pcm)
    this.utteranceFrames++
    this.silenceCount = rms < threshold * 0.7 ? this.silenceCount + 1 : 0
    if (this.silenceCount >= END_SILENCE_FRAMES || this.utteranceFrames >= MAX_UTTERANCE_FRAMES) {
      this.finishUtterance()
    }
  }

  private finishUtterance(): void {
    this.speaking = false
    this.aboveCount = 0
    this.silenceCount = 0
    this.cb.onSpeechEnd()
  }
}
