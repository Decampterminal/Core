import {publicLimit} from "./public-events.js";

export const publicOrder=(a,b)=>a.at-b.at || a.id.localeCompare(b.id);

// Only local writes are retried. A relay confirmation is never turned into a
// second send because the device ran out of storage.
export function publicWriter(write,change) {
  const pending=new Map();
  let active,scheduled,retry,failures=0;
  async function commit() {
    const batch=[...pending.values()];
    try {await write(batch);}
    catch {
      const delay=Math.min(30000,1000*2**Math.min(failures++,5));
      retry=setTimeout(flush,delay);
      change(false);
      return false;
    }
    for(const note of batch) if(pending.get(note.id)===note) pending.delete(note.id);
    failures=0;
    change(true);
    return true;
  }
  function flush() {
    clearTimeout(retry);
    retry=null;
    if(!pending.size) return Promise.resolve(true);
    // Coalesce arrivals during the current transaction into one follow-up.
    if(!scheduled) scheduled=Promise.resolve(active).then(()=>{
      scheduled=null;
      if(retry) return false;
      if(!pending.size) return true;
      return active=commit();
    });
    return scheduled;
  }
  return {
    get size(){return pending.size;},
    get settled(){return scheduled??active;},
    flush,
    add(note) {
      pending.set(note.id,note);
      if(pending.size>publicLimit) pending.delete([...pending.values()].sort(publicOrder)[0].id);
      return retry?Promise.resolve(false):flush();
    }
  };
}
