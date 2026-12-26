/* Data Rev4 — private, on-demand admin. No third-party browser scripts/storage/polling. */
(() => {
"use strict";
const $=id=>document.getElementById(id);
const statusLabels={not_required:"無須追蹤",pending:"待處理",in_progress:"處理中",completed:"已完成"};
const notificationLabels={sent:"服務商已接受",pending:"待處理",failed:"發送失敗",unknown:"送達不明",skipped_disabled:"通知已關閉",skipped_missing_env:"缺少環境設定",skipped_quiet_hours:"靜音未發送"};
const dropdownOptions={
 service:[["","全部項目"],...["冷氣","直立式洗衣機","水塔","自來水管","其他"].map(v=>[v,v])],
 state:[["","所有狀態"],["attention","所有待追蹤"],...Object.entries(statusLabels)],
 q1:[["","所有評價"],...["非常滿意","滿意","普通","不太滿意","非常不滿意"].map(v=>[v,v])],
 q3:[["","所有分數"],...[1,2,3,4,5].map(v=>[String(v),v+" / 5"])],
 q4:[["","所有分數"],...[1,2,3,4,5].map(v=>["5:"+v,v+" / 5（新版）"]),...Array.from({length:10},(_,i)=>["10:"+(i+1),(i+1)+" / 10（舊版）"])]
};
const selection={}, dropdowns={};
let settingsBaseline=null;
let token="", epoch=0, controllers=new Set(), idleTimer, toastTimer, activeTab="surveys", currentPage=1, total=0, loadedList=false, appliedFilters={}, listBusy=false, listGen=0, overviewBusy=false, notifyBusy=false, notifyFilter=false, settingsBusy=false, settingsLoaded=false, retryBusy=false, exportBusy=false, detail=null, detailState="", detailBusy=false, detailGen=0, confirmResolve=null, loginBusy=false;
const settingKeys=["brevoEmailEnabled","linePushEnabled","newSurveyEmailEnabled","newSurveyLineEnabled","lineQuietHoursEnabled","lineQuietStart","lineQuietEnd"];
const allowedTabs=["surveys","notifications","settings"];
const fmtDate=new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const fmtNum=new Intl.NumberFormat("zh-TW");
const stale=()=>Object.assign(new Error("登入狀態已變更"),{stale:true});
function node(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
function message(id,text="",tone=""){const e=$(id);e.textContent=text;e.dataset.tone=tone;}
function dateText(v){if(!v)return "—";const d=new Date(v);return Number.isFinite(+d)?fmtDate.format(d):"—";}
function txt(v){return v===null||v===undefined||v===""?"未填":String(v);}
function notify(text,tone=""){clearTimeout(toastTimer);$("toast").textContent=text;$("toast").dataset.tone=tone;$("toast").hidden=false;toastTimer=setTimeout(()=>$("toast").hidden=true,4700);}
function resetIdle(){clearTimeout(idleTimer);if(token&&!$("adminView").hidden)idleTimer=setTimeout(()=>logout("超過 30 分鐘無操作，已安全登出。"),30*60*1000);}
function closeMenus(except){Object.values(dropdowns).forEach(d=>{if(d!==except){d.menu.hidden=true;d.trigger.setAttribute("aria-expanded","false");}});}
document.addEventListener("pointerdown",e=>{if(!e.target.closest(".select"))closeMenus();resetIdle();});
document.addEventListener("keydown",resetIdle);
function buildSelect(root){
 const key=root.dataset.select, options=dropdownOptions[key];
 const trigger=node("button","select-trigger");trigger.type="button";trigger.setAttribute("aria-haspopup","listbox");trigger.setAttribute("aria-expanded","false");trigger.setAttribute("aria-labelledby",root.dataset.label+" "+root.dataset.label+"Value");
 const value=node("span","",options[0][1]);value.id=root.dataset.label+"Value";trigger.append(value);
 const menu=node("div","select-menu");menu.hidden=true;menu.id="menu-"+key;menu.setAttribute("role","listbox");menu.setAttribute("aria-labelledby",root.dataset.label);trigger.setAttribute("aria-controls",menu.id);
 const d={trigger,menu,value,options};dropdowns[key]=d;selection[key]="";
 function open(){closeMenus(d);menu.hidden=false;trigger.setAttribute("aria-expanded","true");(menu.querySelector('[aria-selected="true"]')||menu.firstElementChild)?.focus();}
 function close(){menu.hidden=true;trigger.setAttribute("aria-expanded","false");trigger.focus();}
 options.forEach(([v,label])=>{const b=node("button","select-option",label);b.type="button";b.dataset.value=v;b.setAttribute("role","option");b.setAttribute("aria-selected",String(v===""));b.tabIndex=-1;b.onclick=()=>{setSelect(key,v);close();};menu.append(b);});
 trigger.onclick=()=>menu.hidden?open():close();
 trigger.onkeydown=e=>{if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();open();}else if(e.key==="Escape"){close();}};
 menu.onkeydown=e=>{const opts=[...menu.children];let i=opts.indexOf(document.activeElement);if(e.key==="ArrowDown"||e.key==="ArrowUp"||e.key==="Home"||e.key==="End"){e.preventDefault();i=e.key==="Home"?0:e.key==="End"?opts.length-1:(i+(e.key==="ArrowDown"?1:-1)+opts.length)%opts.length;opts[i].focus();}else if(e.key==="Escape"||e.key==="Tab"){if(e.key==="Escape")e.preventDefault();close();}};
 root.append(trigger,menu);
}
function setSelect(key,v){const d=dropdowns[key];if(!d)return;const match=d.options.find(o=>o[0]===v)||d.options[0];selection[key]=match[0];d.value.textContent=match[1];d.menu.querySelectorAll("button").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.value===match[0])));}
document.querySelectorAll("[data-select]").forEach(buildSelect);
function maskInput(id,type){$(id).addEventListener("input",()=>{const e=$(id),v=e.value.replace(/\D/g,"").slice(0,type==="date"?8:4);
 e.value=type==="date"?(v.slice(0,4)+(v.length>4?"-"+v.slice(4,6):"")+(v.length>6?"-"+v.slice(6):"")):(v.slice(0,2)+(v.length>2?":"+v.slice(2):""));});}
["filterFrom","filterTo"].forEach(id=>maskInput(id,"date"));["lineQuietStart","lineQuietEnd"].forEach(id=>maskInput(id,"time"));

async function request(path="/api/settings",body,asFile=false){
 if(!token)throw stale();
 const generation=epoch,secret=token,controller=new AbortController();controllers.add(controller);
 const limit=setTimeout(()=>controller.abort(),45000);
 try{
   const options={method:body?"POST":"GET",headers:{Authorization:"Bearer "+secret},cache:"no-store",credentials:"same-origin",signal:controller.signal};
   if(body){options.headers["content-type"]="application/json";options.body=JSON.stringify(body);}
   const r=await fetch(path,options);
   if(generation!==epoch)throw stale();
   if(r.status===401){logout("管理 Token 不正確或已失效，請重新登入。");throw stale();}
   if(r.status===429)throw new Error("操作次數較多，請等候約一分鐘再試。");
   if(asFile&&r.ok&&r.headers.get("content-type")?.includes("text/csv")){const blob=await r.blob();if(generation!==epoch)throw stale();return blob;}
   const json=await r.json().catch(()=>({}));
   if(generation!==epoch)throw stale();
   if(!r.ok||!json.ok){const error=new Error(json.error||"服務暫時無法使用，請稍後重試。");error.status=r.status;throw error;}
   if(asFile)throw new Error("未收到有效 CSV 檔案。");
   return json;
 }catch(e){if(generation!==epoch)throw stale();if(e.name==="AbortError")throw new Error("連線逾時，請重新查詢確認結果。");throw e;}
 finally{clearTimeout(limit);controllers.delete(controller);}
}
function cleanStorage(){try{sessionStorage.removeItem("notificationSettingsToken");localStorage.removeItem("notificationSettingsToken");localStorage.removeItem("notificationSettingsDraft");}catch{}}
cleanStorage();
function clearFilters(){ $("filterForm").reset();Object.keys(dropdowns).forEach(k=>setSelect(k,""));closeMenus();}
function logout(reason="已安全登出。"){
 epoch++;token="";clearTimeout(idleTimer);clearTimeout(toastTimer);controllers.forEach(c=>c.abort());controllers.clear();
 if(confirmResolve)finishConfirm(false);
 if($("detailDialog").open)$("detailDialog").close();
 detail=null;detailGen++;detailBusy=false;listGen++;listBusy=false;overviewBusy=false;notifyBusy=false;settingsBusy=false;retryBusy=false;exportBusy=false;settingsLoaded=false;settingsBaseline=null;loginBusy=false;
 $("detailBody").replaceChildren();$("detailSubtitle").textContent="";$("detailTitle").textContent="問卷詳細紀錄";message("detailMessage");$("saveFollowup").disabled=true;
 $("surveyRows").replaceChildren();$("notifyRows").replaceChildren();$("toast").hidden=true;$("emptyState").hidden=true;
 clearFilters();appliedFilters={};currentPage=1;total=0;loadedList=false;
 ["totalMetric","monthMetric","q3Metric","q4Metric","openMetric","recordCount","pageSummary"].forEach(id=>$(id).textContent="—");
 $("q3Note").textContent="五分制";$("q4Note").textContent="五分制";$("satisfactionSummary").textContent="Q1 滿意比例 —";$("legacySummary").textContent="舊版 Q4 十分制 —";
 $("settingsForm").reset();$("quietSummary").textContent="";$("saveSettings").disabled=true;
 ["listMessage","notifyMessage","settingsMessage"].forEach(id=>message(id));
 $("adminView").hidden=true;$("loginView").hidden=false;$("loginToken").value="";$("loginToken").type="password";$("toggleToken").textContent="顯示";$("toggleToken").setAttribute("aria-label","顯示 Token");
 $("loginBtn").disabled=false;$("loginBtn").textContent="登入管理後台 →";message("loginMessage",reason);cleanStorage();
 $("refreshOverview").disabled=false;$("notifyAttention").disabled=$("notifyAll").disabled=false;listControls();settingsControls();
}
$("logoutBtn").onclick=$("mobileLogout").onclick=()=>logout();
window.addEventListener("pagehide",()=>{if(token)logout("");});
window.addEventListener("pageshow",e=>{if(e.persisted)logout("");});
$("toggleToken").onclick=()=>{const isHidden=$("loginToken").type==="password";$("loginToken").type=isHidden?"text":"password";$("toggleToken").textContent=isHidden?"隱藏":"顯示";$("toggleToken").setAttribute("aria-label",isHidden?"隱藏 Token":"顯示 Token");};
$("loginForm").onsubmit=async e=>{
 e.preventDefault();if(loginBusy)return;const value=$("loginToken").value.trim();
 if(!value){message("loginMessage","請輸入管理 Token。","error");$("loginToken").focus();return;}
 loginBusy=true;epoch++;token=value;const generation=epoch;$("loginBtn").disabled=true;$("loginBtn").textContent="正在驗證…";message("loginMessage");
 try{
   const result=await request("/api/settings?view=overview");
   if(generation!==epoch)return;
   renderOverview(result.overview);
   $("loginToken").value="";$("loginView").hidden=true;$("adminView").hidden=false;
   resetIdle();
   const requested=location.hash.slice(1);
   await switchTab(allowedTabs.includes(requested)?requested:"surveys");
 }catch(err){if(!err.stale&&generation===epoch){token="";message("loginMessage",err.message,"error");}}
 finally{if(generation===epoch){loginBusy=false;$("loginBtn").disabled=false;$("loginBtn").textContent="登入管理後台 →";}}
};
async function switchTab(tab){
 if(!token||!allowedTabs.includes(tab))return;
 if(activeTab==="settings"&&tab!=="settings"&&settingsDirty()&&!settingsBusy){const g=epoch;if(!await confirmAction("通知設定尚未儲存","切換頁面會放棄目前未儲存的通知設定。","放棄變更")||g!==epoch)return;settingsBaseline=null;}
 if(activeTab==="settings"&&tab==="settings"&&settingsDirty())return;
 closeMenus();activeTab=tab;
 document.querySelectorAll("[data-tab]").forEach(b=>{b.classList.toggle("active",b.dataset.tab===tab);if(b.dataset.tab===tab)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");});
 for(const t of allowedTabs)$(t+"Panel").hidden=t!==tab;
 $("pageTitle").textContent={surveys:"歷史問卷",notifications:"通知紀錄",settings:"通知設定"}[tab];
 // Only hash navigation, never put search terms or secrets in URL.
 history.replaceState(null,"","#"+tab);
 if(tab==="surveys"&&!loadedList&&!listBusy)await loadList({},1);
 if(tab==="notifications"&&!notifyBusy)await loadNotifications(notifyFilter);
 if(tab==="settings"&&!settingsBusy)await loadSettings();
}
document.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));
function renderOverview(o){
 $("totalMetric").textContent=fmtNum.format(o.total??0);$("monthMetric").textContent=fmtNum.format(o.month_total??0);
 $("q3Metric").textContent=o.avg_q3==null?"—":Number(o.avg_q3).toFixed(2)+"/5";
 $("q4Metric").textContent=o.avg_q4_5==null?"—":Number(o.avg_q4_5).toFixed(2)+"/5";
 $("q3Note").textContent="已評分 "+fmtNum.format(o.count_q3??0)+" 筆";
 $("q4Note").textContent="新版五分制 · "+fmtNum.format(o.count_q4_5??0)+" 筆";
 $("openMetric").textContent=fmtNum.format(o.open_followups??0);
 $("satisfactionSummary").textContent="Q1 滿意比例："+(Number(o.count_q1)>0?((Number(o.positive_q1)/Number(o.count_q1))*100).toFixed(1)+"%（"+o.count_q1+" 份有填答）":"—");
 $("legacySummary").textContent="舊版 Q4 十分制："+(o.avg_q4_10==null?"—":Number(o.avg_q4_10).toFixed(2)+"/10（"+o.count_q4_10+" 筆）");
}
async function loadOverview(){
 if(overviewBusy||!token)return;const g=epoch;overviewBusy=true;$("refreshOverview").disabled=true;
 try{const data=await request("/api/settings?view=overview");renderOverview(data.overview);}
 catch(e){if(!e.stale)notify(e.message,"error");}
 finally{if(g===epoch){overviewBusy=false;$("refreshOverview").disabled=false;}}
}
$("refreshOverview").onclick=loadOverview;
function filtersFromForm(){return {search:$("filterSearch").value.trim(),service:selection.service,q1:selection.q1,q3:selection.q3,q4:selection.q4,state:selection.state,from:$("filterFrom").value,to:$("filterTo").value};}
function listControls(){const pages=Math.max(1,Math.ceil(total/20));$("prevPage").disabled=listBusy||!loadedList||currentPage<=1;$("nextPage").disabled=listBusy||!loadedList||currentPage>=pages;$("searchBtn").disabled=listBusy;$("refreshList").disabled=listBusy;$("resetFilters").disabled=listBusy;$("attentionMetric").disabled=listBusy;$("exportBtn").disabled=listBusy||exportBusy||!loadedList||total===0;$("pageIndex").textContent=String(currentPage);}
function badge(value,notices=false){return node("span","badge "+(value||""),(notices?notificationLabels:statusLabels)[value]||"未知");}
function td(tr,label,child){const cell=node("td");cell.dataset.label=label;if(child instanceof Node)cell.append(child);else cell.textContent=txt(child);tr.append(cell);return cell;}
function score(v,max){const span=node("span","score"+(v!=null&&Number(v)/Number(max)<=.6?" low":""));span.append(document.createTextNode(v==null?"—":String(v)));if(v!=null)span.append(node("small",""," / "+max));return span;}
function renderRows(rows){
 const container=$("surveyRows");container.replaceChildren();
 for(const r of rows){
   const tr=node("tr"),name=node("div");name.append(node("span","row-name",r.customer_name||"未填姓名"),node("span","row-date",dateText(r.submitted_at)));td(tr,"顧客",name);
   const services=node("div","row-service");(r.service_type||[]).forEach(v=>services.append(node("span","service-chip",v)));if(!services.childElementCount)services.textContent="—";td(tr,"清洗項目",services);
   td(tr,"Q1 滿意度",r.q1||"—");td(tr,"Q3 表現",score(r.q3_score,5));td(tr,"Q4 推薦",score(r.q4_score,r.q4_scale));
   const follow=node("div");follow.append(badge(r.followup_status));if(r.needs_follow_up)follow.append(node("span","flag-note","低評分關注"));td(tr,"追蹤狀態",follow);
   const b=node("button","btn secondary row-btn","詳細 ›");b.type="button";b.setAttribute("aria-label","查看 "+(r.customer_name||"未填姓名")+" 的問卷");b.onclick=()=>openDetail(r.id);td(tr,"操作",b);container.append(tr);
 }
 $("emptyState").hidden=rows.length!==0;
}
async function loadList(filters=appliedFilters,page=currentPage){
 if(listBusy||!token)return;closeMenus();const g=epoch,n=++listGen;listBusy=true;listControls();message("listMessage","正在查詢問卷…");
 try{
   const data=await request("/api/settings",{action:"list_surveys",filters,page});
   if(g!==epoch||n!==listGen)return;
   total=Number(data.total);currentPage=Number(data.page);appliedFilters={...filters};loadedList=true;
   renderRows(data.rows||[]);
   $("recordCount").textContent=fmtNum.format(total)+" 筆";
   const first=data.rows.length?(currentPage-1)*20+1:0,last=data.rows.length?first+data.rows.length-1:0;
   $("pageSummary").textContent=first+"–"+last+" 筆，共 "+fmtNum.format(total)+" 筆";
   const filtered=Object.values(appliedFilters).some(Boolean);$("listCaption").textContent=filtered?"目前顯示已套用的篩選結果（最新在前）":"依問卷送出時間排序（最新在前）";
   message("listMessage");
 }catch(e){if(!e.stale)message("listMessage",e.message+"（原有查詢結果仍保留）","error");}
 finally{if(g===epoch&&n===listGen){listBusy=false;listControls();}}
}
$("filterForm").onsubmit=e=>{e.preventDefault();loadList(filtersFromForm(),1);};
$("resetFilters").onclick=()=>{clearFilters();loadList({},1);};
$("refreshList").onclick=()=>loadList();
$("prevPage").onclick=()=>loadList(appliedFilters,currentPage-1);
$("nextPage").onclick=()=>loadList(appliedFilters,currentPage+1);
$("attentionMetric").onclick=()=>{clearFilters();setSelect("state","attention");loadList(filtersFromForm(),1);};
function confirmAction(title,text,action="確認"){
 if(confirmResolve)finishConfirm(false);$("confirmTitle").textContent=title;$("confirmText").textContent=text;$("acceptConfirm").textContent=action;
 $("confirmDialog").showModal();return new Promise(resolve=>{confirmResolve=resolve;$("cancelConfirm").focus();});
}
function finishConfirm(result){const resolve=confirmResolve;confirmResolve=null;if($("confirmDialog").open)$("confirmDialog").close();resolve?.(result);}
$("cancelConfirm").onclick=$("cancelConfirmX").onclick=()=>finishConfirm(false);$("acceptConfirm").onclick=()=>finishConfirm(true);
$("confirmDialog").addEventListener("cancel",e=>{e.preventDefault();finishConfirm(false);});
$("exportBtn").onclick=async()=>{
 if(exportBusy||listBusy||!loadedList||total===0)return;
 if(total>200){notify("目前篩選超過 200 筆，請縮小日期範圍再匯出。","error");return;}
 const g=epoch,filters={...appliedFilters};if(!await confirmAction("匯出歷史問卷","CSV 會包含目前已套用篩選條件的顧客資料、問卷答案及管理備註。請妥善保存檔案。","下載 CSV")||g!==epoch)return;
 exportBusy=true;listControls();
 try{
   const blob=await request("/api/settings",{action:"export_surveys",filters},true);
   const url=URL.createObjectURL(blob),link=node("a");link.href=url;link.download="naturaluncle-surveys.csv";document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notify("CSV 已開始下載。");
 }catch(e){if(!e.stale)notify(e.message,"error");}
 finally{if(g===epoch){exportBusy=false;listControls();}}
};
function pair(grid,label,value,wide=false){const d=node("div","detail-pair"+(wide?" wide":""));d.append(node("dt","",label),node("dd","",txt(value)));grid.append(d);}
function section(body,title){const s=node("section","detail-section");s.append(node("h3","",title));body.append(s);return s;}
function renderDetail(d){
 detail=d;detailState=d.followup_status;
 $("detailTitle").textContent=d.customer_name||"未填姓名";
 $("detailSubtitle").textContent=dateText(d.submitted_at)+" · "+d.id;
 const body=$("detailBody");body.replaceChildren();
 const basic=section(body,"顧客及清洗服務"),basicGrid=node("dl","detail-fields");
 pair(basicGrid,"姓名／稱呼",d.customer_name);pair(basicGrid,"清洗項目",(d.service_type||[]).join("／"));pair(basicGrid,"其他清洗項目",d.service_type_other);pair(basicGrid,"得知管道",[d.source,d.source_other].filter(Boolean).join("／"));basic.append(basicGrid);
 const answers=section(body,"問卷完整回答"),answerGrid=node("dl","detail-fields");
 pair(answerGrid,"Q1　服務滿意度",d.q1);pair(answerGrid,"Q2　服務人員專業程度",d.q2);pair(answerGrid,"Q2　補充說明",d.q2_extra,true);pair(answerGrid,"Q3　服務表現",d.q3_score==null?"未填":d.q3_score+" / 5");pair(answerGrid,"Q4　推薦意願",d.q4_score==null?"未填":d.q4_score+" / "+d.q4_scale+"（"+d.q4_label+"）");pair(answerGrid,"Q5　再次委託意願",d.q5,true);pair(answerGrid,"Q6　建議與鼓勵",d.q6,true);answers.append(answerGrid);
 if(d.needs_follow_up){
   const concern=section(body,"自動關注原因"),ul=node("ul","reason-list");(d.follow_up_reasons||[]).forEach(v=>ul.append(node("li","",v)));if(!ul.childElementCount)ul.append(node("li","","原始問卷需要關注"));concern.append(ul);
 }
 const follow=section(body,"追蹤與管理備註");
 const buttonGroup=node("div","follow-buttons");buttonGroup.setAttribute("role","group");buttonGroup.setAttribute("aria-label","管理處理狀態");
 for(const [value,label] of Object.entries(statusLabels)){
   if(value==="not_required"&&d.needs_follow_up)continue;
   const b=node("button","follow-button",label);b.type="button";b.dataset.followState=value;b.setAttribute("aria-pressed",String(detailState===value));b.onclick=()=>{detailState=value;buttonGroup.querySelectorAll("button").forEach(btn=>btn.setAttribute("aria-pressed",String(btn.dataset.followState===value)));updateDetailSave();};buttonGroup.append(b);
 }
 follow.append(buttonGroup);
 const noteLabel=node("label","","管理者備註");noteLabel.htmlFor="followNote";const note=node("textarea");note.id="followNote";note.maxLength=3000;note.rows=5;note.placeholder="例如：聯繫日期、顧客回覆、改善進度";note.value=d.followup_note||"";note.oninput=()=>{count.textContent=note.value.length+" / 3000";updateDetailSave();};const count=node("p","detail-meta",note.value.length+" / 3000");
 follow.append(noteLabel,note,count,node("p","detail-meta",d.followup_updated_at?"最近更新："+dateText(d.followup_updated_at):"尚未有管理紀錄。"));
 const ns=section(body,"此問卷通知紀錄"),list=node("div","notice-list");list.style.padding="0";for(const n of d.notifications||[])list.append(notificationRow({...n,response_id:d.id,customer_name:d.customer_name,submitted_at:d.submitted_at},true));if(!list.childElementCount)list.append(node("p","muted","尚無通知紀錄。"));ns.append(list);
 $("reloadDetail").hidden=false;updateDetailSave();
}
function detailDirty(){return !!(detail&&$("followNote")&&(detailState!==detail.followup_status||$("followNote").value!==(detail.followup_note||"")));}
function updateDetailSave(){$("saveFollowup").disabled=detailBusy||!detailDirty();$("reloadDetail").disabled=detailBusy||!detail;$("closeDetail").disabled=detailBusy; }
async function loadDetail(id){
 if(detailBusy||!token)return;const g=epoch,n=++detailGen;detailBusy=true;detail=null;detailState="";$("detailBody").replaceChildren(node("p","muted","正在讀取問卷…"));$("detailTitle").textContent="問卷詳細紀錄";$("detailSubtitle").textContent="";$("reloadDetail").hidden=true;message("detailMessage");updateDetailSave();
 try{const r=await request("/api/settings",{action:"survey_detail",id});if(g===epoch&&n===detailGen)renderDetail(r.survey);}
 catch(e){if(!e.stale&&n===detailGen){$("detailBody").replaceChildren(node("p","muted","無法讀取問卷詳細內容。"));message("detailMessage",e.message,"error");}}
 finally{if(g===epoch&&n===detailGen){detailBusy=false;updateDetailSave();}}
}
async function openDetail(id){if($("detailDialog").open||detailBusy)return;$("detailDialog").showModal();await loadDetail(id);}
async function tryCloseDetail(){if(detailBusy)return;if(detailDirty()&&!await confirmAction("尚未儲存","關閉後將放棄目前未儲存的追蹤狀態與備註。","放棄變更"))return;if($("detailDialog").open)$("detailDialog").close();detailGen++;detail=null;$("detailBody").replaceChildren();}
$("closeDetail").onclick=tryCloseDetail;$("detailDialog").addEventListener("cancel",e=>{e.preventDefault();tryCloseDetail();});
$("reloadDetail").onclick=async()=>{if(!detail||detailBusy)return;const id=detail.id;if(detailDirty()&&!await confirmAction("重新讀取問卷","重新讀取會放棄尚未儲存的內容。","重新讀取"))return;await loadDetail(id);};
$("saveFollowup").onclick=async()=>{
 if(!detail||!detailDirty()||detailBusy)return;
 const g=epoch,n=detailGen,id=detail.id,version=detail.followup_version,status=detailState,note=$("followNote").value;
 detailBusy=true;updateDetailSave();message("detailMessage","正在儲存…");
 // Freeze controls to avoid silently losing edits made while saving.
 $("followNote").disabled=true;$("detailBody").querySelectorAll("[data-follow-state]").forEach(b=>b.disabled=true);
 try{
   const r=await request("/api/settings",{action:"update_followup",id,version,status,note});
   if(g!==epoch||n!==detailGen)return;
   detail.followup_status=r.followup.status;detail.followup_note=r.followup.note;detail.followup_version=r.followup.version;detail.followup_updated_at=r.followup.updated_at;
   renderDetail(detail);message("detailMessage","追蹤紀錄已儲存。","success");
   // Only refresh following an explicit write, never a background poll.
   if(activeTab==="surveys") {await Promise.all([loadOverview(),loadList()]);}
 }catch(e){if(!e.stale&&n===detailGen)message("detailMessage",e.message,"error");}
 finally{if(g===epoch&&n===detailGen){detailBusy=false;if($("followNote"))$("followNote").disabled=false;$("detailBody").querySelectorAll("[data-follow-state]").forEach(b=>b.disabled=false);updateDetailSave();}}
};
function notificationRow(r,inDetail=false){
 const card=node("article","notice-row"),main=node("div"),state=node("div","notice-state");
 main.append(node("strong","",inDetail?(r.channel==="brevo"?"Email":"LINE"):(r.customer_name||"未填姓名")),node("small","",inDetail?"更新："+dateText(r.updated_at):"問卷："+dateText(r.submitted_at)));
 if(!inDetail)main.append(node("small","",r.response_id));
 state.append(node("strong","",inDetail?"":r.channel==="brevo"?"Email":"LINE"),r.in_progress?node("span","badge in_progress","處理中"):badge(r.status,true));
 const meta=node("small","",r.attempt_count==null?"舊版未記錄次數":"已嘗試 "+r.attempt_count+" 次");if(r.last_error_code)meta.textContent+=" · "+r.last_error_code;state.append(meta);
 const buttons=node("div","button-group");
 if(!inDetail){const b=node("button","btn secondary row-btn","查看問卷");b.type="button";b.onclick=()=>openDetail(r.response_id);buttons.append(b);}
 if(r.can_retry&&!r.in_progress){const b=node("button","btn primary row-btn","補發");b.type="button";b.onclick=()=>retryNotification(r,inDetail,b);buttons.append(b);}
 else if(r.status==="sent")buttons.append(node("small","","不重複發送"));
 else if(!r.in_progress)buttons.append(node("small","","需檢查服務商紀錄"));
 card.append(main,state,buttons);return card;
}
async function loadNotifications(attention=notifyFilter){
 if(notifyBusy||!token)return;const g=epoch;notifyBusy=true;notifyFilter=attention;$("notifyAttention").disabled=$("notifyAll").disabled=true;message("notifyMessage","正在查詢通知…");
 try{const r=await request("/api/settings?view=notifications&filter="+(attention?"attention":"all"));$("notifyRows").replaceChildren();for(const row of r.notifications)$("notifyRows").append(notificationRow(row));message("notifyMessage",r.notifications.length?"目前顯示 "+r.notifications.length+" 筆通知。":"目前沒有符合條件的通知。");}
 catch(e){if(!e.stale)message("notifyMessage",e.message,"error");}
 finally{if(g===epoch){notifyBusy=false;$("notifyAttention").disabled=$("notifyAll").disabled=false;}}
}
$("notifyAttention").onclick=()=>loadNotifications(true);$("notifyAll").onclick=()=>loadNotifications(false);
async function retryNotification(r,inDetail,button){
 if(retryBusy||detailBusy)return;const g=epoch;
 if(inDetail&&detailDirty()){message("detailMessage","請先儲存追蹤紀錄或重新讀取，再補發通知。","error");return;}
 if(!await confirmAction("確認補發通知","將按照目前通知設定，重新發送這筆 "+(r.channel==="brevo"?"Email":"LINE")+" 通知。","確認補發")||g!==epoch)return;
 retryBusy=true;button.disabled=true;
 if(inDetail){detailBusy=true;updateDetailSave();if($("followNote"))$("followNote").disabled=true;$("detailBody").querySelectorAll("[data-follow-state]").forEach(b=>b.disabled=true);}
 try{
   const result=await request("/api/settings",{action:"retry_notification",response_id:r.response_id,channel:r.channel});notify("補發結果："+(notificationLabels[result.status]||"請重新查詢"));
   if(inDetail&&detail?.id===r.response_id){detailBusy=false;await loadDetail(r.response_id);}
   if(activeTab==="notifications")await loadNotifications();
 }catch(e){if(!e.stale)notify(e.message,"error");}
 finally{if(g===epoch){retryBusy=false;button.disabled=false;if(inDetail){detailBusy=false;if($("followNote"))$("followNote").disabled=false;$("detailBody").querySelectorAll("[data-follow-state]").forEach(b=>b.disabled=false);updateDetailSave();}}}
}
function settingValues(){const o={};for(const key of settingKeys){const e=$(key);o[key]=e.type==="checkbox"?e.checked:e.value;}return o;}
function settingsDirty(){return settingsLoaded&&settingsBaseline!==null&&JSON.stringify(settingValues())!==settingsBaseline;}
function settingsControls(){for(const key of settingKeys)$(key).disabled=settingsBusy||!settingsLoaded;$("reloadSettings").disabled=settingsBusy;$("saveSettings").disabled=settingsBusy||!settingsLoaded;if(settingsLoaded&&!settingsBusy){$("lineQuietStart").disabled=$("lineQuietEnd").disabled=!$("lineQuietHoursEnabled").checked;}}
function quietInfo(){const s=settingValues();$("quietSummary").textContent=!settingsLoaded?"請先讀取設定。":!s.lineQuietHoursEnabled?"LINE 夜間靜音已關閉。":s.lineQuietStart===s.lineQuietEnd?"起迄相同，代表不啟用靜音時段。":"台灣時間 "+s.lineQuietStart+" ～ "+s.lineQuietEnd+" 靜音；結束後不自動補發。";}
function applySettings(s){for(const key of settingKeys){if(typeof s[key]!==($(key).type==="checkbox"?"boolean":"string"))throw new Error("通知設定回應不完整。");const e=$(key);if(e.type==="checkbox")e.checked=s[key];else e.value=s[key];}}
async function loadSettings(){if(settingsBusy||!token)return;const g=epoch;settingsBusy=true;settingsLoaded=false;settingsControls();message("settingsMessage","正在讀取通知設定…");try{const r=await request();applySettings(r.settings);settingsLoaded=true;settingsBaseline=JSON.stringify(settingValues());quietInfo();message("settingsMessage","已讀取目前設定。","success");}catch(e){if(!e.stale)message("settingsMessage",e.message+"，目前不可儲存。","error");}finally{if(g===epoch){settingsBusy=false;settingsControls();}}}
$("reloadSettings").onclick=async()=>{const g=epoch;if(settingsDirty()&&!await confirmAction("重新讀取設定","重新讀取將放棄未儲存的設定。","重新讀取"))return;if(g===epoch)await loadSettings();};
$("settingsForm").onchange=()=>{settingsControls();quietInfo();};
$("settingsForm").onsubmit=async e=>{
 e.preventDefault();if(settingsBusy||!settingsLoaded)return;const s=settingValues();
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.lineQuietStart)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.lineQuietEnd)){message("settingsMessage","請輸入有效的 24 小時 HH:MM 時間。","error");return;}
 const g=epoch;settingsBusy=true;settingsControls();message("settingsMessage","正在儲存通知設定…");
 try{const r=await request("/api/settings",s);applySettings(r.settings);settingsBaseline=JSON.stringify(settingValues());quietInfo();message("settingsMessage","通知設定已儲存。","success");notify("通知設定已儲存。");}
 catch(err){if(!err.stale)message("settingsMessage",err.message,"error");}
 finally{if(g===epoch){settingsBusy=false;settingsControls();}}
};
listControls();settingsControls();
})();
