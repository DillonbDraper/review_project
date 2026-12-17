export function packetGaps(times) {
  let max_gap_ms = -Infinity, nonincreasing = 0, gaps_over_25ms = 0;
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    max_gap_ms = Math.max(max_gap_ms, gap);
    if (gap <= 0) nonincreasing++;
    if (gap > 25) gaps_over_25ms++;
  }
  return {max_gap_ms, nonincreasing, gaps_over_25ms};
}
