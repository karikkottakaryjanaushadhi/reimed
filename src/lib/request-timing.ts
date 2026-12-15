// Only use fixed operation names. Never record query text, patient data or IDs.
export function requestTiming(operation: string) {
  const start = performance.now();
  let last = start;
  const phases: Record<string, number> = {};
  return {
    mark(name: string) {
      const now = performance.now();
      phases[name] = Math.round(now - last);
      last = now;
    },
    finish() {
      const totalMs = Math.round(performance.now() - start);
      if (totalMs >= 500) console.warn("Slow request", { operation, totalMs, phases });
      return Object.entries(phases).map(([name, ms]) => `${name};dur=${ms}`).join(", ");
    },
  };
}
