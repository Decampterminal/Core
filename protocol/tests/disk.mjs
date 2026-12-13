import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {fixture} from "./fixture.mjs";

export function disk(t) {
  const dir=mkdtempSync(join(tmpdir(),"afterbell-credits-"));
  const database=join(dir,"public.sqlite");
  let keys;
  const rooms=[];
  function open(expectedHead) {
    const current=fixture({database,expectedHead},keys);
    keys=current.keys;
    rooms.push(current.ledger);
    return current;
  }
  function sql(operation) {
    const db=new DatabaseSync(database);
    try {return operation(db);} finally {db.close();}
  }
  t.after(()=>{
    for (const ledger of rooms) ledger.close();
    rmSync(dir,{recursive:true,force:true});
  });
  return {database,open,sql};
}
