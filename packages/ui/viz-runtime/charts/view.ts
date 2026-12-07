import type { EChartsCoreOption } from "echarts/core";

export type ChartRenderer = "svg" | "canvas";

export interface ChartView {
  setOption(option: EChartsCoreOption): void;
  resize(): void;
  dispose(): void;
}

export type ChartViewFactory = (container: HTMLElement, renderer: ChartRenderer) => ChartView;
