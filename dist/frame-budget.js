// Keep the graphics budget independent of the fixed-step vehicle simulation.
export function frameBudget(limit, adaptive, minimumScale=.67) {
  let next = 0;
  let elapsed = 0;
  let frames = 0;
  let slow = 0;
  let fast = 0;
  let scale = 1;
  const target = Number(limit) || 0;
  const interval = target ? 1000 / target : 0;
  return {
    get scale() { return scale; },
    reset() { next = elapsed = frames = slow = fast = 0; },
    allow(now) {
      if (!interval) return true;
      if (next && now + 1.2 < next) return false;
      next = next && now < next + interval ? next + interval : now + interval;
      return true;
    },
    observe(seconds,costMs=0) {
      if (!adaptive || !target || seconds <= 0) return false;
      // Keep reacting to sustained stalls instead of resetting just when
      // the renderer most needs relief. Limit the weight of a single pause.
      elapsed += Math.min(seconds, .5);
      frames++;
      if (elapsed < 1.35) return false;
      const delivered = Math.min(frames / elapsed,costMs>0?1000/costMs:Infinity);
      elapsed = frames = 0;
      slow = delivered < target * .89 ? slow + 1 : 0;
      fast = delivered >= target * .975 ? fast + 1 : 0;
      const previous = scale;
      if (slow >= 2) {
        // Pixel cost scales with area. On a sustained large miss, resize the
        // render targets once instead of allocating several intermediate sizes.
        const suggested = scale * Math.sqrt(delivered / target);
        scale = Math.max(minimumScale, Math.min(scale - .055, suggested));
        slow = 0;
      } else if (fast >= 5) {
        scale = Math.min(1, scale + .055);
        fast = 0;
      }
      return scale !== previous;
    },
  };
}
