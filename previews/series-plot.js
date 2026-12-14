import {createChart,CandlestickSeries,HistogramSeries,LineSeries,AreaSeries,LineStyle} from "lightweight-charts";
import {chartTheme} from "../frontend/charts.js";
import {average,bands,rsi,durations} from "./series-data.js";

export function createSeriesPlot(canvas,meta,period,prefs,reading) {
  const market=meta.kind==="candles",sentiment=meta.kind==="sentiment";
  const candles=market && !prefs.line;
  const volume=market && prefs.volume;
  const {gain,loss,layout,grid}=chartTheme(canvas,"#151515");
  const chart=createChart(canvas,{layout,grid,
    rightPriceScale:{borderVisible:false,scaleMargins:{top:.09,bottom:volume?.25:.1}},
    timeScale:{timeVisible:market && durations[period]<86400,secondsVisible:false,borderVisible:false,
      fixLeftEdge:!prefs.maxBarSpacing,fixRightEdge:true,lockVisibleTimeRangeOnResize:true,
      minBarSpacing:.45,maxBarSpacing:prefs.maxBarSpacing??0},
    handleScroll:{vertTouchDrag:false},handleScale:{mouseWheel:true,pinch:true}});
  const format={type:"price",precision:meta.precision,minMove:10**-meta.precision};
  const series=candles?chart.addSeries(CandlestickSeries,{priceFormat:format,upColor:gain,downColor:loss,
    wickUpColor:gain,wickDownColor:loss,borderVisible:false,priceLineStyle:LineStyle.Dashed}):
    chart.addSeries(AreaSeries,{priceFormat:format,lineColor:"#f4f4f4",topColor:"#ffffff28",bottomColor:"#ffffff00",
      lineWidth:2,priceLineVisible:false,...(sentiment?{autoscaleInfoProvider:()=>({priceRange:{minValue:0,maxValue:100}})}:{})});
  if(sentiment) for(const price of [25,50,75]) series.createPriceLine({price,color:"#ffffff30",lineWidth:1,
    lineStyle:LineStyle.Dashed,axisLabelVisible:false});
  const histogram=volume?chart.addSeries(HistogramSeries,{priceScaleId:"volume",priceFormat:{type:"volume"},
    priceLineVisible:false,lastValueVisible:false}):null;
  histogram?.priceScale().applyOptions({scaleMargins:{top:.83,bottom:0}});
  const layers=[];
  const line=(color,label,fn,style=LineStyle.Solid)=>{
    const extra=chart.addSeries(LineSeries,{color,priceFormat:format,lineWidth:1,lineStyle:style,lastValueVisible:false,
      priceLineVisible:false,crosshairMarkerVisible:false});
    layers.push({series:extra,label,fn});
  };
  if(prefs.sma) line("#fafafa","SMA 20",rows=>average(rows,20));
  if(prefs.ema) line("#adadad","EMA 50",rows=>average(rows,50,"ema"),LineStyle.Dashed);
  if(prefs.bands) {
    line("#adadad","BB+",rows=>bands(rows)[0],LineStyle.Dotted);
    line("#adadad","BB−",rows=>bands(rows)[1],LineStyle.Dotted);
  }
  if(prefs.rsi) {
    const relative=chart.addSeries(LineSeries,{color:"#ededed",lineWidth:1,priceLineVisible:false,lastValueVisible:true,
      autoscaleInfoProvider:()=>({priceRange:{minValue:0,maxValue:100}}),
      priceFormat:{type:"price",precision:1,minMove:.1}},1);
    for(const price of [30,70]) relative.createPriceLine({price,color:"#ffffff42",lineWidth:1,lineStyle:LineStyle.Dashed,axisLabelVisible:false});
    chart.panes()[0].setStretchFactor(3);
    layers.push({series:relative,label:"RSI 14",fn:rows=>rsi(rows)});
  }
  let rows=[],focus,fit=true,dead=false;
  const scale=chart.timeScale();
  function resize() {
    if(dead || !canvas.clientWidth || !canvas.clientHeight) return;
    chart.resize(canvas.clientWidth,canvas.clientHeight);
    if(fit && rows.length) {scale.fitContent();fit=false;}
  }
  const observer=new ResizeObserver(resize);
  observer.observe(canvas);
  const number=n=>n.toFixed(meta.precision);
  function inspect(time) {
    focus=time;
    const bar=rows.find(b=>b.time===time);
    if(!bar) {reading.textContent="";return;}
    const date=new Date(time*1000).toISOString().slice(0,durations[period]<86400?16:10).replace("T"," ");
    const prices=market?"O "+number(bar.open)+"  H "+number(bar.high)+"  L "+number(bar.low)+"  C "+number(bar.close)+
      "  Vol "+bar.volume.toLocaleString("en-US",{maximumFractionDigits:4})+" "+meta.sym:
      number(bar.close)+(sentiment?" · "+bar.classification:" "+meta.quote);
    const studies=layers.map(layer=>{
      const n=layer.values?.get(time);
      return n==null?"":layer.label+" "+n.toFixed(layer.label.startsWith("RSI")?1:meta.precision);
    }).filter(Boolean);
    reading.textContent=[date+" UTC",prices,...studies].join(" · ");
  }
  chart.subscribeCrosshairMove(({time})=>inspect(time));
  function clear(){chart.clearCrosshairPosition();inspect();}
  function reset() {clear();scale.fitContent();chart.priceScale("right").applyOptions({autoScale:true});}
  function keyboard(e) {
    if(!rows.length) return;
    let i=rows.findIndex(b=>b.time===focus);
    if(i===-1) i=rows.length-1;
    switch(e.key) {
      case "ArrowLeft": i=Math.max(i-1,0);break;
      case "ArrowRight": i=Math.min(i+1,rows.length-1);break;
      case "Home": i=0;break;
      case "End": i=rows.length-1;break;
      case "Escape": return clear();
      case "0": return reset();
      default: return;
    }
    e.preventDefault();
    const range=scale.getVisibleLogicalRange();
    if(range && (i<range.from || i>range.to)) scale.scrollToPosition(i-rows.length+1,false);
    const {close,time}=rows[i];
    inspect(time);
    requestAnimationFrame(()=>{if(!dead && focus===time)chart.setCrosshairPosition(close,time,series);});
  }
  canvas.addEventListener("keydown",keyboard);
  canvas.addEventListener("blur",clear);
  canvas.addEventListener("dblclick",reset);
  canvas.setAttribute("aria-label",meta.symbol+" · "+period+(candles?" candles":" line chart"));
  canvas.setAttribute("aria-description","Use the arrow keys to read values. Home or End moves to the first or last value. Press 0 to reset zoom.");
  function draw(bars) {
    if(dead || rows===bars) return;
    const incremental=rows.length && rows.length===bars.length && bars[0]===rows[0] && bars.at(-1).time===rows.at(-1).time;
    rows=bars;
    canvas.tabIndex=bars.length?0:-1;
    const point=b=>candles?b:{time:b.time,value:b.close};
    const vol=b=>({time:b.time,value:b.volume,color:(b.close>=b.open?gain:loss)+"68"});
    if(incremental) {
      series.update(point(bars.at(-1)));
      histogram?.update(vol(bars.at(-1)));
    } else {
      series.setData(bars.map(point));
      histogram?.setData(bars.map(vol));
    }
    for(const layer of layers) {
      const values=layer.fn(bars);
      layer.values=new Map(values.map(b=>[b.time,b.value]));
      layer.series.setData(values);
    }
    resize();
    if(focus) inspect(focus);
  }
  return {draw,dispose(){
    dead=true;observer.disconnect();
    canvas.removeEventListener("keydown",keyboard);
    canvas.removeEventListener("blur",clear);
    canvas.removeEventListener("dblclick",reset);
    reading.textContent="";
    chart.remove();
  }};
}
