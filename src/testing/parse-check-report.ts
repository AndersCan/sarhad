export interface CheckReport {
  warnings: string[];
  exit: number;
  newErrors: unknown[];
  changes: { path: string; api?: unknown }[];
}

export function parseCheckReport(text: string): CheckReport {
  return JSON.parse(text) as CheckReport;
}
