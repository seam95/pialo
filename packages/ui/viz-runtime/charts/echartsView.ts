import { init } from "echarts/core";

import { ensureECharts } from "./echartsRegistry.js";
import type { ChartRenderer, ChartView } from "./view.js";

export const createEChartsView = (container: HTMLElement, renderer: ChartRenderer): ChartView => {
  ensureECharts();
  const chart = init(container, undefined, { renderer });
  return {
    setOption: (option) => chart.setOption(option, { notMerge: true }),
    resize: () => chart.resize(),
    dispose: () => chart.dispose(),
  };
};
