import { createTrend } from "./charts.js";

function installChartInspector(element, trend, points, formatPrice) {
  const output = element.parentElement.querySelector(".chart-value");
  const last = points.length - 1;
  let active = last;
  element.tabIndex = 0;
  element.setAttribute("aria-description", "Use the left and right arrow keys, Home, or End to inspect prices.");

  function show(index) {
    active = Math.min(last, Math.max(0, index));
    trend.inspect(points[active]);
    output.hidden = false;
    output.textContent = formatPrice(points[active].value) + " · sample " + (active + 1) + " of " + points.length;
  }
  function hide() {
    trend.inspect(null);
    output.hidden = true;
  }
  function pointer(event) {
    const index = trend.pointAt(event.clientX - element.getBoundingClientRect().left);
    if (index !== null) show(Math.round(index));
  }
  element.onpointermove = element.onpointerdown = pointer;
  element.onpointerleave = element.onblur = hide;
  element.onfocus = () => show(active);
  element.onkeydown = event => {
    switch (event.key) {
      case "ArrowLeft": show(active - 1); break;
      case "ArrowRight": show(active + 1); break;
      case "Home": show(0); break;
      case "End": show(last); break;
      default: return;
    }
    event.preventDefault();
  };
}

// Keep the number of canvas surfaces bounded as chat history grows.
export function createDeskCharts(tokenById, formatPrice) {
  const charts = new Map();
  function mount(element) {
    if (charts.has(element) || !element.isConnected) return;
    const token = tokenById(element.dataset.chart);
    const history = token?.history;
    if (!Array.isArray(history) || history.length < 2 || !history.every(Number.isFinite)) {
      element.textContent = "No sample prices";
      return;
    }
    const points = history.map((value, i) => ({ time: i + 1, value }));
    const interactive = element.parentElement.classList.contains("chart-inspector");
    const trend = createTrend(element, { filled: true, interactive });
    charts.set(element, trend);
    trend.set(points, token.change24h >= 0);
    if (interactive) installChartInspector(element, trend, points, formatPrice);
  }
  function remove(element) {
    charts.get(element)?.remove();
    charts.delete(element);
  }
  const visibility = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) mount(entry.target);
      else remove(entry.target);
    }
  });
  function clear(root) {
    for (const element of root.querySelectorAll(".spark")) {
      visibility.unobserve(element);
      remove(element);
    }
  }
  return {
    clear,
    render(root, html) {
      clear(root);
      root.innerHTML = html;
      for (const element of root.querySelectorAll(".spark")) {
        if (element.closest(".chart-inspector")) mount(element);
        else visibility.observe(element);
      }
    },
  };
}
