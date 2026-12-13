import { AreaSeries, ColorType, LineSeries, LineStyle, createChart } from "lightweight-charts";

// Both pages provide a visible TradingView link and ship the local NOTICE.
export function chartTheme(element, background = "transparent") {
  const style = getComputedStyle(element);
  return {
    gain: style.getPropertyValue("--gain").trim(),
    loss: style.getPropertyValue("--loss").trim(),
    layout: {
      background: { type: ColorType.Solid, color: background },
      textColor: "#aaa", fontFamily: "Roboto, sans-serif", fontSize: 11,
      attributionLogo: false,
    },
    grid: { vertLines: { visible: false }, horzLines: { visible: false } },
  };
}

// Compact charts share the room's color scale. Samples have ordering only,
// so their logical index is never displayed as a time or a trading date.
export function createTrend(element, { filled = false, interactive = false } = {}) {
  const { gain, loss, layout, grid } = chartTheme(element);
  const chart = createChart(element, {
    layout, grid, handleScroll: false, handleScale: false,
    leftPriceScale: { visible: false },
    rightPriceScale: { visible: false, scaleMargins: { top: 0.09, bottom: 0.09 } },
    timeScale: { visible: false, fixLeftEdge: true, fixRightEdge: true },
    crosshair: {
      vertLine: { visible: interactive, labelVisible: false, color: "#e7e7e79c", style: LineStyle.Dashed },
      horzLine: { visible: false, labelVisible: false },
    },
  });
  const series = chart.addSeries(filled ? AreaSeries : LineSeries, {
    priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: interactive,
    lineWidth: 2, pointMarkersVisible: false,
  });
  const scale = chart.timeScale();
  let direction, length = 0;
  function resize() {
    if (!element.clientWidth || !element.clientHeight) return;
    chart.resize(element.clientWidth, element.clientHeight);
    if (length) scale.fitContent();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(element);

  return {
    set(points, rising) {
      if (direction !== rising) {
        direction = rising;
        const color = rising ? gain : loss;
        const lineStyle = rising ? LineStyle.Solid : LineStyle.Dashed;
        series.applyOptions(filled
          ? { lineColor: color, topColor: color + "40", bottomColor: color + "00", lineStyle }
          : { color, lineStyle });
      }
      series.setData(points);
      if (points.length !== length) {
        length = points.length;
        if (length) scale.fitContent();
      }
    },
    pointAt(x) { return scale.coordinateToLogical(x); },
    inspect(point) {
      if (point) chart.setCrosshairPosition(point.value, point.time, series);
      else chart.clearCrosshairPosition();
    },
    remove() {
      observer.disconnect();
      chart.remove();
    },
  };
}
