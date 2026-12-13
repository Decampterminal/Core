// Only the main process owns this file. No secret is kept in the room's
// localStorage, SQLite caches, widget manifests or user backups.
const {readFile,writeFile,rename,rm,mkdir}=require("node:fs/promises");
const {join}=require("node:path");
const {randomUUID}=require("node:crypto");

function connectionStore(folder,safeStorage,platform=process.platform) {
  const file=join(folder,"market-connection.json");
  async function available() {
    try {
      if(!await safeStorage.isAsyncEncryptionAvailable()) return false;
      if(platform!=="linux") return true;
      return ["gnome_libsecret","kwallet","kwallet5","kwallet6"].includes(safeStorage.getSelectedStorageBackend());
    } catch {return false;}
  }
  async function load() {
    let content;
    try {content=await readFile(file,"utf8");}
    catch(error) {
      if(error.code==="ENOENT") return {mode:"auto"};
      throw Error("storage");
    }
    const record=JSON.parse(content);
    if(record.version!==1) throw Error("storage");
    if(record.mode==="public" || record.mode==="solana") return {mode:record.mode};
    if(typeof record.sealed!=="string" || !await available()) throw Error("storage");
    const {result}=await safeStorage.decryptStringAsync(Buffer.from(record.sealed,"base64"));
    return JSON.parse(result);
  }
  async function save(settings,signal) {
    signal.throwIfAborted();
    if(settings.mode==="auto") {
      await rm(file,{force:true});
      return "default";
    }
    const record={version:1};
    if(settings.mode==="public" || settings.mode==="solana") record.mode=settings.mode;
    else {
      if(!await available()) return "session";
      const encrypted=await safeStorage.encryptStringAsync(JSON.stringify(settings));
      if(!Buffer.isBuffer(encrypted) || !encrypted.length) throw Error("storage");
      record.sealed=encrypted.toString("base64");
    }
    const tmp=file+"."+randomUUID()+".tmp";
    await mkdir(folder,{recursive:true,mode:0o700});
    try {
      await writeFile(tmp,JSON.stringify(record),{mode:0o600,flag:"wx",signal,flush:true});
      signal.throwIfAborted();
      await rename(tmp,file);
    } finally {await rm(tmp,{force:true}).catch(()=>{});}
    return record.sealed?"encrypted":"device";
  }
  return {available,load,save};
}
module.exports={connectionStore};
