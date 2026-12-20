"use strict";
const R=require("./reports"), S=require("./search");
const RESTRICTED=new Set(["ebitda","trial","profit","compare","top-expenses","gst","tds","balance-sheet","trend","dashboard","books","net-debt","cashflow"]);
function period(q,now=new Date()){
 const s=q.toLowerCase(); let m;
 if(m=s.match(/fy\s*(20\d\d)[-\s]?(\d\d)/)) return {fy:`${m[1]}-${m[2]}`,label:`FY ${m[1]}-${m[2]}`};
 if(/gelya mahiny|last month|pichhle mahine|गेल्या/.test(s)){const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-1,1));return month(d,"Last month");}
 if(/chalu mahina|this month|is mahine|चालू/.test(s)) return month(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)),"This month");
 const months={jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11};
 if(m=s.match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(20\d\d)/)) return month(new Date(Date.UTC(+m[2],months[m[1]],1)),m[0]);
 const y=now.getUTCMonth()>=3?now.getUTCFullYear():now.getUTCFullYear()-1;
 return {fy:`${y}-${String(y+1).slice(2)}`,label:`FY ${y}-${String(y+1).slice(2)}`};
}
function month(d,label){const from=d.toISOString().slice(0,7)+"-01";const to=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).toISOString().slice(0,10);return{from,to,label:`${label} (${from.slice(0,7)})`};}
function intent(q){
 const s=q.toLowerCase();
 if(/approve|delete|reverse|run sql|insert|update/.test(s))return"refusal";
 if(/p2p|purchase funnel|procure/.test(s))return"p2p";
 if(/project.*(profit|wise)|profit.*project/.test(s))return"project";
 if(/ebitda/.test(s))return"ebitda";
 if(/why.*expense|expenses.*(increase|vadhle|badhe)|ka vadhle/.test(s))return"compare";
 if(/top.*expense|sarvadhik kharch/.test(s))return"top-expenses";
 if(/vendor.*outstanding|highest outstanding/.test(s))return"vendors";
 if(/ageing|aging|receivable/.test(s))return"ageing";
 if(/find amount|amount\s*[\d,]+/.test(s)&&/find|shodh|search/.test(s))return"find-amount";
 if(/search|shodh|vouchers? for/.test(s))return"search";
 if(/trial balance|\btb\b/.test(s))return"trial";
 if(/balance sheet/.test(s))return"balance-sheet";
 if(/cash ?flow/.test(s))return"cashflow";
 if(/net debt|current ratio/.test(s))return"net-debt";
 if(/books status|tallying|verify/.test(s))return"books";
 if(/trend/.test(s))return"trend";
 if(/dashboard|executive/.test(s))return"dashboard";
 if(/gst/.test(s))return"gst";
 if(/tds/.test(s))return"tds";
 if(/profit|net profit/.test(s))return"profit";
 if(/cash|bank|balance kiti|position/.test(s))return"cash";
 return"unknown";
}
const CHIPS=["Cash position","EBITDA this month","Trend dashboard","Top expenses","Receivables ageing","Books status","GST payable"];
function ask(ds,user,question){
 const it=intent(question), per=period(question);
 const f=R.parseFilters(per.fy?{fy:per.fy}:{from:per.from,to:per.to});
 const meta={intent:it,period:per.label,source:[],booksStatus:"NOT AUDIT-READY",asOf:new Date().toISOString()};
 const block=(type,title,data)=>({type,title,...data});
 if(it==="refusal")return{...meta,blocks:[block("status","Read-only",{message:"This assistant is read-only."})]};
 if(it==="unknown")return{...meta,blocks:[block("status","Samajle nahi / I didn't understand",{message:"Try one of these:",chips:CHIPS.slice(0,3)})]};
 if(it==="p2p"){meta.source.push("p2p-dashboard");const d=ds.p2pDashboard;
   if(d)return{...meta,available:true,blocks:[block("dashboard","P2P dashboard (server-side, F-29 closed for documents)",{data:d})]};
   return{...meta,available:true,blocks:[block("status","P2P available",{message:"P2P is server-side. Ask with company context for funnel, GRNI, blocked bills and payable ageing."})]};}
 if(it==="project")return{...meta,blocks:[block("not-available","Not available yet",{message:"Project dimension is not on journal lines yet (F-30)."})]};
 if(RESTRICTED.has(it)&&["Maker","Checker"].includes(user.role))
   return{...meta,status:403,blocks:[block("status","Not allowed",{message:"Your role can't view this. Ask an Approver or Auditor."})]};
 const kpi=(keys)=>{meta.source.push("kpis");const all=R.kpisReport(ds,f).kpis;return block("kpi","KPIs",{items:all.filter(k=>keys.includes(k.key))});};
 switch(it){
  case"cash":return{...meta,blocks:[kpi(["cashAndBank","receivables","payables"])]};
  case"ebitda":return{...meta,blocks:[kpi(["ebitda","ebitda_incl_other_income","ebitdaMarginPercent"])]};
  case"net-debt":return{...meta,blocks:[kpi(["debt","netDebt","currentRatio","interestCover"])]};
  case"profit":return{...meta,blocks:[kpi(["revenue","pat","netMarginPercent"])]};
  case"trial":meta.source.push("trial-balance");return{...meta,blocks:[block("statement","Trial Balance",{data:R.REPORTS["trial-balance"](ds,f)})]};
  case"balance-sheet":meta.source.push("balance-sheet");return{...meta,blocks:[block("statement","Balance Sheet",{data:R.REPORTS["balance-sheet"](ds,f)})]};
  case"cashflow":meta.source.push("cash-flow");return{...meta,blocks:[block("statement","Cash Flow",{data:R.REPORTS["cash-flow"](ds,f)})]};
  case"gst":meta.source.push("gst-summary");return{...meta,blocks:[block("kpi","GST",{data:R.REPORTS["gst-summary"](ds,f)})]};
  case"tds":meta.source.push("tds-summary");return{...meta,blocks:[block("kpi","TDS",{data:R.REPORTS["tds-summary"](ds,f),note:"TDS section not available yet (F-31)."})]};
  case"ageing":meta.source.push("ageing");return{...meta,blocks:[block("table","Ageing",{data:R.REPORTS.ageing(ds,f)})]};
  case"trend":meta.source.push("trend");return{...meta,blocks:[block("chart","Revenue trend",{data:R.trend(ds,{...f,metric:"revenue"})})]};
  case"dashboard":meta.source.push("dashboard");return{...meta,blocks:[block("dashboard","Executive dashboard",{data:R.dashboard(ds,{...f,kind:"executive"})})]};
  case"books":meta.source.push("verify");return{...meta,blocks:[block("status","Books status",{data:R.verify(ds,f)})]};
  case"top-expenses":{meta.source.push("group-summary");const g=R.REPORTS["group-summary"](ds,f);return{...meta,blocks:[block("table","Top expenses (ledger-level, group-summary)",{data:g})]};}
  case"vendors":meta.source.push("search_parties");return{...meta,blocks:[block("table","Vendors outstanding",{data:S.searchParties(ds,S.parseSearch({pageSize:20})),note:"F-19 sub-ledger limitation applies."})]};
  case"search":{meta.source.push("search_vouchers");const q=question.replace(/search|shodh|vouchers? for/gi,"").trim();return{...meta,blocks:[block("table","Vouchers",{data:S.searchVouchers(ds,S.parseSearch({q,pageSize:20}))})]};}
  case"find-amount":{meta.source.push("find_amount");const amt=Number((question.match(/[\d,]+/)||["0"])[0].replace(/,/g,""));return{...meta,blocks:[block("table","Find amount",{data:S.findAmount(ds,S.parseSearch({amountPaise:amt*100,pageSize:20}))})]};}
  case"compare":{meta.source.push("compare-periods");const now=new Date();const cur=month(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)),"");const prev=month(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-1,1)),"");
    const c=R.comparePeriods(ds,{...f,metric:"pat",fromA:prev.from,toA:prev.to,fromB:cur.from,toB:cur.to});
    return{...meta,blocks:[block("compare","Why changed (deterministic, compare_periods movers)",{data:c,message:`Change ${c.changeFormatted||c.change} (${c.changePercent??"—"}%). Mukhya karne: top movers below.`})]};}
 }
 return{...meta,blocks:[]};
}
module.exports={ask,intent,period,CHIPS};
