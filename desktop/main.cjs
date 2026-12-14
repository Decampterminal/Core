const {app,BrowserWindow,Menu,protocol,session,shell,ipcMain,safeStorage}=require("electron");
const {createConnections}=require("./connection.cjs");
const {connectionStore}=require("./connection-store.cjs");
const {readFileSync,existsSync}=require("node:fs");
const {join}=require("node:path");
const {home,documentResponse,externalLink,canOpenChat}=require("./policy.cjs");
const {applicationMenu}=require("./workspace-menu.cjs");

const mac=process.platform==="darwin";
const key=process.env.AFTERBELL_HELIUS_API_KEY;
delete process.env.AFTERBELL_HELIUS_API_KEY;
const socketOverride=process.env.AFTERBELL_SOLANA_WS;
delete process.env.AFTERBELL_SOLANA_WS;
app.setName("decapm");
// Keep the original Chromium profile where a user already has one.
// A command-line profile (including isolated test runs) always wins.
const legacy=join(app.getPath("appData"),"Afterbell");
if (!app.commandLine.hasSwitch("user-data-dir") && existsSync(legacy) && !existsSync(app.getPath("userData"))) {
  app.setPath("userData",legacy);
  app.setPath("sessionData",legacy);
}
app.commandLine.appendSwitch("lang","en-US");
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{scheme:"afterbell",privileges:{
  standard:true,secure:true,supportFetchAPI:true,corsEnabled:true
}}]);

let room,connection,chat;
const {telegram,openClient}=require("./telegram.cjs");
const apiId=Number(process.env.TELEGRAM_API_ID),apiHash=process.env.TELEGRAM_API_HASH;
delete process.env.TELEGRAM_API_ID;
delete process.env.TELEGRAM_API_HASH;
let telegramTimer;
const telegramService=telegram(()=>{
  if(!Number.isSafeInteger(apiId) || apiId<=0 || !/^[a-f0-9]{32}$/i.test(apiHash??"")) throw Error("setup");
  return openClient(app,safeStorage,apiId,apiHash);
},()=>{
  if(telegramTimer) return;
  telegramTimer=setTimeout(()=>{
    telegramTimer=null;
    if(room && !room.isDestroyed()) room.webContents.send("telegram:changed");
  },300);
});
ipcMain.handle("telegram:request",(event,action,value)=>isRoom(event)
  ?telegramService.handle(action,value):{error:"denied"});
function endSession() {
  void telegramService.close();
  if(chat && !chat.isDestroyed()) chat.destroy();
  chat=null;
  connection?.cancel();
  connection?.stop();
}
function isRoom(event) {
  const contents=room?.webContents;
  return contents && !contents.isDestroyed() && event.sender===contents && event.senderFrame===contents.mainFrame &&
    contents.getURL().split("#")[0]===home;
}
ipcMain.handle("market:read",(event,method,value)=>{
  if(!isRoom(event)) return {status:403};
  return connection.read(method,value);
});
ipcMain.handle("market:connection",(event,action,input)=>{
  if(!isRoom(event)) return {ok:false,error:"denied"};
  return connection.configure(action,input);
});
ipcMain.on("market:watch",(event,enabled)=>{
  const contents=room?.webContents;
  if(!isRoom(event) || typeof enabled!=="boolean") return;
  if(!enabled) return connection.stop();
  connection.watch(packet=>{
    if(contents===room?.webContents && !contents.isDestroyed()) contents.send("market:logs",packet);
  });
});
function showRoom() {
  if (room) {
    if (room.isMinimized()) room.restore();
    room.show();
    room.focus();
    return;
  }
  room=new BrowserWindow({
    title:"decapm",width:1440,height:920,minWidth:720,minHeight:640,backgroundColor:"#151515",
    show:false,autoHideMenuBar:false,
    webPreferences:{
      preload:join(__dirname,"preload.cjs"),
      nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,
      navigateOnDragDrop:false,allowRunningInsecureContent:false
    }
  });
  room.webContents.on("will-navigate",event=>event.preventDefault());
  room.webContents.on("will-redirect",event=>event.preventDefault());
  room.webContents.on("before-input-event",(_event,input)=>{
    // Let the renderer choose between native text undo and workspace undo.
    room.webContents.setIgnoreMenuShortcuts((input.meta || input.control) && !input.alt &&
      !input.shift && input.key.toLowerCase()==="z");
  });
  room.webContents.on("did-start-navigation",({isSameDocument,isMainFrame})=>{
    if (isMainFrame && !isSameDocument) endSession();
  });
  room.webContents.on("render-process-gone",endSession);
  room.webContents.setWindowOpenHandler(details=>{
    if(canOpenChat(room.webContents.getURL(),details,!!chat)) {
      return {action:"allow",overrideBrowserWindowOptions:{
        title:"decapm · Chat",minWidth:320,minHeight:360,backgroundColor:"#151515",
        autoHideMenuBar:true,fullscreen:false,frame:true,resizable:true,alwaysOnTop:false
      }};
    }
    if (externalLink(details.url)) shell.openExternal(details.url).catch(()=>{});
    return {action:"deny"};
  });
  room.webContents.on("did-create-window",child=>{
    if(chat) {child.destroy();return;}
    chat=child;
    if(!mac) child.setMenu(null);
    const contents=child.webContents;
    contents.setWindowOpenHandler(()=>({action:"deny"}));
    for(const name of ["will-navigate","will-redirect","will-attach-webview"]) {
      contents.on(name,event=>event.preventDefault());
    }
    contents.on("before-input-event",(event,input)=>{
      if(input.key==="F5" || ((input.meta || input.control) && input.key.toLowerCase()==="r")) event.preventDefault();
    });
    // Chromium commits the initial about:blank after did-create-window.
    // A reload from the application menu returns the panel to its owner.
    let loaded=false;
    contents.once("did-finish-load",()=>{loaded=true;});
    contents.on("did-start-navigation",({url,isMainFrame,isSameDocument})=>{
      if(isMainFrame && !isSameDocument && (loaded || url!=="about:blank") && !child.isDestroyed()) child.destroy();
    });
    child.once("closed",()=>{if(chat===child) chat=null;});
  });
  room.on("closed",()=>{endSession();room=null;});
  room.once("ready-to-show",()=>room?.show());
  room.loadURL(home);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance",()=>{if (connection) showRoom();});
  app.on("window-all-closed",()=>{if (!mac) app.quit();});
  app.whenReady().then(async()=>{
    connection=await createConnections({store:connectionStore(app.getPath("userData"),safeStorage),
      environmentKey:key,override:socketOverride});
    if (process.platform==="win32") app.setAppUserModelId("app.afterbell.desktop");
    const profile=session.defaultSession;
    profile.protocol.handle("afterbell",documentResponse(readFileSync(join(__dirname,"room.html"),"utf8")));
    const can=(contents,permission)=>Boolean(room && (contents===room.webContents || contents===chat?.webContents)
      && permission==="clipboard-sanitized-write");
    profile.setPermissionCheckHandler(can);
    profile.setPermissionRequestHandler((contents,p,respond)=>respond(can(contents,p)));
    Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenu(mac,()=>room)));
    showRoom();
    app.on("activate",showRoom);
  });
}
