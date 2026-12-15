import {test,expect} from "@playwright/test";

test("Desktop Telegram widget displays text safely and follows updates",async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.route("**/*",route=>route.request().isNavigationRequest()?route.continue():route.abort());
  await page.addInitScript(()=>{
    let stage="idle";
    window.messageText="Hello";
    window.afterbellTelegram={
      watch(callback){window.changed=callback;return ()=>{delete window.changed;};},
      async request(action){
        if(action==="connect") stage="phone";
        if(action==="phone") stage="code";
        if(action==="code") stage="ready";
        if(action==="logout") stage="idle";
        if(action==="list") return {stage,chats:[{id:1,title:"My chat",unread:1}]};
        if(action==="history") return {stage,messages:[{author:"Sender",date:100,text:window.messageText}]};
        return {stage};
      }
    };
  });
  await page.goto(new URL("../desktop/room.html",import.meta.url).href);
  await page.click('[data-desk="widget"]');
  await expect(page.locator('[data-add="telegram"] .widget-logo')).toHaveAttribute("src",/^data:image\/svg\+xml/);
  await page.click('[data-add="telegram"]');
  await page.getByText("Connect Telegram",{exact:true}).click();
  for(const input of ["+123","123"]) {
    await page.fill(".telegram-panel input",input);
    await page.click(".telegram-panel form button");
  }
  await page.getByText("My chat · 1").click();
  await expect(page.locator(".telegram-feed article")).toContainText("Hello");
  await page.evaluate(()=>{window.messageText="<img src=x>";window.changed();});
  await expect(page.getByText("<img src=x>")).toBeVisible();
  await expect(page.locator(".telegram-panel img")).toHaveCount(0);
  for(const width of [320,390,1440]){
    await page.locator("#telegram-area").evaluate((node,w)=>node.style.setProperty("width",w+"px","important"),width);
    expect(await page.locator(".telegram-panel").evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
  }
  await page.getByText("Log out",{exact:true}).click();
  await expect(page.getByText("Connect Telegram",{exact:true})).toBeVisible();
});
