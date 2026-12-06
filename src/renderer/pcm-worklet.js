class PCMOutput extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new ArrayBuffer(3840); this.view = new DataView(this.buffer); this.offset = 0; this.peak = 0; }
  process(inputs, outputs) {
    const channels = inputs[0];
    const count = outputs[0]?.[0]?.length || 128;
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 2; c++) {
        const sample = Math.max(-1, Math.min(1, channels[c]?.[i] ?? channels[0]?.[i] ?? 0));
        this.peak = Math.max(this.peak, Math.abs(sample));
        this.view.setInt16(this.offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true); this.offset += 2;
      }
      if (this.offset === 3840) {
        this.port.postMessage({ pcm: this.buffer, peak: this.peak }, [this.buffer]);
        this.buffer = new ArrayBuffer(3840); this.view = new DataView(this.buffer); this.offset = 0; this.peak = 0;
      }
    }
    return true; // The output itself stays silent; monitor audio uses a separate gain.
  }
}
registerProcessor('pcm-output', PCMOutput);
