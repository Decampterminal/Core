// Only linked into frontend/room.html. These samples never enter a journal.
import {initial,previewCounts} from "../chat-core/events.js";

const mira="BAftyFFo2BZeZxT6fb4tDgYCkPLziucSdmec2B1M3oUZ";
export const examples=[
  [mira,"Anyone watching Jupiter into the close?",0,"15:36"],
  ["FaZgoBnqDG3ESq1eGBK1X1Gq4AWqv5Wx9dCoprg89Fpm","Still waiting for a retest of the daily high.",null,"15:37"],
  ["4mr47nUtLjp4MASc6XCJoWYtqiXu5xzi99xBvBxiBVmj","BONK has twice the volume I saw this morning.",1,"15:38"],
  ["AXn4LX9kzFYxW1rqJrMzLYUoKJaPkFx7xz5XuBJCm9M3","I’m keeping an eye on liquidity here.",null,"15:39"],
  ["BcFmUKLbp3NtdKf42uPqQbDxRLbMKR4QGGXXXWAK1Pbm","PYTH just bounced off the session low. Anyone still following?",2,"15:40"],
  [mira,"JUP is back above the range. Watching the next two candles before I call it.",0,"15:41"]
];

export function installDemo({session,show,choice,close,write,$}) {
  const credits=document.createElement("button");
  credits.id="credits";
  credits.hidden=true;
  $("#login").before(credits);
  const counts=()=>previewCounts(session()?.state??initial());

  credits.onclick=()=>{
    show("Demo credits","One per message. Deleting a post before backup keeps the credit spent. No actual payment is made.");
    choice("Add 100 credits",()=>{close();write("demo-top-up","100");});
  };
  $("#archive").onclick=()=>{
    show("Backup preview","The counter starts with 997 simulated posts. Walrus backups are simulated.");
    const state=session()?.state;
    const {waiting,backups,balance}=counts();
    const local=document.createElement("p");
    local.id="local-history";
    local.textContent=state
      ?state.own.length+" signed "+(state.own.length===1?"message":"messages")+" in SQLite on this device. Sign in with the same address to restore your history."
      :"Sign in with the same address to open your local SQLite history.";
    const details=document.createElement("p");
    details.textContent=waiting+" pending · "+backups+" simulated backups";
    $("#info").append(local,details);
    if (state) choice(balance+" demo credits",()=>credits.click());
  };

  return {
    refresh() {
      const {balance,waiting}=counts();
      credits.hidden=!session();
      credits.textContent=balance+" credits";
      $("#count").textContent=waiting+" / 1,000  ↗";
    },
    canSend() {
      if (!session() || counts().balance) return true;
      credits.click();
      return false;
    }
  };
}
