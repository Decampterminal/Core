import {areaSource} from "./area-tree.js";
import {createChart,CandlestickSeries,HistogramSeries,LineStyle} from "lightweight-charts";
import {chartTheme} from "../frontend/charts.js";
import {createSelect,tickerImage} from "../frontend/ui.js";
import {settingsControl} from "../frontend/connection-control.js";
import {tokens,periods,candlePeriods,interval,day,bucket} from "./candles.js";

const compact=new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:2});
const price=(n,token)=>n==null?"—":n.toFixed(token.precision);
const sign=n=>n==null?"":n>=0?"gain":"loss";
const percent=n=>n==null?"—":(n>=0?"+":"")+n.toFixed(2)+"%";
const periodKey="afterbell-chart-period";
const choices=[
  ...periods.map(period=>({id:"range-"+period.range,label:period.label,period})),
  ...candlePeriods.map(period=>({id:"bars-"+interval(period),label:interval(period)+" candles",period}))
];
function savedChoice(key=periodKey) {
  let id;
  try {id=localStorage.getItem(key);} catch { /* Use the default in private browsing. */ }
  return choices.find(c=>c.id===id)??choices.find(c=>c.period===day);
}

function summary({bars,period}) {
  const last=bars.at(-1)?.close;
  const full=bars.length===period.count;
  return {last,change:full?(last/bars[0].open-1)*100:null,
    volume:full?compact.format(bars.reduce((sum,b)=>sum+b.volume,0)):"—"};
}

function periodPicker(button,initial,onSelect,key=periodKey) {
  createSelect(button,choices.map(c=>[c.id,c.label]),initial.id,["Range","Interval"]);
  button.onchange=()=>{
    const choice=choices.find(c=>c.id===button.value);
    try {localStorage.setItem(key,choice.id);} catch { /* Use this window's selection. */ }
    onSelect(choice);
  };
}

function createPlot(el,reading,onHover) {
  const {gain,loss,layout,grid}=chartTheme(el,"#151515");
  const chart=createChart(el,{
    layout,grid,
    rightPriceScale:{borderVisible:false,scaleMargins:{top:.08,bottom:.23}},
    timeScale:{timeVisible:true,secondsVisible:false,lockVisibleTimeRangeOnResize:true,borderVisible:false,fixLeftEdge:true,fixRightEdge:true,minBarSpacing:.5,barSpacing:6},
    handleScroll:{vertTouchDrag:false},handleScale:{mouseWheel:true,pinch:true}
  });
  const candle=chart.addSeries(CandlestickSeries,{upColor:gain,downColor:loss,wickUpColor:gain,
    wickDownColor:loss,borderVisible:false,priceLineStyle:LineStyle.Dashed});
  const volume=chart.addSeries(HistogramSeries,{priceScaleId:"volume",priceFormat:{type:"volume"},
    priceLineVisible:false,lastValueVisible:false});
  volume.priceScale().applyOptions({scaleMargins:{top:.83,bottom:0}});
  const histogram=b=>({time:b.time,value:b.volume,color:(b.close>=b.open?gain:loss)+"70"});
  let current,previous,first,stamp,fit=true;
  function resize() {
    if (!el.clientWidth || !el.clientHeight) return;
    chart.resize(el.clientWidth,el.clientHeight);
    if (current?.bars.length && fit) {
      chart.timeScale().fitContent();
      fit=false;
    }
  }
  const observer=new ResizeObserver(resize);
  observer.observe(el);
  const scale=chart.timeScale();
  let selected;
  function inspect(time) {
    selected=time;
    onHover(time);
  }
  function clear() {
    chart.clearCrosshairPosition();
    reading.textContent="";
    inspect(undefined);
  }
  function resetZoom() {
    clear();
    scale.fitContent();
    chart.priceScale("right").applyOptions({autoScale:true});
  }
  chart.subscribeCrosshairMove(({time})=>inspect(time));
  el.addEventListener("dblclick",resetZoom);
  el.addEventListener("blur",clear);
  el.addEventListener("keydown",event=>{
    const {bars}=current;
    if (!bars.length) return;
    const last=bars.length-1;
    let index=bars.findIndex(b=>b.time===selected);
    if (index<0) index=last;
    switch (event.key) {
      case "ArrowLeft": index=Math.max(0,index-1); break;
      case "ArrowRight": index=Math.min(last,index+1); break;
      case "Home": index=0; break;
      case "End": index=last; break;
      case "Escape": return clear();
      case "0": return resetZoom();
      default: return;
    }
    event.preventDefault();
    showBar(index);
  });
  function readBar(bar,token) {
    const date=new Date(bar.time*1000).toISOString().slice(0,16).replace("T"," ");
    const details=date+" UTC. Open "+price(bar.open,token)+", high "+price(bar.high,token)+
      ", low "+price(bar.low,token)+", close "+price(bar.close,token)+", volume "+compact.format(bar.volume)+" USDC.";
    if (reading.textContent!==details) reading.textContent=details;
  }
  function showBar(index,tradePrice) {
    const {bars,token}=current;
    const bar=bars[index];
    if (!bar) return;
    const visible=scale.getVisibleLogicalRange();
    if (visible && (index<visible.from || index>visible.to)) {
      const width=visible.to-visible.from;
      const from=index<visible.from?index-.5:index+.5-width;
      scale.setVisibleLogicalRange({from,to:from+width});
    }
    inspect(bar.time);
    readBar(bar,token);
    // A range change is applied on the chart's next frame.
    requestAnimationFrame(()=>{
      if (selected===bar.time) chart.setCrosshairPosition(tradePrice??bar.close,bar.time,candle);
    });
  }
  function inspectTrade(time,tradePrice) {
    const start=bucket(time,current.period.seconds);
    const index=current.bars.findIndex(bar=>bar.time===start);
    if (index<0) return;
    el.focus({preventScroll:true});
    el.scrollIntoView({block:"nearest"});
    showBar(index,tradePrice);
  }
  function draw(s) {
    const {bars,token}=s;
    const switched=current!==s;
    el.tabIndex=bars.length?0:-1;
    const latest=bars.at(-1);
    const next=latest && [latest.time,latest.open,latest.high,latest.low,latest.close,latest.volume].join("/");
    if (switched) {
      current=s;
      clear();
      chart.timeScale().applyOptions({timeVisible:s.period.seconds<86400});
      chart.priceScale("right").applyOptions({autoScale:true});
      candle.applyOptions({priceFormat:{type:"price",precision:token.precision,minMove:10**-token.precision}});
      el.setAttribute("aria-label",token.sym+" / USDC · "+s.period.range+" range · "+interval(s.period)+" candles and USDC volume");
    }
    if (switched || previous!==bars || first!==bars[0]?.time) {
      if(switched || !previous?.length || first==null || bars.length>previous.length+1) fit=true;
      candle.setData(bars);
      volume.setData(bars.map(histogram));
      resize();
    } else if (latest && next!==stamp) {
      candle.update(latest);
      volume.update(histogram(latest));
    }
    if (reading.textContent) {
      const bar=bars.find(b=>b.time===selected);
      if (bar) readBar(bar,token);
      else reading.textContent="";
    }
    previous=bars;first=bars[0]?.time;stamp=next;
  }
  function dispose() {
    selected=undefined;
    observer.disconnect();
    chart.remove();
  }
  return {draw,inspectTrade,dispose};
}

export {compact,price,sign,percent,summary,savedChoice,periodPicker,createPlot};

// A pair pane owns its own range, zoom and cursor. Market data and the
// Solana connection stay with the existing feed, even for the same pair.
export function pairCharts(feed,settings) {
  const available=new Map(tokens.map(t=>["chart:"+t.sym,t]));
  const views=new Map();
  function attach(root,token,id) {
    const sym=token.sym,instance=id.slice(6),key=periodKey+"-"+instance;
    let choice=savedChoice(key),series,unpin;
    root.innerHTML='<div class="bar"><div class="identity"><h2></h2></div><div class="pair-quote"><strong></strong><small></small></div></div>'+
      '<div class="plot"><div class="pair-plot" role="img"></div><output aria-live="polite"></output><div class="pair-hover" aria-hidden="true"></div><div class="pair-empty"></div></div>'+
      '<div class="chart-tools action-row"><button type="button" class="pair-period"></button><small></small></div>';
    const find=selector=>root.querySelector(selector);
    find("h2").innerHTML=tickerImage(sym);
    find("h2").append(sym+" / USDC");
    find(".identity").append(settingsControl(sym+" chart RPC settings",settings));
    const canvas=find(".pair-plot"),reading=find("output");
    const empty=find(".pair-empty"),period=find(".pair-period");
    const quote=find("strong"),move=find(".pair-quote small"),status=find(".chart-tools small");
    const reference=document.querySelector("#quote .chart-tools a").cloneNode(true);
    find(".chart-tools").append(reference);
    canvas.setAttribute("aria-description",document.getElementById("chart").getAttribute("aria-description"));
    period.id="pair-"+instance.replace('~','-')+"-period";
    period.setAttribute("aria-label",sym+" chart period");
    const cursor=find(".pair-hover");
    const plot=createPlot(canvas,reading,time=>{
      const bar=series.bars.find(b=>b.time===time);
      cursor.textContent=bar?"Close "+price(bar.close,token)+" · Volume "+compact.format(bar.volume):"";
    });
    function draw() {
      const state=feed.status(series),{change,last}=summary(series);
      quote.textContent=price(last,token);
      move.className=sign(change);
      move.textContent=percent(change)+" · "+series.period.range;
      status.textContent=choice.id.startsWith("bars-")?state:state+" · "+interval(series.period);
      status.dataset.state=state;
      empty.hidden=Boolean(series.bars.length);
      empty.textContent=state==="Loading"?"Loading candles…":state==="Offline"?"No saved candles":"No price data";
      plot.draw(series);
    }
    function select(next) {
      unpin?.();
      choice=next;
      series=feed.get(token,choice.period);
      unpin=feed.pin(series);
      draw();
    }
    periodPicker(period,choice,select,key);
    select(choice);
    return {draw,dispose(){unpin();plot.dispose();}};
  }
  function dock(targets) {
    for(const [id,view] of views) if(!targets.has(id)) {
      view.dispose();
      views.delete(id);
    }
    for(const [id,root] of targets) {
      if(!views.has(id)) views.set(id,attach(root,available.get(areaSource(id)),id));
    }
  }
  return {catalog:[...available].map(([id,t])=>[id,t.sym+" / USDC chart"]),dock,
    refresh(){for(const view of views.values()) view.draw();}};
}
