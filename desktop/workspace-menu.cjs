const {home}=require("./policy.cjs");

// The native menu targets the current main window, never a detached chat or
// the focused frame (which may be a third-party chart).
function applicationMenu(mac,getRoom) {
  function command(id,label,accelerator) {
    return {
      id:"desk-"+id,label,...(accelerator?{accelerator}:{}),
      click(_item,window) {
        const room=getRoom();
        if(!room || window!==room || room.isDestroyed()) return;
        const contents=room.webContents;
        if(contents.isDestroyed() || contents.isLoadingMainFrame() || contents.getURL().split("#")[0]!==home) return;
        contents.send("desk:command",id);
      }
    };
  }
  return [
    {role:mac?"appMenu":"fileMenu"},
    {role:"editMenu"},
    {label:"Workspace",submenu:[
      command("widget","Add widget…","CmdOrCtrl+Shift+A"),
      command("charts","Browse charts…"),
      {type:"separator"},
      command("right","Split right…"),
      command("bottom","Split below…"),
      command("close","Close area"),
      {type:"separator"},
      command("undo","Undo layout change"),
      command("reset","Reset layout"),
      command("layout","Layout settings…"),
      {type:"separator"},
      command("settings","Settings…","CmdOrCtrl+,")
    ]},
    {label:"View",submenu:[{role:"reload"},{type:"separator"},{role:"resetZoom"},{role:"zoomIn"},
      {role:"zoomOut"},{type:"separator"},{role:"togglefullscreen"}]},
    {role:"windowMenu"}
  ];
}
module.exports={applicationMenu};
