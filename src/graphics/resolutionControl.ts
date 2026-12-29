// Sliding mean with a cooldown between buffer reallocations. Limit the effect
// of a shader compilation stall and require sustained headroom before recovery.
export class ResolutionControl {
  private readonly times = new Float64Array(30);
  private index = 0;
  private count = 0;
  private total = 0;
  private stable = 0;

  private reducedShadow = false;

  get playerShadowSize() { return this.reducedShadow ? 512 : 1024; }

  reset() {
    this.reducedShadow = false;
    this.clearWindow();
  }

  private clearWindow() {
    this.index = this.count = this.total = this.stable = 0;
    this.times.fill(0);
  }

  sample(ms: number, current: number, max: number, min: number, fpsLimit: number, phone: boolean, playerShadow = false) {
    const target = 1000 / Math.min(60, fpsLimit || 60);
    const value = Math.min(ms, 3 * target);
    this.total += value - this.times[this.index];
    this.times[this.index] = value;
    this.index = (this.index + 1) % this.times.length;
    if (++this.count < this.times.length) return current;
    const ratio = this.total / (target * this.times.length);
    // Spend a full measurement window at half shadow resolution before
    // reducing canvas resolution. Restore the canvas first on recovery.
    if (ratio > 1.09 && playerShadow && !this.reducedShadow) {
      this.reducedShadow = true;
      this.clearWindow();
      return current;
    }
    if (ratio > 1.09 && current > min) {
      this.clearWindow();
      // When supersampling is well over budget, shed excess pixels in one
      // step instead of repeatedly reallocating large HDR targets.
      if (phone && current > 1 && ratio > 1.55) return Math.max(min, 1, current / Math.sqrt(ratio));
      return Math.max(min, current - (ratio > 1.55 ? 0.12 : phone ? 0.08 : 0.05));
    }
    if (current >= max && playerShadow && this.reducedShadow) {
      if (ratio > 1.01) this.stable = 0;
      else if (++this.stable >= 300) this.reset();
      return current;
    }
    if (ratio > 1.035 || current >= max) this.stable = 0;
    else if (++this.stable >= 120) {
      this.clearWindow();
      return Math.min(max, current + 0.04);
    }
    return current;
  }
}
