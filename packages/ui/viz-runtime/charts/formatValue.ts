import type { ValueFormat } from "@pialo/contracts";

const clamp = (value: number, minimum: number | undefined, maximum: number | undefined): number => {
  const aboveMinimum = minimum === undefined ? value : Math.max(minimum, value);
  return maximum === undefined ? aboveMinimum : Math.min(maximum, aboveMinimum);
};

const decimalText = (value: number, decimals: number): string => value.toFixed(decimals);

const byteText = (value: number, decimals: number): string => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let scaled = Math.abs(value);
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${value < 0 ? "-" : ""}${decimalText(scaled, unit === 0 ? 0 : decimals)} ${units[unit] ?? "B"}`;
};

const durationText = (value: number, format: ValueFormat & { style: "duration" }): string => {
  const decimals = format.decimals ?? 1;
  if (format.unit === "s") return `${decimalText(value, decimals)} s`;
  if (Math.abs(value) < 1000) return `${decimalText(value, 0)} ms`;
  return `${decimalText(value / 1000, decimals)} s`;
};

export function formatValue(value: number | null, format?: ValueFormat): string {
  if (value === null) return "—";
  if (format === undefined) return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  const clamped = clamp(value, format.min, format.max);
  const decimals = format.decimals ?? 2;
  switch (format.style) {
    case "percent":
      return new Intl.NumberFormat(undefined, {
        style: "percent",
        maximumFractionDigits: decimals,
      }).format(clamped);
    case "currency":
      try {
        return new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: format.currency,
          maximumFractionDigits: decimals,
        }).format(clamped);
      } catch {
        return new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals }).format(clamped);
      }
    case "bytes":
      return byteText(clamped, format.decimals ?? 1);
    case "duration":
      return durationText(clamped, format);
    case "number":
      return new Intl.NumberFormat(undefined, {
        maximumFractionDigits: decimals,
        notation: format.compact === true ? "compact" : "standard",
      }).format(clamped);
  }
}
