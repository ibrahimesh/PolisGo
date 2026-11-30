// The average time to decide, for reading: at most one decimal and the unit
// that keeps the number small. Rounded first, so the unit and the plural are
// picked for the number on screen (47.96 h is "2 days", 59.6 min "1 hour").
export type DecisionTime = { unit: 'minutes' | 'hours' | 'days'; value: number };

const round1 = (value: number) => Math.round(value * 10) / 10;

export function decisionTime(averageHours: number): DecisionTime {
  const hours = Math.max(0, averageHours);
  const minutes = Math.round(hours * 60);
  if (minutes < 60) return { unit: 'minutes', value: minutes };
  if (round1(hours) < 48) return { unit: 'hours', value: round1(hours) };
  return { unit: 'days', value: round1(hours / 24) };
}
