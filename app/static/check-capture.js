// Collect mono PCM on the audio thread. The output buffers stay silent.
class CheckCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frames = new Float32Array(sampleRate * 30)
    this.used = 0
    this.nextMeter = 0
    this.peak = 0
    this.port.onmessage = () => this.finish()
  }
  finish() {
    if (!this.frames) return
    const samples = this.frames.subarray(0, this.used)
    this.port.postMessage({ samples }, [samples.buffer])
    this.frames = null
  }
  process(inputs) {
    if (!this.frames) return false
    const block = inputs[0][0]
    if (!block) return true
    const count = Math.min(block.length, this.frames.length - this.used)
    this.frames.set(block.subarray(0, count), this.used)
    this.used += count
    for (let i = 0; i < count; i++) this.peak = Math.max(this.peak, Math.abs(block[i]))
    if (this.used >= this.nextMeter) {
      this.port.postMessage({ seconds: this.used / sampleRate, peak: this.peak })
      this.nextMeter = this.used + sampleRate / 15
      this.peak = 0
    }
    if (this.used === this.frames.length) this.finish()
    return !!this.frames
  }
}
registerProcessor('check-capture', CheckCapture)
