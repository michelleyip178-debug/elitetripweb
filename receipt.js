// Standalone sales receipt document page, opened from the Invoices tab in
// dashboard.html (see the generateReceiptBtn handler in app.js) as
// receipt.html?ws=...&rcpt=ESR2026080001,... WORKSPACE, TBL, and
// COMPANY_LETTERHEAD come from workspace-config.js, loaded before this file.

const loginOverlay = document.getElementById('loginOverlay');
const loginBtn = document.getElementById('loginBtn');
const loginEmail = document.getElementById('loginEmail');
const loginPassword = document.getElementById('loginPassword');
const loginError = document.getElementById('loginError');
const preview = document.getElementById('invoicePreview');

loginBtn.addEventListener('click', async ()=>{
  const email = loginEmail.value.trim();
  const pass = loginPassword.value;
  if(!email||!pass){ loginError.textContent='Please enter email and password.'; return; }
  loginBtn.disabled = true;
  loginBtn.textContent = 'Loading…';
  loginError.textContent = '';
  const {error} = await sb.auth.signInWithPassword({email, password:pass});
  loginBtn.disabled = false;
  loginBtn.textContent = 'Sign In';
  if(error){ loginError.textContent = error.message; return; }
  init();
});
loginPassword.addEventListener('keydown', e=>{ if(e.key==='Enter') loginBtn.click(); });

document.getElementById('printBtn').addEventListener('click', ()=>window.print());

sb.auth.getSession().then(({data:{session}})=>{
  if(session){ init(); } else { loginOverlay.classList.remove('hidden'); }
});

// ---------- Formatting helpers (ported from app.js — pages here are self-contained) ----------
function fmtMoney(n){ n = Number(n)||0; return 'S$' + n.toLocaleString('en-SG', {minimumFractionDigits:2, maximumFractionDigits:2}); }
function toDMY(dateStr){
  if(!dateStr) return '';
  const [y,m,d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}
function extractRoute(text){
  if(!text) return '';
  return text.split('\n').filter(l=>!/^\s*(REQUESTOR|UID|COST CENTRE|DRIVER|PAX|TIME)\s*:/i.test(l)).join('\n').trim();
}
function extractPax(text){
  const m = (text||'').match(/^[ \t]*PAX[ \t]*:[ \t]*(.+)$/im);
  return m ? m[1].trim() : null;
}
function isHourlyJobType(jobType){ return /HOURLY|包车服务|每小时/i.test(jobType||''); }
// Additional-option Qty (MIDNIGHT SURCHARGE); older rows have none, so 1.
function optQty(o){ const q = Number(o.qty); return q > 0 ? q : 1; }
function escHtml(s){ return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

// Same line-item description logic as buildItemDescription() in app.js.
function buildItemDescription(job, drivers){
  // A credit card charge isn't a trip — just the fee label, no requestor/driver block.
  if((job.jobType||'').trim().toUpperCase() === 'CREDIT CARD CHARGES'){
    return extractRoute(job.details) || 'CREDIT CARD CHARGES (10%)';
  }
  const lines = [];
  if(WORKSPACE !== 'nonmaersk'){
    if(job.hostName) lines.push(`REQUESTOR: ${job.hostName}`);
    if(job.uid) lines.push(`UID: ${job.uid}`);
    if(job.costCentre) lines.push(`COST CENTRE: ${job.costCentre}`);
  }
  // Chinese-language jobs (Chinese Job Type) get Chinese labels, line by line.
  const zh = /[一-鿿]/.test(job.jobType||'');
  const L = zh ? {pax:'人数：', driver:'司机姓名：', time:'时间：'} : {pax:'PAX: ', driver:'DRIVER NAME: ', time:'TIME: '};
  const route = extractRoute(job.details);
  if(route) lines.push(route);
  const pax = extractPax(job.details);
  if(pax) lines.push(`${L.pax}${pax}`);
  if(job.driver){
    const d = (drivers||[]).find(x=>x.name===job.driver);
    const plate = job.vehicle && !d ? job.vehicle : (d?.plate || '');
    lines.push(`${L.driver}${job.driver}${plate?` (${plate})`:''}`);
  }
  if(job.startTime && isHourlyJobType(job.jobType)){
    const s = job.startTime.replace(':','');
    const e = job.endTime ? job.endTime.replace(':','') : '';
    lines.push(`${L.time}${s}${e?` - ${e}`:''}`);
  }
  return lines.join('\n');
}

// ---------- Load + render ----------
async function init(){
  loginOverlay.classList.add('hidden');
  const receiptNumbers = [...new Set((new URLSearchParams(location.search).get('rcpt')||'').split(',').map(s=>s.trim()).filter(Boolean))];
  if(!receiptNumbers.length){
    preview.innerHTML = '<div class="invoice-empty">No sales receipt numbers given. Go back to the Invoices tab and select at least one paid invoice.</div>';
    return;
  }

  const [jobsRes, clientsRes, driversRes] = await Promise.all([
    sb.from(TBL.jobs).select('*').in('salesReceipt', receiptNumbers),
    sb.from(TBL.clients).select('*'),
    sb.from(TBL.drivers).select('*'),
  ]);
  if(jobsRes.error || clientsRes.error || driversRes.error){
    preview.innerHTML = `<div class="invoice-empty">Failed to load sales receipt data: ${escHtml((jobsRes.error||clientsRes.error||driversRes.error).message)}</div>`;
    return;
  }
  const jobs = jobsRes.data;
  const clients = clientsRes.data;
  const drivers = driversRes.data;
  if(!jobs.length){
    preview.innerHTML = '<div class="invoice-empty">No job records found for the selected sales receipt number(s).</div>';
    return;
  }

  const jobIds = jobs.map(j=>j.id);
  const optionsRes = await sb.from(TBL.job_options).select('*').in('job_id', jobIds);
  const jobOptions = optionsRes.error ? [] : optionsRes.data;
  const optionsByJob = jobId => jobOptions.filter(o=>o.job_id===jobId);

  // "NA"/blank means an individual client with no company — bill them by name.
  const isRealCompany = c => !!(c||'').trim() && !/^(NA|N\/A)$/i.test((c||'').trim());
  function findBillingClient(company, hostName){
    if(!isRealCompany(company)){
      const h = (hostName||'').trim().toUpperCase();
      if(!h) return null;
      return clients.find(c=>(c.hostName||'').trim().toUpperCase()===h) || null;
    }
    const norm = company.trim().toUpperCase();
    const matches = clients.filter(c=>(c.company||'').trim().toUpperCase()===norm);
    return matches.find(c=>c.billingAddress) || matches[0] || null;
  }

  preview.innerHTML = receiptNumbers.map(rcpt=>{
    const rcptJobs = jobs.filter(j=>j.salesReceipt===rcpt).sort((a,b)=> (a.date||'').localeCompare(b.date||'') || (a.id-b.id));
    if(!rcptJobs.length) return `<div class="invoice-doc"><div class="invoice-empty">No records found for sales receipt ${escHtml(rcpt)}.</div></div>`;

    const company = rcptJobs[0].company || '';
    const hostName = rcptJobs[0].hostName || '';
    const client = findBillingClient(company, hostName);
    const dates = rcptJobs.map(j=>j.date).filter(Boolean);
    const rcptDate = dates.length ? dates.reduce((a,b)=>a>b?a:b) : '';

    let subtotal = 0;
    let creditCardTotal = 0;
    const rows = rcptJobs.map(j=>{
      const cost = (Number(j.qty)||0) * (Number(j.unitCost)||0);
      subtotal += cost;
      const addonRows = optionsByJob(j.id).filter(o=>(o.optionType||'').toUpperCase()!=='CREDIT CARD CHARGES').map(o=>{
        subtotal += Number(o.amount)||0;
        return `<tr><td></td><td>${escHtml(o.optionType||'')}</td><td>${escHtml(o.note||'')}</td><td class="num">${optQty(o)}</td><td class="num">${(Number(o.amount||0)/optQty(o)).toFixed(2)}</td><td class="num">${Number(o.amount||0).toFixed(2)}</td></tr>`;
      }).join('');
      // Credit card charges apply to the whole booking, not per job/driver —
      // pulled out here and combined into one line below instead of repeating.
      optionsByJob(j.id).filter(o=>(o.optionType||'').toUpperCase()==='CREDIT CARD CHARGES').forEach(o=>{
        subtotal += Number(o.amount)||0;
        creditCardTotal += Number(o.amount)||0;
      });
      return `<tr>
        <td>${j.date ? toDMY(j.date) : ''}</td>
        <td>${escHtml(j.jobType||'')}</td>
        <td>${escHtml(buildItemDescription(j, drivers))}</td>
        <td class="num">${j.qty ?? ''}</td>
        <td class="num">${Number(j.unitCost||0).toFixed(2)}</td>
        <td class="num">${Number(cost).toFixed(2)}</td>
      </tr>${addonRows}`;
    }).join('') + (creditCardTotal > 0 ? `<tr><td></td><td>CREDIT CARD CHARGES</td><td>CREDIT CARD CHARGES (10%)</td><td class="num">1</td><td class="num">${creditCardTotal.toFixed(2)}</td><td class="num">${creditCardTotal.toFixed(2)}</td></tr>` : '');

    // Host name first, then the company; skip the company if it just repeats the host name.
    const billToLines = [hostName];
    if(isRealCompany(company) && company.trim().toUpperCase() !== hostName.trim().toUpperCase()) billToLines.push(company);
    if(client?.billingAddress) billToLines.push(client.billingAddress);
    if(client?.uen) billToLines.push(`UEN: ${client.uen}`);

    const letterheadLines = [
      ...(COMPANY_LETTERHEAD.addressLines||[]),
      [COMPANY_LETTERHEAD.phone, COMPANY_LETTERHEAD.email].filter(Boolean).join(' | '),
      COMPANY_LETTERHEAD.website,
      COMPANY_LETTERHEAD.regNo ? `Registration No. ${COMPANY_LETTERHEAD.regNo}` : '',
    ].filter(Boolean);

    return `
    <div class="invoice-doc">
      <div class="invoice-head">
        <div class="invoice-letterhead">
          <div class="name">${escHtml(COMPANY_LETTERHEAD.name)}</div>
          <div class="invoice-from">${escHtml(letterheadLines.join('\n'))}</div>
        </div>
        <img class="invoice-logo" src="${COMPANY_LETTERHEAD.logoUrl||''}" alt="" onerror="this.style.display='none'">
      </div>
      <h1 class="invoice-title">SALES RECEIPT</h1>
      <div class="invoice-billmeta">
        <div class="invoice-billto">
          <div class="label">Bill To</div>
          <div>${escHtml(billToLines.filter(Boolean).join('\n'))}</div>
        </div>
        <div class="invoice-meta">
          <table>
            <tr><td class="mlabel">SALES</td><td class="mval">${escHtml(rcpt)}</td></tr>
            <tr><td class="mlabel">DATE</td><td class="mval">${escHtml(rcptDate ? toDMY(rcptDate) : '')}</td></tr>
          </table>
        </div>
      </div>
      <table>
        <thead><tr><th>Date</th><th>Service</th><th>Description</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="invoice-footer">
        <div class="thanks">This is a computer-generated sales receipt. No signature is needed.</div>
        <div class="invoice-balance"><span class="label">Total</span>${fmtMoney(subtotal)}</div>
      </div>
      <div class="invoice-footer" style="border-top:none;margin-top:4px;padding-top:0;">
        <div></div>
        <div class="invoice-balance"><span class="label">Balance Due</span>${fmtMoney(0)}</div>
      </div>
    </div>`;
  }).join('');
}
