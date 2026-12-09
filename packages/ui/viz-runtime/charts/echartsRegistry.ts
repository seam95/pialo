import { BarChart, BoxplotChart, CustomChart, FunnelChart, HeatmapChart, LineChart, PieChart, SankeyChart, ScatterChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { use as registerECharts } from "echarts/core";
import { CanvasRenderer, SVGRenderer } from "echarts/renderers";

let registered = false;

export const ensureECharts = (): void => {
  if (registered) return;
  registered = true;
  registerECharts([
    LineChart,
    BarChart,
    PieChart,
    HeatmapChart,
    ScatterChart,
    FunnelChart,
    BoxplotChart,
    SankeyChart,
    CustomChart,
    GridComponent,
    TooltipComponent,
    LegendComponent,
    TitleComponent,
    MarkLineComponent,
    MarkAreaComponent,
    MarkPointComponent,
    VisualMapComponent,
    SVGRenderer,
    CanvasRenderer,
  ]);
};
