const {contextBridge,ipcRenderer}=require("electron");
// Chromium can inherit the preload in about:blank. Keep every IPC bridge
// confined to the trusted main frame, including on the very first load.
if (location.href.split("#")[0]==="afterbell://room/index.html" && process.isMainFrame) {
  // Keep the IPC event and its sender private to the isolated preload.
  contextBridge.exposeInMainWorld("afterbellTelegram",{
    request:(action,value)=>ipcRenderer.invoke("telegram:request",action,value),
    watch(callback){
      const listener=()=>callback();
      ipcRenderer.on("telegram:changed",listener);
      return ()=>ipcRenderer.removeListener("telegram:changed",listener);
    }
  });
  const commands=new Set(["widget","charts","right","bottom","close","undo","reset","layout","settings"]);
  contextBridge.exposeInMainWorld("afterbellDesk",{
    onCommand(callback) {
      if(typeof callback!=="function") return;
      const receive=(_event,id)=>{if(commands.has(id)) callback(id);};
      ipcRenderer.on("desk:command",receive);
      return ()=>{ipcRenderer.removeListener("desk:command",receive);};
    }
  });
  contextBridge.exposeInMainWorld("afterbellRpc",(method,value)=>ipcRenderer.invoke("market:read",method,value));
  let listener;
  contextBridge.exposeInMainWorld("afterbellMarket",callback=>{
    if (typeof callback!=="function" || listener) return;
    listener=(_event,packet)=>callback(packet);
    const handle=listener;
    ipcRenderer.on("market:logs",handle);
    ipcRenderer.send("market:watch",true);
    return ()=>{
      if (listener!==handle) return;
      ipcRenderer.removeListener("market:logs",handle);
      listener=null;
      ipcRenderer.send("market:watch",false);
    };
  });

  // No get-secret method and no general IPC channel. Only the trusted room can
  // submit a draft. The main process validates it and returns a redacted view.
  contextBridge.exposeInMainWorld("afterbellConnection",{
    info:()=>ipcRenderer.invoke("market:connection","info"),
    check:draft=>ipcRenderer.invoke("market:connection","check",draft),
    apply:draft=>ipcRenderer.invoke("market:connection","apply",draft),
    once:draft=>ipcRenderer.invoke("market:connection","once",draft),
    cancel:()=>ipcRenderer.invoke("market:connection","cancel")
  });
}
