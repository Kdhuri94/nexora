const STORAGE_KEY = "ledgerflow-transactions-v1";
const seed = [
  {date:"2026-12-18",number:"RV-026",ledger:"Customer payment - ABC Ltd",type:"Receipt",amount:85000},
  {date:"2026-12-17",number:"PV-041",ledger:"Office rent - December",type:"Payment",amount:25000},
  {date:"2026-12-16",number:"RV-025",ledger:"Service income",type:"Receipt",amount:42000},
  {date:"2026-12-15",number:"PV-040",ledger:"Internet and utilities",type:"Payment",amount:4800}
];
let transactions = loadTransactions();
const money = n => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(n);
function loadTransactions(){try{const saved=localStorage.getItem(STORAGE_KEY);return saved?JSON.parse(saved):seed.slice()}catch{return seed.slice()}}
function save(){localStorage.setItem(STORAGE_KEY,JSON.stringify(transactions))}
function render(){
  const income=transactions.filter(t=>t.type==="Receipt").reduce((s,t)=>s+t.amount,0);
  const expense=transactions.filter(t=>t.type==="Payment").reduce((s,t)=>s+t.amount,0);
  document.querySelector("#incomeTotal").textContent=money(income);
  document.querySelector("#expenseTotal").textContent=money(expense);
  document.querySelector("#balanceTotal").textContent=money(income-expense);
  document.querySelector("#voucherCount").textContent=transactions.length;
  const query=document.querySelector("#searchInput").value.toLowerCase();
  const filtered=transactions.filter(t=>[t.number,t.ledger,t.type,t.date].some(v=>String(v).toLowerCase().includes(query))).sort((a,b)=>b.date.localeCompare(a.date));
  const body=document.querySelector("#transactionRows");
  body.innerHTML="";
  filtered.forEach(t=>{
    const tr=document.createElement("tr");
    const values=[t.date,t.number,t.ledger,t.type];
    values.forEach((v,i)=>{const td=document.createElement("td");if(i===3){const span=document.createElement("span");span.className=`type ${t.type.toLowerCase()}`;span.textContent=t.type;td.append(span)}else td.textContent=v;tr.append(td)});
    const amount=document.createElement("td");amount.className="right amount";amount.textContent=money(t.amount);tr.append(amount);body.append(tr);
  });
  document.querySelector("#emptyState").hidden=filtered.length!==0;
}
const dialog=document.querySelector("#voucherDialog");
document.querySelector("#newVoucherBtn").addEventListener("click",()=>{document.querySelector("#voucherDate").value=new Date().toISOString().slice(0,10);document.querySelector("#formError").textContent="";dialog.showModal()});
document.querySelector("#closeDialog").addEventListener("click",()=>dialog.close());
document.querySelector("#searchInput").addEventListener("input",render);
document.querySelector("#voucherForm").addEventListener("submit",e=>{
  e.preventDefault();
  const number=document.querySelector("#voucherNo").value.trim();
  const amount=Number(document.querySelector("#amount").value);
  const error=document.querySelector("#formError");
  if(transactions.some(t=>t.number.toLowerCase()===number.toLowerCase())){error.textContent="This voucher number already exists.";return}
  if(!Number.isFinite(amount)||amount<=0){error.textContent="Enter an amount greater than zero.";return}
  transactions.push({date:document.querySelector("#voucherDate").value,number,ledger:document.querySelector("#ledger").value.trim(),type:document.querySelector("#voucherType").value,amount});
  save();render();e.target.reset();dialog.close();
});
document.querySelector("#exportBtn").addEventListener("click",()=>{
  const header=["Date","Voucher Number","Ledger / Description","Type","Amount"];
  const rows=transactions.map(t=>[t.date,t.number,t.ledger,t.type,t.amount]);
  const csv=[header,...rows].map(row=>row.map(v=>`"${String(v).replaceAll('"','""')}"`).join(",")).join("\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8;"}));
  const a=document.createElement("a");a.href=url;a.download="ledgerflow-transactions.csv";a.click();URL.revokeObjectURL(url);
});
render();