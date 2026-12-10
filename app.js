window.APP_LOADED=1;
// ================================================================
// ERROR OVERLAY — catches uncaught errors and unhandled rejections
// ================================================================
(function(){
  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
  function showErr(msg,src,line,col,err){
    if(document.getElementById('_err-overlay'))return;
    var where=src?src.replace(location.origin,'')+(line?':'+line:'')+(col?':'+col:''):'';
    var stack=err&&err.stack?err.stack:'';
    var d=document.createElement('div');
    d.id='_err-overlay';
    d.style.cssText='position:fixed;inset:0;background:rgba(20,0,0,0.97);color:#ff6b6b;font-family:"IBM Plex Mono",monospace;font-size:13px;padding:2rem;overflow:auto;z-index:999999;box-sizing:border-box';
    d.innerHTML=
      '<div style="max-width:800px;margin:0 auto">'
      +'<div style="font-size:1.1rem;font-weight:700;color:#ff4444;margin-bottom:0.75rem">&#9888; JavaScript Error</div>'
      +'<div style="font-size:0.95rem;color:#ffaaaa;margin-bottom:0.5rem">'+esc(msg)+'</div>'
      +(where?'<div style="font-size:0.8rem;color:#ff8888;margin-bottom:1rem">'+esc(where)+'</div>':'')
      +(stack?'<pre style="font-size:0.75rem;color:#cc6666;white-space:pre-wrap;word-break:break-all;margin:0 0 1.5rem">'+esc(stack)+'</pre>':'')
      +'<button onclick="document.getElementById(\'_err-overlay\').remove()" style="padding:0.35rem 1rem;background:#2a0000;color:#ccc;border:1px solid #663333;border-radius:4px;cursor:pointer;font-size:0.8rem">Dismiss</button>'
      +'</div>';
    if(document.body)document.body.appendChild(d);
    else document.addEventListener('DOMContentLoaded',function(){document.body.appendChild(d);});
  }
  window.onerror=function(msg,src,line,col,err){showErr(msg,src,line,col,err);};
  window.addEventListener('unhandledrejection',function(ev){
    var r=ev.reason;
    showErr(r instanceof Error?'Unhandled Promise Rejection: '+r.message:'Unhandled Promise Rejection: '+String(r),'',null,null,r instanceof Error?r:null);
  });
})();
// ================================================================
// API CALL TRACKER — wraps fetch to log every Worker request to localStorage
// ================================================================
(function(){
  var _fetch = window.fetch;
  window.fetch = function(url, opts) {
    if (typeof url === 'string' && url.indexOf('mbb-enquiry-proxy') !== -1) {
      try {
        var log = JSON.parse(localStorage.getItem('mbb_api_log') || '[]');
        var path = url.replace(/^https?:\/\/[^\/]+/, '').split('?')[0] || '/';
        log.push([Date.now(), path]);
        if (log.length > 20000) log = log.slice(log.length - 20000);
        localStorage.setItem('mbb_api_log', JSON.stringify(log));
      } catch(ex) {}
    }
    return _fetch.apply(this, arguments);
  };
})();
// ================================================================
// CONFIG
// ================================================================
var APP_VERSION = 'v1.8.0  ·  2026-10-26';
var WORKER_URL = 'https://mbb-enquiry-proxy-v2.paul-winick.workers.dev';
var F = {
  SR_NO:        'SR. No.',
  DATE:         'Enquiry Date',
  PROJECT:      'Name of Project',
  CONTRACTOR:   'Contractor',
  MAIN_CONT:    'Main Contractor',
  CLIENT:       'Client',
  RTU:          'RTU Substations',
  STATUS:       'Status',
  PROPOSAL:     'Proposal Submitted On',
  QUOTATION:    'Quotation',
  TECH_PROP:    'Technical Proposal',
  LPO_CLIENT:   'LPO (Client)',
  LPO_SUPPLIER: 'LPO (MBB to Supplier)',
  LAST_UPDATE:  'Last_Update',
  DEADLINE:     'Deadline',
  ACTIVE:       'Active',
  DOCS:         'Docs',
  AWARDED_TO:    'Awarded To',
  AWARDED_PRICE: 'Awarded Price',
  LOSS_REASON:   'Loss Reason',
  NEXT_STEPS:    'Next Steps',
  FAT_DATE:       'FAT Date',
  FAT_COMPLETED:  'FAT Completed',
  TECH_PROP_DATE: 'Technical Proposal Date',
  TECH_PROP_URL:  'Technical Proposal URL',
  TAQA_USER:      'TAQA Username',
  TAQA_PASS:      'TAQA Password'
};
// ================================================================

var HEADERS = {'Content-Type':'application/json'};
function getHeaders(){ return {'Content-Type':'application/json','X-App-Password':appPassword}; }
var allRecords = [], items = [], filtered = [];
var allQuoteHeaders = [];   // quote records (no line items) — loaded at startup
var quotesByOpp    = {};    // keyed by opp ID: [{status,date}]
var poReceivedByOpp = {};   // keyed by opp ID: [{number,date}]
var poSentByOpp     = {};   // keyed by opp ID: [{number,date}]
var currentStatus = 'ALL';
var currentException = '';
var currentPage = 1;
var PER_PAGE = 15;
var editingId = null;
var pendingDeleteId = null;
var showLost = false;
var showCancelled = false;
var dateFrom = null;
var dateTo = null;
var sortField = 'sr_no';
var sortDir = 'desc';
var appPassword  = sessionStorage.getItem('mbb_pwd') || null;
var currentUser  = JSON.parse(sessionStorage.getItem('mbb_user') || 'null');
if(currentUser && currentUser.role) currentUser.role = currentUser.role.toLowerCase();
var userRole     = currentUser ? currentUser.role : null;
var userName     = currentUser ? currentUser.name : '';
// Role permissions: keyed by screen key, values have {id, engineer, viewer, finance}
var rolePermissions = JSON.parse(sessionStorage.getItem('mbb_perms') || 'null');

function canAccess(screen) {
  if(userRole === 'admin') return true;
  if(!rolePermissions) return false;
  var p = rolePermissions[screen];
  if(!p) return false;
  return p[userRole] === true;
}

async function loadPermissions() {
  try {
    var res  = await fetch(WORKER_URL+'/role-permissions?pageSize=100', {headers:getHeaders()});
    var data = await res.json();
    rolePermissions = {};
    (data.records||[]).forEach(function(r){
      var key = r.fields['Screen'];
      if(!key) return;
      rolePermissions[key] = {
        id: r.id,
        label: r.fields['Label']||key,
        section: r.fields['Section']||'',
        engineer: r.fields['Engineer']===true,
        viewer:   r.fields['Viewer']===true,
        finance:  r.fields['Finance']===true,
      };
    });
    sessionStorage.setItem('mbb_perms', JSON.stringify(rolePermissions));
  } catch(ex) { /* keep existing permissions if fetch fails */ }
}

var IC_PENCIL = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M11.013 1.427a1.75 1.75 0 012.474 2.474L4.92 12.47l-3.795.505.505-3.794 8.383-8.754zM13 3.5L12 2.5 3 11.5l-.25 1.75 1.75-.25L13 3.5z" fill="currentColor"/></svg>';
var IC_SAVE   = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M13.78 4.22a.75.75 0 010 1.06l-7.25 7.25a.75.75 0 01-1.06 0L2.22 9.28a.75.75 0 011.06-1.06L6 10.94l6.72-6.72a.75.75 0 011.06 0z" fill="currentColor"/></svg>';
var IC_CANCEL = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.72 3.72a.75.75 0 011.06 0L8 6.94l3.22-3.22a.75.75 0 111.06 1.06L9.06 8l3.22 3.22a.75.75 0 11-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 01-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 010-1.06z" fill="currentColor"/></svg>';
var IC_TRASH  = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M6.5 1h3a.5.5 0 010 1h-3a.5.5 0 010-1zM2 4.5A.5.5 0 012.5 4h11a.5.5 0 010 1H13l-.8 8.02A2 2 0 0110.21 15H5.79a2 2 0 01-1.99-1.98L3 5H2.5A.5.5 0 012 4.5z" fill="currentColor"/></svg>';
var IC_COPY   = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 010 1.5h-1.5a.25.25 0 00-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 00.25-.25v-1.5a.75.75 0 011.5 0v1.5A1.75 1.75 0 019.25 16h-7.5A1.75 1.75 0 010 14.25v-7.5z" fill="currentColor"/><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0114.25 11h-7.5A1.75 1.75 0 015 9.25v-7.5zm1.75-.25a.25.25 0 00-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 00.25-.25v-7.5a.25.25 0 00-.25-.25h-7.5z" fill="currentColor"/></svg>';
var IC_DOCS   = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2 2.5A2.5 2.5 0 014.5 0h7A2.5 2.5 0 0114 2.5v11a2.5 2.5 0 01-2.5 2.5h-7A2.5 2.5 0 012 13.5V2.5zm2.5-1A1.5 1.5 0 003 2.5v11A1.5 1.5 0 004.5 15h7a1.5 1.5 0 001.5-1.5v-11A1.5 1.5 0 0011.5 1.5h-7zM4.75 8a.75.75 0 01.75-.75h5a.75.75 0 010 1.5h-5A.75.75 0 014.75 8zm0 2.5a.75.75 0 01.75-.75h5a.75.75 0 010 1.5h-5a.75.75 0 01-.75-.75zM5.5 4a.75.75 0 000 1.5h2a.75.75 0 000-1.5h-2z" fill="currentColor"/></svg>';

// ── Helpers ──────────────────────────────────────────────────────
function s(v) { return (v === null || v === undefined) ? '' : String(v).trim(); }
function e(v) { return String(v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function normStatus(v) { if(!v) return ''; if(v.indexOf('Under Process')!==-1||v==='Pipeline'||v==='PIPELINE') return 'PIPELINE'; return v; }

function parseDMY(str) {
  if(!str) return null;
  var p = str.trim().split('.');
  if(p.length!==3) return null;
  var d=parseInt(p[0]),mo=parseInt(p[1]),y=parseInt(p[2]);
  if(!d||!mo||!y||y<2000) return null;
  return new Date(y,mo-1,d);
}
function parseISO(str) {
  if(!str) return null;
  var d=new Date(str+'T00:00:00');
  return isNaN(d.getTime())?null:d;
}
function parseDateStr(str) {
  if(!str) return null;
  if(/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    var p=str.split('-');
    return new Date(parseInt(p[0]),parseInt(p[1])-1,parseInt(p[2]));
  }
  return parseISO(str);
}
function fmtDeadline(str) {
  var d=parseDateStr(str);
  if(!d||isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});
}
function businessDaysUntil(str) {
  if(!str) return null;
  var target=parseDateStr(str);
  if(!target||isNaN(target.getTime())) return null;
  var today=new Date(); today.setHours(0,0,0,0); target.setHours(0,0,0,0);
  if(target<today) return -1;
  if(target.getTime()===today.getTime()) return 0;
  var count=0,cur=new Date(today);
  while(cur<target){cur.setDate(cur.getDate()+1);var d=cur.getDay();if(d!==0&&d!==6)count++;}
  return count;
}
function renderDeadline(deadline) {
  if(!deadline) return '';
  var lbl=fmtDeadline(deadline);
  if(!lbl) return '';
  var bd=businessDaysUntil(deadline);
  if(bd===-1) return '<span class="dl-overdue">&#9888; '+lbl+' (overdue)</span>';
  if(bd!==null) return '<span class="dl-soon">&#9200; '+lbl+'</span>';
  return '<span class="dl-normal">'+lbl+'</span>';
}

var _SUN='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
var _MOON='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
function applyTheme(dark){
  document.documentElement.classList.toggle('dark',dark);
  var btn=document.getElementById('theme-toggle');
  if(btn){btn.innerHTML=dark?_SUN:_MOON;btn.title=dark?'Switch to light mode':'Switch to dark mode';}
}
function toggleTheme(){
  var dark=!document.documentElement.classList.contains('dark');
  localStorage.setItem('mbb_theme',dark?'dark':'light');
  applyTheme(dark);
}
var ZOOM_MIN=0.75,ZOOM_MAX=1.30,ZOOM_STEP=0.05;
function applyZoom(z){
  z=Math.min(ZOOM_MAX,Math.max(ZOOM_MIN,z));
  document.body.style.zoom=z;
  localStorage.setItem('mbb_zoom',z);
  var ctrl=document.getElementById('font-size-ctrl');
  if(ctrl){
    ctrl.querySelector('.fs-minus').disabled=(z<=ZOOM_MIN);
    ctrl.querySelector('.fs-plus').disabled=(z>=ZOOM_MAX);
    ctrl.querySelector('.fs-label').textContent=Math.round(z*100)+'%';
  }
}
function changeFontSize(delta){applyZoom(+(parseFloat(document.body.style.zoom||1)+delta).toFixed(2));}
function setSave(state) {
  var ind=document.getElementById('save-ind');
  var txt=document.getElementById('save-txt');
  ind.className='save-ind'+(state==='ready'||state==='saved'?' saved':state==='saving'?' saving':state==='err'?' err':'');
  var msgs={loading:'loading\u2026',saving:'saving\u2026',saved:'saved \u2714',err:'save failed',ready:'connected \u2714'};
  txt.textContent=msgs[state]||state;
}
async function updateRowCount() {
  var tables = [
    {n:'Enquiry',     u:WORKER_URL+'?pageSize=100'},
    {n:'Quotes',      u:WORKER_URL+'/quotes?pageSize=100'},
    {n:'Invoices',    u:WORKER_URL+'/invoices?pageSize=100'},
    {n:'Activity',    u:WORKER_URL+'/activity?pageSize=100'},
    {n:'Bidders',     u:WORKER_URL+'/bidders?pageSize=100'},
    {n:'Suppliers',   u:WORKER_URL+'/suppliers?pageSize=100'},
    {n:'Contractors', u:WORKER_URL+'/contractors?pageSize=100'},
    {n:'Renewals',    u:WORKER_URL+'/renewals?pageSize=100'},
    {n:'Employees',   u:WORKER_URL+'/employees?pageSize=100'},
    {n:'Docs',        u:WORKER_URL+'/company-docs?pageSize=100'},
    {n:'Petty Cash',  u:WORKER_URL+'/petty-cash?pageSize=100'},
    {n:'QA',          u:WORKER_URL+'/quality-objectives?pageSize=100'},
  ];
  async function countTable(url) {
    var total=0, offset=null;
    do {
      var fetchUrl = offset ? url+'&offset='+offset : url;
      var d = await fetch(fetchUrl,{headers:getHeaders()}).then(function(r){return r.json();}).catch(function(){return {};});
      total += (d.records||[]).length;
      offset = d.offset || null;
    } while(offset);
    return total;
  }
  var results=[]; var breakdown=[];
  for(var i=0;i<tables.length;i++){
    var n = await countTable(tables[i].u).catch(function(){return 0;});
    results.push(n); breakdown.push(tables[i].n+': '+n);
  }
  var total=results.reduce(function(a,b){return a+b;},0);
  var color=total>=900?'var(--red)':total>=750?'var(--amber)':'var(--txt3)';
  var html='<span style="color:'+color+';cursor:help">'+total+'/1k rows</span>';
  ['row-count-badge','row-count-home'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.innerHTML=html;
  });
}

function toggleNavMenu() {
  event.stopPropagation();
  var btn = event.currentTarget || event.target;
  var wrap = btn.closest ? (btn.closest('.app-nav-wrap') || btn.closest('#app-nav-menu')) : null;
  var d = wrap ? (wrap.querySelector('.nav-dropdown-shared') || wrap.querySelector('[id^=nav-dropdown]')) : null;
  if(!d) return;
  var isOpen = d.style.display !== 'none';
  closeNavMenu();
  if(!isOpen) d.style.display = 'block';
}
function closeNavMenu() {
  document.querySelectorAll('.nav-dropdown-shared,[id^=nav-dropdown]').forEach(function(x){x.style.display='none';});
}

// Close nav on outside click (single listener)
document.addEventListener('click',function(e){if(!e.target.closest('.app-nav-wrap')&&!e.target.closest('#app-nav-menu'))closeNavMenu();});
function setProgress(pct, msg) {
  var bar = document.getElementById('lc-bar');
  var txt = document.getElementById('lc-txt');
  if(bar) bar.style.width = Math.min(pct,100)+'%';
  if(txt) txt.textContent = msg || '';
}

async function attemptLogin() {
  var username = document.getElementById('login-user').value.trim();
  var pwd      = document.getElementById('login-pwd').value.trim();
  var errEl    = document.getElementById('login-error');
  var btn      = document.querySelector('.lbtn');
  errEl.textContent = '';
  if(!username){ errEl.textContent='Please enter your username.'; return; }
  if(!pwd)     { errEl.textContent='Please enter your password.';  return; }

  btn.textContent = 'Signing in…'; btn.disabled = true;
  try {
    // Validate by hitting the Worker with username + password
    var res  = await fetch(WORKER_URL+'/auth', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({username: username, password: pwd})
    });
    var data = await res.json();
    if(!res.ok || !data.role) {
      errEl.textContent = data.error || 'Invalid username or password.';
      btn.textContent = 'Sign in'; btn.disabled = false;
      return;
    }
    // Remember me
    var rememberEl = document.getElementById('login-remember');
    if(rememberEl && rememberEl.checked) {
      localStorage.setItem('mbb_remember_user', username);
      localStorage.setItem('mbb_remember_pwd',  pwd);
    } else {
      localStorage.removeItem('mbb_remember_user');
      localStorage.removeItem('mbb_remember_pwd');
    }
    // Success
    appPassword = pwd;
    currentUser = {name: data.name, role: (data.role||'').toLowerCase(), username: username};
    userRole    = currentUser.role;
    userName    = data.name;
    sessionStorage.setItem('mbb_pwd',  pwd);
    sessionStorage.setItem('mbb_user', JSON.stringify(currentUser));
    HEADERS['X-App-Password'] = pwd;
    await loadPermissions();
    document.getElementById('login-screen').style.display='none';
    applyRoleRestrictions();
    updateAllUserLabels();
    if(data.role === 'admin') {
      showLoadingOverlay('Welcome back, '+data.name+'…');
    } else {
      showHome();
    }
  } catch(err) {
    errEl.textContent = 'Connection error. Please try again.';
  }
  btn.textContent = 'Sign in'; btn.disabled = false;
}

function toast(msg, type) {
  var t = document.getElementById('toast-el');
  if(!t){
    t = document.createElement('div');
    t.id = 'toast-el';
    t.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);padding:10px 20px;border-radius:8px;font-size:13px;font-weight:500;z-index:9999;pointer-events:none;transition:opacity .3s;white-space:nowrap';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.background = type==='err' ? '#f85149' : type==='ok' ? '#3fb950' : 'var(--amber)';
  t.style.color = '#fff';
  t.style.opacity = '1';
  clearTimeout(t._to);
  t._to = setTimeout(function(){ t.style.opacity='0'; }, 2800);
}

// appConfirm — Promise-based confirm dialog
// opts: { icon, title, body, confirmLabel, confirmStyle, cancelLabel }
function appConfirm(opts) {
  return new Promise(function(resolve) {
    var o=opts||{};
    var el=document.getElementById('_app-modal');
    if(!el){
      el=document.createElement('div');
      el.id='_app-modal';
      el.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:8000;display:flex;align-items:center;justify-content:center;padding:16px';
      document.body.appendChild(el);
    }
    var confirmStyle=o.confirmStyle||'background:var(--amber);color:#fff;border:none';
    el.innerHTML=
      '<div style="background:var(--bg);border:1px solid var(--bdr2);border-radius:10px;padding:28px 28px 22px;max-width:420px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.18)">'+
        (o.icon?'<div style="font-size:32px;margin-bottom:14px;line-height:1">'+o.icon+'</div>':'')+
        '<div style="font-size:15px;font-weight:700;color:var(--txt);margin-bottom:8px">'+e(o.title||'Confirm')+'</div>'+
        '<div style="font-size:13px;color:var(--txt2);line-height:1.6;margin-bottom:22px">'+o.body+'</div>'+
        '<div style="display:flex;justify-content:flex-end;gap:8px">'+
          '<button id="_modal-cancel" class="btn-cancel" style="padding:8px 16px">'+e(o.cancelLabel||'Cancel')+'</button>'+
          '<button id="_modal-confirm" style="padding:8px 18px;border-radius:var(--r);font-size:13px;font-weight:600;cursor:pointer;font-family:\'IBM Plex Sans\',sans-serif;'+confirmStyle+'">'+e(o.confirmLabel||'Confirm')+'</button>'+
        '</div>'+
      '</div>';
    el.style.display='flex';
    function close(val){ el.style.display='none'; el.innerHTML=''; resolve(val); }
    document.getElementById('_modal-cancel').onclick=function(){ close(false); };
    document.getElementById('_modal-confirm').onclick=function(){ close(true); };
    el.onclick=function(ev){ if(ev.target===el) close(false); };
  });
}

function showError(html) {
  var b = document.getElementById('err-banner');
  if(!b) return;
  b.innerHTML = html;
  b.style.display = html ? 'block' : 'none';
}
function hideError() { showError(''); }

function applyRoleRestrictions() {
  var isAdmin   = (userRole === 'admin');
  var isViewer  = userRole === 'viewer';
  var isEngineer= userRole === 'engineer';
  var isFinance = userRole === 'finance';
  var style = document.getElementById('role-restrictions-style');
  if(!style){ style = document.createElement('style'); style.id='role-restrictions-style'; document.head.appendChild(style); }
  var rules = [];

  // Diagnostics nav buttons
  ['diag-nav-btn','diag-nav-btn2'].forEach(function(id){var el=document.getElementById(id);if(el)el.style.display=canAccess('diagnostics')?'':'none';});
  // Dynamically hide/show nav items based on permissions
  var navFnMap = {
    'showOpportunities':'opportunities','showVendors':'vendors','showDashboard':'dashboard',
    'showContractors':'contractors','showSuppliers':'suppliers','showQualityObjectives':'quality',
    'showEmployees':'employees','showRenewals':'renewals','showCompanyDocs':'company-docs',
    'showPettyCash':'petty-cash','showPasswords':'passwords','showEmployeeLeave':'employee-leave',
    'showLeaveRequests':'leave-requests','showDiagnostics':'diagnostics','showAdmin':'admin',
    'showKnowledge':'knowledge',
    'showExpenseClaims':'expense-claims',
    'showExperiences':'experiences',
    'showProjects':'projects',
  };
  document.querySelectorAll('.nav-drop-item, .nav-admin-only').forEach(function(el){
    var oc = el.getAttribute('onclick')||'';
    var fn = Object.keys(navFnMap).find(function(f){ return oc.indexOf(f) !== -1; });
    if(fn) el.style.display = canAccess(navFnMap[fn]) ? '' : 'none';
  });
  // Hide section headers whose nav items are all hidden; also hide their preceding separator
  document.querySelectorAll('#nav-dropdown, .nav-dropdown-shared').forEach(function(dd){
    var ch=Array.from(dd.children);
    for(var i=0;i<ch.length;i++){
      var el=ch[i],s=el.getAttribute('style')||'';
      if(s.indexOf('text-transform')!==-1&&!el.getAttribute('onclick')){
        var vis=false;
        for(var j=i+1;j<ch.length;j++){
          var nx=ch[j],ns=nx.getAttribute('style')||'';
          if(ns.indexOf('text-transform')!==-1&&!nx.getAttribute('onclick'))break;
          if(ns.indexOf('height:1px')!==-1)break;
          if(nx.classList.contains('nav-drop-item')&&nx.style.display!=='none'){vis=true;break;}
        }
        el.style.display=vis?'':'none';
      }
    }
    var prev=null;
    ch.forEach(function(el){
      var s=el.getAttribute('style')||'';
      var isHdr=s.indexOf('text-transform')!==-1&&!el.getAttribute('onclick');
      var isSep=s.indexOf('height:1px')!==-1&&!el.classList.contains('nav-drop-item');
      if(isSep)el.style.display='';
      if(isHdr&&el.style.display==='none'&&prev&&prev.isSep)prev.el.style.display='none';
      prev={el:el,isSep:isSep};
    });
  });

  // Home screen tiles: show/hide based on permissions (match by onclick)
  document.querySelectorAll('.hs-tile').forEach(function(el){
    var oc = el.getAttribute('onclick')||'';
    var fn = Object.keys(navFnMap).find(function(f){ return oc.indexOf(f) !== -1; });
    if(fn) el.style.display = canAccess(navFnMap[fn]) ? '' : 'none';
  });
  // Hide group containers whose tiles are all hidden; recalc tile-row columns
  document.querySelectorAll('.hs-group').forEach(function(group){
    var tiles = group.querySelectorAll('.hs-tile');
    var count = 0;
    tiles.forEach(function(t){ if(t.style.display !== 'none') count++; });
    group.style.display = count ? '' : 'none';
    if(count) {
      var row = group.querySelector('.hs-row');
      if(row) row.style.gridTemplateColumns = count === 1 ? '220px' : 'repeat('+count+',minmax(120px,1fr))';
    }
  });
  if(!canAccess('employees') && !canAccess('employee-leave') && userRole !== 'finance') {
    rules.push('#upcoming-group{display:none!important}');
    rules.push('#passport-alert-group{display:none!important}');
    rules.push('#hs-quality-people{display:none!important}');
  }

  // Viewer: hide edit/write controls globally
  if(isViewer) {
    rules = rules.concat([
      '.btn-pri:not(.viewer-ok){display:none!important}',
      '.icon-btn.edit{display:none!important}',
      '.icon-btn.del{display:none!important}',
      'button[onclick*="showModal"]{display:none!important}',
      'button[onclick*="showContractorModal"]{display:none!important}',
      'button[onclick*="showSupplierModal"]{display:none!important}',
      'button[onclick*="showVendorModal"]{display:none!important}',
    ]);
  }
  // Non-admin and non-finance: hide commercial tabs
  if(!isAdmin && userRole !== 'finance') {
    rules.push('.modal-tab[data-tab="tab-quotes"]{display:none!important}');
    rules.push('#tab-quotes{display:none!important}');
    rules.push('.modal-tab[data-tab="tab-po-received"]{display:none!important}');
    rules.push('#tab-po-received{display:none!important}');
    rules.push('.modal-tab[data-tab="tab-po-sent"]{display:none!important}');
    rules.push('#tab-po-sent{display:none!important}');
    rules.push('.modal-tab[data-tab="tab-inv-received"]{display:none!important}');
    rules.push('#tab-inv-received{display:none!important}');
    rules.push('.modal-tab[data-tab="tab-invoices"]{display:none!important}');
    rules.push('#tab-invoices{display:none!important}');
    rules.push('#commercial-flow-group{display:none!important}');
  }
  style.textContent = rules.join('\n');
}

// Auto-login handled in DOMContentLoaded below (after all globals are initialised)

// ── Load ─────────────────────────────────────────────────────────
async function loadAll() {
  setProgress(10,'Connecting\u2026');
  var loadTimeout=setTimeout(function(){
    document.getElementById('loading').style.display='none';
    document.getElementById('app').style.display='flex';
    showError('<b>Connection timed out.</b> <a href="#" onclick="sessionStorage.clear();location.reload();return false;" style="color:var(--red)">Clear session &amp; reload</a>');
  },20000);
  try {
    var records=[],offset=null,page=0;
    do {
      page++;
      if(page>20) break;
      setProgress(Math.min(10+page*30,85),'Loading records\u2026');
      var url=WORKER_URL+'?pageSize=100'+(offset?'&offset='+encodeURIComponent(offset):'');
      var ctrl=new AbortController();
      var timer=setTimeout(function(){ctrl.abort();},15000);
      var res;
      try{res=await fetch(url,{headers:getHeaders(),signal:ctrl.signal});}finally{clearTimeout(timer);}
      if(!res.ok){var er=await res.json().catch(function(){return{};});throw new Error((er.error&&er.error.message)||'HTTP '+res.status);}
      var data=await res.json();
      records=records.concat(data.records||[]);
      offset=data.offset||null;
    } while(offset);
    clearTimeout(loadTimeout);
    allRecords=records;
    parseItems();
    setProgress(100,'Done!');
    await new Promise(function(r){setTimeout(r,200);});
    document.getElementById('loading').style.display='none';
    document.getElementById('app').style.display='flex';
    renderKPIs(); applyFilters(); setSave('ready');
    updateRowCount();
    toast(items.length+' enquiries loaded','ok');
    loadAllQuotes();
  } catch(err) {
    clearTimeout(loadTimeout);
    document.getElementById('loading').style.display='none';
    document.getElementById('app').style.display='flex';
    showError('<b>Failed to load:</b> '+err.message);
    setSave('err');
  }
}

async function loadAllQuotes() {
  try {
    var recs=[], offset=null;
    do {
      var url=WORKER_URL+'/quotes?pageSize=100'+(offset?'&offset='+offset:'');
      var res=await fetch(url,{headers:getHeaders()});
      if(!res.ok) return;
      var data=await res.json();
      recs=recs.concat(data.records||[]);
      offset=data.offset||null;
    } while(offset);
    allQuoteHeaders=recs;
    quotesByOpp={};
    recs.forEach(function(q){
      (q.fields['Opportunity']||[]).forEach(function(oid){
        if(!quotesByOpp[oid]) quotesByOpp[oid]=[];
        quotesByOpp[oid].push({status:q.fields['Status']||'', date:q.fields['Date Submitted']||''});
      });
    });
    // Load PO received and PO sent in parallel
    var [porRes,posRes]=await Promise.all([
      fetch(WORKER_URL+'/po-received?pageSize=200',{headers:getHeaders()}),
      fetch(WORKER_URL+'/po-sent?pageSize=200',{headers:getHeaders()}),
    ]);
    if(porRes.ok){
      var porData=await porRes.json();
      poReceivedByOpp={};
      (porData.records||[]).forEach(function(p){
        (p.fields['Opportunity']||[]).forEach(function(oid){
          if(!poReceivedByOpp[oid]) poReceivedByOpp[oid]=[];
          poReceivedByOpp[oid].push({number:p.fields['PO Number']||'', date:p.fields['Date']||''});
        });
      });
    }
    if(posRes.ok){
      var posData=await posRes.json();
      poSentByOpp={};
      (posData.records||[]).forEach(function(p){
        (p.fields['Opportunity']||[]).forEach(function(oid){
          if(!poSentByOpp[oid]) poSentByOpp[oid]=[];
          poSentByOpp[oid].push({number:p.fields['PO Number']||'', date:p.fields['Date']||''});
        });
      });
    }
    renderTable();
  } catch(e){}
}

function renderPORBadge(oppId) {
  var pos=poReceivedByOpp[oppId];
  if(!pos||!pos.length) return '<span style="color:var(--txt3)">—</span>';
  var M=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var dates=pos.map(function(p){return p.date;}).filter(Boolean).sort().reverse();
  var dateLabel='';
  if(dates[0]){
    var d=new Date(dates[0]);
    dateLabel=d.getDate()+' '+M[d.getMonth()]+' '+String(d.getFullYear()).slice(2);
  }
  return '<div style="line-height:1.2">'
    +'<div style="font-weight:700;font-size:12px;color:var(--green)">'+pos.length+'</div>'
    +(dateLabel?'<div style="font-size:10px;color:var(--txt3);font-family:monospace">'+dateLabel+'</div>':'')
    +'</div>';
}

function renderQtnBadge(oppId) {
  var qs=quotesByOpp[oppId];
  if(!qs||!qs.length) return '<span style="color:var(--txt3)">—</span>';
  var statuses=qs.map(function(q){return q.status;});
  var color;
  if(statuses.indexOf('Awarded')!==-1)        color='var(--green)';
  else if(statuses.indexOf('Submitted')!==-1) color='var(--blue)';
  else if(statuses.indexOf('Draft')!==-1)     color='var(--amber)';
  else                                        color='var(--txt3)';
  var dates=qs.map(function(q){return q.date;}).filter(Boolean).sort().reverse();
  var dateLabel='';
  if(dates[0]){
    var d=new Date(dates[0]);
    var M=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    dateLabel=d.getDate()+' '+M[d.getMonth()]+' '+String(d.getFullYear()).slice(2);
  }
  return '<div style="line-height:1.2">'
    +'<div style="font-weight:700;font-size:12px;color:'+color+'">'+qs.length+'</div>'
    +(dateLabel?'<div style="font-size:10px;color:var(--txt3);font-family:monospace">'+dateLabel+'</div>':'')
    +'</div>';
}

function renderPOSBadge(oppId) {
  var pos=poSentByOpp[oppId];
  if(!pos||!pos.length) return '<span style="color:var(--txt3)">—</span>';
  var M=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var latest=pos.slice().sort(function(a,b){return (b.date||'')>(a.date||'')?1:-1;})[0];
  var dateLabel='';
  if(latest.date){
    var d=new Date(latest.date);
    dateLabel=d.getDate()+' '+M[d.getMonth()]+' '+String(d.getFullYear()).slice(2);
  }
  return '<div style="line-height:1.2">'
    +'<div style="font-weight:700;font-size:12px;color:var(--blue)">'+pos.length+'</div>'
    +(dateLabel?'<div style="font-size:10px;color:var(--txt3);font-family:monospace">'+dateLabel+'</div>':'')
    +'</div>';
}

// ── Parse ────────────────────────────────────────────────────────
function parseItems() {
  items=allRecords.map(function(rec){
    var f=rec.fields;
    return {
      _id:rec.id, sr_no:s(f[F.SR_NO]), date:s(f[F.DATE]), project:s(f[F.PROJECT]),
      contractor:s(f[F.CONTRACTOR]), main_cont:s(f[F.MAIN_CONT]), client:s(f[F.CLIENT]),
      rtu:s(f[F.RTU])||'--', status:normStatus(s(f[F.STATUS])), proposal:s(f[F.PROPOSAL]),
      quotation:s(f[F.QUOTATION]), tech_prop:s(f[F.TECH_PROP]),
      lpo_client:s(f[F.LPO_CLIENT]), lpo_supplier:s(f[F.LPO_SUPPLIER]),
      last_update:s(f[F.LAST_UPDATE]), last_update_date:'', deadline:s(f[F.DEADLINE]), active:s(f[F.ACTIVE]),
      docs:s(f[F.DOCS]),
      awarded_to:s(f[F.AWARDED_TO]), awarded_price:f[F.AWARDED_PRICE]||null, loss_reason:s(f[F.LOSS_REASON]),
      next_steps:s(f[F.NEXT_STEPS]),
      fat_date:s(f[F.FAT_DATE]), fat_completed:!!(f[F.FAT_COMPLETED]),
      tech_prop_date:s(f[F.TECH_PROP_DATE]), tech_prop_url:s(f[F.TECH_PROP_URL]),
      taqa_user:s(f[F.TAQA_USER]), taqa_pass:s(f[F.TAQA_PASS])
    };
  });
  sortItems();
}
function sortItems() {
  items.sort(function(a,b){
    var av=a[sortField]||'',bv=b[sortField]||'';
    if(sortField==='sr_no'){av=parseInt(av)||0;bv=parseInt(bv)||0;return sortDir==='asc'?av-bv:bv-av;}
    if(sortField==='date'){var da=parseDateStr(av),db=parseDateStr(bv);if(!da&&!db)return 0;if(!da)return sortDir==='asc'?1:-1;if(!db)return sortDir==='asc'?-1:1;return sortDir==='asc'?da-db:db-da;}
    if(sortField==='deadline'){var da2=av?parseDateStr(av):null,db2=bv?parseDateStr(bv):null;if(!da2&&!db2)return 0;if(!da2)return 1;if(!db2)return -1;return sortDir==='asc'?da2-db2:db2-da2;}
    return sortDir==='asc'?av.localeCompare(bv,undefined,{sensitivity:'base'}):bv.localeCompare(av,undefined,{sensitivity:'base'});
  });
}

// ── API ──────────────────────────────────────────────────────────
async function patchRecord(id,fields) {
  setSave('saving');
  var clean={};
  Object.keys(fields).forEach(function(k){
    // Keep null explicitly (clears field in Airtable), skip only undefined and empty string
    if(fields[k]===undefined) return;
    if(fields[k]==='') return;
    clean[k]=fields[k];
  });
  // Deadline: if empty string was passed, send null to clear it
  if(fields[F.DEADLINE]===''||fields[F.DEADLINE]===undefined) clean[F.DEADLINE]=null;
  else if(fields[F.DEADLINE]) clean[F.DEADLINE]=fields[F.DEADLINE];
  try {
    var res=await fetch(WORKER_URL+'/'+id,{method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields:clean})});
    var d=await res.json().catch(function(){return{};});
    if(!res.ok){var msg=(d.error&&d.error.message)||'HTTP '+res.status;showError('<b>Save failed:</b> '+msg);throw new Error(msg);}
    setSave('saved'); hideError();
  } catch(err){setSave('err');toast('Save failed: '+err.message,'err');}
}
async function postRecord(fields) {
  setSave('saving');
  try {
    var clean={};Object.keys(fields).forEach(function(k){if(fields[k]!==undefined)clean[k]=fields[k];});
    var res=await fetch(WORKER_URL,{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:clean})});
    var data=await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    allRecords.push(data); parseItems(); setSave('saved');
    currentStatus='ALL'; currentPage=1;
    renderKPIs(); applyFilters();
    toast('SR-'+fields[F.SR_NO]+' added — opening Activity tab…','ok');
    // Open edit modal on Activity tab so user can add first note
    setTimeout(function(){
      openEditModal(data.id);
      setTimeout(function(){ switchTab('tab-activity'); }, 80);
    }, 300);
  } catch(err){setSave('err');showError('<b>Failed to add:</b> '+err.message);toast('Failed','err');}
}
async function deleteRecord(id) {
  setSave('saving');
  try {
    var res=await fetch(WORKER_URL+'/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    allRecords=allRecords.filter(function(r){return r.id!==id;});
    parseItems(); setSave('saved');
    var maxPage=Math.max(1,Math.ceil(filtered.length/PER_PAGE));
    if(currentPage>maxPage) currentPage=maxPage;
    renderKPIs(); applyFilters();
    toast('Enquiry deleted','ok');
  } catch(err){setSave('err');toast('Delete failed: '+err.message,'err');}
}

// ── Ticks ────────────────────────────────────────────────────────
function toggleTick(id,itemField,airtableField) {
  var item=items.find(function(i){return i._id===id;});
  if(!item) return;
  var cur=item[itemField];
  if(airtableField===F.ACTIVE){
    item[itemField]=cur==='Yes'?'No':'Yes';
    var rec=allRecords.find(function(r){return r.id===id;});
    if(rec) rec.fields[F.ACTIVE]=item[itemField];
    renderTable(); renderKPIs();
    patchRecord(id,{[airtableField]:item[itemField]});
  } else {
    item[itemField]=cur==='✔'?'✖':cur==='✖'?null:'✔';
    var rec=allRecords.find(function(r){return r.id===id;});
    if(rec) rec.fields[airtableField]=item[itemField];
    renderTable();
    patchRecord(id,{[airtableField]:item[itemField]===null?null:item[itemField]});
  }
}
function mkTick(id,itemField,af,val) {
  var isActive=af===F.ACTIVE;
  var on=isActive?(val==='Yes'):(val==='✔');
  var off=isActive?(val==='No'):(val==='✖');
  if(isActive) {
    var chkd=on?'checked':'';
    return '<label class="active-chk" title="'+(on?'Active':'Not active')+'" onclick="event.stopPropagation()">'+
      '<input type="checkbox" '+chkd+' onchange="toggleTick(\''+id+'\',\''+itemField+'\',\''+af+'\')">'+
      '<span class="chk-box"></span></label>';
  }
  var cls=on?'on':off?'off':'na';
  var icon=on?'✔':off?'✖':'–';
  return '<button class="tick '+cls+'" onclick="toggleTick(\''+id+'\',\''+itemField+'\',\''+af+'\')">'+icon+'</button>';
}

// ── Edit ─────────────────────────────────────────────────────────
function startEdit(id){editingId=id;renderTable();setTimeout(function(){var el=document.getElementById('ei-proj');if(el){el.focus();el.select();}},50);}
function cancelEdit(){if(!editingId)return;editingId=null;renderTable();}
async function saveEditRow(){
  if(!editingId) return;
  function gi(id){var el=document.getElementById(id);return el?el.value.trim():'';}
  var fields={};
  fields[F.DATE]=gi('ei-date'); fields[F.PROJECT]=gi('ei-proj');
  fields[F.MAIN_CONT]=gi('ei-mc');
  fields[F.RTU]=gi('ei-rtu')||'--'; fields[F.STATUS]=gi('ei-status');
  fields[F.DEADLINE]=gi('ei-deadline')||null; // Last Update is driven by Activity tab only
  // Block de-WONing if a project exists for this opportunity
  var currentRow = items.find(function(i){ return i._id===editingId; });
  if(currentRow && currentRow.status==='WON' && fields[F.STATUS]!=='WON') {
    var hasProj = ptProjects.some(function(p){ return String(p.opportunity_id)===String(editingId); });
    if(hasProj){ toast('Status locked — a project exists for this opportunity. Delete the project first.','err'); return; }
  }
  var item=items.find(function(i){return i._id===editingId;});
  if(item){
    item.date=fields[F.DATE]; item.project=fields[F.PROJECT]; item.main_cont=fields[F.MAIN_CONT];
    item.rtu=fields[F.RTU]; item.status=normStatus(fields[F.STATUS]);
    item.deadline=fields[F.DEADLINE];
    var rec=allRecords.find(function(r){return r.id===editingId;});
    if(rec){rec.fields[F.DATE]=fields[F.DATE];rec.fields[F.PROJECT]=fields[F.PROJECT];rec.fields[F.MAIN_CONT]=fields[F.MAIN_CONT];rec.fields[F.RTU]=fields[F.RTU];rec.fields[F.STATUS]=fields[F.STATUS];rec.fields[F.DEADLINE]=fields[F.DEADLINE];}
  }
  var savedId=editingId; editingId=null;
  renderKPIs(); applyFilters();
  await patchRecord(savedId,fields);
  var lostItem = items.find(function(i){ return i._id===savedId; });
  if(fields[F.STATUS]==='LOST' && lostItem && !lostItem.awarded_to) {
    toast('Marked as LOST — open the modal to record who won and at what price','');
  } else {
    toast('Changes saved','ok');
  }
  if(fields[F.STATUS]==='WON') {
    var awardedItem = items.find(function(i){ return i._id===savedId; });
    var alreadyLinked = ptProjects.some(function(p){ return String(p.opportunity_id)===String(savedId); });
    if(!alreadyLinked) promptCreateProject(savedId, awardedItem?awardedItem.project:'Awarded Project');
  }
}

// ── Delete ───────────────────────────────────────────────────────
function promptDelete(id,srNo,proj){
  pendingDeleteId=id;
  document.getElementById('confirm-body').innerHTML='This will permanently delete SR <b>'+e(srNo)+'</b>:<br><b>'+e(proj||'(no name)')+'</b><br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display='flex';
}
function closeConfirm(){pendingDeleteId=null;document.getElementById('confirm-modal').style.display='none';}
function confirmDelete(){
  if(pendingSupDeleteId)      { confirmDeleteSupplier(); return; }
  if(pendingCdocDeleteId)     { confirmDeleteCompanyDoc(); return; }
  if(pendingRenDeleteId)      { confirmDeleteRenewal(); return; }
  if(pendingQODeleteId)       { confirmDeleteQO(); return; }
  if(pendingInvoiceDeleteId)  { confirmDeleteInvoice(); return; }
  if(pendingPORDeleteId)      { confirmDeletePOR(); return; }
  if(pendingPOSDeleteId)      { confirmDeletePOS(); return; }
  if(pendingIRDeleteId)       { confirmDeleteIR(); return; }
  if(pendingQuoteDeleteId)    { confirmDeleteQuote(); return; }
  if(pendingBidderDeleteId)   { confirmDeleteBidder(); return; }
  if(pendingOemDeleteId)      { confirmDeleteOemEnquiry(); return; }
  if(pendingActivityDeleteId) { confirmDeleteActivityNote(); return; }
  if(pendingPCDeleteId)       { confirmDeletePCTransaction(); return; }
  if(pendingPTDeleteId)       { confirmDeletePaymentTerm(); return; }
  if(!pendingDeleteId) return;
  var id=pendingDeleteId; pendingDeleteId=null;
  closeConfirm(); deleteRecord(id);
}

// ── KPIs ─────────────────────────────────────────────────────────
function renderKPIs(){
  var c={ALL:items.length,WON:0,LOST:0,CANCELLED:0,PIPELINE:0,CLOSED:0};
  items.forEach(function(r){
    if(c[r.status]!==undefined) c[r.status]++;
  });
  var cards=[
    {k:'ALL',label:'All Opportunities',cls:''},
    {k:'PIPELINE',label:'Pipeline',cls:'process'},
    {k:'WON',label:'Won',cls:'won'},
    {k:'LOST',label:'Lost',cls:'lost'},
    {k:'CANCELLED',label:'Cancelled',cls:'cancelled'},
    {k:'CLOSED',label:'Closed',cls:'closed'}
  ];
  var el=document.getElementById('kpis');
  el.innerHTML=cards.map(function(x){
    return '<div class="kpi '+x.cls+' '+(currentStatus===x.k?'active':'')+'" onclick="setStatus(\''+x.k+'\')"><div class="kpi-lbl">'+x.label+'</div><div class="kpi-val">'+c[x.k]+'</div></div>';
  }).join('');
}
function setStatus(s){cancelEdit();currentStatus=s;currentPage=1;applyFilters();renderKPIs();}
function setException(val){
  currentException=val;
  currentPage=1;
  var sel=document.getElementById('exception-filter');
  if(sel) sel.style.borderColor=val?'var(--amber)':'';
  applyFilters();
}

// ── Filter & table ────────────────────────────────────────────────
function applyFilters(){
  var q=document.getElementById('search').value.toLowerCase();
  filtered=items.filter(function(r){
    var ms=currentStatus==='ALL'||r.status===currentStatus;
    var mq=!q||[r.project,r.client,r.main_cont,r.sr_no,r.contractor].some(function(f){return (f||'').toLowerCase().indexOf(q)!==-1;});
    var inDate=true;
    if(dateFrom||dateTo){var rd=parseDateStr(r.date);if(!rd){inDate=!dateFrom;}else{if(dateFrom&&rd<dateFrom)inDate=false;if(dateTo&&rd>dateTo)inDate=false;}}
    if(!ms||!mq||!inDate) return false;
    if(currentException==='tp_no_quote')      return r.tech_prop==='✔' && !(quotesByOpp[r._id]&&quotesByOpp[r._id].length) && r.status!=='LOST' && r.status!=='CANCELLED';
    if(currentException==='tp_no_url')        return r.tech_prop==='✔' && !r.tech_prop_url;
    if(currentException==='quoted_no_po')     return (r.status==='PIPELINE'||r.status==='WON') && quotesByOpp[r._id]&&quotesByOpp[r._id].length && r.lpo_client!=='✔';
    if(currentException==='po_rec_no_sent')   return !!(poReceivedByOpp[r._id]&&poReceivedByOpp[r._id].length) && !(poSentByOpp[r._id]&&poSentByOpp[r._id].length);
    if(currentException==='pipeline_no_quote') return r.status==='PIPELINE' && !(quotesByOpp[r._id]&&quotesByOpp[r._id].length);
    return true;
  });
  renderTable(); renderPagination();
}

function badgeCls(st){return st==='WON'?'b-won':st==='LOST'?'b-lost':st==='CANCELLED'?'b-cancelled':st==='CLOSED'?'b-closed':'b-process';}
function badgeLbl(st){return st==='Under Process'?'Pipeline':(st||'&mdash;');}

var STATUS_OPTS=['PIPELINE','WON','LOST','CANCELLED','CLOSED'];

function mkDisplayRow(r){
  return '<tr data-id="'+r._id+'" style="cursor:pointer">'+
    '<td class="c-sr">'+e(r.sr_no)+'</td>'+
    '<td class="c-date">'+fmtDate(r.date)+'</td>'+
    '<td class="c-proj">'+e(r.project)+'</td>'+
    '<td class="c-mc">'+e(r.main_cont||'—')+'</td>'+
    '<td class="c-rtu">'+e(r.rtu)+'</td>'+
    '<td class="c-status"><span class="badge '+badgeCls(r.status)+'">'+badgeLbl(r.status)+'</span></td>'+
    '<td class="c-chk">'+(r.tech_prop==='✔'?'<span style="color:var(--green);font-size:15px;line-height:1">✔</span>':'<span style="color:var(--bdr2);font-size:13px">–</span>')+'</td>'+
    '<td class="c-qtn">'+renderQtnBadge(r._id)+'</td>'+
    '<td class="c-qtn">'+renderPORBadge(r._id)+'</td>'+
    '<td class="c-qtn">'+renderPOSBadge(r._id)+'</td>'+
    '<td class="c-deadline">'+renderDeadline(r.deadline)+'</td>'+
    '<td class="c-actions"><div class="row-actions">'+
      (r.docs ? '<a class="icon-btn docs-link has-link" href="'+r.docs+'" target="_blank" rel="noopener">'+IC_DOCS+'</a>' : '<span class="icon-btn docs-link">'+IC_DOCS+'</span>')+
      '<button class="icon-btn" data-quote-id="'+r._id+'" style="color:var(--blue);opacity:1">&#128196;</button>'+
      '<button class="icon-btn edit" onclick="startEdit(\''+r._id+'\')">'+IC_PENCIL+'</button>'+
      '<button class="icon-btn del" onclick="promptDelete(\''+r._id+'\',\''+e(r.sr_no)+'\',\''+e(r.project)+'\')">'+IC_TRASH+'</button>'+
    '</div></td>'+
  '</tr>';
}

function mkEditRow(r){
  var opts=STATUS_OPTS.map(function(st){return '<option value="'+st+'"'+(r.status===st?' selected':'')+'>'+( st==='PIPELINE'?'Pipeline':st)+'</option>';}).join('');
  return '<tr class="editing" data-id="'+r._id+'">'+
    '<td class="c-sr" style="font-family:monospace;font-size:11px;color:var(--txt3)">'+e(r.sr_no)+'</td>'+
    '<td class="c-date" style="overflow:visible"><input class="ei" id="ei-date" type="date" value="'+e(r.date||'')+'" style="width:130px"></td>'+
    '<td class="c-proj" style="overflow:visible"><input class="ei" id="ei-proj" value="'+e(r.project)+'" style="width:100%"></td>'+
    '<td class="c-mc" style="overflow:visible"><input class="ei" id="ei-mc" value="'+e(r.main_cont)+'" style="width:112px"></td>'+
    '<td class="c-rtu" style="overflow:visible"><input class="ei" id="ei-rtu" value="'+e(r.rtu)+'" style="width:50px;text-align:center"></td>'+
    '<td class="c-status" style="overflow:visible"><select class="ei-sel" id="ei-status" style="width:108px">'+opts+'</select></td>'+
    '<td class="c-chk">'+(r.tech_prop==='✔'?'<span style="color:var(--green);font-size:15px;line-height:1">✔</span>':'<span style="color:var(--bdr2);font-size:13px">–</span>')+'</td>'+
    '<td class="c-qtn">'+renderQtnBadge(r._id)+'</td>'+
    '<td class="c-qtn">'+renderPORBadge(r._id)+'</td>'+
    '<td class="c-qtn">'+renderPOSBadge(r._id)+'</td>'+
    '<td class="c-deadline" style="overflow:visible"><input class="ei" id="ei-deadline" type="date" value="'+e(r.deadline)+'" style="width:130px"></td>'+
    '<td class="c-actions"><div class="row-actions">'+
      '<button class="icon-btn save" onclick="saveEditRow()">'+IC_SAVE+'</button>'+
      '<button class="icon-btn cancel-edit" onclick="cancelEdit()">'+IC_CANCEL+'</button>'+
    '</div></td>'+
  '</tr>';
}

function renderTable(){
  renderMobileCards(filtered);
  var start=(currentPage-1)*PER_PAGE;
  var page=filtered.slice(start,start+PER_PAGE);
  var total=filtered.length;
  document.getElementById('meta').textContent=total===0?'No results':(start+1)+'\u2013'+Math.min(start+PER_PAGE,total)+' of '+total;
  var tbody=document.getElementById('tbody');
  tbody.innerHTML=page.map(function(r){return r._id===editingId?mkEditRow(r):mkDisplayRow(r);}).join('');
  // Single-click quote button
  tbody.addEventListener('click', function(ev) {
    var qb = ev.target.closest('[data-quote-id]');
    if(qb) { ev.stopPropagation(); openQuoteFromRow(qb.dataset.quoteId); return; }
  });
  // Double-click anywhere on a row to open edit modal
  tbody.addEventListener('dblclick', function(ev) {
    var row = ev.target.closest('tr[data-id]');
    if(row && !row.classList.contains('editing')) {
      openEditModal(row.dataset.id);
    }
  });
  initSortHeaders();
  initColumnResize();
}

function renderPagination(){
  var total=Math.ceil(filtered.length/PER_PAGE);
  var info=document.getElementById('pag-info');
  var btns=document.getElementById('pag-btns');
  info.textContent=total>1?'Page '+currentPage+' of '+total:'';
  if(total<=1){btns.innerHTML='';return;}
  var pages=[];for(var i=1;i<=total;i++)pages.push(i);
  var vis=pages.filter(function(p){return p===1||p===total||Math.abs(p-currentPage)<=1;});
  var h='<button class="pag-btn" onclick="goPage('+(currentPage-1)+')" '+(currentPage===1?'disabled':'')+'>&#8249; prev</button>';
  var prev=0;
  vis.forEach(function(p){
    if(prev&&p-prev>1) h+='<span class="pag-ellipsis">\u2026</span>';
    h+='<button class="pag-btn '+(p===currentPage?'active':'')+'" onclick="goPage('+p+')">'+p+'</button>';
    prev=p;
  });
  h+='<button class="pag-btn" onclick="goPage('+(currentPage+1)+')" '+(currentPage===total?'disabled':'')+'>next &#8250;</button>';
  btns.innerHTML=h;
}
function goPage(p){var total=Math.ceil(filtered.length/PER_PAGE);if(p<1||p>total)return;cancelEdit();currentPage=p;renderTable();renderPagination();}

// ── Sort headers ─────────────────────────────────────────────────
function initSortHeaders(){
  document.querySelectorAll('thead th[data-sort]').forEach(function(th){
    var newTh=th.cloneNode(true); th.parentNode.replaceChild(newTh,th);
    newTh.classList.toggle('sort-asc',newTh.dataset.sort===sortField&&sortDir==='asc');
    newTh.classList.toggle('sort-desc',newTh.dataset.sort===sortField&&sortDir==='desc');
    var icon=newTh.querySelector('.sort-icon');
    if(icon) icon.textContent=newTh.dataset.sort===sortField?(sortDir==='asc'?'\u2191':'\u2193'):'\u2195';
    newTh.addEventListener('click',function(ev){
      if(_resizing) return;
      var field=newTh.dataset.sort;
      if(sortField===field){sortDir=sortDir==='asc'?'desc':'asc';}
      else{sortField=field;sortDir=(field==='sr_no'||field==='date'||field==='deadline')?'desc':'asc';}
      sortItems(); applyFilters();
    });
  });
}

// ── Column resize ─────────────────────────────────────────────────
var _resizing = false;

function initColumnResize(){
  document.querySelectorAll('thead th').forEach(function(th){
    var resizer=th.querySelector('.col-resizer');
    if(!resizer) return;

    resizer.addEventListener('mousedown',function(ev){
      var startX=ev.clientX, startW=th.offsetWidth, moved=false;
      resizer.classList.add('active');
      document.body.style.cursor='col-resize';
      document.body.style.userSelect='none';

      function onMove(e){
        if(!moved && Math.abs(e.clientX - startX) < 3) return; // ignore tiny jitter
        moved = true;
        _resizing = true;
        var w = Math.max(40, startW + (e.clientX - startX));
        th.style.width = w+'px';
        th.style.minWidth = w+'px';
        var col = th.dataset.col;
        if(col) document.querySelectorAll('td.'+col).forEach(function(td){
          td.style.width=w+'px'; td.style.maxWidth=w+'px';
        });
      }

      function onUp(){
        resizer.classList.remove('active');
        document.body.style.cursor='';
        document.body.style.userSelect='';
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        // Suppress the click that fires after mouseup
        if(_resizing){
          setTimeout(function(){ _resizing = false; }, 10);
        }
      }

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      ev.preventDefault();
      ev.stopPropagation();
    });

    // Block click on the th if a resize just happened
    th.addEventListener('click', function(ev){
      if(_resizing){ ev.stopImmediatePropagation(); }
    }, true); // capture phase — fires before sort listener
  });
}

// ── Date range ────────────────────────────────────────────────────
document.getElementById('date-from').addEventListener('change',function(ev){dateFrom=parseISO(ev.target.value);currentPage=1;applyFilters();});
document.getElementById('date-to').addEventListener('change',function(ev){var d=parseISO(ev.target.value);if(d)d.setHours(23,59,59);dateTo=d;currentPage=1;applyFilters();});
function clearDates(){
  document.getElementById('date-from').value='';
  document.getElementById('date-to').value='';
  dateFrom=null;dateTo=null;
  currentException='';
  var sel=document.getElementById('exception-filter');
  if(sel){sel.value='';sel.style.borderColor='';}
  currentPage=1;applyFilters();
}

// Keyboard shortcuts
document.addEventListener('keydown',function(ev){
  if(ev.key==='Escape'){cancelEdit();closeConfirm();closeModal();closeEditModal();}
  if(ev.key==='Enter'&&editingId) saveEditRow();
});

// ── Modal ─────────────────────────────────────────────────────────
function showModal(){
  var maxSr=Math.max.apply(null,items.map(function(i){return parseInt(i.sr_no)||0;}).concat([17062]));
  var next=maxSr+1;
  var now=new Date();
  var pad=function(n){return String(n).padStart(2,'0');};
  document.getElementById('f-sr').value=next;
  document.getElementById('modal-sr-lbl').textContent='SR-'+next;
  document.getElementById('f-date').value=now.toISOString().substring(0,10);
  document.getElementById('f-cont').value='';
  document.getElementById('f-status').value='PIPELINE';
  ['f-proj','f-mc','f-client','f-rtu'].forEach(function(id){document.getElementById(id).value='';});
  document.getElementById('f-deadline').value='';
  document.getElementById('modal').style.display='flex';
  if(ctrRecords.length === 0) {
    loadContractors().then(function(){ populateMainContractorDropdown('f-mc',''); });
  } else {
    populateMainContractorDropdown('f-mc','');
  }
  setTimeout(function(){document.getElementById('f-proj').focus();},50);
}
function closeModal(){document.getElementById('modal').style.display='none';}
// modal click-outside disabled
// confirm-modal click-outside disabled

function saveEntry(){
  function g(id){return document.getElementById(id).value.trim();}
  var proj=g('f-proj');
  if(!proj){document.getElementById('f-proj').focus();return;}
  closeModal();
  var fields={};
  fields[F.SR_NO]=g('f-sr'); fields[F.DATE]=g('f-date'); fields[F.PROJECT]=proj;
  fields[F.CONTRACTOR]=g('f-cont'); fields[F.MAIN_CONT]=g('f-mc');
  fields[F.CLIENT]=g('f-client'); fields[F.RTU]=g('f-rtu')||'--';
  fields[F.STATUS]=g('f-status');
  var dlVal=document.getElementById('f-deadline').value; if(dlVal) fields[F.DEADLINE]=dlVal;
  fields[F.QUOTATION]=''; fields[F.TECH_PROP]=''; fields[F.LPO_CLIENT]=''; fields[F.LPO_SUPPLIER]='';
  postRecord(fields);
}

// ── Debug ─────────────────────────────────────────────────────────
async function showFieldNames(){
  try{
    var res=await fetch(WORKER_URL+'?maxRecords=1',{headers:getHeaders()});
    var data=await res.json();
    var flds=Object.keys((data.records&&data.records[0]&&data.records[0].fields)||{});
    showError('<b>Airtable column names:</b><br><br>'+flds.map(function(f){return '&nbsp;&nbsp;<code style="background:#eee;padding:1px 5px;border-radius:3px;font-size:12px">'+f+'</code>';}).join('<br>'));
  }catch(err){showError('Could not fetch: '+err.message);}
}


// ── Edit Modal (double-click) ─────────────────────────────────────
function refreshTpUrlPreview(url) {
  var preview = document.getElementById('ef-tp-url-preview');
  var link    = document.getElementById('ef-tp-url-link');
  if(!preview || !link) return;
  if(url && url.trim()) {
    link.href = url.trim();
    preview.style.display = '';
  } else {
    preview.style.display = 'none';
  }
}


function openEditModal(id) {
  var item = items.find(function(i){ return i._id === id; });
  if(!item) return;
  document.getElementById('edit-modal').dataset.id = id;
  document.getElementById('edit-sr-lbl').textContent = 'SR-' + item.sr_no;
  var projNameEl = document.getElementById('edit-proj-name');
  if(projNameEl) projNameEl.textContent = item.project || 'Opportunity';
  var statusBadgeEl = document.getElementById('edit-status-badge');
  if(statusBadgeEl) {
    statusBadgeEl.textContent = item.status || '';
    var sc = {WON:'background:var(--green-bg);color:var(--green)',LOST:'background:var(--red-bg);color:var(--red)',PIPELINE:'background:var(--amber-bg);color:var(--amber)',CANCELLED:'background:var(--grey-bg);color:var(--txt3)',CLOSED:'background:var(--grey-bg);color:var(--txt3)'};
    statusBadgeEl.style.cssText = sc[item.status] || sc['PIPELINE'];
  }
  document.getElementById('ef-sr').value       = item.sr_no;
  document.getElementById('ef-date').value     = item.date;
  document.getElementById('ef-proj').value     = item.project;
  document.getElementById('ef-cont').value     = item.contractor;
  if(ctrRecords.length === 0) {
    loadContractors().then(function(){ populateMainContractorDropdown('ef-mc', item.main_cont); });
  } else {
    populateMainContractorDropdown('ef-mc', item.main_cont);
  }
  document.getElementById('ef-client').value   = item.client;
  document.getElementById('ef-rtu').value      = item.rtu === '--' ? '' : item.rtu;
  document.getElementById('ef-status').value   = item.status;
  document.getElementById('ef-deadline').value = item.deadline || '';
  document.getElementById('ef-docs').value     = item.docs || '';
  document.getElementById('ef-awarded-to').value    = item.awarded_to || '';
  document.getElementById('ef-awarded-price').value = item.awarded_price != null ? item.awarded_price : '';
  document.getElementById('ef-loss-reason').value   = item.loss_reason || '';
  updateLossSection();
  document.getElementById('ef-fat-date').value        = item.fat_date || '';
  document.getElementById('ef-fat-completed').checked = !!(item.fat_completed);
  document.getElementById('ef-tp-sent').checked       = item.tech_prop === '✔';
  document.getElementById('ef-tp-date').value         = item.tech_prop_date || '';
  var tpUrlEl = document.getElementById('ef-tp-url');
  tpUrlEl.value = item.tech_prop_url || '';
  tpUrlEl.oninput = function(){ refreshTpUrlPreview(this.value); };
  refreshTpUrlPreview(item.tech_prop_url || '');
  document.getElementById('ef-taqa-user').value = item.taqa_user || '';
  document.getElementById('ef-taqa-pass').value = item.taqa_pass || '';
  document.getElementById('edit-modal').style.display = 'flex';
  setTimeout(function(){ document.getElementById('ef-proj').focus(); }, 50);
}
function closeEditModal() {
  document.getElementById('edit-modal').style.display = 'none';
}
async function saveEditModal() {
  var id = document.getElementById('edit-modal').dataset.id;
  if(!id) return;
  function g(eid){ var el=document.getElementById(eid); return el?el.value.trim():''; }
  var proj = g('ef-proj');
  if(!proj){ document.getElementById('ef-proj').focus(); return; }
  var saveBtn = document.getElementById('ef-save-btn');
  // Block de-WONing if a project exists for this opportunity
  var modalItem = items.find(function(i){ return i._id===id; });
  var newStatus = g('ef-status');
  if(modalItem && modalItem.status==='WON' && newStatus!=='WON') {
    var hasProj2 = ptProjects.some(function(p){ return String(p.opportunity_id)===String(id); });
    if(hasProj2){ toast('Status locked — a project exists for this opportunity. Delete the project first.','err'); return; }
  }
  if(saveBtn){ saveBtn.disabled = true; saveBtn.style.opacity = '0.5'; saveBtn.textContent = 'Saving…'; }
  var fields = {};
  fields[F.DATE]        = g('ef-date');
  fields[F.PROJECT]     = proj;
  fields[F.CONTRACTOR]  = g('ef-cont') || 'MBB';
  fields[F.MAIN_CONT]   = g('ef-mc');
  fields[F.CLIENT]      = g('ef-client');
  fields[F.RTU]         = g('ef-rtu') || '--';
  fields[F.STATUS]      = g('ef-status');
  var docsVal = g('ef-docs'); if(docsVal) fields[F.DOCS] = docsVal;
  var dlVal = document.getElementById('ef-deadline').value;
  fields[F.DEADLINE] = dlVal || null;
  if(fields[F.STATUS] === 'LOST') {
    fields[F.AWARDED_TO]    = g('ef-awarded-to') || null;
    var apVal = document.getElementById('ef-awarded-price').value;
    fields[F.AWARDED_PRICE] = apVal !== '' ? parseFloat(apVal) : null;
    fields[F.LOSS_REASON]   = g('ef-loss-reason') || null;
  } else {
    fields[F.AWARDED_TO]    = null;
    fields[F.AWARDED_PRICE] = null;
    fields[F.LOSS_REASON]   = null;
  }
  var fatDateVal = document.getElementById('ef-fat-date').value;
  fields[F.FAT_DATE]      = fatDateVal || null;
  fields[F.FAT_COMPLETED] = document.getElementById('ef-fat-completed').checked;
  var tpSent = document.getElementById('ef-tp-sent').checked;
  fields[F.TECH_PROP]      = tpSent ? '✔' : '✖';
  fields[F.TECH_PROP_DATE] = tpSent ? (document.getElementById('ef-tp-date').value || null) : null;
  fields[F.TECH_PROP_URL]  = document.getElementById('ef-tp-url').value || null;
  fields[F.TAQA_USER] = g('ef-taqa-user') || null;
  fields[F.TAQA_PASS] = g('ef-taqa-pass') || null;
  // Update local item
  var item = items.find(function(i){ return i._id === id; });
  if(item){
    item.date=fields[F.DATE]; item.project=fields[F.PROJECT];
    item.contractor=fields[F.CONTRACTOR]; item.main_cont=fields[F.MAIN_CONT];
    item.client=fields[F.CLIENT]; item.rtu=fields[F.RTU]||'--';
    item.status=normStatus(fields[F.STATUS]);
    // Preserve last_update (driven by activity log, not edited directly)
    if(docsVal) item.docs=docsVal;
    item.deadline = dlVal || '';
    item.awarded_to = fields[F.AWARDED_TO] || '';
    item.awarded_price = fields[F.AWARDED_PRICE];
    item.loss_reason = fields[F.LOSS_REASON] || '';
    item.fat_date = fatDateVal || '';
    item.fat_completed = fields[F.FAT_COMPLETED];
    item.tech_prop = fields[F.TECH_PROP];
    item.tech_prop_date = fields[F.TECH_PROP_DATE] || '';
    item.tech_prop_url  = fields[F.TECH_PROP_URL]  || '';
    item.taqa_user = fields[F.TAQA_USER] || '';
    item.taqa_pass = fields[F.TAQA_PASS] || '';
    var rec=allRecords.find(function(r){return r.id===id;});
    if(rec){
      Object.keys(fields).forEach(function(k){ rec.fields[k]=fields[k]; });
    }
  }
  renderKPIs(); applyFilters();
  await patchRecord(id, fields);
  if(saveBtn){ saveBtn.disabled = false; saveBtn.style.opacity = ''; saveBtn.textContent = 'Save Changes'; }
  toast('Changes saved','ok');
  if(fields[F.STATUS]==='WON') {
    var alreadyLinked2 = ptProjects.some(function(p){ return String(p.opportunity_id)===String(id); });
    var wonItem = items.find(function(i){ return i._id===id; });
    if(!alreadyLinked2) promptCreateProject(id, wonItem?wonItem.project:'Awarded Project');
  }
}
// edit-modal click-outside disabled

function updateLossSection() {
  var status = (document.getElementById('ef-status') || {}).value;
  var sec = document.getElementById('loss-details-section');
  if(!sec) return;
  sec.style.display = status === 'LOST' ? 'block' : 'none';
  if(status === 'LOST') updatePriceGap();
}

function updatePriceGap() {
  var id   = (document.getElementById('edit-modal') || {}).dataset.id;
  var item = id ? items.find(function(i){ return i._id === id; }) : null;
  var apEl = document.getElementById('ef-awarded-price');
  var gapWrap = document.getElementById('ef-price-gap-wrap');
  var gapEl   = document.getElementById('ef-price-gap');
  if(!apEl || !gapWrap || !gapEl) return;
  var awardedPrice = parseFloat(apEl.value);
  if(!item || !awardedPrice || awardedPrice <= 0) { gapWrap.style.display = 'none'; return; }
  var ourPrice = parseFloat((item.quotation || '').replace(/[^0-9.]/g, ''));
  if(!ourPrice || ourPrice <= 0) { gapWrap.style.display = 'none'; return; }
  var pct  = ((ourPrice - awardedPrice) / awardedPrice * 100).toFixed(0);
  var times = (ourPrice / awardedPrice).toFixed(1);
  gapEl.textContent = 'Our quote was ' + times + 'x the winner (' + (pct > 0 ? '+' : '') + pct + '% higher)';
  gapWrap.style.display = '';
}


// ================================================================
// NAVIGATION
// ================================================================
var VENDOR_TABLE = 'Vendor%20Equipment%20Pricing';
var vndRecords = [];
var vndSortField = 'Vendor';
var vndSortDir = 'asc';
var vndPage = 1;
var VND_PER_PAGE = 20;
var vndEditId    = null;
var vndJumpFilter = null;

function showHome() {
  sessionStorage.setItem('mbb_screen','home');
  ['login-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','petty-cash-screen','diag-screen','passwords-screen','leave-requests-screen','admin-screen','employees-leave-screen','price-book-screen','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('home-screen').style.display='flex';
  if(userRole === 'admin' || userRole === 'finance') loadUpcomingEvents();
  updateRowCount();
}
function showOpportunities() {
  if(!canAccess('opportunities')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','opportunities');
  setActivePage('opportunities');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    document.getElementById(id).style.display='none';
  });
  document.getElementById('loading').style.display = 'flex';
  loadAll();
}
function showPriceBook() {
  if(!canAccess('price-book')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','price-book');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen',
   'loading','petty-cash-screen','passwords-screen','leave-requests-screen','admin-screen',
   'diag-screen','employees-leave-screen','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id);if(el)el.style.display='none';
  });
  document.getElementById('price-book-screen').style.display='flex';
  if(!pbLoaded) loadPriceBook(); else renderPriceBook();
}
function showVendors() {
  if(!canAccess('vendors')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','vendors');
  setActivePage('vendors');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    document.getElementById(id).style.display='none';
  });
  document.getElementById('vendor-screen').style.display='flex';
  if(!vndJumpFilter) document.getElementById('vnd-search').value = '';
  loadVendors();
}

// Override initApp to show home screen instead of going straight to opportunities
function initApp() {
  HEADERS['X-App-Password'] = appPassword;
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('loading').style.display = 'none';
  showHome();
}

// ================================================================
// VENDOR DATA
// ================================================================
async function loadVendors() {
  setVndSave('loading');
  // Show loading state in table immediately
  var tbody = document.getElementById('vnd-tbody');
  if(tbody) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--txt3);font-size:13px">Loading…</td></tr>';
  var errBanner = document.getElementById('vnd-err-banner');
  try {
    var records = [], offset = null;
    do {
      var url = WORKER_URL+'/vendor?pageSize=100'+(offset?'&offset='+encodeURIComponent(offset):'');
      var res = await fetch(url, { headers: getHeaders() });
      if(!res.ok){ var er=await res.json().catch(function(){return{};}); throw new Error((er.error&&er.error.message)||'HTTP '+res.status); }
      var data = await res.json();
      records = records.concat(data.records||[]);
      offset = data.offset||null;
    } while(offset);
    vndRecords = records;
    setVndSave('ready');
    renderVendorKPIs();
    // Apply jump filter from supplier page if set
    if(vndJumpFilter){
      var f = vndJumpFilter; vndJumpFilter = null;
      document.getElementById('vnd-search').value = f;
    }
    renderVendorTable();
  } catch(err) {
    setVndSave('err');
    if(errBanner){ errBanner.innerHTML='<b>Failed to load vendor data:</b> '+err.message; errBanner.style.display='block'; }
    toast('Failed to load vendors: '+err.message,'err');
  }
}

function setVndSave(state) {
  var ind = document.getElementById('vnd-save-ind');
  var txt = document.getElementById('vnd-save-txt');
  if(!ind || !txt) return;
  ind.className = 'save-ind' + (state==='ready'?' saved':state==='loading'?' saving':state==='err'?' err':'');
  var msgs = {loading:'loading…', ready:'connected ✔', err:'error', saving:'saving…', saved:'saved ✔'};
  txt.textContent = msgs[state] || state;
}

function renderVendorKPIs() {
  var vendors = {};
  vndRecords.forEach(function(r){ var v = r.fields['Vendor']||''; if(v) vendors[v] = true; });
  var el = document.getElementById('vnd-kpis');
  if(!el) return;
  el.innerHTML = [
    {label:'Total Items', val: vndRecords.length, cls:''},
    {label:'Vendors', val: Object.keys(vendors).length, cls:'process'},
    {label:'Showing', val: document.getElementById('vnd-tbody') ? document.getElementById('vnd-tbody').querySelectorAll('tr').length : 0, cls:'won'},
  ].map(function(x){
    return '<div class="kpi '+x.cls+'"><div class="kpi-lbl">'+x.label+'</div><div class="kpi-val">'+x.val+'</div></div>';
  }).join('');
}

function renderVendorTable() {
  var q = (document.getElementById('vnd-search')||{value:''}).value.toLowerCase();
  var rows = vndRecords.filter(function(r){
    var f = r.fields;
    var supName = (f['Supplier Name (from Supplier)']||[])[0]||'';
    return !q || ['Vendor','Product Type','Product Make','Item','Description'].some(function(k){ return (f[k]||'').toLowerCase().indexOf(q)!==-1; }) || supName.toLowerCase().indexOf(q)!==-1;
  });

  // Sort
  rows.sort(function(a, b){
    var av = String(a.fields[vndSortField]||''), bv = String(b.fields[vndSortField]||'');
    if(vndSortField === 'Price' || vndSortField === 'Unit Price') {
      av = parseFloat(av.replace(/[^0-9.-]/g,''))||0;
      bv = parseFloat(bv.replace(/[^0-9.-]/g,''))||0;
      return vndSortDir==='asc' ? av-bv : bv-av;
    }
    return vndSortDir==='asc' ? av.localeCompare(bv) : bv.localeCompare(av);
  });

  var total = rows.length;
  var start = (vndPage-1)*VND_PER_PAGE;
  var page  = rows.slice(start, start+VND_PER_PAGE);

  var meta = document.getElementById('vnd-meta');
  if(meta) meta.textContent = total===0?'No results':(start+1)+'–'+Math.min(start+VND_PER_PAGE,total)+' of '+total;

  var tbody = document.getElementById('vnd-tbody');
  if(!tbody) return;
  tbody.innerHTML = page.map(function(r, i){
    var f = r.fields;
    var price = f['Price'] ? parseFloat(String(f['Price']).replace(/[^0-9.-]/g,'')).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
    return '<tr data-vnd-id="'+r.id+'" style="cursor:pointer">'+
      '<td class="c-vendor">'+( (f['Supplier Name (from Supplier)'] && f['Supplier Name (from Supplier)'][0]) ? '<span class="sup-link" data-vnd-sup="'+r.id+'">'+e(f['Supplier Name (from Supplier)'][0])+'</span>' : e(f['Vendor']||'') )+'</td>'+
      '<td class="c-pmake">'+e(f['Product Make']||'')+'</td>'+
      '<td class="c-ptype">'+e(f['Product Type']||'')+'</td>'+
      '<td class="c-item">'+e(f['Item']||'')+'</td>'+
      '<td class="c-desc" title="'+e(f['Description']||'')+'">'+e(f['Description']||'')+'</td>'+
      '<td class="c-price">'+price+'</td>'+
      '<td class="c-actions"><div class="row-actions">'+
        '<button class="icon-btn edit" data-vnd-edit="'+r.id+'">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-vnd-del="'+r.id+'" data-vnd-vendor="'+e(f['Vendor']||'')+'" data-vnd-item="'+e(f['Item']||'')+'">'+IC_TRASH+'</button>'+
      '</div></td>'+
    '</tr>';
  }).join('') || '<tr><td colspan="7" style="text-align:center;padding:32px;color:var(--txt3);font-size:13px">No items found</td></tr>';

  // Pagination
  renderVendorPagination(total);

  // Row interactions via delegation
  tbody.addEventListener('dblclick', function(ev){
    var row = ev.target.closest('tr[data-vnd-id]');
    if(row) openVendorModal(row.dataset.vndId);
  });
  tbody.addEventListener('click', function(ev){
    var eb = ev.target.closest('[data-vnd-edit]');
    if(eb){ openVendorModal(eb.dataset.vndEdit); return; }
    var db = ev.target.closest('[data-vnd-del]');
    if(db){ deleteVendorItem(db.dataset.vndDel, db.dataset.vndVendor, db.dataset.vndItem); return; }
  });

  // Sort headers
  document.querySelectorAll('th[data-vnd-sort]').forEach(function(th){
    var newTh = th.cloneNode(true);
    th.parentNode.replaceChild(newTh, th);
    var field = newTh.dataset.vndSort;
    newTh.classList.toggle('sort-asc',  field===vndSortField && vndSortDir==='asc');
    newTh.classList.toggle('sort-desc', field===vndSortField && vndSortDir==='desc');
    var icon = newTh.querySelector('.sort-icon');
    if(icon) icon.textContent = field===vndSortField ? (vndSortDir==='asc'?'↑':'↓') : '↕';
    newTh.addEventListener('click', function(){
      if(_resizing) return;
      if(vndSortField===field){ vndSortDir = vndSortDir==='asc'?'desc':'asc'; }
      else { vndSortField=field; vndSortDir='asc'; }
      renderVendorTable();
    });
  });

  // Column resize — must run after sort headers replaces th elements
  initColumnResize();

  renderVendorKPIs();
}

function renderVendorPagination(total) {
  var pages = Math.ceil(total/VND_PER_PAGE);
  var info = document.getElementById('vnd-pag-info');
  var btns = document.getElementById('vnd-pag-btns');
  if(info) info.textContent = pages>1?'Page '+vndPage+' of '+pages:'';
  if(!btns) return;
  if(pages<=1){btns.innerHTML='';return;}
  var h='<button class="pag-btn" onclick="vndGoPage('+(vndPage-1)+')" '+(vndPage===1?'disabled':'')+'>&#8249; prev</button>';
  for(var p=1;p<=pages;p++){
    if(p===1||p===pages||Math.abs(p-vndPage)<=1) h+='<button class="pag-btn '+(p===vndPage?'active':'')+'" onclick="vndGoPage('+p+')">'+p+'</button>';
    else if(Math.abs(p-vndPage)===2) h+='<span class="pag-ellipsis">…</span>';
  }
  h+='<button class="pag-btn" onclick="vndGoPage('+(vndPage+1)+')" '+(vndPage===pages?'disabled':'')+'>next &#8250;</button>';
  btns.innerHTML=h;
}
function vndGoPage(p){vndPage=p;renderVendorTable();}

// ── Vendor Modal ──────────────────────────────────────────────────

function setActivePage(screen) {
  // Remove all active-page classes
  document.querySelectorAll('.btn-ghost').forEach(function(b){ b.classList.remove('active-page'); });
  // Map screen name to onclick function name
  var map = {
    'opportunities': 'showOpportunities',
    'dashboard':     'showDashboard',
    'vendors':       'showVendors',
    'contractors':   'showContractors',
    'suppliers':     'showSuppliers',
  };
  var fn = map[screen];
  if(fn){
    document.querySelectorAll('.btn-ghost').forEach(function(b){
      if(b.getAttribute('onclick') && b.getAttribute('onclick').indexOf(fn) !== -1){
        b.classList.add('active-page');
      }
    });
  }
  // Also update bsub subtitle to show current module name
  var names = {
    'opportunities':'Customer Enquiry Log',
    'dashboard':    'Management Dashboard',
    'vendors':      'Supplier Equipment Pricing',
    'contractors':  'Contractors',
    'suppliers':    'Suppliers',
  };
}

function populateMainContractorDropdown(selectId, selectedValue) {
  var sel = document.getElementById(selectId);
  if(!sel) return;
  // Build sorted list of unique company names
  var names = ctrRecords
    .map(function(r){ return r.fields['Company Name']||''; })
    .filter(Boolean)
    .sort(function(a,b){ return a.localeCompare(b); });
  // Remove dupes
  names = names.filter(function(v,i,a){ return a.indexOf(v)===i; });
  sel.innerHTML = '<option value="">— Select Contractor —</option>' +
    names.map(function(n){
      return '<option value="'+e(n)+'"'+(n===selectedValue?' selected':'')+'>'+e(n)+'</option>';
    }).join('');
  // Allow freetext if the existing value isn't in the list
  if(selectedValue && names.indexOf(selectedValue) === -1 && selectedValue !== '') {
    var opt = document.createElement('option');
    opt.value = selectedValue;
    opt.textContent = selectedValue + ' (existing)';
    opt.selected = true;
    sel.insertBefore(opt, sel.children[1]);
  }
}

function populateSupplierDropdown(selectedId) {
  var sel = document.getElementById('vf-supplier-id');
  if(!sel) return;
  sel.innerHTML = '<option value="">\u2014 Select Supplier \u2014</option>';
  supRecords.slice().sort(function(a,b){
    return (a.fields['Supplier Name']||'').localeCompare(b.fields['Supplier Name']||'');
  }).forEach(function(r){
    var opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = r.fields['Supplier Name']||'';
    if(r.id === selectedId) opt.selected = true;
    sel.appendChild(opt);
  });
}
function showVendorModal() {
  vndEditId = null;
  document.getElementById('vendor-modal-title').textContent = 'Add Vendor Item';
  ['vf-vendor','vf-item','vf-desc','vf-rate','vf-price','vf-notes'].forEach(function(id){
    var el = document.getElementById(id); if(el) el.value='';
  });
  document.getElementById('vendor-modal').style.display = 'flex';
  setTimeout(function(){ var el=document.getElementById('vf-vendor'); if(el) el.focus(); }, 50);
}

function openVendorModal(id) {
  var rec = vndRecords.find(function(r){ return r.id===id; });
  if(!rec) return;
  vndEditId = id;
  var f = rec.fields;
  document.getElementById('vendor-modal-title').textContent = 'Edit Vendor Item';
  document.getElementById('vf-vendor').value  = f['Vendor']||'';
  var linkedSupId = (f['Supplier']||[])[0] || null;
  populateSupplierDropdown(linkedSupId);
  document.getElementById('vf-item').value    = f['Item']||'';
  document.getElementById('vf-ptype').value   = f['Product Type']||'';
  document.getElementById('vf-pmake').value   = f['Product Make']||'';
  document.getElementById('vf-desc').value    = f['Description']||'';
  document.getElementById('vf-price').value   = f['Price']||'';
  document.getElementById('vf-notes').value   = f['Notes']||'';
  document.getElementById('vendor-modal').style.display = 'flex';
}

function closeVendorModal() {
  document.getElementById('vendor-modal').style.display = 'none';
  vndEditId = null;
}

async function saveVendorItem() {
  var supId  = document.getElementById('vf-supplier-id').value;
  var vendor = document.getElementById('vf-vendor').value.trim();
  var item   = document.getElementById('vf-item').value.trim();
  if(!supId && !vendor) {
    document.getElementById('vf-supplier-id').focus(); return;
  }
  if(!item) { document.getElementById('vf-item').focus(); return; }
  var fields = {};
  if(supId)  fields['Supplier'] = [supId];
  fields['Vendor'] = vendor || null;
  fields['Item'] = item || null;
  var ptype = document.getElementById('vf-ptype').value.trim();
  var pmake = document.getElementById('vf-pmake').value.trim();
  var desc  = document.getElementById('vf-desc').value.trim();
  var price = document.getElementById('vf-price').value.trim();
  fields['Product Type'] = ptype || null;
  fields['Product Make'] = pmake || null;
  fields['Description'] = desc || null;
  fields['Price'] = price || null;
  var notes = document.getElementById('vf-notes').value.trim();
  fields['Notes'] = notes || null;

  var savedEditId = vndEditId;
  closeVendorModal();
  setVndSave('saving');

  try {
    var url    = savedEditId ? WORKER_URL+'/vendor/'+savedEditId : WORKER_URL+'/vendor';
    var method = savedEditId ? 'PATCH' : 'POST';
    var res    = await fetch(url, { method:method, headers:getHeaders(), body:JSON.stringify({fields:fields}) });
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);

    if(savedEditId) {
      var idx = vndRecords.findIndex(function(r){return r.id===savedEditId;});
      if(idx !== -1) vndRecords[idx] = data;
    } else {
      vndRecords.push(data);
    }
    setVndSave('saved');
    renderVendorKPIs();
    renderVendorTable();
    if(drawerSupplierId) renderSupDetailEquipment();
    toast((savedEditId?'Item updated':'Item added'),'ok');
  } catch(err) {
    setVndSave('err');
    document.getElementById('vnd-err-banner').innerHTML = '<b>Save failed:</b> '+err.message;
    document.getElementById('vnd-err-banner').style.display = 'block';
    toast('Save failed: '+err.message,'err');
  }
}

async function deleteVendorItem(id, vendor, item) {
  if(!confirm('Delete "'+item+'" from '+vendor+'? This cannot be undone.')) return;
  setVndSave('saving');
  try {
    var res = await fetch(WORKER_URL+'/vendor/'+id, { method:'DELETE', headers:getHeaders() });
    if(!res.ok) throw new Error('HTTP '+res.status);
    vndRecords = vndRecords.filter(function(r){return r.id!==id;});
    setVndSave('saved');
    renderVendorKPIs();
    renderVendorTable();
    toast('Item deleted','ok');
  } catch(err) {
    setVndSave('err');
    toast('Delete failed: '+err.message,'err');
  }
}

// vendor-modal click-outside disabled
document.getElementById('vendor-modal').addEventListener('keydown', function(ev){
  if(ev.key==='Enter'){ ev.preventDefault(); saveVendorItem(); }
});


// ================================================================
// DASHBOARD
// ================================================================
function showDashboard() {
  if(!canAccess('dashboard')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','dashboard');
  setActivePage('dashboard');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    document.getElementById(id).style.display='none';
  });
  if(items.length === 0) {
    // Data not loaded yet — load it, then show dashboard
    document.getElementById('loading').style.display='flex';
    loadDataForDashboard();
  } else {
    document.getElementById('dashboard-screen').style.display='flex';
    Promise.all([
      ctrRecords.length===0 ? loadContractors() : Promise.resolve(),
      supRecords.length===0 ? loadSuppliers()   : Promise.resolve(),
      vndRecords.length===0 ? loadVendors()     : Promise.resolve(),
    ]).catch(function(){}).then(renderDashboard);
  }
}

async function loadDataForDashboard() {
  try {
    var records = [], offset = null, page = 0;
    do {
      page++; if(page>20) break;
      setProgress(Math.min(10+page*30,85),'Loading data…');
      var url = WORKER_URL+'?pageSize=100'+(offset?'&offset='+encodeURIComponent(offset):'');
      var ctrl = new AbortController();
      var timer = setTimeout(function(){ctrl.abort();},15000);
      var res;
      try { res = await fetch(url,{headers:getHeaders(),signal:ctrl.signal}); } finally { clearTimeout(timer); }
      if(!res.ok){ var er=await res.json().catch(function(){return{};}); throw new Error((er.error&&er.error.message)||'HTTP '+res.status); }
      var data = await res.json();
      records = records.concat(data.records||[]);
      offset = data.offset||null;
    } while(offset);
    allRecords = records;
    parseItems();
    setProgress(100,'Done!');
    await new Promise(function(r){setTimeout(r,150);});
    document.getElementById('loading').style.display='none';
    document.getElementById('dashboard-screen').style.display='flex';
    // Load contractors + suppliers in parallel for dashboard
    Promise.all([
      ctrRecords.length===0 ? loadContractors() : Promise.resolve(),
      supRecords.length===0 ? loadSuppliers()   : Promise.resolve(),
      vndRecords.length===0 ? loadVendors()     : Promise.resolve(),
    ]).catch(function(){}).then(renderDashboard);
  } catch(err) {
    document.getElementById('loading').style.display='none';
    document.getElementById('dashboard-screen').style.display='flex';
    document.getElementById('dash-kpis').innerHTML='<div style="color:var(--red);font-size:13px">Failed to load data: '+err.message+'</div>';
  }
}

var activityCache = [];
async function renderDashboard() {
  // Always fetch fresh activity data
  var actErr = '';
  try {
    var aRes = await fetch(WORKER_URL+'/activity?pageSize=100',{headers:getHeaders()});
    var aText = await aRes.text();
    if(aRes.ok){ activityCache=(JSON.parse(aText).records||[]); }
    else { actErr = 'HTTP'+aRes.status+':'+aText.substring(0,60); }
  } catch(e2){ actErr = String(e2).substring(0,60); }
  // Re-render calendar if it's the active tab
  var calPane = document.getElementById('dash-calendar');
  if(calPane && calPane.classList.contains('active')) {
    setTimeout(renderCalendar, 50);
    return;
  }
  var all     = items;
  var won      = all.filter(function(r){return r.status==='WON';});
  var lost     = all.filter(function(r){return r.status==='LOST';});
  var pipeline = all.filter(function(r){return r.status==='PIPELINE';});
  var cancelled= all.filter(function(r){return r.status==='CANCELLED';});
  var closed   = all.filter(function(r){return r.status==='CLOSED';});
  var active   = all.filter(function(r){return r.active==='Yes';});
  var decided  = won.length + lost.length;
  var winRate  = decided > 0 ? Math.round((won.length/decided)*100) : 0;

  // Total RTU across pipeline + won
  var activeRtu = pipeline.concat(won).reduce(function(s,r){return s+(parseInt(r.rtu)||0);},0);

  // Overdue + upcoming deadlines
  var withDeadline = all.filter(function(r){
    return r.deadline && r.status!=='LOST'&&r.status!=='CANCELLED'&&r.status!=='CLOSED';
  });
  var overdue  = withDeadline.filter(function(r){return businessDaysUntil(r.deadline)===-1;});
  var upcoming = withDeadline.filter(function(r){var bd=businessDaysUntil(r.deadline);return bd!==null&&bd>=0&&bd<=5;});

  // ── KPI cards ─────────────────────────────────────────────────
  // Directory KPIs
  var dirEl = document.getElementById('dash-dir-kpis');
  if(dirEl) dirEl.innerHTML = [
    {label:'Contractors',  val:ctrRecords.length, sub:'in directory', cls:''},
    {label:'Suppliers',    val:supRecords.length, sub:'in directory', cls:'process'},
    {label:'Pricing Items',val:vndRecords.length, sub:'catalogued',   cls:''},
  ].map(function(k){
    return '<div class="dash-kpi '+k.cls+'">'+
      '<div class="dash-kpi-lbl">'+k.label+'</div>'+
      '<div class="dash-kpi-val">'+k.val+'</div>'+
      '<div class="dash-kpi-sub">'+k.sub+'</div>'+
    '</div>';
  }).join('');

  document.getElementById('dash-kpis').innerHTML = [
    {label:'Total Opportunities', val:all.length,         sub:'all time',        cls:''},
    {label:'Pipeline',            val:pipeline.length,    sub:'submitted',       cls:''},
    {label:'Won',                 val:won.length,         sub:'opportunities',   cls:'green'},
    {label:'Win Rate',            val:winRate+'%',        sub:decided+' decided',cls:'green'},
    {label:'Overdue Deadlines',   val:overdue.length,     sub:'need attention',  cls:overdue.length>0?'red':''},
  ].map(function(k){
    return '<div class="dash-kpi '+k.cls+'">'+
      '<div class="dash-kpi-lbl">'+k.label+'</div>'+
      '<div class="dash-kpi-val">'+k.val+'</div>'+
      '<div class="dash-kpi-sub">'+k.sub+'</div>'+
    '</div>';
  }).join('');

  // ── Status bar chart ──────────────────────────────────────────
  var statusData = [
    {label:'Pipeline',   count:pipeline.length,  color:'var(--blue)'},
    {label:'Won',        count:won.length,        color:'var(--green)'},
    {label:'Lost',       count:lost.length,       color:'var(--red)'},
    {label:'Cancelled',  count:cancelled.length,  color:'var(--txt3)'},
    {label:'Closed',     count:closed.length,     color:'var(--purple)'},
  ];
  var maxStatus = Math.max.apply(null, statusData.map(function(d){return d.count;})) || 1;
  document.getElementById('dash-bar-chart').innerHTML = statusData.map(function(d){
    var pct = Math.round((d.count/maxStatus)*100);
    return '<div class="bar-row">'+
      '<div class="bar-label">'+d.label+'</div>'+
      '<div class="bar-track"><div class="bar-fill" style="width:'+pct+'%;background:'+d.color+'"></div></div>'+
      '<div class="bar-val">'+d.count+'</div>'+
    '</div>';
  }).join('');

  // ── Win rate display ──────────────────────────────────────────
  document.getElementById('dash-win-rate').innerHTML =
    '<div class="rate-ring">'+
      '<div class="rate-ring-val">'+winRate+'%</div>'+
      '<div class="rate-ring-lbl">Win Rate</div>'+
      '<div style="margin-top:16px;font-size:12px;color:var(--txt3);text-align:center;line-height:1.8">'+
        '<span style="color:var(--green);font-weight:600">'+won.length+'</span> won &nbsp;&middot;&nbsp; '+
        '<span style="color:var(--red);font-weight:600">'+lost.length+'</span> lost<br>'+
        '<span style="color:var(--txt3)">'+decided+' decided total</span>'+
      '</div>'+
    '</div>';

  // ── RTU by status ─────────────────────────────────────────────
  var rtuData = [
    {label:'Pipeline', count:pipeline.reduce(function(s,r){return s+(parseInt(r.rtu)||0);},0), color:'var(--blue)'},
    {label:'Won',      count:won.reduce(function(s,r){return s+(parseInt(r.rtu)||0);},0),      color:'var(--green)'},
    {label:'Lost',     count:lost.reduce(function(s,r){return s+(parseInt(r.rtu)||0);},0),     color:'var(--red)'},
  ];
  var maxRtu = Math.max.apply(null, rtuData.map(function(d){return d.count;})) || 1;
  document.getElementById('dash-rtu-chart').innerHTML = rtuData.map(function(d){
    var pct = Math.round((d.count/maxRtu)*100);
    return '<div class="bar-row">'+
      '<div class="bar-label">'+d.label+'</div>'+
      '<div class="bar-track"><div class="bar-fill" style="width:'+pct+'%;background:'+d.color+'"></div></div>'+
      '<div class="bar-val">'+d.count+'</div>'+
    '</div>';
  }).join('') + '<div style="font-size:10px;color:var(--txt3);font-family:monospace;margin-top:12px">Total RTUs: '+
    rtuData.reduce(function(s,d){return s+d.count;},0)+'</div>';

  // ── Deadlines ─────────────────────────────────────────────────
  var deadlineItems = overdue.concat(upcoming).sort(function(a,b){
    var da=parseDateStr(a.deadline),db=parseDateStr(b.deadline);
    return da&&db?da-db:0;
  }).slice(0,8);
  document.getElementById('dash-deadline-count').textContent = deadlineItems.length + ' items';
  document.getElementById('dash-deadlines').innerHTML = deadlineItems.length === 0
    ? '<div style="font-size:13px;color:var(--txt3);padding:16px 0;text-align:center">No upcoming deadlines</div>'
    : deadlineItems.map(function(r){
        var bd  = businessDaysUntil(r.deadline);
        var lbl = fmtDeadline(r.deadline);
        var isOver = bd === -1;
        var pill = isOver
          ? '<span class="deadline-pill overdue">Overdue</span>'
          : '<span class="deadline-pill soon">'+bd+' day'+(bd===1?'':'s')+'</span>';
        return '<div class="deadline-item '+(isOver?'overdue':'soon')+'">'+
          '<div class="deadline-proj">'+e(r.project)+'</div>'+
          '<div class="deadline-date">'+lbl+'</div>'+
          pill+
        '</div>';
      }).join('');

  // ── Top clients ───────────────────────────────────────────────
  var clientMap = {};
  all.filter(function(r){return r.client&&r.client!=='—';}).forEach(function(r){
    clientMap[r.client] = (clientMap[r.client]||0)+1;
  });
  var topClients = Object.keys(clientMap)
    .map(function(k){return {label:k,count:clientMap[k]};})
    .sort(function(a,b){return b.count-a.count;})
    .slice(0,6);
  var maxClient = topClients.length > 0 ? topClients[0].count : 1;
  document.getElementById('dash-client-chart').innerHTML = topClients.length === 0
    ? '<div style="font-size:13px;color:var(--txt3);padding:16px 0">No client data</div>'
    : topClients.map(function(d){
        var pct = Math.round((d.count/maxClient)*100);
        return '<div class="bar-row">'+
          '<div class="bar-label" style="font-size:10px">'+d.label+'</div>'+
          '<div class="bar-track"><div class="bar-fill" style="width:'+pct+'%;background:var(--amber)"></div></div>'+
          '<div class="bar-val">'+d.count+'</div>'+
        '</div>';
      }).join('');

  // ── Recent activity ───────────────────────────────────────────
  // Build actMap: latest activity per opportunity (keyed by opp record ID)
  var actMap = {};
  (activityCache||[]).forEach(function(ar){
    var oppIds = ar.fields['Opportunity']||[];
    var dateStr = ar.fields['Date']||'';
    var note    = ar.fields['Note']||'';
    // Skip if no linked opportunity
    if(!oppIds.length) return;
    var oppId = oppIds[0];
    if(!actMap[oppId] || dateStr > actMap[oppId].date) {
      actMap[oppId] = {date:dateStr, note:note||'(no note)', author:ar.fields['Author']||''};
    }
  });
  // Build recent: match actMap keys against allRecords (not just items)
  var recentIds = Object.keys(actMap)
    .sort(function(a,b){ return actMap[b].date.localeCompare(actMap[a].date); })
    .slice(0,5);
  var recMap = {};
  allRecords.forEach(function(r){ recMap[r.id]=r; });
  var recent = recentIds.map(function(id){
    var rec = recMap[id];
    if(!rec) return null;
    var f = rec.fields;
    return {
      _id: rec.id,
      sr_no:   f['SR. No.']||'—',
      project: f['Name of Project']||'—',
      status:  f['Status']||'PIPELINE',
      act:     actMap[id]
    };
  }).filter(Boolean);
  var badgeStyle = {
    'WON':           'background:#d1fae5;color:#065f46',
    'LOST':          'background:#fee2e2;color:#7f1d1d',
    'CANCELLED':     'background:#f3f4f6;color:#374151',
    'PIPELINE':      'background:#dbeafe;color:#1e3a5f',
    'CLOSED':        'background:#ede9fe;color:#4c1d95',
  };
  // ── Recently added contractors ─────────────────────────────────
    document.getElementById('dash-recent').innerHTML = recent.length === 0
    ? '<tr><td colspan="5" style="padding:8px;color:var(--txt3);text-align:center;font-size:11px;font-family:monospace">'+'ac:'+activityCache.length+' ak:'+Object.keys(actMap).length+' ri:'+recentIds.length+' ar:'+allRecords.length+' e:'+(actErr||'ok')+'</td></tr>'
    : recent.map(function(r){
        var statusKey = (r.status||'').toUpperCase().replace(/\s+/g,'_');
        var bs  = badgeStyle[statusKey] || badgeStyle[r.status] || badgeStyle['PIPELINE'];
        var act = r.act || {};
        var actDate = act.date ? new Date(act.date).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'2-digit'}) : '—';
        return '<tr>'+
          '<td style="font-family:monospace;font-size:11px;color:var(--txt3);white-space:nowrap">'+e(r.sr_no)+'</td>'+
          '<td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+e(r.project)+'</td>'+
          '<td><span class="kpi-badge" style="'+bs+'">'+e(r.status)+'</span></td>'+
          '<td style="font-size:11px;color:var(--txt3);white-space:nowrap">'+actDate+'</td>'+
          '<td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--txt2);font-size:12px">'+e(act.note||'—')+'</td>'+
        '</tr>';
      }).join('');
}

// ================================================================
// CONTRACTORS
// ================================================================
var ctrRecords  = [];
var ctrSortField = 'Company Name';
var ctrSortDir   = 'asc';
var ctrPage      = 1;
var CTR_PER_PAGE = 50;
var ctrEditId    = null;
var ctrContacts  = [];

function showContractors() {
  if(!canAccess('contractors')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','contractors');
  setActivePage('contractors');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    document.getElementById(id).style.display='none';
  });
  document.getElementById('contractors-screen').style.display='flex';
  loadContractors();
}

function setCtrSave(state) {
  var ind=document.getElementById('ctr-save-ind');
  var txt=document.getElementById('ctr-save-txt');
  if(!ind||!txt) return;
  ind.className='save-ind'+(state==='ready'?' saved':state==='loading'?' saving':state==='err'?' err':'');
  var msgs={loading:'loading…',ready:'connected ✔',err:'error',saving:'saving…',saved:'saved ✔'};
  txt.textContent=msgs[state]||state;
}

async function loadContractors() {
  setCtrSave('loading');
  var tbody=document.getElementById('ctr-tbody');
  if(tbody) tbody.innerHTML='<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--txt3);font-size:13px">Loading…</td></tr>';
  var errBanner=document.getElementById('ctr-err-banner');
  try {
    var records=[],offset=null;
    do {
      var url=WORKER_URL+'/contractors?pageSize=100'+(offset?'&offset='+encodeURIComponent(offset):'');
      var res=await fetch(url,{headers:getHeaders()});
      if(!res.ok){var er=await res.json().catch(function(){return{};});throw new Error((er.error&&er.error.message)||'HTTP '+res.status);}
      var data=await res.json();
      records=records.concat(data.records||[]);
      offset=data.offset||null;
    } while(offset);
    ctrRecords=records;
    setCtrSave('ready');
    renderContractorKPIs();
    renderContractorsTable();
  } catch(err) {
    setCtrSave('err');
    if(errBanner){errBanner.innerHTML='<b>Failed to load contractors:</b> '+err.message;errBanner.style.display='block';}
    toast('Failed to load contractors: '+err.message,'err');
  }
}

function renderContractorKPIs() {
  var el=document.getElementById('ctr-kpis');
  if(!el) return;
  var withEmail=ctrRecords.filter(function(r){
    if(r.fields['Contact Email']) return true;
    try{var cs=JSON.parse(r.fields['Contacts JSON']||'[]');return cs.some(function(c){return c.email;});}catch(e2){return false;}
  }).length;
  el.innerHTML=[
    {label:'Total Contractors', val:ctrRecords.length, cls:''},
    {label:'With Email',        val:withEmail,          cls:'process'},
    {label:'Showing',           val:Math.min(ctrRecords.length, CTR_PER_PAGE), cls:'won'},
  ].map(function(k){
    return '<div class="kpi '+k.cls+'"><div class="kpi-lbl">'+k.label+'</div><div class="kpi-val">'+k.val+'</div></div>';
  }).join('');
}

function renderContractorsTable() {
  var q=(document.getElementById('ctr-search')||{value:''}).value.toLowerCase();
  var rows=ctrRecords.filter(function(r){
    var f=r.fields;
    if(!q) return true;
    if(['Company Name','Comments'].some(function(k){return (f[k]||'').toLowerCase().indexOf(q)!==-1;})) return true;
    var contacts=[];
    try{contacts=JSON.parse(f['Contacts JSON']||'[]');}catch(ex){}
    if(!contacts.length && (f['Contact Name']||f['Contact Email'])){
      contacts=[{name:f['Contact Name']||'',phone:f['Contact Number']||'',email:f['Contact Email']||''}];
    }
    return contacts.some(function(c){
      return (c.name||'').toLowerCase().indexOf(q)!==-1||
             (c.email||'').toLowerCase().indexOf(q)!==-1||
             (c.phone||'').toLowerCase().indexOf(q)!==-1;
    });
  });

  // Sort
  rows.sort(function(a,b){
    var av=String(a.fields[ctrSortField]||''),bv=String(b.fields[ctrSortField]||'');
    return ctrSortDir==='asc'?av.localeCompare(bv):bv.localeCompare(av);
  });

  var total=rows.length;
  var start=(ctrPage-1)*CTR_PER_PAGE;
  var page=rows.slice(start,start+CTR_PER_PAGE);

  var meta=document.getElementById('ctr-meta');
  if(meta) meta.textContent=total===0?'No results':(start+1)+'–'+Math.min(start+CTR_PER_PAGE,total)+' of '+total;

  var tbody=document.getElementById('ctr-tbody');
  if(!tbody) return;

  tbody.innerHTML=page.map(function(r){
    var f=r.fields;
    var contacts=[];
    try{contacts=JSON.parse(f['Contacts JSON']||'[]');}catch(ex){}
    if(!contacts.length && (f['Contact Name']||f['Contact Number']||f['Contact Email'])){
      contacts=[{name:f['Contact Name']||'',phone:f['Contact Number']||'',email:f['Contact Email']||''}];
    }
    var primary=contacts[0]||{};
    var extraBadge=contacts.length>1?'<span style="margin-left:5px;background:var(--amber-bg);color:var(--amber);border-radius:10px;font-size:10px;padding:1px 6px;font-family:monospace">+' +(contacts.length-1)+'</span>':'';
    var email=primary.email||'';
    var emailCell=email?'<a href="mailto:'+e(email)+'" style="color:var(--blue);text-decoration:none">'+e(email)+'</a>':'<span style="color:var(--txt3)">—</span>';
    var phone=primary.phone||'';
    var phoneCell=phone?'<a href="tel:'+e(phone)+'" style="color:var(--txt);text-decoration:none">'+e(phone)+'</a>':'<span style="color:var(--txt3)">—</span>';
    return '<tr data-ctr-id="'+r.id+'" style="cursor:pointer">'+
      '<td class="c-company">'+e(f['Company Name']||'')+'</td>'+
      '<td class="c-contact">'+e(primary.name||'—')+extraBadge+'</td>'+
      '<td class="c-phone">'+phoneCell+'</td>'+
      '<td class="c-email">'+emailCell+'</td>'+
      '<td class="c-website">'+ (f['Website'] ? '<a href="'+e(f['Website'])+'" target="_blank" rel="noopener" style="color:var(--blue);text-decoration:none;font-size:11px">'+e(f['Website'].replace(/^https?:\/\//,''))+'</a>' : '<span style="color:var(--txt3)">—</span>') +'</td>'+
      '<td class="c-comments">'+e(f['Comments']||'')+'</td>'+
      '<td class="c-actions"><div class="row-actions">'+
        '<button class="icon-btn edit" data-ctr-edit="'+r.id+'">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-ctr-del="'+r.id+'" data-ctr-name="'+e(f['Company Name']||'')+'">'+IC_TRASH+'</button>'+
      '</div></td>'+
    '</tr>';
  }).join('')||'<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--txt3);font-size:13px">No contractors found</td></tr>';

  // Pagination
  renderCtrPagination(total);

  // Sort headers
  document.querySelectorAll('th[data-ctr-sort]').forEach(function(th){
    var newTh=th.cloneNode(true); th.parentNode.replaceChild(newTh,th);
    var field=newTh.dataset.ctrSort;
    newTh.classList.toggle('sort-asc',  field===ctrSortField&&ctrSortDir==='asc');
    newTh.classList.toggle('sort-desc', field===ctrSortField&&ctrSortDir==='desc');
    var icon=newTh.querySelector('.sort-icon');
    if(icon) icon.textContent=field===ctrSortField?(ctrSortDir==='asc'?'↑':'↓'):'↕';
    newTh.addEventListener('click',function(){
      if(_resizing) return;
      if(ctrSortField===field){ctrSortDir=ctrSortDir==='asc'?'desc':'asc';}
      else{ctrSortField=field;ctrSortDir='asc';}
      renderContractorsTable();
    });
  });

  // Row interactions
  tbody.addEventListener('dblclick',function(ev){
    var row=ev.target.closest('tr[data-ctr-id]');
    if(row) openContractorModal(row.dataset.ctrId);
  });
  tbody.addEventListener('click',function(ev){
    var eb=ev.target.closest('[data-ctr-edit]');
    if(eb){openContractorModal(eb.dataset.ctrEdit);return;}
    var db=ev.target.closest('[data-ctr-del]');
    if(db){deleteContractor(db.dataset.ctrDel,db.dataset.ctrName);return;}
  });

  renderContractorKPIs();
}

function renderCtrPagination(total) {
  var pages=Math.ceil(total/CTR_PER_PAGE);
  var info=document.getElementById('ctr-pag-info');
  var btns=document.getElementById('ctr-pag-btns');
  if(info) info.textContent=pages>1?'Page '+ctrPage+' of '+pages:'';
  if(!btns) return;
  if(pages<=1){btns.innerHTML='';return;}
  var h='<button class="pag-btn" onclick="ctrGoPage('+(ctrPage-1)+')" '+(ctrPage===1?'disabled':'')+'>&#8249; prev</button>';
  for(var p=1;p<=pages;p++){
    if(p===1||p===pages||Math.abs(p-ctrPage)<=1) h+='<button class="pag-btn '+(p===ctrPage?'active':'')+'" onclick="ctrGoPage('+p+')">'+p+'</button>';
    else if(Math.abs(p-ctrPage)===2) h+='<span class="pag-ellipsis">…</span>';
  }
  h+='<button class="pag-btn" onclick="ctrGoPage('+(ctrPage+1)+')" '+(ctrPage===pages?'disabled':'')+'>next &#8250;</button>';
  btns.innerHTML=h;
}
function ctrGoPage(p){ctrPage=p;renderContractorsTable();}

// ── Contractor Modal ──────────────────────────────────────────────
function ctrSyncContacts() {
  var rows=document.querySelectorAll('#ctr-contacts-list .ctr-contact-row');
  ctrContacts=Array.from(rows).map(function(row){
    return {
      name:  (row.querySelector('.ctr-c-name')||{value:''}).value.trim(),
      phone: (row.querySelector('.ctr-c-phone')||{value:''}).value.trim(),
      email: (row.querySelector('.ctr-c-email')||{value:''}).value.trim()
    };
  });
}

function ctrRenderContacts() {
  var list=document.getElementById('ctr-contacts-list');
  if(!list) return;
  if(!ctrContacts.length) ctrContacts=[{name:'',phone:'',email:''}];
  list.innerHTML=ctrContacts.map(function(c,i){
    var del=ctrContacts.length>1?'<button type="button" class="icon-btn del" onclick="ctrRemoveContact('+i+')">'+IC_TRASH+'</button>':'<span style="width:26px;flex-shrink:0"></span>';
    return '<div class="ctr-contact-row" data-i="'+i+'">'+
      '<input class="ctr-c-name" placeholder="Full name" value="'+e(c.name||'')+'">'+
      '<input class="ctr-c-phone" placeholder="+971 XX XXX XXXX" type="tel" value="'+e(c.phone||'')+'">'+
      '<input class="ctr-c-email" placeholder="email@company.com" type="email" value="'+e(c.email||'')+'">'+
      del+
    '</div>';
  }).join('');
}

function ctrAddContact() {
  ctrSyncContacts();
  ctrContacts.push({name:'',phone:'',email:''});
  ctrRenderContacts();
  var rows=document.querySelectorAll('#ctr-contacts-list .ctr-contact-row');
  if(rows.length){var inp=rows[rows.length-1].querySelector('.ctr-c-name');if(inp)inp.focus();}
}

function ctrRemoveContact(i) {
  ctrSyncContacts();
  ctrContacts.splice(i,1);
  ctrRenderContacts();
}

function showContractorModal() {
  ctrEditId=null;
  ctrContacts=[];
  document.getElementById('ctr-modal-title').textContent='Add Contractor';
  ['cf-website','cf-comments'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  ctrRenderContacts();
  document.getElementById('contractor-modal').style.display='flex';
  setTimeout(function(){var el=document.getElementById('cf-company');if(el)el.focus();},50);
}

function openContractorModal(id) {
  var rec=ctrRecords.find(function(r){return r.id===id;});
  if(!rec) return;
  ctrEditId=id;
  var f=rec.fields;
  document.getElementById('ctr-modal-title').textContent='Edit Contractor';
  document.getElementById('cf-company').value  = f['Company Name']||'';
  document.getElementById('cf-website').value  = f['Website']||'';
  document.getElementById('cf-comments').value = f['Comments']||'';
  try { ctrContacts=JSON.parse(f['Contacts JSON']||'[]'); } catch(ex){ ctrContacts=[]; }
  if(!ctrContacts.length && (f['Contact Name']||f['Contact Number']||f['Contact Email'])){
    ctrContacts=[{name:f['Contact Name']||'',phone:f['Contact Number']||'',email:f['Contact Email']||''}];
  }
  ctrRenderContacts();
  document.getElementById('contractor-modal').style.display='flex';
  setTimeout(function(){var el=document.getElementById('cf-company');if(el)el.focus();},50);
}

function closeContractorModal() {
  document.getElementById('contractor-modal').style.display='none';
  ctrEditId=null;
}

async function saveContractor() {
  var company=document.getElementById('cf-company').value.trim();
  if(!company){document.getElementById('cf-company').focus();return;}
  ctrSyncContacts();
  var contacts=ctrContacts.filter(function(c){return c.name||c.phone||c.email;});
  var savedId=ctrEditId;
  closeContractorModal();
  setCtrSave('saving');
  var fields={};
  fields['Company Name']    = company;
  fields['Contacts JSON']   = contacts.length ? JSON.stringify(contacts) : null;
  var website =document.getElementById('cf-website').value.trim();
  var comments=document.getElementById('cf-comments').value.trim();
  fields['Website']  = website  || null;
  fields['Comments'] = comments || null;
  try {
    var url    = savedId ? WORKER_URL+'/contractors/'+savedId : WORKER_URL+'/contractors';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    if(savedId){
      var idx=ctrRecords.findIndex(function(r){return r.id===savedId;});
      if(idx!==-1) ctrRecords[idx]=data;
    } else {
      ctrRecords.push(data);
    }
    setCtrSave('saved');
    renderContractorKPIs();
    renderContractorsTable();
    toast((savedId?'Contractor updated':'Contractor added'),'ok');
  } catch(err) {
    setCtrSave('err');
    var eb=document.getElementById('ctr-err-banner');
    if(eb){eb.innerHTML='<b>Save failed:</b> '+err.message;eb.style.display='block';}
    toast('Save failed: '+err.message,'err');
  }
}

async function deleteContractor(id,name) {
  if(!confirm('Delete "'+name+'"? This cannot be undone.')) return;
  setCtrSave('saving');
  try {
    var res=await fetch(WORKER_URL+'/contractors/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    ctrRecords=ctrRecords.filter(function(r){return r.id!==id;});
    setCtrSave('saved');
    renderContractorKPIs();
    renderContractorsTable();
    toast('Contractor deleted','ok');
  } catch(err) {
    setCtrSave('err');
    toast('Delete failed: '+err.message,'err');
  }
}

// contractor-modal click-outside disabled
document.getElementById('contractor-modal').addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();saveContractor();}});

// ================================================================
// SUPPLIERS
// ================================================================
var supRecords   = [];
var supSortField = 'Supplier Name';
var supSortDir   = 'asc';
var supPage      = 1;
var SUP_PER_PAGE = 50;
var supEditId    = null;

function showSuppliers() {
  if(!canAccess('suppliers')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','suppliers');
  setActivePage('suppliers');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    document.getElementById(id).style.display='none';
  });
  document.getElementById('suppliers-screen').style.display='flex';
  var _sdv=document.getElementById('sup-detail-view');
  var _slv=document.getElementById('sup-list-view');
  if(_sdv) _sdv.style.display='none';
  if(_slv) _slv.style.display='flex';
  drawerSupplierId=null; drawerSupplierName=null;
  loadSuppliers();
}

function setSupSave(state) {
  var ind=document.getElementById('sup-save-ind');
  var txt=document.getElementById('sup-save-txt');
  if(!ind||!txt) return;
  ind.className='save-ind'+(state==='ready'?' saved':state==='loading'?' saving':state==='err'?' err':'');
  var msgs={loading:'loading…',ready:'connected ✔',err:'error',saving:'saving…',saved:'saved ✔'};
  txt.textContent=msgs[state]||state;
}

async function loadSuppliers() {
  setSupSave('loading');
  var tbody=document.getElementById('sup-tbody');
  if(tbody) tbody.innerHTML='<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--txt3);font-size:13px">Loading…</td></tr>';
  try {
    var records=[],offset=null;
    do {
      var url=WORKER_URL+'/suppliers?pageSize=100'+(offset?'&offset='+encodeURIComponent(offset):'');
      var res=await fetch(url,{headers:getHeaders()});
      if(!res.ok){var er=await res.json().catch(function(){return{};});throw new Error((er.error&&er.error.message)||'HTTP '+res.status);}
      var data=await res.json();
      records=records.concat(data.records||[]);
      offset=data.offset||null;
    } while(offset);
    supRecords=records;
    setSupSave('ready');
    renderSupplierKPIs();
    renderSuppliersTable();
  } catch(err) {
    setSupSave('err');
    var eb=document.getElementById('sup-err-banner');
    if(eb){eb.innerHTML='<b>Failed to load suppliers:</b> '+err.message;eb.style.display='block';}
    toast('Failed to load suppliers: '+err.message,'err');
  }
}

function renderSupplierKPIs() {
  var el=document.getElementById('sup-kpis');
  if(!el) return;
  var withProducts=supRecords.filter(function(r){return r.fields['Approved Products/Services'];}).length;
  el.innerHTML=[
    {label:'Total Suppliers', val:supRecords.length, cls:''},
    {label:'With Products',   val:withProducts,       cls:'process'},
    {label:'Showing',         val:Math.min(supRecords.length,SUP_PER_PAGE), cls:'won'},
  ].map(function(k){
    return '<div class="kpi '+k.cls+'"><div class="kpi-lbl">'+k.label+'</div><div class="kpi-val">'+k.val+'</div></div>';
  }).join('');
}

function renderSuppliersTable() {
  var q=(document.getElementById('sup-search')||{value:''}).value.toLowerCase();
  var rows=supRecords.filter(function(r){
    var f=r.fields;
    return !q||['Supplier Name','Contact Person','Email','Approved Products/Services'].some(function(k){
      return (f[k]||'').toLowerCase().indexOf(q)!==-1;
    });
  });
  rows.sort(function(a,b){
    var av=String(a.fields[supSortField]||''),bv=String(b.fields[supSortField]||'');
    return supSortDir==='asc'?av.localeCompare(bv):bv.localeCompare(av);
  });
  var total=rows.length;
  var start=(supPage-1)*SUP_PER_PAGE;
  var page=rows.slice(start,start+SUP_PER_PAGE);
  var meta=document.getElementById('sup-meta');
  if(meta) meta.textContent=total===0?'No results':(start+1)+'–'+Math.min(start+SUP_PER_PAGE,total)+' of '+total;
  var tbody=document.getElementById('sup-tbody');
  if(!tbody) return;
  tbody.innerHTML=page.map(function(r){
    var f=r.fields;
    var email=f['Email']||'';
    var emailCell=email?'<a href="mailto:'+e(email)+'" style="color:var(--blue);text-decoration:none">'+e(email)+'</a>':'<span style="color:var(--txt3)">—</span>';
    var phone=f['Contact Number']||'';
    var phoneCell=phone?'<a href="tel:'+e(phone)+'" style="color:var(--txt);text-decoration:none">'+e(phone)+'</a>':'<span style="color:var(--txt3)">—</span>';
    return '<tr data-sup-id="'+r.id+'" data-sup-name="'+e(f['Supplier Name']||'')+'" style="cursor:pointer">'+
      '<td class="c-supplier">'+e(f['Supplier Name']||'')+'</td>'+
      '<td class="c-sup-person">'+e(f['Contact Person']||'—')+'</td>'+
      '<td class="c-sup-phone">'+phoneCell+'</td>'+
      '<td class="c-sup-email">'+emailCell+'</td>'+
      '<td class="c-sup-products" title="'+e(f['Approved Products/Services']||'')+'">'+e(f['Approved Products/Services']||'')+'</td>'+
      '<td class="c-website">'+(f['Website']?'<a href="'+e(f['Website'])+'" target="_blank" rel="noopener" onclick="event.stopPropagation()" style="color:var(--blue);text-decoration:none;font-size:12px">'+e(f['Website'].replace(/^https?:\/\//,''))+'</a>':'—')+'</td>'+
      '<td style="text-align:center;width:40px">'+(f['Link to Evaluation']?'<a href="'+e(f['Link to Evaluation'])+'" target="_blank" rel="noopener" onclick="event.stopPropagation()" style="color:var(--blue);font-size:18px;text-decoration:none">&#128279;</a>':'<span style="opacity:.15;font-size:18px">&#128279;</span>')+'</td>'+
      '<td class="c-actions"><div class="row-actions">'+
        '<button class="icon-btn edit" data-sup-edit="'+r.id+'">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-sup-del="'+r.id+'" data-sup-name="'+e(f['Supplier Name']||'')+'">'+IC_TRASH+'</button>'+
      '</div></td>'+
    '</tr>';
  }).join('')||'<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--txt3);font-size:13px">No suppliers found</td></tr>';

  renderSupPagination(total);

  document.querySelectorAll('th[data-sup-sort]').forEach(function(th){
    var newTh=th.cloneNode(true); th.parentNode.replaceChild(newTh,th);
    var field=newTh.dataset.supSort;
    newTh.classList.toggle('sort-asc',  field===supSortField&&supSortDir==='asc');
    newTh.classList.toggle('sort-desc', field===supSortField&&supSortDir==='desc');
    var icon=newTh.querySelector('.sort-icon');
    if(icon) icon.textContent=field===supSortField?(supSortDir==='asc'?'↑':'↓'):'↕';
    newTh.addEventListener('click',function(){
      if(_resizing) return;
      if(supSortField===field){supSortDir=supSortDir==='asc'?'desc':'asc';}
      else{supSortField=field;supSortDir='asc';}
      renderSuppliersTable();
    });
  });

  tbody.addEventListener('click',function(ev){
    var eb=ev.target.closest('[data-sup-edit]');
    if(eb){openSupplierModal(eb.dataset.supEdit);return;}
    var db=ev.target.closest('[data-sup-del]');
    if(db){deleteSupplier(db.dataset.supDel,db.dataset.supName);return;}
  });
  tbody.addEventListener('dblclick',function(ev){
    var row=ev.target.closest('tr[data-sup-id]');
    if(row && !ev.target.closest('a') && !ev.target.closest('[data-sup-edit]') && !ev.target.closest('[data-sup-del]')){
      openPricingDrawer(row.dataset.supId, row.dataset.supName);
    }
  });

  renderSupplierKPIs();
}

function renderSupPagination(total) {
  var pages=Math.ceil(total/SUP_PER_PAGE);
  var info=document.getElementById('sup-pag-info');
  var btns=document.getElementById('sup-pag-btns');
  if(info) info.textContent=pages>1?'Page '+supPage+' of '+pages:'';
  if(!btns||pages<=1){if(btns)btns.innerHTML='';return;}
  var h='<button class="pag-btn" onclick="supGoPage('+(supPage-1)+')" '+(supPage===1?'disabled':'')+'>&#8249; prev</button>';
  for(var p=1;p<=pages;p++){
    if(p===1||p===pages||Math.abs(p-supPage)<=1) h+='<button class="pag-btn '+(p===supPage?'active':'')+'" onclick="supGoPage('+p+')">'+p+'</button>';
    else if(Math.abs(p-supPage)===2) h+='<span class="pag-ellipsis">…</span>';
  }
  h+='<button class="pag-btn" onclick="supGoPage('+(supPage+1)+')" '+(supPage===pages?'disabled':'')+'>next &#8250;</button>';
  btns.innerHTML=h;
}
function supGoPage(p){supPage=p;renderSuppliersTable();}

function showSupplierModal() {
  supEditId=null;
  document.getElementById('sup-modal-title').textContent='Add Supplier';
  ['sf-name','sf-person','sf-phone','sf-email','sf-products'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.value='';
  });
  document.getElementById('supplier-modal').style.display='flex';
  setTimeout(function(){var el=document.getElementById('sf-name');if(el)el.focus();},50);
}

function openSupplierModal(id) {
  var rec=supRecords.find(function(r){return r.id===id;});
  if(!rec) return;
  supEditId=id;
  var f=rec.fields;
  document.getElementById('sup-modal-title').textContent='Edit Supplier';
  document.getElementById('sf-name').value     = f['Supplier Name']||'';
  document.getElementById('sf-person').value   = f['Contact Person']||'';
  document.getElementById('sf-phone').value    = f['Contact Number']||'';
  document.getElementById('sf-email').value    = f['Email']||'';
  document.getElementById('sf-products').value = f['Approved Products/Services']||'';
  document.getElementById('sf-website').value  = f['Website']||'';
  document.getElementById('sf-eval').value     = f['Link to Evaluation']||'';
  document.getElementById('supplier-modal').style.display='flex';
  setTimeout(function(){var el=document.getElementById('sf-name');if(el)el.focus();},50);
}

function closeSupplierModal() {
  document.getElementById('supplier-modal').style.display='none';
  supEditId=null;
}

async function saveSupplier() {
  var name=document.getElementById('sf-name').value.trim();
  if(!name){document.getElementById('sf-name').focus();return;}
  var savedId=supEditId;
  closeSupplierModal();
  setSupSave('saving');
  var fields={'Supplier Name':name};
  var person  =document.getElementById('sf-person').value.trim();
  var phone   =document.getElementById('sf-phone').value.trim();
  var email   =document.getElementById('sf-email').value.trim();
  var products=document.getElementById('sf-products').value.trim();
  fields['Contact Person'] = person || null;
  fields['Contact Number'] = phone || null;
  fields['Email'] = email || null;
  fields['Approved Products/Services'] = products || null;
  var evalLink=document.getElementById('sf-eval').value.trim();
  var website = document.getElementById('sf-website').value.trim();
  fields['Website'] = website || null;
  fields['Link to Evaluation'] = evalLink || null;
  try {
    var url   =savedId?WORKER_URL+'/suppliers/'+savedId:WORKER_URL+'/suppliers';
    var method=savedId?'PATCH':'POST';
    var res   =await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data  =await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    if(savedId){
      var idx=supRecords.findIndex(function(r){return r.id===savedId;});
      if(idx!==-1) supRecords[idx]=data;
    } else {
      supRecords.push(data);
      sendSupplierEvalEmail(
        fields['Supplier Name']||'New Supplier',
        fields['Contact Person']||''
      );
    }
    setSupSave('saved');
    renderSupplierKPIs();
    renderSuppliersTable();
    toast(savedId?'Supplier updated':'Supplier added','ok');
  } catch(err) {
    setSupSave('err');
    var eb=document.getElementById('sup-err-banner');
    if(eb){eb.innerHTML='<b>Save failed:</b> '+err.message;eb.style.display='block';}
    toast('Save failed: '+err.message,'err');
  }
}

var pendingSupDeleteId = null;

function deleteSupplier(id, name) {
  pendingSupDeleteId = id;
  document.getElementById('confirm-title').textContent = 'Delete supplier?';
  document.getElementById('confirm-body').innerHTML = 'This will permanently delete <b>'+e(name)+'</b> and all associated records.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeleteSupplier() {
  if(!pendingSupDeleteId) return;
  var id = pendingSupDeleteId; pendingSupDeleteId = null;
  closeConfirm();
  setSupSave('saving');
  try {
    var res = await fetch(WORKER_URL+'/suppliers/'+id, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    supRecords = supRecords.filter(function(r){ return r.id !== id; });
    setSupSave('saved');
    renderSupplierKPIs();
    renderSuppliersTable();
    toast('Supplier deleted','ok');
  } catch(err) {
    setSupSave('err');
    toast('Delete failed: '+err.message,'err');
  }
}

// supplier-modal click-outside disabled
document.getElementById('supplier-modal').addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();saveSupplier();}});

function jumpToSupplierFromVendor(vndRecordId) {
  var rec = vndRecords.find(function(r){ return r.id===vndRecordId; });
  if(!rec) return;
  var linkedIds = rec.fields['Supplier'] || [];
  var supplierName = (rec.fields['Supplier Name (from Supplier)']||[])[0] || '';
  if(!supplierName) return;
  // Navigate to suppliers, then highlight/filter to this supplier
  showSuppliers();
  // After load, filter to this supplier
  sessionStorage.setItem('mbb_sup_filter', supplierName);
}

// ================================================================
// SUPPLIER DETAIL PANEL (replaces old Pricing Drawer)
// ================================================================
var drawerSupplierId   = null;
var pendingActivityDeleteId = null;
var drawerSupplierName = null;
var drawerActiveTab    = 'info';
var supQuotes          = [];
var supQuotesLoaded    = false;
var sqEditId           = null;
var sqFormItems        = [];
var sqExpandedId       = null;

function openPricingDrawer(supplierId, supplierName) {
  drawerSupplierId   = supplierId;
  drawerSupplierName = supplierName;
  supQuotes          = [];
  supQuotesLoaded    = false;
  sqEditId           = null;
  sqExpandedId       = null;
  supEvalRecord      = null;

  document.getElementById('drawer-title').textContent    = supplierName || 'Supplier';
  document.getElementById('drawer-subtitle').textContent = '';
  document.getElementById('drawer-body').innerHTML       = '<div class="drawer-empty">Loading…</div>';

  document.getElementById('sup-list-view').style.display = 'none';
  document.getElementById('sup-detail-view').style.display = 'flex';

  switchSupDetailTab(drawerActiveTab);
}

function closePricingDrawer() {
  document.getElementById('sup-detail-view').style.display = 'none';
  document.getElementById('sup-list-view').style.display = 'flex';
  drawerSupplierId = null;
  drawerSupplierName = null;
}

function switchSupDetailTab(tab) {
  drawerActiveTab = tab;
  document.querySelectorAll('.sup-dtab').forEach(function(b){
    b.classList.toggle('active', b.dataset.sdt === tab);
  });
  var addBtn = document.getElementById('drawer-add-btn');

  if(tab === 'info') {
    if(addBtn) addBtn.style.display = 'none';
    renderSupDetailInfo();
  } else if(tab === 'equipment') {
    if(addBtn){ addBtn.style.display=''; addBtn.textContent='+ Add Equipment Item'; addBtn.onclick=function(){ openDrawerAddModal(drawerSupplierId,drawerSupplierName); }; }
    if(vndRecords.length === 0) {
      document.getElementById('drawer-body').innerHTML = '<div class="drawer-empty">Loading…</div>';
      loadVendors().then(function(){ renderSupDetailEquipment(); }).catch(function(err){
        document.getElementById('drawer-body').innerHTML = '<div class="drawer-empty">Failed to load: '+err.message+'</div>';
      });
    } else {
      renderSupDetailEquipment();
    }
  } else if(tab === 'quotes') {
    if(addBtn){ addBtn.style.display=''; addBtn.textContent='+ Add Quote'; addBtn.onclick=function(){ showSqForm(null); }; }
    if(supQuotesLoaded) {
      renderSupDetailQuotes();
    } else {
      document.getElementById('drawer-body').innerHTML = '<div class="drawer-empty">Loading…</div>';
      loadSupplierQuotes(drawerSupplierId);
    }
  } else if(tab === 'evaluation') {
    if(addBtn){ addBtn.style.display=''; addBtn.textContent='Generate Form'; addBtn.onclick=generateEvaluationDoc; }
    document.getElementById('drawer-body').innerHTML = '<div class="drawer-empty">Loading…</div>';
    loadAndRenderSupplierEvaluation();
  }
}

function renderSupDetailInfo() {
  var body = document.getElementById('drawer-body');
  if(!body) return;
  var rec = (supRecords||[]).find(function(r){ return r.id === drawerSupplierId; });
  if(!rec) { body.innerHTML = '<div class="drawer-empty">Supplier info not found.</div>'; return; }
  var f = rec.fields;
  function row(lbl, val, isLink) {
    if(!val) return '';
    var valHtml = isLink
      ? '<a href="'+e(val)+'" target="_blank" rel="noopener" style="color:var(--blue);text-decoration:none;font-size:13px">'+e(val.replace(/^https?:\/\//,''))+'</a>'
      : '<span style="font-size:13px;color:var(--txt)">'+e(val)+'</span>';
    return '<div style="display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--bdr)">'
      +'<span style="font-size:11px;font-family:monospace;color:var(--txt3);min-width:130px;padding-top:2px">'+e(lbl)+'</span>'
      +valHtml+'</div>';
  }
  var phone = f['Contact Number']||'';
  var email = f['Email']||'';
  body.innerHTML = '<div style="margin-bottom:20px">'
    + row('Contact Person', f['Contact Person'])
    + (phone ? '<div style="display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--bdr)"><span style="font-size:11px;font-family:monospace;color:var(--txt3);min-width:130px;padding-top:2px">Phone</span><a href="tel:'+e(phone)+'" style="font-size:13px;color:var(--blue);text-decoration:none">'+e(phone)+'</a></div>' : '')
    + (email ? '<div style="display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--bdr)"><span style="font-size:11px;font-family:monospace;color:var(--txt3);min-width:130px;padding-top:2px">Email</span><a href="mailto:'+e(email)+'" style="font-size:13px;color:var(--blue);text-decoration:none">'+e(email)+'</a></div>' : '')
    + row('Website', f['Website'], true)
    + row('Approved Products', f['Approved Products/Services'])
    + row('Evaluation Link', f['Link to Evaluation'], true)
    + '</div>'
    + '<button class="btn-ghost" onclick="openSupplierModal(\''+drawerSupplierId+'\')" style="font-size:12px">Edit Supplier Info</button>';
}

// ================================================================
// SUPPLIER EVALUATION TAB
// ================================================================
var supEvalRecord = null;

async function loadAndRenderSupplierEvaluation() {
  try {
    var res  = await fetch(WORKER_URL+'/supplier-evaluations?supplier_id='+encodeURIComponent(drawerSupplierId), {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    supEvalRecord = (data.records||[])[0] || null;
    renderEvalForm(supEvalRecord);
  } catch(err) {
    document.getElementById('drawer-body').innerHTML = '<div class="drawer-empty">Failed to load evaluation: '+e(err.message)+'</div>';
  }
}

function getCheckGroupVal(name) {
  var boxes = document.querySelectorAll('input[data-cg="'+name+'"]:checked');
  return Array.from(boxes).map(function(b){ return b.value; }).join(',');
}

function getBoolVal(name) {
  var sel = document.querySelector('input[name="'+name+'"]:checked');
  if(!sel) return null;
  return sel.value === 'true';
}

function renderEvalForm(evalRec) {
  var body = document.getElementById('drawer-body');
  if(!body) return;
  var f = evalRec ? evalRec.fields : {};
  var rec = (supRecords||[]).find(function(r){ return r.id === drawerSupplierId; });
  var sf = rec ? rec.fields : {};

  function inp(id, val, type, extra) {
    type = type || 'text';
    extra = extra || '';
    var st = 'width:100%;padding:6px 8px;border:1px solid var(--bdr2);border-radius:4px;background:var(--bg2);color:var(--txt);font-size:12px;box-sizing:border-box';
    if(type === 'textarea') return '<textarea id="'+id+'" rows="3" style="'+st+';resize:vertical;font-family:inherit">'+e(val||'')+'</textarea>';
    if(type === 'score')    return '<input type="number" id="'+id+'" min="1" max="10" value="'+e(String(val||''))+'" style="width:70px;padding:6px 8px;border:1px solid var(--bdr2);border-radius:4px;background:var(--bg2);color:var(--txt);font-size:12px;text-align:center">';
    return '<input type="'+type+'" id="'+id+'" value="'+e(String(val||''))+'" style="'+st+'" '+extra+'>';
  }

  function field(id, lbl, val, type, extra) {
    return '<div style="margin-bottom:12px"><label style="display:block;font-size:11px;font-family:monospace;color:var(--txt3);margin-bottom:4px">'+lbl+'</label>'+inp(id,val,type,extra)+'</div>';
  }

  function fieldSel(id, lbl, val, options) {
    var opts = options.map(function(o){
      return '<option value="'+e(o.v)+'"'+(String(val||o.v)===(o.v)?'':String(val||'')=== o.v?' selected':'')+'>'+e(o.l)+'</option>';
    });
    // Fix selection
    var selHtml = '<select id="'+id+'" style="width:100%;padding:6px 8px;border:1px solid var(--bdr2);border-radius:4px;background:var(--bg2);color:var(--txt);font-size:12px">'
      +options.map(function(o){return '<option value="'+e(o.v)+'"'+(String(val||'')=== String(o.v)?' selected':'')+'>'+e(o.l)+'</option>';}).join('')
    +'</select>';
    return '<div style="margin-bottom:12px"><label style="display:block;font-size:11px;font-family:monospace;color:var(--txt3);margin-bottom:4px">'+lbl+'</label>'+selHtml+'</div>';
  }

  function checkGroup(cgName, lbl, val, options) {
    var selected = (val||'').split(',').map(function(v){ return v.trim(); });
    return '<div style="margin-bottom:12px"><label style="display:block;font-size:11px;font-family:monospace;color:var(--txt3);margin-bottom:6px">'+lbl+'</label>'
      +'<div style="padding:8px 12px;border:1px solid var(--bdr2);border-radius:4px;background:var(--bg2);display:flex;flex-wrap:wrap;gap:4px 20px">'
      +options.map(function(o){
        var checked = selected.indexOf(o.v) !== -1;
        return '<label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;white-space:nowrap">'
          +'<input type="checkbox" data-cg="'+cgName+'" value="'+e(o.v)+'"'+(checked?' checked':'')+' style="cursor:pointer"> '+e(o.l)
          +'</label>';
      }).join('')
      +'</div></div>';
  }

  function boolRow(id, lbl, val, remarksId, remarksVal) {
    var isY = val === true, isN = val === false;
    return '<tr>'
      +'<td style="padding:6px 8px;font-size:12px;color:var(--txt);border-bottom:1px solid var(--bdr)">'+lbl+'</td>'
      +'<td style="padding:6px 8px;border-bottom:1px solid var(--bdr);white-space:nowrap">'
      +'<label style="margin-right:12px;font-size:12px;cursor:pointer"><input type="radio" name="'+id+'" value="true"'+(isY?' checked':'')+' style="cursor:pointer"> Yes</label>'
      +'<label style="font-size:12px;cursor:pointer"><input type="radio" name="'+id+'" value="false"'+(isN?' checked':'')+' style="cursor:pointer"> No</label>'
      +'</td>'
      +'<td style="padding:6px 8px;border-bottom:1px solid var(--bdr)">'
      +'<input id="'+remarksId+'" value="'+e(remarksVal||'')+'" placeholder="Remarks" style="width:100%;padding:4px 6px;border:1px solid var(--bdr2);border-radius:4px;background:var(--bg2);color:var(--txt);font-size:12px;box-sizing:border-box">'
      +'</td>'
    +'</tr>';
  }

  function section(title, content) {
    return '<div style="margin-bottom:28px">'
      +'<div style="font-size:10px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:var(--txt3);font-family:monospace;padding:6px 0;margin-bottom:14px;border-bottom:2px solid var(--bdr2)">'+title+'</div>'
      +content
      +'</div>';
  }

  function grid(cols) {
    return '<div style="display:grid;grid-template-columns:'+cols+';gap:0 16px">';
  }

  var CAT_OPTS  = [{v:'manufacturer',l:'Manufacturer'},{v:'distributor',l:'Distributor'},{v:'trader',l:'Trader'},{v:'service_provider',l:'Service Provider'},{v:'other',l:'Other'}];
  var CERT_OPTS = [{v:'quality',l:'Quality (ISO 9001)'},{v:'environment',l:'Environment'},{v:'health_safety',l:'Health & Safety'},{v:'info_security',l:'Information Security'},{v:'food_safety',l:'Food Safety'},{v:'business_continuity',l:'Business Continuity'},{v:'other',l:'Other'}];
  var DOC_OPTS  = [{v:'company_profile',l:'Company Profile'},{v:'company_reg',l:'Company Registration'},{v:'tax_reg',l:'Tax Registration'},{v:'client_refs',l:'Client References'},{v:'proposal',l:'Proposal'},{v:'other',l:'Other'}];

  var scoreRows = [
    ['ef-sq',  'Quality',                      f['score_quality']],
    ['ef-se',  'Past Experience',               f['score_past_experience']],
    ['ef-st',  'Competence / Technical Expertise', f['score_technical_expertise']],
    ['ef-sl',  'Locational Suitability',        f['score_locational_suitability']],
    ['ef-sr',  'Reference Check',               f['score_reference_check']],
    ['ef-sd',  'Delivery Time',                 f['score_delivery_time']],
    ['ef-sp',  'Pricing',                       f['score_pricing']],
  ].map(function(s){
    var avg = s[2] ? parseInt(s[2]) : null;
    return '<tr><td style="padding:7px 8px;font-size:12px;color:var(--txt);border-bottom:1px solid var(--bdr)">'+s[1]+'</td>'
      +'<td style="padding:7px 8px;border-bottom:1px solid var(--bdr);text-align:center">'
      +'<input type="number" id="'+s[0]+'" min="1" max="10" value="'+e(String(s[2]||''))+'" style="width:64px;padding:4px;border:1px solid var(--bdr2);border-radius:4px;background:var(--bg2);color:var(--txt);font-size:12px;text-align:center">'
      +'</td></tr>';
  }).join('');

  var html = '';

  html += section('Supplier Details',
    grid('1fr 1fr')
      +field('ef-address','Address',f['address'],'textarea')
      +field('ef-contact-pos','Contact Person Position',f['contact_position'])
    +'</div>'
    +grid('1fr 1fr')
      +field('ef-year-est','Year of Establishment',f['year_established'])
      +field('ef-num-emp','Number of Employees',f['num_employees'])
    +'</div>'
    +grid('1fr 1fr')
      +field('ef-reg-no','Company Registration No.',f['company_reg_number'])
      +field('ef-tax-no','Tax Registration No.',f['tax_reg_number'])
    +'</div>'
    +checkGroup('company-category','Company Category',f['company_category'],CAT_OPTS)
    +field('ef-major-cust','Major Customers',f['major_customers'],'textarea')
    +field('ef-products','Products / Services You Can Supply',f['products_services'],'textarea')
    +checkGroup('certifications','Certifications',f['certifications'],CERT_OPTS)
    +field('ef-what-diff','What Makes Your Organization Different',f['what_makes_different'],'textarea')
    +checkGroup('docs-attached','Documents Attached',f['docs_attached'],DOC_OPTS)
  );

  html += section('Document Verification',
    '<table style="width:100%;border-collapse:collapse;margin-bottom:12px">'
    +'<thead><tr>'
    +'<th style="padding:6px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:left;border-bottom:2px solid var(--bdr2)">Document</th>'
    +'<th style="padding:6px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:left;border-bottom:2px solid var(--bdr2)">Verified</th>'
    +'<th style="padding:6px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:left;border-bottom:2px solid var(--bdr2)">Remarks</th>'
    +'</tr></thead><tbody>'
    +boolRow('doc-company-reg','Company Registration Documents',f['doc_company_reg_verified'],'ef-doc-cr-rmk',f['doc_company_reg_remarks'])
    +boolRow('doc-tax-reg','Tax Registration',f['doc_tax_reg_verified'],'ef-doc-tr-rmk',f['doc_tax_reg_remarks'])
    +'<tr>'
    +'<td style="padding:6px 8px;font-size:12px;border-bottom:1px solid var(--bdr)">'
    +'<input id="ef-doc-other-name" value="'+e(f['doc_other_name']||'')+'" placeholder="Other (specify)" style="width:100%;padding:4px 6px;border:1px solid var(--bdr2);border-radius:4px;background:var(--bg2);color:var(--txt);font-size:12px;box-sizing:border-box">'
    +'</td>'
    +'<td style="padding:6px 8px;border-bottom:1px solid var(--bdr);white-space:nowrap">'
    +(function(){ var isY=f['doc_other_verified']===true, isN=f['doc_other_verified']===false;
      return '<label style="margin-right:12px;font-size:12px;cursor:pointer"><input type="radio" name="doc-other-v" value="true"'+(isY?' checked':'')+' style="cursor:pointer"> Yes</label>'
        +'<label style="font-size:12px;cursor:pointer"><input type="radio" name="doc-other-v" value="false"'+(isN?' checked':'')+' style="cursor:pointer"> No</label>'; })()
    +'</td>'
    +'<td style="padding:6px 8px;border-bottom:1px solid var(--bdr)">'
    +'<input id="ef-doc-other-rmk" value="'+e(f['doc_other_remarks']||'')+'" placeholder="Remarks" style="width:100%;padding:4px 6px;border:1px solid var(--bdr2);border-radius:4px;background:var(--bg2);color:var(--txt);font-size:12px;box-sizing:border-box">'
    +'</td></tr>'
    +'</tbody></table>'
    +field('ef-ref-check','Details of Reference Check',f['reference_check_details'],'textarea')
    +field('ef-site-visit','Details of Site / Office / Factory Visit',f['site_visit_details'],'textarea')
    +field('ef-sample-appr','Details of Sample Approval',f['sample_approval_details'],'textarea')
  );

  html += section('Evaluation',
    '<table style="width:100%;border-collapse:collapse;margin-bottom:14px">'
    +'<thead><tr>'
    +'<th style="padding:6px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:left;border-bottom:2px solid var(--bdr2)">Criteria</th>'
    +'<th style="padding:6px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:center;border-bottom:2px solid var(--bdr2);white-space:nowrap">Score (1–10)</th>'
    +'</tr></thead><tbody>'+scoreRows+'</tbody></table>'
    +field('ef-eval-summary','Evaluation Summary',f['evaluation_summary'],'textarea')
    +grid('1fr 1fr')
      +fieldSel('ef-recommendation','Recommendation',f['recommendation'],[{v:'',l:'— select —'},{v:'Approve',l:'Approve'},{v:'Reject',l:'Reject'}])
      +field('ef-eval-by','Evaluation Done By',f['evaluation_done_by'])
    +'</div>'
    +field('ef-eval-date','Date of Evaluation',f['evaluation_date'],'date')
  );

  html += section('Supplier Approval',
    grid('1fr 1fr')
      +field('ef-appr-date','Date of Approval',f['approval_date'],'date')
      +field('ef-sup-code','Supplier Number / Code',f['supplier_code'])
    +'</div>'
    +field('ef-appr-by','Approved By',f['approved_by'])
    +field('ef-appr-remarks','Approval Remarks',f['approval_remarks'],'textarea')
  );

  html += '<div style="display:flex;gap:8px;padding:4px 0 24px">'
    +'<button class="btn-pri" onclick="saveSupplierEvaluation()">Save Evaluation</button>'
    +'</div>';

  body.innerHTML = html;
}

async function saveSupplierEvaluation() {
  var fields = {
    'supplier_id':                  drawerSupplierId,
    'address':                      (document.getElementById('ef-address')||{}).value||null,
    'contact_position':             (document.getElementById('ef-contact-pos')||{}).value||null,
    'year_established':             (document.getElementById('ef-year-est')||{}).value||null,
    'num_employees':                (document.getElementById('ef-num-emp')||{}).value||null,
    'company_reg_number':           (document.getElementById('ef-reg-no')||{}).value||null,
    'tax_reg_number':               (document.getElementById('ef-tax-no')||{}).value||null,
    'company_category':             getCheckGroupVal('company-category')||null,
    'major_customers':              (document.getElementById('ef-major-cust')||{}).value||null,
    'products_services':            (document.getElementById('ef-products')||{}).value||null,
    'certifications':               getCheckGroupVal('certifications')||null,
    'what_makes_different':         (document.getElementById('ef-what-diff')||{}).value||null,
    'docs_attached':                getCheckGroupVal('docs-attached')||null,
    'doc_company_reg_verified':     getBoolVal('doc-company-reg'),
    'doc_company_reg_remarks':      (document.getElementById('ef-doc-cr-rmk')||{}).value||null,
    'doc_tax_reg_verified':         getBoolVal('doc-tax-reg'),
    'doc_tax_reg_remarks':          (document.getElementById('ef-doc-tr-rmk')||{}).value||null,
    'doc_other_name':               (document.getElementById('ef-doc-other-name')||{}).value||null,
    'doc_other_verified':           getBoolVal('doc-other-v'),
    'doc_other_remarks':            (document.getElementById('ef-doc-other-rmk')||{}).value||null,
    'reference_check_details':      (document.getElementById('ef-ref-check')||{}).value||null,
    'site_visit_details':           (document.getElementById('ef-site-visit')||{}).value||null,
    'sample_approval_details':      (document.getElementById('ef-sample-appr')||{}).value||null,
    'score_quality':                parseInt(document.getElementById('ef-sq').value)||null,
    'score_past_experience':        parseInt(document.getElementById('ef-se').value)||null,
    'score_technical_expertise':    parseInt(document.getElementById('ef-st').value)||null,
    'score_locational_suitability': parseInt(document.getElementById('ef-sl').value)||null,
    'score_reference_check':        parseInt(document.getElementById('ef-sr').value)||null,
    'score_delivery_time':          parseInt(document.getElementById('ef-sd').value)||null,
    'score_pricing':                parseInt(document.getElementById('ef-sp').value)||null,
    'evaluation_summary':           (document.getElementById('ef-eval-summary')||{}).value||null,
    'recommendation':               (document.getElementById('ef-recommendation')||{}).value||null,
    'evaluation_done_by':           (document.getElementById('ef-eval-by')||{}).value||null,
    'evaluation_date':              (document.getElementById('ef-eval-date')||{}).value||null,
    'approval_date':                (document.getElementById('ef-appr-date')||{}).value||null,
    'supplier_code':                (document.getElementById('ef-sup-code')||{}).value||null,
    'approved_by':                  (document.getElementById('ef-appr-by')||{}).value||null,
    'approval_remarks':             (document.getElementById('ef-appr-remarks')||{}).value||null,
  };
  // Strip empty strings → null
  Object.keys(fields).forEach(function(k){ if(fields[k]==='') fields[k]=null; });
  try {
    var isNew = !supEvalRecord;
    var url    = isNew ? WORKER_URL+'/supplier-evaluations' : WORKER_URL+'/supplier-evaluations/'+supEvalRecord.id;
    var method = isNew ? 'POST' : 'PATCH';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    supEvalRecord = data;
    toast('Evaluation saved','ok');
  } catch(err) {
    toast('Save failed: '+err.message,'err');
  }
}

var EVAL_LOGO_B64 = '/9j/4AAQSkZJRgABAQEAlgCWAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAExAa8DASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9U6KKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAPJfG3x8j8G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';

function generateEvaluationDoc() {
  var f = supEvalRecord ? supEvalRecord.fields : {};
  var rec = (supRecords||[]).find(function(r){ return r.id === drawerSupplierId; });
  var sf  = rec ? rec.fields : {};

  function dv(id, fallback) {
    var el = document.getElementById(id);
    return el ? (el.value||'') : (fallback||'');
  }
  function cgv(cgName, fallback) {
    var boxes = document.querySelectorAll('input[data-cg="'+cgName+'"]:checked');
    if(boxes.length) return Array.from(boxes).map(function(b){ return b.value; }).join(',');
    return fallback||'';
  }
  function bv(name, fallback) {
    var sel = document.querySelector('input[name="'+name+'"]:checked');
    if(sel) return sel.value === 'true';
    return fallback;
  }

  var supName    = sf['Supplier Name']||drawerSupplierName||'';
  var address    = dv('ef-address',        f['address']);
  var website    = sf['Website']||'';
  var email      = sf['Email']||'';
  var phone      = sf['Contact Number']||'';
  var person     = sf['Contact Person']||'';
  var position   = dv('ef-contact-pos',   f['contact_position']);
  var yearEst    = dv('ef-year-est',      f['year_established']);
  var numEmp     = dv('ef-num-emp',       f['num_employees']);
  var regNo      = dv('ef-reg-no',        f['company_reg_number']);
  var taxNo      = dv('ef-tax-no',        f['tax_reg_number']);
  var catVal     = cgv('company-category', f['company_category']||'');
  var majCust    = dv('ef-major-cust',    f['major_customers']);
  var prodServ   = dv('ef-products',      f['products_services']);
  var certVal    = cgv('certifications',  f['certifications']||'');
  var whatDiff   = dv('ef-what-diff',     f['what_makes_different']);
  var docsVal    = cgv('docs-attached',   f['docs_attached']||'');
  var docCrV     = bv('doc-company-reg',  f['doc_company_reg_verified']);
  var docCrR     = dv('ef-doc-cr-rmk',    f['doc_company_reg_remarks']);
  var docTrV     = bv('doc-tax-reg',      f['doc_tax_reg_verified']);
  var docTrR     = dv('ef-doc-tr-rmk',    f['doc_tax_reg_remarks']);
  var docOtherN  = dv('ef-doc-other-name', f['doc_other_name']);
  var docOtherV  = bv('doc-other-v',      f['doc_other_verified']);
  var docOtherR  = dv('ef-doc-other-rmk', f['doc_other_remarks']);
  var refCheck   = dv('ef-ref-check',     f['reference_check_details']);
  var siteVisit  = dv('ef-site-visit',    f['site_visit_details']);
  var sampleAppr = dv('ef-sample-appr',   f['sample_approval_details']);
  var sq = parseInt(dv('ef-sq',''))||f['score_quality']||'';
  var se = parseInt(dv('ef-se',''))||f['score_past_experience']||'';
  var st = parseInt(dv('ef-st',''))||f['score_technical_expertise']||'';
  var sl = parseInt(dv('ef-sl',''))||f['score_locational_suitability']||'';
  var sr = parseInt(dv('ef-sr',''))||f['score_reference_check']||'';
  var sd = parseInt(dv('ef-sd',''))||f['score_delivery_time']||'';
  var sp = parseInt(dv('ef-sp',''))||f['score_pricing']||'';
  var evalSummary = dv('ef-eval-summary', f['evaluation_summary']);
  var recommend   = dv('ef-recommendation', f['recommendation']);
  var evalBy      = dv('ef-eval-by',      f['evaluation_done_by']);
  var evalDate    = dv('ef-eval-date',    f['evaluation_date']);
  var apprDate    = dv('ef-appr-date',    f['approval_date']);
  var supCode     = dv('ef-sup-code',     f['supplier_code']);
  var apprBy      = dv('ef-appr-by',      f['approved_by']);
  var apprRmk     = dv('ef-appr-remarks', f['approval_remarks']);
  var approvedProds = sf['Approved Products/Services']||prodServ||'';

  var fmtD = function(d){ return d ? d.split('-').reverse().join('/') : ''; };

  var CAT  = {manufacturer:'Manufacturer',distributor:'Distributor',trader:'Trader',service_provider:'Service Provider',other:'Others'};
  var CERT = {quality:'Quality',environment:'Environment',health_safety:'Health & Safety',info_security:'Information Security',food_safety:'Food Safety',business_continuity:'Business Continuity',other:'Others'};
  var DOCS = {company_profile:'Company Profile',company_reg:'Company Registration',tax_reg:'Tax Registration',client_refs:'Client References',proposal:'Proposal',other:'Others'};

  function chk(key, val, labels) {
    var sel = (val||'').split(',').map(function(v){ return v.trim(); });
    return Object.keys(labels).map(function(k){
      return (sel.indexOf(k)!==-1?'&#9745;':'&#9744;')+' '+labels[k];
    }).join('&nbsp;&nbsp;&nbsp;');
  }
  function yn(v) {
    var y = v===true?'&#9745;':'&#9744;', n = v===false?'&#9745;':'&#9744;';
    return y+' Yes&nbsp;&nbsp;&nbsp;&nbsp;'+n+' No';
  }

  // Cell style helpers
  var TS = 'font-family:Calibri,Arial,sans-serif;font-size:9.5pt;';
  function lbl(txt, w) {
    return '<td style="'+TS+'background:#D9D9D9;padding:5px 8px;border:1px solid #aaa;vertical-align:middle;font-weight:normal;'+(w?'width:'+w+';':'')+'">'+txt+'</td>';
  }
  function val(txt, colspan, w) {
    var span = colspan ? ' colspan="'+colspan+'"' : '';
    return '<td'+span+' style="'+TS+'background:#fff;padding:5px 8px;border:1px solid #aaa;vertical-align:top;'+(w?'width:'+w+';':'')+'">'+(txt||'&nbsp;')+'</td>';
  }
  function sectionHdr(txt, span) {
    span = span || 4;
    return '<tr><td colspan="'+span+'" style="'+TS+'background:#595959;color:#fff;font-weight:bold;padding:6px 8px;border:1px solid #595959;font-size:10.5pt">'+txt+'</td></tr>';
  }
  function subHdr(cells) {
    return '<tr>'+cells.map(function(c){
      return '<td style="'+TS+'background:#D9D9D9;font-weight:bold;padding:5px 8px;border:1px solid #aaa;text-align:center">'+c+'</td>';
    }).join('')+'</tr>';
  }

  var totalScore = [sq,se,st,sl,sr,sd,sp].reduce(function(s,v){ return s+(parseInt(v)||0); }, 0);

  var logoSrc = 'data:image/jpeg;base64,'+EVAL_LOGO_B64;

  var html = '<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="UTF-8">'
    +'<xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom><w:DoNotOptimizeForBrowser/></w:WordDocument></xml>'
    +'<style>'
    +'@page Section1{size:841.95pt 595.35pt;mso-page-orientation:landscape;margin:1.3cm 1.3cm 1.3cm 1.3cm;mso-header-margin:.35cm;mso-footer-margin:.35cm;}'
    +'div.Section1{page:Section1;}'
    +'body{font-family:Calibri,Arial,sans-serif;font-size:9.5pt;margin:0}'
    +'table{border-collapse:collapse;width:100%}'
    +'p{margin:0;padding:0}'
    +'</style></head><body><div class="Section1">'

    // ── Page header: logo left, title right ──────────────────────
    +'<table style="border:none;margin-bottom:8px"><tr>'
    +'<td style="border:none;width:130px;vertical-align:middle"><img src="'+logoSrc+'" style="width:110px"></td>'
    +'<td style="border:none;text-align:center;vertical-align:middle">'
    +'<div style="font-family:Calibri,Arial,sans-serif;font-size:14pt;font-weight:bold">Initial Evaluation Of The Supplier and Approval</div>'
    +'</td>'
    +'<td style="border:none;width:100px;text-align:right;vertical-align:top;font-size:8pt;color:#444;font-family:Calibri,Arial,sans-serif">'
    +'<div>Doc No: mBb-FM-10</div>'
    +'<div>Rev: 01</div>'
    +'</td>'
    +'</tr></table>'

    // ── Main form table ───────────────────────────────────────────
    +'<table>'

    // Section 1: Supplier Details
    +sectionHdr('Supplier Details (To be filled by the supplier)')
    +'<tr>'+lbl('Company Name','22%')+val(e(supName),3)+'</tr>'
    +'<tr>'+lbl('Address','22%')+val(e(address))+lbl('Website','22%')+val(e(website))+'</tr>'
    +'<tr>'+lbl('Company Email')+val(e(email))+lbl('Company Phone Number')+val(e(phone))+'</tr>'
    +'<tr>'+lbl('Name of the Contact Person')+val(e(person))+lbl('Position of the Contact Person')+val(e(position))+'</tr>'
    +'<tr>'+lbl('Email of the Contact Person')+val(e(email))+lbl('Mobile/Phone Number of the Contact Person')+val(e(phone))+'</tr>'
    +'<tr>'+lbl('Year of Establishment')+val(e(yearEst))+lbl('Number of Employees')+val(e(numEmp))+'</tr>'
    +'<tr>'+lbl('Company Registration Number')+val(e(regNo))+lbl('Tax Registration Number')+val(e(taxNo))+'</tr>'
    +'<tr>'+lbl('Company Category')+val(chk('cat',catVal,CAT),3)+'</tr>'
    +'<tr>'+lbl('List of Major Customers')+val(e(majCust),3)+'</tr>'
    +'<tr>'+lbl('List Products/Services You can Supply to Us')+val(e(prodServ),3)+'</tr>'
    +'<tr>'+lbl('Certifications')+val(chk('cert',certVal,CERT),3)+'</tr>'
    +'<tr>'+lbl('What Makes your organization different')+val(e(whatDiff),3)+'</tr>'
    +'<tr>'+lbl('Documents Attached')+val(chk('docs',docsVal,DOCS),3)+'</tr>'

    // Section 2: Supplier Evaluation
    +sectionHdr('Supplier Evaluation')
    +subHdr(['Document Verification','Verified Document Verification Status','','Remarks'])
    +'<tr>'
    +'<td rowspan="3" style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#D9D9D9;padding:5px 8px;border:1px solid #aaa;vertical-align:middle;width:22%"></td>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa">Company Registration Documents</td>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa;white-space:nowrap">'+yn(docCrV)+'</td>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa">'+e(docCrR)+'</td>'
    +'</tr><tr>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa">Tax Registration</td>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa;white-space:nowrap">'+yn(docTrV)+'</td>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa">'+e(docTrR)+'</td>'
    +'</tr><tr>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa">'+(docOtherN?e(docOtherN):'Other Documents _____________')+'</td>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa;white-space:nowrap">'+yn(docOtherV)+'</td>'
    +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa">'+e(docOtherR)+'</td>'
    +'</tr>'
    +'<tr>'+lbl('Details Of Reference Check If Done')+val(e(refCheck),3)+'</tr>'
    +'<tr>'+lbl('Details of Site Visit/Office Visit/Factory Visit If Any')+val(e(siteVisit),3)+'</tr>'
    +'<tr>'+lbl('Details of Sample Approval If Any')+val(e(sampleAppr),3)+'</tr>'

    // Evaluation scores
    +subHdr(['Evaluation','Evaluation Criteria','Score (1-10 scale with 1 being lowest and 10 being highest)','Remarks / Justification'])
    +[['Quality',sq],['Past Experience',se],['Competence / Technical Expertise',st],['Locational Suitability',sl],['Reference Check',sr],['Delivery Time',sd],['Pricing',sp]]
      .map(function(r,i){
        var prefix = i===0 ? '<td rowspan="7" style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#D9D9D9;padding:5px 8px;border:1px solid #aaa;vertical-align:middle;width:22%"></td>' : '';
        return '<tr>'+prefix
          +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa">'+r[0]+'</td>'
          +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa;text-align:center;font-weight:bold">'+e(String(r[1]||''))+'</td>'
          +'<td style="font-family:Calibri,Arial,sans-serif;font-size:9.5pt;background:#fff;padding:5px 8px;border:1px solid #aaa"></td>'
          +'</tr>';
      }).join('')
    +'<tr>'+lbl('Evaluation Summary')+val(e(evalSummary),3)+'</tr>'
    +'<tr>'+lbl('Evaluation Recommendation')+val(
        (recommend==='Approve'?'&#9745;':'&#9744;')+'&nbsp;&nbsp;&nbsp;Approve&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;'
        +(recommend==='Reject'?'&#9745;':'&#9744;')+'&nbsp;&nbsp;&nbsp;Reject', 3)+'</tr>'
    +'<tr>'+lbl('Evaluation Done By')+val(e(evalBy))+lbl('Date of Evaluation')+val(fmtD(evalDate))+'</tr>'

    // Section 3: Supplier Approval
    +sectionHdr('Supplier Approval')
    +'<tr>'+lbl('Date of Approval')+val(fmtD(apprDate))+lbl('Supplier Number/Code If Any')+val(e(supCode))+'</tr>'
    +'<tr>'+lbl('Approved Products/Services')+val(e(approvedProds))+lbl('Approved By')+val(e(apprBy))+'</tr>'
    +'<tr>'+lbl('Approval Remarks If Any')+val(e(apprRmk),3)+'</tr>'

    +'</table>'

    // Footer
    +'<p style="margin-top:10px;font-size:8pt;color:#444;font-family:Calibri,Arial,sans-serif;text-align:center">Document Number: mBb-FM-10&nbsp;&nbsp;&nbsp;Version Number: 01&nbsp;&nbsp;&nbsp;Approved By: Nikki Zadegan - COO&nbsp;&nbsp;&nbsp;Approval Date: 23.03.23</p>'
    +'</div></body></html>';

  var blob = new Blob(['﻿'+html], {type:'application/msword'});
  var url  = URL.createObjectURL(blob);
  var a    = document.createElement('a');
  a.href     = url;
  a.download = 'mBb-FM-10_'+supName.replace(/[^a-zA-Z0-9]/g,'_').substring(0,40)+'.doc';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
}

function renderSupDetailEquipment() {
  var body = document.getElementById('drawer-body');
  if(!body) return;
  var items = vndRecords.filter(function(r) {
    var linked = r.fields['Supplier'] || [];
    return linked.some(function(v){
      return v === drawerSupplierId || (v && v.id && v.id === drawerSupplierId);
    });
  });
  document.getElementById('drawer-subtitle').textContent = items.length + ' item' + (items.length===1?'':'s');
  if(items.length === 0) {
    body.innerHTML = '<div class="drawer-empty">No equipment items yet.<br><br>Click "+ Add Equipment Item" below to add one.</div>';
    return;
  }
  var rows = items.map(function(r) {
    var f = r.fields;
    var price = f['Price'] ? parseFloat(String(f['Price']).replace(/[^0-9.-]/g,'')).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
    return '<tr data-drawer-edit="'+r.id+'" style="cursor:pointer">'+
      '<td style="padding:7px 10px;font-size:12px;color:var(--txt2);border-bottom:1px solid var(--bdr);white-space:nowrap">'+e(f['Product Make']||'—')+'</td>'+
      '<td style="padding:7px 10px;font-size:12px;color:var(--txt2);border-bottom:1px solid var(--bdr);white-space:nowrap">'+e(f['Product Type']||'—')+'</td>'+
      '<td style="padding:7px 10px;font-size:12px;color:var(--txt);border-bottom:1px solid var(--bdr)">'+e(f['Item']||'—')+'</td>'+
      '<td style="padding:7px 10px;font-size:12px;color:var(--txt3);border-bottom:1px solid var(--bdr);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+e(f['Notes']||'')+'">'+e(f['Notes']||'')+'</td>'+
      '<td style="padding:7px 10px;font-size:12px;color:var(--green);font-family:monospace;border-bottom:1px solid var(--bdr);text-align:right;white-space:nowrap">'+price+'</td>'+
    '</tr>';
  }).join('');
  body.innerHTML =
    '<table style="width:100%;border-collapse:collapse;font-size:12px">'+
    '<thead><tr>'+
      '<th style="padding:6px 10px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:left;border-bottom:2px solid var(--bdr2);white-space:nowrap">Make</th>'+
      '<th style="padding:6px 10px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:left;border-bottom:2px solid var(--bdr2);white-space:nowrap">Type</th>'+
      '<th style="padding:6px 10px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:left;border-bottom:2px solid var(--bdr2)">Item</th>'+
      '<th style="padding:6px 10px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:left;border-bottom:2px solid var(--bdr2)">Note</th>'+
      '<th style="padding:6px 10px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;text-align:right;border-bottom:2px solid var(--bdr2);white-space:nowrap">Unit Price</th>'+
    '</tr></thead>'+
    '<tbody>'+rows+'</tbody>'+
    '</table>';
  body.addEventListener('click', function(ev){
    var row = ev.target.closest('tr[data-drawer-edit]');
    if(row) openVendorModalFromDrawer(row.dataset.drawerEdit);
  });
}

async function loadSupplierQuotes(supplierId) {
  try {
    var res = await fetch(WORKER_URL+'/supplier-quotes?supplier_id='+encodeURIComponent(supplierId), {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    supQuotes = data.records || [];
    supQuotesLoaded = true;
    renderSupDetailQuotes();
  } catch(err) {
    document.getElementById('drawer-body').innerHTML = '<div class="drawer-empty">Failed to load quotes: '+e(err.message)+'</div>';
  }
}

function renderSupDetailQuotes() {
  var body = document.getElementById('drawer-body');
  if(!body) return;
  document.getElementById('drawer-subtitle').textContent = supQuotes.length + ' quote' + (supQuotes.length===1?'':'s');

  var showForm = (sqEditId !== null);
  var formHtml = showForm ? buildSqForm() : '';

  if(supQuotes.length === 0 && !showForm) {
    body.innerHTML = '<div class="drawer-empty">No quotes yet.<br><br>Click "+ Add Quote" below to record a supplier proposal.</div>';
    return;
  }

  var cardsHtml = supQuotes.map(function(q) {
    var f = q.fields;
    var total = 0;
    if(f['_items']) f['_items'].forEach(function(it){ total += parseFloat(it.fields['TotalPrice']||0)||0; });
    var totalStr = total ? (f['Currency']||'AED')+' '+total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
    var dateStr  = f['ProposalDate'] ? fmtDate(f['ProposalDate']) : '—';
    var validStr = f['ValidUntil']   ? fmtDate(f['ValidUntil'])   : '';
    var isOpen   = sqExpandedId === q.id;
    var docLink  = f['DocumentUrl'] ? '<a href="'+e(f['DocumentUrl'])+'" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open document" style="color:var(--blue);font-size:16px;text-decoration:none;margin-left:4px">&#128279;</a>' : '';

    var itemsHtml = '';
    if(isOpen) {
      itemsHtml = '<div class="sq-items" id="sq-items-'+q.id+'"><div class="sq-item-row sq-item-row-hdr">'
        +'<span>Description</span><span style="text-align:right">Qty</span><span>Unit</span><span style="text-align:right">Unit Price</span><span style="text-align:right">Total</span></div>'
        +'<div id="sq-items-body-'+q.id+'"><div style="padding:8px 0;font-size:12px;color:var(--txt3)">Loading items…</div></div>'
        +'</div>';
    }

    return '<div class="sq-card" data-sq-id="'+q.id+'">'
      +'<div class="sq-card-header" onclick="sqToggleExpand(\''+q.id+'\')">'
        +'<span style="font-size:18px;color:var(--txt3)">'+(isOpen?'▾':'▸')+'</span>'
        +'<div style="flex:1;min-width:0">'
          +'<div class="sq-card-title">'+e(f['DocumentTitle']||'—')+'</div>'
          +'<div class="sq-card-meta">'+dateStr+(validStr?' · valid to '+validStr:'')+(f['OpportunityName']?' · '+e(f['OpportunityName']):'')+'</div>'
        +'</div>'
        +docLink
        +'<span class="sq-card-total">'+totalStr+'</span>'
        +'<button class="icon-btn edit" data-sq-edit="'+q.id+'" onclick="event.stopPropagation();showSqForm(\''+q.id+'\')" title="Edit">'+IC_PENCIL+'</button>'
        +'<button class="icon-btn del" data-sq-del="'+q.id+'" onclick="event.stopPropagation();deleteSq(\''+q.id+'\')" title="Delete">'+IC_TRASH+'</button>'
      +'</div>'
      +itemsHtml
    +'</div>';
  }).join('');

  body.innerHTML = formHtml + cardsHtml;

  if(sqEditId && sqEditId !== 'hidden') {
    setTimeout(function(){ document.getElementById('sq-doc-title') && document.getElementById('sq-doc-title').focus(); }, 50);
  }

  if(sqExpandedId) setTimeout(function(){ loadSqItems(sqExpandedId); }, 0);
}

function buildSqForm() {
  var isNew = !sqEditId || sqEditId === 'new';
  var q = isNew ? null : supQuotes.find(function(r){ return r.id === sqEditId; });
  var f = q ? q.fields : {};
  var currencies = ['USD','AED','EUR','GBP'];
  var curOpts = currencies.map(function(c){
    return '<option value="'+c+'"'+(( f['Currency']||'AED')===c?' selected':'')+'>'+c+'</option>';
  }).join('');

  var itemsHtml = sqFormItems.map(function(it, i){
    return '<div class="sq-line-row" id="sq-line-'+i+'">'
      +'<input type="text" placeholder="Description *" value="'+e(it.desc||'')+'" oninput="sqFormItems['+i+'].desc=this.value" style="font-size:12px">'
      +'<input type="number" placeholder="Qty" value="'+(it.qty||'')+'" oninput="sqFormItems['+i+'].qty=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
      +'<input type="text" placeholder="Unit" value="'+e(it.unit||'')+'" oninput="sqFormItems['+i+'].unit=this.value" style="font-size:12px">'
      +'<input type="number" placeholder="Unit Price" value="'+(it.unitPrice||'')+'" oninput="sqFormItems['+i+'].unitPrice=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
      +'<input type="number" placeholder="Total" value="'+(it.totalPrice||'')+'" oninput="sqFormItems['+i+'].totalPrice=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
      +'<button class="icon-btn del" onclick="sqRemoveLineItem('+i+')" style="padding:2px 4px">'+IC_TRASH+'</button>'
    +'</div>';
  }).join('');

  return '<div class="sq-form">'
    +'<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--amber);font-family:monospace;margin-bottom:10px">'+(isNew?'New Quote':'Edit Quote')+'</div>'
    +'<div class="form-grid">'
      +'<div class="field full"><label>Document Title *</label><input id="sq-doc-title" value="'+e(f['DocumentTitle']||'')+'" placeholder="e.g. Technical/Commercial Proposal v1.0"></div>'
      +'<div class="field full"><label>Document URL</label><input id="sq-doc-url" type="url" value="'+e(f['DocumentUrl']||'')+'" placeholder="https://… (SharePoint, Drive, etc.)"></div>'
      +'<div class="field"><label>Proposal Date</label><input id="sq-date" type="date" value="'+(f['ProposalDate']||'')+'"></div>'
      +'<div class="field"><label>Valid Until</label><input id="sq-valid" type="date" value="'+(f['ValidUntil']||'')+'"></div>'
      +'<div class="field"><label>Currency</label><select id="sq-currency">'+curOpts+'</select></div>'
      +'<div class="field"><label>Opportunity</label><input id="sq-opp-name" value="'+e(f['OpportunityName']||'')+'" placeholder="e.g. TAQA Distribution SR-17151"></div>'
      +'<div class="field full"><label>Notes</label><input id="sq-notes" value="'+e(f['Notes']||'')+'" placeholder="Any additional context…"></div>'
    +'</div>'
    +'<div style="margin-top:14px">'
      +'<div style="font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--txt3);font-family:monospace;font-weight:600;margin-bottom:8px">Line Items</div>'
      +'<div class="sq-line-row sq-item-row-hdr" style="display:grid;grid-template-columns:1fr 60px 60px 90px 90px 28px;gap:6px;margin-bottom:4px">'
        +'<span>Description</span><span>Qty</span><span>Unit</span><span>Unit Price</span><span>Total</span><span></span>'
      +'</div>'
      +'<div id="sq-lines-wrap">'+itemsHtml+'</div>'
      +'<div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px">'
        +'<button class="btn-ghost" onclick="sqAddLineItem()" style="font-size:12px;padding:4px 10px">+ Add Line</button>'
        +'<div style="font-size:13px;font-family:monospace;color:var(--txt)">Total: <strong id="sq-form-total">—</strong></div>'
      +'</div>'
    +'</div>'
    +'<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">'
      +'<button class="btn-cancel" onclick="hideSqForm()">Cancel</button>'
      +'<button class="btn-pri" id="sq-save-btn" onclick="saveSq()">Save Quote</button>'
    +'</div>'
  +'</div>';
}

function showSqForm(quoteId) {
  sqEditId = quoteId || 'new';
  if(quoteId) {
    var q = supQuotes.find(function(r){ return r.id === quoteId; });
    if(q && q._loadedItems) {
      sqFormItems = (q._loadedItems||[]).map(function(it){
        return {id:it.id, desc:it.fields['Description']||'', qty:it.fields['Quantity']||'', unit:it.fields['Unit']||'', unitPrice:it.fields['UnitPrice']||'', totalPrice:it.fields['TotalPrice']||''};
      });
    } else {
      sqFormItems = [{}];
      loadSqItemsForForm(quoteId);
    }
  } else {
    sqFormItems = [{}];
  }
  renderSupDetailQuotes();
}

function hideSqForm() {
  sqEditId = null;
  renderSupDetailQuotes();
}

function sqAddLineItem() {
  sqFormItems.push({});
  var wrap = document.getElementById('sq-lines-wrap');
  if(!wrap) return;
  var i = sqFormItems.length - 1;
  var row = document.createElement('div');
  row.className = 'sq-line-row';
  row.id = 'sq-line-'+i;
  row.innerHTML = '<input type="text" placeholder="Description *" oninput="sqFormItems['+i+'].desc=this.value" style="font-size:12px">'
    +'<input type="number" placeholder="Qty" oninput="sqFormItems['+i+'].qty=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
    +'<input type="text" placeholder="Unit" oninput="sqFormItems['+i+'].unit=this.value" style="font-size:12px">'
    +'<input type="number" placeholder="Unit Price" oninput="sqFormItems['+i+'].unitPrice=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
    +'<input type="number" placeholder="Total" oninput="sqFormItems['+i+'].totalPrice=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
    +'<button class="icon-btn del" onclick="sqRemoveLineItem('+i+')" style="padding:2px 4px">'+IC_TRASH+'</button>';
  wrap.appendChild(row);
  row.querySelector('input').focus();
}

function sqRemoveLineItem(idx) {
  sqFormItems.splice(idx, 1);
  var wrap = document.getElementById('sq-lines-wrap');
  if(wrap) {
    wrap.innerHTML = sqFormItems.map(function(it, i){
      return '<div class="sq-line-row" id="sq-line-'+i+'">'
        +'<input type="text" placeholder="Description *" value="'+e(it.desc||'')+'" oninput="sqFormItems['+i+'].desc=this.value" style="font-size:12px">'
        +'<input type="number" placeholder="Qty" value="'+(it.qty||'')+'" oninput="sqFormItems['+i+'].qty=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
        +'<input type="text" placeholder="Unit" value="'+e(it.unit||'')+'" oninput="sqFormItems['+i+'].unit=this.value" style="font-size:12px">'
        +'<input type="number" placeholder="Unit Price" value="'+(it.unitPrice||'')+'" oninput="sqFormItems['+i+'].unitPrice=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
        +'<input type="number" placeholder="Total" value="'+(it.totalPrice||'')+'" oninput="sqFormItems['+i+'].totalPrice=parseFloat(this.value)||0;sqCalcFormTotal()" style="font-size:12px">'
        +'<button class="icon-btn del" onclick="sqRemoveLineItem('+i+')" style="padding:2px 4px">'+IC_TRASH+'</button>'
      +'</div>';
    }).join('');
  }
  sqCalcFormTotal();
}

function sqCalcFormTotal() {
  var total = 0;
  sqFormItems.forEach(function(it){
    var line = parseFloat(it.totalPrice)||0;
    if(!line) {
      var qty = parseFloat(it.qty)||1;
      line = qty * (parseFloat(it.unitPrice)||0);
    }
    total += line;
  });
  var el = document.getElementById('sq-form-total');
  if(el) el.textContent = total ? (document.getElementById('sq-currency')||{value:'AED'}).value+' '+total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
}

async function saveSq() {
  var title = (document.getElementById('sq-doc-title')||{value:''}).value.trim();
  if(!title){ toast('Document title is required','err'); return; }
  var validItems = sqFormItems.filter(function(it){ return (it.desc||'').trim(); });
  var btn = document.getElementById('sq-save-btn');
  if(btn){ btn.disabled=true; btn.textContent='Saving…'; }
  try {
    var fields = {
      SupplierId:      drawerSupplierId,
      SupplierName:    drawerSupplierName,
      DocumentTitle:   title,
      DocumentUrl:     (document.getElementById('sq-doc-url')||{value:''}).value.trim()||null,
      ProposalDate:    (document.getElementById('sq-date')||{value:''}).value||null,
      ValidUntil:      (document.getElementById('sq-valid')||{value:''}).value||null,
      Currency:        (document.getElementById('sq-currency')||{value:'AED'}).value||'AED',
      OpportunityName: (document.getElementById('sq-opp-name')||{value:''}).value.trim()||null,
      Notes:           (document.getElementById('sq-notes')||{value:''}).value.trim()||null,
    };
    var isEdit = sqEditId && sqEditId !== 'new';
    var method = isEdit ? 'PATCH' : 'POST';
    var url    = isEdit ? WORKER_URL+'/supplier-quotes/'+sqEditId : WORKER_URL+'/supplier-quotes';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var saved = await res.json();
    var quoteId = saved.id || sqEditId;

    // Save line items: delete existing (if edit), then insert all
    if(isEdit) {
      var existRes = await fetch(WORKER_URL+'/supplier-quote-items?quote_id='+quoteId,{headers:getHeaders()});
      if(existRes.ok){
        var existData = await existRes.json();
        await Promise.all((existData.records||[]).map(function(r){
          return fetch(WORKER_URL+'/supplier-quote-items/'+r.id,{method:'DELETE',headers:getHeaders()});
        }));
      }
    }
    for(var i=0;i<validItems.length;i++){
      var it = validItems[i];
      var qty = parseFloat(it.qty)||0;
      var unitP = parseFloat(it.unitPrice)||0;
      var totP = parseFloat(it.totalPrice)||(qty&&unitP?qty*unitP:0);
      await fetch(WORKER_URL+'/supplier-quote-items',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:{
        QuoteId:     quoteId,
        Description: it.desc.trim(),
        Quantity:    qty||null,
        Unit:        (it.unit||'').trim()||null,
        UnitPrice:   unitP||null,
        TotalPrice:  totP||null,
        SortOrder:   i,
      }})});
    }

    // Reload quotes list
    var wasEdit = isEdit;
    supQuotesLoaded = false;
    sqEditId = null;
    sqExpandedId = quoteId;
    await loadSupplierQuotes(drawerSupplierId);
    toast(wasEdit?'Quote updated':'Quote saved','ok');
  } catch(err) {
    toast('Save failed: '+err.message,'err');
    if(btn){ btn.disabled=false; btn.textContent='Save Quote'; }
  }
}

async function deleteSq(quoteId) {
  if(!confirm('Delete this quote and all its line items? This cannot be undone.')) return;
  try {
    var res = await fetch(WORKER_URL+'/supplier-quotes/'+quoteId,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    supQuotes = supQuotes.filter(function(q){ return q.id !== quoteId; });
    if(sqExpandedId === quoteId) sqExpandedId = null;
    renderSupDetailQuotes();
    toast('Quote deleted','ok');
  } catch(err) { toast('Delete failed: '+err.message,'err'); }
}

function sqToggleExpand(quoteId) {
  sqExpandedId = sqExpandedId === quoteId ? null : quoteId;
  renderSupDetailQuotes();
}

async function loadSqItems(quoteId) {
  var bodyEl = document.getElementById('sq-items-body-'+quoteId);
  if(!bodyEl) return;
  try {
    var res = await fetch(WORKER_URL+'/supplier-quote-items?quote_id='+quoteId,{headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    var items = data.records||[];
    // Cache on the quote object
    var q = supQuotes.find(function(r){ return r.id === quoteId; });
    if(q) q._loadedItems = items;
    if(!items.length){
      bodyEl.innerHTML = '<div style="padding:8px 0;font-size:12px;color:var(--txt3)">No line items.</div>';
      return;
    }
    var total = 0;
    var currency = (q&&q.fields['Currency'])||'AED';
    var rowsHtml = items.map(function(it){
      var f = it.fields;
      var tot = parseFloat(f['TotalPrice'])||0;
      if(!tot && f['Quantity'] && f['UnitPrice']) tot = (parseFloat(f['Quantity'])||0)*(parseFloat(f['UnitPrice'])||0);
      total += tot;
      var fmtN = function(n){ return n ? n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—'; };
      return '<div class="sq-item-row">'
        +'<span style="color:var(--txt)">'+e(f['Description']||'—')+'</span>'
        +'<span style="text-align:right;color:var(--txt2)">'+e(String(f['Quantity']||'—'))+'</span>'
        +'<span style="color:var(--txt3)">'+e(f['Unit']||'—')+'</span>'
        +'<span style="text-align:right;font-family:monospace;color:var(--txt2)">'+fmtN(f['UnitPrice'])+'</span>'
        +'<span style="text-align:right;font-family:monospace;font-weight:600;color:var(--green)">'+fmtN(tot)+'</span>'
        +'</div>';
    }).join('');
    bodyEl.innerHTML = rowsHtml
      +'<div class="sq-item-row" style="border-top:2px solid var(--bdr);margin-top:4px;padding-top:6px">'
        +'<span style="font-weight:700;color:var(--txt)">Total</span><span></span><span></span><span></span>'
        +'<span style="text-align:right;font-family:monospace;font-weight:700;color:var(--green)">'+currency+' '+total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'</span>'
      +'</div>';
  } catch(err) {
    if(bodyEl) bodyEl.innerHTML = '<div style="padding:8px 0;font-size:12px;color:var(--red)">Failed to load items: '+e(err.message)+'</div>';
  }
}

async function loadSqItemsForForm(quoteId) {
  try {
    var res = await fetch(WORKER_URL+'/supplier-quote-items?quote_id='+quoteId,{headers:getHeaders()});
    if(!res.ok) return;
    var data = await res.json();
    sqFormItems = (data.records||[]).map(function(it){
      return {id:it.id, desc:it.fields['Description']||'', qty:it.fields['Quantity']||'', unit:it.fields['Unit']||'', unitPrice:it.fields['UnitPrice']||'', totalPrice:it.fields['TotalPrice']||''};
    });
    if(!sqFormItems.length) sqFormItems = [{}];
    renderSupDetailQuotes();
  } catch(e) {}
}

function openVendorModalFromDrawer(recordId) {
  var origClose = closeVendorModal;
  closeVendorModal = function() {
    origClose();
    closeVendorModal = origClose;
    if(drawerSupplierId) setTimeout(function(){ renderSupDetailEquipment(); }, 300);
  };
  if(vndRecords.length === 0) {
    loadVendors().then(function(){ openVendorModal(recordId); });
  } else {
    openVendorModal(recordId);
  }
}

function openDrawerAddModal(supplierId, supplierName) {
  vndJumpFilter = null;
  if(vndRecords.length === 0) {
    loadVendors().then(function(){
      showVendorModal();
      setTimeout(function(){ populateSupplierDropdown(supplierId); }, 50);
    });
  } else {
    showVendorModal();
    setTimeout(function(){ populateSupplierDropdown(supplierId); }, 50);
  }
}

// Close drawer on Escape
document.addEventListener('keydown', function(ev) {
  if(ev.key === 'Escape') {
    var _sdv=document.getElementById('sup-detail-view'); if(_sdv&&_sdv.style.display!=='none'){ closePricingDrawer(); return; }
    if(document.getElementById('vendor-modal').style.display==='flex')      { closeVendorModal(); return; }
    if(document.getElementById('contractor-modal').style.display==='flex')  { closeContractorModal(); return; }
    if(document.getElementById('supplier-modal').style.display==='flex')    { closeSupplierModal(); return; }
    if(document.getElementById('confirm-modal').style.display==='flex')     { closeConfirm(); return; }
    if(document.getElementById('edit-modal').style.display==='flex')        { closeEditModal(); return; }
    if(document.getElementById('modal').style.display==='flex')             { closeModal(); return; }
  }
});

// ================================================================
// ACTIVITY LOG
// ================================================================
var ACT_TABLE   = 'Activity%20Log';
var actRecords  = {};   // keyed by opportunity record ID
var activeTabId = 'tab-details';
var currentEditId = null;  // track which opportunity is open in edit modal
var noteAuthorCache = localStorage.getItem('mbb_author') || '';
var allUserNames = [];

function populateAuthorSelect(sel) {
  if(!sel || !allUserNames.length) return;
  var current = sel.value || userName || '';
  sel.innerHTML = '';
  allUserNames.forEach(function(n){
    var o = document.createElement('option');
    o.value = n; o.textContent = n;
    sel.appendChild(o);
  });
  if(current) sel.value = current;
}

async function loadUserNamesForSelect() {
  if(allUserNames.length) return;
  try {
    var res = await fetch(WORKER_URL+'/users?pageSize=100', {headers:getHeaders()});
    if(!res.ok) return;
    var data = await res.json();
    allUserNames = (data.records||[])
      .filter(function(r){ return r.fields.Active !== false; })
      .map(function(r){ return r.fields.Name||''; })
      .filter(Boolean)
      .sort();
    populateAuthorSelect(document.getElementById('note-author'));
  } catch(e) {}
}

function switchTab(tabId) {
  activeTabId = tabId;
  document.querySelectorAll('.modal-tab').forEach(function(t) {
    t.classList.toggle('active', t.dataset.tab === tabId);
  });
  document.querySelectorAll('.tab-pane').forEach(function(p) {
    p.classList.toggle('active', p.id === tabId);
  });
  if(tabId === 'tab-activity'       && currentEditId) loadActivityForOpportunity(currentEditId);
  if(tabId === 'tab-bidders'        && currentEditId) loadBidders(currentEditId);
  if(tabId === 'tab-oem-enquiries'  && currentEditId) loadOemEnquiries(currentEditId);
  if(tabId === 'tab-report'         && currentEditId) renderReport(currentEditId);
  if(tabId === 'tab-quotes'         && currentEditId) loadQuotes(currentEditId);
  if(tabId === 'tab-po-received'  && currentEditId) loadPOReceived(currentEditId);
  if(tabId === 'tab-po-sent'      && currentEditId) loadPOSent(currentEditId);
  if(tabId === 'tab-inv-received' && currentEditId) loadInvReceived(currentEditId);
  if(tabId === 'tab-invoices'     && currentEditId) loadInvoices(currentEditId);
}

function typeIcon(type) {
  var icons = {Update:'\ud83d\udcdd', Call:'\ud83d\udcde', Meeting:'\ud83d\udc65', Email:'\u2709\ufe0f', 'Site Visit':'\ud83d\udccd', Other:'\ud83d\udccc'};
  return icons[type] || '\ud83d\udccc';
}

function typeCls(type) {
  var map = {Update:'type-update', Call:'type-call', Meeting:'type-meeting', Email:'type-email', 'Site Visit':'type-site', Other:'type-other'};
  return map[type] || 'type-other';
}

function fmtFriendlyDate(isoStr) {
  if(!isoStr) return '';
  var d = new Date(isoStr);
  if(isNaN(d.getTime())) return isoStr;
  var months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  var day = d.getDate();
  var suffix = (day===1||day===21||day===31)?'st':(day===2||day===22)?'nd':(day===3||day===23)?'rd':'th';
  return months[d.getMonth()] + ' ' + day + suffix + ' ' + d.getFullYear();
}

function fmtActivityDate(isoStr) {
  if(!isoStr) return '';
  var d = new Date(isoStr);
  if(isNaN(d.getTime())) return isoStr;
  return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) + ' ' +
         d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
}

async function loadActivityForOpportunity(opportunityId) {
  var list = document.getElementById('activity-list');
  if(!list) return;
  list.innerHTML = '<div class="activity-empty">Loading…</div>';

  await loadUserNamesForSelect();

  try {
    // Paginate through all activity records
    var allRecs = [], offset = null;
    do {
      var url = WORKER_URL + '/activity?pageSize=100' + (offset ? '&offset=' + encodeURIComponent(offset) : '');
      var res = await fetch(url, {headers: getHeaders()});
      if(!res.ok) { var er=await res.json().catch(function(){return{};}); throw new Error((er.error&&er.error.message)||'HTTP '+res.status); }
      var data = await res.json();
      allRecs = allRecs.concat(data.records || []);
      offset = data.offset || null;
    } while(offset);

    // Filter client-side by opportunity ID, then sort newest first
    var records = allRecs.filter(function(r) {
      var opp = r.fields['Opportunity'] || [];
      return opp.indexOf(opportunityId) !== -1;
    }).sort(function(a, b) {
      var da = a.fields['Date'] || '';
      var db = b.fields['Date'] || '';
      return db < da ? -1 : db > da ? 1 : 0;
    });
    actRecords[opportunityId] = records;

    // Update badge
    var badge = document.getElementById('activity-count-badge');
    if(badge) badge.textContent = records.length > 0 ? records.length : '';

    // Set last_update_date and full note on item from most recent activity
    if(records.length > 0) {
      var latestDate = records[0].fields['Date'] || ''; // sorted desc, so first is most recent
      var item = items.find(function(i){return i._id===opportunityId;});
      if(item) {
        item.last_update_date = latestDate;
        item.last_update_full_note = records[0].fields['Note'] || '';
      }
    }

    if(records.length === 0) {
      list.innerHTML = '<div class="activity-empty">No activity yet.<br>Add the first note above.</div>';
      return;
    }

    list.innerHTML = records.map(function(r) {
      var f = r.fields;
      var type = f['Type'] || 'Update';
      return '<div class="activity-item" data-act-id="'+r.id+'">'+
        '<div class="activity-dot">'+typeIcon(type)+'</div>'+
        '<div class="activity-body">'+
          '<div class="activity-header">'+
            '<span class="activity-type '+typeCls(type)+'">'+type+'</span>'+
            '<span class="activity-author" id="act-author-display-'+r.id+'"'+(f['Author']?'':' style="display:none"')+'>'+e(f['Author']||'')+'</span>'+
            '<span class="activity-meta">'+fmtActivityDate(f['Date'])+'</span>'+
            '<button class="icon-btn edit" data-act-edit="'+r.id+'" style="opacity:1;margin-left:auto;color:var(--txt3)">'+IC_PENCIL+'</button>'+'<button class="icon-btn del" data-act-del="'+r.id+'" style="opacity:1;color:var(--txt3)">'+IC_TRASH+'</button>'+
          '</div>'+
          '<div class="activity-note" id="act-note-'+r.id+'">'+e(f['Note']||'')+'</div>'+
          '<div class="act-edit-form" id="act-edit-'+r.id+'" style="display:none;margin-top:8px">'+
            '<textarea style="width:100%;min-height:60px;margin:0;padding:8px 10px;font-size:13px;border:1px solid var(--amber);border-radius:var(--r);outline:none;resize:vertical;background:var(--bg);color:var(--txt);font-family:sans-serif" id="act-edit-text-'+r.id+'">'+e(f['Note']||'')+'</textarea>'+
            '<div style="display:flex;gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap">'+
              '<label style="font-size:11px;color:var(--txt3);white-space:nowrap">Type:</label>'+
              '<select id="act-edit-type-'+r.id+'" style="background:var(--bg);border:1px solid var(--bdr2);border-radius:var(--r);padding:5px 8px;font-size:12px;color:var(--txt);outline:none">'+
                ['Update','Call','Meeting','Email','Site Visit','Other'].map(function(t){return '<option value="'+t+'"'+(t===type?' selected':'')+'>'+t+'</option>';}).join('')+
              '</select>'+
              '<label style="font-size:11px;color:var(--txt3);white-space:nowrap">Date:</label>'+
              '<input type="date" id="act-edit-date-'+r.id+'" value="'+((f['Date']||'').substring(0,10))+'" style="background:var(--bg);border:1px solid var(--bdr2);border-radius:var(--r);padding:5px 8px;font-size:12px;color:var(--txt);outline:none;flex:1">'+
              '<label style="font-size:11px;color:var(--txt3);white-space:nowrap">By:</label>'+
              (function(){ var ca=f['Author']||''; var ns=allUserNames.length?allUserNames.slice():[]; if(ca&&ns.indexOf(ca)===-1)ns.unshift(ca); return '<select id="act-edit-author-'+r.id+'" style="background:var(--bg);border:1px solid var(--bdr2);border-radius:var(--r);padding:5px 8px;font-size:12px;color:var(--txt);outline:none;flex:1;min-width:100px">'+ns.map(function(n){return '<option value="'+e(n)+'"'+(n===ca?' selected':'')+'>'+e(n)+'</option>';}).join('')+'</select>'; })()+
              '<button class="btn-pri" style="font-size:12px;padding:5px 12px" data-act-save="'+r.id+'">Save</button>'+
              '<button class="btn-cancel" style="font-size:12px;padding:5px 12px" data-act-cancel="'+r.id+'">Cancel</button>'+
            '</div>'+
          '</div>'+
        '</div>'+
      '</div>'+
      '</div>';
    }).join('');

    // Delegation handled by global edit-modal listener
  } catch(err) {
    list.innerHTML = '<div class="activity-empty" style="color:var(--red)">Failed to load: '+err.message+'</div>';
  }
}

function toggleActivityEdit(recordId, show) {
  var noteEl = document.getElementById('act-note-'+recordId);
  var formEl = document.getElementById('act-edit-'+recordId);
  if(!noteEl || !formEl) return;
  noteEl.style.display = show ? 'none' : '';
  formEl.style.display = show ? 'block' : 'none';
  if(show) {
    var ta = document.getElementById('act-edit-text-'+recordId);
    if(ta) { ta.focus(); ta.selectionStart = ta.value.length; }
  }
}

async function saveActivityEdit(recordId) {
  var ta = document.getElementById('act-edit-text-'+recordId);
  if(!ta) return;
  var newNote = ta.value.trim();
  if(!newNote) return;

  var saveBtn = document.querySelector('[data-act-save="'+recordId+'"]');
  if(saveBtn) { saveBtn.textContent = 'Saving…'; saveBtn.disabled = true; }

  try {
    var dateEl   = document.getElementById('act-edit-date-'+recordId);
    var typeEl   = document.getElementById('act-edit-type-'+recordId);
    var authorEl = document.getElementById('act-edit-author-'+recordId);
    var editFields = {'Note': newNote};
    if(dateEl && dateEl.value) editFields['Date'] = new Date(dateEl.value).toISOString();
    if(typeEl && typeEl.value) editFields['Type'] = typeEl.value;
    if(authorEl) editFields['Author'] = authorEl.value || null;
    var res  = await fetch(WORKER_URL+'/activity/'+recordId, {method:'PATCH', headers:getHeaders(), body:JSON.stringify({fields:editFields})});
    var data = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);

    // Update local cache
    if(currentEditId && actRecords[currentEditId]) {
      var rec = actRecords[currentEditId].find(function(r){return r.id===recordId;});
      if(rec) {
        rec.fields['Note'] = newNote;
        if(dateEl && dateEl.value) rec.fields['Date'] = new Date(dateEl.value).toISOString();
        if(typeEl && typeEl.value) rec.fields['Type'] = typeEl.value;
        if(authorEl) rec.fields['Author'] = authorEl.value || null;
      }
    }

    // Re-render
    toggleActivityEdit(recordId, false);
    var noteEl = document.getElementById('act-note-'+recordId);
    if(noteEl) noteEl.textContent = newNote;
    var authorDisplayEl = document.getElementById('act-author-display-'+recordId);
    if(authorDisplayEl && authorEl) {
      authorDisplayEl.textContent = authorEl.value || '';
      authorDisplayEl.style.display = authorEl.value ? '' : 'none';
    }

    // Update Last Update in main table with latest note (silently)
    updateLastUpdateFromActivity(currentEditId);
    toast('Note updated','ok');
  } catch(err) {
    toast('Failed to update: '+err.message,'err');
    if(saveBtn) { saveBtn.textContent = 'Save'; saveBtn.disabled = false; }
  }
}

function updateLastUpdateFromActivity(opportunityId) {
  if(!opportunityId || !actRecords[opportunityId]) return;
  var sorted = actRecords[opportunityId].slice().sort(function(a,b){
    return new Date(b.fields['Date']||0) - new Date(a.fields['Date']||0);
  });
  if(!sorted.length) return;
  var latest = sorted[0].fields;
  var latestDate = latest['Date'] || '';
  var friendlyDate = latestDate ? fmtFriendlyDate(latestDate) : '';
  var noteText = latest['Note'] || '';
  var preview = friendlyDate ? friendlyDate + ' - ' + noteText : noteText;
  var item = items.find(function(i){return i._id===opportunityId;});
  if(item){
    item.last_update = preview;
    item.last_update_date = latestDate;
    item.last_update_full_note = latest['Note'] || '';
    var rec = allRecords.find(function(r){return r.id===opportunityId;});
    if(rec) rec.fields[F.LAST_UPDATE] = preview;
  }
  // Silent patch - don't show saving indicator for background update
  fetch(WORKER_URL+'/'+opportunityId, {
    method:'PATCH',
    headers:getHeaders(),
    body:JSON.stringify({fields:{[F.LAST_UPDATE]: preview}})
  }).catch(function(){});
  renderTable();
}

function deleteActivityNote(recordId) {
  pendingActivityDeleteId = recordId;
  document.getElementById('confirm-title').textContent = 'Delete note?';
  document.getElementById('confirm-body').innerHTML = 'This will permanently delete this note.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeleteActivityNote() {
  if(!pendingActivityDeleteId) return;
  var recordId = pendingActivityDeleteId;
  pendingActivityDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/activity/'+recordId, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    if(currentEditId && actRecords[currentEditId]) {
      actRecords[currentEditId] = actRecords[currentEditId].filter(function(r){return r.id!==recordId;});
    }
    await loadActivityForOpportunity(currentEditId);
    updateLastUpdateFromActivity(currentEditId);
    toast('Note deleted','ok');
  } catch(err) {
    toast('Failed to delete: '+err.message,'err');
  }
}

async function saveNote() {
  var note   = (document.getElementById('note-text').value||'').trim();
  var type   = document.getElementById('note-type').value;
  var author = (document.getElementById('note-author').value||'').trim();
  if(!note) { document.getElementById('note-text').focus(); return; }
  if(!currentEditId) return;

  var btn = document.querySelector('#tab-activity .btn-pri');
  if(btn) { btn.textContent = 'Saving…'; btn.disabled = true; }

  try {
    var fields = {
      'Opportunity': [currentEditId],
      'Date':        (document.getElementById('note-date').value ? new Date(document.getElementById('note-date').value).toISOString() : new Date().toISOString()),
      'Note':        note,
      'Type':        type,
    };
    fields['Author'] = author || null;

    var res  = await fetch(WORKER_URL+'/activity', {method:'POST', headers:getHeaders(), body:JSON.stringify({fields:fields})});
    var data = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);

    // Clear form
    document.getElementById('note-text').value = '';
    document.getElementById('note-date').value = '';

    // Reload activity
    await loadActivityForOpportunity(currentEditId);

    // Update Last Update from most recent note
    updateLastUpdateFromActivity(currentEditId);
    toast('Note added','ok');
  } catch(err) {
    toast('Failed to save note: '+err.message,'err');
  } finally {
    if(btn) { btn.textContent = '+ Add Note'; btn.disabled = false; }
  }
}

// Patch openEditModal to set currentEditId, load activity count and restore author
var _origOpenEditModal = openEditModal;
openEditModal = function(id) {
  currentEditId = id;
  activeTabId   = 'tab-details';
  _origOpenEditModal(id);
  var authorEl = document.getElementById('note-author');
  if(authorEl) {
    if(allUserNames.length) populateAuthorSelect(authorEl);
    else loadUserNamesForSelect();
  }
  // Reset tabs
  document.querySelectorAll('.modal-tab').forEach(function(t,i){t.classList.toggle('active',i===0);});
  document.querySelectorAll('.tab-pane').forEach(function(p){p.classList.toggle('active',p.id==='tab-details');});
  // Clear stale data from previous opportunity
  ['activity-list','bidders-list','oem-enquiries-list','quotes-list','invoices-list','po-received-list','po-sent-list','inv-received-list'].forEach(function(elId){
    var el = document.getElementById(elId);
    if(el) el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--txt3);font-size:13px">Loading…</div>';
  });
  var sumEls = ['quotes-summary','invoices-summary'];
  sumEls.forEach(function(elId){ var el=document.getElementById(elId); if(el) el.style.display='none'; });
  // Hide add forms from any previous modal session
  ['add-por-form','add-pos-form','add-ir-form','add-oem-form'].forEach(function(fid){
    var el = document.getElementById(fid); if(el) el.style.display='none';
  });
  poReceivedEditId = null; poSentEditId = null; invReceivedEditId = null; oemEditId = null;
  // Clear caches for this opportunity so fresh data is always fetched
  delete actRecords[id];
  delete bidderRecords[id];
  delete oemRecords[id];
  delete quoteRecords[id];
  delete invoiceRecords[id];
  delete poReceivedRecords[id];
  delete poSentRecords[id];
  delete invReceivedRecords[id];
  // Reset badges
  ['activity-count-badge','bidders-count-badge','oem-count-badge','quotes-count-badge','invoices-count-badge','po-received-count-badge','po-sent-count-badge','inv-received-count-badge'].forEach(function(bid){
    var el=document.getElementById(bid); if(el) el.textContent='';
  });
  loadActivityForOpportunity(id).then(function(){});
  loadBidders(id);
  loadOemEnquiries(id);
  if(userRole !== 'engineer' && userRole !== 'viewer') loadQuotes(id);
  if(userRole === 'admin') { loadInvoices(id); loadPOReceived(id); loadPOSent(id); loadInvReceived(id); }
};

// Also patch closeEditModal to reset currentEditId
var _origCloseEditModal = closeEditModal;
closeEditModal = function() {
  currentEditId = null;
  _origCloseEditModal();
};

// Global delegation on stable modal element (handles both activity and bidders)
document.getElementById('edit-modal').addEventListener('click', function(ev) {
  // Activity
  var editBtn = ev.target.closest('[data-act-edit]');
  if(editBtn) { toggleActivityEdit(editBtn.dataset.actEdit, true); return; }
  var saveBtn = ev.target.closest('[data-act-save]');
  if(saveBtn) { saveActivityEdit(saveBtn.dataset.actSave); return; }
  var cancelBtn = ev.target.closest('[data-act-cancel]');
  if(cancelBtn) { toggleActivityEdit(cancelBtn.dataset.actCancel, false); return; }
  var delBtn = ev.target.closest('[data-act-del]');
  if(delBtn) { deleteActivityNote(delBtn.dataset.actDel); return; }
  // Bidders
  var bidEdit = ev.target.closest('[data-bid-edit]');
  if(bidEdit) { openEditBidder(bidEdit.dataset.bidEdit); return; }
  var bidDel  = ev.target.closest('[data-bid-del]');
  if(bidDel)  { deleteBidder(bidDel.dataset.bidDel); return; }
  // OEM Enquiries
  var oemEdit = ev.target.closest('[data-oem-edit]');
  if(oemEdit) { openEditOem(oemEdit.dataset.oemEdit); return; }
  var oemDel  = ev.target.closest('[data-oem-del]');
  if(oemDel)  { deleteOemEnquiry(oemDel.dataset.oemDel); return; }
  // Quotes
  var qteEdit = ev.target.closest('[data-qte-edit]');
  if(qteEdit) { openEditQuote(qteEdit.dataset.qteEdit); return; }
  var qteDel  = ev.target.closest('[data-qte-del]');
  if(qteDel)  { deleteQuote(qteDel.dataset.qteDel); return; }
  // Invoices (Sent)
  var invEdit = ev.target.closest('[data-inv-edit]');
  if(invEdit) { openEditInvoice(invEdit.dataset.invEdit); return; }
  var invDel  = ev.target.closest('[data-inv-del]');
  if(invDel)  { deleteInvoice(invDel.dataset.invDel); return; }
  // PO Received
  var porEdit = ev.target.closest('[data-por-edit]');
  if(porEdit) { openEditPOR(porEdit.dataset.porEdit); return; }
  var porDel  = ev.target.closest('[data-por-del]');
  if(porDel)  { deletePOR(porDel.dataset.porDel); return; }
  // PO Sent
  var posEdit = ev.target.closest('[data-pos-edit]');
  if(posEdit) { openEditPOS(posEdit.dataset.posEdit); return; }
  var posDel  = ev.target.closest('[data-pos-del]');
  if(posDel)  { deletePOS(posDel.dataset.posDel); return; }
  // Invoice Received
  var irEdit  = ev.target.closest('[data-ir-edit]');
  if(irEdit)  { openEditIR(irEdit.dataset.irEdit); return; }
  var irDel   = ev.target.closest('[data-ir-del]');
  if(irDel)   { deleteIR(irDel.dataset.irDel); return; }
});

// ── Contractors Export ────────────────────────────────────────────
function exportContractors() {
  var rows = ctrRecords.slice().sort(function(a,b){
    return (a.fields['Company Name']||'').localeCompare(b.fields['Company Name']||'');
  });
  var now = new Date();
  var dateStr = now.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});
  var html = '<!DOCTYPE html><html><head><meta charset="UTF-8">'+
    '<title>mBELLAb Contractors</title>'+
    '<style>'+
      'body{font-family:Helvetica Neue,Arial,sans-serif;font-size:12px;color:#1c2128;padding:32px;max-width:960px;margin:0 auto}'+
      'h1{font-size:20px;font-weight:600;margin-bottom:4px}'+
      '.sub{font-size:11px;color:#8c959f;margin-bottom:24px}'+
      'table{width:100%;border-collapse:collapse}'+
      'th{font-size:10px;text-transform:uppercase;letter-spacing:0.7px;color:#57606a;padding:8px 10px;text-align:left;border-bottom:2px solid #eaeef2;font-weight:600}'+
      'td{padding:8px 10px;border-bottom:1px solid #eaeef2;vertical-align:top}'+
      'tr:nth-child(even) td{background:#f6f8fa}'+
      'a{color:#0969da;text-decoration:none}'+
      '@media print{body{padding:16px}}'+
    '</style></head><body>'+
    '<h1>mBELLAb &mdash; Contractors</h1>'+
    '<div class="sub">Exported '+dateStr+' &nbsp;&middot;&nbsp; '+rows.length+' contractors</div>'+
    '<table><thead><tr>'+
      '<th>Company Name</th><th>Contacts</th><th>Website</th><th>Comments</th>'+
    '</tr></thead><tbody>'+
    rows.map(function(r){
      var f=r.fields;
      var contacts=[];
      try{contacts=JSON.parse(f['Contacts JSON']||'[]');}catch(ex){}
      if(!contacts.length && (f['Contact Name']||f['Contact Number']||f['Contact Email'])){
        contacts=[{name:f['Contact Name']||'',phone:f['Contact Number']||'',email:f['Contact Email']||''}];
      }
      var contactsHtml=contacts.length?contacts.map(function(c){
        var parts=[];
        if(c.name) parts.push('<b>'+e(c.name)+'</b>');
        if(c.phone) parts.push(e(c.phone));
        if(c.email) parts.push('<a href="mailto:'+e(c.email)+'">'+e(c.email)+'</a>');
        return parts.join(' &middot; ');
      }).join('<br>'):'—';
      return '<tr>'+
        '<td><b>'+e(f['Company Name']||'')+'</b></td>'+
        '<td>'+contactsHtml+'</td>'+
        '<td>'+(f['Website']?'<a href="'+e(f['Website'])+'" target="_blank">'+e((f['Website']||'').replace(/^https?:\/\//,''))+'</a>':'—')+'</td>'+
        '<td>'+e(f['Comments']||'')+'</td>'+
      '</tr>'+notesRow;
    }).join('')+
    '</tbody></table>';
}

// ================================================================
// BIDDERS
// ================================================================
var bidderRecords  = {};  // keyed by opportunity ID
var bidderEditId   = null;

function showAddBidderForm() {
  bidderEditId = null;
  document.getElementById('add-bidder-form').style.display = 'block';
  document.getElementById('bidder-comments').value = '';
  document.getElementById('bidder-boq-received').value = '';
  document.getElementById('bidder-offer-sent').value = '';
  document.getElementById('bidder-status-sel').value = 'Bidding';
  if(ctrRecords.length === 0) {
    loadContractors().then(function(){ populateBidderContractorDropdown(null); });
  } else {
    populateBidderContractorDropdown(null);
  }
}

function populateBidderContractorDropdown(selectedId) {
  // Populate contractor dropdown
  var sel = document.getElementById('bidder-contractor-sel');
  var names = ctrRecords
    .map(function(r){ return {id: r.id, name: r.fields['Company Name']||''}; })
    .filter(function(c){ return c.name; })
    .sort(function(a,b){ return a.name.localeCompare(b.name); });
  sel.innerHTML = '<option value="">— Select Contractor —</option>' +
    names.map(function(c){
      return '<option value="'+c.id+'"'+(c.id===selectedId?' selected':'')+'>'+e(c.name)+'</option>';
    }).join('');
}

function hideAddBidderForm() {
  document.getElementById('add-bidder-form').style.display = 'none';
  bidderEditId = null;
}

async function loadBidders(opportunityId) {
  var list = document.getElementById('bidders-list');
  if(!list) return;

  try {
    var url = WORKER_URL + '/bidders?pageSize=100';
    var res = await fetch(url, {headers: getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    var all = data.records || [];
    // Filter client-side by opportunity
    var records = all.filter(function(r){
      return (r.fields['Opportunity']||[]).indexOf(opportunityId) !== -1;
    });
    bidderRecords[opportunityId] = records;

    // Update badge
    var badge = document.getElementById('bidders-count-badge');
    if(badge) badge.textContent = records.length > 0 ? records.length : '';

    renderBiddersList(opportunityId);
  } catch(err) {
    if(list) list.innerHTML = '<div style="color:var(--red);font-size:13px;padding:16px 0">Failed to load bidders: '+err.message+'</div>';
  }
}

function statusBadgeStyle(status) {
  var map = {
    'Bidding':     'background:var(--blue-bg);color:var(--blue);border:1px solid var(--blue-bdr)',
    'Won':         'background:var(--green-bg);color:var(--green);border:1px solid var(--green-bdr)',
    'Lost':        'background:var(--red-bg);color:var(--red);border:1px solid var(--red-bdr)',
    'Withdrawn':   'background:var(--grey-bg);color:var(--txt2);border:1px solid var(--grey-bdr)',
    'Asked':       'background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bdr)',
    'Bid Sent':    'background:var(--green-bg);color:var(--green);border:1px solid var(--green-bdr)',
    'Not Bidding': 'background:var(--grey-bg);color:var(--txt2);border:1px solid var(--grey-bdr)',
    'No Response': 'background:var(--grey-bg);color:var(--txt2);border:1px solid var(--grey-bdr)',
  };
  return map[status] || map['Bidding'];
}

function renderBiddersList(opportunityId) {
  var list = document.getElementById('bidders-list');
  if(!list) return;
  var records = bidderRecords[opportunityId] || [];

  if(records.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:40px 0;color:var(--txt3);font-size:13px">No bidders added yet.<br>Use the button above to add one.</div>';
    return;
  }

  records = records.slice().sort(function(a, b) {
    var aId = (a.fields['Contractor']||[])[0] || null;
    var bId = (b.fields['Contractor']||[])[0] || null;
    var aRec = aId ? ctrRecords.find(function(r){ return r.id===aId; }) : null;
    var bRec = bId ? ctrRecords.find(function(r){ return r.id===bId; }) : null;
    var aName = (aRec ? (aRec.fields['Company Name']||'') : '').toLowerCase();
    var bName = (bRec ? (bRec.fields['Company Name']||'') : '').toLowerCase();
    return aName < bName ? -1 : aName > bName ? 1 : 0;
  });

  var COLS = 'display:grid;grid-template-columns:1.4fr 1fr 110px 110px 1.8fr 80px;align-items:center';
  var TH   = 'padding:5px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace';
  var ROW  = COLS+';border-bottom:1px solid var(--bdr)';
  var CELL = 'padding:10px 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0';
  list.innerHTML = '<div style="width:100%;font-size:12px">'+
    '<div style="'+COLS+';border-bottom:2px solid var(--bdr2)">'+
      '<div style="'+TH+'">Contractor</div>'+
      '<div style="'+TH+'">Status</div>'+
      '<div style="'+TH+'">BOQ Received</div>'+
      '<div style="'+TH+'">Our Offer Sent</div>'+
      '<div style="'+TH+'">Comments</div>'+
      '<div></div>'+
    '</div>'+
    records.map(function(r){
      var f = r.fields;
      var ctrId  = (f['Contractor']||[])[0] || null;
      var ctrRec = ctrId ? ctrRecords.find(function(r){ return r.id===ctrId; }) : null;
      var cName  = ctrRec ? (ctrRec.fields['Company Name']||'Unknown') : (f['Contractor']||'—');
      var status = f['Status']||'Bidding';
      var boqDate   = f['BOQ Received'] ? fmtDate(f['BOQ Received']) : '';
      var offerDate = f['Offer Sent']   ? fmtDate(f['Offer Sent'])   : '';
      function dateBadge(date, cls) {
        if(date) return '<span style="font-size:11px;font-family:monospace;padding:2px 6px;border-radius:4px;background:var(--'+cls+'-bg);color:var(--'+cls+')">'+e(date)+'</span>';
        return '<span style="color:var(--txt3)">—</span>';
      }
      return '<div style="'+ROW+'" data-bid-id="'+r.id+'">'+
        '<div style="'+CELL+';font-weight:500;color:var(--txt)" title="'+e(cName)+'">'+e(cName)+'</div>'+
        '<div style="padding:10px 8px">'+
          '<span style="font-size:10px;font-family:monospace;padding:2px 8px;border-radius:20px;font-weight:600;'+statusBadgeStyle(status)+'">'+status+'</span>'+
        '</div>'+
        '<div style="padding:10px 8px;white-space:nowrap">'+dateBadge(boqDate,'green')+'</div>'+
        '<div style="padding:10px 8px;white-space:nowrap">'+dateBadge(offerDate,'blue')+'</div>'+
        '<div style="'+CELL+';color:var(--txt2)" title="'+e(f['Comments']||'')+'">'+e(f['Comments']||'')+'</div>'+
        '<div style="padding:10px 8px;text-align:right;white-space:nowrap">'+
          '<button class="icon-btn edit" data-bid-edit="'+r.id+'" style="opacity:1">'+IC_PENCIL+'</button>'+
          '<button class="icon-btn del" data-bid-del="'+r.id+'" style="opacity:1">'+IC_TRASH+'</button>'+
        '</div>'+
      '</div>';
    }).join('')+
  '</div>';

  // Delegation handled by global edit-modal listener below
}

function openEditBidder(recordId) {
  var opp = currentEditId;
  var rec = (bidderRecords[opp]||[]).find(function(r){ return r.id===recordId; });
  if(!rec) return;
  bidderEditId = recordId;
  var f = rec.fields;
  var cName = (f['Company Name (from Contractor)']||[])[0] || '';
  // Show form
  document.getElementById('add-bidder-form').style.display = 'block';
  document.getElementById('bidder-status-sel').value = f['Status']||'Bidding';
  document.getElementById('bidder-comments').value  = f['Comments']||'';
  document.getElementById('bidder-boq-received').value = f['BOQ Received']||'';
  document.getElementById('bidder-offer-sent').value   = f['Offer Sent']||'';
  // Populate and select contractor
  var sel = document.getElementById('bidder-contractor-sel');
  var linkedId = (f['Contractor']||[])[0] || '';
  populateBidderContractorDropdown(linkedId);
}

async function saveBidder() {
  var sel      = document.getElementById('bidder-contractor-sel');
  var ctrId    = sel.value;
  var status   = document.getElementById('bidder-status-sel').value;
  var comments = document.getElementById('bidder-comments').value.trim();
  var boqDate   = document.getElementById('bidder-boq-received').value || null;
  var offerDate = document.getElementById('bidder-offer-sent').value   || null;

  if(!ctrId) { sel.focus(); return; }

  var savedEditId = bidderEditId;
  hideAddBidderForm();

  var fields = {
    'Opportunity':  [currentEditId],
    'Contractor':   [ctrId],
    'Status':       status,
    'BOQ Received': boqDate,
    'Offer Sent':   offerDate,
  };
  fields['Comments'] = comments || null;

  try {
    var url    = savedEditId ? WORKER_URL+'/bidders/'+savedEditId : WORKER_URL+'/bidders';
    var method = savedEditId ? 'PATCH' : 'POST';
    var res    = await fetch(url, {method:method, headers:getHeaders(), body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    await loadBidders(currentEditId);
    toast((savedEditId?'Bidder updated':'Bidder added'),'ok');
  } catch(err) {
    toast('Failed: '+err.message,'err');
  }
}

var pendingBidderDeleteId = null;

function deleteBidder(recordId) {
  pendingBidderDeleteId = recordId;
  document.getElementById('confirm-title').textContent = 'Remove bidder?';
  document.getElementById('confirm-body').innerHTML = 'This will remove this contractor from the bidders list.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeleteBidder() {
  if(!pendingBidderDeleteId) return;
  var recordId = pendingBidderDeleteId;
  pendingBidderDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/bidders/'+recordId, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    await loadBidders(currentEditId);
    toast('Bidder removed','ok');
  } catch(err) {
    toast('Failed: '+err.message,'err');
  }
}

// ================================================================
// OEM ENQUIRIES
// ================================================================
var oemRecords = {};  // keyed by opportunity ID
var oemEditId  = null;

function showAddOemForm() {
  oemEditId = null;
  document.getElementById('add-oem-form').style.display = 'block';
  document.getElementById('oem-date-sent').value     = '';
  document.getElementById('oem-date-received').value = '';
  document.getElementById('oem-offer-price').value   = '';
  document.getElementById('oem-notes').value         = '';
  if(supRecords.length === 0) {
    loadSuppliers().then(function(){ populateOemSupplierDropdown(null); });
  } else {
    populateOemSupplierDropdown(null);
  }
}

function populateOemSupplierDropdown(selectedId) {
  var sel = document.getElementById('oem-supplier-sel');
  if(!sel) return;
  var names = supRecords
    .map(function(r){ return {id: r.id, name: r.fields['Supplier Name']||''}; })
    .filter(function(s){ return s.name; })
    .sort(function(a,b){ return a.name.localeCompare(b.name); });
  sel.innerHTML = '<option value="">— Select OEM —</option>' +
    names.map(function(s){
      return '<option value="'+s.id+'"'+(s.id===selectedId?' selected':'')+'>'+e(s.name)+'</option>';
    }).join('');
}

function hideAddOemForm() {
  document.getElementById('add-oem-form').style.display = 'none';
  oemEditId = null;
}

async function loadOemEnquiries(opportunityId) {
  var list = document.getElementById('oem-enquiries-list');
  if(!list) return;
  try {
    var [res] = await Promise.all([
      fetch(WORKER_URL + '/oem-enquiries?pageSize=100', {headers: getHeaders()}),
      supRecords.length === 0 ? loadSuppliers() : Promise.resolve(),
    ]);
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    var all  = data.records || [];
    var records = all.filter(function(r){
      return (r.fields['Opportunity']||[]).indexOf(opportunityId) !== -1;
    });
    oemRecords[opportunityId] = records;
    var badge = document.getElementById('oem-count-badge');
    if(badge) badge.textContent = records.length > 0 ? records.length : '';
    renderOemList(opportunityId);
  } catch(err) {
    if(list) list.innerHTML = '<div style="color:var(--red);font-size:13px;padding:16px 0">Failed to load OEM enquiries: '+err.message+'</div>';
  }
}

function renderOemList(opportunityId) {
  var list = document.getElementById('oem-enquiries-list');
  if(!list) return;
  var records = oemRecords[opportunityId] || [];

  if(records.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:40px 0;color:var(--txt3);font-size:13px">No OEM enquiries recorded yet.<br>Use the button above to add one.</div>';
    return;
  }

  records = records.slice().sort(function(a,b){
    var ad = a.fields['Date Sent']||'';
    var bd = b.fields['Date Sent']||'';
    return ad < bd ? -1 : ad > bd ? 1 : 0;
  });

  var COLS = 'display:grid;grid-template-columns:1.5fr 120px 120px 150px 2fr 80px;align-items:center';
  var TH   = 'padding:5px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace';
  var ROW  = COLS+';border-bottom:1px solid var(--bdr)';
  var CELL = 'padding:10px 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0';

  list.innerHTML = '<div style="width:100%;font-size:12px">'+
    '<div style="'+COLS+';border-bottom:2px solid var(--bdr2)">'+
      '<div style="'+TH+'">OEM</div>'+
      '<div style="'+TH+'">Sent</div>'+
      '<div style="'+TH+'">Received</div>'+
      '<div style="'+TH+'">Offer Price</div>'+
      '<div style="'+TH+'">Notes</div>'+
      '<div></div>'+
    '</div>'+
    records.map(function(r){
      var f = r.fields;
      var supId  = (f['Supplier']||[])[0] || null;
      var supRec = supId ? supRecords.find(function(s){ return s.id===supId; }) : null;
      var supName = supRec ? (supRec.fields['Supplier Name']||'Unknown') : '—';
      var sent     = f['Date Sent']     ? fmtDate(f['Date Sent'])     : '—';
      var received = f['Date Received'] ? fmtDate(f['Date Received']) : '';
      var price    = f['Offer Price']   != null ? 'AED '+Number(f['Offer Price']).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';

      var statusStyle, statusLabel;
      if(received) {
        statusStyle = 'font-size:10px;font-family:monospace;padding:2px 7px;border-radius:4px;white-space:nowrap;background:var(--green-bg);color:var(--green)';
        statusLabel = received;
      } else {
        statusStyle = 'font-size:10px;font-family:monospace;padding:2px 7px;border-radius:4px;white-space:nowrap;background:var(--amber-bg);color:var(--amber)';
        statusLabel = 'Awaiting';
      }

      return '<div style="'+ROW+'" data-oem-id="'+r.id+'">'+
        '<div style="'+CELL+';font-weight:500;color:var(--txt)" title="'+e(supName)+'">'+e(supName)+'</div>'+
        '<div style="'+CELL+';font-family:monospace;color:var(--txt2)">'+e(sent)+'</div>'+
        '<div style="padding:10px 8px"><span style="'+statusStyle+'">'+e(statusLabel)+'</span></div>'+
        '<div style="'+CELL+';font-family:monospace;color:var(--txt)">'+e(price)+'</div>'+
        '<div style="'+CELL+';color:var(--txt2)" title="'+e(f['Notes']||'')+'">'+e(f['Notes']||'')+'</div>'+
        '<div style="padding:10px 8px;text-align:right;white-space:nowrap">'+
          '<button class="icon-btn edit" data-oem-edit="'+r.id+'" style="opacity:1">'+IC_PENCIL+'</button>'+
          '<button class="icon-btn del" data-oem-del="'+r.id+'" style="opacity:1">'+IC_TRASH+'</button>'+
        '</div>'+
      '</div>';
    }).join('')+
  '</div>';
}

function openEditOem(recordId) {
  var rec = (oemRecords[currentEditId]||[]).find(function(r){ return r.id===recordId; });
  if(!rec) return;
  oemEditId = recordId;
  var f = rec.fields;
  document.getElementById('add-oem-form').style.display = 'block';
  document.getElementById('oem-date-sent').value     = f['Date Sent']||'';
  document.getElementById('oem-date-received').value = f['Date Received']||'';
  document.getElementById('oem-offer-price').value   = f['Offer Price']!=null ? f['Offer Price'] : '';
  document.getElementById('oem-notes').value         = f['Notes']||'';
  var supId = (f['Supplier']||[])[0] || null;
  if(supRecords.length === 0) {
    loadSuppliers().then(function(){ populateOemSupplierDropdown(supId); });
  } else {
    populateOemSupplierDropdown(supId);
  }
}

async function saveOemEnquiry() {
  var supSel    = document.getElementById('oem-supplier-sel');
  var supId     = supSel.value;
  var dateSent  = document.getElementById('oem-date-sent').value || null;
  var dateRecv  = document.getElementById('oem-date-received').value || null;
  var priceRaw  = document.getElementById('oem-offer-price').value;
  var price     = priceRaw !== '' ? parseFloat(priceRaw) : null;
  var notes     = document.getElementById('oem-notes').value.trim() || null;

  if(!supId) { supSel.focus(); return; }

  var savedEditId = oemEditId;
  hideAddOemForm();

  var fields = {
    'Opportunity':   [currentEditId],
    'Supplier':      [supId],
    'Date Sent':     dateSent,
    'Date Received': dateRecv,
    'Offer Price':   price,
    'Notes':         notes,
  };

  try {
    var url    = savedEditId ? WORKER_URL+'/oem-enquiries/'+savedEditId : WORKER_URL+'/oem-enquiries';
    var method = savedEditId ? 'PATCH' : 'POST';
    var res    = await fetch(url, {method:method, headers:getHeaders(), body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    await loadOemEnquiries(currentEditId);
    toast((savedEditId ? 'OEM enquiry updated' : 'OEM enquiry added'), 'ok');
  } catch(err) {
    toast('Failed: '+err.message, 'err');
  }
}

var pendingOemDeleteId = null;

function deleteOemEnquiry(recordId) {
  pendingOemDeleteId = recordId;
  document.getElementById('confirm-title').textContent = 'Remove OEM enquiry?';
  document.getElementById('confirm-body').innerHTML = 'This will remove this OEM enquiry.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeleteOemEnquiry() {
  if(!pendingOemDeleteId) return;
  var recordId = pendingOemDeleteId;
  pendingOemDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/oem-enquiries/'+recordId, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    await loadOemEnquiries(currentEditId);
    toast('OEM enquiry removed', 'ok');
  } catch(err) {
    toast('Failed: '+err.message, 'err');
  }
}

// ================================================================
// REPORT
// ================================================================

var _nextStepsSaveTimer = null;

function saveNextStepsDebounced() {
  clearTimeout(_nextStepsSaveTimer);
  _nextStepsSaveTimer = setTimeout(saveNextSteps, 800);
}

async function saveNextSteps() {
  var text = (document.getElementById('report-next-steps').value||'').trim();
  var item = items.find(function(i){ return i._id === currentEditId; });
  if(!item) return;
  if(item.next_steps === text) return;
  item.next_steps = text;
  setSave('saving');
  try {
    await patchRecord(currentEditId, {[F.NEXT_STEPS]: text || null});
    setSave('saved');
  } catch(err) {
    setSave('err');
  }
}

function _rptBidders(opportunityId) {
  return (bidderRecords[opportunityId] || []).slice().sort(function(a, b) {
    var aId = (a.fields['Contractor']||[])[0];
    var bId = (b.fields['Contractor']||[])[0];
    var aR  = aId ? ctrRecords.find(function(r){return r.id===aId;}) : null;
    var bR  = bId ? ctrRecords.find(function(r){return r.id===bId;}) : null;
    return ((aR&&aR.fields['Company Name'])||'').localeCompare((bR&&bR.fields['Company Name'])||'');
  });
}

function _rptOems(opportunityId) {
  return (oemRecords[opportunityId] || []).slice().sort(function(a, b) {
    return (a.fields['Date Sent']||'').localeCompare(b.fields['Date Sent']||'');
  });
}

function buildReportHtml(opportunityId, nextSteps) {
  var item = items.find(function(i){ return i._id === opportunityId; });
  if(!item) return null;
  var srNo     = item.sr_no    || '';
  var projName = item.project  || '—';
  var client   = item.client   || '—';
  var status   = item.status   || '—';
  var deadline = item.deadline ? fmtDate(item.deadline) : '—';
  var proposal = item.proposal ? fmtDate(item.proposal) : '—';
  var today    = new Date().toLocaleDateString('en-GB', {day:'2-digit', month:'long', year:'numeric'});
  var bidders  = _rptBidders(opportunityId);
  var oems     = _rptOems(opportunityId);
  var quotes   = quoteRecords[opportunityId] || [];

  function td(content, extra) { return '<td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:13px;'+(extra||'')+'">'+content+'</td>'; }
  function th(content) { return '<th style="padding:6px 12px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:#6b7280;font-weight:600;border-bottom:2px solid #e5e7eb">'+content+'</th>'; }
  function secHead(title, count) { return '<h3 style="margin:28px 0 10px;font-size:12px;font-family:monospace;text-transform:uppercase;letter-spacing:.8px;color:#6b7280;border-bottom:1px solid #e5e7eb;padding-bottom:6px">'+title+(count!==undefined?' ('+count+')':'')+'</h3>'; }

  var confirmedB = bidders.filter(function(r){ var st=r.fields['Status']||'Bidding'; return st==='Bidding'||st==='Bid Sent'; }).length;
  var askedB     = bidders.filter(function(r){ return (r.fields['Status']||'')==='Asked'; }).length;
  var declinedB  = bidders.filter(function(r){ var st=r.fields['Status']||''; return st==='Not Bidding'||st==='Withdrawn'||st==='No Response'; }).length;
  var oemResp    = oems.filter(function(r){ return !!r.fields['Date Received']; }).length;
  var daysLeft   = null;
  if(item.deadline){ var _dl=new Date(item.deadline+'T00:00:00'); var _dn=new Date(); _dn.setHours(0,0,0,0); daysLeft=Math.round((_dl-_dn)/86400000); }
  var dlColorE   = daysLeft===null?'rgba(255,255,255,.6)':daysLeft<0?'#fca5a5':daysLeft<=7?'#fcd34d':'#fff';
  var descPartsE = [];
  if(bidders.length===0){descPartsE.push('No contractors have been engaged yet.');}
  else{var _bP=[];if(confirmedB>0)_bP.push(confirmedB+' '+(confirmedB===1?'contractor':'contractors')+' confirmed');if(askedB>0)_bP.push(askedB+' awaiting response');if(declinedB>0)_bP.push(declinedB+' declined');descPartsE.push(_bP.join(' · ')+'.');}
  if(oems.length>0) descPartsE.push(oems.length+' OEM '+(oems.length===1?'enquiry':'enquiries')+' sent'+(oemResp>0?', '+oemResp+' responded':'')+'. ');
  if(daysLeft!==null){if(daysLeft<0)descPartsE.push('Deadline was '+Math.abs(daysLeft)+' days ago.');else if(daysLeft===0)descPartsE.push('Deadline is today.');else descPartsE.push('Deadline is in '+daysLeft+' days.');}
  var _bSub=[]; if(askedB>0)_bSub.push(askedB+' invited'); if(declinedB>0)_bSub.push(declinedB+' declined'); if(_bSub.length===0&&bidders.length>0)_bSub.push(bidders.length+' engaged');
  var EKL = 'color:rgba(255,255,255,.5);font-size:10px;font-family:monospace;text-transform:uppercase;letter-spacing:.7px;margin-bottom:3px';
  var EKN = 'color:#fff;font-size:24px;font-weight:700;line-height:1;margin-bottom:2px';
  var EKS = 'color:rgba(255,255,255,.6);font-size:11px';
  var emailKpiCells = [
    '<td style="padding:0 24px 0 0;vertical-align:top;border-right:1px solid rgba(255,255,255,.15)">',
      '<div style="'+EKL+'">Deadline</div>',
      deadline!=='—'
        ? '<div style="color:'+dlColorE+';font-size:17px;font-weight:700;line-height:1;margin-bottom:2px">'+e(deadline)+'</div><div style="color:'+dlColorE+';font-size:11px">'+(daysLeft<0?Math.abs(daysLeft)+' days overdue':daysLeft===0?'Due today':daysLeft+' days left')+'</div>'
        : '<div style="color:rgba(255,255,255,.4);font-size:17px;font-weight:700">—</div>',
    '</td>',
    '<td style="padding:0 24px;vertical-align:top;border-right:1px solid rgba(255,255,255,.15)">',
      '<div style="'+EKL+'">Confirmed Bidders</div>',
      '<div style="'+EKN+'">'+confirmedB+'</div>',
      '<div style="'+EKS+'">'+((_bSub.join(' · '))||'none yet')+'</div>',
    '</td>',
    '<td style="padding:0 '+(quotes.length>0?'24px':'0')+';vertical-align:top'+(quotes.length>0?';border-right:1px solid rgba(255,255,255,.15)':'')+'">'  ,
      '<div style="'+EKL+'">OEM Enquiries</div>',
      '<div style="'+EKN+'">'+oems.length+'</div>',
      '<div style="'+EKS+'">'+(oems.length===0?'none sent':oemResp>0?oemResp+' responded':'awaiting responses')+'</div>',
    '</td>',
    quotes.length>0 ? '<td style="padding:0 0 0 0;vertical-align:top"><div style="'+EKL+'">Quotes</div><div style="'+EKN+'">'+quotes.length+'</div><div style="'+EKS+'">submitted</div></td>' : ''
  ].join('');

  var bidderRows = bidders.map(function(r) {
    var bf    = r.fields;
    var ctrId = (bf['Contractor']||[])[0]||null;
    var ctrR  = ctrId ? ctrRecords.find(function(c){return c.id===ctrId;}) : null;
    var cName = ctrR ? (ctrR.fields['Company Name']||'Unknown') : '—';
    var st    = bf['Status']||'Bidding';
    var boq   = bf['BOQ Received'] ? fmtDate(bf['BOQ Received']) : '—';
    var offer = bf['Offer Sent']   ? fmtDate(bf['Offer Sent'])   : '—';
    var stColors = {'Bidding':'#1d4ed8','Won':'#15803d','Lost':'#b91c1c','Withdrawn':'#6b7280','Asked':'#b45309','Bid Sent':'#15803d','Not Bidding':'#6b7280','No Response':'#6b7280'};
    var stBg     = {'Bidding':'#eff6ff','Won':'#f0fdf4','Lost':'#fef2f2','Withdrawn':'#f9fafb','Asked':'#fffbeb','Bid Sent':'#f0fdf4','Not Bidding':'#f9fafb','No Response':'#f9fafb'};
    return '<tr>'+td('<b>'+e(cName)+'</b>')+td('<span style="font-size:11px;font-family:monospace;padding:2px 8px;border-radius:20px;background:'+(stBg[st]||'#f9fafb')+';color:'+(stColors[st]||'#6b7280')+';font-weight:600">'+e(st)+'</span>')+td(e(boq),'font-family:monospace;color:#6b7280')+td(e(offer),'font-family:monospace;color:#6b7280')+'</tr>';
  }).join('');

  var oemRows = oems.map(function(r) {
    var of    = r.fields;
    var supId = (of['Supplier']||[])[0]||null;
    var supR  = supId ? supRecords.find(function(s){return s.id===supId;}) : null;
    var sName = supR ? (supR.fields['Supplier Name']||'Unknown') : '—';
    var sent  = of['Date Sent']     ? fmtDate(of['Date Sent'])     : '—';
    var recv  = of['Date Received'] ? fmtDate(of['Date Received']) : '';
    var price = of['Offer Price']!=null ? 'AED '+Number(of['Offer Price']).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
    var notes = of['Notes']||'';
    var rLabel=recv||'Awaiting'; var rColor=recv?'#15803d':'#b45309'; var rBg=recv?'#f0fdf4':'#fffbeb';
    return '<tr>'+td('<b>'+e(sName)+'</b>')+td(e(sent),'font-family:monospace;color:#6b7280')+td('<span style="font-size:11px;font-family:monospace;padding:2px 7px;border-radius:4px;background:'+rBg+';color:'+rColor+'">'+e(rLabel)+'</span>')+td(e(price),'font-family:monospace')+td(e(notes),'color:#6b7280')+'</tr>';
  }).join('');

  var quoteRows = quotes.map(function(r) {
    var qf=r.fields;
    var amount=qf['Quote Amount']!=null?'AED '+Number(qf['Quote Amount']).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
    var dated=qf['Date Submitted']?fmtDate(qf['Date Submitted']):'—';
    return '<tr>'+td('<b>'+e(qf['Name']||'—')+'</b>')+td(e(amount),'font-family:monospace')+td(e(dated),'font-family:monospace;color:#6b7280')+td(e(qf['Status']||'—'),'color:#6b7280')+'</tr>';
  }).join('');

  return [
    '<div style="font-family:\'Helvetica Neue\',Arial,sans-serif;max-width:700px;margin:0 auto;color:#111827">',
    '<div style="background:#5c1f25;padding:20px 28px;border-radius:8px 8px 0 0">',
    '<div style="color:rgba(255,255,255,.6);font-size:11px;font-family:monospace;letter-spacing:.8px;text-transform:uppercase">Opportunity Report · '+today+(srNo?' · SR-'+e(srNo):'')+'</div>',
    '<table style="border-collapse:collapse;margin-top:16px"><tr>'+emailKpiCells+'</tr></table>',
    descPartsE.length ? '<div style="color:rgba(255,255,255,.7);font-size:12px;line-height:1.65;margin-top:12px;padding-top:12px;border-top:1px solid rgba(255,255,255,.15)">'+descPartsE.join(' ')+'</div>' : '',
    '</div>',
    '<div style="background:#fff;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px;padding:24px 28px">',
    secHead('Bidders',bidders.length),
    bidders.length?'<table style="width:100%;border-collapse:collapse"><thead><tr>'+th('Contractor')+th('Status')+th('BOQ Received')+th('Offer Sent')+'</tr></thead><tbody>'+bidderRows+'</tbody></table>':'<p style="color:#9ca3af;font-size:13px;margin:4px 0">No bidders recorded.</p>',
    secHead('OEM Enquiries',oems.length),
    oems.length?'<table style="width:100%;border-collapse:collapse"><thead><tr>'+th('OEM')+th('Sent')+th('Response')+th('Offer Price')+th('Notes')+'</tr></thead><tbody>'+oemRows+'</tbody></table>':'<p style="color:#9ca3af;font-size:13px;margin:4px 0">No OEM enquiries recorded.</p>',
    quotes.length?secHead('Quotes Submitted',quotes.length)+'<table style="width:100%;border-collapse:collapse"><thead><tr>'+th('Quote')+th('Amount')+th('Submitted')+th('Status')+'</tr></thead><tbody>'+quoteRows+'</tbody></table>':'',
    nextSteps?secHead('Next Steps')+'<p style="font-size:13px;color:#374151;line-height:1.6;white-space:pre-wrap;margin:4px 0">'+e(nextSteps)+'</p>':'',
    '<p style="margin-top:28px;font-size:11px;color:#9ca3af;border-top:1px solid #f3f4f6;padding-top:14px">Generated by mBELLAb Operations Portal</p>',
    '</div></div>'
  ].join('');
}

function renderReport(opportunityId) {
  var container = document.getElementById('report-content');
  if(!container) return;
  var item = items.find(function(i){ return i._id === opportunityId; });
  if(!item) { container.innerHTML = '<div style="color:var(--txt3);text-align:center;padding:40px">No data available.</div>'; return; }

  var srNo     = item.sr_no    || '';
  var projName = item.project  || '—';
  var client   = item.client   || '—';
  var status   = item.status   || '—';
  var deadline = item.deadline ? fmtDate(item.deadline) : '—';
  var proposal = item.proposal ? fmtDate(item.proposal) : '—';
  var today    = new Date().toLocaleDateString('en-GB', {day:'2-digit', month:'long', year:'numeric'});

  var bidders = _rptBidders(opportunityId);
  var oems    = _rptOems(opportunityId);
  var quotes  = quoteRecords[opportunityId] || [];

  var SEC  = 'font-size:11px;font-family:monospace;letter-spacing:.7px;text-transform:uppercase;color:var(--txt3);border-bottom:1px solid var(--bdr);padding-bottom:6px;margin-bottom:12px;margin-top:0';
  var CELL = 'padding:7px 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0';
  var TH   = 'padding:4px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace';

  var html = '';

  // ── Header ──────────────────────────────────────────────────────
  var _confirmedB = bidders.filter(function(r){ var st=r.fields['Status']||'Bidding'; return st==='Bidding'||st==='Bid Sent'; }).length;
  var _askedB     = bidders.filter(function(r){ return (r.fields['Status']||'')==='Asked'; }).length;
  var _declinedB  = bidders.filter(function(r){ var st=r.fields['Status']||''; return st==='Not Bidding'||st==='Withdrawn'||st==='No Response'; }).length;
  var _oemResp    = oems.filter(function(r){ return !!r.fields['Date Received']; }).length;
  var _daysLeft   = null;
  if(item.deadline){ var _dl2=new Date(item.deadline+'T00:00:00'); var _dn2=new Date(); _dn2.setHours(0,0,0,0); _daysLeft=Math.round((_dl2-_dn2)/86400000); }
  var _dlColor    = _daysLeft===null?'var(--txt3)':_daysLeft<0?'#b91c1c':_daysLeft<=7?'var(--amber)':'var(--txt)';
  var _descParts  = [];
  if(bidders.length===0){_descParts.push('No contractors have been engaged yet.');}
  else{var _bP2=[];if(_confirmedB>0)_bP2.push(_confirmedB+' '+(+_confirmedB===1?'contractor':'contractors')+' confirmed');if(_askedB>0)_bP2.push(_askedB+' awaiting response');if(_declinedB>0)_bP2.push(_declinedB+' declined');_descParts.push(_bP2.join(' · ')+'.');}
  if(oems.length>0) _descParts.push(oems.length+' OEM '+(oems.length===1?'enquiry':'enquiries')+' sent'+(_oemResp>0?', '+_oemResp+' responded':'')+'. ');
  if(_daysLeft!==null){if(_daysLeft<0)_descParts.push('Deadline was '+Math.abs(_daysLeft)+' days ago.');else if(_daysLeft===0)_descParts.push('Deadline is today.');else _descParts.push('Deadline is in '+_daysLeft+' days.');}
  var _bSub2=[]; if(_askedB>0)_bSub2.push(_askedB+' invited'); if(_declinedB>0)_bSub2.push(_declinedB+' declined'); if(_bSub2.length===0&&bidders.length>0)_bSub2.push(bidders.length+' engaged');
  var CARD='background:var(--bg2);border:1px solid var(--bdr2);border-radius:var(--r);padding:12px 14px';
  var KL='font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;margin-bottom:3px';
  var KN='font-size:22px;font-weight:700;color:var(--txt);line-height:1.1;margin-bottom:2px';
  var KS='font-size:11px;color:var(--txt3)';
  html += '<div style="margin-bottom:20px">';
  html += '<div style="font-size:10px;font-family:monospace;color:var(--txt3);letter-spacing:.7px;text-transform:uppercase;margin-bottom:10px">Opportunity Report · '+today+(srNo?' · SR-'+e(srNo):'')+'</div>';
  html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin-bottom:12px">';
  html += '<div style="'+CARD+'"><div style="'+KL+'">Deadline</div>';
  if(deadline!=='—'){ html += '<div style="font-size:16px;font-weight:700;color:'+_dlColor+';line-height:1.1;margin-bottom:2px">'+e(deadline)+'</div><div style="font-size:11px;color:'+_dlColor+'">'+(_daysLeft<0?Math.abs(_daysLeft)+' days overdue':_daysLeft===0?'Due today':_daysLeft+' days left')+'</div>'; }
  else { html += '<div style="'+KN+';color:var(--txt3)">—</div><div style="'+KS+'">Not set</div>'; }
  html += '</div>';
  html += '<div style="'+CARD+'"><div style="'+KL+'">Confirmed Bidders</div><div style="'+KN+'">'+_confirmedB+'</div><div style="'+KS+'">'+(_bSub2.join(' · ')||'none engaged')+'</div></div>';
  html += '<div style="'+CARD+'"><div style="'+KL+'">OEM Enquiries</div><div style="'+KN+'">'+oems.length+'</div><div style="'+KS+'">'+(oems.length===0?'none sent':_oemResp>0?_oemResp+' responded':'awaiting responses')+'</div></div>';
  if(quotes.length>0){ html += '<div style="'+CARD+'"><div style="'+KL+'">Quotes Submitted</div><div style="'+KN+'">'+quotes.length+'</div><div style="'+KS+'">proposal'+(quotes.length===1?'':'s')+' sent</div></div>'; }
  html += '</div>';
  if(_descParts.length>0){ html += '<div style="font-size:12px;color:var(--txt2);line-height:1.65;padding:10px 14px;background:var(--bg2);border:1px solid var(--bdr2);border-radius:var(--r)">'+_descParts.join(' ')+'</div>'; }
  html += '</div>';

  // ── Bidders ──────────────────────────────────────────────────────
  html += '<div style="margin-bottom:20px"><div style="'+SEC+'">Bidders ('+bidders.length+')</div>';
  if(bidders.length === 0) {
    html += '<div style="color:var(--txt3);font-size:13px;padding:4px 0">No bidders recorded.</div>';
  } else {
    var BC = 'display:grid;grid-template-columns:1.8fr 1fr 110px 110px;align-items:center';
    html += '<div style="font-size:12px"><div style="'+BC+';border-bottom:1px solid var(--bdr2)">';
    html += '<div style="'+TH+'">Contractor</div><div style="'+TH+'">Status</div><div style="'+TH+'">BOQ</div><div style="'+TH+'">Offer Sent</div></div>';
    html += bidders.map(function(r) {
      var bf    = r.fields;
      var ctrId = (bf['Contractor']||[])[0]||null;
      var ctrR  = ctrId ? ctrRecords.find(function(c){return c.id===ctrId;}) : null;
      var cName = ctrR ? (ctrR.fields['Company Name']||'Unknown') : '—';
      var st    = bf['Status']||'Bidding';
      var boq   = bf['BOQ Received'] ? fmtDate(bf['BOQ Received']) : '—';
      var offer = bf['Offer Sent']   ? fmtDate(bf['Offer Sent'])   : '—';
      return '<div style="'+BC+';border-bottom:1px solid var(--bdr)">'+
        '<div style="'+CELL+';font-weight:500;color:var(--txt)" title="'+e(cName)+'">'+e(cName)+'</div>'+
        '<div style="padding:7px 8px"><span style="font-size:10px;font-family:monospace;padding:2px 8px;border-radius:20px;font-weight:600;'+statusBadgeStyle(st)+'">'+st+'</span></div>'+
        '<div style="'+CELL+';font-family:monospace;color:var(--txt2)">'+e(boq)+'</div>'+
        '<div style="'+CELL+';font-family:monospace;color:var(--txt2)">'+e(offer)+'</div></div>';
    }).join('')+'</div>';
  }
  html += '</div>';

  // ── OEM Enquiries ────────────────────────────────────────────────
  html += '<div style="margin-bottom:20px"><div style="'+SEC+'">OEM Enquiries ('+oems.length+')</div>';
  if(oems.length === 0) {
    html += '<div style="color:var(--txt3);font-size:13px;padding:4px 0">No OEM enquiries recorded.</div>';
  } else {
    var OC = 'display:grid;grid-template-columns:1.6fr 110px 120px 130px 1.8fr;align-items:center';
    html += '<div style="font-size:12px"><div style="'+OC+';border-bottom:1px solid var(--bdr2)">';
    html += '<div style="'+TH+'">OEM</div><div style="'+TH+'">Sent</div><div style="'+TH+'">Response</div><div style="'+TH+'">Offer Price</div><div style="'+TH+'">Notes</div></div>';
    html += oems.map(function(r) {
      var of    = r.fields;
      var supId = (of['Supplier']||[])[0]||null;
      var supR  = supId ? supRecords.find(function(s){return s.id===supId;}) : null;
      var sName = supR ? (supR.fields['Supplier Name']||'Unknown') : '—';
      var sent  = of['Date Sent']     ? fmtDate(of['Date Sent'])     : '—';
      var recv  = of['Date Received'] ? fmtDate(of['Date Received']) : '';
      var price = of['Offer Price']!=null ? 'AED '+Number(of['Offer Price']).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
      var notes = of['Notes']||'';
      var rStyle = recv
        ? 'font-size:10px;font-family:monospace;padding:2px 7px;border-radius:4px;background:var(--green-bg);color:var(--green)'
        : 'font-size:10px;font-family:monospace;padding:2px 7px;border-radius:4px;background:var(--amber-bg);color:var(--amber)';
      return '<div style="'+OC+';border-bottom:1px solid var(--bdr)">'+
        '<div style="'+CELL+';font-weight:500;color:var(--txt)" title="'+e(sName)+'">'+e(sName)+'</div>'+
        '<div style="'+CELL+';font-family:monospace;color:var(--txt2);white-space:nowrap">'+e(sent)+'</div>'+
        '<div style="padding:7px 8px;white-space:nowrap"><span style="'+rStyle+'">'+e(recv||'Awaiting')+'</span></div>'+
        '<div style="'+CELL+';font-family:monospace;color:var(--txt);white-space:nowrap">'+e(price)+'</div>'+
        '<div style="'+CELL+';color:var(--txt2)" title="'+e(notes)+'">'+e(notes)+'</div></div>';
    }).join('')+'</div>';
  }
  html += '</div>';

  // ── Quotes ───────────────────────────────────────────────────────
  if(quotes.length > 0) {
    html += '<div style="margin-bottom:20px"><div style="'+SEC+'">Quotes Submitted ('+quotes.length+')</div>';
    var QC = 'display:grid;grid-template-columns:2fr 140px 110px 1fr;align-items:center';
    html += '<div style="font-size:12px"><div style="'+QC+';border-bottom:1px solid var(--bdr2)">';
    html += '<div style="'+TH+'">Quote</div><div style="'+TH+'">Amount</div><div style="'+TH+'">Submitted</div><div style="'+TH+'">Status</div></div>';
    html += quotes.map(function(r) {
      var qf    = r.fields;
      var amount = qf['Quote Amount']!=null ? 'AED '+Number(qf['Quote Amount']).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
      var dated  = qf['Date Submitted'] ? fmtDate(qf['Date Submitted']) : '—';
      return '<div style="'+QC+';border-bottom:1px solid var(--bdr)">'+
        '<div style="'+CELL+';font-weight:500;color:var(--txt)">'+e(qf['Name']||'—')+'</div>'+
        '<div style="'+CELL+';font-family:monospace;color:var(--txt);white-space:nowrap">'+e(amount)+'</div>'+
        '<div style="'+CELL+';font-family:monospace;color:var(--txt2);white-space:nowrap">'+e(dated)+'</div>'+
        '<div style="'+CELL+';color:var(--txt2)">'+e(qf['Status']||'—')+'</div></div>';
    }).join('')+'</div>';
    html += '</div>';
  }

  container.innerHTML = html;

  var ta = document.getElementById('report-next-steps');
  if(ta && ta.value === '') ta.value = item.next_steps || '';
}

function copyReportText() {
  var nextSteps = (document.getElementById('report-next-steps').value||'').trim();
  var html = buildReportHtml(currentEditId, nextSteps);
  if(!html) { toast('No opportunity data', 'err'); return; }
  var item = items.find(function(i){ return i._id === currentEditId; });
  var srNo     = item.sr_no    || '';
  var projName = item.project  || '—';
  var client   = item.client   || '—';
  var status   = item.status   || '—';
  var deadline = item.deadline ? fmtDate(item.deadline) : '—';
  var proposal = item.proposal ? fmtDate(item.proposal) : '—';
  var today    = new Date().toLocaleDateString('en-GB', {day:'2-digit', month:'long', year:'numeric'});
  var plain = 'Opportunity Report — '+today+'\n'+(srNo?'SR-'+srNo+' · ':'')+projName+'\nClient: '+client+'   |   Status: '+status+'   |   Deadline: '+deadline+'\n'+(proposal!=='—'?'Proposal Submitted: '+proposal+'\n':'');
  if(nextSteps) plain += '\nNext Steps:\n'+nextSteps+'\n';
  try {
    navigator.clipboard.write([new ClipboardItem({
      'text/html':  new Blob([html],  {type:'text/html'}),
      'text/plain': new Blob([plain], {type:'text/plain'})
    })]).then(function(){
      toast('Copied — paste directly into your email', 'ok');
    }).catch(function(){
      navigator.clipboard.writeText(plain).then(function(){ toast('Copied as plain text', 'ok'); });
    });
  } catch(err) {
    navigator.clipboard.writeText(plain).then(function(){ toast('Copied as plain text', 'ok'); });
  }
}

async function emailReport() {
  var nextSteps = (document.getElementById('report-next-steps').value||'').trim();
  var html = buildReportHtml(currentEditId, nextSteps);
  if(!html) { toast('No opportunity data', 'err'); return; }
  var item    = items.find(function(i){ return i._id === currentEditId; });
  var srNo    = item ? (item.sr_no || '') : '';
  var today   = new Date().toLocaleDateString('en-GB', {day:'2-digit', month:'long', year:'numeric'});
  var subject = 'Opportunity Report'+(srNo?' — SR-'+srNo:'')+' — '+today;
  try {
    toast('Sending…');
    var res  = await fetch(WORKER_URL+'/send-report', {method:'POST', headers:getHeaders(), body:JSON.stringify({subject:subject, html:html})});
    var data = await res.json();
    if(!res.ok) throw new Error(data.error||'HTTP '+res.status);
    toast('Report sent to management', 'ok');
  } catch(err) {
    toast('Failed to send: '+err.message, 'err');
  }
}

// ================================================================
// QUOTE TRACKER
// ================================================================
var quoteRecords     = {};  // keyed by opportunity ID
var quoteItemRecords = {};  // keyed by quote record ID
var quoteEditId      = null;
var quoteFormItems   = [];  // [{tmpId, desc, qty, amount}] — live form state
var _qfItemCounter   = 0;

function addQuoteFormItem(desc, qty, amount) {
  quoteFormItems.push({tmpId:'qi_'+(++_qfItemCounter), desc:desc||'', qty:qty||'', amount:amount||''});
  renderQuoteFormItems();
  var wrap = document.getElementById('qf-items-wrap');
  if(wrap){ var inputs=wrap.querySelectorAll('input[data-qi-desc]'); if(inputs.length) inputs[inputs.length-1].focus(); }
}

function removeQuoteFormItem(tmpId) {
  quoteFormItems = quoteFormItems.filter(function(it){ return it.tmpId!==tmpId; });
  renderQuoteFormItems();
}

function qfItemDesc(el, tmpId) {
  var it = quoteFormItems.find(function(i){ return i.tmpId===tmpId; });
  if(it) it.desc = el.value;
}

function qfItemQty(el, tmpId) {
  var it = quoteFormItems.find(function(i){ return i.tmpId===tmpId; });
  if(it) it.qty = el.value;
}

function qfItemAmt(el, tmpId) {
  var it = quoteFormItems.find(function(i){ return i.tmpId===tmpId; });
  if(it){ it.amount=el.value; calcQuoteFormTotal(); }
}

function calcQuoteFormTotal() {
  var total = quoteFormItems.reduce(function(t,it){ return t+(parseFloat(it.amount)||0); },0);
  var el = document.getElementById('qf-total');
  if(el) el.textContent = 'AED '+total.toLocaleString('en-AE',{minimumFractionDigits:2,maximumFractionDigits:2});
  return total;
}

function renderQuoteFormItems() {
  var wrap = document.getElementById('qf-items-wrap');
  if(!wrap) return;
  if(quoteFormItems.length === 0){
    wrap.innerHTML='<div style="color:var(--txt3);font-size:12px;padding:6px 0">No items yet.</div>';
    calcQuoteFormTotal(); return;
  }
  wrap.innerHTML = quoteFormItems.map(function(it){
    var tid = it.tmpId;
    return '<div style="display:flex;gap:6px;align-items:center;margin-bottom:5px">'
      +'<input data-qi-desc="'+tid+'" style="flex:1;padding:6px 10px;border:1px solid var(--bdr2);border-radius:var(--r);font-size:13px;background:var(--bg);color:var(--txt);font-family:inherit;outline:none;min-width:0" placeholder="Description" value="'+e(it.desc)+'" oninput="qfItemDesc(this,\''+tid+'\')">'
      +'<input data-qi-qty="'+tid+'" type="number" step="1" min="0" style="width:65px;padding:6px 10px;border:1px solid var(--bdr2);border-radius:var(--r);font-size:13px;background:var(--bg);color:var(--txt);font-family:inherit;outline:none;text-align:right;flex-shrink:0" placeholder="Qty" value="'+(it.qty||'')+'" oninput="qfItemQty(this,\''+tid+'\')">'
      +'<input data-qi-amt="'+tid+'" type="number" step="0.01" style="width:130px;padding:6px 10px;border:1px solid var(--bdr2);border-radius:var(--r);font-size:13px;background:var(--bg);color:var(--txt);font-family:inherit;outline:none;text-align:right;flex-shrink:0" placeholder="Amount" value="'+(it.amount||'')+'" oninput="qfItemAmt(this,\''+tid+'\')">'
      +'<button class="icon-btn del" onclick="removeQuoteFormItem(\''+tid+'\')" style="flex-shrink:0;opacity:.7">'+IC_TRASH+'</button>'
      +'</div>';
  }).join('');
  calcQuoteFormTotal();
}

function showAddQuoteForm() {
  quoteEditId = null;
  quoteFormItems = [];
  document.getElementById('qf-desc').value    = '';
  document.getElementById('qf-awarded').value = '';
  document.getElementById('qf-notes').value   = '';
  document.getElementById('qf-link').value    = '';
  document.getElementById('qf-date').value    = new Date().toISOString().substring(0,10);
  document.getElementById('qf-status').value  = 'Submitted';
  addQuoteFormItem();
  document.getElementById('add-quote-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('qf-desc').focus(); }, 50);
}

function hideAddQuoteForm() {
  document.getElementById('add-quote-form').style.display = 'none';
  quoteEditId = null;
}

async function loadQuotes(opportunityId) {
  var list = document.getElementById('quotes-list');
  if(!list) return;
  try {
    var url = WORKER_URL+'/quotes?pageSize=100';
    var res = await fetch(url, {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    var all  = data.records||[];
    var recs = all.filter(function(r){
      return (r.fields['Opportunity']||[]).indexOf(opportunityId) !== -1;
    });
    quoteRecords[opportunityId] = recs;
    // Load line items for these quotes
    if(recs.length > 0) {
      var ids = recs.map(function(r){ return r.id; });
      var formula = ids.length===1
        ? '{QuoteId}=\''+ids[0]+'\''
        : 'OR('+ids.map(function(id){ return '{QuoteId}=\''+id+'\''; }).join(',')+')';
      try {
        var iRes = await fetch(WORKER_URL+'/quote-items?pageSize=100&filterByFormula='+encodeURIComponent(formula), {headers:getHeaders()});
        if(iRes.ok){
          var iData = await iRes.json();
          var tmp = {};
          (iData.records||[]).forEach(function(r){
            var qid = r.fields['QuoteId']||'';
            if(!tmp[qid]) tmp[qid]=[];
            tmp[qid].push(r);
          });
          quoteItemRecords = tmp;
        }
      } catch(e){}
    }
    var badge = document.getElementById('quotes-count-badge');
    if(badge) badge.textContent = recs.length > 0 ? recs.length : '';
    renderQuotesList(opportunityId);
  } catch(err) {
    if(list) list.innerHTML = '<div style="color:var(--red);font-size:13px;padding:16px 0">Failed to load quotes: '+err.message+'</div>';
  }
}

function fmtAED(val) {
  if(!val && val!==0) return '—';
  var n = parseFloat(val);
  if(isNaN(n)) return '—';
  return 'AED '+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}

function quoteStatusStyle(s) {
  var map = {
    'Submitted':'background:var(--blue-bg);color:var(--blue);border:1px solid var(--blue-bdr)',
    'Awarded':  'background:var(--green-bg);color:var(--green);border:1px solid var(--green-bdr)',
    'Lost':     'background:var(--red-bg);color:var(--red);border:1px solid var(--red-bdr)',
    'Pending':  'background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bdr)',
  };
  return map[s]||map['Pending'];
}

function renderQuotesList(opportunityId) {
  var list = document.getElementById('quotes-list');
  var sumEl = document.getElementById('quotes-summary');
  if(!list) return;
  var recs = (quoteRecords[opportunityId]||[]).slice().sort(function(a,b){
    var da = a.fields['Date Submitted']||'';
    var db = b.fields['Date Submitted']||'';
    return da < db ? 1 : da > db ? -1 : 0;
  });

  // Summary bar
  if(recs.length > 0 && sumEl) {
    var totalQ = recs.filter(function(r){ var s=r.fields['Status']||''; return s!=='Lost'&&s!=='Rejected'; }).reduce(function(t,r){ return t+(parseFloat(r.fields['Quote Amount'])||0); },0);
    var totalA = recs.reduce(function(t,r){ return t+(parseFloat(r.fields['Awarded Amount'])||0); },0);
    var awarded = recs.filter(function(r){ return r.fields['Status']==='Awarded'; }).length;
    sumEl.style.display = 'flex';
    sumEl.innerHTML = [
      {label:'Total Quoted',   val:fmtAED(totalQ), cls:'color:var(--txt)'},
      {label:'Total Awarded',  val:fmtAED(totalA), cls:'color:var(--green);font-weight:600'},
      {label:'Awarded',        val:awarded+' / '+recs.length, cls:'color:var(--txt2)'},
    ].map(function(k){
      return '<div style="display:flex;flex-direction:column;gap:2px">'+
        '<div style="font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace">'+k.label+'</div>'+
        '<div style="font-size:15px;'+k.cls+'">'+k.val+'</div>'+
      '</div>';
    }).join('');
  } else if(sumEl) {
    sumEl.style.display = 'none';
  }

  if(recs.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:40px 0;color:var(--txt3);font-size:13px">No quotes yet. Use the button above to add one.</div>';
    return;
  }

  // Card layout — one card per quote
  list.innerHTML = recs.map(function(r){
    var f = r.fields;
    var status = f['Status']||'';
    var statusColors = {
      'Submitted':  'background:var(--blue-bg);color:var(--blue)',
      'Awarded':    'background:var(--green-bg);color:var(--green)',
      'Not Awarded':'background:var(--grey-bg);color:var(--txt3)',
      'Rejected':    'background:var(--red-bg);color:var(--red)',
      'Lost':        'background:var(--red-bg);color:var(--red)',
      'Draft':      'background:var(--amber-bg);color:var(--amber)',
    };
    var sc = statusColors[status] || 'background:var(--bg2);color:var(--txt3)';
    var dateStr = f['Date Submitted'] ? new Date(f['Date Submitted']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '—';
    var items = (quoteItemRecords[r.id]||[]).slice().sort(function(a,b){
      return (a.fields['SortOrder']||0)-(b.fields['SortOrder']||0);
    });
    var itemsHtml = '';
    if(items.length > 0){
      itemsHtml = '<div style="margin-top:10px;border-top:1px solid var(--bdr);padding-top:8px;display:flex;flex-direction:column;gap:3px">'
        +items.map(function(it){
          var amt = parseFloat(it.fields['Amount'])||0;
          var qty = it.fields['Quantity'];
          var qtyStr = (qty!=null&&qty!=='') ? '<span style="font-family:monospace;color:var(--txt3);white-space:nowrap;flex-shrink:0;margin-right:8px">×'+qty+'</span>' : '';
          return '<div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;align-items:center">'
            +'<span style="color:var(--txt2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">'+e(it.fields['Description']||'')+'</span>'
            +qtyStr
            +'<span style="font-family:monospace;color:var(--txt);white-space:nowrap;flex-shrink:0">'+fmtAED(amt)+'</span>'
            +'</div>';
        }).join('')
        +'</div>';
    }
    return '<div style="border:1px solid var(--bdr2);border-radius:var(--r);padding:12px 14px;margin-bottom:8px;background:var(--bg)">'+
      '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:6px">'+
        '<div style="flex:1;min-width:0">'+
          '<div style="font-weight:600;font-size:13px;color:var(--txt);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+e(f['Description']||'—')+'</div>'+
          (f['Notes']?'<div style="font-size:11px;color:var(--txt3);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+e(f['Notes'])+'</div>':'')+
        '</div>'+
        '<div style="display:flex;gap:4px;flex-shrink:0">'+
          '<button class="icon-btn edit" data-q-edit="'+r.id+'" title="Edit" style="opacity:1">'+IC_PENCIL+'</button>'+
          '<button class="icon-btn" data-q-dup="'+r.id+'" title="Duplicate" style="opacity:1">'+IC_COPY+'</button>'+
          '<button class="icon-btn del" data-q-del="'+r.id+'" title="Delete" style="opacity:1">'+IC_TRASH+'</button>'+
        '</div>'+
      '</div>'+
      itemsHtml+
      '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:8px">'+
        '<span style="font-size:11px;padding:2px 7px;border-radius:20px;font-family:monospace;font-weight:600;'+sc+'">'+e(status)+'</span>'+
        '<span style="font-size:12px;font-family:monospace;color:var(--txt2)">Total: <b>'+fmtAED(parseFloat(f['Quote Amount'])||0)+'</b></span>'+
        (parseFloat(f['Awarded Amount'])>0?'<span style="font-size:12px;font-family:monospace;color:var(--green)">Awarded: <b>'+fmtAED(parseFloat(f['Awarded Amount']))+'</b></span>':'')+
        '<span style="font-size:11px;color:var(--txt3)">'+dateStr+'</span>'+
        (f['SharePoint Link']?'<a href="'+e(f['SharePoint Link'])+'" target="_blank" rel="noopener" style="color:var(--blue);display:inline-flex;align-items:center" title="SharePoint">'+IC_DOCS+'</a>':'')+
        '<button class="btn-ghost" data-q-letter="'+r.id+'" style="font-size:11px;padding:3px 9px;margin-left:auto">&#128196; Quote Letter</button>'+
      '</div>'+
    '</div>';
  }).join('');

  // Delegation
  list.onclick = function(ev){
    var eb = ev.target.closest('[data-q-edit]');
    var db = ev.target.closest('[data-q-del]');
    var lb = ev.target.closest('[data-q-letter]');
    var cb = ev.target.closest('[data-q-dup]');
    if(eb){ openEditQuote(eb.dataset.qEdit); return; }
    if(db){ deleteQuote(db.dataset.qDel); return; }
    if(lb){ showQuoteLetterModal(lb.dataset.qLetter); return; }
    if(cb){ duplicateQuote(cb.dataset.qDup); return; }
  };
}

function openEditQuote(recordId) {
  var rec = (quoteRecords[currentEditId]||[]).find(function(r){ return r.id===recordId; });
  if(!rec) return;
  quoteEditId = recordId;
  var f = rec.fields;
  document.getElementById('qf-desc').value    = f['Description']||'';
  document.getElementById('qf-awarded').value = f['Awarded Amount']||'';
  document.getElementById('qf-date').value    = (f['Date Submitted']||'').substring(0,10);
  document.getElementById('qf-status').value  = f['Status']||'Pending';
  document.getElementById('qf-notes').value   = f['Notes']||'';
  document.getElementById('qf-link').value    = f['SharePoint Link']||'';
  var existing = (quoteItemRecords[recordId]||[]).slice().sort(function(a,b){
    return (a.fields['SortOrder']||0)-(b.fields['SortOrder']||0);
  });
  quoteFormItems = existing.length > 0
    ? existing.map(function(r){ return {tmpId:'qi_'+(++_qfItemCounter), desc:r.fields['Description']||'', qty:r.fields['Quantity']!=null?r.fields['Quantity']:'', amount:r.fields['Amount']||''}; })
    : [{tmpId:'qi_'+(++_qfItemCounter), desc:'', qty:'', amount:''}];
  renderQuoteFormItems();
  document.getElementById('add-quote-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('qf-desc').focus(); }, 50);
}

async function saveQuote() {
  var desc = document.getElementById('qf-desc').value.trim();
  if(!desc){ document.getElementById('qf-desc').focus(); return; }
  var validItems = quoteFormItems.filter(function(it){ return it.desc.trim()||(parseFloat(it.amount)||0)>0; });
  var total = validItems.reduce(function(t,it){ return t+(parseFloat(it.amount)||0); },0);
  var savedId = quoteEditId;
  var a = parseFloat(document.getElementById('qf-awarded').value);
  var d = document.getElementById('qf-date').value;
  var n = document.getElementById('qf-notes').value.trim();
  var status = document.getElementById('qf-status').value;
  hideAddQuoteForm();
  var fields = {
    'Opportunity':    [currentEditId],
    'Description':    desc,
    'Status':         status,
    'Quote Amount':   total > 0 ? total : null,
    'Awarded Amount': (!isNaN(a) && a > 0) ? a : null,
    'Date Submitted': d || null,
    'Notes':          n || null,
    'SharePoint Link': document.getElementById('qf-link').value.trim() || null,
  };
  try {
    var url    = savedId ? WORKER_URL+'/quotes/'+savedId : WORKER_URL+'/quotes';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url, {method:method, headers:getHeaders(), body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    var quoteId = savedId || data.id;
    // Delete old items then recreate
    var oldItems = quoteItemRecords[quoteId]||[];
    if(oldItems.length > 0){
      await Promise.all(oldItems.map(function(r){
        return fetch(WORKER_URL+'/quote-items/'+r.id, {method:'DELETE', headers:getHeaders()});
      }));
    }
    if(validItems.length > 0){
      await Promise.all(validItems.map(function(it,idx){
        return fetch(WORKER_URL+'/quote-items', {method:'POST', headers:getHeaders(),
          body:JSON.stringify({fields:{QuoteId:quoteId, SortOrder:idx+1, Description:it.desc.trim(), Quantity:parseFloat(it.qty)||null, Amount:parseFloat(it.amount)||0}})
        });
      }));
    }
    await loadQuotes(currentEditId);
    loadAllQuotes();
    toast((savedId?'Quote updated':'Quote added'),'ok');
  } catch(err) {
    toast('Failed: '+err.message,'err');
  }
}

var pendingQuoteDeleteId = null;

function deleteQuote(recordId) {
  pendingQuoteDeleteId = recordId;
  document.getElementById('confirm-title').textContent = 'Delete quote?';
  document.getElementById('confirm-body').innerHTML    = 'This will permanently delete this quote record.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeleteQuote() {
  if(!pendingQuoteDeleteId) return;
  var id = pendingQuoteDeleteId; pendingQuoteDeleteId = null;
  closeConfirm();
  try {
    var oldItems = quoteItemRecords[id]||[];
    if(oldItems.length > 0){
      await Promise.all(oldItems.map(function(r){
        return fetch(WORKER_URL+'/quote-items/'+r.id, {method:'DELETE', headers:getHeaders()});
      }));
    }
    var res = await fetch(WORKER_URL+'/quotes/'+id, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    await loadQuotes(currentEditId);
    loadAllQuotes();
    toast('Quote deleted','ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

async function duplicateQuote(recordId) {
  var rec = (quoteRecords[currentEditId]||[]).find(function(r){ return r.id===recordId; });
  if(!rec) return;
  var f = rec.fields;
  try {
    toast('Duplicating…');
    var res = await fetch(WORKER_URL+'/quotes', {method:'POST', headers:getHeaders(), body:JSON.stringify({fields:{
      'Opportunity':  [currentEditId],
      'Description':  'Copy of '+(f['Description']||''),
      'Status':       'Draft',
      'Quote Amount': f['Quote Amount']||null,
      'Notes':        f['Notes']||null,
    }})});
    var data = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    var newId = data.id;
    var items = (quoteItemRecords[recordId]||[]).slice().sort(function(a,b){
      return (a.fields['SortOrder']||0)-(b.fields['SortOrder']||0);
    });
    if(items.length > 0){
      await Promise.all(items.map(function(it){
        return fetch(WORKER_URL+'/quote-items', {method:'POST', headers:getHeaders(), body:JSON.stringify({fields:{
          QuoteId:     newId,
          SortOrder:   it.fields['SortOrder']||0,
          Description: it.fields['Description']||'',
          Quantity:    it.fields['Quantity']||null,
          Amount:      it.fields['Amount']||0,
        }})});
      }));
    }
    await loadQuotes(currentEditId);
    toast('Quote duplicated','ok');
  } catch(err) { toast('Failed to duplicate: '+err.message,'err'); }
}

// ================================================================
// DUPLICATE OPPORTUNITY
// ================================================================
async function duplicateOpportunity(id) {
  var item = items.find(function(i){ return i._id===id; });
  if(!item) return;
  var rec  = allRecords.find(function(r){ return r.id===id; });
  if(!rec) return;
  var f    = rec.fields;
  // Build next SR number
  var maxSr = Math.max.apply(null, items.map(function(i){ return parseInt(i.sr_no)||0; }).concat([17062]));
  var fields = {};
  fields[F.SR_NO]     = String(maxSr+1);
  fields[F.DATE]      = new Date().toLocaleDateString('en-GB').split('/').join('.');
  fields[F.PROJECT]   = 'COPY - '+(f[F.PROJECT]||'');
  fields[F.CONTRACTOR]= f[F.CONTRACTOR]||'';
  fields[F.MAIN_CONT] = f[F.MAIN_CONT]||'';
  fields[F.CLIENT]    = f[F.CLIENT]||'';
  fields[F.RTU]       = f[F.RTU]||'--';
  fields[F.STATUS]    = 'PIPELINE';
  fields[F.PROPOSAL]  = '--';
  fields[F.QUOTATION] = '';
  fields[F.TECH_PROP] = '';
  fields[F.LPO_CLIENT]= '';
  fields[F.LPO_SUPPLIER]='';
  try {
    setSave('saving');
    var res  = await fetch(WORKER_URL, {method:'POST', headers:getHeaders(), body:JSON.stringify({fields:cleanFields})});
    var data = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    allRecords.push(data); parseItems();
    setSave('saved');
    renderKPIs(); applyFilters();
    toast('Opportunity duplicated — SR-'+fields[F.SR_NO],'ok');
    // Open the new record in edit mode
    setTimeout(function(){ openEditModal(data.id); }, 300);
  } catch(err) {
    setSave('err');
    toast('Duplicate failed: '+err.message,'err');
  }
}

// ── User / Auth helpers ───────────────────────────────────────────
function updateAllUserLabels() {
  var display = userName ? userName + (userRole && userRole !== 'admin' ? ' (' + userRole + ')' : '') : '';
  ['home-user-label','opp-user-label'].forEach(function(id){
    var el = document.getElementById(id);
    if(el) el.textContent = display;
  });
  document.querySelectorAll('.hdr-user-label').forEach(function(el){
    el.textContent = display;
  });
}

function signOut() {
  sessionStorage.removeItem('mbb_pwd');
  sessionStorage.removeItem('mbb_user');
  sessionStorage.removeItem('mbb_screen');
  appPassword = null; currentUser = null; userRole = null; userName = '';
  // Reset role restrictions
  var style = document.getElementById('role-restrictions-style');
  if(style) style.textContent = '';
  // Clear all screens
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen',
   'loading','petty-cash-screen','diag-screen','passwords-screen','leave-requests-screen',
   'admin-screen','employees-leave-screen','price-book-screen','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('login-screen').style.display='flex';
  document.getElementById('login-error').textContent = '';
  var savedUser=localStorage.getItem('mbb_remember_user');
  var savedPwd =localStorage.getItem('mbb_remember_pwd');
  var uEl=document.getElementById('login-user');
  var pEl=document.getElementById('login-pwd');
  var rEl=document.getElementById('login-remember');
  if(savedUser && savedPwd) {
    if(uEl) uEl.value=savedUser;
    if(pEl) pEl.value=savedPwd;
    if(rEl) rEl.checked=true;
  } else {
    if(uEl) uEl.value='';
    if(pEl) pEl.value='';
    if(rEl) rEl.checked=false;
  }
}

function updateAllUserLabels() {
  var label = document.getElementById('home-user-label');
  if(label && userName) label.textContent = userName + (userRole==='viewer' ? ' (viewer)' : '');
  loadUserNamesForSelect();
}

// Call after login and on screen show
var _origShowHome = showHome;
showHome = function() {
  _origShowHome();
  updateAllUserLabels();
};

// ================================================================
// DASHBOARD TABS + TENDER CALENDAR
// ================================================================
var calYear  = new Date().getFullYear();
var calMonth = new Date().getMonth(); // 0-based

function switchDashTab(tabId) {
  var dashOrder=['dash-overview','dash-calendar','dash-finance'];
  document.querySelectorAll('.dash-tab').forEach(function(t, i) {
    t.classList.toggle('active', dashOrder[i]===tabId);
  });
  document.querySelectorAll('.dash-pane').forEach(function(p) {
    p.classList.toggle('active', p.id === tabId);
  });
  if(tabId === 'dash-calendar') renderCalendar();
  if(tabId === 'dash-finance')  { if(userRole==='admin') renderFinanceDashboard(); else { var fp=document.getElementById('dash-finance'); if(fp) fp.innerHTML='<div style="padding:40px;text-align:center;color:var(--txt3)">Finance data is visible to Admin users only.</div>'; } }
}

function calPrev()  { calMonth--; if(calMonth<0){calMonth=11;calYear--;} renderCalendar(); }
function calNext()  { calMonth++; if(calMonth>11){calMonth=0;calYear++;} renderCalendar(); }
function calToday() { calYear=new Date().getFullYear(); calMonth=new Date().getMonth(); renderCalendar(); }

function calEventClass(item) {
  var bd = businessDaysUntil(item.deadline);
  if(bd === -1 && item.status === 'PIPELINE') return 'overdue';
  var map = {PIPELINE:'status-pipeline', WON:'status-won', LOST:'status-lost', CANCELLED:'status-cancelled', CLOSED:'status-closed'};
  return map[item.status] || 'status-pipeline';
}

function renderCalendar() {
  var grid   = document.getElementById('cal-grid');
  var lbl    = document.getElementById('cal-month-lbl');
  if(!grid || !lbl) return;

  var months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  lbl.textContent = months[calMonth] + ' ' + calYear;

  // Get items with deadlines in YYYY-MM-DD format
  var withDeadlines = items.filter(function(r){ return r.deadline && r.deadline.match(/^\d{4}-\d{2}-\d{2}$/); });

  // Build a map: 'YYYY-MM-DD' -> [items]
  var dayMap = {};
  withDeadlines.forEach(function(r){
    var key = r.deadline;
    if(!dayMap[key]) dayMap[key] = [];
    dayMap[key].push(r);
  });

  // First day of month and total days
  var firstDay = new Date(calYear, calMonth, 1).getDay(); // 0=Sun
  // Start from Monday: adjust so Monday=0
  var startOffset = (firstDay === 0) ? 6 : firstDay - 1;
  var daysInMonth = new Date(calYear, calMonth+1, 0).getDate();
  var daysInPrev  = new Date(calYear, calMonth, 0).getDate();
  var today       = new Date();
  today.setHours(0,0,0,0);

  var html = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(function(d){
    return '<div class="cal-dow">'+d+'</div>';
  }).join('');

  var totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  for(var i=0; i<totalCells; i++) {
    var dayNum, dateObj, isThisMonth = true;
    if(i < startOffset) {
      dayNum  = daysInPrev - startOffset + i + 1;
      dateObj = new Date(calYear, calMonth-1, dayNum);
      isThisMonth = false;
    } else if(i >= startOffset + daysInMonth) {
      dayNum  = i - startOffset - daysInMonth + 1;
      dateObj = new Date(calYear, calMonth+1, dayNum);
      isThisMonth = false;
    } else {
      dayNum  = i - startOffset + 1;
      dateObj = new Date(calYear, calMonth, dayNum);
    }

    var isToday = dateObj.getTime() === today.getTime();
    var dateKey = dateObj.getFullYear()+'-'+String(dateObj.getMonth()+1).padStart(2,'0')+'-'+String(dateObj.getDate()).padStart(2,'0');
    var cellItems = dayMap[dateKey] || [];

    var cellCls = 'cal-cell' + (isThisMonth?'':' other-month') + (isToday?' today':'');
    var events = cellItems.slice(0,3).map(function(r){
      var cls = calEventClass(r);
      var proj = r.project.length>22 ? r.project.substring(0,20)+'…' : r.project;
      return '<div class="cal-event '+cls+'" title="'+e(r.project)+' ('+r.status+')" data-cal-id="'+r._id+'">'+e(proj)+'</div>';
    }).join('');
    if(cellItems.length > 3) {
      events += '<div style="font-size:9px;color:var(--txt3);padding:1px 4px">+' + (cellItems.length-3) + ' more</div>';
    }

    html += '<div class="'+cellCls+'"><div class="cal-day-num">'+dayNum+'</div>'+events+'</div>';
  }

  grid.innerHTML = html;
  // Delegation for event clicks
  grid.addEventListener('click', function(ev){
    var ev2 = ev.target.closest('[data-cal-id]');
    if(ev2) openEditModal(ev2.dataset.calId);
  });
}

// ================================================================
// INVOICES
// ================================================================
var invoiceRecords = {};  // keyed by opportunity ID
var invoiceEditId  = null;

function showAddInvoiceForm() {
  invoiceEditId = null;
  ['inf-number','inf-notes'].forEach(function(id){ document.getElementById(id).value=''; });
  document.getElementById('inf-amount').value = '';
  document.getElementById('inf-link').value   = '';
  document.getElementById('inf-date').value   = new Date().toISOString().substring(0,10);
  document.getElementById('inf-status').value = 'Draft';
  document.getElementById('add-invoice-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('inf-number').focus(); }, 50);
}

function hideAddInvoiceForm() {
  document.getElementById('add-invoice-form').style.display = 'none';
  invoiceEditId = null;
}

async function loadInvoices(opportunityId) {
  var list = document.getElementById('invoices-list');
  if(!list) return;
  try {
    var url  = WORKER_URL+'/invoices?pageSize=100';
    var res  = await fetch(url, {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    var all  = data.records||[];
    var recs = all.filter(function(r){
      return (r.fields['Opportunity']||[]).indexOf(opportunityId) !== -1;
    });
    invoiceRecords[opportunityId] = recs;
    var badge = document.getElementById('invoices-count-badge');
    if(badge) badge.textContent = recs.length > 0 ? recs.length : '';
    renderInvoicesList(opportunityId);
  } catch(err) {
    if(list) list.innerHTML = '<div style="color:var(--red);font-size:13px;padding:16px 0">Failed to load invoices: '+err.message+'</div>';
  }
}

function invStatusStyle(s) {
  var map = {
    'Draft':   'background:var(--grey-bg);color:var(--txt2);border:1px solid var(--grey-bdr)',
    'Sent':    'background:var(--blue-bg);color:var(--blue);border:1px solid var(--blue-bdr)',
    'Paid':    'background:var(--green-bg);color:var(--green);border:1px solid var(--green-bdr)',
    'Overdue': 'background:var(--red-bg);color:var(--red);border:1px solid var(--red-bdr)',
  };
  return map[s]||map['Draft'];
}

function renderInvoicesList(opportunityId) {
  var list  = document.getElementById('invoices-list');
  var sumEl = document.getElementById('invoices-summary');
  if(!list) return;
  var recs = invoiceRecords[opportunityId]||[];

  // Summary bar
  if(recs.length > 0 && sumEl) {
    var totalAmt = recs.reduce(function(t,r){ return t+(parseFloat(r.fields['Amount'])||0); },0);
    var paid     = recs.filter(function(r){ return r.fields['Status']==='Paid'; }).length;
    var overdue  = recs.filter(function(r){ return r.fields['Status']==='Overdue'; }).length;
    sumEl.style.display = 'flex';
    sumEl.innerHTML = [
      {label:'Total Invoiced', val:fmtAED(totalAmt), cls:'color:var(--txt)'},
      {label:'Paid',           val:paid+' / '+recs.length, cls:'color:var(--green);font-weight:600'},
      {label:'Overdue',        val:overdue, cls:overdue>0?'color:var(--red);font-weight:600':'color:var(--txt2)'},
    ].map(function(k){
      return '<div style="display:flex;flex-direction:column;gap:2px">'+
        '<div style="font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace">'+k.label+'</div>'+
        '<div style="font-size:15px;'+k.cls+'">'+k.val+'</div>'+
      '</div>';
    }).join('');
  } else if(sumEl) { sumEl.style.display='none'; }

  if(recs.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:40px 0;color:var(--txt3);font-size:13px">No invoices yet. Use the button above to add one.</div>';
    return;
  }

  var sorted = recs.slice().sort(function(a,b){
    return (new Date(b.fields['Date']||0)) - (new Date(a.fields['Date']||0));
  });

  // Card-style rows — no table, everything fits
  list.innerHTML = sorted.map(function(r){
    var f      = r.fields;
    var status = f['Status']||'Draft';
    var dated  = f['Date'] ? new Date(f['Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '—';
    var docBtn = f['SharePoint Link']
      ? '<a href="'+e(f['SharePoint Link'])+'" target="_blank" rel="noopener" style="color:var(--blue);display:inline-flex;align-items:center">'+IC_DOCS+'</a>'
      : '<span style="opacity:.25;display:inline-flex;align-items:center">'+IC_DOCS+'</span>';
    return '<div style="border-bottom:1px solid var(--bdr);padding:10px 0" data-inv-id="'+r.id+'">'+
      // Main row: invoice no + amount + date + status + doc + actions
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:nowrap">'+
        '<div style="font-weight:600;font-size:13px;color:var(--txt);min-width:80px;flex-shrink:0">'+e(f['Invoice Number']||'—')+'</div>'+
        '<div style="font-size:12px;font-family:monospace;color:var(--txt2);white-space:nowrap;flex-shrink:0">'+fmtAED(f['Amount'])+'</div>'+
        '<div style="font-size:11px;color:var(--txt3);white-space:nowrap;flex-shrink:0">'+dated+'</div>'+
        '<span style="font-size:10px;font-family:monospace;padding:2px 6px;border-radius:20px;font-weight:600;flex-shrink:0;'+invStatusStyle(status)+'">'+status+'</span>'+
        '<div style="flex:1"></div>'+
        '<div style="flex-shrink:0">'+docBtn+'</div>'+
        '<button class="icon-btn edit" data-inv-edit="'+r.id+'" style="opacity:1;flex-shrink:0">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-inv-del="'+r.id+'" style="opacity:1;flex-shrink:0">'+IC_TRASH+'</button>'+
      '</div>'+
      // Notes row below if present
      (f['Notes'] ? '<div style="font-size:11px;color:var(--txt3);font-style:italic;margin-top:4px;padding-left:2px">'+e(f['Notes'])+'</div>' : '')+
    '</div>';
  }).join('');
}

function openEditInvoice(recordId) {
  var rec = (invoiceRecords[currentEditId]||[]).find(function(r){ return r.id===recordId; });
  if(!rec) return;
  invoiceEditId = recordId;
  var f = rec.fields;
  document.getElementById('inf-number').value = f['Invoice Number']||'';
  document.getElementById('inf-amount').value = f['Amount']||'';
  document.getElementById('inf-date').value   = (f['Date']||'').substring(0,10);
  document.getElementById('inf-status').value = f['Status']||'Draft';
  document.getElementById('inf-link').value   = f['SharePoint Link']||'';
  document.getElementById('inf-notes').value  = f['Notes']||'';
  document.getElementById('add-invoice-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('inf-number').focus(); }, 50);
}

async function saveInvoice() {
  var num = document.getElementById('inf-number').value.trim();
  if(!num){ document.getElementById('inf-number').focus(); return; }
  var savedId = invoiceEditId;
  hideAddInvoiceForm();
  var fields = {
    'Opportunity':    [currentEditId],
    'Invoice Number': num,
    'Status':         document.getElementById('inf-status').value,
  };
  var amt  = parseFloat(document.getElementById('inf-amount').value);
  var d    = document.getElementById('inf-date').value;
  var link = document.getElementById('inf-link').value.trim();
  var note = document.getElementById('inf-notes').value.trim();
  fields['Amount']         = (!isNaN(amt) && amt > 0) ? amt : null;
  fields['Date']           = d || null;
  fields['SharePoint Link']= link || null;
  fields['Notes']          = note || null;
  try {
    var url    = savedId ? WORKER_URL+'/invoices/'+savedId : WORKER_URL+'/invoices';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    await loadInvoices(currentEditId);
    toast((savedId?'Invoice updated':'Invoice added'),'ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

var pendingInvoiceDeleteId = null;

function deleteInvoice(recordId) {
  pendingInvoiceDeleteId = recordId;
  document.getElementById('confirm-title').textContent = 'Delete invoice?';
  document.getElementById('confirm-body').innerHTML    = 'This will permanently delete this invoice record.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeleteInvoice() {
  if(!pendingInvoiceDeleteId) return;
  var id = pendingInvoiceDeleteId; pendingInvoiceDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/invoices/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    await loadInvoices(currentEditId);
    toast('Invoice deleted','ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

// ================================================================
// PO RECEIVED
// ================================================================
var poReceivedRecords = {};
var poReceivedEditId  = null;

function showAddPORForm() {
  poReceivedEditId = null;
  ['por-number','por-notes'].forEach(function(id){ document.getElementById(id).value=''; });
  document.getElementById('por-amount').value = '';
  document.getElementById('por-link').value   = '';
  document.getElementById('por-date').value   = new Date().toISOString().substring(0,10);
  document.getElementById('por-status').value = 'Pending';
  document.getElementById('add-por-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('por-number').focus(); }, 50);
}

function hideAddPORForm() {
  document.getElementById('add-por-form').style.display = 'none';
  poReceivedEditId = null;
}

async function loadPOReceived(opportunityId) {
  var list = document.getElementById('po-received-list');
  if(!list) return;
  try {
    var res  = await fetch(WORKER_URL+'/po-received?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    var recs = (data.records||[]).filter(function(r){
      return (r.fields['Opportunity']||[]).indexOf(opportunityId) !== -1;
    });
    poReceivedRecords[opportunityId] = recs;
    var badge = document.getElementById('po-received-count-badge');
    if(badge) badge.textContent = recs.length > 0 ? recs.length : '';
    renderPORList(opportunityId);
  } catch(err) {
    if(list) list.innerHTML = '<div style="color:var(--red);font-size:13px;padding:16px 0">Failed to load: '+err.message+'</div>';
  }
}

function porStatusStyle(s) {
  var map = {
    'Pending':  'background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bdr)',
    'Received': 'background:var(--blue-bg);color:var(--blue);border:1px solid var(--blue-bdr)',
    'Approved': 'background:var(--green-bg);color:var(--green);border:1px solid var(--green-bdr)',
  };
  return map[s]||map['Pending'];
}

function renderPORList(opportunityId) {
  var list = document.getElementById('po-received-list');
  if(!list) return;
  var recs = poReceivedRecords[opportunityId]||[];
  if(recs.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:40px 0;color:var(--txt3);font-size:13px">No purchase orders received yet. Use the button above to add one.</div>';
    return;
  }
  list.innerHTML = recs.map(function(r){
    var f      = r.fields;
    var status = f['Status']||'Pending';
    var dated  = f['Date'] ? new Date(f['Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '—';
    var docBtn = f['SharePoint Link']
      ? '<a href="'+e(f['SharePoint Link'])+'" target="_blank" rel="noopener" style="color:var(--blue);display:inline-flex;align-items:center">'+IC_DOCS+'</a>'
      : '<span style="opacity:.25;display:inline-flex;align-items:center">'+IC_DOCS+'</span>';
    return '<div style="border-bottom:1px solid var(--bdr);padding:10px 0">'+
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:nowrap">'+
        '<div style="font-weight:600;font-size:13px;color:var(--txt);min-width:80px;flex-shrink:0">'+e(f['PO Number']||'—')+'</div>'+
        '<div style="font-size:12px;font-family:monospace;color:var(--txt2);white-space:nowrap;flex-shrink:0">'+fmtAED(f['Amount'])+'</div>'+
        '<div style="font-size:11px;color:var(--txt3);white-space:nowrap;flex-shrink:0">'+dated+'</div>'+
        '<span style="font-size:10px;font-family:monospace;padding:2px 6px;border-radius:20px;font-weight:600;flex-shrink:0;'+porStatusStyle(status)+'">'+status+'</span>'+
        '<div style="flex:1"></div>'+
        '<div style="flex-shrink:0">'+docBtn+'</div>'+
        '<button class="icon-btn edit" data-por-edit="'+r.id+'" style="opacity:1;flex-shrink:0">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-por-del="'+r.id+'" style="opacity:1;flex-shrink:0">'+IC_TRASH+'</button>'+
      '</div>'+
      (f['Notes'] ? '<div style="font-size:11px;color:var(--txt3);font-style:italic;margin-top:4px;padding-left:2px">'+e(f['Notes'])+'</div>' : '')+
    '</div>';
  }).join('');
}

function openEditPOR(recordId) {
  var rec = (poReceivedRecords[currentEditId]||[]).find(function(r){ return r.id===recordId; });
  if(!rec) return;
  poReceivedEditId = recordId;
  var f = rec.fields;
  document.getElementById('por-number').value = f['PO Number']||'';
  document.getElementById('por-amount').value = f['Amount']||'';
  document.getElementById('por-date').value   = (f['Date']||'').substring(0,10);
  document.getElementById('por-status').value = f['Status']||'Pending';
  document.getElementById('por-link').value   = f['SharePoint Link']||'';
  document.getElementById('por-notes').value  = f['Notes']||'';
  document.getElementById('add-por-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('por-number').focus(); }, 50);
}

async function savePOR() {
  var num = document.getElementById('por-number').value.trim();
  if(!num){ document.getElementById('por-number').focus(); return; }
  var savedId = poReceivedEditId;
  hideAddPORForm();
  var fields = { 'Opportunity': [currentEditId], 'PO Number': num, 'Status': document.getElementById('por-status').value };
  var amt = parseFloat(document.getElementById('por-amount').value);
  fields['Amount']          = (!isNaN(amt) && amt > 0) ? amt : null;
  fields['Date']            = document.getElementById('por-date').value || null;
  fields['SharePoint Link'] = document.getElementById('por-link').value.trim() || null;
  fields['Notes']           = document.getElementById('por-notes').value.trim() || null;
  try {
    var url    = savedId ? WORKER_URL+'/po-received/'+savedId : WORKER_URL+'/po-received';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    await loadPOReceived(currentEditId);
    toast((savedId?'PO updated':'PO added'),'ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

var pendingPORDeleteId = null;

function deletePOR(recordId) {
  pendingPORDeleteId = recordId;
  document.getElementById('confirm-title').textContent = 'Delete PO?';
  document.getElementById('confirm-body').innerHTML    = 'This will permanently delete this purchase order.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeletePOR() {
  if(!pendingPORDeleteId) return;
  var id = pendingPORDeleteId; pendingPORDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/po-received/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    await loadPOReceived(currentEditId);
    toast('PO deleted','ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

// ================================================================
// PO SENT
// ================================================================
var poSentRecords  = {};
var poSentEditId   = null;

function showAddPOSForm() {
  poSentEditId = null;
  ['pos-number','pos-notes'].forEach(function(id){ document.getElementById(id).value=''; });
  document.getElementById('pos-amount').value = '';
  document.getElementById('pos-link').value   = '';
  document.getElementById('pos-date').value   = new Date().toISOString().substring(0,10);
  document.getElementById('pos-status').value = 'Draft';
  document.getElementById('add-pos-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('pos-number').focus(); }, 50);
}

function hideAddPOSForm() {
  document.getElementById('add-pos-form').style.display = 'none';
  poSentEditId = null;
}

async function loadPOSent(opportunityId) {
  var list = document.getElementById('po-sent-list');
  if(!list) return;
  try {
    var res  = await fetch(WORKER_URL+'/po-sent?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    var recs = (data.records||[]).filter(function(r){
      return (r.fields['Opportunity']||[]).indexOf(opportunityId) !== -1;
    });
    poSentRecords[opportunityId] = recs;
    var badge = document.getElementById('po-sent-count-badge');
    if(badge) badge.textContent = recs.length > 0 ? recs.length : '';
    renderPOSList(opportunityId);
  } catch(err) {
    if(list) list.innerHTML = '<div style="color:var(--red);font-size:13px;padding:16px 0">Failed to load: '+err.message+'</div>';
  }
}

function posStatusStyle(s) {
  var map = {
    'Draft':        'background:var(--grey-bg);color:var(--txt2);border:1px solid var(--grey-bdr)',
    'Sent':         'background:var(--blue-bg);color:var(--blue);border:1px solid var(--blue-bdr)',
    'Acknowledged': 'background:var(--green-bg);color:var(--green);border:1px solid var(--green-bdr)',
  };
  return map[s]||map['Draft'];
}

function renderPOSList(opportunityId) {
  var list = document.getElementById('po-sent-list');
  if(!list) return;
  var recs = poSentRecords[opportunityId]||[];
  if(recs.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:40px 0;color:var(--txt3);font-size:13px">No purchase orders sent yet. Use the button above to add one.</div>';
    return;
  }
  list.innerHTML = recs.map(function(r){
    var f      = r.fields;
    var status = f['Status']||'Draft';
    var dated  = f['Date'] ? new Date(f['Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '—';
    var docBtn = f['SharePoint Link']
      ? '<a href="'+e(f['SharePoint Link'])+'" target="_blank" rel="noopener" style="color:var(--blue);display:inline-flex;align-items:center">'+IC_DOCS+'</a>'
      : '<span style="opacity:.25;display:inline-flex;align-items:center">'+IC_DOCS+'</span>';
    return '<div style="border-bottom:1px solid var(--bdr);padding:10px 0">'+
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:nowrap">'+
        '<div style="font-weight:600;font-size:13px;color:var(--txt);min-width:80px;flex-shrink:0">'+e(f['PO Number']||'—')+'</div>'+
        '<div style="font-size:12px;font-family:monospace;color:var(--txt2);white-space:nowrap;flex-shrink:0">'+fmtAED(f['Amount'])+'</div>'+
        '<div style="font-size:11px;color:var(--txt3);white-space:nowrap;flex-shrink:0">'+dated+'</div>'+
        '<span style="font-size:10px;font-family:monospace;padding:2px 6px;border-radius:20px;font-weight:600;flex-shrink:0;'+posStatusStyle(status)+'">'+status+'</span>'+
        '<div style="flex:1"></div>'+
        '<div style="flex-shrink:0">'+docBtn+'</div>'+
        '<button class="icon-btn edit" data-pos-edit="'+r.id+'" style="opacity:1;flex-shrink:0">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-pos-del="'+r.id+'" style="opacity:1;flex-shrink:0">'+IC_TRASH+'</button>'+
      '</div>'+
      (f['Notes'] ? '<div style="font-size:11px;color:var(--txt3);font-style:italic;margin-top:4px;padding-left:2px">'+e(f['Notes'])+'</div>' : '')+
    '</div>';
  }).join('');
}

function openEditPOS(recordId) {
  var rec = (poSentRecords[currentEditId]||[]).find(function(r){ return r.id===recordId; });
  if(!rec) return;
  poSentEditId = recordId;
  var f = rec.fields;
  document.getElementById('pos-number').value = f['PO Number']||'';
  document.getElementById('pos-amount').value = f['Amount']||'';
  document.getElementById('pos-date').value   = (f['Date']||'').substring(0,10);
  document.getElementById('pos-status').value = f['Status']||'Draft';
  document.getElementById('pos-link').value   = f['SharePoint Link']||'';
  document.getElementById('pos-notes').value  = f['Notes']||'';
  document.getElementById('add-pos-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('pos-number').focus(); }, 50);
}

async function savePOS() {
  var num = document.getElementById('pos-number').value.trim();
  if(!num){ document.getElementById('pos-number').focus(); return; }
  var savedId = poSentEditId;
  hideAddPOSForm();
  var fields = { 'Opportunity': [currentEditId], 'PO Number': num, 'Status': document.getElementById('pos-status').value };
  var amt = parseFloat(document.getElementById('pos-amount').value);
  fields['Amount']          = (!isNaN(amt) && amt > 0) ? amt : null;
  fields['Date']            = document.getElementById('pos-date').value || null;
  fields['SharePoint Link'] = document.getElementById('pos-link').value.trim() || null;
  fields['Notes']           = document.getElementById('pos-notes').value.trim() || null;
  try {
    var url    = savedId ? WORKER_URL+'/po-sent/'+savedId : WORKER_URL+'/po-sent';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    await loadPOSent(currentEditId);
    toast((savedId?'PO updated':'PO added'),'ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

var pendingPOSDeleteId = null;

function deletePOS(recordId) {
  pendingPOSDeleteId = recordId;
  document.getElementById('confirm-title').textContent = 'Delete PO?';
  document.getElementById('confirm-body').innerHTML    = 'This will permanently delete this purchase order.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeletePOS() {
  if(!pendingPOSDeleteId) return;
  var id = pendingPOSDeleteId; pendingPOSDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/po-sent/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    await loadPOSent(currentEditId);
    toast('PO deleted','ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

// ================================================================
// INVOICES RECEIVED
// ================================================================
var invReceivedRecords = {};
var invReceivedEditId  = null;

function showAddIRForm() {
  invReceivedEditId = null;
  ['ir-number','ir-notes'].forEach(function(id){ document.getElementById(id).value=''; });
  document.getElementById('ir-amount').value = '';
  document.getElementById('ir-link').value   = '';
  document.getElementById('ir-date').value   = new Date().toISOString().substring(0,10);
  document.getElementById('ir-status').value = 'Received';
  document.getElementById('add-ir-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('ir-number').focus(); }, 50);
}

function hideAddIRForm() {
  document.getElementById('add-ir-form').style.display = 'none';
  invReceivedEditId = null;
}

async function loadInvReceived(opportunityId) {
  var list = document.getElementById('inv-received-list');
  if(!list) return;
  try {
    var res  = await fetch(WORKER_URL+'/invoices-received?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    var recs = (data.records||[]).filter(function(r){
      return (r.fields['Opportunity']||[]).indexOf(opportunityId) !== -1;
    });
    invReceivedRecords[opportunityId] = recs;
    var badge = document.getElementById('inv-received-count-badge');
    if(badge) badge.textContent = recs.length > 0 ? recs.length : '';
    renderIRList(opportunityId);
  } catch(err) {
    if(list) list.innerHTML = '<div style="color:var(--red);font-size:13px;padding:16px 0">Failed to load: '+err.message+'</div>';
  }
}

function irStatusStyle(s) {
  var map = {
    'Received': 'background:var(--blue-bg);color:var(--blue);border:1px solid var(--blue-bdr)',
    'Approved': 'background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bdr)',
    'Paid':     'background:var(--green-bg);color:var(--green);border:1px solid var(--green-bdr)',
  };
  return map[s]||map['Received'];
}

function renderIRList(opportunityId) {
  var list = document.getElementById('inv-received-list');
  if(!list) return;
  var recs = invReceivedRecords[opportunityId]||[];
  if(recs.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:40px 0;color:var(--txt3);font-size:13px">No invoices received yet. Use the button above to add one.</div>';
    return;
  }
  list.innerHTML = recs.map(function(r){
    var f      = r.fields;
    var status = f['Status']||'Received';
    var dated  = f['Date'] ? new Date(f['Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '—';
    var docBtn = f['SharePoint Link']
      ? '<a href="'+e(f['SharePoint Link'])+'" target="_blank" rel="noopener" style="color:var(--blue);display:inline-flex;align-items:center">'+IC_DOCS+'</a>'
      : '<span style="opacity:.25;display:inline-flex;align-items:center">'+IC_DOCS+'</span>';
    return '<div style="border-bottom:1px solid var(--bdr);padding:10px 0">'+
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:nowrap">'+
        '<div style="font-weight:600;font-size:13px;color:var(--txt);min-width:80px;flex-shrink:0">'+e(f['Invoice Number']||'—')+'</div>'+
        '<div style="font-size:12px;font-family:monospace;color:var(--txt2);white-space:nowrap;flex-shrink:0">'+fmtAED(f['Amount'])+'</div>'+
        '<div style="font-size:11px;color:var(--txt3);white-space:nowrap;flex-shrink:0">'+dated+'</div>'+
        '<span style="font-size:10px;font-family:monospace;padding:2px 6px;border-radius:20px;font-weight:600;flex-shrink:0;'+irStatusStyle(status)+'">'+status+'</span>'+
        '<div style="flex:1"></div>'+
        '<div style="flex-shrink:0">'+docBtn+'</div>'+
        '<button class="icon-btn edit" data-ir-edit="'+r.id+'" style="opacity:1;flex-shrink:0">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-ir-del="'+r.id+'" style="opacity:1;flex-shrink:0">'+IC_TRASH+'</button>'+
      '</div>'+
      (f['Notes'] ? '<div style="font-size:11px;color:var(--txt3);font-style:italic;margin-top:4px;padding-left:2px">'+e(f['Notes'])+'</div>' : '')+
    '</div>';
  }).join('');
}

function openEditIR(recordId) {
  var rec = (invReceivedRecords[currentEditId]||[]).find(function(r){ return r.id===recordId; });
  if(!rec) return;
  invReceivedEditId = recordId;
  var f = rec.fields;
  document.getElementById('ir-number').value = f['Invoice Number']||'';
  document.getElementById('ir-amount').value = f['Amount']||'';
  document.getElementById('ir-date').value   = (f['Date']||'').substring(0,10);
  document.getElementById('ir-status').value = f['Status']||'Received';
  document.getElementById('ir-link').value   = f['SharePoint Link']||'';
  document.getElementById('ir-notes').value  = f['Notes']||'';
  document.getElementById('add-ir-form').style.display = 'block';
  setTimeout(function(){ document.getElementById('ir-number').focus(); }, 50);
}

async function saveIR() {
  var num = document.getElementById('ir-number').value.trim();
  if(!num){ document.getElementById('ir-number').focus(); return; }
  var savedId = invReceivedEditId;
  hideAddIRForm();
  var fields = { 'Opportunity': [currentEditId], 'Invoice Number': num, 'Status': document.getElementById('ir-status').value };
  var amt = parseFloat(document.getElementById('ir-amount').value);
  fields['Amount']          = (!isNaN(amt) && amt > 0) ? amt : null;
  fields['Date']            = document.getElementById('ir-date').value || null;
  fields['SharePoint Link'] = document.getElementById('ir-link').value.trim() || null;
  fields['Notes']           = document.getElementById('ir-notes').value.trim() || null;
  try {
    var url    = savedId ? WORKER_URL+'/invoices-received/'+savedId : WORKER_URL+'/invoices-received';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    await loadInvReceived(currentEditId);
    toast((savedId?'Invoice updated':'Invoice added'),'ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

var pendingIRDeleteId = null;

function deleteIR(recordId) {
  pendingIRDeleteId = recordId;
  document.getElementById('confirm-title').textContent = 'Delete invoice?';
  document.getElementById('confirm-body').innerHTML    = 'This will permanently delete this invoice record.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeleteIR() {
  if(!pendingIRDeleteId) return;
  var id = pendingIRDeleteId; pendingIRDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/invoices-received/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    await loadInvReceived(currentEditId);
    toast('Invoice deleted','ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

// ================================================================
// FINANCE DASHBOARD
// ================================================================
async function renderFinanceDashboard() {
  // Load invoices and quotes if not already cached
  // We need ALL invoices and quotes across all opportunities
  var allInvoices = [], allQuotes = [];

  try {
    // Fetch all invoices
    var iRes = await fetch(WORKER_URL+'/invoices?pageSize=100', {headers:getHeaders()});
    if(iRes.ok) { var iData = await iRes.json(); allInvoices = iData.records||[]; }
    // Fetch all quotes
    var qRes = await fetch(WORKER_URL+'/quotes?pageSize=100', {headers:getHeaders()});
    if(qRes.ok) { var qData = await qRes.json(); allQuotes = qData.records||[]; }
  } catch(err) {
    console.warn('Finance data load error:', err);
  }

  // ── KPI Cards ─────────────────────────────────────────────────
  var totalInvoiced = allInvoices.reduce(function(t,r){ return t+(parseFloat(r.fields['Amount'])||0); },0);
  var totalPaid     = allInvoices.filter(function(r){ return r.fields['Status']==='Paid'; })
                       .reduce(function(t,r){ return t+(parseFloat(r.fields['Amount'])||0); },0);
  var totalOverdue  = allInvoices.filter(function(r){ return r.fields['Status']==='Overdue'; })
                       .reduce(function(t,r){ return t+(parseFloat(r.fields['Amount'])||0); },0);
  var totalAwarded  = allQuotes.filter(function(r){ return r.fields['Status']==='Awarded'; })
                       .reduce(function(t,r){ return t+(parseFloat(r.fields['Awarded Amount'])||0); },0);

  var kpiEl = document.getElementById('fin-kpis');
  if(kpiEl) kpiEl.innerHTML = [
    {label:'Total Invoiced',  val:'AED '+fmtNum(totalInvoiced), sub:allInvoices.length+' invoices',    cls:''},
    {label:'Total Paid',      val:'AED '+fmtNum(totalPaid),     sub:allInvoices.filter(function(r){return r.fields['Status']==='Paid';}).length+' paid',   cls:'green'},
    {label:'Overdue',         val:'AED '+fmtNum(totalOverdue),  sub:allInvoices.filter(function(r){return r.fields['Status']==='Overdue';}).length+' invoices', cls:totalOverdue>0?'red':''},
    {label:'Total Awarded',   val:'AED '+fmtNum(totalAwarded),  sub:allQuotes.filter(function(r){return r.fields['Status']==='Awarded';}).length+' quotes',  cls:'blue'},
  ].map(function(k){
    return '<div class="dash-kpi '+k.cls+'">'+
      '<div class="dash-kpi-lbl">'+k.label+'</div>'+
      '<div class="dash-kpi-val" style="font-size:18px;letter-spacing:-.5px">'+k.val+'</div>'+
      '<div class="dash-kpi-sub">'+k.sub+'</div>'+
    '</div>';
  }).join('');

  // ── Invoice status bar chart ──────────────────────────────────
  var statusCounts = {Draft:0,Sent:0,Paid:0,Overdue:0};
  var statusAmounts = {Draft:0,Sent:0,Paid:0,Overdue:0};
  allInvoices.forEach(function(r){
    var s=r.fields['Status']||'Draft'; var a=parseFloat(r.fields['Amount'])||0;
    if(statusCounts[s]!==undefined){ statusCounts[s]++; statusAmounts[s]+=a; }
  });
  var invColors = {Draft:'var(--txt3)',Sent:'var(--blue)',Paid:'var(--green)',Overdue:'var(--red)'};
  var maxInv = Math.max.apply(null, Object.values(statusAmounts))||1;
  var invBarEl = document.getElementById('fin-invoice-bar');
  if(invBarEl) invBarEl.innerHTML = Object.keys(statusCounts).map(function(s){
    var pct = Math.round((statusAmounts[s]/maxInv)*100);
    return '<div class="bar-row">'+
      '<div class="bar-label">'+s+'</div>'+
      '<div class="bar-track"><div class="bar-fill" style="width:'+pct+'%;background:'+invColors[s]+'"></div></div>'+
      '<div class="bar-val" style="width:100px;font-size:10px">'+statusCounts[s]+' · AED '+fmtNum(statusAmounts[s])+'</div>'+
    '</div>';
  }).join('');

  // ── Quote vs Awarded ──────────────────────────────────────────
  var totalQuoted = allQuotes.reduce(function(t,r){ return t+(parseFloat(r.fields['Quote Amount'])||0); },0);
  var qChartEl = document.getElementById('fin-quote-chart');
  if(qChartEl) {
    var convRate = totalQuoted>0 ? Math.round((totalAwarded/totalQuoted)*100) : 0;
    qChartEl.innerHTML =
      '<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--txt2);margin-bottom:6px">'+
        '<span>Total Quoted</span><span style="font-family:monospace;font-weight:500">AED '+fmtNum(totalQuoted)+'</span>'+
      '</div>'+
      '<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--green);margin-bottom:12px">'+
        '<span>Total Awarded</span><span style="font-family:monospace;font-weight:600">AED '+fmtNum(totalAwarded)+'</span>'+
      '</div>'+
      '<div style="background:var(--bg3);border-radius:20px;height:10px;overflow:hidden;margin-bottom:8px">'+
        '<div style="height:100%;border-radius:20px;background:var(--green);width:'+convRate+'%;transition:width .6s ease"></div>'+
      '</div>'+
      '<div style="font-size:11px;color:var(--txt3);text-align:center;font-family:monospace">'+
        convRate+'% conversion rate · '+allQuotes.length+' quotes total'+
      '</div>';
  }

  // ── Overdue invoices list ─────────────────────────────────────
  var overdueInvs = allInvoices.filter(function(r){ return r.fields['Status']==='Overdue'; });
  var overdueEl  = document.getElementById('fin-overdue-list');
  var overdueCount = document.getElementById('fin-overdue-count');
  if(overdueCount) overdueCount.textContent = overdueInvs.length+' items';
  if(overdueEl) overdueEl.innerHTML = overdueInvs.length===0
    ? '<div style="font-size:13px;color:var(--txt3);padding:16px 0;text-align:center">No overdue invoices ✓</div>'
    : overdueInvs.map(function(r){
        var f=r.fields;
        // Find opportunity name
        var oppId = (f['Opportunity']||[])[0]||'';
        var oppItem = items.find(function(i){ return i._id===oppId; });
        var oppName = oppItem ? oppItem.project : 'Unknown';
        return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--bdr)">'+
          '<div>'+
            '<div style="font-size:12px;font-weight:500;color:var(--txt)">'+e(f['Invoice Number']||'—')+'</div>'+
            '<div style="font-size:11px;color:var(--txt3)">'+e(oppName)+'</div>'+
          '</div>'+
          '<div style="font-size:13px;font-weight:600;color:var(--red);font-family:monospace">AED '+fmtNum(parseFloat(f['Amount'])||0)+'</div>'+
        '</div>';
      }).join('');

  // ── Top invoiced opportunities bar chart ─────────────────────
  var oppTotals = {};
  allInvoices.forEach(function(r){
    var oppId = (r.fields['Opportunity']||[])[0]||'';
    if(!oppId) return;
    var oppItem = items.find(function(i){ return i._id===oppId; });
    var name = oppItem ? (oppItem.project.length>25?oppItem.project.substring(0,23)+'…':oppItem.project) : oppId;
    oppTotals[name] = (oppTotals[name]||0)+(parseFloat(r.fields['Amount'])||0);
  });
  var topOpps = Object.keys(oppTotals).map(function(k){ return {label:k,val:oppTotals[k]}; })
    .sort(function(a,b){ return b.val-a.val; }).slice(0,6);
  var maxOpp = topOpps.length>0 ? topOpps[0].val : 1;
  var topEl = document.getElementById('fin-top-opps');
  if(topEl) topEl.innerHTML = topOpps.length===0
    ? '<div style="font-size:13px;color:var(--txt3);padding:16px 0">No invoice data yet</div>'
    : topOpps.map(function(d){
        var pct = Math.round((d.val/maxOpp)*100);
        return '<div class="bar-row">'+
          '<div class="bar-label" style="font-size:10px;width:110px">'+d.label+'</div>'+
          '<div class="bar-track"><div class="bar-fill" style="width:'+pct+'%;background:var(--amber)"></div></div>'+
          '<div class="bar-val" style="width:80px;font-size:10px">AED '+fmtNum(d.val)+'</div>'+
        '</div>';
      }).join('');

  // ── Recent invoices table ─────────────────────────────────────
  var recent = allInvoices.slice().sort(function(a,b){
    return new Date(b.fields['Date']||0)-new Date(a.fields['Date']||0);
  }).slice(0,10);
  var invColors2 = {Draft:'background:#f3f4f6;color:#374151',Sent:'background:var(--blue-bg);color:var(--blue)',Paid:'background:var(--green-bg);color:var(--green)',Overdue:'background:var(--red-bg);color:var(--red)'};
  var recentEl = document.getElementById('fin-recent-invoices');
  if(recentEl) recentEl.innerHTML = recent.length===0
    ? '<tr><td colspan="5" style="padding:20px 0;color:var(--txt3);text-align:center">No invoices yet</td></tr>'
    : recent.map(function(r){
        var f=r.fields;
        var oppId=(f['Opportunity']||[])[0]||'';
        var oppItem=items.find(function(i){return i._id===oppId;});
        var oppName=oppItem?(oppItem.project.length>30?oppItem.project.substring(0,28)+'…':oppItem.project):'—';
        var dated=f['Date']?new Date(f['Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—';
        var s=f['Status']||'Draft';
        return '<tr>'+
          '<td style="font-family:monospace;font-size:11px">'+e(f['Invoice Number']||'—')+'</td>'+
          '<td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+e(oppItem?oppItem.project:'')+'">'+e(oppName)+'</td>'+
          '<td style="font-family:monospace;font-size:11px;text-align:right;white-space:nowrap">AED '+fmtNum(parseFloat(f['Amount'])||0)+'</td>'+
          '<td style="white-space:nowrap;font-size:11px;color:var(--txt2)">'+dated+'</td>'+
          '<td><span style="font-size:10px;padding:2px 8px;border-radius:20px;font-weight:600;font-family:monospace;'+(invColors2[s]||invColors2['Draft'])+'">'+s+'</span></td>'+
        '</tr>';
      }).join('');
}

function fmtNum(n) {
  return n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}

// ── Mobile card view ─────────────────────────────────────────────
function renderMobileCards(rows) {
  var container = document.getElementById('mobile-cards');
  if(!container) return;
  if(rows.length === 0) {
    container.innerHTML = '<div style="text-align:center;padding:48px 0;color:var(--txt3);font-size:13px">No opportunities found</div>';
    return;
  }
  // Delegation on container (re-added each render since innerHTML replaces DOM)
  container.onclick = function(ev){
    var eb   = ev.target.closest('[data-card-edit]');
    var db   = ev.target.closest('[data-card-del]');
    var card = ev.target.closest('[data-opp-id]');
    if(eb){ openEditModal(eb.dataset.cardEdit); return; }
    if(db){ promptDelete(db.dataset.cardDel, db.dataset.cardSr, db.dataset.cardProj); return; }
    if(card && !ev.target.closest('a')){ openEditModal(card.dataset.oppId); }
  };
  container.innerHTML = rows.map(function(r) {
    var dlHtml = '';
    if(r.deadline) {
      var bd = businessDaysUntil(r.deadline);
      var lbl = fmtDeadline(r.deadline);
      if(bd === -1) dlHtml = '<span class="dl-overdue">'+lbl+'</span>';
      else if(bd <= 5) dlHtml = '<span class="dl-soon">'+lbl+'</span>';
      else dlHtml = '<span class="dl-normal">'+lbl+'</span>';
    }
    // Split last_update into date + note
    var lu = r.last_update || '';
    var sep = lu.indexOf(' - ');
    var luText = sep !== -1 ? lu.substring(sep+3) : lu;
    var luDate = sep !== -1 ? lu.substring(0,sep) : '';
    var docsBtn = r.docs
      ? '<a class="icon-btn docs-link has-link" href="'+r.docs+'" target="_blank" rel="noopener" onclick="event.stopPropagation()">'+IC_DOCS+'</a>'
      : '';
    return '<div class="opp-card" data-opp-id="'+r._id+'">'+
      '<div class="opp-card-top">'+
        '<div>'+
          '<div class="opp-card-sr">SR-'+e(r.sr_no)+'</div>'+
          '<div class="opp-card-proj">'+e(r.project)+'</div>'+
        '</div>'+
        '<span class="badge '+badgeCls(r.status)+'">'+badgeLbl(r.status)+'</span>'+
      '</div>'+
      '<div class="opp-card-meta">'+
        (r.client&&r.client!=='—'?'<span class="opp-card-client">'+e(r.client)+'</span>':'') +
        (r.main_cont&&r.main_cont!=='—'?'<span class="opp-card-client" style="color:var(--txt3)">· '+e(r.main_cont)+'</span>':'') +
        (r.rtu&&r.rtu!=='--'?'<span class="opp-card-rtu">'+e(r.rtu)+' RTU</span>':'') +
        (dlHtml?dlHtml:'') +
      '</div>'+
      (luDate||luText?
        '<div class="opp-card-bottom">'+
          '<div class="opp-card-update">'+
            (luDate?'<span style="font-weight:500;color:var(--txt2)">'+e(luDate)+'</span> ':'') +
            (luText?'<span>'+e(luText)+'</span>':'') +
          '</div>'+
          '<div class="opp-card-actions">'+
            docsBtn+
            '<button class="icon-btn edit" data-card-edit="'+r._id+'" onclick="event.stopPropagation()">'+IC_PENCIL+'</button>'+
            '<button class="icon-btn del" data-card-del="'+r._id+'" data-card-sr="'+e(r.sr_no)+'" data-card-proj="'+e(r.project)+'" onclick="event.stopPropagation()">'+IC_TRASH+'</button>'+
          '</div>'+
        '</div>'
      :'')+
    '</div>';
  }).join('');
}

// ── Mobile nav drawer ─────────────────────────────────────────────
function openMobNav() {
  var drawer = document.getElementById('mob-nav-drawer');
  if(drawer) {
    drawer.style.display = 'block';
    var ul = document.getElementById('mob-user-line');
    if(ul && userName) ul.textContent = userName + (userRole && userRole!=='admin' ? ' · '+userRole : '');
  }
}
function closeMobNav() {
  var drawer = document.getElementById('mob-nav-drawer');
  if(drawer) drawer.style.display = 'none';
}

// ================================================================
// QUALITY OBJECTIVES
// ================================================================
var qoRecords  = [];
var qoLoaded   = false;
var qoEditId   = null;

function showQualityObjectives() {
  if(!canAccess('quality')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','quality');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('quality-screen').style.display='flex';
  if(!qoLoaded) loadQualityObjectives();
  else renderQO();
}

var pendingQODeleteId = null;

function deleteQO(recordId) {
  pendingQODeleteId = recordId;
  var rec = qoRecords.find(function(r){return r.id===recordId;});
  var lbl = rec ? (rec.fields['Year']||'')+'-'+(rec.fields['Objective Number']||'') : 'this objective';
  document.getElementById('confirm-title').textContent = 'Delete objective?';
  document.getElementById('confirm-body').innerHTML    = 'This will permanently delete objective <b>'+lbl+'</b>.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeleteQO() {
  if(!pendingQODeleteId) return;
  var id = pendingQODeleteId; pendingQODeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/quality-objectives/'+id, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    qoRecords = qoRecords.filter(function(r){return r.id!==id;});
    renderQO();
    toast('Objective deleted','ok');
  } catch(err) { toast('Failed: '+err.message,'err'); }
}

async function loadQualityObjectives() {
  var tbody = document.getElementById('qo-tbody');
  if(tbody) tbody.innerHTML = '<tr><td colspan="11" style="padding:40px;text-align:center;color:var(--txt3)">Loading…</td></tr>';
  try {
    var res  = await fetch(WORKER_URL+'/quality-objectives?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    qoRecords = (data.records||[]).sort(function(a,b){
      var ya=a.fields['Year']||'', yb=b.fields['Year']||'';
      if(ya!==yb) return ya.localeCompare(yb);
      return (a.fields['Objective Number']||0)-(b.fields['Objective Number']||0);
    });
    qoLoaded = true;
    renderQO();
  } catch(err) {
    if(tbody) tbody.innerHTML = '<tr><td colspan="11" style="padding:20px;color:var(--red)">Failed to load: '+err.message+'</td></tr>';
  }
}

function renderQO() {
  var tbody  = document.getElementById('qo-tbody');
  var kpiEl  = document.getElementById('qo-kpis');
  var cntEl  = document.getElementById('qo-count');
  if(!tbody) return;

  var filterYear   = document.getElementById('qo-filter-year').value;
  var filterDept   = document.getElementById('qo-filter-dept').value;
  var filterStatus = document.getElementById('qo-filter-status').value;

  var recs = qoRecords.filter(function(r){
    var f = r.fields;
    if(filterYear   && f['Year']!==filterYear)     return false;
    if(filterDept   && f['Department']!==filterDept) return false;
    if(filterStatus && f['Status']!==filterStatus) return false;
    return true;
  });

  // KPIs (always across all records)
  var all      = qoRecords;
  var achieved = all.filter(function(r){return r.fields['Status']==='Achieved';}).length;
  var avgPct   = all.length>0 ? Math.round(all.reduce(function(t,r){return t+(parseFloat(r.fields['Completion %'])||0);},0)/all.length*100) : 0;
  if(kpiEl) kpiEl.innerHTML = [
    {label:'Total Objectives', val:all.length,         sub:'2025 + 2026',       cls:''},
    {label:'Achieved',         val:achieved,            sub:'fully completed',   cls:'green'},
    {label:'In Progress',      val:all.length-achieved, sub:'under process',     cls:'process'},
    {label:'Avg Completion',   val:avgPct+'%',          sub:'across all',        cls:'blue'},
  ].map(function(k){
    return '<div class="dash-kpi '+k.cls+'">'+
      '<div class="dash-kpi-lbl">'+k.label+'</div>'+
      '<div class="dash-kpi-val">'+k.val+'</div>'+
      '<div class="dash-kpi-sub">'+k.sub+'</div>'+
    '</div>';
  }).join('');

  if(cntEl) cntEl.textContent = recs.length+' objectives';

  if(recs.length===0){
    tbody.innerHTML='<tr><td colspan="11" style="padding:40px;text-align:center;color:var(--txt3)">No objectives match the selected filters</td></tr>';
    return;
  }

  var deptColors = {
    'Management':       'background:var(--blue-bg);color:var(--blue)',
    'Sales':            'background:var(--green-bg);color:var(--green)',
    'Project Management':'background:var(--purple-bg);color:var(--purple)',
  };

  tbody.innerHTML = recs.map(function(r){
    var f      = r.fields;
    var pct    = Math.round((parseFloat(f['Completion %'])||0)*100);
    var status = f['Status']||'Under Process';
    var achieved = status==='Achieved';
    var startD = f['Start Date'] ? new Date(f['Start Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'2-digit'}) : '—';
    var endD   = f['End Date']   ? new Date(f['End Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'2-digit'})   : '—';
    var deptStyle = deptColors[f['Department']]||'background:var(--grey-bg);color:var(--txt2)';

    // Find linked SR
    var objText = f['Objective']||'';
    var srMatch = objText.match(/(1[0-9]{4})/);
    var linkedSR = srMatch ? srMatch[1] : null;
    var linkedItem = linkedSR ? items.find(function(i){return i.sr_no===linkedSR;}) : null;

    return '<tr style="border-bottom:1px solid var(--bdr);cursor:pointer" data-qo-id="'+r.id+'">'+
      '<td style="padding:9px 10px;font-family:monospace;font-size:11px;color:var(--txt3);white-space:nowrap">'+
        (f['Year']||'')+'–'+(f['Objective Number']||'')+
      '</td>'+
      '<td style="padding:9px 10px;font-size:11px;color:var(--txt3);font-family:monospace;white-space:nowrap">'+e(f['Year']||'')+'</td>'+
      '<td style="padding:9px 10px;white-space:nowrap">'+
        '<span style="font-size:10px;padding:2px 7px;border-radius:20px;font-family:monospace;font-weight:600;'+deptStyle+'">'+e(f['Department']||'')+'</span>'+
      '</td>'+
      '<td style="padding:9px 10px;color:var(--txt);line-height:1.5">'+
        e(objText)+
        (linkedItem?'<div style="margin-top:3px"><span style="font-size:10px;color:var(--blue);font-family:monospace;cursor:pointer" data-qo-opp="'+linkedItem._id+'">&#128203; SR-'+linkedSR+'</span></div>':'')+
      '</td>'+
      '<td style="padding:9px 10px;white-space:nowrap">'+
        '<span style="font-size:10px;font-family:monospace;padding:2px 8px;border-radius:20px;font-weight:600;'+
          (achieved?'background:var(--green-bg);color:var(--green);border:1px solid var(--green-bdr)':'background:var(--amber-bg);color:var(--amber);border:1px solid var(--amber-bdr)')+
        '">'+(achieved?'&#10003; Achieved':'In Progress')+'</span>'+
      '</td>'+
      '<td style="padding:9px 10px;font-size:11px;color:var(--txt3);white-space:nowrap">'+startD+'</td>'+
      '<td style="padding:9px 10px;font-size:11px;color:var(--txt3);white-space:nowrap">'+endD+'</td>'+
      '<td style="padding:9px 10px;font-size:11px;color:var(--txt3);white-space:nowrap">'+e(f['Monitoring Frequency']||'—')+'</td>'+
      '<td style="padding:9px 10px;text-align:center">'+
        '<div style="font-size:11px;font-family:monospace;font-weight:600;color:'+(pct===100?'var(--green)':pct>=50?'var(--amber)':'var(--red)')+'">'+pct+'%</div>'+
        '<div style="background:var(--bg3);border-radius:20px;height:3px;margin-top:3px;overflow:hidden">'+
          '<div style="height:100%;border-radius:20px;background:'+(pct===100?'var(--green)':pct>=50?'var(--amber)':'var(--red)')+';width:'+pct+'%"></div>'+
        '</div>'+
      '</td>'+
      '<td style="padding:9px 10px;font-size:11px;color:var(--txt2)">'+e(f['Responsibility']||'')+'</td>'+
      '<td style="padding:9px 6px;text-align:right;white-space:nowrap">'+
        '<button class="icon-btn edit" data-qo-edit="'+r.id+'" style="opacity:1">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-qo-del="'+r.id+'" style="opacity:1">'+IC_TRASH+'</button>'+
      '</td>'+
    '</tr>';
  }).join('');

  // Delegation
  tbody.onclick = function(ev) {
    var eb  = ev.target.closest('[data-qo-edit]');
    var db  = ev.target.closest('[data-qo-del]');
    var opp = ev.target.closest('[data-qo-opp]');
    if(eb)  { openQOModal(eb.dataset.qoEdit); return; }
    if(db)  { deleteQO(db.dataset.qoDel); return; }
    if(opp) { ev.stopPropagation(); openEditModal(opp.dataset.qoOpp); }
  };
  // Double-click row to edit
  tbody.ondblclick = function(ev) {
    var row = ev.target.closest('tr[data-qo-id]');
    if(row) openQOModal(row.dataset.qoId);
  };
}

function openQOModal(recordId) {
  qoEditId = recordId;
  var isNew = !recordId;
  var f = isNew ? {} : (qoRecords.find(function(r){return r.id===recordId;})||{}).fields || {};
  document.getElementById('qo-modal-title').textContent = isNew ? 'New Objective' : 'Edit Objective '+((f['Year']||'')+'-'+(f['Objective Number']||''));
  // Auto-number new objectives
  var nextNum = isNew ? (Math.max.apply(null, qoRecords.filter(function(r){return r.fields['Year']==='2026';}).map(function(r){return parseInt(r.fields['Objective Number'])||0;}).concat([0]))+1) : f['Objective Number']||'';
  document.getElementById('qo-ef-num').value    = nextNum;
  document.getElementById('qo-ef-year').value   = f['Year']||'2026';
  document.getElementById('qo-ef-dept').value   = f['Department']||'Sales';
  document.getElementById('qo-ef-status').value = f['Status']||'Under Process';
  document.getElementById('qo-ef-obj').value    = f['Objective']||'';
  document.getElementById('qo-ef-start').value  = (f['Start Date']||'').substring(0,10);
  document.getElementById('qo-ef-end').value    = (f['End Date']||'').substring(0,10);
  document.getElementById('qo-ef-freq').value   = f['Monitoring Frequency']||'Monthly';
  document.getElementById('qo-ef-pct').value    = Math.round((parseFloat(f['Completion %'])||0)*100);
  document.getElementById('qo-ef-resp').value   = f['Responsibility']||'';
  // Populate opportunity dropdown — load data first if needed
  function _populateQOOppDropdown(linkedId) {
    var qoOppSel = document.getElementById('qo-ef-opp');
    qoOppSel.innerHTML = '<option value="">— Not linked —</option>' +
      items.slice().sort(function(a,b){return (parseInt(b.sr_no)||0)-(parseInt(a.sr_no)||0);})
      .map(function(i){
        return '<option value="'+i._id+'"'+(i._id===linkedId?' selected':'')+'>SR-'+i.sr_no+' · '+e(i.project.substring(0,45))+'</option>';
      }).join('');
    qoOppSel.value = linkedId || '';
  }
  var linkedOppIds = f['Opportunity']||[];
  var linkedId = linkedOppIds.length>0 ? linkedOppIds[0] : '';
  document.getElementById('qo-modal').style.display='flex';
  if(items.length > 0) {
    _populateQOOppDropdown(linkedId);
  } else {
    // Load opportunities first then populate
    document.getElementById('qo-ef-opp').innerHTML = '<option value="">Loading…</option>';
    // Silent background fetch — don't disturb current screen
    (async function(){
      try {
        var url = WORKER_URL+'?pageSize=100';
        var allRecs = [], offset = null;
        do {
          var res = await fetch(url+(offset?'&offset='+encodeURIComponent(offset):''), {headers:getHeaders()});
          if(!res.ok) throw new Error('HTTP '+res.status);
          var data = await res.json();
          allRecs = allRecs.concat(data.records||[]);
          offset = data.offset||null;
        } while(offset);
        allRecords = allRecs;
        parseItems();
        _populateQOOppDropdown(linkedId);
      } catch(err) {
        document.getElementById('qo-ef-opp').innerHTML = '<option value="">— Not linked —</option>';
      }
    })();
  }
}

function closeQOModal() {
  document.getElementById('qo-modal').style.display='none';
  qoEditId = null;
}

async function saveQOModal() {
  if(!qoEditId) return;
  var pct = parseInt(document.getElementById('qo-ef-pct').value)||0;
  var fields = {
    'Objective Number':    parseInt(document.getElementById('qo-ef-num').value)||0,
    'Year':                document.getElementById('qo-ef-year').value,
    'Department':          document.getElementById('qo-ef-dept').value,
    'Status':              document.getElementById('qo-ef-status').value,
    'Objective':           document.getElementById('qo-ef-obj').value.trim(),
    'Monitoring Frequency':document.getElementById('qo-ef-freq').value.trim(),
    'Completion %':        pct/100,
    'Responsibility':      document.getElementById('qo-ef-resp').value.trim(),
  };
  var s = document.getElementById('qo-ef-start').value;
  var en= document.getElementById('qo-ef-end').value;
  fields['Start Date'] = s || null;
  fields['End Date'] = en || null;
  var oppSel = document.getElementById('qo-ef-opp').value;
  if(oppSel) fields['Opportunity'] = [oppSel];

  var savedId = qoEditId;
  var isNew   = !savedId;
  closeQOModal();
  try {
    var url    = isNew ? WORKER_URL+'/quality-objectives' : WORKER_URL+'/quality-objectives/'+savedId;
    var method = isNew ? 'POST' : 'PATCH';
    var res    = await fetch(url, {method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    if(isNew) {
      qoRecords.push(data);
    } else {
      var rec = qoRecords.find(function(r){return r.id===savedId;});
      if(rec) rec.fields = Object.assign(rec.fields, fields);
    }
    renderQO();
    toast(isNew ? 'Objective added' : 'Objective updated','ok');
  } catch(err) {
    toast('Failed: '+err.message,'err');
  }
}

async function exportQOtoExcel() {
  if(typeof XLSX==='undefined'){ toast('XLSX library not loaded — reload the page','err'); return; }
  var filterYear   = document.getElementById('qo-filter-year').value;
  var filterDept   = document.getElementById('qo-filter-dept').value;
  var filterStatus = document.getElementById('qo-filter-status').value;

  var recs = qoRecords.filter(function(r){
    var f = r.fields;
    if(filterYear   && f['Year']!==filterYear)       return false;
    if(filterDept   && f['Department']!==filterDept) return false;
    if(filterStatus && f['Status']!==filterStatus)   return false;
    return true;
  }).sort(function(a,b){
    var ya=a.fields['Year']||'', yb=b.fields['Year']||'';
    if(ya!==yb) return ya.localeCompare(yb);
    return (a.fields['Objective Number']||0)-(b.fields['Objective Number']||0);
  });

  if(!recs.length){ toast('No objectives to export','err'); return; }
  toast('Generating Excel…');

  try {
    var resp = await fetch('QO_Template.xlsx');
    if(!resp.ok) throw new Error('Could not load template (HTTP '+resp.status+')');
    var buf  = await resp.arrayBuffer();
    var wb   = XLSX.read(new Uint8Array(buf), {type:'array', cellStyles:true, cellNF:true});
    var wsName = wb.SheetNames[0];
    var ws     = wb.Sheets[wsName];

    // Remove all data rows (row index >= 2, preserve header rows 0-1)
    Object.keys(ws).forEach(function(addr){
      if(addr[0]==='!') return;
      if(XLSX.utils.decode_cell(addr).r >= 2) delete ws[addr];
    });

    // ISO date → Excel serial number
    function dateSerial(isoStr){
      if(!isoStr) return null;
      var d = new Date(isoStr);
      if(isNaN(d)) return null;
      return Math.round((d.getTime() - new Date(1899,11,30).getTime()) / 86400000);
    }

    // ── Palette ────────────────────────────────────────────────────
    var WHITE='FFFFFF', STRIPE='F5F8FC', TXT='1A1A1A', BDR='C8D0DA';
    var DEPT = {
      'Management':         {bg:'DEEAF1', fg:'1F5C85'},
      'Sales':              {bg:'E2EFDA', fg:'375623'},
      'Project Management': {bg:'EDE7F6', fg:'5C35A0'},
    };
    var STATUS = {
      'Achieved':     {bg:'E2EFDA', fg:'375623'},
      'Under Process':{bg:'FFF2CC', fg:'7F6000'},
    };

    function thin(){ return {style:'thin', color:{rgb:BDR}}; }
    function bdr(){  return {top:thin(), bottom:thin(), left:thin(), right:thin()}; }
    function base(bg, halign, wrap){
      return {
        font:{sz:10, color:{rgb:TXT}},
        fill:{patternType:'solid', fgColor:{rgb:bg||WHITE}},
        alignment:{horizontal:halign||'left', vertical:'center', wrapText:!!wrap},
        border:bdr()
      };
    }

    // Override column widths for readability
    ws['!cols'] = [
      {wch:5},  // A SN
      {wch:18}, // B Department
      {wch:54}, // C Objective
      {wch:14}, // D Status
      {wch:12}, // E Start
      {wch:12}, // F End
      {wch:16}, // G Methodology
      {wch:14}, // H Frequency
      {wch:10}, // I %
      {wch:28}, // J Steps
      {wch:12}, // K Step %
      {wch:14}, // L Step Status
      {wch:22}, // M Responsibility
    ];

    recs.forEach(function(r, i){
      var f      = r.fields;
      var rowIdx = i + 2;
      var rowBg  = i % 2 === 0 ? WHITE : STRIPE;
      var pct    = parseFloat(f['Completion %'])||0;
      var status = f['Status']||'Under Process';
      var dept   = f['Department']||'';
      var dc     = DEPT[dept]   || {bg:STRIPE, fg:TXT};
      var sc     = STATUS[status] || {bg:STRIPE, fg:TXT};
      var pctFg  = pct>=1 ? '375623' : pct>=0.5 ? '7F6000' : 'C00000';

      function put(c, t, v, style, fmt){
        var addr = XLSX.utils.encode_cell({c:c, r:rowIdx});
        var cell = (v===null||v===undefined||v==='') ? {t:'s',v:''} : {t:t, v:v};
        if(fmt) cell.z = fmt;
        cell.s = style;
        ws[addr] = cell;
      }

      var sd = dateSerial(f['Start Date']);
      var ed = dateSerial(f['End Date']);

      // A: SN
      put(0,'n', f['Objective Number']||0,
        Object.assign(base(rowBg,'center'), {font:{sz:10,bold:true,color:{rgb:TXT}}}));
      // B: Department (coloured)
      put(1,'s', dept,
        Object.assign(base(dc.bg,'center'), {font:{sz:10,bold:true,color:{rgb:dc.fg}}}));
      // C: Objective (wrap)
      put(2,'s', f['Objective']||'', base(rowBg,'left',true));
      // D: Status (coloured)
      put(3,'s', status,
        Object.assign(base(sc.bg,'center'), {font:{sz:10,bold:true,color:{rgb:sc.fg}}}));
      // E: Start Date
      put(4, sd?'n':'s', sd||'',
        Object.assign(base(rowBg,'center'), {font:{sz:10,color:{rgb:TXT}}}), sd?'D-MMM-YY':undefined);
      // F: End Date
      put(5, ed?'n':'s', ed||'',
        Object.assign(base(rowBg,'center'), {font:{sz:10,color:{rgb:TXT}}}), ed?'D-MMM-YY':undefined);
      // G: Methodology (italic)
      put(6,'s','Pareto Chart',
        Object.assign(base(rowBg,'center'), {font:{sz:10,italic:true,color:{rgb:'666666'}}}));
      // H: Frequency
      put(7,'s', f['Monitoring Frequency']||'', base(rowBg,'center'));
      // I: Completion % (coloured, bold)
      put(8,'n', pct,
        Object.assign(base(rowBg,'center'), {font:{sz:10,bold:true,color:{rgb:pctFg}}}), '0%');
      // J, K, L: Steps (blank)
      [9,10,11].forEach(function(c){ put(c,'s','', base(rowBg,'left')); });
      // M: Responsibility (wrap)
      put(12,'s', f['Responsibility']||'', base(rowBg,'left',true));
    });

    // Update sheet range
    var decoded = XLSX.utils.decode_range(ws['!ref']||'A1:M15');
    decoded.e.r = 1 + recs.length;
    ws['!ref'] = XLSX.utils.encode_range(decoded);

    var yearLabel = filterYear || (recs[0].fields['Year']||'export');
    XLSX.writeFile(wb, 'Quality_Objectives_'+yearLabel+'.xlsx');
    toast('Excel downloaded','ok');
  } catch(err){
    toast('Export failed: '+err.message,'err');
  }
}

// ================================================================
// EMPLOYEES
// ================================================================
var empRecords  = [];
var empLoaded   = false;
var empEditId   = null;
var empCerts    = [];
var empCertsLoaded = false;

function showEmployees() {
  if(!canAccess('employees')) { toast('Employees is restricted to your role','err'); return; }
  sessionStorage.setItem('mbb_screen','employees');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('employees-screen').style.display='flex';
  if(!empLoaded) loadEmployees();
  else renderEmployees();
}

function filterEmployees() {
  var q = ((document.getElementById('emp-search')||{}).value||'').toLowerCase().trim();
  var cntEl = document.getElementById('emp-count');
  var all = empRecords;
  var filtered = q ? all.filter(function(r){
    var name = (r.fields['Employee Name']||'').toLowerCase();
    return name.indexOf(q) !== -1;
  }) : all;
  var activeCount = filtered.filter(function(r){ return r.fields['Active'] !== false; }).length;
  if(cntEl) cntEl.textContent = activeCount+' active'+(filtered.length > activeCount ? ', '+(filtered.length-activeCount)+' former' : '');
  renderFilteredEmployees(filtered);
}

function empCardHtml(r, isInactive) {
  var f = r.fields;
  var name = f['Employee Name']||'Unknown';
  var cardStyle = isInactive ? 'opacity:.65;filter:grayscale(.4)' : '';
  return '<div class="emp-card" style="'+cardStyle+'">'+
    '<div class="emp-card-header">'+
      '<div class="emp-avatar" style="'+(isInactive?'background:var(--txt3)':'')+'">'+initials(name)+'</div>'+
      '<div>'+
        '<div class="emp-name">'+e(name)+'</div>'+
        (f['Date of Birth']?'<div class="emp-dob">DOB: '+fmtDate(f['Date of Birth'])+'</div>':'')+
        (f['Start Date']?'<div class="emp-dob" style="color:var(--amber)">Joined: '+fmtDate(f['Start Date'])+'</div>':'')+
        (f['Username']?'<div style="margin-top:4px"><span style="font-size:10px;font-family:monospace;color:var(--green);background:var(--green-bg,rgba(40,167,69,.1));border:1px solid rgba(40,167,69,.3);border-radius:10px;padding:2px 7px">@'+e(f['Username'])+'</span></div>':'')+
        (isInactive?'<div style="margin-top:4px"><span style="font-size:10px;padding:2px 8px;border-radius:10px;background:var(--bdr2);color:var(--txt3);font-weight:600">Inactive</span></div>':'')+
      '</div>'+
    '</div>'+
    '<div class="emp-body" style="display:none">'+
      '<div class="emp-section-lbl">&#128246; Passport</div>'+
      '<div class="emp-row"><span class="emp-row-lbl">Number</span><span class="emp-row-val">'+e(f['Passport Number']||'—')+'</span></div>'+
      '<div class="emp-row"><span class="emp-row-lbl">Expiry</span><span class="emp-row-val '+expiryClass(f['Passport Expiry'])+'">'+expiryLabel(f['Passport Expiry'])+'</span>'+docLink(f['Link to Passport'],'View Passport')+'</div>'+
      '<div class="emp-section-lbl">&#127482;&#127462; Emirates ID</div>'+
      '<div class="emp-row"><span class="emp-row-lbl">Number</span><span class="emp-row-val">'+e(f['Emirates ID Number']||'—')+'</span></div>'+
      '<div class="emp-row"><span class="emp-row-lbl">Expiry</span><span class="emp-row-val '+expiryClass(f['Emirates ID Expiry'])+'">'+expiryLabel(f['Emirates ID Expiry'])+'</span>'+docLink(f['Link to Emirates ID'],'View ID')+'</div>'+
      '<div class="emp-section-lbl">&#128222; Visa</div>'+
      '<div class="emp-row"><span class="emp-row-lbl">File No.</span><span class="emp-row-val">'+e(f['Visa File Number']||'—')+'</span></div>'+
      '<div class="emp-row"><span class="emp-row-lbl">Expiry</span><span class="emp-row-val '+expiryClass(f['Visa Expiry'])+'">'+expiryLabel(f['Visa Expiry'])+'</span>'+docLink(f['Link to Visa'],'View Visa')+'</div>'+
      '<div class="emp-section-lbl">&#128138; Health Insurance</div>'+
      '<div class="emp-row"><span class="emp-row-lbl">Policy No.</span><span class="emp-row-val">'+e(f['Health Insurance Policy Number']||'—')+'</span></div>'+
      '<div class="emp-row"><span class="emp-row-lbl">Member No.</span><span class="emp-row-val">'+e(f['Health Insurance Membership Number']||'—')+'</span>'+docLink(f['Link to Health Insurance Card'],'View Card')+'</div>'+
      (f['EC Local Name']||f['EC Home Name']?
        '<div class="emp-section-lbl">&#128680; Emergency Contacts</div>'+
        (f['EC Local Name']?
          '<div style="font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:var(--txt3);margin:4px 0 2px;font-family:monospace">Local (UAE)</div>'+
          '<div class="emp-row"><span class="emp-row-lbl">Name</span><span class="emp-row-val">'+e(f['EC Local Name'])+'</span></div>'+
          (f['EC Local Relationship']?'<div class="emp-row"><span class="emp-row-lbl">Relationship</span><span class="emp-row-val">'+e(f['EC Local Relationship'])+'</span></div>':'')+
          (f['EC Local Phone']?'<div class="emp-row"><span class="emp-row-lbl">Phone</span><span class="emp-row-val">'+e(f['EC Local Phone'])+'</span></div>':'')+
          (f['EC Local Email']?'<div class="emp-row"><span class="emp-row-lbl">Email</span><span class="emp-row-val">'+e(f['EC Local Email'])+'</span></div>':'')
        :'')+
        (f['EC Home Name']?
          '<div style="font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:var(--txt3);margin:4px 0 2px;font-family:monospace">Home Country</div>'+
          '<div class="emp-row"><span class="emp-row-lbl">Name</span><span class="emp-row-val">'+e(f['EC Home Name'])+'</span></div>'+
          (f['EC Home Relationship']?'<div class="emp-row"><span class="emp-row-lbl">Relationship</span><span class="emp-row-val">'+e(f['EC Home Relationship'])+'</span></div>':'')+
          (f['EC Home Phone']?'<div class="emp-row"><span class="emp-row-lbl">Phone</span><span class="emp-row-val">'+e(f['EC Home Phone'])+'</span></div>':'')+
          (f['EC Home Email']?'<div class="emp-row"><span class="emp-row-lbl">Email</span><span class="emp-row-val">'+e(f['EC Home Email'])+'</span></div>':'')
        :'')
      :'')+
    '</div>'+
    '<div class="emp-card-footer">'+
      '<button class="btn-sm" onclick="empToggleDetails(this)">&#9660; Details</button>'+
      '<button class="btn-sm" data-emp-edit="'+r.id+'">&#9998; Edit</button>'+
      (isInactive
        ? '<button class="btn-sm" style="color:var(--green);border-color:var(--green)" onclick="setEmployeeActive(\''+r.id+'\',true)">&#10003; Reactivate</button>'
        : '<button class="btn-sm" style="color:var(--amber);border-color:var(--amber)" onclick="empViewLeaveFromCard(\''+r.id+'\')" >&#128197; Leave</button>'+
          '<button class="btn-sm" style="color:var(--red);border-color:var(--red)" onclick="setEmployeeActive(\''+r.id+'\',false)">&#128683; Mark Inactive</button>'
      )+
    '</div>'+
  '</div>';
}

function renderFilteredEmployees(records) {
  var grid = document.getElementById('emp-grid');
  if(!grid) return;
  if(records.length===0) {
    grid.innerHTML='<div style="padding:48px;text-align:center;color:var(--txt3);grid-column:1/-1">No employees match your search</div>';
    return;
  }
  grid.onclick = function(ev){
    var eb=ev.target.closest('[data-emp-edit]');
    if(eb){ showEmployeeModal(eb.dataset.empEdit); return; }
  };
  var active   = records.filter(function(r){ return r.fields['Active'] !== false; });
  var inactive = records.filter(function(r){ return r.fields['Active'] === false; });
  var html = active.map(function(r){ return empCardHtml(r, false); }).join('');
  if(inactive.length) {
    html += '<div style="grid-column:1/-1;margin:24px 0 12px;display:flex;align-items:center;gap:12px">'+
      '<div style="flex:1;height:1px;background:var(--bdr)"></div>'+
      '<div style="font-size:11px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:var(--txt3);white-space:nowrap">&#128683; Former Employees ('+inactive.length+')</div>'+
      '<div style="flex:1;height:1px;background:var(--bdr)"></div>'+
    '</div>';
    html += inactive.map(function(r){ return empCardHtml(r, true); }).join('');
  }
  grid.innerHTML = html;
}

async function loadEmployees() {
  var grid = document.getElementById('emp-grid');
  if(grid) grid.innerHTML = '<div style="padding:40px;text-align:center;color:var(--txt3)">Loading…</div>';
  try {
    var res  = await fetch(WORKER_URL+'/employees?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    empRecords = (data.records||[]).sort(function(a,b){ return (a.fields['Employee Name']||'').localeCompare(b.fields['Employee Name']||''); });
    empLoaded  = true;
    renderEmployees();
  } catch(err) {
    if(grid) grid.innerHTML = '<div style="padding:20px;color:var(--red)">Failed to load: '+err.message+'</div>';
  }
}

function expiryClass(dateStr) {
  if(!dateStr) return '';
  var d = new Date(dateStr); var now = new Date();
  var days = Math.round((d-now)/(1000*60*60*24));
  if(days < 0)   return 'expiry-overdue';
  if(days <= 60) return 'expiry-soon';
  return 'expiry-ok';
}

function fmtDate(dateStr) {
  if(!dateStr) return '—';
  var d = new Date(dateStr);
  return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});
}

function expiryLabel(dateStr) {
  if(!dateStr) return '—';
  var d = new Date(dateStr); var now = new Date();
  var days = Math.round((d-now)/(1000*60*60*24));
  var base = fmtDate(dateStr);
  if(days < 0)   return base+' (expired)';
  if(days <= 60) return base+' ('+days+'d)';
  return base;
}

function docLink(url, label) {
  if(!url) return '<span style="font-size:11px;color:var(--txt3);opacity:.4">No link</span>';
  return '<a class="emp-doc-link" href="'+e(url)+'" target="_blank" rel="noopener">&#128279; '+label+'</a>';
}

function initials(name) {
  if(!name) return '?';
  return name.trim().split(/\s+/).map(function(w){return w[0]||'';}).slice(0,2).join('').toUpperCase();
}

function empToggleDetails(btn) {
  var body = btn.closest('.emp-card').querySelector('.emp-body');
  var isOpen = body.style.display !== 'none';
  body.style.display = isOpen ? 'none' : 'block';
  btn.textContent = isOpen ? '▼ Details' : '▲ Hide';
}

async function setEmployeeActive(id, isActive) {
  if(!isActive) {
    var empRec = empRecords.find(function(r){ return r.id===id; });
    var empName = (empRec && empRec.fields['Employee Name']) || 'this employee';
    var ok = await showDepartureChecklist(empName);
    if(!ok) return;
    sendDepartureEmail(empName);
  }
  try {
    var res = await fetch(WORKER_URL+'/employees/'+id, {
      method:'PATCH', headers:getHeaders(),
      body: JSON.stringify({fields:{'Active': isActive}})
    });
    if(!res.ok) throw new Error('HTTP '+res.status);
    var rec = empRecords.find(function(r){ return r.id===id; });
    if(rec) rec.fields['Active'] = isActive;
    renderEmployees();
    toast(isActive ? 'Employee reactivated' : 'Employee marked as inactive', 'ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

function renderEmployees() {
  var grid = document.getElementById('emp-grid');
  if(!grid) return;
  if(empRecords.length===0) {
    grid.innerHTML='<div style="padding:48px;text-align:center;color:var(--txt3);grid-column:1/-1">No employees added yet.<br><br><button class="btn-pri" onclick="showEmployeeModal(null)">+ Add First Employee</button></div>';
    return;
  }
  filterEmployees();
  return; // rendered via filterEmployees
  grid.innerHTML = empRecords.map(function(r){
    var f = r.fields;
    var name = f['Employee Name']||'Unknown';
    return '<div class="emp-card">'+
      '<div class="emp-card-header">'+
        '<div class="emp-avatar">'+initials(name)+'</div>'+
        '<div>'+
          '<div class="emp-name">'+e(name)+'</div>'+
          (f['Date of Birth']?'<div class="emp-dob">DOB: '+fmtDate(f['Date of Birth'])+'</div>':'')+
          (f['Start Date']?'<div class="emp-dob" style="color:var(--amber)">Joined: '+fmtDate(f['Start Date'])+'</div>':'')+
        '</div>'+
      '</div>'+
      '<div class="emp-body">'+
        // Passport
        '<div class="emp-section-lbl">&#128246; Passport</div>'+
        '<div class="emp-row"><span class="emp-row-lbl">Number</span><span class="emp-row-val">'+e(f['Passport Number']||'—')+'</span></div>'+
        '<div class="emp-row"><span class="emp-row-lbl">Expiry</span><span class="emp-row-val '+expiryClass(f['Passport Expiry'])+'">'+expiryLabel(f['Passport Expiry'])+'</span>'+docLink(f['Link to Passport'],'View Passport')+'</div>'+
        // Emirates ID
        '<div class="emp-section-lbl">&#127482;&#127462; Emirates ID</div>'+
        '<div class="emp-row"><span class="emp-row-lbl">Number</span><span class="emp-row-val">'+e(f['Emirates ID Number']||'—')+'</span></div>'+
        '<div class="emp-row"><span class="emp-row-lbl">Expiry</span><span class="emp-row-val '+expiryClass(f['Emirates ID Expiry'])+'">'+expiryLabel(f['Emirates ID Expiry'])+'</span>'+
          docLink(f['Link to Emirates ID'],'View ID')+'</div>'+
        // Visa
        '<div class="emp-section-lbl">&#128222; Visa</div>'+
        '<div class="emp-row"><span class="emp-row-lbl">File No.</span><span class="emp-row-val">'+e(f['Visa File Number']||'—')+'</span></div>'+
        '<div class="emp-row"><span class="emp-row-lbl">Expiry</span><span class="emp-row-val '+expiryClass(f['Visa Expiry'])+'">'+expiryLabel(f['Visa Expiry'])+'</span>'+
          docLink(f['Link to Visa'],'View Visa')+'</div>'+
        // Health Insurance
        '<div class="emp-section-lbl">&#128138; Health Insurance</div>'+
        '<div class="emp-row"><span class="emp-row-lbl">Policy No.</span><span class="emp-row-val">'+e(f['Health Insurance Policy Number']||'—')+'</span></div>'+
        '<div class="emp-row"><span class="emp-row-lbl">Member No.</span><span class="emp-row-val">'+e(f['Health Insurance Membership Number']||'—')+'</span>'+
          docLink(f['Link to Health Insurance Card'],'View Card')+'</div>'+
      '</div>'+
      '<div class="emp-card-footer">'+
        '<button class="btn-sm" data-emp-edit="'+r.id+'">&#9998; Edit</button>'+
        '<button class="btn-sm" style="color:var(--amber);border-color:var(--amber)" onclick="empViewLeaveFromCard(\''+r.id+'\')" >&#128197; Leave</button>'+
        '<button class="btn-sm" style="color:var(--red);border-color:var(--red)" data-emp-del="'+r.id+'" data-emp-name="'+e(name)+'">&#128465; Delete</button>'+
      '</div>'+
    '</div>';
  }).join('');
}

async function showEmployeeModal(recordId) {
  empEditId = recordId;
  var isNew = !recordId;
  document.getElementById('emp-modal-title').textContent = isNew ? 'Add Employee' : 'Edit Employee';
  var f = isNew ? {} : (empRecords.find(function(r){return r.id===recordId;})||{}).fields||{};
  var fields = ['empf-name','empf-dob','empf-pp-num','empf-pp-exp','empf-eid-num','empf-eid-exp',
    'empf-eid-link','empf-visa-num','empf-visa-exp','empf-visa-link','empf-hi-policy','empf-hi-member','empf-hi-link','empf-start',
    'empf-ec-local-name','empf-ec-local-email','empf-ec-local-phone','empf-ec-local-rel',
    'empf-ec-home-name','empf-ec-home-email','empf-ec-home-phone','empf-ec-home-rel'];
  var fmap   = {
    'empf-name':'Employee Name','empf-dob':'Date of Birth',
    'empf-pp-num':'Passport Number','empf-pp-exp':'Passport Expiry','empf-pp-link':'Link to Passport',
    'empf-eid-num':'Emirates ID Number','empf-eid-exp':'Emirates ID Expiry','empf-eid-link':'Link to Emirates ID',
    'empf-visa-num':'Visa File Number','empf-visa-exp':'Visa Expiry','empf-visa-link':'Link to Visa',
    'empf-hi-policy':'Health Insurance Policy Number','empf-hi-member':'Health Insurance Membership Number',
    'empf-hi-link':'Link to Health Insurance Card',
    'empf-start':'Start Date',
    'empf-ec-local-name':'EC Local Name','empf-ec-local-email':'EC Local Email',
    'empf-ec-local-phone':'EC Local Phone','empf-ec-local-rel':'EC Local Relationship',
    'empf-ec-home-name':'EC Home Name','empf-ec-home-email':'EC Home Email',
    'empf-ec-home-phone':'EC Home Phone','empf-ec-home-rel':'EC Home Relationship'
  };
  fields.forEach(function(id){
    var el=document.getElementById(id); if(!el) return;
    var val = f[fmap[id]]||'';
    if(el.type==='date') el.value=(val||'').substring(0,10);
    else el.value=val;
  });
  var activeEl = document.getElementById('empf-active');
  if(activeEl) activeEl.checked = (f['Active'] !== false);
  var trackLeaveEl = document.getElementById('empf-track-leave');
  if(trackLeaveEl) trackLeaveEl.checked = (f['Track_Leave'] !== false);
  // Populate username dropdown
  var unameEl = document.getElementById('empf-username');
  if(unameEl) {
    if(!adminUsers.length) {
      try {
        var ud = await fetch(WORKER_URL+'/users?pageSize=100',{headers:getHeaders()}).then(function(r){return r.json();});
        adminUsers = ud.records||[];
      } catch(ex){}
    }
    var currentUname = f['Username']||'';
    unameEl.innerHTML = '<option value="">— No portal account —</option>' +
      adminUsers.map(function(u){
        var uname = u.fields['Username']||'';
        var label = (u.fields['Name']||uname)+' (@'+uname+')';
        return '<option value="'+e(uname)+'"'+(uname===currentUname?' selected':'')+'>'+e(label)+'</option>';
      }).join('');
  }
  var lvBtn=document.getElementById('emp-view-leave-btn');
  if(lvBtn) lvBtn.style.display = recordId ? '' : 'none';
  var delBtn=document.getElementById('emp-delete-btn');
  if(delBtn) delBtn.style.display = recordId ? '' : 'none';
  empCerts=[]; empCertsLoaded=false;
  switchEmpTab('details');
  var addForm=document.getElementById('emp-cert-add-form');
  if(addForm) addForm.style.display='none';
  var addBtn=document.getElementById('emp-cert-add-btn');
  if(addBtn) addBtn.style.display='';
  document.getElementById('emp-modal').style.display='flex';
  setTimeout(function(){ document.getElementById('empf-name').focus(); },50);
}

function closeEmployeeModal() {
  document.getElementById('emp-modal').style.display='none';
  empEditId=null;
  empCerts=[];
  empCertsLoaded=false;
  switchEmpTab('details');
  var addForm=document.getElementById('emp-cert-add-form');
  if(addForm) addForm.style.display='none';
  var addBtn=document.getElementById('emp-cert-add-btn');
  if(addBtn) addBtn.style.display='';
}

function switchEmpTab(tab) {
  ['details','documents','certs','emergency'].forEach(function(t){
    var btn=document.getElementById('emp-tab-'+t);
    var content=document.getElementById('emp-tab-content-'+t);
    if(btn) btn.classList.toggle('active', t===tab);
    if(content) content.style.display = t===tab ? '' : 'none';
  });
  var saveBtn=document.getElementById('emp-modal-save-btn');
  if(saveBtn) saveBtn.style.display = tab==='certs' ? 'none' : '';
  if(tab==='certs' && empEditId && !empCertsLoaded) loadEmpCerts(empEditId);
  if(tab==='certs' && !empEditId) {
    var list=document.getElementById('emp-certs-list');
    if(list) list.innerHTML='<div style="font-size:12px;color:var(--txt3);padding:24px 0;text-align:center">Save the employee first to add certificates.</div>';
  }
}

async function loadEmpCerts(empId) {
  var status=document.getElementById('emp-certs-status');
  if(status){ status.style.display=''; status.textContent='Loading…'; }
  try {
    var res=await fetch(WORKER_URL+'/employee-certificates?employee_id='+encodeURIComponent(empId),{headers:getHeaders()});
    var data=await res.json();
    empCerts=(data.records||[]).map(function(r){ return Object.assign({id:r.id},r.fields||r); });
    empCertsLoaded=true;
    renderEmpCerts();
  } catch(err){ if(status) status.textContent='Failed to load certificates'; }
  if(status) status.style.display='none';
}

function renderEmpCerts() {
  var list=document.getElementById('emp-certs-list');
  if(!list) return;
  if(!empCerts.length){
    list.innerHTML='<div style="font-size:12px;color:var(--txt3);padding:16px 0;text-align:center">No certificates added yet.</div>';
    return;
  }
  var today=new Date(); today.setHours(0,0,0,0);
  var soon=new Date(today); soon.setDate(soon.getDate()+90);
  list.innerHTML=empCerts.map(function(c){
    var expDate = c.expiry_date ? new Date(c.expiry_date) : null;
    var expColor='var(--txt2)';
    var expLabel='';
    if(expDate){
      expDate.setHours(0,0,0,0);
      if(expDate<today){ expColor='var(--red)'; expLabel=' · EXPIRED'; }
      else if(expDate<=soon){ expColor='var(--amber)'; expLabel=' · expiring soon'; }
    }
    var expTxt = c.expiry_date ? ('<span style="color:'+expColor+'">Expires: '+fmtDate(c.expiry_date)+expLabel+'</span>') : '';
    var issueTxt = c.issue_date ? 'Issued: '+fmtDate(c.issue_date) : '';
    var link = c.document_url ? '<a href="'+e(c.document_url)+'" target="_blank" style="font-size:11px;color:var(--accent)">View Document ↗</a>' : '';
    return '<div style="border:1px solid var(--bdr);border-radius:var(--r);padding:12px 14px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:flex-start;gap:12px">'+
      '<div style="flex:1;min-width:0">'+
        '<div style="font-size:13px;font-weight:600;color:var(--txt);margin-bottom:3px">'+e(c.name)+'</div>'+
        (c.issuing_body?'<div style="font-size:12px;color:var(--txt2);margin-bottom:3px">'+e(c.issuing_body)+'</div>':'')+
        '<div style="font-size:11px;color:var(--txt3);display:flex;gap:12px;flex-wrap:wrap">'+
          (issueTxt?'<span>'+issueTxt+'</span>':'')+
          (expTxt?expTxt:'')+
        '</div>'+
        (link?'<div style="margin-top:5px">'+link+'</div>':'')+
      '</div>'+
      '<button onclick="deleteEmpCert(\''+c.id+'\')" style="background:none;border:none;cursor:pointer;color:var(--txt3);font-size:14px;flex-shrink:0;padding:2px 4px" title="Delete">&#10005;</button>'+
    '</div>';
  }).join('');
}

function showEmpCertForm() {
  var form=document.getElementById('emp-cert-add-form');
  var btn=document.getElementById('emp-cert-add-btn');
  if(form){ ['empf-cert-name','empf-cert-issuer','empf-cert-url'].forEach(function(id){ var el=document.getElementById(id); if(el) el.value=''; }); ['empf-cert-issue','empf-cert-expiry'].forEach(function(id){ var el=document.getElementById(id); if(el) el.value=''; }); form.style.display=''; }
  if(btn) btn.style.display='none';
  setTimeout(function(){ var n=document.getElementById('empf-cert-name'); if(n) n.focus(); },50);
}

function cancelEmpCert() {
  var form=document.getElementById('emp-cert-add-form');
  var btn=document.getElementById('emp-cert-add-btn');
  if(form) form.style.display='none';
  if(btn) btn.style.display='';
}

async function saveEmpCert() {
  var name=(document.getElementById('empf-cert-name')||{}).value||'';
  name=name.trim();
  if(!name){ document.getElementById('empf-cert-name').focus(); return; }
  if(!empEditId){ toast('Save employee first','err'); return; }
  var fields={
    'employee_id': empEditId,
    'name': name,
    'issuing_body': ((document.getElementById('empf-cert-issuer')||{}).value||'').trim()||null,
    'issue_date': (document.getElementById('empf-cert-issue')||{}).value||null,
    'expiry_date': (document.getElementById('empf-cert-expiry')||{}).value||null,
    'document_url': ((document.getElementById('empf-cert-url')||{}).value||'').trim()||null,
  };
  Object.keys(fields).forEach(function(k){ if(fields[k]==='') fields[k]=null; });
  try {
    var res=await fetch(WORKER_URL+'/employee-certificates',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data=await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    empCerts.push(Object.assign({id:data.id},data.fields||data));
    renderEmpCerts();
    cancelEmpCert();
    toast('Certificate added','ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

async function deleteEmpCert(certId) {
  if(!confirm('Delete this certificate?')) return;
  try {
    var res=await fetch(WORKER_URL+'/employee-certificates/'+certId,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    empCerts=empCerts.filter(function(c){ return c.id!==certId; });
    renderEmpCerts();
    toast('Certificate deleted','ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

// opts.showNa = true adds an "N/A — Skip checks" button (used for delete path)
// With showNa: resolves 'confirmed', 'na', or null. Without: resolves true or false.
function showDepartureChecklist(empName, opts) {
  var showNa = opts && opts.showNa;
  var confirmLabel = showNa ? 'Confirm &amp; Delete' : 'Mark as Departed';
  return new Promise(function(resolve) {
    var el = document.getElementById('_app-modal');
    if(!el){ el=document.createElement('div'); el.id='_app-modal'; el.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:8000;display:flex;align-items:center;justify-content:center;padding:16px'; document.body.appendChild(el); }
    el.innerHTML =
      '<div style="background:var(--bg);border:1px solid var(--bdr2);border-radius:10px;padding:28px 28px 22px;max-width:460px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.18)">'+
        '<div style="font-size:28px;margin-bottom:12px">&#128683;</div>'+
        '<div style="font-size:15px;font-weight:700;color:var(--txt);margin-bottom:6px">Departure Off-boarding</div>'+
        '<div style="font-size:13px;color:var(--txt2);margin-bottom:18px"><b>'+e(empName)+'</b> is being marked as departed. Please make sure these steps are actioned:</div>'+
        '<div style="display:flex;flex-direction:column;gap:12px;margin-bottom:20px">'+
          '<label style="display:flex;align-items:flex-start;gap:10px;font-size:13px;color:var(--txt);cursor:pointer"><input type="checkbox" style="margin-top:2px;flex-shrink:0"><span><b>Notify insurance company</b><br><span style="color:var(--txt2);font-size:12px">Email them to cancel coverage and request a credit note</span></span></label>'+
          '<label style="display:flex;align-items:flex-start;gap:10px;font-size:13px;color:var(--txt);cursor:pointer"><input type="checkbox" style="margin-top:2px;flex-shrink:0"><span><b>Cancel visa</b><br><span style="color:var(--txt2);font-size:12px">Initiate visa cancellation with PRO</span></span></label>'+
          '<label style="display:flex;align-items:flex-start;gap:10px;font-size:13px;color:var(--txt);cursor:pointer"><input type="checkbox" style="margin-top:2px;flex-shrink:0"><span><b>Remove portal access</b><br><span style="color:var(--txt2);font-size:12px">Deactivate the employee\'s portal account if they have one</span></span></label>'+
          '<label style="display:flex;align-items:flex-start;gap:10px;font-size:13px;color:var(--txt);cursor:pointer"><input type="checkbox" style="margin-top:2px;flex-shrink:0"><span><b>Collect company property</b><br><span style="color:var(--txt2);font-size:12px">Laptop, access cards, keys, etc.</span></span></label>'+
        '</div>'+
        '<div style="font-size:11px;color:var(--txt3);margin-bottom:18px">A reminder email will be sent to the admin.</div>'+
        '<div style="display:flex;justify-content:flex-end;gap:8px">'+
          '<button id="_dep-cancel" class="btn-cancel" style="padding:8px 16px">Cancel</button>'+
          (showNa ? '<button id="_dep-na" class="btn-cancel" style="padding:8px 16px">N/A — Skip checks</button>' : '')+
          '<button id="_dep-confirm" style="padding:8px 18px;border-radius:var(--r);font-size:13px;font-weight:600;cursor:pointer;font-family:\'IBM Plex Sans\',sans-serif;background:var(--red);color:#fff;border:none">'+confirmLabel+'</button>'+
        '</div>'+
      '</div>';
    el.style.display='flex';
    function close(val){ el.style.display='none'; el.innerHTML=''; resolve(val); }
    document.getElementById('_dep-cancel').onclick=function(){ close(showNa ? null : false); };
    document.getElementById('_dep-confirm').onclick=function(){ close(showNa ? 'confirmed' : true); };
    if(showNa) document.getElementById('_dep-na').onclick=function(){ close('na'); };
    el.onclick=function(ev){ if(ev.target===el) close(showNa ? null : false); };
  });
}

async function sendDepartureEmail(empName) {
  var html = '<div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#333">'+
    '<h2 style="color:#b91c1c;margin-bottom:4px">Employee Departure — Action Required</h2>'+
    '<p style="margin-top:0"><b>'+e(empName)+'</b> has been marked as departed in the portal.</p>'+
    '<p>Please ensure the following off-boarding steps are completed:</p>'+
    '<table style="width:100%;border-collapse:collapse;margin-top:8px">'+
      '<tr style="background:#fef2f2"><td style="padding:10px 14px;border:1px solid #fca5a5;font-weight:700;color:#b91c1c;width:200px">&#9888; Notify insurance</td>'+
        '<td style="padding:10px 14px;border:1px solid #fca5a5">Email the insurance company to cancel coverage and request a credit note for the remaining period.</td></tr>'+
      '<tr><td style="padding:10px 14px;border:1px solid #e5e7eb;font-weight:600">Cancel visa</td>'+
        '<td style="padding:10px 14px;border:1px solid #e5e7eb">Initiate visa cancellation with PRO.</td></tr>'+
      '<tr style="background:#f9fafb"><td style="padding:10px 14px;border:1px solid #e5e7eb;font-weight:600">Remove portal access</td>'+
        '<td style="padding:10px 14px;border:1px solid #e5e7eb">Deactivate the employee\'s portal account if they have one.</td></tr>'+
      '<tr><td style="padding:10px 14px;border:1px solid #e5e7eb;font-weight:600">Collect company property</td>'+
        '<td style="padding:10px 14px;border:1px solid #e5e7eb">Laptop, access cards, keys, etc.</td></tr>'+
    '</table>'+
    '<p style="margin-top:20px"><a href="https://mbellab.github.io" style="color:#2980b9">Open Portal &#8594;</a></p>'+
  '</div>';
  try {
    await fetch(WORKER_URL+'/send-report', {method:'POST', headers:getHeaders(), body:JSON.stringify({
      subject: 'Departure Off-boarding: '+empName,
      html: html,
    })});
  } catch(err){ console.warn('Departure email failed:', err); }
}

async function saveEmployee() {
  var name = document.getElementById('empf-name').value.trim();
  if(!name){ document.getElementById('empf-name').focus(); return; }
  var startDate = document.getElementById('empf-start').value||null;
  var savedId = empEditId;
  var fmap = {
    'empf-name':'Employee Name','empf-dob':'Date of Birth',
    'empf-pp-num':'Passport Number','empf-pp-exp':'Passport Expiry','empf-pp-link':'Link to Passport',
    'empf-eid-num':'Emirates ID Number','empf-eid-exp':'Emirates ID Expiry','empf-eid-link':'Link to Emirates ID',
    'empf-visa-num':'Visa File Number','empf-visa-exp':'Visa Expiry','empf-visa-link':'Link to Visa',
    'empf-hi-policy':'Health Insurance Policy Number','empf-hi-member':'Health Insurance Membership Number',
    'empf-hi-link':'Link to Health Insurance Card',
    'empf-start':'Start Date',
    'empf-username':'Username',
    'empf-ec-local-name':'EC Local Name','empf-ec-local-email':'EC Local Email',
    'empf-ec-local-phone':'EC Local Phone','empf-ec-local-rel':'EC Local Relationship',
    'empf-ec-home-name':'EC Home Name','empf-ec-home-email':'EC Home Email',
    'empf-ec-home-phone':'EC Home Phone','empf-ec-home-rel':'EC Home Relationship'
  };
  var fields={};
  Object.keys(fmap).forEach(function(id){
    var el=document.getElementById(id); if(!el) return;
    var val=el.value.trim();
    fields[fmap[id]] = val || null;
  });
  var activeEl = document.getElementById('empf-active');
  if(activeEl) fields['Active'] = activeEl.checked;
  var trackLeaveEl = document.getElementById('empf-track-leave');
  if(trackLeaveEl) fields['Track_Leave'] = trackLeaveEl.checked;

  // Departure checklist — fires when an existing active employee is being deactivated
  if(savedId && activeEl && !activeEl.checked) {
    var prevRec = empRecords.find(function(r){ return r.id===savedId; });
    if(prevRec && prevRec.fields['Active'] !== false) {
      var ok = await showDepartureChecklist(name);
      if(!ok) return;
      sendDepartureEmail(name);
    }
  }

  closeEmployeeModal();
  var cleanFields = fields;
  try {
    var url    = savedId ? WORKER_URL+'/employees/'+savedId : WORKER_URL+'/employees';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:cleanFields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    if(savedId) {
      var rec=empRecords.find(function(r){return r.id===savedId;});
      if(rec) rec.fields=Object.assign(rec.fields,cleanFields);
    } else {
      empRecords.push(data);
    }
    empRecords.sort(function(a,b){return (a.fields['Employee Name']||'').localeCompare(b.fields['Employee Name']||'');});
    renderEmployees();
    toast((savedId?'Employee updated':'Employee added'),'ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}
function empViewLeave() {
  var empId = empEditId;
  closeEmployeeModal();
  showEmployeeLeave();
  // Wait for screen to load then open employee detail
  setTimeout(function(){
    if(empId) openEmpDetail(empId);
  }, elLoaded ? 100 : 1500);
}
function empViewLeaveFromCard(empId) {
  empEditId = empId;
  showEmployeeLeave();
  setTimeout(function(){ if(empId) openEmpDetail(empId); }, elLoaded ? 100 : 1500);
}



async function deleteEmployee(recordId, name) {
  var rec = empRecords.find(function(r){ return r.id===recordId; });
  var isActive = !rec || rec.fields['Active'] !== false;
  var result;
  if(isActive) {
    result = await showDepartureChecklist(name, {showNa: true});
  } else {
    var ok = await appConfirm({
      icon: '&#128683;',
      title: 'Delete employee?',
      body: 'This will permanently delete <b>'+e(name)+'</b>.<br><br>This cannot be undone.',
      confirmLabel: 'Delete',
      confirmStyle: 'background:var(--red);color:#fff;border:none',
    });
    result = ok ? 'confirmed' : null;
  }
  if(result === null) return;
  if(result === 'confirmed') sendDepartureEmail(name);
  try {
    var res=await fetch(WORKER_URL+'/employees/'+recordId,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    empRecords=empRecords.filter(function(r){return r.id!==recordId;});
    renderEmployees();
    toast('Employee deleted','ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

function deleteEmployeeFromModal() {
  var id = empEditId;
  var rec = empRecords.find(function(r){ return r.id===id; });
  if(!rec) return;
  var name = rec.fields['Employee Name'] || 'this employee';
  closeEmployeeModal();
  deleteEmployee(id, name);
}

// ================================================================
// RENEWALS
// ================================================================
var renRecords = [];
var renLoaded      = false;
var renEditId      = null;
var upcomingDays   = 30;

function showRenewals() {
  if(!canAccess('renewals')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','renewals');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('renewals-screen').style.display='flex';
  if(!renLoaded) loadRenewals();
  else renderRenewals();
}

async function loadRenewals() {
  var tbody = document.getElementById('ren-tbody');
  if(tbody) tbody.innerHTML = '<tr><td colspan="7" style="padding:40px;text-align:center;color:var(--txt3)">Loading…</td></tr>';
  try {
    var res  = await fetch(WORKER_URL+'/renewals?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    renRecords = data.records||[];
    renLoaded  = true;
    // Populate entity filter
    var entities = [...new Set(renRecords.map(function(r){ return r.fields['Entity']||''; }).filter(Boolean))].sort();
    var sel = document.getElementById('ren-filter-entity');
    if(sel) {
      sel.innerHTML = '<option value="">All Entities</option>' +
        entities.map(function(e){ return '<option value="'+e+'">'+e+'</option>'; }).join('');
    }
    renderRenewals();
  } catch(err) {
    if(tbody) tbody.innerHTML = '<tr><td colspan="7" style="padding:20px;color:var(--red)">Failed to load: '+err.message+'</td></tr>';
  }
}

function daysUntil(dateStr) {
  if(!dateStr) return null;
  var d = new Date(dateStr); var now = new Date();
  now.setHours(0,0,0,0); d.setHours(0,0,0,0);
  return Math.round((d-now)/(1000*60*60*24));
}

function renStatusStyle(days) {
  if(days === null) return {cls:'', label:'No date'};
  if(days < 0)    return {cls:'color:var(--red);font-weight:600',   label:'EXPIRED'};
  if(days <= 30)  return {cls:'color:var(--red);font-weight:600',   label:days+'d left'};
  if(days <= 90)  return {cls:'color:var(--amber);font-weight:600', label:days+'d left'};
  return             {cls:'color:var(--green)',                       label:days+'d left'};
}

function renRowBg(days) {
  if(days === null) return '';
  if(days < 0)   return 'background:#fff0f0';
  if(days <= 30) return 'background:#fff5f5';
  if(days <= 90) return 'background:#fffbf0';
  return '';
}

function renderRenewals() {
  var tbody  = document.getElementById('ren-tbody');
  var sumEl  = document.getElementById('ren-summary');
  var cntEl  = document.getElementById('ren-count');
  if(!tbody) return;

  var filterEntity       = (document.getElementById('ren-filter-entity')||{}).value||'';
  var filterStatus       = (document.getElementById('ren-filter-status')||{}).value||'';
  var filterMissingLinks = !!(document.getElementById('ren-filter-missing-links')||{}).checked;
  var searchQ            = ((document.getElementById('ren-search')||{}).value||'').toLowerCase().trim();

  var recs = renRecords.filter(function(r){
    var f = r.fields;
    if(filterEntity && f['Entity'] !== filterEntity) return false;
    if(filterMissingLinks && (f['Link to Steps'] || f['KB Article'])) return false;
    if(searchQ && ![f['Renewal Details'],f['Entity'],f['Comments']].some(function(v){ return (v||'').toLowerCase().indexOf(searchQ)!==-1; })) return false;
    var days = daysUntil(f['Expiry Date']);
    if(filterStatus === 'overdue' && !(days !== null && days < 0)) return false;
    if(filterStatus === 'soon'    && !(days !== null && days >= 0 && days <= 90)) return false;
    if(filterStatus === 'ok'      && !(days !== null && days > 90)) return false;
    return true;
  }).sort(function(a,b){
    var da = a.fields['Expiry Date']||'9999-99-99';
    var db = b.fields['Expiry Date']||'9999-99-99';
    return da.localeCompare(db);
  });

  if(cntEl) cntEl.textContent = recs.length + ' item' + (recs.length===1?'':'s');

  // Summary strip (snoozed excluded from counts)
  var overdue  = renRecords.filter(function(r){ var d=daysUntil(r.fields['Expiry Date']); return !r.fields['Snoozed']&&d!==null&&d<0; }).length;
  var soon30   = renRecords.filter(function(r){ var d=daysUntil(r.fields['Expiry Date']); return !r.fields['Snoozed']&&d!==null&&d>=0&&d<=30; }).length;
  var soon90   = renRecords.filter(function(r){ var d=daysUntil(r.fields['Expiry Date']); return !r.fields['Snoozed']&&d!==null&&d>30&&d<=90; }).length;
  var snoozed  = renRecords.filter(function(r){ return !!r.fields['Snoozed']; }).length;
  if(sumEl) sumEl.innerHTML = [
    {label:'Total',         val:renRecords.length,  cls:''},
    {label:'Expired',       val:overdue,            cls:overdue>0?'red':''},
    {label:'Due &le; 30d',  val:soon30,             cls:soon30>0?'red':''},
    {label:'Due 31–90d',    val:soon90,             cls:soon90>0?'process':''},
    {label:'On Hold',       val:snoozed,            cls:''},
  ].map(function(k){
    return '<div class="dash-kpi '+k.cls+'" style="padding:10px 14px;flex:0;min-width:80px;text-align:center">'+
      '<div class="dash-kpi-lbl">'+k.label+'</div>'+
      '<div class="dash-kpi-val" style="font-size:22px">'+k.val+'</div>'+
    '</div>';
  }).join('');

  if(recs.length===0){
    tbody.innerHTML='<tr><td colspan="7" style="padding:40px;text-align:center;color:var(--txt3)">No renewals found</td></tr>';
    return;
  }

  tbody.innerHTML = recs.map(function(r){
    var f    = r.fields;
    var days = daysUntil(f['Expiry Date']);
    var isSnoozed = !!f['Snoozed'];
    var st   = isSnoozed ? {cls:'color:var(--txt3)', label:'💤 On Hold'} : renStatusStyle(days);
    var bg   = isSnoozed ? 'opacity:.6' : renRowBg(days);
    var expiryStr = f['Expiry Date'] ? new Date(f['Expiry Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '—';
    var cost = f['Estimated Cost'] ? 'AED '+parseFloat(f['Estimated Cost']).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
    return '<tr style="border-bottom:1px solid var(--bdr);'+bg+'" data-ren-id="'+r.id+'">'+
      '<td style="padding:6px 10px;font-weight:500;color:var(--txt);white-space:nowrap"><span style="font-size:10px;padding:2px 8px;border-radius:20px;font-family:monospace;font-weight:600;background:var(--blue-bg);color:var(--blue)">'+e(f['Entity']||'—')+'</span></td>'+
      '<td style="padding:10px 12px;color:var(--txt)">'+e(f['Renewal Details']||'—')+'</td>'+
      '<td style="padding:6px 10px;font-family:monospace;font-size:11px;white-space:nowrap;color:var(--txt2)">'+expiryStr+'</td>'+
      '<td style="padding:6px 10px;font-family:monospace;font-size:12px;white-space:nowrap;'+st.cls+'">'+st.label+'</td>'+
      '<td style="padding:6px 10px;text-align:right;font-family:monospace;font-size:11px;color:var(--txt2);white-space:nowrap">'+cost+'</td>'+
      '<td style="padding:6px 10px;color:var(--txt3);font-size:12px;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+e(f['Comments']||'')+'</td>'+
      '<td style="padding:6px 4px;text-align:center;white-space:nowrap">'+
        (f['Link to Steps']?'<a href="'+e(f['Link to Steps'])+'" target="_blank" rel="noopener" style="color:var(--blue);font-size:14px;margin-right:4px">&#128279;</a>':'<span style="opacity:.2;font-size:14px;margin-right:4px">&#128279;</span>')+
        (f['KB Article']?'<button onclick="event.stopPropagation();openKnReader(\''+f['KB Article']+'\')" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0;color:var(--blue)" title="Open KB article">&#128214;</button>':'<span style="opacity:.2;font-size:14px">&#128214;</span>')+
      '</td>'+
      '<td style="padding:6px 6px;text-align:right;white-space:nowrap">'+
        '<button class="icon-btn edit" data-ren-edit="'+r.id+'" style="opacity:1">'+IC_PENCIL+'</button>'+
        '<button class="icon-btn del" data-ren-del="'+r.id+'" style="opacity:1">'+IC_TRASH+'</button>'+
      '</td>'+
    '</tr>';
  }).join('');

  // Delegation
  tbody.ondblclick = function(ev){
    var row=ev.target.closest('tr[data-ren-id]');
    if(row) showRenewalModal(row.dataset.renId);
  };
  tbody.onclick = function(ev){
    var eb=ev.target.closest('[data-ren-edit]');
    var db=ev.target.closest('[data-ren-del]');
    if(eb){ showRenewalModal(eb.dataset.renEdit); return; }
    if(db){ deleteRenewal(db.dataset.renDel, db.dataset.renDetails); return; }
  };
}

async function showRenewalModal(recordId) {
  renEditId = recordId;
  var isNew = !recordId;
  document.getElementById('ren-modal-title').textContent = isNew ? 'Add Renewal' : 'Edit Renewal';
  var f = isNew ? {} : (renRecords.find(function(r){return r.id===recordId;})||{}).fields||{};
  document.getElementById('renf-entity').value   = f['Entity']||'';
  document.getElementById('renf-details').value  = f['Renewal Details']||'';
  document.getElementById('renf-cost').value     = f['Estimated Cost']||'';
  document.getElementById('renf-expiry').value   = (f['Expiry Date']||'').substring(0,10);
  document.getElementById('renf-steps').value    = f['Link to Steps']||'';
  document.getElementById('renf-comments').value = f['Comments']||'';
  var snoozeEl = document.getElementById('renf-snoozed');
  if(snoozeEl) snoozeEl.checked = !!f['Snoozed'];
  // KB article dropdown
  if(!knowledgeLoaded) await loadKnowledge();
  var currentKb = f['KB Article']||'';
  var kbSel = document.getElementById('renf-kb');
  if(kbSel) {
    kbSel.innerHTML = '<option value="">— None —</option>' +
      knowledgeRecords.slice().sort(function(a,b){ return (a.fields['title']||'').localeCompare(b.fields['title']||''); })
      .map(function(r){
        var label = r.fields['subcategory'] ? r.fields['subcategory']+' / '+r.fields['title'] : (r.fields['title']||r.id);
        return '<option value="'+r.id+'"'+(r.id===currentKb?' selected':'')+'>'+e(label)+'</option>';
      }).join('');
    updateRenKbBtn();
  }
  document.getElementById('ren-modal').style.display='flex';
  setTimeout(function(){ document.getElementById('renf-details').focus(); },50);
}

function updateRenKbBtn() {
  var val = (document.getElementById('renf-kb')||{}).value;
  var btn = document.getElementById('renf-kb-open');
  if(btn) btn.style.display = val ? 'inline-flex' : 'none';
}

function openRenewalKb() {
  var id = (document.getElementById('renf-kb')||{}).value;
  if(id) openKnReader(id);
}

function closeRenewalModal() {
  document.getElementById('ren-modal').style.display='none';
  renEditId=null;
}

async function saveRenewal() {
  var details = document.getElementById('renf-details').value.trim();
  var entity  = document.getElementById('renf-entity').value;
  if(!details){ document.getElementById('renf-details').focus(); return; }
  if(!entity){  document.getElementById('renf-entity').focus(); return; }
  var savedId = renEditId;
  closeRenewalModal();
  var cost = parseFloat(document.getElementById('renf-cost').value);
  var fields = {
    'Entity':          entity,
    'Renewal Details': details,
    'Expiry Date':     document.getElementById('renf-expiry').value || null,
    'Estimated Cost':  (!isNaN(cost) && document.getElementById('renf-cost').value.trim() !== '') ? cost : null,
    'Link to Steps':   document.getElementById('renf-steps').value.trim() || null,
    'KB Article':      document.getElementById('renf-kb').value || null,
    'Comments':        document.getElementById('renf-comments').value.trim() || null,
    'Snoozed':         !!(document.getElementById('renf-snoozed')||{}).checked,
  };
  var cleanFields = {};
  Object.keys(fields).forEach(function(k){ if(fields[k]!==undefined) cleanFields[k]=fields[k]; });
  if(!savedId) cleanFields = fields;
  try {
    var url    = savedId ? WORKER_URL+'/renewals/'+savedId : WORKER_URL+'/renewals';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:cleanFields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    if(savedId) {
      var rec=renRecords.find(function(r){return r.id===savedId;});
      if(rec) rec.fields=Object.assign(rec.fields,cleanFields);
    } else {
      renRecords.push(data);
      renRecords.sort(function(a,b){
        var da=a.fields['Expiry Date']||'9999', db2=b.fields['Expiry Date']||'9999';
        return da.localeCompare(db2);
      });
    }
    renderRenewals();
    toast((savedId?'Renewal updated':'Renewal added'),'ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

var pendingRenDeleteId=null;

function deleteRenewal(recordId) {
  pendingRenDeleteId=recordId;
  var rec=renRecords.find(function(r){return r.id===recordId;});
  var lbl=rec?(rec.fields['Renewal Details']||'this renewal'):'this renewal';
  document.getElementById('confirm-title').textContent='Delete renewal?';
  document.getElementById('confirm-body').innerHTML='This will permanently delete <b>'+e(lbl)+'</b>.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display='flex';
}

async function confirmDeleteRenewal() {
  if(!pendingRenDeleteId) return;
  var id=pendingRenDeleteId; pendingRenDeleteId=null;
  closeConfirm();
  try {
    var res=await fetch(WORKER_URL+'/renewals/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    renRecords=renRecords.filter(function(r){return r.id!==id;});
    renderRenewals();
    toast('Renewal deleted','ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

function setUpcomingWindow(days) {
  upcomingDays = days;
  // Update button states
  [30,60,90].forEach(function(d){
    var btn = document.getElementById('uw-'+d);
    if(btn) btn.classList.toggle('uw-active', d===days);
  });
  loadUpcomingEvents();
}

// ── EmailJS configuration ─────────────────────────────────────────
// Sign up at https://www.emailjs.com, create a service + template, paste IDs below
var EMAILJS_SERVICE_ID  = 'YOUR_SERVICE_ID';   // e.g. 'service_abc123'
var EMAILJS_TEMPLATE_ID = 'YOUR_TEMPLATE_ID';  // e.g. 'template_xyz789'
var EMAILJS_PUBLIC_KEY  = 'YOUR_PUBLIC_KEY';   // e.g. 'AbCdEfGhIjKlMnOp'

function sendSupplierEvalEmail(supplierName, contactPerson) {
  if(EMAILJS_SERVICE_ID === 'YOUR_SERVICE_ID') return; // not configured
  try {
    emailjs.init({publicKey: EMAILJS_PUBLIC_KEY});
    emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
      to_email:      'paul.winick@mbellab.com',
      supplier_name: supplierName,
      contact_name:  contactPerson || '—',
      portal_url:    'https://mbellab.github.io',
    });
  } catch(e2) { console.warn('EmailJS error:', e2); }
}

// ── Post-login loading overlay ────────────────────────────────────
var loadingOverlayTimeout = null;

function showLoadingOverlay(msg) {
  showHome();
}

function openQuoteFromRow(id) {
  currentEditId = id;
  try { showQuoteLetterModal(); }
  catch(err) { toast('Error: '+err.message,'err'); console.error(err); }
}

function numberToWords(n) {
  if(!n || n===0) return 'Zero Dirhams';
  var ones=['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven',
    'Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  var tens=['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  function below1000(num) {
    if(num===0) return '';
    if(num<20) return ones[num]+' ';
    if(num<100) return tens[Math.floor(num/10)]+(num%10?' '+ones[num%10]+' ':' ');
    return ones[Math.floor(num/100)]+' Hundred '+(num%100?below1000(num%100):'');
  }
  var parts=[];
  var billions=Math.floor(n/1e9); if(billions) parts.push(below1000(billions)+'Billion ');
  var millions=Math.floor((n%1e9)/1e6); if(millions) parts.push(below1000(millions)+'Million ');
  var thousands=Math.floor((n%1e6)/1000); if(thousands) parts.push(below1000(thousands)+'Thousand ');
  var remainder=Math.floor(n%1000); if(remainder) parts.push(below1000(remainder));
  return parts.join('').trim()+' Dirhams';
}

function fmtAEDcomma(n) {
  return n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}

function openQuoteFromRow(id) {
  currentEditId = id;
  try { showQuoteLetterModal(); }
  catch(err) { toast('Error: '+err.message,'err'); console.error(err); }
}

function exportPCtoExcel() {
  if(typeof XLSX === 'undefined'){ toast('XLSX library not loaded — reload the page','err'); return; }
  var monthName = PC_MONTHS[pcMonth]+' '+pcYear;
  var monthRecs = pcRecords.filter(function(r){
    var d = r.fields['Date'] ? new Date(r.fields['Date']) : null;
    if(!d) return false;
    return d.getFullYear()===pcYear && d.getMonth()===pcMonth;
  }).sort(function(a,b){ return new Date(a.fields['Date'])-new Date(b.fields['Date']); });

  var openingBal=0;
  pcRecords.forEach(function(r){
    var d=r.fields['Date']?new Date(r.fields['Date']):null; if(!d) return;
    if(d.getFullYear()<pcYear||(d.getFullYear()===pcYear&&d.getMonth()<pcMonth)){
      var amt=parseFloat(r.fields['Amount'])||0;
      openingBal+=r.fields['Type']==='In'?amt:-amt;
    }
  });
  var totalIn=0,totalOut=0;
  monthRecs.forEach(function(r){ var a=parseFloat(r.fields['Amount'])||0; if(r.fields['Type']==='In') totalIn+=a; else totalOut+=a; });
  var closing=openingBal+totalIn-totalOut;
  var nTx=monthRecs.length;

  // ── Data ─────────────────────────────────────────────────────────
  var aoa=[
    ['mBELLAb Petty Cash — '+monthName,'','','','','',''],
    [],
    ['Date','VU No','Description','Notes','Type','Amount (AED)','Receipt'],
    ['01 '+PC_MONTHS[pcMonth].substring(0,3),'','Balance B/F','','',openingBal,''],
  ];
  monthRecs.forEach(function(r){
    var f=r.fields, d=new Date(f['Date']);
    var ds=String(d.getDate()).padStart(2,'0')+' '+PC_MONTHS[d.getMonth()].substring(0,3);
    var amt=parseFloat(f['Amount'])||0;
    aoa.push([ds,f['VU No']||'',f['Description']||'',f['Notes']||'',f['Type']||'',f['Type']==='In'?amt:-amt,f['Document']?'HERE':'']);
  });
  aoa.push([]);
  aoa.push(['','','','','Opening Balance',openingBal,'']);
  aoa.push(['','','','','Cash In',        totalIn,'']);
  aoa.push(['','','','','Cash Out',       totalOut,'']);
  aoa.push(['','','','','Closing Balance',closing,'']);

  var ws=XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols']=[{wch:10},{wch:10},{wch:36},{wch:26},{wch:15},{wch:16},{wch:30}];
  ws['!rows']=[{hpt:30}];
  ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:6}}];

  // ── Palette ───────────────────────────────────────────────────────
  var NAVY='17375E', BLUE='2E75B6', WHITE='FFFFFF';
  var GRAY='F2F2F2', GDARK='D6DCE4', ALT='F0F4FB';
  var IN_BG='E2EFDA', OUT_BG='FCE4D6';
  var IN_FG='375623', OUT_FG='C00000', TXT='333333', BDR='BFBFBF';

  function thin(c){ return {style:'thin',color:{rgb:c||BDR}}; }
  function bdr(){ return {top:thin(),bottom:thin(),left:thin(),right:thin()}; }
  function cell(r,c){
    var a=XLSX.utils.encode_cell({r:r,c:c});
    if(!ws[a]) ws[a]={t:'s',v:''};
    return ws[a];
  }

  // ── Title ────────────────────────────────────────────────────────
  cell(0,0).s={font:{bold:true,sz:14,color:{rgb:WHITE}},fill:{patternType:'solid',fgColor:{rgb:NAVY}},alignment:{horizontal:'left',vertical:'center'}};

  // ── Column headers ───────────────────────────────────────────────
  for(var hc=0;hc<7;hc++){
    cell(2,hc).s={
      font:{bold:true,sz:10,color:{rgb:WHITE}},
      fill:{patternType:'solid',fgColor:{rgb:BLUE}},
      alignment:{horizontal:hc===5?'right':'left',vertical:'center'},
      border:bdr()
    };
  }

  // ── Balance B/F ──────────────────────────────────────────────────
  for(var bc=0;bc<7;bc++){
    var bfCell=cell(3,bc);
    bfCell.s={font:{italic:true,color:{rgb:'666666'}},fill:{patternType:'solid',fgColor:{rgb:GRAY}},border:bdr(),alignment:{horizontal:bc===5?'right':'left'}};
    if(bc===5) bfCell.z='#,##0.00';
  }

  // ── Transactions ─────────────────────────────────────────────────
  for(var ti=0;ti<nTx;ti++){
    var tr=4+ti, isIn=monthRecs[ti].fields['Type']==='In', rowBg=ti%2===0?WHITE:ALT;
    for(var tc=0;tc<7;tc++){
      var txCell=cell(tr,tc);
      txCell.s={fill:{patternType:'solid',fgColor:{rgb:tc===5?(isIn?IN_BG:OUT_BG):rowBg}},border:bdr(),alignment:{horizontal:tc===5?'right':'left'}};
      if(tc===5){ txCell.z='#,##0.00'; txCell.s.font={color:{rgb:isIn?IN_FG:OUT_FG}}; }
    }
    var docUrl=monthRecs[ti].fields['Document'];
    if(docUrl){ var dCell=cell(tr,6); dCell.l={Target:docUrl}; dCell.s.font={color:{rgb:'2E75B6'},underline:true}; }
  }

  // ── Summary ──────────────────────────────────────────────────────
  var SR=5+nTx;
  ['Opening Balance','Cash In','Cash Out','Closing Balance'].forEach(function(lbl,si){
    var r=SR+si, isClose=si===3, bg=isClose?NAVY:GDARK, fg=isClose?WHITE:TXT;
    cell(r,4).s={font:{bold:true,color:{rgb:fg}},fill:{patternType:'solid',fgColor:{rgb:bg}},border:bdr(),alignment:{horizontal:'left'}};
    var aCell=cell(r,5);
    aCell.z='#,##0.00';
    aCell.s={font:{bold:true,color:{rgb:isClose?WHITE:si===2?OUT_FG:TXT}},fill:{patternType:'solid',fgColor:{rgb:bg}},border:bdr(),alignment:{horizontal:'right'}};
    cell(r,6).s={fill:{patternType:'solid',fgColor:{rgb:bg}},border:bdr()};
  });

  var wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,monthName);
  XLSX.writeFile(wb,'PettyCash_'+PC_MONTHS[pcMonth]+'_'+pcYear+'.xlsx');
  toast('Export downloaded','ok');
}

function qlCalcTotal() {
  var a1=parseFloat(document.getElementById('ql-amt1').value)||0;
  var a2=parseFloat(document.getElementById('ql-amt2').value)||0;
  var a3=parseFloat(document.getElementById('ql-amt3').value)||0;
  var total=a1+a2+a3;
  var disp=document.getElementById('ql-total-display');
  var words=document.getElementById('ql-total-words');
  if(disp) disp.textContent='AED '+fmtAEDcomma(total);
  if(words && !words.dataset.userEdited) words.value=total>0?numberToWords(Math.round(total)):'';
}

function openQuoteFromRow(id) {
  currentEditId = id;
  try {
    showQuoteLetterModal();
  } catch(err) {
    toast('Error: '+err.message,'err');
    console.error(err);
  }
}

function openQuoteFromRow(id) {
  currentEditId = id;
  try { showQuoteLetterModal(); }
  catch(err) { toast('Error: '+err.message,'err'); console.error(err); }
}

// ── Upcoming Events (home screen) ────────────────────────────────
async function loadUpcomingEvents() {
  var group = document.getElementById('upcoming-group');
  if(!group) return;

  var renEl  = document.getElementById('home-upcoming-renewals');
  var bthEl  = document.getElementById('home-upcoming-birthdays');
  var today  = new Date(); today.setHours(0,0,0,0);
  var windowDays = upcomingDays || 30;
  var in30   = new Date(today); in30.setDate(today.getDate()+windowDays);

  var hasAny = false;

  // ── Renewals due in next 30 days ──────────────────────────────
  try {
    var rRes = await fetch(WORKER_URL+'/renewals?pageSize=100', {headers:getHeaders()});
    if(!rRes.ok) throw new Error('Renewals HTTP '+rRes.status);
    if(rRes.ok) {
      var rData = await rRes.json();
      // Include expired items AND items due within window — use ISO string comparison to avoid UTC/local offset issues
      var pad = function(n){ return String(n).padStart(2,'0'); };
      var localIso = function(d){ return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); };
      var in30neg = new Date(today); in30neg.setDate(today.getDate()-30);
      var in30Str    = localIso(in30);
      var in30negStr = localIso(in30neg);
      var due = (rData.records||[]).filter(function(r){
        var ex = r.fields['Expiry Date']||'';
        return ex && ex >= in30negStr && ex <= in30Str;
      }).sort(function(a,b){
        return (a.fields['Expiry Date']||'').localeCompare(b.fields['Expiry Date']||'');
      });
      if(renEl) {
        if(due.length===0) {
          renEl.innerHTML='<div style="padding:10px 14px;font-size:12px;color:var(--txt3)">None due or expired in the last/next 30 days</div>';
        } else {
          var totalCost = due.reduce(function(t,r){ return t+(parseFloat(r.fields['Estimated Cost'])||0); },0);
          var costHtml = totalCost>0
            ? '<div style="padding:6px 14px;background:var(--bg2);border-bottom:1px solid var(--bdr);font-size:11px;color:var(--txt2);display:flex;justify-content:space-between">'+
              '<span>Total Est. Cost</span><span style="font-family:monospace;font-weight:600;color:var(--amber)">AED '+totalCost.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'</span>'+
              '</div>' : '';
          hasAny = true;
          var windowLbl = windowDays===30?'30 days':windowDays===60?'60 days':'90 days';
          renEl.innerHTML = costHtml + due.map(function(r){
            var f=r.fields;
            var d=new Date(f['Expiry Date']); d.setHours(0,0,0,0);
            var days=Math.round((d-today)/(1000*60*60*24));
            var col = days<0?'var(--red)':days<=7?'var(--red)':days<=14?'var(--amber)':'var(--green)';
            var dayLbl = days<0?Math.abs(days)+'d ago':days+'d';
            var costStr = f['Estimated Cost'] ? ' · AED '+parseFloat(f['Estimated Cost']).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '';
            return '<div style="display:flex;align-items:center;justify-content:space-between;padding:7px 14px;border-bottom:1px solid var(--bdr);cursor:pointer" data-ren-goto="'+r.id+'">' +
              '<div>' +
                '<div style="font-size:12px;font-weight:500;color:var(--txt)">'+e(f['Renewal Details']||'—')+'</div>' +
                '<div style="font-size:10px;color:var(--txt3);font-family:monospace">'+e(f['Entity']||'')+costStr+'</div>' +
              '</div>' +
              '<span style="font-size:11px;font-weight:600;font-family:monospace;color:'+col+';white-space:nowrap;margin-left:8px">'+dayLbl+'</span>' +
            '</div>';
          }).join('');
          // Click to open Renewals page and edit that record
          renEl.onclick = function(ev){
            var row = ev.target.closest('[data-ren-goto]');
            if(row) {
              var rid = row.dataset.renGoto;
              showRenewals();
              // Once loaded, open the modal for this record
              setTimeout(function(){
                if(renLoaded) showRenewalModal(rid);
              }, 600);
            }
          };
        }
      }
      // Store for dashboard use
      renRecords = rData.records||[];
      renLoaded  = true;
    }
  } catch(e2) { if(renEl) renEl.innerHTML='<div style="padding:10px 14px;font-size:12px;color:var(--red)">Error: '+e2.message+'</div>'; }

  // ── Birthdays in next 30 days ─────────────────────────────────
  try {
    var eRes = await fetch(WORKER_URL+'/employees?pageSize=100', {headers:getHeaders()});
    if(!eRes.ok) throw new Error('Employees HTTP '+eRes.status);
    if(eRes.ok) {
      var eData = await eRes.json();
      var thisYear = today.getFullYear();
      var bdays = [];
      (eData.records||[]).forEach(function(r){
        var dob = r.fields['Date of Birth'];
        if(!dob) return;
        var d = new Date(dob);
        // Check birthday this year
        var bday = new Date(thisYear, d.getMonth(), d.getDate());
        bday.setHours(0,0,0,0);
        if(bday < today) bday = new Date(thisYear+1, d.getMonth(), d.getDate());
        var days = Math.round((bday-today)/(1000*60*60*24));
        if(days >= 0 && days <= windowDays) {
          var age = bday.getFullYear() - d.getFullYear();
          bdays.push({name: r.fields['Employee Name']||'Unknown', days: days, date: bday, age: age, id: r.id});
        }
      });
      bdays.sort(function(a,b){return a.days-b.days;});
      if(bthEl) {
        if(bdays.length===0) {
          bthEl.innerHTML='<div style="padding:10px 14px;font-size:12px;color:var(--txt3)">No birthdays in the next '+windowDays+' days</div>';
        } else {
          hasAny = true;
          bthEl.innerHTML = bdays.map(function(b){
            var col = b.days===0?'var(--amber)':b.days<=7?'var(--blue)':'var(--txt2)';
            var lbl = b.days===0?'Today!':b.days+'d';
            var dateStr = b.date.toLocaleDateString('en-GB',{day:'2-digit',month:'short'});
            var ageLbl = b.age ? ' · turning '+b.age : '';
            return '<div style="display:flex;align-items:center;justify-content:space-between;padding:7px 14px;border-bottom:1px solid var(--bdr);cursor:pointer" data-emp-goto="'+b.id+'">' +
              '<div>' +
                '<div style="font-size:12px;font-weight:500;color:var(--txt)">'+e(b.name)+'</div>' +
                '<div style="font-size:10px;color:var(--txt3);font-family:monospace">'+dateStr+ageLbl+'</div>' +
              '</div>' +
              '<span style="font-size:11px;font-weight:600;font-family:monospace;color:'+col+';white-space:nowrap;margin-left:8px">'+lbl+'</span>' +
            '</div>';
          }).join('');
          // Click to open employee (only Admin can see Employees)
          bthEl.onclick = function(ev){
            var row = ev.target.closest('[data-emp-goto]');
            if(row && userRole==='admin') {
              showEmployees();
              // scroll/highlight not needed — employees page shows all cards
            }
          };
        }
      }
      empRecords = eData.records||[];
      empLoaded  = true;

      // ── Passport expiry alerts (<250 days) ─────────────────────
      var alertGroup = document.getElementById('passport-alert-group');
      var alertList  = document.getElementById('passport-alert-list');
      if(alertGroup && alertList) {
        var today2 = new Date(); today2.setHours(0,0,0,0);
        var ppWarnings = (eData.records||[]).filter(function(r){
          var exp = r.fields['Passport Expiry'];
          if(!exp) return false;
          var d = new Date(exp); d.setHours(0,0,0,0);
          var days = Math.round((d-today2)/(1000*60*60*24));
          return days < 250;
        }).map(function(r){
          var exp = r.fields['Passport Expiry'];
          var d = new Date(exp); d.setHours(0,0,0,0);
          var days = Math.round((d-today2)/(1000*60*60*24));
          return {name: r.fields['Employee Name']||'Unknown', days: days, exp: exp};
        }).sort(function(a,b){ return a.days-b.days; });

        if(ppWarnings.length > 0) {
          alertList.innerHTML = ppWarnings.map(function(w){
            var col = w.days < 0 ? 'var(--red)' : w.days < 30 ? 'var(--red)' : w.days < 90 ? 'var(--amber)' : 'var(--txt2)';
            var lbl = w.days < 0 ? Math.abs(w.days)+'d expired' : w.days+'d left';
            var dateStr = new Date(w.exp).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});
            return '<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 16px;border-bottom:1px solid var(--red-bdr)">'+
              '<div>'+
                '<div style="font-size:12px;font-weight:500;color:var(--txt)">'+e(w.name)+'</div>'+
                '<div style="font-size:10px;color:var(--txt3);font-family:monospace">Passport expires '+dateStr+'</div>'+
              '</div>'+
              '<span style="font-size:12px;font-weight:700;font-family:monospace;color:'+col+';white-space:nowrap;margin-left:12px">'+lbl+'</span>'+
            '</div>';
          }).join('');
          alertGroup.style.display = 'block';
        } else {
          alertGroup.style.display = 'none';
        }
      }
    }
  } catch(e2) { if(bthEl) bthEl.innerHTML='<div style="padding:10px 14px;font-size:12px;color:var(--red)">Error: '+e2.message+'</div>'; }

  // Always show the upcoming group
  if(group) group.style.display='block';
}

// ================================================================
// COMPANY DOCS
// ================================================================
var cdocRecords = [];
var cdocLoaded  = false;
var cdocEditId  = null;

function showCompanyDocs() {
  if(!canAccess('company-docs')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','company-docs');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen','loading','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('company-docs-screen').style.display='flex';
  if(!cdocLoaded) loadCompanyDocs();
  else renderCompanyDocs();
}

async function loadCompanyDocs() {
  var tbody = document.getElementById('cdoc-tbody');
  if(tbody) tbody.innerHTML = '<tr><td colspan="4" style="padding:40px;text-align:center;color:var(--txt3)">Loading…</td></tr>';
  try {
    var res  = await fetch(WORKER_URL+'/company-docs?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    cdocRecords = data.records||[];
    cdocLoaded  = true;
    renderCompanyDocs();
  } catch(err) {
    if(tbody) tbody.innerHTML = '<tr><td colspan="4" style="padding:20px;color:var(--red)">Failed to load: '+err.message+'</td></tr>';
  }
}

function renderCompanyDocs() {
  var tbody  = document.getElementById('cdoc-tbody');
  var cntEl  = document.getElementById('cdoc-count');
  if(!tbody) return;

  var searchQ   = ((document.getElementById('cdoc-search')||{}).value||'').toLowerCase().trim();
  var filterCo  = (document.getElementById('cdoc-filter-company')||{}).value||'';

  var recs = cdocRecords.filter(function(r){
    var f = r.fields;
    if(filterCo && f['Company'] !== filterCo) return false;
    if(searchQ && ![f['Document Name'],f['Company']].some(function(v){ return (v||'').toLowerCase().indexOf(searchQ)!==-1; })) return false;
    return true;
  });

  if(cntEl) cntEl.textContent = recs.length+' document'+(recs.length===1?'':'s');

  if(recs.length===0){
    tbody.innerHTML='<tr><td colspan="4" style="padding:40px;text-align:center;color:var(--txt3)">No documents found</td></tr>';
    return;
  }

  // Group by company
  var grouped = {};
  recs.forEach(function(r){
    var co = r.fields['Company']||'Other';
    if(!grouped[co]) grouped[co]=[];
    grouped[co].push(r);
  });

  var companies = Object.keys(grouped).sort();
  var rows = '';
  companies.forEach(function(co){
    grouped[co].forEach(function(r, i){
      var f = r.fields;
      rows += '<tr style="border-bottom:1px solid var(--bdr)" data-cdoc-id="'+r.id+'">'+
        '<td style="padding:8px 12px;vertical-align:top"><span style="font-size:11px;padding:2px 8px;border-radius:20px;font-family:monospace;font-weight:600;background:var(--blue-bg);color:var(--blue)">'+e(co)+'</span></td>'+
        '<td style="padding:8px 12px;font-weight:500;color:var(--txt)">'+e(f['Document Name']||'—')+'</td>'+
        '<td style="padding:8px 12px;text-align:center">'+
          (f['Document Link']
            ?'<a href="'+e(f['Document Link'])+'" target="_blank" rel="noopener" style="color:var(--blue);font-size:18px">&#128279;</a>'
            :'<span style="opacity:.2;font-size:18px">&#128279;</span>')+
        '</td>'+
        '<td style="padding:8px 12px;font-size:13px;color:var(--txt3);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+e(f['Comments']||'')+'</td>'+
        '<td style="padding:8px 8px;text-align:right;white-space:nowrap">'+
          '<button class="icon-btn edit" data-cdoc-edit="'+r.id+'" style="opacity:1">'+IC_PENCIL+'</button>'+
          '<button class="icon-btn del" data-cdoc-del="'+r.id+'" style="opacity:1">'+IC_TRASH+'</button>'+
        '</td>'+
      '</tr>';
    });
  });
  tbody.innerHTML = rows;

  tbody.ondblclick = function(ev){
    var row=ev.target.closest('tr[data-cdoc-id]');
    if(row) showCompanyDocModal(row.dataset.cdocId);
  };
  tbody.onclick = function(ev){
    var eb=ev.target.closest('[data-cdoc-edit]');
    var db=ev.target.closest('[data-cdoc-del]');
    if(eb){ showCompanyDocModal(eb.dataset.cdocEdit); return; }
    if(db){ deleteCompanyDoc(db.dataset.cdocDel); return; }
  };
}

function showCompanyDocModal(recordId) {
  cdocEditId = recordId;
  var isNew = !recordId;
  document.getElementById('cdoc-modal-title').textContent = isNew ? 'Add Document' : 'Edit Document';
  var f = isNew ? {} : (cdocRecords.find(function(r){return r.id===recordId;})||{}).fields||{};
  document.getElementById('cdocf-company').value = f['Company']||'';
  document.getElementById('cdocf-name').value    = f['Document Name']||'';
  document.getElementById('cdocf-link').value     = f['Document Link']||'';
  document.getElementById('cdocf-comments').value = f['Comments']||'';
  document.getElementById('cdoc-modal').style.display='flex';
  setTimeout(function(){ document.getElementById('cdocf-name').focus(); },50);
}

function closeCompanyDocModal() {
  document.getElementById('cdoc-modal').style.display='none';
  cdocEditId=null;
}

async function saveCompanyDoc() {
  var company = document.getElementById('cdocf-company').value;
  var name    = document.getElementById('cdocf-name').value.trim();
  if(!company){ document.getElementById('cdocf-company').focus(); return; }
  if(!name)   { document.getElementById('cdocf-name').focus(); return; }
  var savedId = cdocEditId;
  closeCompanyDocModal();
  var link = document.getElementById('cdocf-link').value.trim();
  var fields = {'Company': company, 'Document Name': name};
  fields['Document Link'] = link || null;
  fields['Comments'] = document.getElementById('cdocf-comments').value.trim() || null;
  try {
    var url    = savedId ? WORKER_URL+'/company-docs/'+savedId : WORKER_URL+'/company-docs';
    var method = savedId ? 'PATCH' : 'POST';
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    var data   = await res.json();
    if(!res.ok) throw new Error((data.error&&data.error.message)||'HTTP '+res.status);
    if(savedId) {
      var rec=cdocRecords.find(function(r){return r.id===savedId;});
      if(rec) rec.fields=Object.assign(rec.fields,fields);
    } else {
      cdocRecords.push(data);
      cdocRecords.sort(function(a,b){return (a.fields['Company']||'').localeCompare(b.fields['Company']||'');});
    }
    renderCompanyDocs();
    toast((savedId?'Document updated':'Document added'),'ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

var pendingCdocDeleteId=null;

function deleteCompanyDoc(recordId) {
  pendingCdocDeleteId=recordId;
  var rec=cdocRecords.find(function(r){return r.id===recordId;});
  var lbl=rec?(rec.fields['Document Name']||'this document'):'this document';
  document.getElementById('confirm-title').textContent='Delete document?';
  document.getElementById('confirm-body').innerHTML='This will permanently delete <b>'+e(lbl)+'</b>.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display='flex';
}

async function confirmDeleteCompanyDoc() {
  if(!pendingCdocDeleteId) return;
  var id=pendingCdocDeleteId; pendingCdocDeleteId=null;
  closeConfirm();
  try {
    var res=await fetch(WORKER_URL+'/company-docs/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    cdocRecords=cdocRecords.filter(function(r){return r.id!==id;});
    renderCompanyDocs();
    toast('Document deleted','ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

// ================================================================
// QUOTE LETTER GENERATOR
// ================================================================

function openQuoteFromRow(id) {
  currentEditId = id;
  try {
    showQuoteLetterModal();
  } catch(err) {
    toast('Error: '+err.message,'err');
    console.error(err);
  }
}

var qlQuoteId = null;
var paymentTermsOptions = [];
var paymentTermsRecords = [];

async function loadPaymentTerms() {
  var ptSel = document.getElementById('ql-payment');
  if(ptSel) ptSel.innerHTML = '<option value="">Loading…</option>';
  try {
    var res = await fetch(WORKER_URL + '/payment-terms?pageSize=100', {headers: getHeaders()});
    if(!res.ok) throw new Error('HTTP ' + res.status);
    var data = await res.json();
    paymentTermsRecords = (data.records || []).slice().sort(function(a, b) {
      var at = (a.fields['Payment_Terms'] || '').toLowerCase();
      var bt = (b.fields['Payment_Terms'] || '').toLowerCase();
      return at < bt ? -1 : at > bt ? 1 : 0;
    });
    paymentTermsOptions = paymentTermsRecords.map(function(r) {
      return r.fields['Payment_Terms'] || '';
    }).filter(Boolean);
  } catch(err) {
    console.warn('Could not load payment terms:', err.message);
    paymentTermsRecords = [];
    paymentTermsOptions = [];
  }
  if(ptSel) {
    ptSel.innerHTML = '<option value="">— Select payment terms —</option>' +
      paymentTermsOptions.map(function(t) {
        return '<option value="'+e(t)+'">'+e(t)+'</option>';
      }).join('');
  }
}

function showQuoteLetterModal(quoteId) {
  qlQuoteId = quoteId || null;
  var curItem = items.find(function(r){return r._id===currentEditId;}) || {};
  var proj = curItem.project || '';
  var srNo = curItem.sr_no || '';
  document.getElementById('ql-sr').textContent      = srNo;
  document.getElementById('ql-project').textContent = proj.substring(0,60)+(proj.length>60?'…':'');
  var today = new Date().toISOString().substring(0,10);
  document.getElementById('ql-date').value = today;
  // Subject: quote description takes priority over project name
  var quoteDesc = '';
  if(qlQuoteId){
    var qRec=(quoteRecords[currentEditId]||[]).find(function(r){return r.id===qlQuoteId;});
    if(qRec) quoteDesc=qRec.fields['Description']||'';
  }
  document.getElementById('ql-subject').value = proj ? 'Quotation for '+(quoteDesc||proj).substring(0,80) : '';
  // Render items preview
  var preview = document.getElementById('ql-items-preview');
  if(preview){
    var qItems = qlQuoteId ? (quoteItemRecords[qlQuoteId]||[]).slice().sort(function(a,b){
      return (a.fields['SortOrder']||0)-(b.fields['SortOrder']||0);
    }) : [];
    if(qItems.length === 0){
      preview.innerHTML='<span style="color:var(--txt3);font-size:12px">No line items found for this quote.</span>';
    } else {
      var total=qItems.reduce(function(t,it){return t+(parseFloat(it.fields['Amount'])||0);},0);
      var warn='';
      preview.innerHTML=warn
        +'<table style="width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed;min-width:0">'
        +'<colgroup><col><col style="width:52px"><col style="width:120px"></colgroup>'
        +'<thead><tr style="border-bottom:1px solid var(--bdr)">'
        +'<th style="text-align:left;padding:4px 8px 4px 0;color:var(--txt3);font-weight:500;overflow:hidden">Description</th>'
        +'<th style="text-align:right;padding:4px 8px;color:var(--txt3);font-weight:500;white-space:nowrap;width:52px">Qty</th>'
        +'<th style="text-align:right;padding:4px 0 4px 8px;color:var(--txt3);font-weight:500;white-space:nowrap;width:120px">Amount</th>'
        +'</tr></thead><tbody>'
        +qItems.map(function(it,idx){
          var fade=idx>=3?'opacity:.35':'';
          var qty=it.fields['Quantity'];
          return '<tr style="border-bottom:1px solid var(--bdr);'+fade+'">'
            +'<td style="padding:5px 8px 5px 0;color:var(--txt);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+e(it.fields['Description']||'')+'">'+e(it.fields['Description']||'')+'</td>'
            +'<td style="padding:5px 8px;text-align:right;font-family:monospace;color:var(--txt2)">'+(qty!=null&&qty!==''?qty:'—')+'</td>'
            +'<td style="padding:5px 0 5px 8px;text-align:right;font-family:monospace;color:var(--txt);white-space:nowrap">'+fmtAED(parseFloat(it.fields['Amount'])||0)+'</td>'
            +'</tr>';
        }).join('')
        +'</tbody><tfoot><tr>'
        +'<td colspan="2" style="padding:6px 8px 0 0;text-align:right;font-weight:600;color:var(--txt);font-size:13px">Total</td>'
        +'<td style="padding:6px 0 0 8px;text-align:right;font-weight:700;color:var(--amber);font-family:monospace;font-size:13px">'+fmtAED(total)+'</td>'
        +'</tr></tfoot></table>';
    }
  }
  document.getElementById('quote-letter-modal').style.display='flex';
  loadPaymentTerms();
  setTimeout(function(){document.getElementById('ql-company').focus();},50);
}

function closeQuoteLetterModal() {
  document.getElementById('quote-letter-modal').style.display='none';
}

async function generateQuoteLetter() {
  var company  = document.getElementById('ql-company').value.trim();
  var contact  = document.getElementById('ql-contact').value.trim();
  var subject  = document.getElementById('ql-subject').value.trim();
  var dateTo   = document.getElementById('ql-date-to').value;
  var dateVal  = document.getElementById('ql-date').value;
  var payment  = document.getElementById('ql-payment').value.trim();
  var fat      = document.getElementById('ql-fat').value.trim();

  if(!company||!contact||!subject) {
    toast('Please fill in Company, Contact and Subject','err');
    return;
  }

  var curItem2 = items.find(function(r){return r._id===currentEditId;}) || {};
  var srNo    = curItem2.sr_no || '';
  var today   = dateVal ? new Date(dateVal).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : new Date().toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});
  var dateToFmt = dateTo  ? new Date(dateTo).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '';

  try {
    if(typeof PizZip === 'undefined') throw new Error('PizZip library not loaded — reload the page');
    if(typeof docxtemplater === 'undefined') throw new Error('Docxtemplater library not loaded — reload the page');

    var resp = await fetch('mBELLAB_Quotation_Template.docx');
    if(!resp.ok) throw new Error('Could not load template file (HTTP '+resp.status+')');
    var buf = await resp.arrayBuffer();
    var zip = new PizZip(buf);
    var doc = new docxtemplater(zip, {paragraphLoop:true, linebreaks:true});

    var qItems = qlQuoteId ? (quoteItemRecords[qlQuoteId]||[]).slice().sort(function(a,b){
      return (a.fields['SortOrder']||0)-(b.fields['SortOrder']||0);
    }) : [];
    var total = qItems.reduce(function(t,it){return t+(parseFloat(it.fields['Amount'])||0);},0);

    doc.render({
      SR_NUMBER:          srNo,
      DATE_TODAY:         today,
      COMPANY_NAME:       company,
      CONTACT:            contact,
      SUBJECT:            subject,
      DATE_TO:            dateToFmt,
      PAYMENT_TERMS:      payment||'To be agreed',
      FAT:                fat||"FAT shall be conducted at the manufacturer's premises",
      TOTAL_AMOUNT:       fmtAEDcomma(total),
      TOTAL_AMOUNT_WORDS: numberToWords(Math.round(total)),
      items: qItems.map(function(it,i){
        var qty = it.fields['Quantity'];
        return {
          no:          i+1,
          description: it.fields['Description']||'',
          qty:         (qty!=null&&qty!=='')?String(qty):'',
          amount:      fmtAEDcomma(parseFloat(it.fields['Amount'])||0)
        };
      })
    });

    var out  = doc.getZip().generate({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
    var link = document.createElement('a');
    link.href = URL.createObjectURL(out);
    link.download = 'Quote_SR-'+srNo+'_'+company.replace(/[^a-zA-Z0-9]/g,'_').substring(0,30)+'.docx';
    link.click();
    toast('Quote letter downloaded','ok');
  } catch(err) {
    console.error(err);
    toast('Failed to generate: '+err.message,'err');
  }
}

// ── Export Report ─────────────────────────────────────────────────
function exportReport(){
  var now=new Date();
  var pad=function(n){return String(n).padStart(2,'0');};
  var dateStr=pad(now.getDate())+'.'+pad(now.getMonth()+1)+'.'+now.getFullYear();
  var timeStr=pad(now.getHours())+':'+pad(now.getMinutes());
  var filterDesc='All Enquiries';
  if(currentStatus!=='ALL') filterDesc=currentStatus+' Enquiries';
  var q=document.getElementById('search').value.trim();
  if(q) filterDesc+=' matching "'+q+'"';
  var fromV=document.getElementById('date-from').value;
  var toV=document.getElementById('date-to').value;
  if(fromV||toV) filterDesc+=' &middot; '+(fromV||'&hellip;')+' to '+(toV||'&hellip;');

  var tick=function(v){
    if(v==='Yes'||v==='✔') return '<span style="color:#065f46;font-weight:700">&#10004;</span>';
    if(v==='No'||v==='✖')  return '<span style="color:#9b1c1c">&#10006;</span>';
    return '<span style="color:#9ca3af">&ndash;</span>';
  };
  var statusColors={WON:['#d1fae5','#065f46'],LOST:['#fee2e2','#7f1d1d'],CANCELLED:['#f3f4f6','#374151'],'Under Process':['#dbeafe','#1e3a5f'],CLOSED:['#ede9fe','#4c1d95']};
  var counts={WON:0,LOST:0,'Under Process':0,CANCELLED:0,CLOSED:0};
  filtered.forEach(function(r){if(counts[r.status]!==undefined)counts[r.status]++;});

  var rows=filtered.map(function(r,i){
    var dlCell='';
    if(r.deadline){var bd=businessDaysUntil(r.deadline);var lbl=fmtDeadline(r.deadline);if(bd===-1)dlCell='<span style="background:#fde8e8;color:#9b1c1c;padding:2px 7px;border-radius:4px;font-size:10px;font-weight:600">&#9888; '+lbl+' (overdue)</span>';else if(bd!==null)dlCell='<span style="background:#fef3cd;color:#92400e;padding:2px 7px;border-radius:4px;font-size:10px;font-weight:600">&#9200; '+lbl+'</span>';}
    var sc=statusColors[r.status]||['#dbeafe','#1e3a5f'];
    var bg=i%2===0?'#fff':'#f9fafb';
    return '<tr style="background:'+bg+'">'+
      '<td style="padding:7px 10px;font-family:monospace;font-size:10px;color:#6b7280;border-bottom:1px solid #e5e7eb;white-space:nowrap">'+e(r.sr_no)+'</td>'+
      '<td style="padding:7px 10px;font-size:10px;color:#6b7280;border-bottom:1px solid #e5e7eb;white-space:nowrap">'+e(r.date)+'</td>'+
      '<td style="padding:7px 10px;font-size:11px;color:#111827;border-bottom:1px solid #e5e7eb;line-height:1.4;max-width:300px">'+e(r.project)+'</td>'+
      '<td style="padding:7px 10px;font-size:10px;color:#374151;border-bottom:1px solid #e5e7eb;white-space:nowrap">'+e(r.main_cont||'—')+'</td>'+
      '<td style="padding:7px 10px;font-size:10px;color:#374151;border-bottom:1px solid #e5e7eb;white-space:nowrap">'+e(r.client||'—')+'</td>'+
      '<td style="padding:7px 10px;font-size:10px;color:#374151;border-bottom:1px solid #e5e7eb;text-align:center;white-space:nowrap">'+e(r.rtu)+'</td>'+
      '<td style="padding:7px 10px;border-bottom:1px solid #e5e7eb;white-space:nowrap"><span style="background:'+sc[0]+';color:'+sc[1]+';padding:2px 8px;border-radius:20px;font-size:10px;font-weight:600">'+badgeLbl(r.status)+'</span></td>'+
      '<td style="padding:7px 10px;border-bottom:1px solid #e5e7eb;text-align:center">'+tick(r.active)+'</td>'+
      '<td style="padding:7px 10px;border-bottom:1px solid #e5e7eb">'+dlCell+'</td>'+
      '<td style="padding:7px 10px;font-size:10px;color:#374151;border-bottom:1px solid #e5e7eb;max-width:180px">'+e(r.last_update)+'</td>'+
    '</tr>';
  }).join('');

  var html='<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">'+
    '<title>mBELLAb Enquiry Log &mdash; '+filterDesc+'</title>'+
    '<style>@import url("https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@300;400;500;600&family=IBM+Plex+Mono:wght@400&display=swap");'+
    '*{box-sizing:border-box;margin:0;padding:0}body{font-family:"IBM Plex Sans",sans-serif;background:#fff;color:#111827;padding:32px 40px}'+
    '@media print{body{padding:16px 20px}.no-print{display:none}@page{margin:1cm;size:A4 landscape}}'+
    '.hdr{display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:24px;padding-bottom:16px;border-bottom:3px solid #E36209}'+
    '.bname{font-size:18px;font-weight:600;color:#111827}.bref{font-family:"IBM Plex Mono",monospace;font-size:11px;color:#6b7280;letter-spacing:.4px}'+
    '.rmeta{text-align:right}.rtitle{font-size:14px;font-weight:600;color:#111827;margin-bottom:3px}.rdate{font-family:"IBM Plex Mono",monospace;font-size:11px;color:#6b7280}'+
    '.summary{display:flex;gap:12px;margin-bottom:20px;flex-wrap:wrap}'+
    '.sc{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:10px 14px;min-width:80px;text-align:center}'+
    '.sc .val{font-size:22px;font-weight:300;color:#111827;letter-spacing:-.5px;line-height:1}.sc .lbl{font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:#9ca3af;margin-top:3px;font-family:"IBM Plex Mono",monospace}'+
    '.sc.won{border-color:#6ee7b7;background:#f0fdf4}.sc.won .val{color:#065f46}'+
    '.sc.lost{border-color:#fca5a5;background:#fff5f5}.sc.lost .val{color:#9b1c1c}'+
    '.sc.proc{border-color:#93c5fd;background:#eff6ff}.sc.proc .val{color:#1e40af}'+
    'table{width:100%;border-collapse:collapse}'+
    'thead th{background:#1c2128;color:#e5e7eb;font-weight:600;font-size:10px;padding:9px 10px;text-align:left;white-space:nowrap;letter-spacing:.3px}'+
    'thead th.ctr{text-align:center}'+
    'tfoot td{background:#f9fafb;font-size:10px;color:#6b7280;padding:8px 10px;border-top:2px solid #e5e7eb;font-style:italic}'+
    '.pbtn{background:#E36209;color:#fff;border:none;border-radius:6px;padding:9px 20px;font-size:13px;font-weight:600;cursor:pointer;font-family:"IBM Plex Sans",sans-serif;margin-right:10px}'+
    '</style></head><body>'+
    '<div class="hdr"><div><div class="bname">mBELLAb Operations Portal</div><div class="bref">Customer Enquiry Log &middot; mBb-FM-13</div></div>'+
    '<div class="rmeta"><div class="rtitle">'+filterDesc+'</div><div class="rdate">Generated '+dateStr+' at '+timeStr+' &middot; '+filtered.length+' record'+(filtered.length===1?'':'s')+'</div></div></div>'+
    '<div class="summary">'+
      '<div class="sc"><div class="val">'+filtered.length+'</div><div class="lbl">Total</div></div>'+
      '<div class="sc won"><div class="val">'+counts.WON+'</div><div class="lbl">Won</div></div>'+
      '<div class="sc proc"><div class="val">'+counts['Under Process']+'</div><div class="lbl">In Progress</div></div>'+
      '<div class="sc lost"><div class="val">'+counts.LOST+'</div><div class="lbl">Lost</div></div>'+
      '<div class="sc"><div class="val">'+counts.CANCELLED+'</div><div class="lbl">Cancelled</div></div>'+
      '<div class="sc"><div class="val">'+counts.CLOSED+'</div><div class="lbl">Closed</div></div>'+
    '</div>'+
    '<div class="no-print" style="margin-bottom:16px"><button class="pbtn" onclick="window.print()">&#128438; Print / Save as PDF</button>'+
    '<span style="font-size:12px;color:#6b7280">Choose &ldquo;Save as PDF&rdquo; as the printer destination.</span></div>'+
    '<table><thead><tr><th>SR No.</th><th>Date</th><th>Project Name</th><th>Main Contractor</th><th>Client</th><th class="ctr">RTU</th><th>Status</th><th class="ctr">Active</th><th>Deadline</th><th>Last Update</th></tr></thead>'+
    '<tbody>'+rows+'</tbody>'+
    '<tfoot><tr><td colspan="10">mBELLAb &middot; mBb-FM-13 &middot; Exported '+dateStr+' '+timeStr+'</td></tr></tfoot>'+
    '</table>'+
    '</tfoot></table>';

  var w = window.open('', '_blank');
  w.document.write(html);
  w.document.close();
}

// ── Export Opportunities to Excel ────────────────────────────────
function exportOpportunitiesExcel() {
  if(typeof XLSX === 'undefined'){ toast('XLSX library not loaded — reload the page','err'); return; }
  var now = new Date();
  var pad = function(n){ return String(n).padStart(2,'0'); };
  var todayStr = now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate());
  var genStr   = pad(now.getDate())+' '+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][now.getMonth()]+' '+now.getFullYear()+' '+pad(now.getHours())+':'+pad(now.getMinutes());

  var COLS = ['SR No.','Enquiry Date','Project Name','Main Contractor','Client','RTU','Status','TP Sent','Quote Sent','PO Received','PO Sent'];
  var NC = COLS.length;

  function yesNo(v){ return (v==='✔'||v==='Yes') ? 'Yes' : (v==='✖'||v==='No') ? 'No' : ''; }

  var aoa = [
    ['mBELLAb — Enquiry Log Export'],
    ['Generated: '+genStr+'   |   Records: '+filtered.length],
    [],
    COLS
  ];

  filtered.forEach(function(r){
    aoa.push([
      r.sr_no     || '',
      r.date      ? fmtDate(r.date)     : '',
      r.project   || '',
      r.main_cont || '',
      r.client    || '',
      r.rtu       || '',
      r.status==='Under Process' ? 'Pipeline' : (r.status || ''),
      yesNo(r.quotation),
      yesNo(r.tech_prop),
      yesNo(r.lpo_client),
      yesNo(r.lpo_supplier)
    ]);
  });

  var ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [
    {s:{r:0,c:0},e:{r:0,c:NC-1}},
    {s:{r:1,c:0},e:{r:1,c:NC-1}}
  ];
  ws['!cols'] = [
    {wch:10},{wch:14},{wch:42},{wch:22},{wch:22},{wch:8},
    {wch:14},{wch:7},{wch:7},{wch:8},{wch:8}
  ];
  ws['!rows'] = [{hpt:32},{hpt:18},{hpt:6},{hpt:22}];

  var NAVY='17375E', BLUE='2E75B6', WHITE='FFFFFF', ALT='F0F4FB', TXT='1F2937', BDR='BFBFBF';
  function thin(c){ return {style:'thin',color:{rgb:c||BDR}}; }
  function bdr(){ return {top:thin(),bottom:thin(),left:thin(),right:thin()}; }
  function cell(r,c){
    var a = XLSX.utils.encode_cell({r:r,c:c});
    if(!ws[a]) ws[a]={t:'s',v:''};
    return ws[a];
  }

  // Title row
  cell(0,0).s = {font:{bold:true,sz:14,color:{rgb:WHITE}},fill:{patternType:'solid',fgColor:{rgb:NAVY}},alignment:{horizontal:'left',vertical:'center'}};
  // Subtitle row
  cell(1,0).s = {font:{sz:9,italic:true,color:{rgb:WHITE}},fill:{patternType:'solid',fgColor:{rgb:NAVY}},alignment:{horizontal:'left',vertical:'center'}};
  // Header row (row index 3)
  for(var hc=0;hc<NC;hc++){
    cell(3,hc).s = {
      font:{bold:true,sz:10,color:{rgb:WHITE}},
      fill:{patternType:'solid',fgColor:{rgb:BLUE}},
      alignment:{horizontal:'center',vertical:'center',wrapText:true},
      border:bdr()
    };
  }

  // Data rows start at index 4
  var tickCols = [8,9,10,11]; // QTN, TP, LPO-C, LPO-S
  for(var di=0;di<filtered.length;di++){
    var rowIdx = 4+di;
    var rowBg  = di%2===0 ? WHITE : ALT;
    for(var dc=0;dc<NC;dc++){
      var isCenter = (dc===0||dc===5||tickCols.indexOf(dc)!==-1);
      var isTickCol = tickCols.indexOf(dc)!==-1;
      var c = cell(rowIdx,dc);
      var tickVal = c.v;
      c.s = {
        font:{sz:10,color:{rgb: isTickCol?(tickVal==='Yes'?'065F46':(tickVal==='No'?'9B1C1C':TXT)):TXT},bold:isTickCol&&tickVal!==''},
        fill:{patternType:'solid',fgColor:{rgb:rowBg}},
        alignment:{horizontal:isCenter?'center':'left',vertical:'center',wrapText:dc===2},
        border:bdr()
      };
    }
  }

  // Footer row
  var footerRow = 4+filtered.length;
  var footerText = 'mBELLAb · mBb-FM-13 · Exported '+genStr;
  ws['!merges'].push({s:{r:footerRow,c:0},e:{r:footerRow,c:NC-1}});
  var fa = XLSX.utils.encode_cell({r:footerRow,c:0});
  ws[fa] = {t:'s',v:footerText,s:{font:{sz:8,italic:true,color:{rgb:'9CA3AF'}},alignment:{horizontal:'left'}}};
  // Extend the sheet ref
  ws['!ref'] = XLSX.utils.encode_range({s:{r:0,c:0},e:{r:footerRow,c:NC-1}});

  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Enquiry Log');
  XLSX.writeFile(wb, 'Enquiries_'+todayStr+'.xlsx');
  toast('Export downloaded','ok');
}


// ================================================================
// PETTY CASH
// ================================================================
var pcRecords   = [];
var pcLoaded    = false;
var pcYear      = new Date().getFullYear();
var pcMonth     = new Date().getMonth(); // 0-indexed
var pcEditId    = null;
var pcCurrentClaimId = null;

var PC_MONTHS = ['January','February','March','April','May','June',
                 'July','August','September','October','November','December'];

// ── Diagnostics ───────────────────────────────────────────────────
// Single source of truth — add a new entry here whenever a Worker route is added.
var DIAG_TABLES = [
  {name:'Opportunities',           url:'/'},
  {name:'Quotes',                  url:'/quotes'},
  {name:'Quote Items',             url:'/quote-items'},
  {name:'Invoices',                url:'/invoices'},
  {name:'Activity Log',            url:'/activity'},
  {name:'Bidders',                 url:'/bidders'},
  {name:'Suppliers',               url:'/suppliers'},
  {name:'Contractors',             url:'/contractors'},
  {name:'Vendor Pricing',          url:'/vendor'},
  {name:'Renewals',                url:'/renewals'},
  {name:'Company Docs',            url:'/company-docs'},
  {name:'Quality Objectives',      url:'/quality-objectives'},
  {name:'Employees',               url:'/employees'},
  {name:'Leave Records',           url:'/leave-records'},
  {name:'Annual Entitlements',     url:'/annual-entitlements'},
  {name:'Annual Tickets',          url:'/annual-tickets'},
  {name:'Bank Holidays',           url:'/bank-holidays'},
  {name:'Leave Requests',          url:'/leave-requests'},
  {name:'Petty Cash',              url:'/petty-cash'},
  {name:'Passwords',               url:'/passwords'},
  {name:'Users',                   url:'/users'},
  {name:'Role Permissions',        url:'/role-permissions'},
];

function switchDiagTab(paneId) {
  document.querySelectorAll('.diag-tab').forEach(function(t){
    var active = t.getAttribute('data-diag-tab')===paneId;
    t.classList.toggle('active', active);
    t.style.color = active ? 'var(--txt)' : 'var(--txt3)';
    t.style.borderBottomColor = active ? 'var(--accent)' : 'transparent';
  });
  document.querySelectorAll('.diag-pane').forEach(function(p){
    p.style.display = p.id===paneId ? 'block' : 'none';
  });
}

function showDiagnostics() {
  ['login-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen',
   'company-docs-screen','home-screen','petty-cash-screen','diag-screen',
   'passwords-screen','leave-requests-screen','admin-screen','employees-leave-screen','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('diag-screen').style.display='flex';
  renderApiUsage();
  loadDiagnostics();
  loadDbUsage();
}

function renderApiUsage(fromTs, toTs) {
  var el = document.getElementById('diag-api-usage');
  if (!el) return;

  var log = [];
  try { log = JSON.parse(localStorage.getItem('mbb_api_log') || '[]'); } catch(ex) {}

  var now = Date.now();
  var todayStart = new Date(); todayStart.setHours(0,0,0,0);
  var weekStart  = now - 7 * 86400000;
  var monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0,0,0,0);

  var today = 0, week = 0, month = 0, pathCounts = {}, rangeCounts = {}, rangeTotal = 0;
  var hasRange = (fromTs !== undefined && toTs !== undefined);

  for (var i = 0; i < log.length; i++) {
    var ts = log[i][0], path = log[i][1] || '/';
    if (ts >= todayStart) today++;
    if (ts >= weekStart)  week++;
    if (ts >= monthStart) {
      month++;
      pathCounts[path] = (pathCounts[path] || 0) + 1;
    }
    if (hasRange && ts >= fromTs && ts <= toTs) {
      rangeTotal++;
      rangeCounts[path] = (rangeCounts[path] || 0) + 1;
    }
  }

  var chipSt = 'display:inline-flex;align-items:center;gap:6px;background:var(--bg2);border:1px solid var(--bdr);border-radius:20px;padding:4px 12px;font-size:12px;margin:2px 3px';

  var topPaths = Object.keys(pathCounts).sort(function(a,b){ return pathCounts[b]-pathCounts[a]; }).slice(0,8);

  var rangeHtml = '';
  if (hasRange) {
    var topRange = Object.keys(rangeCounts).sort(function(a,b){ return rangeCounts[b]-rangeCounts[a]; }).slice(0,8);
    rangeHtml =
      '<div style="margin-top:14px;padding:12px 14px;background:var(--bg2);border:1px solid var(--bdr);border-radius:var(--r)">' +
        '<div style="font-size:11px;font-weight:600;color:var(--txt3);text-transform:uppercase;letter-spacing:.4px;margin-bottom:8px">Custom range result</div>' +
        '<div style="font-size:22px;font-weight:700;color:var(--txt);margin-bottom:8px">' + rangeTotal.toLocaleString() + ' <span style="font-size:13px;font-weight:400;color:var(--txt3)">API calls</span></div>' +
        (topRange.length ?
          '<div style="display:flex;flex-wrap:wrap">' +
            topRange.map(function(p){ return '<span style="'+chipSt+'">'+e(p)+': <b>'+rangeCounts[p]+'</b></span>'; }).join('') +
          '</div>'
        : '') +
      '</div>';
  }

  el.innerHTML =
    '<div style="display:flex;flex-wrap:wrap;gap:6px;padding-bottom:14px;margin-bottom:14px;border-bottom:1px solid var(--bdr)">' +
      '<span style="'+chipSt+'">Supabase: <b>wflcmaygrbpuxerikijm</b></span>' +
      '<span style="'+chipSt+'">Worker: <b>mbb-enquiry-proxy-v2</b></span>' +
      '<span id="diag-conn-status" style="'+chipSt+'">Testing…</span>' +
    '</div>' +
    '<div style="display:flex;flex-wrap:wrap;margin-bottom:14px">' +
      '<span style="'+chipSt+'">Today: <b>'+today+'</b></span>' +
      '<span style="'+chipSt+'">Last 7 days: <b>'+week+'</b></span>' +
      '<span style="'+chipSt+'">This month: <b>'+month.toLocaleString()+'</b></span>' +
    '</div>' +
    (topPaths.length ?
      '<div style="font-size:11px;color:var(--txt3);margin-bottom:6px;font-weight:600;text-transform:uppercase;letter-spacing:.4px">Top endpoints this month</div>' +
      '<div style="display:flex;flex-wrap:wrap;margin-bottom:14px">' +
        topPaths.map(function(p){ return '<span style="'+chipSt+'">'+e(p)+': <b>'+pathCounts[p]+'</b></span>'; }).join('') +
      '</div>'
    : '<div style="color:var(--txt3);font-size:12px;margin-bottom:14px">No calls logged yet — data accumulates as you use the app.</div>') +
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">' +
      '<span style="font-size:12px;color:var(--txt3)">Custom range:</span>' +
      '<input type="date" id="diag-api-from" style="font-size:12px;padding:3px 7px;border:1px solid var(--bdr2);border-radius:var(--r);background:var(--bg);color:var(--txt)"> ' +
      '<span style="font-size:12px;color:var(--txt3)">to</span> ' +
      '<input type="date" id="diag-api-to" style="font-size:12px;padding:3px 7px;border:1px solid var(--bdr2);border-radius:var(--r);background:var(--bg);color:var(--txt)">' +
      '<button class="btn-ghost" onclick="(function(){' +
        'var f=document.getElementById(\'diag-api-from\').value;' +
        'var t=document.getElementById(\'diag-api-to\').value;' +
        'if(!f||!t){toast(\'Select both dates\',\'err\');return;}' +
        'renderApiUsage(new Date(f).getTime(), new Date(t).getTime()+86399999);' +
      '})()" style="font-size:12px">Show</button>' +
    '</div>' +
    rangeHtml +
    '<div style="margin-top:12px;display:flex;align-items:center;gap:10px">' +
      '<button class="btn-ghost" onclick="localStorage.removeItem(\'mbb_api_log\');renderApiUsage()" style="font-size:12px">Clear log</button>' +
      '<span style="font-size:11px;color:var(--txt3)">'+log.length.toLocaleString()+' entries stored locally</span>' +
    '</div>';

  // Live connection ping with latency
  var pingT0 = Date.now();
  fetch(WORKER_URL+'?maxRecords=1', {headers: getHeaders()})
    .then(function(r) {
      var ms = Date.now() - pingT0;
      var cs = document.getElementById('diag-conn-status');
      if (!cs) return;
      if (r.ok) {
        cs.textContent = '✓ Connected · ' + ms + 'ms';
        cs.style.color = 'var(--green)';
        cs.style.background = 'var(--green-bg)';
        cs.style.borderColor = 'var(--green-bdr)';
      } else {
        cs.textContent = '✗ Error ' + r.status + ' · ' + ms + 'ms';
        cs.style.color = 'var(--red)';
      }
    })
    .catch(function() {
      var cs = document.getElementById('diag-conn-status');
      if (cs) { cs.textContent = '✗ Unreachable'; cs.style.color = 'var(--red)'; }
    });
}

async function loadDbUsage() {
  var el = document.getElementById('diag-db-usage');
  if (!el) return;
  try {
    var res = await fetch(WORKER_URL+'/diag-usage', {headers: getHeaders()});
    if (!res.ok) throw new Error('HTTP '+res.status);
    var d = await res.json();

    var usedBytes  = d.db_size_bytes || 0;
    var limitBytes = 500 * 1024 * 1024; // 500 MB free tier
    var pct        = Math.min(100, (usedBytes / limitBytes) * 100);
    var pctStr     = pct.toFixed(1);
    var barColor   = pct > 80 ? 'var(--red)' : pct > 60 ? 'var(--amber)' : 'var(--green)';
    var freeStr    = function(b) {
      if (b >= 1024*1024*1024) return (b/(1024*1024*1024)).toFixed(1)+' GB';
      if (b >= 1024*1024)      return (b/(1024*1024)).toFixed(1)+' MB';
      return (b/1024).toFixed(0)+' KB';
    };

    // Table row counts — sort by count desc, hide internal/empty tables
    var HIDE = ['agent_activity_log','vendor_pricing_projects'];
    var TABLE_LABELS = {
      projects:'Opportunities', activity_log:'Activity Log', passwords:'Passwords',
      renewals:'Renewals', quality_objectives:'Quality Objectives', petty_cash:'Petty Cash',
      company_docs:'Company Docs', leave_records:'Leave Records', suppliers:'Suppliers',
      bidders:'Bidders', bank_holidays:'Bank Holidays', employees:'Employees',
      quotes:'Quotes', quote_items:'Quote Items', vendor_equipment_pricing:'Supplier Pricing',
      invoices:'Invoices (sent)', invoices_received:'Invoices (received)',
      po_received:'POs Received', po_sent:'POs Sent', contractors:'Contractors',
      annual_entitlements:'Annual Entitlements', annual_tickets:'Annual Tickets',
      leave_requests:'Leave Requests', users:'Users', role_permissions:'Role Permissions',
      oem_enquiries:'OEM Enquiries', payment_terms:'Payment Terms', price_book:'Price Book',
      knowledge_articles:'Knowledge Articles',
    };
    var tables = d.tables || {};
    var rows = Object.keys(tables)
      .filter(function(k){ return HIDE.indexOf(k)===-1; })
      .map(function(k){ return {key:k, label:TABLE_LABELS[k]||k, count:tables[k]||0}; })
      .sort(function(a,b){ return b.count-a.count; });

    var chipSt = 'display:inline-flex;align-items:center;gap:5px;background:var(--bg2);border:1px solid var(--bdr);border-radius:20px;padding:3px 10px;font-size:12px;margin:2px 3px';

    el.innerHTML =
      '<div style="margin-bottom:14px">'+
        '<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px">'+
          '<span style="font-size:13px;color:var(--txt)"><b>'+e(d.db_size_pretty||freeStr(usedBytes))+'</b> used of 500 MB free tier</span>'+
          '<span style="font-size:12px;color:'+(pct>80?'var(--red)':pct>60?'var(--amber)':'var(--green)')+'">'+pctStr+'%</span>'+
        '</div>'+
        '<div style="height:8px;background:var(--bg2);border:1px solid var(--bdr);border-radius:4px;overflow:hidden">'+
          '<div style="height:100%;width:'+pctStr+'%;background:'+barColor+';border-radius:4px;transition:width .4s"></div>'+
        '</div>'+
        '<div style="font-size:11px;color:var(--txt3);margin-top:5px">'+freeStr(limitBytes-usedBytes)+' remaining</div>'+
      '</div>'+
      '<div style="font-size:11px;font-weight:600;color:var(--txt3);text-transform:uppercase;letter-spacing:.4px;margin-bottom:6px">Row counts</div>'+
      '<div style="display:flex;flex-wrap:wrap">'+
        rows.map(function(r){
          var col=r.count===0?'var(--txt3)':'var(--txt)';
          return '<span style="'+chipSt+';color:'+col+'">'+e(r.label)+': <b>'+r.count.toLocaleString()+'</b></span>';
        }).join('')+
      '</div>';
  } catch(err) {
    if(el) el.innerHTML='<div style="color:var(--txt3)">Could not load DB stats: '+e(err.message)+'</div>';
  }
}

function loadDiagnostics() {
  var sessionEl = document.getElementById('diag-session');
  var intEl     = document.getElementById('diag-integrity');
  var lvEl      = document.getElementById('diag-leave-health');
  var tsEl      = document.getElementById('diag-timestamp');

  // ── Session info (no API calls) ──────────────────────────────────
  if(sessionEl) {
    var chipSt = 'display:inline-flex;align-items:center;gap:4px;background:var(--bg2);border:1px solid var(--bdr);border-radius:20px;padding:3px 10px;font-size:12px;margin:2px 3px';
    var memRows = [
      ['Opportunities', allRecords.length],
      ['Employees',     empRecords.length],
      ['Leave Records', elRecords.length],
      ['Entitlements',  elEntitlements.length],
      ['Bank Holidays', elHolidays.length],
      ['Annual Tickets',elTickets.length],
    ];
    sessionEl.innerHTML =
      '<div style="display:flex;flex-wrap:wrap;margin-bottom:10px">'+
        '<span style="'+chipSt+'">Version: <b>'+APP_VERSION+'</b></span>'+
        '<span style="'+chipSt+'">User: <b>'+e(userName||'—')+'</b></span>'+
        '<span style="'+chipSt+'">Role: <b>'+e(userRole||'—')+'</b></span>'+
      '</div>'+
      '<div style="font-size:11px;color:var(--txt3);margin-bottom:4px;font-weight:600;text-transform:uppercase;letter-spacing:.4px">In-memory counts</div>'+
      '<div style="display:flex;flex-wrap:wrap">'+
        memRows.map(function(m){
          var col = m[1]===0?'var(--txt3)':'var(--txt)';
          return '<span style="'+chipSt+';color:'+col+'">'+e(m[0])+': <b>'+m[1]+'</b></span>';
        }).join('')+
      '</div>';
  }

  // Integrity / leave health: idle state (run by button)
  var idleSt='padding:12px 16px;color:var(--txt3);font-size:13px';
  if(intEl) intEl.innerHTML='<div style="'+idleSt+'">Click <b>Run Checks</b> below to inspect data integrity.</div>';
  if(lvEl)  lvEl.innerHTML ='<div style="'+idleSt+'">Click <b>Run Checks</b> below to inspect leave health.</div>';

  if(tsEl) tsEl.textContent='Last refreshed: '+new Date().toLocaleTimeString();
}

async function runIntegrityChecks() {
  var intEl  = document.getElementById('diag-integrity');
  var lvEl   = document.getElementById('diag-leave-health');
  var btn    = document.getElementById('diag-checks-btn');
  var btn2   = document.getElementById('diag-integrity-btn');
  var tsEl2  = document.getElementById('diag-integrity-timestamp');
  [btn, btn2].forEach(function(b){ if(b){ b.disabled=true; b.textContent='Running…'; } });
  if(intEl) intEl.innerHTML='<div style="padding:12px 16px;color:var(--txt3);font-size:13px">Fetching data…</div>';
  if(lvEl)  lvEl.innerHTML ='<div style="padding:12px 16px;color:var(--txt3);font-size:13px">Fetching data…</div>';

  async function fetchAll(path) {
    var recs=[],offset=null;
    do {
      var u=WORKER_URL+path+'?pageSize=100'+(offset?'&offset='+offset:'');
      var d=await fetch(u,{headers:getHeaders()}).then(function(r){return r.json();}).catch(function(){return {};});
      recs=recs.concat(d.records||[]);
      offset=d.offset||null;
    } while(offset);
    return recs;
  }

  var diagEmps, diagLeave, diagEnts, diagTickets, diagHols, diagQuotes, diagOppsRaw, diagPORec, diagPOSent;
  try {
    var fetched = await Promise.all([
      empRecords.length   ? Promise.resolve(empRecords)     : fetchAll('/employees'),
      elRecords.length    ? Promise.resolve(elRecords)      : fetchAll('/leave-records'),
      elEntitlements.length ? Promise.resolve(elEntitlements) : fetchAll('/annual-entitlements'),
      elTickets.length    ? Promise.resolve(elTickets)      : fetchAll('/annual-tickets'),
      elHolidays.length   ? Promise.resolve(elHolidays)     : fetchAll('/bank-holidays'),
      fetchAll('/quotes'),
      allRecords.length   ? Promise.resolve(allRecords)     : fetchAll('/'),
      fetchAll('/po-received'),
      fetchAll('/po-sent'),
    ]);
    diagEmps=fetched[0]; diagLeave=fetched[1]; diagEnts=fetched[2]; diagTickets=fetched[3]; diagHols=fetched[4]; diagQuotes=fetched[5]; diagOppsRaw=fetched[6]; diagPORec=fetched[7]; diagPOSent=fetched[8];
  } catch(err) {
    if(intEl) intEl.innerHTML='<div style="padding:12px 16px;color:var(--red);font-size:13px">Failed to fetch data for checks.</div>';
    if(lvEl)  lvEl.innerHTML ='<div style="padding:12px 16px;color:var(--red);font-size:13px">Failed to fetch data for checks.</div>';
    [btn, btn2].forEach(function(b){ if(b){ b.disabled=false; b.textContent='↻ Re-run Checks'; } });
    return;
  }

  var empIds = {};
  diagEmps.forEach(function(e2){ empIds[e2.id]=e2; });

  var diagItems = diagOppsRaw.map(function(rec){
    var f=rec.fields;
    return {
      _id:rec.id, sr_no:(f[F.SR_NO]||''), project:(f[F.PROJECT]||''),
      status:normStatus(f[F.STATUS]||''), quotation:(f[F.QUOTATION]||''),
      tech_prop:(f[F.TECH_PROP]||''), lpo_client:(f[F.LPO_CLIENT]||''), docs:(f[F.DOCS]||'')
    };
  }).sort(function(a,b){ return (parseInt(b.sr_no)||0)-(parseInt(a.sr_no)||0); });

  // ── Leave health ─────────────────────────────────────────────────
  if(lvEl) {
    var today=new Date(); today.setHours(0,0,0,0);
    var noEnt=[], negBal=[];

    var activeEmps = diagEmps.filter(function(e2){ return e2.fields['Status']!=='Inactive'; });
    activeEmps.forEach(function(emp){
      var empEnts = diagEnts
        .filter(function(r){ return elEmpId(r.fields['Employee'])===emp.id; })
        .sort(function(a,b){ return new Date(b.fields['Period_Start'])-new Date(a.fields['Period_Start']); });
      var activeEnt = empEnts.find(function(r){
        var s=r.fields['Period_Start'], en=r.fields['Period_End'];
        if(!s||!en) return false;
        var from=new Date(s+'T00:00:00'), to=new Date(en+'T00:00:00');
        return today>=from && today<=to;
      })||null;

      if(!activeEnt){ noEnt.push(emp.fields['Employee Name']||emp.id); return; }

      var from = new Date(activeEnt.fields['Period_Start']+'T00:00:00');
      var to   = new Date(activeEnt.fields['Period_End']+'T00:00:00');
      var annualDays = parseFloat(activeEnt.fields['Days'])||0;
      var used=0;
      diagLeave.forEach(function(r){
        if(elEmpId(r.fields['Employee'])!==emp.id) return;
        if(r.fields['Type']!=='Annual') return;
        var d=r.fields['Start_Date']||r.fields['Date'];
        if(!d) return;
        var dt=new Date(d); dt.setHours(0,0,0,0);
        if(dt<from||dt>to) return;
        used+=parseFloat(r.fields['Days'])||0;
      });
      var bal=annualDays-used;
      if(bal<0) negBal.push({name:emp.fields['Employee Name']||emp.id, bal:bal});
    });

    var lv='';
    var okSt='display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--bdr);font-size:13px';

    lv+='<div style="'+okSt+';background:var(--bg2)">'+
      '<span style="font-weight:600;color:var(--txt)">Active employees: '+activeEmps.length+'</span>'+
      '<span style="margin-left:auto;color:'+(noEnt.length?'var(--amber)':'var(--green)')+'">'+
        (activeEmps.length-noEnt.length)+' / '+activeEmps.length+' have active entitlement'+
      '</span></div>';

    if(noEnt.length===0 && negBal.length===0){
      lv+='<div style="'+okSt+';color:var(--green)">✓ All active employees have valid entitlements and positive leave balances</div>';
    } else {
      if(noEnt.length){
        lv+='<div style="'+okSt+';border-left:3px solid var(--amber)">'+
          '<div><div style="font-weight:600;color:var(--amber);margin-bottom:4px">No active entitlement period ('+noEnt.length+')</div>'+
          '<div style="color:var(--txt3);font-size:12px">'+noEnt.map(function(n){return e(n);}).join(', ')+'</div></div></div>';
      }
      if(negBal.length){
        lv+='<div style="'+okSt+';border-left:3px solid var(--red)">'+
          '<div><div style="font-weight:600;color:var(--red);margin-bottom:4px">Negative leave balance ('+negBal.length+')</div>'+
          '<div style="color:var(--txt3);font-size:12px">'+
            negBal.map(function(x){return e(x.name)+' ('+x.bal.toFixed(1)+' days)';}).join(', ')+
          '</div></div></div>';
      }
    }
    lvEl.innerHTML=lv;
  }

  // ── Data integrity ────────────────────────────────────────────────
  if(intEl) {
    var issues=[];

    // Build a map of opportunity ID → quote count from freshly-fetched quotes
    var quoteCountByOpp = {};
    diagQuotes.forEach(function(q){
      var oppIds = q.fields['Opportunity'] || [];
      oppIds.forEach(function(oid){ quoteCountByOpp[oid] = (quoteCountByOpp[oid]||0) + 1; });
    });

    // TP ticked but no quote in system
    var tpNoQuote = diagItems.filter(function(r){ return r.tech_prop==='✔' && !quoteCountByOpp[r._id] && r.status!=='LOST' && r.status!=='CANCELLED'; });
    if(tpNoQuote.length) issues.push({
      sev:'amber',
      label:'Technical Proposal sent but no Quote in system ('+tpNoQuote.length+')',
      detailHtml:'<div style="margin-top:6px;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:2px 16px">'+
        tpNoQuote.map(function(r){
          return '<div style="font-size:12px;color:var(--txt3);padding:2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+
            '<span style="font-family:monospace;color:var(--txt2);font-size:11px">SR-'+e(r.sr_no)+'</span>'+
            (r.project?' <span>'+e(r.project)+'</span>':'')+
            '</div>';
        }).join('')+'</div>'
    });

    // Pipeline/WON with a quote in system but no PO received from client
    var quotedNoPO = diagItems.filter(function(r){
      return (r.status==='PIPELINE'||r.status==='WON') && quoteCountByOpp[r._id] && r.lpo_client!=='✔';
    });
    if(quotedNoPO.length) issues.push({
      sev:'amber',
      label:'Pipeline / WON: Quote sent but no Purchase Order received ('+quotedNoPO.length+')',
      detailHtml:'<div style="margin-top:6px;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:2px 16px">'+
        quotedNoPO.map(function(r){
          return '<div style="font-size:12px;color:var(--txt3);padding:2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+
            '<span style="font-family:monospace;color:var(--txt2);font-size:11px">SR-'+e(r.sr_no)+'</span>'+
            (r.project?' <span>'+e(r.project)+'</span>':'')+
            ' <span style="font-family:monospace;color:var(--blue);font-size:10px">('+quoteCountByOpp[r._id]+' quote'+(quoteCountByOpp[r._id]>1?'s':'')+')</span>'+
            '</div>';
        }).join('')+'</div>'
    });

    // PO Received exists but no PO Sent
    var poRecOppIds={};
    diagPORec.forEach(function(p){
      (p.fields['Opportunity']||[]).forEach(function(oid){ poRecOppIds[oid]=true; });
    });
    var poSentOppIds={};
    diagPOSent.forEach(function(p){
      (p.fields['Opportunity']||[]).forEach(function(oid){ poSentOppIds[oid]=true; });
    });
    var poRecNoPOSent = diagItems.filter(function(r){ return poRecOppIds[r._id] && !poSentOppIds[r._id]; });
    if(poRecNoPOSent.length) issues.push({
      sev:'amber',
      label:'PO Received from client but no PO Sent to supplier ('+poRecNoPOSent.length+')',
      detailHtml:'<div style="margin-top:6px;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:2px 16px">'+
        poRecNoPOSent.map(function(r){
          return '<div style="font-size:12px;color:var(--txt3);padding:2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+
            '<span style="font-family:monospace;color:var(--txt2);font-size:11px">SR-'+e(r.sr_no)+'</span>'+
            (r.project?' <span>'+e(r.project)+'</span>':'')+
            '</div>';
        }).join('')+'</div>'
    });

    // Pipeline with no quote sent at all
    var pipelineNoQuote = diagItems.filter(function(r){
      return r.status==='PIPELINE' && !quoteCountByOpp[r._id];
    });
    if(pipelineNoQuote.length) issues.push({
      sev:'amber',
      label:'Pipeline: No Quote sent yet ('+pipelineNoQuote.length+')',
      detailHtml:'<div style="margin-top:6px;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:2px 16px">'+
        pipelineNoQuote.map(function(r){
          return '<div style="font-size:12px;color:var(--txt3);padding:2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+
            '<span style="font-family:monospace;color:var(--txt2);font-size:11px">SR-'+e(r.sr_no)+'</span>'+
            (r.project?' <span>'+e(r.project)+'</span>':'')+
            '</div>';
        }).join('')+'</div>'
    });

    var noDocs = diagItems.filter(function(r){ return !r.docs; });
    if(noDocs.length) issues.push({
      sev:'amber', label:'Opportunities missing a SharePoint Docs link ('+noDocs.length+')',
      detailHtml:'<div style="margin-top:6px;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:2px 16px">'+
        noDocs.map(function(r){
          return '<div style="font-size:12px;color:var(--txt3);padding:2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+
            '<span style="font-family:monospace;color:var(--txt2);font-size:11px">SR-'+e(r.sr_no)+'</span>'+
            (r.project ? ' <span>'+e(r.project)+'</span>' : '')+
            '</div>';
        }).join('')+
        '</div>'
    });

    var orphanLeave=diagLeave.filter(function(r){
      var id=elEmpId(r.fields['Employee']);
      return !id||!empIds[id];
    });
    if(orphanLeave.length) issues.push({
      sev:'amber', label:'Leave records with no matching employee ('+orphanLeave.length+')',
      detail:orphanLeave.slice(0,5).map(function(r){
        return r.fields['Start_Date']||r.fields['Date']||r.fields['Employee']||'(unknown)';
      }).join(', ')+(orphanLeave.length>5?' …':'')
    });

    var orphanTix=diagTickets.filter(function(r){
      var id=elEmpId(r.fields['Employee']);
      return !id||!empIds[id];
    });
    if(orphanTix.length) issues.push({
      sev:'amber', label:'Annual tickets with no matching employee ('+orphanTix.length+')',
      detail:orphanTix.slice(0,5).map(function(r){return r.fields['Period']||r.fields['Employee']||'(unknown)';}).join(', ')+(orphanTix.length>5?' …':'')
    });

    var missingDate=diagHols.filter(function(h){ return !h.fields['Date']; });
    if(missingDate.length) issues.push({
      sev:'amber', label:'Bank holidays missing a date ('+missingDate.length+')',
      detail:missingDate.map(function(h){return e(h.fields['Name']||'(unnamed holiday)');}).join(', ')
    });

    // Bank holidays: duplicate dates
    var dateCounts={};
    diagHols.forEach(function(h){
      var d=h.fields['Date']; if(!d) return;
      dateCounts[d]=(dateCounts[d]||[]); dateCounts[d].push(h.fields['Name']||d);
    });
    var dupes=Object.keys(dateCounts).filter(function(d){return dateCounts[d].length>1;});
    if(dupes.length) issues.push({
      sev:'amber', label:'Duplicate bank holiday dates ('+dupes.length+')',
      detail:dupes.map(function(d){return d+' ('+dateCounts[d].join(', ')+')';}).join('; ')
    });

    // Entitlements: missing Period_Start or Period_End
    var badEnts=diagEnts.filter(function(r){ return !r.fields['Period_Start']||!r.fields['Period_End']; });
    if(badEnts.length) issues.push({
      sev:'amber', label:'Annual entitlements with missing start or end date ('+badEnts.length+')',
      detail:badEnts.map(function(r){return elEmpId(r.fields['Employee'])||r.id;}).join(', ')
    });

    var rowSt2='padding:10px 16px;border-bottom:1px solid var(--bdr);font-size:13px';
    var chipSt2='display:inline-flex;align-items:center;gap:4px;background:var(--bg2);border:1px solid var(--bdr);border-radius:20px;padding:2px 9px;font-size:11px;margin:2px 3px';
    var it='<div style="padding:8px 16px;border-bottom:1px solid var(--bdr);display:flex;flex-wrap:wrap;gap:2px;background:var(--bg2)">'+
      '<span style="'+chipSt2+'">Opportunities: <b>'+diagItems.length+'</b></span>'+
      '<span style="'+chipSt2+'">Quotes: <b>'+diagQuotes.length+'</b></span>'+
    '</div>';
    if(!issues.length){
      it+='<div style="'+rowSt2+';color:var(--green);display:flex;align-items:center;gap:8px">✓ No integrity issues found</div>';
    } else {
      issues.forEach(function(iss){
        var col=iss.sev==='red'?'var(--red)':'var(--amber)';
        it+='<div style="'+rowSt2+';border-left:3px solid '+col+'">'+
          '<div style="font-weight:600;color:'+col+';margin-bottom:3px">'+e(iss.label)+'</div>'+
          (iss.detailHtml ? iss.detailHtml : '<div style="font-size:12px;color:var(--txt3)">'+e(iss.detail)+'</div>')+
          '</div>';
      });
    }
    intEl.innerHTML=it;
  }
  var doneTs = 'Last run: '+new Date().toLocaleTimeString();
  [btn, btn2].forEach(function(b){ if(b){ b.disabled=false; b.textContent='↻ Re-run Checks'; } });
  if(tsEl2) tsEl2.textContent = doneTs;
}


function showPettyCash() {
  if(!canAccess('petty-cash')){ toast('Access restricted','err'); return; }
  pcMonth = new Date().getMonth();
  pcYear  = new Date().getFullYear();
  ['login-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen',
   'company-docs-screen','home-screen','petty-cash-screen','passwords-screen',
   'leave-requests-screen','admin-screen','diag-screen','employees-leave-screen','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('petty-cash-screen').style.display='flex';
  sessionStorage.setItem('mbb_screen','petty-cash');
  if(!pcLoaded) {
    loadPettyCash();
  } else {
    renderPettyCash();
  }
}

async function loadPettyCash() {
  try {
    var res = await fetch(WORKER_URL+'/petty-cash?pageSize=100',{headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    pcRecords = (data && data.records) ? data.records : [];
    var offset = data ? data.offset : null;
    while(offset) {
      var r2 = await fetch(WORKER_URL+'/petty-cash?pageSize=100&offset='+offset,{headers:getHeaders()});
      var d2 = await r2.json();
      pcRecords = pcRecords.concat((d2 && d2.records) ? d2.records : []);
      offset = d2 ? d2.offset : null;
    }
    pcLoaded = true;
    renderPettyCash();
  } catch(err) {
    var tbody=document.getElementById('pc-tbody');
    if(tbody) tbody.innerHTML='<div style="padding:20px;text-align:center;color:var(--red);font-size:13px">&#9888; Failed to load petty cash: '+err.message+' &nbsp;<button class="btn-ghost" style="font-size:12px" onclick="pcLoaded=false;pcRecords=[];loadPettyCash()">Retry</button></div>';
  }
}

function pcPrevMonth() {
  pcMonth--;
  if(pcMonth < 0) { pcMonth = 11; pcYear--; }
  renderPettyCash();
}

function pcNextMonth() {
  pcMonth++;
  if(pcMonth > 11) { pcMonth = 0; pcYear++; }
  renderPettyCash();
}

function pcPickMonth() {
  var mSel = document.getElementById('pc-month-sel');
  var ySel = document.getElementById('pc-year-sel');
  if(mSel) pcMonth = parseInt(mSel.value, 10);
  if(ySel) pcYear  = parseInt(ySel.value, 10);
  renderPettyCash();
}

function pcPopulateSelects() {
  var mSel = document.getElementById('pc-month-sel');
  var ySel = document.getElementById('pc-year-sel');
  if(!mSel || !ySel) return;
  if(mSel.options.length === 0) {
    PC_MONTHS.forEach(function(m, i) {
      var o = document.createElement('option'); o.value = i; o.textContent = m; mSel.appendChild(o);
    });
  }
  if(ySel.options.length === 0) {
    var curY = new Date().getFullYear();
    for(var y = curY - 5; y <= curY + 1; y++) {
      var o = document.createElement('option'); o.value = y; o.textContent = y; ySel.appendChild(o);
    }
  }
  mSel.value = pcMonth;
  ySel.value = pcYear;
}

function fmtPCAED(n) {
  return 'AED '+Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}

function renderPettyCash() {
    pcPopulateSelects();
    var openingBal=0;
    pcRecords.forEach(function(r){
      var d=r.fields['Date']?new Date(r.fields['Date']):null; if(!d) return;
      if(d.getFullYear()<pcYear||(d.getFullYear()===pcYear&&d.getMonth()<pcMonth)){
        var amt=parseFloat(r.fields['Amount'])||0;
        openingBal+=r.fields['Type']==='In'?amt:-amt;
      }
    });
    var monthRecs=pcRecords.filter(function(r){
      var d=r.fields['Date']?new Date(r.fields['Date']):null; if(!d) return false;
      return d.getFullYear()===pcYear&&d.getMonth()===pcMonth;
    }).sort(function(a,b){return new Date(a.fields['Date'])-new Date(b.fields['Date']);});
    var totalIn=0,totalOut=0;
    monthRecs.forEach(function(r){
      var amt=parseFloat(r.fields['Amount'])||0;
      if(r.fields['Type']==='In') totalIn+=amt; else totalOut+=amt;
    });
    var closing=openingBal+totalIn-totalOut;
    document.getElementById('pc-opening').textContent=fmtPCAED(openingBal);
    document.getElementById('pc-in').textContent=fmtPCAED(totalIn);
    document.getElementById('pc-out').textContent=fmtPCAED(totalOut);
    document.getElementById('pc-balance').textContent=(closing<0?'-':'')+fmtPCAED(closing);
    document.getElementById('pc-balance').style.color=closing>=0?'var(--amber)':'var(--red)';
  var S={
    row:  'display:flex;align-items:flex-start;border-bottom:1px solid var(--bdr);padding:2px 0',
    hdr:  'display:flex;align-items:center;border-bottom:2px solid var(--bdr2);padding:2px 0;background:var(--bg2)',
    date: 'flex:0 0 70px;padding:6px 8px;font-size:12px',
    vu:   'flex:0 0 55px;padding:6px 8px;font-size:12px;color:var(--txt3);font-family:monospace',
    desc: 'flex:1 1 0;min-width:0;padding:6px 8px',
    amt:  'flex:0 0 130px;padding:6px 8px;text-align:right;font-family:monospace;font-weight:600',
    act:  'flex:0 0 170px;padding:4px 6px;display:flex;gap:2px;justify-content:flex-end;align-items:center',
    lbl:  'font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:var(--txt3);font-family:monospace;padding:6px 8px'
  };

  var html='';
  // Header
  html+='<div style="'+S.hdr+'">'+
    '<div style="flex:0 0 70px;'+S.lbl+'">Date</div>'+
    '<div style="flex:0 0 55px;'+S.lbl+'">VU No</div>'+
    '<div style="flex:1 1 0;'+S.lbl+'">Description / Notes</div>'+
    '<div style="flex:0 0 130px;'+S.lbl+';text-align:right">Amount (AED)</div>'+
    '<div style="flex:0 0 170px"></div>'+
    '</div>';
  // B/F row
  html+='<div style="'+S.row+';background:var(--bg2);font-style:italic">'+
    '<div style="'+S.date+';color:var(--txt3)">01 '+PC_MONTHS[pcMonth].substring(0,3)+'</div>'+
    '<div style="'+S.vu+';color:var(--txt3)">—</div>'+
    '<div style="'+S.desc+';color:var(--txt3)">Balance B/F</div>'+
    '<div style="'+S.amt+';color:var(--txt3)">'+(openingBal<0?'-':'')+fmtPCAED(openingBal)+'</div>'+
    '<div style="'+S.act+'"></div>'+
    '</div>';
  if(monthRecs.length===0){
    html+='<div style="padding:20px;text-align:center;color:var(--txt3)">No transactions this month</div>';
  }
  var canEdit=true; // Petty Cash is admin-only screen
  monthRecs.forEach(function(r){
    var f=r.fields;
    var d=new Date(f['Date']);
    var dateStr=String(d.getDate()).padStart(2,'0')+' '+PC_MONTHS[d.getMonth()].substring(0,3);
    var isIn=f['Type']==='In';
    var amt=parseFloat(f['Amount'])||0;
    var amtColor=isIn?'var(--green)':'var(--red)';
    var amtDisplay=(isIn?'+ ':'- ')+fmtPCAED(amt);
    html+='<div style="'+S.row+'" data-pc-row="'+r.id+'">'+
      '<div style="'+S.date+'">'+e(dateStr)+'</div>'+
      '<div style="'+S.vu+'">'+e(f['VU No']||'—')+'</div>'+
      '<div style="'+S.desc+'">'+
        '<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+e(f['Description']||'')+'">'+e(f['Description']||'—')+'</div>'+
        (f['Notes']?'<div style="font-size:11px;color:var(--txt3);margin-top:2px;line-height:1.5;white-space:pre-wrap">'+e(f['Notes'])+'</div>':'')+
      '</div>'+
      '<div style="'+S.amt+';color:'+amtColor+'">'+amtDisplay+'</div>'+
      '<div style="'+S.act+'">'+
        (f['Source_Claim_Id']?'<button onclick="goToExpenseClaim(\''+e(f['Source_Claim_Id'])+'\')" style="background:none;border:1px solid var(--bdr2);border-radius:4px;padding:3px 8px;cursor:pointer;font-size:11px;color:var(--txt3)" title="Open linked Expense Claim">&#128203; Claim</button>':'<span style="display:inline-block;width:52px"></span>')+
        (f['Document']?'<a href="'+e(f['Document'])+'" target="_blank" rel="noopener" title="View receipt" class="icon-btn" style="opacity:1;color:var(--txt3);text-decoration:none">'+IC_DOCS+'</a>':'<span class="icon-btn" style="visibility:hidden">'+IC_DOCS+'</span>')+
        '<button style="background:none;border:1px solid var(--bdr2);border-radius:4px;padding:3px 8px;cursor:pointer;font-size:11px" data-pc-edit="'+r.id+'">&#9998; Edit</button>'+
        '<button style="background:none;border:1px solid #f8514933;border-radius:4px;padding:3px 8px;cursor:pointer;font-size:11px;color:var(--red)" data-pc-del="'+r.id+'">&#128465;</button>'+
      '</div>'+
      '</div>';
  });

  var wrap=document.getElementById('pc-tbody');
  wrap.innerHTML=html;
  wrap.ondblclick=function(ev){
    var row=ev.target.closest('[data-pc-row]');
    if(row) openPCEdit(row.dataset.pcRow);
  };
  wrap.ondblclick=function(ev){var row=ev.target.closest('[data-pc-row]');if(row){openPCEdit(row.dataset.pcRow);}};
  wrap.onclick=function(ev){
    var eb=ev.target.closest('[data-pc-edit]');
    var db=ev.target.closest('[data-pc-del]');
    if(eb){openPCEdit(eb.dataset.pcEdit);return;}
    if(db){deletePCTransaction(db.dataset.pcDel);return;}
  };
}


function openPCModal() {
  pcEditId = null;
  pcCurrentClaimId = null;
  var banner=document.getElementById('pc-claim-banner'); if(banner) banner.style.display='none';
  document.getElementById('pc-modal-title').textContent = 'Add Transaction';
  document.getElementById('pc-type').value   = 'Out';
  document.getElementById('pc-date').value   = new Date().toISOString().substring(0,10);
  document.getElementById('pc-amount').value = '';
  document.getElementById('pc-vu').value     = '';
  document.getElementById('pc-desc').value   = '';
  document.getElementById('pc-notes').value  = '';
  document.getElementById('pc-doc').value    = '';
  document.getElementById('pc-modal').style.display = 'flex';
  var delbtn=document.getElementById('pc-modal-delete'); if(delbtn) delbtn.style.display='none';
  setTimeout(function(){ document.getElementById('pc-amount').focus(); }, 50);
}

function openPCEdit(id) {
  var rec = pcRecords.find(function(r){ return r.id===id; });
  if(!rec) return;
  pcEditId = id;
  var f = rec.fields;
  pcCurrentClaimId = f['Source_Claim_Id']||null;
  var banner = document.getElementById('pc-claim-banner');
  if(banner) banner.style.display = pcCurrentClaimId ? '' : 'none';
  document.getElementById('pc-modal-title').textContent = 'Edit Transaction';
  document.getElementById('pc-type').value   = f['Type']||'Out';
  document.getElementById('pc-date').value   = f['Date']||'';
  document.getElementById('pc-amount').value = f['Amount']||'';
  document.getElementById('pc-vu').value     = f['VU No']||'';
  document.getElementById('pc-desc').value   = f['Description']||'';
  document.getElementById('pc-notes').value  = f['Notes']||'';
  document.getElementById('pc-doc').value    = f['Document']||'';
  document.getElementById('pc-modal').style.display = 'flex';
  var delbtn=document.getElementById('pc-modal-delete'); if(delbtn) delbtn.style.display='inline-block';
}


function pcModalKeydown(ev) {
  if(ev.key==='Enter' && !ev.shiftKey && !ev.ctrlKey) {
    var modal = document.getElementById('pc-modal');
    if(modal && modal.style.display!=='none') {
      ev.preventDefault();
      savePCTransaction();
    }
  }
}
function closePCModal() {
  document.getElementById('pc-modal').style.display = 'none';
}

async function savePCTransaction() {
  var type   = document.getElementById('pc-type').value;
  var date   = document.getElementById('pc-date').value;
  var amount = parseFloat(document.getElementById('pc-amount').value);
  var vu     = document.getElementById('pc-vu').value.trim();
  var desc   = document.getElementById('pc-desc').value.trim();
  var notes  = document.getElementById('pc-notes').value.trim();
  var doc    = document.getElementById('pc-doc').value.trim();

  if(!date)     { toast('Please enter a date','err'); return; }
  if(!amount || amount <= 0) { toast('Please enter a valid amount','err'); return; }
  if(!desc)     { toast('Please enter a description','err'); return; }

  if(pcEditId) {
    var _origRec = pcRecords.find(function(r){ return r.id===pcEditId; });
    if(_origRec && _origRec.fields['Source_Claim_Id']) {
      var _origAmt = parseFloat(_origRec.fields['Amount'])||0;
      var _origDate = _origRec.fields['Date']||'';
      if(amount !== _origAmt || date !== _origDate) {
        var _warn = await appConfirm({icon:'⚠️',title:'Editing an Expense Claim entry',
          body:'This transaction was auto-created from an Expense Claim. Changing the <b>amount</b> or <b>date</b> here will not update the original claim — it may create a discrepancy.<br><br>Are you sure you want to save these changes?',
          confirmLabel:'Save anyway',confirmStyle:'background:var(--amber);color:#fff;border:none'});
        if(!_warn) return;
      }
    }
  }

  var fields = {
    'Type':        type,
    'Date':        date,
    'Amount':      amount,
    'Description': desc,
  };
  fields['VU No']    = vu  || null;
  fields['Notes']    = notes || null;
  fields['Document'] = doc   || null;

  closePCModal();
  try {
    var url    = pcEditId ? WORKER_URL+'/petty-cash/'+pcEditId : WORKER_URL+'/petty-cash';
    var method = pcEditId ? 'PATCH' : 'POST';
    var res    = await fetch(url, {method, headers:getHeaders(), body:JSON.stringify({fields})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    if(pcEditId) {
      pcRecords = pcRecords.map(function(r){ return r.id===pcEditId ? data : r; });
    } else {
      pcRecords.push(data);
    }
    pcEditId = null;
    renderPettyCash();
    toast(pcEditId ? 'Transaction updated' : 'Transaction saved','ok');
  } catch(err) { toast('Save failed: '+err.message,'err'); }
}

var pendingPCDeleteId = null;

function deletePCTransaction(id) {
  var rec = pcRecords.find(function(r){ return r.id===id; });
  if(rec && rec.fields['Source_Claim_Id']) {
    var claimId = rec.fields['Source_Claim_Id'];
    var claimGone = ecLoaded && !ecRecords.find(function(r){ return r.id===claimId; });
    if(!claimGone) {
      var el=document.getElementById('_app-modal');
      if(!el){ el=document.createElement('div'); el.id='_app-modal'; el.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:8000;display:flex;align-items:center;justify-content:center;padding:16px'; document.body.appendChild(el); }
      el.innerHTML='<div style="background:var(--bg);border:1px solid var(--bdr2);border-radius:10px;padding:28px 28px 22px;max-width:420px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.18)">'+
        '<div style="font-size:32px;margin-bottom:14px;line-height:1">⚠️</div>'+
        '<div style="font-size:15px;font-weight:700;color:var(--txt);margin-bottom:8px">Linked to an Expense Claim</div>'+
        '<div style="font-size:13px;color:var(--txt2);line-height:1.6;margin-bottom:22px">This transaction was auto-created from an Expense Claim. You can go to the claim to review it, or override and delete this entry directly.</div>'+
        '<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">'+
          '<button id="_modal-cancel" class="btn-cancel" style="padding:8px 16px">Cancel</button>'+
          '<button id="_modal-go" style="padding:8px 16px;border-radius:var(--r);font-size:13px;font-weight:600;cursor:pointer;font-family:\'IBM Plex Sans\',sans-serif;background:var(--accent);color:#fff;border:none">Go to Claim</button>'+
          '<button id="_modal-force" style="padding:8px 16px;border-radius:var(--r);font-size:13px;font-weight:600;cursor:pointer;font-family:\'IBM Plex Sans\',sans-serif;background:var(--red);color:#fff;border:none">Delete Anyway</button>'+
        '</div>'+
      '</div>';
      el.style.display='flex';
      function closeEl(){ el.style.display='none'; el.innerHTML=''; }
      document.getElementById('_modal-cancel').onclick=function(){ closeEl(); };
      document.getElementById('_modal-go').onclick=function(){ closeEl(); closePCModal(); goToExpenseClaim(claimId); };
      document.getElementById('_modal-force').onclick=function(){ closeEl(); _proceedDeletePC(id); };
      el.onclick=function(ev){ if(ev.target===el) closeEl(); };
      return;
    }
  }
  _proceedDeletePC(id);
}

function _proceedDeletePC(id) {
  var rec = pcRecords.find(function(r){ return r.id===id; });
  pendingPCDeleteId = id;
  var desc = rec ? (rec.fields['Description']||'this transaction') : 'this transaction';
  document.getElementById('confirm-title').textContent = 'Delete transaction?';
  document.getElementById('confirm-body').innerHTML = 'This will permanently delete <b>'+e(desc)+'</b>. This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeletePCTransaction() {
  if(!pendingPCDeleteId) return;
  var id = pendingPCDeleteId; pendingPCDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/petty-cash/'+id, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    pcRecords = pcRecords.filter(function(r){ return r.id!==id; });
    renderPettyCash();
    toast('Transaction deleted','ok');
  } catch(err) { toast('Delete failed: '+err.message,'err'); }
}

// ── PAYMENT VOUCHERS ─────────────────────────────────────────────────────────
var pvRecords=[],pvLoaded=false,pvFormId=null,pvCanvas=null,pvCtx=null,pvDrawing=false;

function switchPCTab(tab) {
  var ledger=document.getElementById('pc-ledger-panel');
  var vouchers=document.getElementById('pc-vouchers-panel');
  var supplies=document.getElementById('pc-supplies-panel');
  var tL=document.getElementById('pc-tab-ledger');
  var tV=document.getElementById('pc-tab-vouchers');
  var tS=document.getElementById('pc-tab-supplies');
  if(ledger)   ledger.style.display   = tab==='ledger'   ? '' : 'none';
  if(vouchers) vouchers.style.display = tab==='vouchers' ? '' : 'none';
  if(supplies) supplies.style.display = tab==='supplies' ? '' : 'none';
  [tL,tV,tS].forEach(function(btn,i){
    var active=['ledger','vouchers','supplies'][i]===tab;
    if(btn){ btn.style.borderBottom=active?'2px solid var(--amber)':'2px solid transparent'; btn.style.color=active?'var(--txt)':'var(--txt3)'; }
  });
  if(tab==='vouchers'){ if(!pvLoaded) loadPaymentVouchers(); else renderPaymentVouchers(); }
  if(tab==='supplies'){ noonInitSupplies(); }
}

async function loadPaymentVouchers() {
  try {
    var res=await fetch(WORKER_URL+'/payment-vouchers?pageSize=200',{headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data=await res.json();
    pvRecords=(data&&data.records)?data.records:[];
    pvLoaded=true;
    renderPaymentVouchers();
  } catch(err) {
    var el=document.getElementById('pv-list');
    if(el) el.innerHTML='<div style="padding:20px;text-align:center;color:var(--red)">Failed to load: '+err.message+'</div>';
  }
}

function renderPaymentVouchers() {
  var el=document.getElementById('pv-list'); if(!el) return;
  var recs=pvRecords.slice().sort(function(a,b){
    return (b.fields['Date']||'')>(a.fields['Date']||'')?1:-1;
  });
  if(!recs.length){
    el.innerHTML='<div style="padding:30px;text-align:center;color:var(--txt3)">No payment vouchers yet. Click <b>+ New Voucher</b> to create the first one.</div>';
    return;
  }
  var S={
    hdr:'display:flex;align-items:center;border-bottom:2px solid var(--bdr2);padding:6px 0;background:var(--bg2)',
    row:'display:flex;align-items:center;border-bottom:1px solid var(--bdr);padding:4px 0;cursor:pointer',
    lbl:'font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:var(--txt3);font-family:monospace;padding:6px 8px',
  };
  var html='<div style="'+S.hdr+'">'+
    '<div style="flex:0 0 100px;'+S.lbl+'">Date</div>'+
    '<div style="flex:0 0 70px;'+S.lbl+'">No.</div>'+
    '<div style="flex:1 1 0;'+S.lbl+'">Paid To / Purpose</div>'+
    '<div style="flex:0 0 110px;'+S.lbl+';text-align:right">Amount</div>'+
    '<div style="flex:0 0 90px;'+S.lbl+';text-align:center">Signed</div>'+
    '<div style="flex:0 0 70px"></div>'+
    '</div>';
  recs.forEach(function(r){
    var f=r.fields;
    var d=f['Date']?new Date(f['Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—';
    var signed=f['Signature']?
      '<span style="color:var(--green);font-weight:700;font-size:12px">&#10003; Signed</span>':
      '<span style="color:var(--txt3);font-size:12px">Unsigned</span>';
    html+='<div style="'+S.row+'" ondblclick="openVoucherForm(\''+r.id+'\')">'+
      '<div style="flex:0 0 100px;padding:6px 8px;font-size:12px">'+e(d)+'</div>'+
      '<div style="flex:0 0 70px;padding:6px 8px;font-size:12px;font-family:monospace;color:var(--txt3)">'+e(f['Voucher No']||'—')+'</div>'+
      '<div style="flex:1 1 0;padding:6px 8px">'+
        '<div style="font-weight:500;font-size:13px">'+e(f['Paid To']||'—')+'</div>'+
        (f['Purpose']?'<div style="font-size:11px;color:var(--txt3)">'+e(f['Purpose'])+'</div>':'')+
      '</div>'+
      '<div style="flex:0 0 110px;padding:6px 8px;text-align:right;font-family:monospace;font-weight:600">'+fmtPCAED(f['Amount']||0)+'</div>'+
      '<div style="flex:0 0 90px;padding:6px 8px;text-align:center">'+signed+'</div>'+
      '<div style="flex:0 0 70px;padding:4px 6px;display:flex;gap:4px;justify-content:flex-end">'+
        '<button class="btn-ghost" style="font-size:11px;padding:3px 8px" onclick="event.stopPropagation();openVoucherForm(\''+r.id+'\')">Open</button>'+
        '<button class="icon-btn del" style="opacity:.7;color:var(--red)" onclick="event.stopPropagation();deleteVoucher(\''+r.id+'\')" title="Delete">'+IC_TRASH+'</button>'+
      '</div>'+
    '</div>';
  });
  el.innerHTML=html;
}

function pvNextNumber() {
  var max=0;
  pvRecords.forEach(function(r){
    var vn=r.fields['Voucher No']||''; var m=vn.match(/(\d+)$/);
    if(m) max=Math.max(max,parseInt(m[1],10));
  });
  return 'PV-'+String(max+1).padStart(3,'0');
}

function pvAmountToWords(n) {
  var ones=['','ONE','TWO','THREE','FOUR','FIVE','SIX','SEVEN','EIGHT','NINE',
            'TEN','ELEVEN','TWELVE','THIRTEEN','FOURTEEN','FIFTEEN','SIXTEEN',
            'SEVENTEEN','EIGHTEEN','NINETEEN'];
  var tens=['','','TWENTY','THIRTY','FORTY','FIFTY','SIXTY','SEVENTY','EIGHTY','NINETY'];
  function toW(n){
    n=Math.floor(n); if(n===0) return '';
    if(n<20) return ones[n];
    if(n<100) return tens[Math.floor(n/10)]+(n%10?' '+ones[n%10]:'');
    if(n<1000) return ones[Math.floor(n/100)]+' HUNDRED'+(n%100?' '+toW(n%100):'');
    if(n<1000000) return toW(Math.floor(n/1000))+' THOUSAND'+(n%1000?' '+toW(n%1000):'');
    return toW(Math.floor(n/1000000))+' MILLION'+(n%1000000?' '+toW(n%1000000):'');
  }
  var r=Math.round(n*100); var dh=Math.floor(r/100); var fl=r%100;
  var res=(dh===0?'ZERO':toW(dh))+' DIRHAMS';
  if(fl>0) res+=' AND '+toW(fl)+' FILS';
  return res+' ONLY';
}

function openVoucherForm(id) {
  pvFormId=id||null;
  var f={};
  if(id){ var rec=pvRecords.find(function(r){return r.id===id;}); if(rec) f=rec.fields; }
  document.getElementById('pvf-date').value=f['Date']||new Date().toISOString().substring(0,10);
  document.getElementById('pvf-no').value=f['Voucher No']||'';
  document.getElementById('pvf-paid-to').value=f['Paid To']||'Shomon';
  document.getElementById('pvf-amount').value=f['Amount']!==undefined?f['Amount']:500;
  document.getElementById('pvf-purpose').value=f['Purpose']||'Cleaning Fee';
  document.getElementById('pvf-method').value=f['Payment Method']||'Cash';
  pvUpdateWords();
  pvInitCanvas();
  pvClearSig();
  if(f['Signature']){
    var img=new Image();
    img.onload=function(){pvCtx.drawImage(img,0,0);};
    img.src=f['Signature'];
  }
  var pb=document.getElementById('pv-btn-print');
  if(pb) pb.style.display=f['Signature']?'':'none';
  document.getElementById('pv-form-overlay').style.display='flex';
}

function closeVoucherForm(){
  document.getElementById('pv-form-overlay').style.display='none'; pvFormId=null;
}

function pvUpdateWords(){
  var amt=parseFloat(document.getElementById('pvf-amount').value)||0;
  var el=document.getElementById('pvf-amount-words');
  if(el) el.textContent=amt>0?pvAmountToWords(amt):'';
}

function pvInitCanvas(){
  pvCanvas=document.getElementById('pv-sig-canvas'); if(!pvCanvas) return;
  pvCtx=pvCanvas.getContext('2d');
  pvCtx.strokeStyle='#000000'; pvCtx.lineWidth=2; pvCtx.lineCap='round'; pvCtx.lineJoin='round';
  pvDrawing=false;
  pvCanvas.onmousedown=function(ev){
    pvDrawing=true;
    var r=pvCanvas.getBoundingClientRect();
    var sx=pvCanvas.width/r.width, sy=pvCanvas.height/r.height;
    pvCtx.beginPath(); pvCtx.moveTo((ev.clientX-r.left)*sx,(ev.clientY-r.top)*sy);
  };
  pvCanvas.onmousemove=function(ev){
    if(!pvDrawing) return;
    var r=pvCanvas.getBoundingClientRect();
    var sx=pvCanvas.width/r.width, sy=pvCanvas.height/r.height;
    pvCtx.lineTo((ev.clientX-r.left)*sx,(ev.clientY-r.top)*sy); pvCtx.stroke();
  };
  pvCanvas.onmouseup=function(){pvDrawing=false;};
  pvCanvas.onmouseleave=function(){pvDrawing=false;};
  pvCanvas.ontouchstart=function(ev){
    ev.preventDefault(); pvDrawing=true;
    var t=ev.touches[0]; var r=pvCanvas.getBoundingClientRect();
    var sx=pvCanvas.width/r.width, sy=pvCanvas.height/r.height;
    pvCtx.beginPath(); pvCtx.moveTo((t.clientX-r.left)*sx,(t.clientY-r.top)*sy);
  };
  pvCanvas.ontouchmove=function(ev){
    ev.preventDefault(); if(!pvDrawing) return;
    var t=ev.touches[0]; var r=pvCanvas.getBoundingClientRect();
    var sx=pvCanvas.width/r.width, sy=pvCanvas.height/r.height;
    pvCtx.lineTo((t.clientX-r.left)*sx,(t.clientY-r.top)*sy); pvCtx.stroke();
  };
  pvCanvas.ontouchend=function(){pvDrawing=false;};
}

function pvClearSig(){
  if(pvCanvas&&pvCtx) pvCtx.clearRect(0,0,pvCanvas.width,pvCanvas.height);
}

function pvIsSigBlank(){
  if(!pvCanvas) return true;
  var d=pvCtx.getImageData(0,0,pvCanvas.width,pvCanvas.height).data;
  for(var i=3;i<d.length;i+=4){ if(d[i]>0) return false; }
  return true;
}

async function saveVoucher(){
  var date=document.getElementById('pvf-date').value;
  var vno=document.getElementById('pvf-no').value.trim();
  var paidTo=document.getElementById('pvf-paid-to').value.trim();
  var amount=parseFloat(document.getElementById('pvf-amount').value);
  var purpose=document.getElementById('pvf-purpose').value.trim();
  var method=document.getElementById('pvf-method').value;
  if(!date){toast('Please enter a date','err');return;}
  if(!amount||amount<=0){toast('Please enter a valid amount','err');return;}
  if(!paidTo){toast('Please enter who was paid','err');return;}
  var sigData=pvIsSigBlank()?null:pvCanvas.toDataURL('image/png');
  var fields={
    'Date':date,'Voucher No':vno||pvNextNumber(),'Paid To':paidTo,
    'Amount':amount,'Amount Words':pvAmountToWords(amount),
    'Purpose':purpose||'Cleaning Fee','Payment Method':method||'Cash',
    'Signature':sigData,'Signed At':sigData?new Date().toISOString():null,
    'Created By':userName||'',
  };
  var isNewVoucher=!pvFormId;
  setSave('saving');
  try {
    var url=pvFormId?WORKER_URL+'/payment-vouchers/'+pvFormId:WORKER_URL+'/payment-vouchers';
    var mth=pvFormId?'PATCH':'POST';
    var res=await fetch(url,{method:mth,headers:getHeaders(),body:JSON.stringify({fields})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data=await res.json();
    if(pvFormId){
      pvRecords=pvRecords.map(function(r){return r.id===pvFormId?data:r;});
    } else {
      pvFormId=data.id; pvRecords.push(data);
    }
    setSave('saved'); toast('Voucher saved','ok');
    // Auto-create Petty Cash entry for new vouchers
    if(isNewVoucher) {
      try {
        var pvMonthAbbr=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][new Date(date).getMonth()];
        var pcDesc=(purpose||'Voucher')+' - '+pvMonthAbbr;
        var pcFields={'Type':'Out','Date':date,'Amount':amount,'Description':pcDesc};
        var pcRes=await fetch(WORKER_URL+'/petty-cash',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:pcFields})});
        if(pcRes.ok){ var pcData=await pcRes.json(); if(pcData&&pcData.id){ pcRecords.push(pcData); renderPettyCash(); } }
        else { toast('Voucher saved, but petty cash entry failed (HTTP '+pcRes.status+')','err'); }
      } catch(pcErr){ toast('Voucher saved, but petty cash entry failed: '+pcErr.message,'err'); }
    }
    renderPaymentVouchers();
    var pb=document.getElementById('pv-btn-print'); if(pb) pb.style.display=sigData?'':'none';
  } catch(err){setSave('err');toast('Save failed: '+err.message,'err');}
}

async function saveAndPrintVoucher(){ await saveVoucher(); pvPrintVoucher(); }

function pvPrintVoucher(){
  var f={};
  if(pvFormId){ var rec=pvRecords.find(function(r){return r.id===pvFormId;}); if(rec) f=rec.fields; }
  var date=document.getElementById('pvf-date').value||f['Date']||'';
  var vno=document.getElementById('pvf-no').value||f['Voucher No']||'';
  var paidTo=document.getElementById('pvf-paid-to').value||f['Paid To']||'';
  var amount=parseFloat(document.getElementById('pvf-amount').value)||f['Amount']||0;
  var amtWords=pvAmountToWords(amount);
  var purpose=document.getElementById('pvf-purpose').value||f['Purpose']||'';
  var method=document.getElementById('pvf-method').value||f['Payment Method']||'Cash';
  var sigData=(pvCanvas&&!pvIsSigBlank())?pvCanvas.toDataURL('image/png'):(f['Signature']||null);
  var dateStr=date?new Date(date).toLocaleDateString('en-GB',{day:'2-digit',month:'long',year:'numeric'}):'';
  var logoEl=document.querySelector('#petty-cash-screen .top-bar img');
  var logoSrc=logoEl?logoEl.src:'';
  var isCash=(method==='Cash');
  var w=window.open('','_blank');
  w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Payment Voucher '+e(vno)+'</title>'+
  '<style>@page{size:A4 portrait;margin:20mm 25mm}*{box-sizing:border-box;margin:0;padding:0;font-family:Arial,sans-serif}'+
  'body{color:#000;font-size:11pt}.title-bar{display:flex;justify-content:space-between;align-items:flex-start;'+
  'border-bottom:2.5px solid #000;padding-bottom:12px;margin-bottom:24px}'+
  '.title{font-size:22pt;font-weight:700;letter-spacing:1px;text-transform:uppercase}'+
  '.ref-grid{display:grid;grid-template-columns:auto 1fr auto 1fr;gap:8px 16px;margin-bottom:24px;align-items:baseline}'+
  '.ref-grid label{font-weight:700;white-space:nowrap}'+
  '.ul{border-bottom:1.5px solid #000;padding:0 4px 2px;display:inline-block;min-width:160px}'+
  '.row{display:flex;align-items:baseline;gap:8px;margin-bottom:16px}'+
  '.row label{font-weight:700;white-space:nowrap;min-width:140px}'+
  '.row .val{border-bottom:1.5px solid #000;flex:1;padding:0 4px 2px}'+
  '.check-row{display:flex;align-items:center;gap:28px;margin-top:4px}'+
  '.check-row label{font-weight:700;min-width:80px}'+
  '.cb{width:14px;height:14px;border:1.5px solid #000;display:inline-flex;align-items:center;justify-content:center;'+
  'margin-right:5px;font-size:10pt;font-weight:700;vertical-align:middle}'+
  '.sig-section{margin-top:50px;border-top:1px solid #bbb;padding-top:20px}'+
  '.sig-section label{font-weight:700;font-size:11pt;display:block;margin-bottom:10px}'+
  '.sig-img{max-width:320px;max-height:110px;border:1px solid #ddd}'+
  '.sig-line{border-bottom:1.5px solid #000;width:320px;height:80px}'+
  '.footer{margin-top:50px;font-size:8pt;color:#aaa;text-align:center;border-top:1px solid #eee;padding-top:8px}</style></head><body>'+
  '<div class="title-bar">'+
    (logoSrc?'<img src="'+logoSrc+'" style="height:52px">':'<div></div>')+
    '<div class="title">Payment Voucher</div>'+
  '</div>'+
  '<div class="ref-grid">'+
    '<label>Date:</label><span class="ul">&nbsp;'+e(dateStr)+'&nbsp;</span>'+
    '<label>Voucher No.:</label><span class="ul">&nbsp;'+e(vno)+'&nbsp;</span>'+
  '</div>'+
  '<div class="row"><label>Paid to</label><span class="val">&nbsp;'+e(paidTo)+'&nbsp;</span></div>'+
  '<div class="row"><label>Amount of</label><span class="val">&nbsp;'+e(amtWords)+'&nbsp;</span></div>'+
  '<div style="display:flex;align-items:baseline;gap:8px;margin-bottom:16px">'+
    '<label style="font-weight:700;min-width:140px">AED</label>'+
    '<span style="border-bottom:1.5px solid #000;min-width:120px;padding:0 8px 2px;font-family:monospace;font-size:13pt;font-weight:700">'+
      amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+
    '</span>'+
  '</div>'+
  '<div class="row"><label>For Payment of</label><span class="val">&nbsp;'+e(purpose)+'&nbsp;</span></div>'+
  '<div class="check-row" style="margin-top:16px">'+
    '<label>Paid by:</label>'+
    '<span><span class="cb">'+(isCash?'&#10003;':'')+'</span> Cash</span>'+
    '<span><span class="cb">'+(!isCash?'&#10003;':'')+'</span> Cheque No. <span style="border-bottom:1px solid #000;min-width:120px;display:inline-block">&nbsp;</span></span>'+
  '</div>'+
  '<div class="sig-section">'+
    '<label>Received by:</label>'+
    (sigData?'<img class="sig-img" src="'+sigData+'" alt="Signature">':'<div class="sig-line"></div>')+
  '</div>'+
  '<div class="footer">BSAA &mdash; Payment Voucher &mdash; '+e(vno)+'</div>'+
  '</body></html>');
  w.document.close();
  setTimeout(function(){w.print();},400);
}

async function deleteVoucher(id){
  var rec=pvRecords.find(function(r){return r.id===id;});
  var paidTo=rec?(rec.fields['Paid To']||'this voucher'):'this voucher';
  var ok=await appConfirm({icon:'🗑',title:'Delete Payment Voucher',
    body:'Permanently delete the payment voucher for <b>'+e(paidTo)+'</b>? This cannot be undone.',
    confirmLabel:'Delete',confirmStyle:'background:#c0392b;color:#fff;border:none'});
  if(!ok) return;
  try {
    var res=await fetch(WORKER_URL+'/payment-vouchers/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    pvRecords=pvRecords.filter(function(r){return r.id!==id;});
    if(pvFormId===id) closeVoucherForm();
    renderPaymentVouchers(); toast('Voucher deleted','ok');
  } catch(err){toast('Delete failed: '+err.message,'err');}
}

// ── END PAYMENT VOUCHERS ──────────────────────────────────────────────────────

// ── OFFICE SUPPLIES (Noon Invoice Parser) ─────────────────────────────────────

var noonOrdersRecords=[], noonOrdersLoaded=false, noonParsed=null;

function noonInitSupplies() {
  if(!noonOrdersLoaded) noonLoadOrders();
}

async function noonLoadOrders() {
  var el=document.getElementById('noon-orders-list');
  if(el) el.innerHTML='<div style="color:var(--txt3);font-size:13px;padding:20px 0">Loading…</div>';
  try {
    var res=await fetch(WORKER_URL+'/noon-orders?pageSize=200&sort[0][field]=Order+Date&sort[0][direction]=desc',{headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data=await res.json();
    noonOrdersRecords=(data&&data.records)?data.records:[];
    noonOrdersLoaded=true;
    noonRenderOrders();
  } catch(err) {
    if(el) el.innerHTML='<div style="color:var(--red);font-size:13px;padding:20px 0">Failed to load: '+err.message+'</div>';
  }
}

function noonRenderOrders() {
  var el=document.getElementById('noon-orders-list');
  if(!el) return;
  var fmtAED=function(n){ return 'AED '+(parseFloat(n)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}); };
  if(!noonOrdersRecords.length){
    el.innerHTML='<div style="color:var(--txt3);font-size:13px;padding:20px 0">No orders saved yet. Drop a Noon PDF above to get started.</div>';
    return;
  }
  var sorted=noonOrdersRecords.slice().sort(function(a,b){
    var da=new Date(a.fields['Order Date']||0), db=new Date(b.fields['Order Date']||0);
    return db-da;
  });
  el.innerHTML=sorted.map(function(r){
    var f=r.fields;
    var items=f['Items']||[];
    var dateStr=f['Order Date']?new Date(f['Order Date']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—';
    var entity=f['Entity']||'';
    var entityBadge=entity?'<span style="font-size:10px;padding:2px 8px;border-radius:20px;background:var(--blue-bg);color:var(--blue);font-weight:600;margin-left:6px">'+e(entity)+'</span>':'';
    var itemsHtml=items.map(function(it){
      var desc=it.description||'';
      return '<tr style="border-bottom:1px solid var(--bdr)">'
        +'<td style="padding:6px 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+e(desc)+'">'+e(desc)+'</td>'
        +'<td style="padding:6px 10px;text-align:center;color:var(--txt3);white-space:nowrap;width:44px">'+e(String(it.qty||1))+'</td>'
        +'<td style="padding:6px 10px;text-align:right;font-family:monospace;font-weight:600;white-space:nowrap;width:110px">'+fmtAED(it.priceInclVat)+'</td>'
        +'</tr>';
    }).join('');
    return '<div style="border:1px solid var(--bdr2);border-radius:10px;margin-bottom:12px;overflow:hidden">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:var(--bg2);cursor:pointer;gap:12px" onclick="this.nextElementSibling.style.display=this.nextElementSibling.style.display===\'none\'?\'\':\' none\'">'
        +'<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">'
          +'<span style="font-size:12px;font-family:monospace;font-weight:700;color:var(--txt)">'+e(f['Order Ref']||'—')+'</span>'
          +entityBadge
          +'<span style="font-size:12px;color:var(--txt3)">'+dateStr+'</span>'
          +(f['Notes']?'<span style="font-size:12px;color:var(--txt2);font-style:italic">'+e(f['Notes'])+'</span>':'')
        +'</div>'
        +'<div style="display:flex;align-items:center;gap:12px;flex-shrink:0">'
          +'<span style="font-size:13px;font-weight:700;font-family:monospace;color:var(--amber)">'+fmtAED(f['Total Amount'])+'</span>'
          +'<span style="font-size:12px;color:var(--txt3)">'+items.length+' item'+(items.length===1?'':'s')+'</span>'
          +(userRole==='admin'?'<button class="icon-btn" onclick="event.stopPropagation();noonDeleteOrder(\''+r.id+'\')" style="opacity:.6;color:#c0392b;font-size:11px">&#128465;</button>':'')
          +'<span style="color:var(--txt3);font-size:12px">&#9660;</span>'
        +'</div>'
      +'</div>'
      +'<div style="display:none;overflow-x:auto">'
        +'<table style="width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed;min-width:0">'
          +'<thead><tr style="border-bottom:2px solid var(--bdr2)">'
            +'<th style="text-align:left;padding:8px 10px;color:var(--txt3);font-weight:600">Description</th>'
            +'<th style="text-align:center;padding:8px 10px;color:var(--txt3);font-weight:600;width:50px">Qty</th>'
            +'<th style="text-align:right;padding:8px 10px;color:var(--txt3);font-weight:600;white-space:nowrap;width:120px">Total incl. VAT</th>'
          +'</tr></thead>'
          +'<tbody>'+itemsHtml+'</tbody>'
          +'<tfoot><tr style="background:var(--bg2)">'
            +'<td colspan="2" style="padding:8px 10px;text-align:right;font-weight:600;color:var(--txt3)">Order Total</td>'
            +'<td style="padding:8px 10px;text-align:right;font-weight:700;font-family:monospace;color:var(--amber)">'+fmtAED(f['Total Amount'])+'</td>'
          +'</tr></tfoot>'
        +'</table>'
      +'</div>'
    +'</div>';
  }).join('');
}

async function noonDeleteOrder(id) {
  var ok=await appConfirm({icon:'🗑️',title:'Delete Order',body:'Remove this Noon order record?',confirmLabel:'Delete',confirmStyle:'background:#c0392b;color:#fff;border:none'});
  if(!ok) return;
  try {
    var res=await fetch(WORKER_URL+'/noon-orders/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    noonOrdersRecords=noonOrdersRecords.filter(function(r){return r.id!==id;});
    noonRenderOrders();
    toast('Deleted','ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

// ── PDF.js loader (lazy) ──────────────────────────────────────────────────────

function noonLoadPdfJs(cb) {
  if(window.pdfjsLib) { cb(); return; }
  var s=document.createElement('script');
  s.src='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  s.onload=function(){
    window.pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    cb();
  };
  s.onerror=function(){ toast('Failed to load PDF.js','err'); };
  document.head.appendChild(s);
}

// ── Drop / file input handlers ────────────────────────────────────────────────

function noonHandleDrop(event) {
  event.preventDefault();
  document.getElementById('noon-drop-zone').classList.remove('noon-drag-over');
  var file=event.dataTransfer.files[0];
  if(file&&file.type==='application/pdf') noonHandleFile(file);
  else toast('Please drop a PDF file','err');
}

function noonHandleFile(file) {
  if(!file) return;
  var status=document.getElementById('noon-parse-status');
  var preview=document.getElementById('noon-preview');
  if(status){ status.style.display=''; status.textContent='Parsing PDF…'; }
  if(preview) preview.style.display='none';
  noonLoadPdfJs(function(){
    noonParsePDF(file).then(function(parsed){
      noonParsed=parsed;
      if(status) status.style.display='none';
      noonShowPreview(parsed);
    }).catch(function(err){
      if(status){ status.textContent='Parse error: '+err.message; }
      toast('Failed to parse PDF: '+err.message,'err');
    });
  });
}

// ── PDF text extraction + parsing ─────────────────────────────────────────────

async function noonParsePDF(file) {
  var ab=await file.arrayBuffer();
  var pdf=await pdfjsLib.getDocument({data:ab}).promise;
  var allLines=[];
  for(var p=1;p<=pdf.numPages;p++){
    var page=await pdf.getPage(p);
    var tc=await page.getTextContent();
    var byY={};
    tc.items.forEach(function(item){
      var y=Math.round(item.transform[5]);
      if(!byY[y]) byY[y]=[];
      byY[y].push({x:item.transform[4],text:item.str});
    });
    Object.keys(byY).sort(function(a,b){return b-a;}).forEach(function(y){
      var line=byY[y].sort(function(a,b){return a.x-b.x;}).map(function(i){return i.text;}).join(' ').trim();
      if(line) allLines.push(line);
    });
  }

  // Header fields (first occurrence)
  var orderRef='', orderDate='';
  allLines.forEach(function(line){
    var m;
    if(!orderRef&&(m=line.match(/Source\s+Document\s+(\S+)/))) orderRef=m[1];
    if(!orderDate&&(m=line.match(/Invoice\s+Date\s+([\d-]+)/))) orderDate=m[1];
  });

  // Line items — match by numeric tail pattern (works even when product code is on a separate PDF line)
  // Tail: <qty(int)> <priceExcl> <vatPct>% <vatAmt> <priceIncl>
  // Validate: priceIncl ≈ priceExcl + vatAmt to avoid false positives
  var items=[], inItems=false;
  var tailRe=/^(.*?)\s+(\d{1,4})\s+([\d.]+)\s+([\d.]+)%\s+([\d.]+)\s+([\d.]+)$/;
  allLines.forEach(function(line){
    if(/Price\s+incl/i.test(line)||/Product\s+Code/i.test(line)||/Line\s+Nr/i.test(line)||/Price\s+excl/i.test(line)){
      inItems=true; return;
    }
    if(/^Subtotal\b/i.test(line)||/^Tax\s+Invoice\b/i.test(line)){
      inItems=false; return;
    }
    if(!inItems) return;
    var m=line.match(tailRe);
    if(!m) return;
    var priceExcl=parseFloat(m[3]), vatAmt=parseFloat(m[5]), priceIncl=parseFloat(m[6]);
    if(Math.abs(priceIncl-priceExcl-vatAmt)>0.05) return; // not a valid item row
    var desc=m[1].trim();
    desc=desc.replace(/^\d+\s+/,'').trim();             // strip leading line number
    desc=desc.replace(/^Z[A-Z0-9\-]{8,}\S*/i,'').trim(); // strip Noon product code
    if(!desc) return;
    if(/^(Line|Product|Code|Description|Qty|Price|VAT|Buyer|Seller|Tax\s+Invoice)/i.test(desc)) return;
    items.push({description:desc, qty:parseInt(m[2]), priceExclVat:priceExcl, vatAmount:vatAmt, priceInclVat:priceIncl});
  });

  // Aggregate totals across all invoice pages
  var subtotal=0,vatTotal=0,grandTotal=0;
  allLines.forEach(function(line){
    var m;
    if((m=line.match(/^Subtotal\s+([\d.]+)/))) subtotal+=parseFloat(m[1]);
    else if((m=line.match(/^VAT\s+([\d.]+)/))) vatTotal+=parseFloat(m[1]);
    else if((m=line.match(/^Total\s+([\d.]+)/))) grandTotal+=parseFloat(m[1]);
  });

  return {orderRef:orderRef, orderDate:orderDate, items:items, subtotal:subtotal, vatTotal:vatTotal, grandTotal:grandTotal};
}

// ── Preview rendering ─────────────────────────────────────────────────────────

function noonShowPreview(p) {
  var fmtAED=function(n){ return 'AED '+(parseFloat(n)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}); };
  var el=function(id){ return document.getElementById(id); };
  if(el('noon-prev-ref'))   el('noon-prev-ref').textContent   = p.orderRef||'—';
  if(el('noon-prev-date'))  el('noon-prev-date').textContent  = p.orderDate||'—';
  if(el('noon-prev-sub'))   el('noon-prev-sub').textContent   = fmtAED(p.subtotal);
  if(el('noon-prev-vat'))   el('noon-prev-vat').textContent   = fmtAED(p.vatTotal);
  if(el('noon-prev-total')) el('noon-prev-total').textContent = fmtAED(p.grandTotal);
  var tbody=el('noon-prev-items');
  if(tbody){
    tbody.innerHTML=p.items.map(function(it){
      return '<tr style="border-bottom:1px solid var(--bdr)">'
        +'<td style="padding:7px 10px">'+e(it.description)+'</td>'
        +'<td style="padding:7px 10px;text-align:center;color:var(--txt3)">'+it.qty+'</td>'
        +'<td style="padding:7px 10px;text-align:right;font-family:monospace;color:var(--txt2)">'+fmtAED(it.priceExclVat)+'</td>'
        +'<td style="padding:7px 10px;text-align:right;font-family:monospace;color:var(--txt3)">'+fmtAED(it.vatAmount)+'</td>'
        +'<td style="padding:7px 10px;text-align:right;font-family:monospace;font-weight:600">'+fmtAED(it.priceInclVat)+'</td>'
        +'</tr>';
    }).join('');
  }
  var preview=el('noon-preview');
  if(preview) preview.style.display='';
  if(!p.items.length) toast('No line items found in PDF — check format','err');
}

function noonClearPreview() {
  noonParsed=null;
  var preview=document.getElementById('noon-preview');
  if(preview) preview.style.display='none';
  var status=document.getElementById('noon-parse-status');
  if(status) status.style.display='none';
  var fi=document.getElementById('noon-file-input');
  if(fi) fi.value='';
}

// ── Save order ────────────────────────────────────────────────────────────────

async function noonSaveOrder() {
  if(!noonParsed) return;
  var entity=(document.getElementById('noon-entity')||{}).value||'';
  var notes=(document.getElementById('noon-notes')||{}).value||'';
  var fields={
    'Order Ref':    noonParsed.orderRef||'',
    'Order Date':   noonParsed.orderDate||null,
    'Entity':       entity||null,
    'Notes':        notes||null,
    'Subtotal':     noonParsed.subtotal||0,
    'VAT Amount':   noonParsed.vatTotal||0,
    'Total Amount': noonParsed.grandTotal||0,
    'Items':        noonParsed.items,
    'Created By':   userName,
    'Created At':   new Date().toISOString(),
  };
  try {
    setSave('saving');
    var res=await fetch(WORKER_URL+'/noon-orders',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:fields})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data=await res.json();
    setSave('saved');
    toast('Order saved','ok');
    noonClearPreview();
    if(data&&data.id) noonOrdersRecords.unshift(data);
    noonRenderOrders();
  } catch(err){ setSave('err'); toast('Failed to save: '+err.message,'err'); }
}

// ── Drag-over style ───────────────────────────────────────────────────────────
// (CSS class added inline via style block appended once)
(function(){
  var style=document.getElementById('noon-dz-style');
  if(style) return;
  var s=document.createElement('style');
  s.id='noon-dz-style';
  s.textContent='.noon-drag-over{border-color:var(--amber)!important;background:var(--amber-bg,#fff8e6)!important}';
  document.head.appendChild(s);
})();

// ── END OFFICE SUPPLIES ───────────────────────────────────────────────────────

var pwdRecords=[],pwdLoaded=false,pwdEditId=null;

function showPasswords(){
  if(!canAccess('passwords')){toast('Access restricted','err');return;}
  sessionStorage.setItem('mbb_screen','passwords');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen',
   'loading','petty-cash-screen','passwords-screen','leave-requests-screen','admin-screen',
   'diag-screen','employees-leave-screen','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id);if(el)el.style.display='none';
  });
  document.getElementById('passwords-screen').style.display='flex';
  if(!pwdLoaded)loadPasswords();else renderPasswords();
}

async function loadPasswords(){
  var tbody=document.getElementById('pwd-tbody');
  if(tbody)tbody.innerHTML='<tr><td colspan="7" style="padding:40px;text-align:center;color:var(--txt3)">Loading…</td></tr>';
  try{
    var res=await fetch(WORKER_URL+'/passwords?pageSize=100',{headers:getHeaders()});
    if(!res.ok)throw new Error('HTTP '+res.status);
    var data=await res.json();
    pwdRecords=(data.records||[]).sort(function(a,b){return(a.fields['Entity']||'').localeCompare(b.fields['Entity']||'');});
    pwdLoaded=true;renderPasswords();
  }catch(err){
    var errEl=document.getElementById('pwd-err');
    if(errEl){errEl.textContent='Failed to load: '+err.message;errEl.style.display='block';}
  }
}

function renderPasswords(){
  var sel=document.getElementById('pwd-filter-entity');
  if(sel){var ents=[...new Set(pwdRecords.map(function(r){return r.fields['Entity']||'';}).filter(Boolean))].sort();var cv=sel.value;sel.innerHTML='<option value="">All Entities</option>'+ents.map(function(ent){return '<option value="'+e(ent)+'"'+(ent===cv?' selected':'')+'>'+e(ent)+'</option>';}).join('');}
  var ef=(document.getElementById('pwd-filter-entity')||{value:''}).value||'';
  var sq=((document.getElementById('pwd-search')||{value:''}).value||'').toLowerCase().trim();
  var recs=pwdRecords.filter(function(r){var f=r.fields;if(ef&&(f['Entity']||'')!==ef)return false;if(sq){var all=[f['Entity'],f['Name'],f['Website'],f['Username'],f['Comments']].join(' ').toLowerCase();if(all.indexOf(sq)===-1)return false;}return true;});
  var tbody=document.getElementById('pwd-tbody');
  if(!tbody)return;
  if(recs.length===0){tbody.innerHTML='<tr><td colspan="7" style="padding:40px;text-align:center;color:var(--txt3)">'+(sq||ef?'No matching records.':'No records yet.')+'</td></tr>';return;}
  tbody.innerHTML=recs.map(function(r){
    var f=r.fields;var masked=f['Password']?'•'.repeat(Math.min((f['Password']||'').length,12)):'—';
    return '<tr data-pwd-id="'+r.id+'">'
      +'<td style="font-weight:500">'+e(f['Entity']||'—')+'</td>'
      +'<td>'+e(f['Name']||'—')+'</td>'
      +'<td>'+(f['Website']?'<a href="'+e(f['Website'])+'" target="_blank" rel="noopener" style="color:var(--blue);font-size:12px">'+e((f['Website']||'').replace(/^https?:\/\//,'').replace(/\/.*$/,''))+'</a>':'—')+'</td>'
      +'<td style="font-family:monospace;font-size:12px">'+e(f['Username']||'—')+'</td>'
      +'<td style="white-space:nowrap">'+(f['Password']?'<span id="pmask-'+r.id+'" style="font-family:monospace;letter-spacing:1px">'+masked+'</span> <button class="btn-sm" style="padding:1px 7px;font-size:10px" data-show-id="'+r.id+'">Show</button>':'—')+'</td>'
      +'<td style="font-size:12px;color:var(--txt2);max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+e(f['Comments']||'')+'">'+e(f['Comments']||'')+'</td>'
      +'<td style="text-align:right;white-space:nowrap"><button class="icon-btn edit" data-pwd-edit="'+r.id+'">'+IC_PENCIL+'</button><button class="icon-btn del" data-pwd-del="'+r.id+'">'+IC_TRASH+'</button></td></tr>';
  }).join('');
  tbody.ondblclick=function(ev){var row=ev.target.closest('tr[data-pwd-id]');if(row)showPasswordModal(row.dataset.pwdId);};
  tbody.onclick=function(ev){
    var sb=ev.target.closest('[data-show-id]');
    if(sb){var id=sb.dataset.showId;var rec=pwdRecords.find(function(r){return r.id===id;});var span=document.getElementById('pmask-'+id);if(rec&&span){if(sb.textContent==='Show'){span.textContent=rec.fields['Password']||'';sb.textContent='Hide';}else{span.textContent='•'.repeat(Math.min((rec.fields['Password']||'').length,12));sb.textContent='Show';}}return;}
    var eb=ev.target.closest('[data-pwd-edit]');var db=ev.target.closest('[data-pwd-del]');
    if(eb){showPasswordModal(eb.dataset.pwdEdit);return;}
    if(db){deletePassword(db.dataset.pwdDel);return;}
  };
}

function togglePwdVis(id,pwd,btn){
  var span=document.getElementById('pmask-'+id);
  if(!span)return;
  if(btn.textContent==='Show'){span.textContent=pwd;btn.textContent='Hide';}
  else{span.textContent='•'.repeat(Math.min(pwd.length,12));btn.textContent='Show';}
}

function showPasswordModal(recordId){
  pwdEditId=recordId;
  var isNew=!recordId;
  document.getElementById('pwd-modal-title').textContent=isNew?'Add Password':'Edit Password';
  var f=isNew?{}:(pwdRecords.find(function(r){return r.id===recordId;})||{}).fields||{};
  document.getElementById('pwdf-entity').value  =f['Entity']||'';
  document.getElementById('pwdf-name').value    =f['Name']||'';
  document.getElementById('pwdf-website').value =f['Website']||'';
  document.getElementById('pwdf-username').value=f['Username']||'';
  var pi=document.getElementById('pwdf-password');
  pi.value=f['Password']||'';pi.type='password';
  var sb=pi.nextElementSibling;if(sb)sb.textContent='Show';
  document.getElementById('pwdf-comments').value=f['Comments']||'';
  var db=document.getElementById('pwd-modal-delete');
  if(db)db.style.display=isNew?'none':'inline-block';
  document.getElementById('pwd-modal').style.display='flex';
  setTimeout(function(){document.getElementById('pwdf-entity').focus();},50);
}

function closePwdModal(){document.getElementById('pwd-modal').style.display='none';}

async function savePassword(){
  var entity  =document.getElementById('pwdf-entity').value.trim();
  var name    =document.getElementById('pwdf-name').value.trim();
  var website =document.getElementById('pwdf-website').value.trim();
  var username=document.getElementById('pwdf-username').value.trim();
  var password=document.getElementById('pwdf-password').value;
  var comments=document.getElementById('pwdf-comments').value.trim();
  if(!entity&&!name){toast('Please enter at least an Entity or Name','err');return;}
  var fields={
    'Entity':  entity||null,
    'Name':    name||null,
    'Website': website||null,
    'Username':username||null,
    'Password':password||null,
    'Comments':comments||null
  };
  var url=pwdEditId?WORKER_URL+'/passwords/'+pwdEditId:WORKER_URL+'/passwords';
  var method=pwdEditId?'PATCH':'POST';
  setSave(true,'pwd-save-ind','pwd-save-txt');
  try{
    var res=await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    if(!res.ok)throw new Error('HTTP '+res.status);
    var data=await res.json();
    if(pwdEditId){
      var idx=pwdRecords.findIndex(function(r){return r.id===pwdEditId;});
      if(idx!==-1)pwdRecords[idx]=data;
    }else{
      pwdRecords.push(data);
      pwdRecords.sort(function(a,b){return(a.fields['Entity']||'').localeCompare(b.fields['Entity']||'');});
    }
    closePwdModal();renderPasswords();
    setSave(false,'pwd-save-ind','pwd-save-txt');
    toast(pwdEditId?'Updated':'Saved','ok');
  }catch(err){setSave(false,'pwd-save-ind','pwd-save-txt');toast('Save failed: '+err.message,'err');}
}

async function deletePassword(id){
  if(!confirm('Delete this password record?'))return;
  try{
    var res=await fetch(WORKER_URL+'/passwords/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok)throw new Error('HTTP '+res.status);
    pwdRecords=pwdRecords.filter(function(r){return r.id!==id;});
    renderPasswords();toast('Deleted','ok');
  }catch(err){toast('Delete failed: '+err.message,'err');}
}


// ── EMPLOYEE LEAVE MODULE ─────────────────────────────────────────
var elRecords = [], elTickets = [], elHolidays = [], elEntitlements = [], elLoaded = false;
var leaveRequests = [], lrFilter = 'pending', lrRejectId = null, lrEditId = null;
var elCurrentEmpId = null, elCurrentEditId = null, elHolEditId = null, elActiveTab = 'all';
var elHolYear = new Date().getFullYear();
var elPeriodOffset = 0;  // 0 = current period, -1 = previous

function showEmployeeLeave() {
  if(!canAccess('employee-leave')){ toast('Access restricted','err'); return; }
  elLoaded = false;
  ['login-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen',
   'company-docs-screen','home-screen','petty-cash-screen','diag-screen',
   'passwords-screen','employees-leave-screen','leave-requests-screen','admin-screen','knowledge-screen','experiences-screen','projects-screen','proj-detail-screen'
  ].forEach(function(id){ var el=document.getElementById(id); if(el) el.style.display='none'; });
  document.getElementById('employees-leave-screen').style.display='flex';
  sessionStorage.setItem('mbb_screen','employee-leave');
  if(!elLoaded) loadLeaveData();
}

// ── LEAVE REQUESTS ──────────────────────────────────────────────────────────────

function showLeaveRequests() {
  if(!canAccess('leave-requests')){ toast('Access restricted','err'); return; }
  ['login-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen',
   'company-docs-screen','home-screen','petty-cash-screen','diag-screen',
   'passwords-screen','employees-leave-screen','leave-requests-screen','admin-screen','knowledge-screen','experiences-screen','projects-screen','proj-detail-screen'
  ].forEach(function(id){ var el=document.getElementById(id); if(el) el.style.display='none'; });
  document.getElementById('leave-requests-screen').style.display='flex';
  sessionStorage.setItem('mbb_screen','leave-requests');
  loadLeaveRequests();
}

async function loadLeaveRequests() {
  var body = document.getElementById('lr-body');
  if(body) body.innerHTML = '<div style="padding:32px;text-align:center;color:var(--txt3)">Loading…</div>';
  try {
    // Ensure employee records are available (non-admins never load the Employees screen)
    if(!empRecords.length) {
      var eRes = await fetch(WORKER_URL+'/employees?pageSize=100', {headers:getHeaders()});
      if(eRes.ok){ var eData=await eRes.json(); empRecords=eData.records||[]; }
    }
    // Ensure bank holidays are loaded for working-day calculation
    if(!elHolidays.length) {
      var hRes = await fetch(WORKER_URL+'/bank-holidays?pageSize=100', {headers:getHeaders()});
      if(hRes.ok){ var hData=await hRes.json(); elHolidays=hData.records||[]; }
    }
    var res = await fetch(WORKER_URL+'/leave-requests?pageSize=100&sort[0][field]=Submission_Date&sort[0][direction]=desc', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    leaveRequests = data.records||[];
    while(data.offset){
      var r2 = await fetch(WORKER_URL+'/leave-requests?pageSize=100&offset='+data.offset, {headers:getHeaders()});
      data = await r2.json();
      leaveRequests = leaveRequests.concat(data.records||[]);
    }
    renderLeaveRequests();
    updateLRBadge();
  } catch(err) {
    if(body) body.innerHTML = '<div style="padding:32px;text-align:center;color:var(--red)">Error: '+e(err.message)+'</div>';
  }
}

function updateLRBadge() {
  var badge = document.getElementById('lr-pending-badge');
  var isAdmin = userRole === 'admin';
  var myEmpId = null;
  if(!isAdmin) {
    var meRec = empRecords.find(function(e2){
      return (e2.fields['Username']||'').toLowerCase() === (currentUser.username||'').toLowerCase();
    });
    myEmpId = meRec ? meRec.id : null;
  }
  var n = leaveRequests.filter(function(r){
    if(!isAdmin && elEmpId(r.fields['Employee']) !== myEmpId) return false;
    return (r.fields['Status']||'Pending')==='Pending';
  }).length;
  if(badge){ badge.textContent=n; badge.style.display=n>0?'':'none'; }
}

function setLRFilter(f) {
  lrFilter = f;
  ['all','pending','approved','rejected'].forEach(function(t){
    var el=document.getElementById('lr-tab-'+t);
    if(el) el.className='el-tab'+(t===f?' el-tab-active':'');
  });
  renderLeaveRequests();
}

function getEmpNameById(id) {
  if(!id) return '—';
  var emp = empRecords.find(function(emp2){ return emp2.id===id; });
  return emp ? (emp.fields['Employee Name']||emp.fields['Name']||id) : id;
}

function renderLeaveRequests() {
  var body = document.getElementById('lr-body');
  if(!body) return;
  var isAdmin = userRole === 'admin';
  var myEmpId = null;
  if(!isAdmin) {
    var meRec = empRecords.find(function(e2){
      return (e2.fields['Username']||'').toLowerCase() === (currentUser.username||'').toLowerCase();
    });
    myEmpId = meRec ? meRec.id : null;
  }
  var filtered = leaveRequests.filter(function(r){
    if(!isAdmin) {
      if(elEmpId(r.fields['Employee']) !== myEmpId) return false;
    }
    if(lrFilter==='all') return true;
    return (r.fields['Status']||'Pending').toLowerCase()===lrFilter;
  });
  if(!filtered.length){
    body.innerHTML='<div style="padding:32px;text-align:center;color:var(--txt3)">No '+lrFilter+' requests</div>';
    return;
  }
  var hdrSt='display:grid;grid-template-columns:200px 110px 1fr 50px 90px auto;align-items:center;gap:12px;padding:7px 16px;border-bottom:1px solid var(--bdr);background:var(--bg2)';
  var rowSt='display:grid;grid-template-columns:200px 110px 1fr 50px 90px auto;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--bdr)';
  var lbl=function(t){ return '<span style="font-size:11px;font-weight:600;color:var(--txt3);text-transform:uppercase;letter-spacing:.5px">'+t+'</span>'; };
  var html='<div style="'+hdrSt+'">'+lbl('Employee')+lbl('Type')+lbl('Dates')+
    '<span style="font-size:11px;font-weight:600;color:var(--txt3);text-transform:uppercase;letter-spacing:.5px;text-align:center">Days</span>'+
    lbl('Status')+'<span></span></div>';
  filtered.forEach(function(r){
    var f=r.fields;
    var status=f['Status']||'Pending';
    var sc=status==='Approved'?'var(--green)':status==='Rejected'?'var(--red)':'var(--amber)';
    var empName=getEmpNameById(elEmpId(f['Employee']));
    var d1=f['Date_Out']?elFmtDate(f['Date_Out']):'?';
    var d2=f['Date_In']&&f['Date_In']!==f['Date_Out']?' → '+elFmtDate(f['Date_In']):'';
    var sm='font-size:11px;padding:3px 8px';
    html+='<div style="'+rowSt+'">'+
      '<div><div style="font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+e(empName)+'</div>'+
        '<div style="font-size:11px;color:var(--txt3)">'+elFmtDate(f['Submission_Date'])+'</div></div>'+
      '<span style="font-size:13px;white-space:nowrap">'+e(f['Leave_Type']||'—')+'</span>'+
      '<span style="font-size:12px;white-space:nowrap">'+d1+d2+'</span>'+
      '<span style="font-size:14px;font-weight:700;font-family:monospace;text-align:center">'+e(String(f['Days']||'—'))+'</span>'+
      '<span style="font-size:12px;font-weight:600;color:'+sc+'">'+e(status)+'</span>'+
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:nowrap">'+
        (status==='Pending' && userRole==='admin'?
          '<button onclick="approveRequest(\''+r.id+'\')" class="btn-ghost" style="'+sm+';color:var(--green);border-color:var(--green-bdr)">✓ Approve</button>'+
          '<button onclick="openRejectModal(\''+r.id+'\')" class="btn-ghost" style="'+sm+';color:var(--red)">✗ Reject</button>':'')+
        '<button onclick="printLeaveRequest(\''+r.id+'\')" class="btn-ghost" style="'+sm+'">Print</button>'+
        (userRole==='admin'?
          '<button onclick="openEditLeaveRequest(\''+r.id+'\')" class="btn-ghost" style="'+sm+'">Edit</button>'+
          '<button onclick="deleteLeaveRequest(\''+r.id+'\')" class="icon-btn" style="color:var(--red);font-size:13px" title="Delete">&#128465;</button>':'')+
      '</div></div>';
  });
  body.innerHTML=html;
}

async function approveRequest(id) {
  var req=leaveRequests.find(function(r){ return r.id===id; });
  if(!req) return;
  var f=req.fields;
  try {
    // Create the leave record
    var leaveFields={Employee:[elEmpId(f['Employee'])],Type:f['Leave_Type'],
      Start_Date:f['Date_Out'],End_Date:f['Date_In'],Days:f['Days']};
    if(f['Detail']) leaveFields.Notes=f['Detail'];
    var lRes=await fetch(WORKER_URL+'/leave-records',{method:'POST',headers:getHeaders(),
      body:JSON.stringify({fields:leaveFields})});
    if(!lRes.ok) throw new Error('Failed to create leave record: HTTP '+lRes.status);
    var lData=await lRes.json();
    if(lData.id) elRecords.push(lData);
    // Update request status
    var today=new Date().toISOString().split('T')[0];
    var pRes=await fetch(WORKER_URL+'/leave-requests/'+id,{method:'PATCH',headers:getHeaders(),
      body:JSON.stringify({fields:{Status:'Approved',Approved_By:userName,Approval_Date:today}})});
    if(!pRes.ok) throw new Error('Failed to update request: HTTP '+pRes.status);
    var pData=await pRes.json();
    leaveRequests=leaveRequests.map(function(r){ return r.id===id?pData:r; });
    toast('Approved — leave record created','ok');
    renderLeaveRequests(); updateLRBadge();
  } catch(err){ toast('Error: '+err.message,'err'); }
}

function openRejectModal(id) {
  lrRejectId=id;
  document.getElementById('lr-reject-notes').value='';
  document.getElementById('lr-reject-modal').style.display='flex';
}

async function rejectRequest() {
  if(!lrRejectId) return;
  var notes=document.getElementById('lr-reject-notes').value.trim();
  try {
    var res=await fetch(WORKER_URL+'/leave-requests/'+lrRejectId,{method:'PATCH',headers:getHeaders(),
      body:JSON.stringify({fields:{Status:'Rejected',Rejection_Notes:notes,Rejected_By:userName,Rejection_Date:new Date().toISOString().split('T')[0]}})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data=await res.json();
    leaveRequests=leaveRequests.map(function(r){ return r.id===lrRejectId?data:r; });
    document.getElementById('lr-reject-modal').style.display='none';
    toast('Request rejected','ok');
    renderLeaveRequests(); updateLRBadge();
  } catch(err){ toast('Error: '+err.message,'err'); }
}

async function openLeaveRequestForm(empId) {
  var isAdmin = userRole === 'admin';
  var empSel  = document.getElementById('lr-form-employee');
  var empRow  = document.getElementById('lr-form-employee-row');

  // Ensure employees are loaded
  if(!empRecords.length) {
    try {
      var eRes = await fetch(WORKER_URL+'/employees?pageSize=100', {headers:getHeaders()});
      if(eRes.ok){ var eData=await eRes.json(); empRecords=eData.records||[]; }
    } catch(err){ toast('Could not load employee list','err'); return; }
  }

  // For non-admins, auto-detect employee from Username field
  if(!isAdmin) {
    var matched = empRecords.find(function(e2){
      return (e2.fields['Username']||'').toLowerCase() === (currentUser.username||'').toLowerCase();
    });
    if(matched) {
      empId = matched.id;
    } else {
      toast('Your account is not linked to an employee record — ask an admin to set your Username field.','err');
      return;
    }
  }

  // Show/hide employee row based on role
  if(empRow) empRow.style.display = isAdmin ? '' : 'none';

  if(empSel){
    if(isAdmin){
      var active=empRecords.filter(function(e2){ return e2.fields['Active']!==false && e2.fields['Track_Leave']!==false; });
      empSel.innerHTML='<option value="">— Select Employee —</option>'+
        active.map(function(e2){
          var n=e2.fields['Employee Name']||e2.fields['Name']||'Unknown';
          return '<option value="'+e2.id+'"'+(e2.id===empId?' selected':'')+'>'+n+'</option>';
        }).join('');
    } else {
      // Store the resolved empId in the hidden select
      empSel.innerHTML='<option value="'+empId+'" selected></option>';
    }
  }

  document.getElementById('lr-form-submitted').value=new Date().toISOString().split('T')[0];
  document.getElementById('lr-form-type').value='Annual';
  document.getElementById('lr-form-date-out').value='';
  document.getElementById('lr-form-date-in').value='';
  document.getElementById('lr-form-detail').value='';
  document.getElementById('lr-form-coverage').value='';
  var prev=document.getElementById('lr-days-preview'); if(prev) prev.style.display='none';
  lrEditId=null;
  var btn=document.getElementById('lr-form-submit-btn'); if(btn){btn.disabled=false;btn.textContent='Submit Request';}
  document.getElementById('lr-form-modal').style.display='flex';
}

function lrUpdateDays() {
  var dateOut = document.getElementById('lr-form-date-out').value;
  var dateIn  = document.getElementById('lr-form-date-in').value;
  var prev    = document.getElementById('lr-days-preview');
  if(!prev) return;
  if(!dateOut || !dateIn) { prev.style.display='none'; return; }
  if(new Date(dateIn) < new Date(dateOut)) {
    prev.style.display=''; prev.textContent='Date In must be on or after Date Out.'; prev.style.color='var(--red)'; return;
  }
  var days = elWorkingDays(dateOut, dateIn).length;
  prev.style.display='';
  prev.style.color='var(--txt3)';
  prev.textContent = days + ' working day'+(days!==1?'s':'')+' (weekends & bank holidays excluded)';
}

async function saveLeaveRequest() {
  var btn=document.getElementById('lr-form-submit-btn');
  if(btn && btn.disabled) return;
  var empId=document.getElementById('lr-form-employee').value;
  var type=document.getElementById('lr-form-type').value;
  var dateOut=document.getElementById('lr-form-date-out').value;
  var dateIn=document.getElementById('lr-form-date-in').value||dateOut;
  var detail=document.getElementById('lr-form-detail').value.trim();
  var coverage=document.getElementById('lr-form-coverage').value.trim();
  var subDate=document.getElementById('lr-form-submitted').value;
  if(!empId||!type||!dateOut){ toast('Fill in all required fields','err'); return; }
  var days = elWorkingDays(dateOut, dateIn).length;
  if(!days){ toast('No working days in selected range — check dates and bank holidays','err'); return; }
  if(btn){ btn.disabled=true; btn.textContent='Saving…'; }
  var fields={Employee:[empId],Leave_Type:type,Date_Out:dateOut,Date_In:dateIn,
    Days:days,Submission_Date:subDate};
  if(detail)   fields.Detail=detail;
  if(coverage) fields.Coverage=coverage;
  try {
    if(lrEditId) {
      // EDIT mode — PATCH existing record, preserve status
      var res=await fetch(WORKER_URL+'/leave-requests/'+lrEditId,{method:'PATCH',headers:getHeaders(),
        body:JSON.stringify({fields:fields})});
      if(!res.ok) throw new Error('HTTP '+res.status);
      var data=await res.json();
      leaveRequests=leaveRequests.map(function(r){ return r.id===lrEditId?data:r; });
      document.getElementById('lr-form-modal').style.display='none';
      toast('Leave request updated','ok');
    } else {
      // ADD mode — POST new record
      fields.Status='Pending';
      var res=await fetch(WORKER_URL+'/leave-requests',{method:'POST',headers:getHeaders(),
        body:JSON.stringify({fields:fields})});
      if(!res.ok) throw new Error('HTTP '+res.status);
      var data=await res.json();
      if(data&&data.id) leaveRequests.unshift(data);
      document.getElementById('lr-form-modal').style.display='none';
      toast('Leave request submitted ('+days+' day'+(days!==1?'s':'')+')','ok');
    }
    renderLeaveRequests(); updateLRBadge();
  } catch(err){
    toast('Error: '+err.message,'err');
  } finally {
    if(btn){ btn.disabled=false; btn.textContent=lrEditId?'Save Changes':'Submit Request'; }
  }
}

function openEditLeaveRequest(id) {
  var req=leaveRequests.find(function(r){ return r.id===id; });
  if(!req) return;
  lrEditId=id;
  var f=req.fields;
  var empSel=document.getElementById('lr-form-employee');
  var empRow=document.getElementById('lr-form-employee-row');
  if(empSel){
    var empId=elEmpId(f['Employee']);
    var active=empRecords.filter(function(e2){ return e2.fields['Active']!==false; });
    empSel.innerHTML='<option value="">— Select Employee —</option>'+
      active.map(function(e2){
        var n=e2.fields['Employee Name']||e2.fields['Name']||'Unknown';
        return '<option value="'+e2.id+'"'+(e2.id===empId?' selected':'')+'>'+n+'</option>';
      }).join('');
    if(empRow) empRow.style.display='';
  }
  var typeEl=document.getElementById('lr-form-type');
  if(typeEl) typeEl.value=f['Leave_Type']||'Annual';
  var doEl=document.getElementById('lr-form-date-out');
  if(doEl) doEl.value=f['Date_Out']||'';
  var diEl=document.getElementById('lr-form-date-in');
  if(diEl) diEl.value=f['Date_In']||'';
  var detEl=document.getElementById('lr-form-detail');
  if(detEl) detEl.value=f['Detail']||'';
  var covEl=document.getElementById('lr-form-coverage');
  if(covEl) covEl.value=f['Coverage']||'';
  var subEl=document.getElementById('lr-form-submitted');
  if(subEl) subEl.value=f['Submission_Date']||'';
  var btn=document.getElementById('lr-form-submit-btn');
  if(btn){ btn.disabled=false; btn.textContent='Save Changes'; }
  document.getElementById('lr-form-modal').style.display='flex';
}

async function deleteLeaveRequest(id) {
  var ok=await appConfirm({icon:'🗑️',title:'Delete Leave Request',body:'Permanently remove this leave request?',confirmLabel:'Delete',confirmStyle:'background:#c0392b;color:#fff;border:none'});
  if(!ok) return;
  try {
    var res=await fetch(WORKER_URL+'/leave-requests/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    leaveRequests=leaveRequests.filter(function(r){ return r.id!==id; });
    toast('Deleted','ok');
    renderLeaveRequests(); updateLRBadge();
  } catch(err){ toast('Delete failed: '+err.message,'err'); }
}

function printLeaveRequest(id) {
  var req=leaveRequests.find(function(r){ return r.id===id; });
  if(!req) return;
  if(!window.jspdf){ toast('PDF library not loaded — try refreshing','err'); return; }
  var f=req.fields;
  var empName=getEmpNameById(elEmpId(f['Employee']));
  var emp=empRecords.find(function(e2){ return e2.id===elEmpId(f['Employee']); });
  var position=emp?(emp.fields['Position']||emp.fields['Job Title']||''):'';
  var leaveType=f['Leave_Type']||'';

  var LOGO='data:image/jpeg;base64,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';

  var jsPDF = window.jspdf.jsPDF;
  var doc = new jsPDF({orientation:'portrait', unit:'mm', format:'a4'});
  var pw=210, ph=297, ml=18, mr=18, mt=14, cw=pw-ml-mr;
  var y=mt;

  // Logo
  try { doc.addImage(LOGO,'JPEG',ml,y,30,20); } catch(_){}

  // Title block
  doc.setFont('helvetica','bold');
  doc.setFontSize(15);
  doc.setTextColor(0,0,0);
  doc.text('LEAVE REQUEST FORM', pw/2, y+8, {align:'center'});
  doc.setFont('helvetica','normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100,100,100);
  doc.text('mBELLAb P.S.   ·   mBB-FM-32   ·   HR', pw/2, y+14, {align:'center'});
  doc.setTextColor(0,0,0);
  y+=22;

  // Divider
  doc.setDrawColor(160,160,160);
  doc.setLineWidth(0.3);
  doc.line(ml, y, pw-mr, y);
  y+=4;

  // Policy text
  doc.setFont('helvetica','normal');
  doc.setFontSize(7.3);
  doc.setTextColor(80,80,80);
  var policy='In line with the policies of mBELLAb relating to annual leave and other absences, please submit this form to the Administrative Assistant and/or your supervisor for authorization and approval. Please be reminded that application for any leave should be requested in accordance with the requirements in the applicable policy of mBELLAb, other than in cases of emergency (proof of which may be required in management\'s discretion). No plans (travel or otherwise) should be made without first obtaining the authorization for leave; any expenses incurred prior to authorization shall be for the account of the employee. All leave and absences are subject to terms and conditions of your employment contract, applicable law, applicable mBELLAb policy and management\'s discretion.';
  var pLines=doc.splitTextToSize(policy, cw);
  doc.text(pLines, ml, y);
  y+=pLines.length*3.1+4;
  doc.setTextColor(0,0,0);

  // Helper: draw a labelled table cell
  function cell(label, value, cx, cellW, cy, cellH) {
    doc.setDrawColor(160,160,160);
    doc.setLineWidth(0.25);
    doc.rect(cx, cy, cellW, cellH);
    doc.setFont('helvetica','bold');
    doc.setFontSize(6.5);
    doc.setTextColor(110,110,110);
    doc.text(label.toUpperCase(), cx+2, cy+3.5);
    doc.setFont('helvetica','normal');
    doc.setFontSize(9.5);
    doc.setTextColor(0,0,0);
    var val = doc.splitTextToSize(String(value||''), cellW-4);
    doc.text(val[0]||'', cx+2, cy+cellH-2.5);
  }

  var rh=10;
  // Company row
  cell('Company', 'mBELLAb P.S.', ml, cw, y, rh);
  y+=rh;
  // Employee Name | Position
  cell('Employee Name', empName, ml, cw*0.6, y, rh);
  cell('Position', position, ml+cw*0.6, cw*0.4, y, rh);
  y+=rh;
  // Submission Date | Coverage
  cell('Submission Date', elFmtDate(f['Submission_Date']), ml, cw*0.38, y, rh);
  cell('Coverage Required in Absence', f['Coverage']||'', ml+cw*0.38, cw*0.62, y, rh);
  y+=rh+4;

  // Leave type table
  var c1=ml, c1w=72, c2=ml+c1w, c2w=50, c3=ml+c1w+c2w, c3w=20, c4=ml+c1w+c2w+c3w, c4w=20;
  var c5=ml+c1w+c2w+c3w+c4w, c5w=cw-c1w-c2w-c3w-c4w;

  // Header row
  var hh=7;
  doc.setFillColor(220,220,220);
  doc.rect(ml, y, cw, hh, 'FD');
  doc.setDrawColor(160,160,160);
  [c2,c3,c4,c5].forEach(function(cx){doc.line(cx,y,cx,y+hh);});
  doc.setFont('helvetica','bold');
  doc.setFontSize(7.5);
  doc.setTextColor(30,30,30);
  doc.text('(Please select the appropriate reason for leave)', c1+2, y+4.7);
  doc.text('Date Out', c3+1.5, y+4.7);
  doc.text('Date In', c4+1.5, y+4.7);
  doc.text('Days', c5+1.5, y+4.7);
  y+=hh;

  var ltRows=[
    {label:'Annual Leave', sub:'(Provide Detail)', types:['Annual']},
    {label:'Sick & Compassionate Leave', sub:'(Provide Detail)', types:['Sick']},
    {label:'Personal & Unpaid Leave', sub:'(Please Specify)', types:['Unpaid']},
    {label:'Maternity / Paternity / Adoption Leave', sub:'(Provide Detail)', types:['Maternity']},
    {label:'Other', sub:'(Provide Detail)', types:[]},
  ];
  var ltH=10;
  ltRows.forEach(function(lt, idx){
    var isSel=lt.types.indexOf(leaveType)!==-1||
      (idx===4&&['Annual','Sick','Unpaid','Maternity'].indexOf(leaveType)===-1);
    if(isSel){doc.setFillColor(255,248,230); doc.rect(ml,y,cw,ltH,'F');}
    doc.setDrawColor(160,160,160);
    doc.setLineWidth(0.25);
    doc.rect(ml,y,cw,ltH);
    [c2,c3,c4,c5].forEach(function(cx){doc.line(cx,y,cx,y+ltH);});
    // Checkbox
    var cbx=c1+2.5, cby=y+2.8, cbs=4.2;
    doc.setDrawColor(isSel?30:160); doc.setLineWidth(isSel?0.5:0.25);
    doc.rect(cbx,cby,cbs,cbs);
    if(isSel){
      doc.setDrawColor(0,130,0); doc.setLineWidth(0.9);
      doc.line(cbx+0.7,cby+cbs/2, cbx+cbs/2-0.2, cby+cbs-0.9);
      doc.line(cbx+cbs/2-0.2,cby+cbs-0.9, cbx+cbs+0.3,cby+0.7);
    }
    doc.setLineWidth(0.25);
    // Label
    doc.setFont('helvetica', isSel?'bold':'normal');
    doc.setFontSize(8);
    doc.setTextColor(isSel?0:70);
    doc.text(lt.label, cbx+cbs+2, y+5.2);
    doc.setFont('helvetica','normal');
    doc.setFontSize(6.3);
    doc.setTextColor(130);
    doc.text(lt.sub, cbx+cbs+2, y+8.5);
    // Fill selected row data
    if(isSel){
      doc.setTextColor(0); doc.setFontSize(8); doc.setFont('helvetica','normal');
      var det=doc.splitTextToSize(f['Detail']||'', c2w-4);
      doc.text(det[0]||'', c2+2, y+5.2);
      doc.text(elFmtDate(f['Date_Out'])||'', c3+1.5, y+5.2);
      doc.text(elFmtDate(f['Date_In'])||'', c4+1.5, y+5.2);
      doc.setFont('helvetica','bold');
      doc.text(String(f['Days']||''), c5+1.5, y+5.2);
    }
    doc.setTextColor(0);
    y+=ltH;
  });

  y+=5;

  // Approval / decision section
  var status = f['Status']||'Pending';
  // Status banner
  var bannerCol = status==='Approved'?[0,140,0]:status==='Rejected'?[180,0,0]:[160,120,0];
  doc.setFillColor(bannerCol[0], bannerCol[1], bannerCol[2]);
  doc.rect(ml, y, cw, 7, 'F');
  doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(255,255,255);
  var bannerLabel = status==='Approved'?'APPROVED':status==='Rejected'?'REJECTED':'PENDING APPROVAL';
  doc.text(bannerLabel, pw/2, y+4.8, {align:'center'});
  doc.setTextColor(0);
  y+=7;

  if(status==='Approved'){
    cell('Approved by', f['Approved_By']||'', ml, cw*0.55, y, rh+2);
    cell('Approval Date', elFmtDate(f['Approval_Date'])||'', ml+cw*0.55, cw*0.45, y, rh+2);
    y+=rh+2;
  } else if(status==='Rejected'){
    cell('Rejected by', f['Rejected_By']||'', ml, cw*0.55, y, rh+2);
    cell('Rejection Date', elFmtDate(f['Rejection_Date'])||'', ml+cw*0.55, cw*0.45, y, rh+2);
    y+=rh+2;
    cell('Rejection Notes', f['Rejection_Notes']||'', ml, cw, y, rh+2);
    y+=rh+2;
  } else {
    // Pending: blank signature lines for physical signing
    cell('Approved by', '', ml, cw*0.55, y, rh+6);
    cell('Date', '', ml+cw*0.55, cw*0.45, y, rh+6);
    y+=rh+6;
  }

  // Footer
  doc.setFont('helvetica','normal'); doc.setFontSize(7); doc.setTextColor(150,150,150);
  doc.text('mBB-FM-32  ·  HR Leave Request Form  ·  mBELLAb P.S.', pw/2, ph-8, {align:'center'});

  // Download
  var safeName=(empName||'').replace(/[^a-zA-Z0-9 ]/g,'').replace(/\s+/g,'_');
  var subDate=(f['Submission_Date']||'').replace(/-/g,'');
  doc.save('mBB-FM-32_'+safeName+'_'+subDate+'.pdf');
}

async function elFetchAll(path) {
  var recs = [], offset = null;
  do {
    var u = WORKER_URL + path + '?pageSize=100' + (offset ? '&offset=' + encodeURIComponent(offset) : '');
    var d = await fetch(u, {headers:getHeaders()}).then(function(r){ return r.json(); });
    recs = recs.concat(d.records || []);
    offset = d.offset || null;
  } while(offset);
  return recs;
}

async function loadLeaveData() {
  try {
    // Fetch all pages for records that can grow beyond 100
    var [lRecs, tRecs, hRecs, eRecs, entRecs] = await Promise.all([
      elFetchAll('/leave-records'),
      elFetchAll('/annual-tickets'),
      elFetchAll('/bank-holidays'),
      elFetchAll('/employees'),
      elFetchAll('/annual-entitlements'),
    ]);
    elRecords      = lRecs;
    elTickets      = tRecs;
    elHolidays     = hRecs;
    elEntitlements = entRecs;
    if(eRecs.length) empRecords = eRecs;
    elLoaded = true;
    renderHolidaysBar();
    renderLeaveTable();

  } catch(err) { toast('Failed to load leave data: '+err.message,'err'); }
}

function elFmtDate(d) {
  if(!d) return '—';
  var dt = new Date(d);
  return dt.getDate().toString().padStart(2,'0')+' '+
    ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][dt.getMonth()]+
    ' '+dt.getFullYear();
}

function elFmtPeriod(from, to) {
  var mn = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function fd(d){ return String(d.getDate()).padStart(2,'0')+' '+mn[d.getMonth()]+' '+d.getFullYear(); }
  return fd(from)+' – '+fd(to);
}

function getAnnualPeriod(startDateStr, offset) {
  if(!startDateStr) return null;
  var s = new Date(startDateStr);
  if(isNaN(s)) return null;
  var today = new Date(); today.setHours(0,0,0,0);
  var yr = today.getFullYear();
  var anniv = new Date(yr, s.getMonth(), s.getDate());
  if(today < anniv) anniv = new Date(yr-1, s.getMonth(), s.getDate());
  // Apply offset: 0 = current period, -1 = previous, etc.
  if(offset) anniv = new Date(anniv.getFullYear()+(offset||0), anniv.getMonth(), anniv.getDate());
  var end = new Date(anniv); end.setFullYear(end.getFullYear()+1); end.setDate(end.getDate()-1);
  return { from: anniv, to: end };
}

function elChangePeriod(offset) {
  elPeriodOffset = offset;
  var ents = getEmpEntitlements(elCurrentEmpId);
  renderPeriodNav(ents);
  renderTabContent(elActiveTab);
}

function renderPeriodNav(ents) {
  var nav = document.getElementById('el-period-nav');
  if(!nav) return;
  if(!ents || !ents.length) {
    nav.innerHTML = '<div style="background:var(--amber-bg);border:1px solid var(--amber-bdr);border-radius:6px;padding:10px 14px;font-size:13px;color:var(--amber)">'
      +'No annual entitlement periods set up yet. Click <strong>&#9998; Entitlement</strong> above to add one.</div>';
    return;
  }
  var entRec  = ents[elPeriodOffset] || ents[0];
  var period  = entPeriod(entRec);
  var canPrev = elPeriodOffset < ents.length - 1;
  var canNext = elPeriodOffset > 0;
  var today   = new Date(); today.setHours(0,0,0,0);
  var isActive = period && today >= period.from && today <= period.to;
  var btnSt = 'background:none;border:none;font-size:16px;padding:0 6px;';
  nav.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;'
    +'background:var(--bg2);border:1px solid var(--bdr2);border-radius:6px;padding:8px 12px">'
    +'<button onclick="elChangePeriod('+(elPeriodOffset+1)+')" style="'+btnSt+'cursor:'+(canPrev?'pointer':'default')+';color:'+(canPrev?'var(--txt)':'var(--bdr2)')+'" '+(canPrev?'':'disabled')+'>&#8592;</button>'
    +'<div style="text-align:center">'
      +'<div style="font-size:13px;font-weight:700;color:var(--txt)">'+(period?elFmtPeriodLabel(period.from,period.to):'—')+'</div>'
      +'<div style="font-size:10px;color:'+(isActive?'var(--green)':'var(--txt3)')+';margin-top:1px">'+(isActive?'Current period':'Past period')+'</div>'
    +'</div>'
    +'<button onclick="elChangePeriod('+(elPeriodOffset-1)+')" style="'+btnSt+'cursor:'+(canNext?'pointer':'default')+';color:'+(canNext?'var(--txt)':'var(--bdr2)')+'" '+(canNext?'':'disabled')+'>&#8594;</button>'
    +'</div>';
}

function elFmtPeriodLabel(from, to) {
  var MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return MONTHS[from.getMonth()]+' '+from.getFullYear()+' – '+MONTHS[to.getMonth()]+' '+to.getFullYear();
}


// Extract employee record ID from a linked-record field value
// Handles: ["recXXX"], [{id:"recXXX",...}], "recXXX"
function elEmpId(fieldVal) {
  if(!fieldVal) return null;
  if(Array.isArray(fieldVal)) {
    var first = fieldVal[0];
    if(!first) return null;
    return (typeof first === 'object') ? (first.id || null) : String(first);
  }
  return String(fieldVal);
}
function getEmpEntitlements(empId) {
  return elEntitlements
    .filter(function(r){ return elEmpId(r.fields['Employee'])===empId; })
    .sort(function(a,b){ return new Date(b.fields['Period_Start'])-new Date(a.fields['Period_Start']); });
}
function getActiveEntitlement(empId) {
  var today=new Date(); today.setHours(0,0,0,0);
  return getEmpEntitlements(empId).find(function(r){
    var s=r.fields['Period_Start'], en=r.fields['Period_End'];
    if(!s||!en) return false;
    var from=new Date(s+'T00:00:00'), to=new Date(en+'T00:00:00');
    return today>=from && today<=to;
  })||null;
}
function entPeriod(r) {
  if(!r) return null;
  return {from:new Date(r.fields['Period_Start']+'T00:00:00'), to:new Date(r.fields['Period_End']+'T00:00:00')};
}

function elLeaveUsed(empId, type, from, to) {
  var total = 0;
  elRecords.forEach(function(r){
    if(elEmpId(r.fields['Employee']) !== empId) return;
    if(r.fields['Type'] !== type) return;
    var startStr = r.fields['Start_Date'] || r.fields['Date'];
    if(!startStr) return;
    var startDt = new Date(startStr); startDt.setHours(0,0,0,0);
    var endStr  = r.fields['End_Date'];
    var endDt   = endStr ? new Date(endStr) : startDt; endDt.setHours(0,0,0,0);
    // Include if leave overlaps the period (end >= from AND start <= to)
    if(from && endDt < from) return;
    if(to   && startDt > to) return;
    total += parseFloat(r.fields['Days']) || 0;
  });
  return total;
}

function getCurrentTicket(empId) {
  var period = getAnnualPeriod((empRecords.find(function(e){ return e.id===empId; })||{fields:{}}).fields['Start Date']);
  if(!period) return null;
  var label = elFmtPeriod(period.from, period.to);
  return elTickets.find(function(t){
    return elEmpId(t.fields['Employee'])===empId && t.fields['Period']===label;
  }) || null;
}

function setHolYear(delta) {
  elHolYear += delta;
  renderHolidaysBar();
}

function renderHolidaysBar() {
  var list = document.getElementById('el-holidays-list');
  var nav  = document.getElementById('el-hol-year-nav');
  if(!list) return;

  var btnSt = 'background:none;border:none;cursor:pointer;color:var(--txt3);font-size:16px;padding:0 4px;line-height:1';
  if(nav) nav.innerHTML =
    '<button onclick="setHolYear(-1)" style="'+btnSt+'">‹</button>'+
    '<span style="font-size:13px;font-weight:600;color:var(--txt);min-width:36px;text-align:center;display:inline-block">'+elHolYear+'</span>'+
    '<button onclick="setHolYear(1)" style="'+btnSt+'">›</button>';

  var relevant = elHolidays.filter(function(h){
    var d = h.fields['Date'];
    return d && new Date(d).getFullYear() === elHolYear;
  }).sort(function(a,b){ return new Date(a.fields['Date'])-new Date(b.fields['Date']); });

  if(!relevant.length) {
    list.innerHTML='<span style="font-size:12px;color:var(--txt3)">No holidays for '+elHolYear+'</span>';
    return;
  }
  list.innerHTML = relevant.map(function(h){
    var confirmed = h.fields['Confirmed'];
    var col = confirmed ? 'var(--green)' : 'var(--amber)';
    var lbl = confirmed ? '' : ' ⏳';
    return '<span onclick="openEditHoliday(\''+h.id+'\')" style="font-size:12px;background:var(--bg);border:1px solid '+col+';border-radius:20px;padding:3px 10px;cursor:pointer;color:'+col+'">'+
      elFmtDate(h.fields['Date'])+' · '+e(h.fields['Name']||'')+lbl+'</span>';
  }).join('');
}

function renderLeaveTable() {
  var tbody = document.getElementById('el-tbody');
  var yrNow = new Date().getFullYear();
  var active = empRecords.filter(function(emp){
    return emp.fields['Active'] !== false && emp.fields['Track_Leave'] !== false;
  });
  if(!active.length) { tbody.innerHTML='<tr><td colspan="8" style="padding:20px;text-align:center;color:var(--txt3)">No employees found</td></tr>'; return; }

  tbody.innerHTML = active.map(function(emp, i){
    var f = emp.fields;
    var activeEnt  = getActiveEntitlement(emp.id);
    var period     = entPeriod(activeEnt);
    var annualEnt  = activeEnt ? (parseFloat(activeEnt.fields['Days'])||0) : 0;
    var sickEnt    = parseFloat(f['Sick Leave Days']) || 0;
    var annualUsed=0, sickUsed=0, wfhUsed=0, unpaidUsed=0;
    if(period) {
      annualUsed = elLeaveUsed(emp.id, 'Annual', period ? period.from : null, period ? period.to : null);
      sickUsed   = elLeaveUsed(emp.id, 'Sick', new Date(yrNow,0,1), new Date(yrNow,11,31));
      unpaidUsed = elLeaveUsed(emp.id, 'Unpaid', period ? period.from : new Date(yrNow,0,1), period ? period.to : new Date(yrNow,11,31));
      wfhUsed    = elLeaveUsed(emp.id, 'WFH',    new Date(yrNow,0,1), new Date(yrNow,11,31));
    }
    var annualRem = annualEnt - annualUsed;
    var sickRem   = sickEnt   - sickUsed;
    var ticket = getCurrentTicket(emp.id);
    var tickStatus = ticket ? (ticket.fields['Status']||'—') : '—';
    var tickCol = tickStatus==='Paid' ? 'var(--green)' : tickStatus==='Unpaid' ? 'var(--red)' : 'var(--txt3)';
    var periodStr = period ? elFmtPeriod(period.from, period.to) : '—';
    var annRemCol = annualRem < 3 ? 'var(--red)' : annualRem < 7 ? 'var(--amber)' : 'var(--green)';
    var sickRemCol = sickRem < 3 ? 'var(--amber)' : 'var(--txt)';
    var bg = i%2===0 ? '' : 'background:var(--bg2)';
    return '<tr style="border-bottom:1px solid var(--bdr);cursor:pointer;'+bg+'" ondblclick="openEmpDetail(\''+emp.id+'\')">' +
      '<td style="padding:10px 14px;font-weight:500">'+e(f['Name']||f['Employee Name']||'—')+'</td>'+
      '<td style="padding:10px 14px;font-size:12px;color:var(--txt3)">'+periodStr+'</td>'+
      '<td style="padding:10px 14px;text-align:center;font-family:monospace;font-weight:600">'+annualUsed.toFixed(1)+'</td>'+
      '<td style="padding:10px 14px;text-align:center;font-family:monospace;font-weight:700;color:'+annRemCol+'">'+annualRem.toFixed(1)+'</td>'+
      '<td style="padding:10px 14px;text-align:center;font-family:monospace;font-weight:600">'+sickUsed.toFixed(1)+'</td>'+
      '<td style="padding:10px 14px;text-align:center;font-family:monospace">'+wfhUsed.toFixed(1)+'</td>'+
      '<td style="padding:10px 14px;text-align:center;font-family:monospace;color:'+(unpaidUsed>0?'var(--red)':'var(--txt)')+'">'+unpaidUsed.toFixed(1)+'</td>'+
      '<td style="padding:10px 14px;text-align:center;font-size:12px;font-weight:600;color:'+tickCol+'">'+tickStatus+'</td>'+
      '<td style="padding:10px 14px"><button class="btn-ghost" onclick="openEmpDetail(\''+emp.id+'\')" style="font-size:12px">View</button></td>'+
    '</tr>';
  }).join('');
}

function openEmpDetail(empId) {
  elPeriodOffset = 0;

  var emp = empRecords.find(function(e){ return e.id===empId; });
  if(!emp) return;
  elCurrentEmpId = empId;
  var f = emp.fields;
  var startDate = f['Start Date'];
  var activeEnt = getActiveEntitlement(empId);
  var period    = entPeriod(activeEnt);
  document.getElementById('el-emp-name').textContent = f['Name']||f['Employee Name']||'Employee';
  document.getElementById('el-emp-meta').textContent =
    'Start date: '+elFmtDate(startDate) +
    (period ? ' · Current annual period: '+elFmtPeriod(period.from, period.to) : ' · No active annual period') +
    (activeEnt ? ' · Annual entitlement: '+activeEnt.fields['Days']+' days' : '') +
    ' · Sick entitlement: '+(f['Sick Leave Days']||'?')+' days';
  renderPeriodNav(getEmpEntitlements(empId));
  elShowTab('all');
  document.getElementById('el-emp-modal').style.display='flex';
}

function elShowTab(tab) {
  elActiveTab = tab;
  ['all','annual','sick','wfh','unpaid','ticket'].forEach(function(t){
    document.getElementById('el-tab-'+t).className = 'el-tab'+(t===tab?' el-tab-active':'');
    document.getElementById('el-tab-content-'+t).style.display = t===tab ? '' : 'none';
  });
  renderTabContent(tab);
}

function renderTabContent(tab) {
  if(!elCurrentEmpId) return;
  if(tab==='all'){
    var elAll=document.getElementById('el-tab-content-all');
    var allE=elRecords.filter(function(r){return elEmpId(r.fields['Employee'])===elCurrentEmpId;})
      .sort(function(a,b){return new Date(b.fields['Start_Date']||b.fields['Date'])-new Date(a.fields['Start_Date']||a.fields['Date']);});
    var tc={Annual:'var(--amber)',Sick:'var(--red)',Unpaid:'var(--red)',WFH:'var(--txt2)',Early:'var(--txt3)',Late:'var(--txt3)'};
    var rows=allE.map(function(r){var t=r.fields['Type']||'—';
      var sD=r.fields['Start_Date']||r.fields['Date'], eD=r.fields['End_Date'];
      var period=eD&&eD!==sD?elFmtDate(sD)+' → '+elFmtDate(eD):elFmtDate(sD);
      return '<tr style="border-bottom:1px solid var(--bdr)">'
        +'<td style="padding:6px 10px;font-size:12px;white-space:nowrap">'+period+'</td>'
        +'<td style="padding:6px 10px;font-weight:600;font-size:12px;white-space:nowrap;color:'+(tc[t]||'var(--txt)')+'">'+e(t)+'</td>'
        +'<td style="padding:6px 10px;text-align:center;font-family:monospace;font-size:12px">'+r.fields['Days']+'</td>'
        +'<td style="padding:6px 10px;text-align:right"><button onclick="openEditEntry(\''+r.id+'\')" style="background:none;border:1px solid var(--bdr2);border-radius:4px;padding:2px 8px;cursor:pointer;font-size:11px">Edit</button></td>'
      +'</tr>';}).join('');
    elAll.innerHTML='<div style="display:flex;justify-content:flex-end;margin-bottom:8px">'
      +'<button class="btn-pri" onclick="openAddEntry(\'Annual\')" style="font-size:12px">+ Add Entry</button></div>'
      +'<div style="border:1px solid var(--bdr2);border-radius:6px;overflow:hidden">'
      +'<div style="overflow-x:auto">'
      +(rows?'<table style="border-collapse:collapse;font-size:13px;display:inline-table;min-width:100%">'
        +'<thead><tr style="background:var(--bg2)">'
        +'<th style="padding:6px 10px;text-align:left;font-size:11px;color:var(--txt2)">Period</th>'
        +'<th style="padding:6px 10px;text-align:left;font-size:11px;color:var(--txt2);white-space:nowrap">Type</th>'
        +'<th style="padding:6px 10px;text-align:center;font-size:11px;color:var(--txt2)">Days</th>'
        +'<th></th>'
        +'</tr></thead><tbody>'+rows+'</tbody></table>'
      :'<div style="padding:16px;text-align:center;color:var(--txt3)">No leave entries yet</div>')
      +'</div>'
      +'</div>';
    return;
  }
  var emp = empRecords.find(function(e){ return e.id===elCurrentEmpId; });
  if(!emp) return;
  var f = emp.fields;
  var yrNow = new Date().getFullYear();
  var el = document.getElementById('el-tab-content-'+tab);

  if(tab === 'ticket') {
    renderTicketTab(emp);
    return;
  }

  var typeMap = {annual:'Annual', sick:'Sick', wfh:'WFH', unpaid:'Unpaid'};
  var leaveType = typeMap[tab];
  var ents   = getEmpEntitlements(elCurrentEmpId);
  var entRec = ents[elPeriodOffset] || ents[0] || null;
  var period = entRec ? entPeriod(entRec) : null;
  var ent = tab==='annual' ? (entRec ? (parseFloat(entRec.fields['Days'])||0) : 0)
          : tab==='sick'   ? (parseFloat(f['Sick Leave Days'])||0)
          : null;
  var used = period ? elLeaveUsed(elCurrentEmpId, leaveType, period.from, period.to) : 0;
  var entries = elRecords.filter(function(r){
    if(elEmpId(r.fields['Employee']) !== elCurrentEmpId) return false;
    if(r.fields['Type']!==leaveType) return false;
    var startStr = r.fields['Start_Date']||r.fields['Date']; if(!startStr) return false;
    var startDt  = new Date(startStr); startDt.setHours(0,0,0,0);
    var endStr   = r.fields['End_Date'];
    var endDt    = endStr ? new Date(endStr) : startDt; endDt.setHours(0,0,0,0);
    // Include if leave overlaps the period
    if(period && endDt   < period.from) return false;
    if(period && startDt > period.to)   return false;
    return true;
  }).sort(function(a,b){ return new Date(a.fields['Start_Date']||a.fields['Date'])-new Date(b.fields['Start_Date']||b.fields['Date']); });

  var summaryHtml = '';
  if(ent !== null) {
    var rem = ent - used;
    var remCol = rem<3?'var(--red)':rem<7?'var(--amber)':'var(--green)';
    summaryHtml = '<div style="display:flex;gap:12px;margin-bottom:14px">'+
      '<div class="kpi-card" style="flex:1;padding:10px 14px"><div class="kpi-label">ENTITLEMENT</div><div style="font-size:18px;font-weight:700;font-family:monospace">'+ent+' days</div></div>'+
      '<div class="kpi-card" style="flex:1;padding:10px 14px"><div class="kpi-label">USED</div><div style="font-size:18px;font-weight:700;font-family:monospace;color:var(--amber)">'+used.toFixed(1)+' days</div></div>'+
      '<div class="kpi-card" style="flex:1;padding:10px 14px"><div class="kpi-label">REMAINING</div><div style="font-size:18px;font-weight:700;font-family:monospace;color:'+remCol+'">'+rem.toFixed(1)+' days</div></div>'+
    '</div>';
  }

  // Bank holiday note for annual tab
  var bholNote = '';
  if(tab==='annual') {
    var bhInPeriod = elHolidays.filter(function(h){
      var d=h.fields['Date']; if(!d) return false;
      var dt=new Date(d); dt.setHours(0,0,0,0);
      return period && dt>=period.from && dt<=period.to;
    });
    if(bhInPeriod.length) {
      var confirmed = bhInPeriod.filter(function(h){ return h.fields['Confirmed']; });
      bholNote = '<div style="background:var(--amber-bg);border:1px solid var(--amber-bdr);border-radius:6px;padding:8px 12px;font-size:12px;margin-bottom:12px;color:var(--amber)">'+
        '&#127482;&#127462; '+confirmed.length+' confirmed bank holiday'+(confirmed.length!==1?'s':'')+
        (bhInPeriod.length>confirmed.length?' (+'+(bhInPeriod.length-confirmed.length)+' unconfirmed)':'')+
        ' fall within this period — these are excluded from working day counts.</div>';
    }
  }

  var listHtml = '';
  if(!entries.length) {
    listHtml = '<div style="padding:16px;text-align:center;color:var(--txt3);font-size:13px">No entries yet</div>';
  } else {
    listHtml = '<table style="border-collapse:collapse;font-size:13px;display:inline-table;min-width:100%">'+
      '<thead><tr style="background:var(--bg2)">'+
      '<th style="padding:6px 10px;text-align:left;font-size:11px;color:var(--txt2)">Period</th>'+
      '<th style="padding:6px 10px;text-align:center;font-size:11px;color:var(--txt2)">Days</th>'+
      '<th></th>'+
      '</tr></thead><tbody>'+
      entries.map(function(r){
        var sD=r.fields['Start_Date']||r.fields['Date'], eD=r.fields['End_Date'];
        var period=eD&&eD!==sD?elFmtDate(sD)+' → '+elFmtDate(eD):elFmtDate(sD);
        return '<tr style="border-bottom:1px solid var(--bdr)">'+
          '<td style="padding:6px 10px;font-size:12px;white-space:nowrap">'+period+'</td>'+
          '<td style="padding:6px 10px;text-align:center;font-family:monospace;font-weight:600;font-size:12px">'+r.fields['Days']+'</td>'+
          '<td style="padding:6px 10px;text-align:right"><button onclick="openEditEntry(\''+r.id+'\')" style="background:none;border:1px solid var(--bdr2);border-radius:4px;padding:2px 8px;cursor:pointer;font-size:11px">Edit</button></td>'+
        '</tr>';
      }).join('')+
      '</tbody></table>';
  }

  el.innerHTML = summaryHtml + bholNote +
    '<div style="display:flex;justify-content:flex-end;margin-bottom:8px">'+
    '<button class="btn-pri" onclick="openAddEntry(\''+leaveType+'\')" style="font-size:12px">+ Add Entry</button></div>'+
    '<div style="border:1px solid var(--bdr2);border-radius:6px;overflow:hidden"><div style="overflow-x:auto">'+listHtml+'</div></div>';
}

function renderTicketTab(emp) {
  var el = document.getElementById('el-tab-content-ticket');
  var ents = getEmpEntitlements(emp.id);
  var entRec = ents[elPeriodOffset] || ents[0] || null;
  var period = entRec ? entPeriod(entRec) : null;
  var periodLabel = period ? elFmtPeriod(period.from, period.to) : null;

  // Get all tickets for this employee sorted by period
  var empTickets = elTickets.filter(function(t){
    var emp2 = t.fields['Employee'];
    return emp2 && emp2[0]===elCurrentEmpId;
  });

  var currentTicket = empTickets.find(function(t){ return t.fields['Period']===periodLabel; });
  var currentStatus = currentTicket ? (currentTicket.fields['Status']||'Unpaid') : 'Unpaid';
  var statusCol = currentStatus==='Paid' ? 'var(--green)' : 'var(--red)';

  var pastTickets = empTickets.filter(function(t){ return t.fields['Period']!==periodLabel; });

  el.innerHTML =
    '<div style="margin-bottom:20px">' +
      '<div style="font-size:12px;color:var(--txt3);margin-bottom:6px;text-transform:uppercase;letter-spacing:.6px;font-family:monospace">Current Period: '+e(periodLabel||'Unknown')+'</div>'+
      '<div style="display:flex;align-items:center;gap:12px;padding:14px;background:var(--bg2);border:1px solid var(--bdr2);border-radius:var(--r)">'+
        '<span style="font-size:22px;font-weight:700;color:'+statusCol+'">'+e(currentStatus)+'</span>'+
        '<div style="display:flex;gap:6px;margin-left:auto">'+
          '<button onclick="setTicketStatus(\'Paid\')"    class="btn-ghost" style="font-size:12px;color:var(--green);border-color:var(--green-bdr)">&#10003; Mark Paid</button>'+
          '<button onclick="setTicketStatus(\'Unpaid\')" class="btn-ghost" style="font-size:12px;color:var(--red)">Mark Unpaid</button>'+
        '</div>'+
      '</div>'+
    '</div>'+
    (pastTickets.length ? '<div style="font-size:12px;font-weight:600;color:var(--txt2);margin-bottom:8px">Previous Periods</div>'+
      '<table style="width:100%;border-collapse:collapse;font-size:13px">'+
      '<thead><tr style="background:var(--bg2)"><th style="padding:8px 12px;text-align:left">Period</th><th style="padding:8px 12px;text-align:left">Status</th></tr></thead><tbody>'+
      pastTickets.map(function(t){
        var sc = (t.fields['Status']==='Paid')?'var(--green)':'var(--red)';
        return '<tr style="border-bottom:1px solid var(--bdr)">'+
          '<td style="padding:8px 12px;color:var(--txt2)">'+e(t.fields['Period']||'—')+'</td>'+
          '<td style="padding:8px 12px;font-weight:600;color:'+sc+'">'+e(t.fields['Status']||'—')+'</td>'+
        '</tr>';
      }).join('')+
      '</tbody></table>' : '');
}

async function setTicketStatus(status) {
  var emp = empRecords.find(function(e){ return e.id===elCurrentEmpId; });
  if(!emp) return;
  var ents = getEmpEntitlements(elCurrentEmpId);
  var entRec = ents[elPeriodOffset] || ents[0] || null;
  var period = entRec ? entPeriod(entRec) : null;
  if(!period) return;
  var label = elFmtPeriod(period.from, period.to);
  var existing = elTickets.find(function(t){
    var emp2=t.fields['Employee'];
    return emp2&&emp2[0]===elCurrentEmpId&&t.fields['Period']===label;
  });
  try {
    var method = existing ? 'PATCH' : 'POST';
    var url = WORKER_URL+'/annual-tickets'+(existing?'/'+existing.id:'');
    var body = existing
      ? {fields:{Status:status}}
      : {fields:{Employee:[elCurrentEmpId], Period:label, Status:status}};
    var res = await fetch(url, {method:method, headers:getHeaders(), body:JSON.stringify(body)});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    if(existing) {
      elTickets = elTickets.map(function(t){ return t.id===existing.id?data:t; });
    } else {
      elTickets.push(data);
    }
    toast('Ticket status updated','ok');
    renderTabContent('ticket');
    renderLeaveTable();
  } catch(err){ toast('Error: '+err.message,'err'); }
}


function elWorkingDays(startStr, endStr) {
  var holidays = {};
  elHolidays.forEach(function(h){
    if(h.fields['Confirmed']) holidays[h.fields['Date']] = true;
  });
  var dates = [];
  var cur = new Date(startStr); cur.setHours(0,0,0,0);
  var end = new Date(endStr);   end.setHours(0,0,0,0);
  while(cur <= end) {
    var dow = cur.getDay();
    var ds  = cur.getFullYear()+'-'+String(cur.getMonth()+1).padStart(2,'0')+'-'+String(cur.getDate()).padStart(2,'0');
    if(dow !== 0 && dow !== 6 && !holidays[ds]) dates.push(ds);
    cur.setDate(cur.getDate()+1);
  }
  return dates;
}

function elUpdatePreview() {
  var s = document.getElementById('el-entry-start').value;
  var e = document.getElementById('el-entry-end').value;
  var d = parseFloat(document.getElementById('el-entry-days').value)||1;
  var prev = document.getElementById('el-range-preview');
  var txt  = document.getElementById('el-preview-text');
  var btn  = document.getElementById('el-entry-save');
  if(!s || !e) { prev.style.display='none'; return; }
  if(new Date(e) < new Date(s)) { txt.textContent='End date must be after start date.'; prev.style.display=''; return; }
  var days = elWorkingDays(s, e);
  var total = days.length * d;
  // Count weekends and holidays skipped
  var calDays = Math.round((new Date(e)-new Date(s))/86400000)+1;
  var weekends = 0; var cur2=new Date(s); cur2.setHours(0,0,0,0);
  var end2=new Date(e); end2.setHours(0,0,0,0);
  var bhSkipped = 0;
  while(cur2<=end2){ var dow=cur2.getDay(); if(dow===0||dow===6)weekends++; cur2.setDate(cur2.getDate()+1); }
  bhSkipped = calDays - weekends - days.length;
  var msg = days.length+' working day'+(days.length!==1?'s':'')
    +' = '+total+' day'+(total!==1?'s':'')+' leave';
  if(weekends>0) msg += ' · '+weekends+' weekend day'+(weekends!==1?'s':'')+' skipped';
  if(bhSkipped>0) msg += ' · '+bhSkipped+' bank holiday'+(bhSkipped!==1?'s':'')+' excluded';
  txt.textContent = msg;
  prev.style.display = '';
  if(btn) btn.textContent = 'Save';
}
function openAddEntry(type) {
  elCurrentEditId = null;
  document.getElementById('el-entry-title').textContent = 'Add Leave Entry';
  document.getElementById('el-entry-type').value = type||'Annual';
  document.getElementById('el-entry-days').value = '1';
  document.getElementById('el-entry-notes').value = '';
  document.getElementById('el-range-preview').style.display = 'none';
  var today = new Date().toISOString().slice(0,10);
  document.getElementById('el-entry-start').value = today;
  document.getElementById('el-entry-end').value   = today;
  elUpdatePreview();
  document.getElementById('el-entry-del').style.display = 'none';
  document.getElementById('el-entry-modal').style.display = 'flex';
}

function openEditEntry(id) {
  var r = elRecords.find(function(x){ return x.id===id; });
  elCurrentEditId = id;
  var f = r ? r.fields : {};
  document.getElementById('el-entry-title').textContent = 'Edit Leave Entry';
  document.getElementById('el-entry-type').value  = f['Type']||'Annual';
  var startD = (f['Start_Date']||f['Date']||'').substring(0,10);
  var endD   = (f['End_Date']  ||startD).substring(0,10);
  document.getElementById('el-entry-start').value = startD;
  document.getElementById('el-entry-end').value   = endD;
  // Derive per-day multiplier from stored total ÷ working days count
  var storedDays = parseFloat(f['Days'])||1;
  var wdCount = startD ? elWorkingDays(startD, endD).length : 1;
  var mult = wdCount > 0 ? Math.round((storedDays / wdCount) * 2) / 2 : 1;
  document.getElementById('el-entry-days').value  = (mult === 0.5) ? '0.5' : '1';
  document.getElementById('el-entry-notes').value = f['Notes']||'';
  elUpdatePreview();
  var delBtn = document.getElementById('el-entry-del');
  if(delBtn){ delBtn.style.display = 'inline-block'; delBtn.style.visibility = 'visible'; }
  document.getElementById('el-entry-modal').style.display = 'flex';
}


async function saveHoliday() {
  var date  = document.getElementById('el-hol-date').value;
  var name  = document.getElementById('el-hol-name').value.trim();
  var conf  = document.getElementById('el-hol-confirmed').checked;
  if(!date||!name){ toast('Date and name are required','err'); return; }
  var fields = {'Date':date,'Name':name,'Confirmed':conf};
  try {
    var url    = WORKER_URL+'/bank-holidays'+(elHolEditId?'/'+elHolEditId:'');
    var method = elHolEditId ? 'PATCH' : 'POST';
    var body   = elHolEditId ? {fields:fields} : {records:[{fields:fields}]};
    var res    = await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify(body)});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data   = await res.json();
    if(elHolEditId) {
      elHolidays = elHolidays.map(function(h){ return h.id===elHolEditId ? data : h; });
    } else {
      elHolidays = elHolidays.concat(data.records||[data]);
    }
    document.getElementById('el-holiday-modal').style.display='none';
    toast('Saved','ok');
    renderHolidaysBar();
  } catch(err){ toast('Save failed: '+err.message,'err'); }
}

async function deleteHoliday() {
  if(!elHolEditId) return;
  if(!confirm('Delete this bank holiday?')) return;
  try {
    var res = await fetch(WORKER_URL+'/bank-holidays/'+elHolEditId,
      {method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    elHolidays = elHolidays.filter(function(h){ return h.id!==elHolEditId; });
    document.getElementById('el-holiday-modal').style.display='none';
    toast('Deleted','ok');
    renderHolidaysBar();
  } catch(err){ toast('Delete failed: '+err.message,'err'); }
}

async function saveLeaveEntry() {
  var type  = document.getElementById('el-entry-type').value;
  var days  = parseFloat(document.getElementById('el-entry-days').value)||1;
  var notes = document.getElementById('el-entry-notes').value.trim();

  if(elCurrentEditId) {
    // EDIT MODE — update date range, recompute days
    var start = document.getElementById('el-entry-start').value;
    var end   = document.getElementById('el-entry-end').value;
    if(!start||!end){ toast('Start and end date required','err'); return; }
    if(new Date(end)<new Date(start)){ toast('End date must be after start date','err'); return; }
    var workDays = elWorkingDays(start, end);
    var computedDays = workDays.length * days;
    var fields = {'Employee':[elCurrentEmpId],'Type':type,'Start_Date':start,'End_Date':end,'Days':computedDays};
    if(notes) fields['Notes']=notes; else fields['Notes']=null;
    try {
      var res = await fetch(WORKER_URL+'/leave-records/'+elCurrentEditId,
        {method:'PATCH', headers:getHeaders(), body:JSON.stringify({fields:fields})});
      if(!res.ok) throw new Error('HTTP '+res.status);
      var data = await res.json();
      elRecords = elRecords.map(function(r){ return r.id===elCurrentEditId?data:r; });
      document.getElementById('el-entry-modal').style.display='none';
      toast('Entry updated','ok');
      await loadLeaveData();
      if(elCurrentEmpId) openEmpDetail(elCurrentEmpId);
    } catch(err){ toast('Save failed: '+err.message,'err'); }
    return;
  }

  // ADD MODE — single record with start/end dates
  var start = document.getElementById('el-entry-start').value;
  var end   = document.getElementById('el-entry-end').value;
  if(!start||!end){ toast('Start and end date required','err'); return; }
  if(new Date(end)<new Date(start)){ toast('End date must be after start date','err'); return; }

  var workDays = elWorkingDays(start, end);
  if(!workDays.length){ toast('No working days in selected range','err'); return; }

  var computedDays = workDays.length * days;
  var saveBtn = document.getElementById('el-entry-save');
  if(saveBtn){ saveBtn.textContent='Saving…'; saveBtn.disabled=true; }

  try {
    var f = {'Employee':[elCurrentEmpId],'Type':type,'Start_Date':start,'End_Date':end,'Days':computedDays};
    if(notes) f['Notes']=notes;
    var res = await fetch(WORKER_URL+'/leave-records',
      {method:'POST', headers:getHeaders(), body:JSON.stringify({fields:f})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    if(data.id) elRecords.push(data);
    document.getElementById('el-entry-modal').style.display='none';
    toast('Leave entry added ('+computedDays+' day'+(computedDays!==1?'s':'')+')', 'ok');
    await loadLeaveData();
    if(elCurrentEmpId) openEmpDetail(elCurrentEmpId);
  } catch(err){
    toast('Save failed: '+err.message,'err');
  } finally {
    if(saveBtn){ saveBtn.textContent='Save'; saveBtn.disabled=false; }
  }
}

async function deleteLeaveEntry() {
  if(!elCurrentEditId) return;
  if(!confirm('Delete this leave entry?')) return;
  try {
    var res = await fetch(WORKER_URL+'/leave-records/'+elCurrentEditId, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    elRecords = elRecords.filter(function(r){ return r.id!==elCurrentEditId; });
    document.getElementById('el-entry-modal').style.display = 'none';
    toast('Entry deleted','ok');
    await loadLeaveData();
    if(elCurrentEmpId) openEmpDetail(elCurrentEmpId);
  } catch(err){ toast('Delete failed: '+err.message,'err'); }
}

function openAddHoliday() {
  elHolEditId = null;
  document.getElementById('el-hol-date').value = '';
  document.getElementById('el-hol-name').value = '';
  document.getElementById('el-hol-confirmed').checked = false;
  document.getElementById('el-hol-del').style.display = 'none';
  document.getElementById('el-holiday-modal').style.display = 'flex';
}

function openEditHoliday(id) {
  var h = elHolidays.find(function(x){ return x.id===id; });
  if(!h) return;
  elHolEditId = id;
  document.getElementById('el-hol-date').value      = h.fields['Date']||'';
  document.getElementById('el-hol-name').value      = h.fields['Name']||'';
  document.getElementById('el-hol-confirmed').checked = !!h.fields['Confirmed'];
  document.getElementById('el-hol-del').style.display = '';
  document.getElementById('el-holiday-modal').style.display = 'flex';
}

function openEditHoliday(id) {
  var h = elHolidays.find(function(x){ return x.id===id; });
  if(!h) return;
  elHolEditId = id;
  document.getElementById('el-hol-date').value = h.fields['Date']||'';
  document.getElementById('el-hol-name').value = h.fields['Name']||'';
  document.getElementById('el-hol-confirmed').checked = !!h.fields['Confirmed'];
  document.getElementById('el-hol-del').style.display = '';
  document.getElementById('el-holiday-modal').style.display = 'flex';
}

async function saveBankHoliday() {
  var date      = document.getElementById('el-hol-date').value;
  var name      = document.getElementById('el-hol-name').value.trim();
  var confirmed = document.getElementById('el-hol-confirmed').checked;
  if(!date||!name){ toast('Date and name are required','err'); return; }
  var fields = {Date:date, Name:name, Confirmed:confirmed};
  try {
    var method = elHolEditId ? 'PATCH' : 'POST';
    var url = WORKER_URL+'/bank-holidays'+(elHolEditId?'/'+elHolEditId:'');
    var res = await fetch(url, {method:method, headers:getHeaders(), body:JSON.stringify({fields:fields})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    if(elHolEditId) {
      elHolidays = elHolidays.map(function(h){ return h.id===elHolEditId?data:h; });
    } else {
      elHolidays.push(data);
    }
    document.getElementById('el-holiday-modal').style.display = 'none';
    toast(elHolEditId?'Holiday updated':'Holiday added','ok');
    renderHolidaysBar();
    renderLeaveTable();
  } catch(err){ toast('Save failed: '+err.message,'err'); }
}

async function deleteBankHoliday() {
  if(!elHolEditId) return;
  if(!confirm('Delete this bank holiday?')) return;
  try {
    var res = await fetch(WORKER_URL+'/bank-holidays/'+elHolEditId, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    elHolidays = elHolidays.filter(function(h){ return h.id!==elHolEditId; });
    document.getElementById('el-holiday-modal').style.display = 'none';
    toast('Holiday deleted','ok');
    renderHolidaysBar();
    renderLeaveTable();
  } catch(err){ toast('Delete failed: '+err.message,'err'); }
}

var elEntEditId = null; // null = add mode, string = edit mode

function openEntitlementModal() {
  var emp = empRecords.find(function(e){ return e.id===elCurrentEmpId; });
  if(!emp) return;
  renderEntitlementList(emp);
  document.getElementById('el-ent-modal').style.display='flex';
}

function renderEntitlementList(emp) {
  var f    = emp ? emp.fields : {};
  var ents = getEmpEntitlements(emp.id);
  var today= new Date(); today.setHours(0,0,0,0);
  var rows = ents.map(function(r){
    var p    = entPeriod(r);
    var isAct= p && today>=p.from && today<=p.to;
    var bg   = isAct ? 'background:var(--bg2)' : '';
    return '<tr style="border-bottom:1px solid var(--bdr);'+bg+'">'
      +'<td style="padding:7px 10px;font-size:12px;white-space:nowrap">'
        +(p ? elFmtDate(r.fields['Period_Start'])+' → '+elFmtDate(r.fields['Period_End']) : '—')
        +(isAct ? ' <span style="font-size:10px;color:var(--green);font-weight:600">▶ active</span>' : '')
      +'</td>'
      +'<td style="padding:7px 10px;text-align:center;font-family:monospace;font-weight:600;font-size:12px">'+(r.fields['Days']||'—')+'</td>'
      +'<td style="padding:7px 10px;font-size:11px;color:var(--txt3)">'+e(r.fields['Notes']||'')+'</td>'
      +'<td style="padding:7px 10px;white-space:nowrap">'
        +'<button onclick="openEntitlementForm(\''+r.id+'\')" style="background:none;border:1px solid var(--bdr2);border-radius:4px;padding:2px 7px;cursor:pointer;font-size:11px;margin-right:4px">Edit</button>'
        +'<button onclick="deleteEntitlementPeriod(\''+r.id+'\')" style="background:none;border:1px solid #f8514933;border-radius:4px;padding:2px 7px;cursor:pointer;font-size:11px;color:var(--red)">&#128465;</button>'
      +'</td>'
    +'</tr>';
  }).join('');

  document.getElementById('el-ent-modal').querySelector('.modal').innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">'
      +'<div class="modal-title" style="margin:0">Annual Entitlements</div>'
      +'<button onclick="document.getElementById(\'el-ent-modal\').style.display=\'none\'" style="background:none;border:none;font-size:20px;cursor:pointer;color:var(--txt3)">&#10005;</button>'
    +'</div>'
    +'<div style="border:1px solid var(--bdr2);border-radius:6px;overflow:hidden;margin-bottom:14px">'
      +(rows ? '<table style="border-collapse:collapse;font-size:13px;display:inline-table;min-width:100%">'
        +'<thead><tr style="background:var(--bg2)">'
          +'<th style="padding:6px 10px;text-align:left;font-size:11px;color:var(--txt2)">Period</th>'
          +'<th style="padding:6px 10px;text-align:center;font-size:11px;color:var(--txt2)">Days</th>'
          +'<th style="padding:6px 10px;text-align:left;font-size:11px;color:var(--txt2)">Notes</th>'
          +'<th></th>'
        +'</tr></thead><tbody>'+rows+'</tbody></table>'
      : '<div style="padding:14px;text-align:center;font-size:13px;color:var(--txt3)">No entitlement periods yet.</div>')
    +'</div>'
    +'<button class="btn-pri" onclick="openEntitlementForm(null)" style="width:100%;margin-bottom:16px">+ Add Period</button>'
    +'<div style="border-top:1px solid var(--bdr);padding-top:14px">'
      +'<div style="font-size:12px;font-weight:600;color:var(--txt2);margin-bottom:8px">Sick Leave Entitlement</div>'
      +'<div style="display:flex;align-items:center;gap:8px">'
        +'<input type="number" id="el-ent-sick" step="0.5" min="0" value="'+(f['Sick Leave Days']||'')+'" style="width:80px;padding:6px 8px;border:1px solid var(--bdr2);border-radius:6px;font-size:13px" placeholder="days">'
        +'<span style="font-size:13px;color:var(--txt2)">days per year</span>'
        +'<button class="btn-pri" onclick="saveSickLeave()" style="margin-left:auto;font-size:12px">Save</button>'
      +'</div>'
    +'</div>';
}

function openEntitlementForm(id) {
  elEntEditId = id;
  var r = id ? elEntitlements.find(function(x){ return x.id===id; }) : null;
  var f = r ? r.fields : {};
  document.getElementById('el-ent-modal').querySelector('.modal').innerHTML =
    '<div style="display:flex;align-items:center;gap:10px;margin-bottom:16px">'
      +'<button onclick="openEntitlementModal()" style="background:none;border:none;cursor:pointer;font-size:18px;color:var(--txt3)">&#8592;</button>'
      +'<div class="modal-title" style="margin:0">'+(id?'Edit':'Add')+' Annual Period</div>'
    +'</div>'
    +'<div class="form-grid">'
      +'<div class="field full"><label>Period Start</label>'
        +'<input type="date" id="el-ent-start" value="'+(f['Period_Start']||'')+'" style="padding:8px;border:1px solid var(--bdr2);border-radius:6px;font-size:13px;width:100%;box-sizing:border-box"></div>'
      +'<div class="field full"><label>Period End</label>'
        +'<input type="date" id="el-ent-end" value="'+(f['Period_End']||'')+'" style="padding:8px;border:1px solid var(--bdr2);border-radius:6px;font-size:13px;width:100%;box-sizing:border-box"></div>'
      +'<div class="field full"><label>Days Entitlement</label>'
        +'<input type="number" id="el-ent-days" step="0.5" min="0" value="'+(f['Days']||'')+'" placeholder="e.g. 22" style="padding:8px;border:1px solid var(--bdr2);border-radius:6px;font-size:13px;width:100%;box-sizing:border-box"></div>'
      +'<div class="field full"><label>Notes <span style="font-weight:400;color:var(--txt3)">(optional)</span></label>'
        +'<input type="text" id="el-ent-notes" value="'+e(f['Notes']||'')+'" placeholder="e.g. Increased from 22 days" style="padding:8px;border:1px solid var(--bdr2);border-radius:6px;font-size:13px;width:100%;box-sizing:border-box"></div>'
    +'</div>'
    +'<div class="modal-actions">'
      +'<button class="btn-cancel" onclick="openEntitlementModal()">Cancel</button>'
      +'<button class="btn-pri" onclick="saveEntitlementPeriod()">Save</button>'
    +'</div>';
}

async function saveEntitlementPeriod() {
  var start = document.getElementById('el-ent-start').value;
  var end   = document.getElementById('el-ent-end').value;
  var days  = parseFloat(document.getElementById('el-ent-days').value);
  var notes = document.getElementById('el-ent-notes').value.trim();
  if(!start||!end){ toast('Please set both start and end dates','err'); return; }
  if(isNaN(days)||days<=0){ toast('Please enter a valid number of days','err'); return; }
  if(new Date(start)>=new Date(end)){ toast('End date must be after start date','err'); return; }
  var fields = {'Employee':[elCurrentEmpId], 'Period_Start':start, 'Period_End':end, 'Days':days};
  if(notes) fields['Notes'] = notes;
  try {
    var res = elEntEditId
      ? await fetch(WORKER_URL+'/annual-entitlements/'+elEntEditId, {method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields:fields})})
      : await fetch(WORKER_URL+'/annual-entitlements',              {method:'POST', headers:getHeaders(),body:JSON.stringify({fields:fields})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    toast(elEntEditId?'Period updated':'Period added','ok');
    await loadLeaveData();
    var emp = empRecords.find(function(e){ return e.id===elCurrentEmpId; });
    renderEntitlementList(emp);
    openEmpDetail(elCurrentEmpId);
  } catch(err){ toast('Save failed: '+err.message,'err'); }
}

async function deleteEntitlementPeriod(id) {
  if(!confirm('Delete this entitlement period?')) return;
  try {
    var res = await fetch(WORKER_URL+'/annual-entitlements/'+id, {method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    elEntitlements = elEntitlements.filter(function(r){ return r.id!==id; });
    toast('Period deleted','ok');
    var emp = empRecords.find(function(e){ return e.id===elCurrentEmpId; });
    renderEntitlementList(emp);
    openEmpDetail(elCurrentEmpId);
  } catch(err){ toast('Delete failed: '+err.message,'err'); }
}

async function saveSickLeave() {
  var sick = parseFloat(document.getElementById('el-ent-sick').value);
  if(isNaN(sick)){ toast('Please enter a valid number','err'); return; }
  try {
    var res = await fetch(WORKER_URL+'/employees/'+elCurrentEmpId, {
      method:'PATCH', headers:getHeaders(),
      body:JSON.stringify({fields:{'Sick Leave Days':sick}})
    });
    if(!res.ok) throw new Error('HTTP '+res.status);
    empRecords = empRecords.map(function(e){
      if(e.id!==elCurrentEmpId) return e;
      e.fields['Sick Leave Days'] = sick; return e;
    });
    toast('Sick leave entitlement saved','ok');
    openEmpDetail(elCurrentEmpId);
  } catch(err){ toast('Save failed: '+err.message,'err'); }
}




// ================================================================
// CHANGE PASSWORD
// ================================================================
function openChangePwd() {
  document.getElementById('cpwd-current').value = '';
  document.getElementById('cpwd-new').value     = '';
  document.getElementById('cpwd-confirm').value = '';
  document.getElementById('cpwd-err').textContent = '';
  document.getElementById('change-pwd-modal').style.display = 'flex';
}

async function saveChangePwd() {
  var current = document.getElementById('cpwd-current').value;
  var newPwd  = document.getElementById('cpwd-new').value.trim();
  var confirm = document.getElementById('cpwd-confirm').value.trim();
  var errEl   = document.getElementById('cpwd-err');
  errEl.textContent = '';

  function showErr(msg) { errEl.textContent = msg; }

  if (!current)              return showErr('Please enter your current password.');
  if (current !== appPassword) return showErr('Current password is incorrect.');
  if (!newPwd)               return showErr('Please enter a new password.');
  if (newPwd.length < 4)    return showErr('New password must be at least 4 characters.');
  if (!/[A-Z]/.test(newPwd)) return showErr('New password must contain at least one uppercase letter.');
  if (!/[0-9]/.test(newPwd)) return showErr('New password must contain at least one number.');
  if (newPwd !== confirm)    return showErr('Passwords do not match.');
  if (newPwd === current)    return showErr('New password must be different from current password.');

  var saveBtn = document.querySelector('#change-pwd-modal button:last-child');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving…';

  try {
    var res = await fetch(WORKER_URL + '/users?pageSize=100', { headers: getHeaders() });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    var data = await res.json();
    var rec = (data.records || []).find(function(r) {
      return (r.fields['Username'] || '').toLowerCase() === (currentUser.username || '').toLowerCase();
    });
    if (!rec) throw new Error('User record not found.');

    var patch = await fetch(WORKER_URL + '/users/' + rec.id, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify({ fields: { Password: newPwd } })
    });
    if (!patch.ok) throw new Error('HTTP ' + patch.status);

    appPassword = newPwd;
    sessionStorage.setItem('mbb_pwd', newPwd);
    HEADERS['X-App-Password'] = newPwd;

    document.getElementById('change-pwd-modal').style.display = 'none';
    toast('Password updated', 'ok');
  } catch(err) {
    showErr('Failed to update password: ' + err.message);
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save';
  }
}

// ================================================================
// PROJECT TRACKER
// ================================================================
var ptProjects     = [];
var ptLoaded       = false;
var ptCurrentId    = null;
var ptTasks        = [];
var ptTemplates    = [];
var ptPendingOppId = null;
var ptPendingName  = null;

var PT_STATUS_CYCLE = ['active','at_risk','blocked','completed'];
var PT_STATUS_LABEL = { active:'Active', at_risk:'At Risk', blocked:'Blocked', completed:'Completed' };
var PT_STATUS_COLOR = { active:'var(--green)', at_risk:'var(--amber)', blocked:'#e05252', completed:'var(--txt3)' };
var TASK_STATUS_CYCLE = ['not_started','in_progress','completed','blocked'];
var TASK_STATUS_LABEL = { not_started:'Not Started', in_progress:'In Progress', completed:'Completed', blocked:'Blocked' };
var TASK_STATUS_COLOR = { not_started:'var(--txt3)', in_progress:'var(--blue)', completed:'var(--green)', blocked:'#e05252' };

function showProjects() {
  if(!canAccess('projects')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','projects');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen',
   'loading','petty-cash-screen','diag-screen','passwords-screen','leave-requests-screen',
   'admin-screen','employees-leave-screen','price-book-screen','knowledge-screen','expense-claims-screen',
   'experiences-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('projects-screen').style.display='flex';
  var vi=document.getElementById('proj-version'); if(vi) vi.textContent=APP_VERSION;
  if(!ptLoaded) loadTrackedProjects(); else renderProjectList();
}

async function loadTrackedProjects() {
  try {
    var res = await fetch(WORKER_URL+'/project-tracker?pageSize=200&order=created_at.desc', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    ptProjects = (data.records||[]).map(function(r){
      var f = r.fields ? Object.assign({}, r.fields) : Object.assign({}, r);
      if(r.id !== undefined) f.id = r.id;
      return f;
    });
    ptLoaded = true;
    renderProjectList();
  } catch(e){ toast('Failed to load projects: '+e.message,'err'); }
}

function renderProjectList() {
  var wrap = document.getElementById('proj-list-wrap');
  var search = (document.getElementById('proj-search')||{value:''}).value.toLowerCase();
  var filterStatus = (document.getElementById('proj-filter-status')||{value:''}).value;

  var list = ptProjects.filter(function(p){
    if(filterStatus && p.status !== filterStatus) return false;
    if(search && (p.name||'').toLowerCase().indexOf(search)<0 && (p.contractor||'').toLowerCase().indexOf(search)<0) return false;
    return true;
  });

  document.getElementById('proj-count').textContent = list.length + ' project' + (list.length===1?'':'s');

  if(!list.length){
    wrap.innerHTML='<div style="padding:48px;text-align:center;color:var(--txt3);font-size:14px">'+(ptProjects.length?'No projects match your filter.':'No projects yet. Award an opportunity to create one.')+'</div>';
    return;
  }

  // Group by status
  var groups = { active:[], at_risk:[], blocked:[], completed:[] };
  list.forEach(function(p){ (groups[p.status]||groups.active).push(p); });
  var order = ['active','at_risk','blocked','completed'];

  var html = '';
  order.forEach(function(st){
    if(!groups[st].length) return;
    html += '<div style="padding:12px 16px 4px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace">'+PT_STATUS_LABEL[st]+'</div>';
    html += '<table class="pt-list-table"><thead><tr><th>Project</th><th>Contractor</th><th>Awarded</th><th>Current Step</th><th>Next Step</th><th style="width:90px">Status</th></tr></thead><tbody>';
    groups[st].forEach(function(p){
      var steps = ptCurrentNextStep(p._tasks||[]);
      html += '<tr class="pt-list-row" onclick="openProjectDetail('+p.id+')" data-id="'+p.id+'">';
      html += '<td><div class="pt-proj-name">'+e(p.name||'—')+'</div>'+(p.opportunity_name?'<div style="font-size:11px;color:var(--txt3);margin-top:2px">'+e(p.opportunity_name)+'</div>':'')+'</td>';
      html += '<td>'+e(p.contractor||'—')+'</td>';
      html += '<td>'+fmtDateDMY(p.awarded_date)+'</td>';
      html += '<td><span class="pt-step-badge current">'+e(steps.current)+'</span></td>';
      html += '<td><span class="pt-step-badge next">'+e(steps.next)+'</span></td>';
      html += '<td><span class="pt-status-badge" style="background:'+PT_STATUS_COLOR[p.status||'active']+'22;color:'+PT_STATUS_COLOR[p.status||'active']+';border-color:'+PT_STATUS_COLOR[p.status||'active']+'44">'+PT_STATUS_LABEL[p.status||'active']+'</span></td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
  });
  wrap.innerHTML = html;
}

function fmtDateDMY(iso) {
  if(!iso) return '—';
  var p = iso.split('-'); if(p.length<3) return iso;
  return p[2]+'.'+p[1]+'.'+p[0];
}

function ptCurrentNextStep(tasks) {
  var milestones = tasks.filter(function(t){ return t.task_type==='milestone'; })
    .sort(function(a,b){ return (a.sort_order||99)-(b.sort_order||99); });
  if(!milestones.length) return { current:'—', next:'—' };
  var inProg = milestones.find(function(t){ return t.status==='in_progress'; });
  if(inProg) {
    var idx = milestones.indexOf(inProg);
    var nxt = milestones.slice(idx+1).find(function(t){ return t.status!=='completed'; });
    return { current: inProg.name, next: nxt?nxt.name:'—' };
  }
  var firstNS = milestones.find(function(t){ return t.status==='not_started'; });
  if(firstNS) {
    var idx2 = milestones.indexOf(firstNS);
    var prev = milestones.slice(0,idx2).reverse().find(function(t){ return t.status==='completed'; });
    return { current: prev?prev.name:'—', next: firstNS.name };
  }
  return { current: milestones[milestones.length-1].name, next:'—' };
}

async function openProjectDetail(id) {
  ptCurrentId = id;
  var proj = ptProjects.find(function(p){ return p.id===id; });
  if(!proj) return;

  var col = PT_STATUS_COLOR[proj.status||'active'];
  document.getElementById('pds-name').textContent = proj.name||'Project';
  document.getElementById('pds-meta').textContent =
    (proj.contractor?'Contractor: '+proj.contractor:'') +
    (proj.awarded_date?' · Awarded: '+fmtDateDMY(proj.awarded_date):'');
  document.getElementById('pds-status-wrap').innerHTML =
    '<span class="pt-status-badge" style="background:'+col+'22;color:'+col+';border-color:'+col+'44;cursor:pointer" onclick="cycleProjStatus('+id+')">'+PT_STATUS_LABEL[proj.status||'active']+'</span>';

  var delBtn = document.getElementById('pds-delete-btn');
  if(delBtn) delBtn.style.display = userRole==='admin' ? '' : 'none';

  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen',
   'loading','petty-cash-screen','diag-screen','passwords-screen','leave-requests-screen',
   'admin-screen','employees-leave-screen','price-book-screen','knowledge-screen','expense-claims-screen',
   'experiences-screen','projects-screen'].forEach(function(s){ var el=document.getElementById(s); if(el) el.style.display='none'; });
  document.getElementById('proj-detail-screen').style.display='flex';
  sessionStorage.setItem('mbb_screen','projects');

  document.getElementById('pds-body').innerHTML =
    '<div style="color:var(--txt3);font-size:13px;padding:20px 0">Loading tasks…</div>';

  try {
    var res = await fetch(WORKER_URL+'/project-tasks?project_id=eq.'+id+'&order=sort_order.asc,created_at.asc', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    ptTasks = (data.records||[]).map(function(r){
      var f = r.fields ? Object.assign({}, r.fields) : Object.assign({}, r);
      if(r.id !== undefined) f.id = r.id;
      return f;
    });
    proj._tasks = ptTasks;
    renderProjectTasks(proj);
  } catch(err2){
    document.getElementById('pds-body').innerHTML =
      '<div style="color:#e05252;font-size:13px">Failed to load tasks: '+err2.message+'</div>';
  }
}

function renderProjectTasks(proj) {
  var milestones = ptTasks.filter(function(t){ return t.task_type==='milestone'; })
    .sort(function(a,b){ return (a.sort_order||99)-(b.sort_order||99); });
  var ongoing = ptTasks.filter(function(t){ return t.task_type!=='milestone'; })
    .sort(function(a,b){ return (a.sort_order||99)-(b.sort_order||99); });
  var isAdmin = userRole==='admin';

  var html = '';
  html += '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;margin-bottom:8px">Milestones</div>';
  html += '<table class="pt-task-table"><tbody>';
  milestones.forEach(function(t){
    var col = TASK_STATUS_COLOR[t.status]||'var(--txt3)';
    html += '<tr class="pt-task-row" data-tid="'+t.id+'">';
    html += '<td style="width:26px;text-align:center"><span class="pt-task-num" style="color:'+col+'">'+(milestones.indexOf(t)+1)+'</span></td>';
    html += '<td><div style="font-size:13px;color:var(--txt)">'+e(t.name||'')+'</div>'+(t.notes?'<div style="font-size:11px;color:var(--txt3);margin-top:2px">'+e(t.notes)+'</div>':'')+'</td>';
    html += '<td style="width:120px"><span class="pt-task-status" style="background:'+col+'22;color:'+col+';border-color:'+col+'44;cursor:'+(isAdmin?'pointer':'default')+'" '+(isAdmin?'onclick="cycleTaskStatus('+t.id+')"':'')+'">'+TASK_STATUS_LABEL[t.status||'not_started']+'</span></td>';
    if(isAdmin) html += '<td style="width:32px"><button class="pt-task-edit-btn" onclick="openTaskNotes('+t.id+')" title="Notes">&#9998;</button></td>';
    html += '</tr>';
  });
  html += '</tbody></table>';

  if(ongoing.length){
    html += '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;margin:24px 0 8px">Ongoing Tasks</div>';
    html += '<table class="pt-task-table"><tbody>';
    ongoing.forEach(function(t){
      var col = TASK_STATUS_COLOR[t.status]||'var(--txt3)';
      html += '<tr class="pt-task-row" data-tid="'+t.id+'">';
      html += '<td style="width:26px;text-align:center;font-size:15px">&#8635;</td>';
      html += '<td><div style="font-size:13px;color:var(--txt)">'+e(t.name||'')+'</div>'+(t.notes?'<div style="font-size:11px;color:var(--txt3);margin-top:2px">'+e(t.notes)+'</div>':'')+'</td>';
      html += '<td style="width:120px"><span class="pt-task-status" style="background:'+col+'22;color:'+col+';border-color:'+col+'44;cursor:'+(isAdmin?'pointer':'default')+'" '+(isAdmin?'onclick="cycleTaskStatus('+t.id+')"':'')+'">'+TASK_STATUS_LABEL[t.status||'not_started']+'</span></td>';
      if(isAdmin) html += '<td style="width:32px"><button class="pt-task-edit-btn" onclick="openTaskNotes('+t.id+')" title="Notes">&#9998;</button></td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
  }

  html += '<div id="pt-notes-modal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:1200;align-items:center;justify-content:center"><div style="background:var(--bg);border-radius:10px;padding:24px;width:420px;max-width:95vw"><div style="font-size:14px;font-weight:600;margin-bottom:12px" id="pt-notes-title">Task Notes</div><textarea id="pt-notes-ta" rows="5" style="width:100%;background:var(--bg2);border:1px solid var(--bdr2);border-radius:var(--r);padding:8px;font-size:13px;color:var(--txt);resize:vertical;box-sizing:border-box"></textarea><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button onclick="closePtNotesModal()" style="background:var(--bg2);border:1px solid var(--bdr2);border-radius:var(--r);padding:7px 16px;font-size:13px;cursor:pointer;color:var(--txt)">Cancel</button><button onclick="savePtNotes()" class="btn-pri">Save</button></div></div></div>';

  document.getElementById('pds-body').innerHTML = html;
}

function closeProjectDetail() { showProjects(); }

async function deleteProject() {
  var proj = ptProjects.find(function(p){ return p.id===ptCurrentId; });
  if(!proj) return;
  if(!confirm('Delete project "'+proj.name+'"? This will also remove all its tasks. This cannot be undone.')) return;
  try {
    // Delete tasks first
    var tRes = await fetch(WORKER_URL+'/project-tasks?project_id=eq.'+ptCurrentId, {headers:getHeaders()});
    if(tRes.ok){
      var tData = await tRes.json();
      var taskRecs = (tData.records||[]);
      for(var i=0;i<taskRecs.length;i++){
        var tid = taskRecs[i].id || (taskRecs[i].fields&&taskRecs[i].fields.id);
        if(tid) await fetch(WORKER_URL+'/project-tasks/'+tid, {method:'DELETE', headers:getHeaders()});
      }
    }
    await fetch(WORKER_URL+'/project-tracker/'+ptCurrentId, {method:'DELETE', headers:getHeaders()});
    ptProjects = ptProjects.filter(function(p){ return p.id!==ptCurrentId; });
    ptCurrentId = null;
    toast('Project deleted','ok');
    showProjects();
  } catch(err){ toast('Delete failed: '+err.message,'err'); }
}

async function cycleTaskStatus(taskId) {
  var task = ptTasks.find(function(t){ return t.id===taskId; });
  if(!task) return;
  var idx = TASK_STATUS_CYCLE.indexOf(task.status||'not_started');
  var next = TASK_STATUS_CYCLE[(idx+1)%TASK_STATUS_CYCLE.length];
  task.status = next;
  var proj = ptProjects.find(function(p){ return p.id===ptCurrentId; });
  if(proj) renderProjectTasks(proj);
  try {
    await fetch(WORKER_URL+'/project-tasks/'+taskId, {
      method:'PATCH', headers:getHeaders(),
      body:JSON.stringify({fields:{status:next}})
    });
    var listRow = document.querySelector('.pt-list-row[data-id="'+ptCurrentId+'"]');
    if(listRow && proj) {
      proj._tasks = ptTasks;
      var steps = ptCurrentNextStep(ptTasks);
      var curEl = listRow.querySelectorAll('.pt-step-badge');
      if(curEl[0]) curEl[0].textContent = steps.current;
      if(curEl[1]) curEl[1].textContent = steps.next;
    }
  } catch(e){ toast('Save failed','err'); }
}

async function cycleProjStatus(projId) {
  var proj = ptProjects.find(function(p){ return p.id===projId; });
  if(!proj) return;
  var idx = PT_STATUS_CYCLE.indexOf(proj.status||'active');
  var next = PT_STATUS_CYCLE[(idx+1)%PT_STATUS_CYCLE.length];
  proj.status = next;
  var col = PT_STATUS_COLOR[next];
  document.getElementById('pds-status-wrap').innerHTML =
    '<span class="pt-status-badge" style="background:'+col+'22;color:'+col+';border-color:'+col+'44;cursor:pointer" onclick="cycleProjStatus('+projId+')">'+PT_STATUS_LABEL[next]+'</span>';
  renderProjectList();
  try {
    await fetch(WORKER_URL+'/project-tracker/'+projId, {
      method:'PATCH', headers:getHeaders(),
      body:JSON.stringify({fields:{status:next}})
    });
  } catch(e){ toast('Status save failed','err'); }
}

var ptNotesTaskId = null;
function openTaskNotes(taskId) {
  ptNotesTaskId = taskId;
  var task = ptTasks.find(function(t){ return t.id===taskId; });
  if(!task) return;
  document.getElementById('pt-notes-title').textContent = task.name||'Task Notes';
  document.getElementById('pt-notes-ta').value = task.notes||'';
  document.getElementById('pt-notes-modal').style.display = 'flex';
}
function closePtNotesModal() {
  document.getElementById('pt-notes-modal').style.display = 'none';
}
async function savePtNotes() {
  var notes = document.getElementById('pt-notes-ta').value.trim();
  var task = ptTasks.find(function(t){ return t.id===ptNotesTaskId; });
  if(!task) return;
  task.notes = notes;
  closePtNotesModal();
  var proj = ptProjects.find(function(p){ return p.id===ptCurrentId; });
  if(proj) renderProjectTasks(proj);
  try {
    await fetch(WORKER_URL+'/project-tasks/'+ptNotesTaskId, {
      method:'PATCH', headers:getHeaders(),
      body:JSON.stringify({fields:{notes:notes||null}})
    });
  } catch(e){ toast('Notes save failed','err'); }
}

// Auto-prompt when an opportunity is marked Awarded
function promptCreateProject(oppId, oppName) {
  ptPendingOppId = oppId;
  ptPendingName  = oppName;
  var msg = 'Opportunity "'+oppName+'" has been marked as Awarded. Would you like to create a project to track it?';
  document.getElementById('proj-create-msg').textContent = msg;
  document.getElementById('proj-create-modal').style.display = 'flex';
}
function closeProjCreateModal() {
  document.getElementById('proj-create-modal').style.display = 'none';
  ptPendingOppId = null;
  ptPendingName  = null;
}
async function confirmCreateProject() {
  if(!ptPendingOppId || !ptPendingName) return;
  var oppId = ptPendingOppId;
  var name  = ptPendingName;
  closeProjCreateModal();
  try {
    // Create project record
    var res = await fetch(WORKER_URL+'/project-tracker', {
      method:'POST', headers:getHeaders(),
      body:JSON.stringify({fields:{
        opportunity_id: oppId,
        name: name,
        status: 'active',
      }})
    });
    if(!res.ok) {
      var errBody = await res.json().catch(function(){ return {}; });
      throw new Error('HTTP '+res.status+': '+(errBody.error||'unknown'));
    }
    var data = await res.json();
    var projId = (data.fields||data).id || (data.records&&data.records[0]&&data.records[0].id);

    // Fetch templates and seed tasks
    var tRes = await fetch(WORKER_URL+'/project-templates?order=sort_order.asc', {headers:getHeaders()});
    if(tRes.ok){
      var tData = await tRes.json();
      var templates = (tData.records||[]).map(function(r){
        var f = r.fields ? Object.assign({}, r.fields) : Object.assign({}, r);
        if(r.id !== undefined) f.id = r.id;
        return f;
      });
      for(var i=0;i<templates.length;i++){
        var t=templates[i];
        var tr = await fetch(WORKER_URL+'/project-tasks', {
          method:'POST', headers:getHeaders(),
          body:JSON.stringify({fields:{
            project_id: projId,
            template_task_id: t.id||null,
            name: t.name,
            task_type: t.task_type||'milestone',
            sort_order: t.sort_order||((i+1)*10),
            status: 'not_started',
          }})
        });
        if(!tr.ok) console.warn('Task insert failed:', t.name, await tr.text());
      }
    } else {
      console.warn('Templates fetch failed:', tRes.status);
    }

    ptLoaded = false;
    toast('Project created','ok');
    showProjects();
  } catch(e){ toast('Failed to create project: '+e.message,'err'); }
}

// ================================================================
// ADMIN
// ================================================================
var adminUsers = [], adminEditId = null;

function showAdmin() {
  if(!canAccess('admin')){ toast('Admin only','err'); return; }
  ['login-screen','app','vendor-screen','dashboard-screen','contractors-screen','suppliers-screen',
   'quality-screen','employees-screen','renewals-screen','company-docs-screen','loading',
   'petty-cash-screen','diag-screen','passwords-screen','leave-requests-screen',
   'employees-leave-screen','home-screen','admin-screen','knowledge-screen','expense-claims-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('admin-screen').style.display='flex';
  sessionStorage.setItem('mbb_screen','admin');
  loadAdminUsers();
}

async function loadAdminUsers() {
  var body = document.getElementById('admin-users-body');
  body.innerHTML='<div style="padding:20px;color:var(--txt3);font-size:13px">Loading…</div>';
  try {
    var res = await fetch(WORKER_URL+'/users?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    adminUsers = data.records || [];
    renderAdminUsers();
  } catch(err) { body.innerHTML='<div style="padding:20px;color:var(--red)">Failed to load users: '+err.message+'</div>'; }
}

function adminPwdDots(id) { return '<span id="upwd-'+id+'" data-pwd="" style="font-family:monospace;font-size:13px;color:var(--txt3)">••••••••</span><button onclick="adminTogglePwd(\''+id+'\')" style="background:none;border:none;cursor:pointer;font-size:11px;color:var(--txt3);margin-left:4px;padding:0 4px" id="upwd-btn-'+id+'">Show</button>'; }
function adminTogglePwd(id) {
  var span = document.getElementById('upwd-'+id);
  var btn  = document.getElementById('upwd-btn-'+id);
  if(btn.textContent==='Show'){ span.textContent=span.dataset.pwd; btn.textContent='Hide'; }
  else { span.textContent='••••••••'; btn.textContent='Show'; }
}

function renderAdminUsers() {
  var body = document.getElementById('admin-users-body');
  if(!adminUsers.length){ body.innerHTML='<div style="padding:20px;color:var(--txt3);font-size:13px">No users found.</div>'; return; }
  var roleCol = {admin:'var(--amber)',engineer:'var(--green)',viewer:'var(--txt3)'};
  var rows = adminUsers.map(function(r){
    var f = r.fields;
    var active = f['Active']===true;
    var role   = (f['Role']||'').toLowerCase();
    var col    = roleCol[role]||'var(--txt3)';
    return '<tr style="border-bottom:1px solid var(--bdr)">' +
      '<td style="padding:10px 14px;font-weight:500">'+e(f['Name']||'—')+'</td>'+
      '<td style="padding:10px 14px;font-family:monospace;font-size:13px;color:var(--txt2)">'+e(f['Username']||'—')+'</td>'+
      '<td style="padding:10px 14px" id="upwd-cell-'+r.id+'">'+adminPwdDots(r.id)+'</td>'+
      '<td style="padding:10px 14px"><span style="font-size:11px;font-weight:700;color:'+col+';text-transform:uppercase;letter-spacing:.5px">'+e(role)+'</span></td>'+
      '<td style="padding:10px 14px;text-align:center">'+
        '<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:'+(active?'var(--green)':'var(--red)')+'"></span>'+
      '</td>'+
      '<td style="padding:10px 14px;text-align:right">'+
        '<button class="btn-ghost" onclick="openUserModal(\''+r.id+'\')" style="font-size:12px;margin-right:6px">Edit</button>'+
        '<button class="btn-ghost" onclick="toggleUserActive(\''+r.id+'\','+(!active)+')" style="font-size:12px;color:'+(active?'var(--red)':'var(--green)')+'">'+
          (active?'Deactivate':'Activate')+
        '</button>'+
      '</td>'+
    '</tr>';
  }).join('');
  body.innerHTML = '<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--bdr);border-radius:8px">'+
    '<table style="width:100%;min-width:560px;border-collapse:collapse;font-size:14px">'+
    '<thead><tr style="border-bottom:2px solid var(--bdr2)">'+
      '<th style="padding:8px 14px;text-align:left;font-size:11px;color:var(--txt3);font-weight:600;text-transform:uppercase;letter-spacing:.5px">Name</th>'+
      '<th style="padding:8px 14px;text-align:left;font-size:11px;color:var(--txt3);font-weight:600;text-transform:uppercase;letter-spacing:.5px">Username</th>'+
      '<th style="padding:8px 14px;text-align:left;font-size:11px;color:var(--txt3);font-weight:600;text-transform:uppercase;letter-spacing:.5px">Password</th>'+
      '<th style="padding:8px 14px;text-align:left;font-size:11px;color:var(--txt3);font-weight:600;text-transform:uppercase;letter-spacing:.5px">Role</th>'+
      '<th style="padding:8px 14px;text-align:center;font-size:11px;color:var(--txt3);font-weight:600;text-transform:uppercase;letter-spacing:.5px">Active</th>'+
      '<th style="padding:8px 14px;white-space:nowrap"></th>'+
    '</thead><tbody>'+rows+'</tbody></table></div>';
  // Inject passwords into data-pwd after render (avoids escaping issues in onclick)
  adminUsers.forEach(function(r){
    var span = document.getElementById('upwd-'+r.id);
    if(span) span.dataset.pwd = r.fields['Password']||'';
  });
}

function openUserModal(id) {
  adminEditId = id;
  var r = id ? adminUsers.find(function(u){ return u.id===id; }) : null;
  var f = r ? r.fields : {};
  document.getElementById('user-modal-title').textContent = id ? 'Edit User' : 'Add User';
  document.getElementById('user-name').value     = f['Name']     || '';
  document.getElementById('user-username').value = f['Username'] || '';
  // Role select: match case-insensitively
  var role = (f['Role']||'engineer').toLowerCase();
  var roleEl = document.getElementById('user-role');
  for(var i=0;i<roleEl.options.length;i++){
    if(roleEl.options[i].value.toLowerCase()===role){ roleEl.selectedIndex=i; break; }
  }
  var pwdEl = document.getElementById('user-password');
  pwdEl.value = f['Password'] || '';
  pwdEl.type  = 'password';
  var eye = document.getElementById('user-pwd-eye');
  if(eye) eye.textContent = '👁';
  document.getElementById('user-active').checked = id ? (f['Active']===true) : true;
  document.getElementById('user-modal').style.display='flex';
}

function toggleUserPwdVis() {
  var el  = document.getElementById('user-password');
  var eye = document.getElementById('user-pwd-eye');
  if(el.type==='password'){ el.type='text'; if(eye) eye.textContent='🙈'; }
  else                    { el.type='password'; if(eye) eye.textContent='👁'; }
}

async function saveUser() {
  var name     = document.getElementById('user-name').value.trim();
  var username = document.getElementById('user-username').value.trim().toLowerCase();
  var roleRaw  = document.getElementById('user-role').value;
  // Capitalise to match Airtable Single Select options (Admin / Engineer / Viewer)
  var role     = roleRaw.charAt(0).toUpperCase() + roleRaw.slice(1).toLowerCase();
  var password = document.getElementById('user-password').value.trim();
  var active   = document.getElementById('user-active').checked;
  if(!name||!username||!password){ toast('Name, username and password are required','err'); return; }
  var btn = document.getElementById('user-modal-save');
  btn.disabled=true; btn.textContent='Saving…';
  try {
    var fields = {Name:name, Username:username, Role:role, Password:password, Active:active};
    var url    = adminEditId ? WORKER_URL+'/users/'+adminEditId : WORKER_URL+'/users';
    var method = adminEditId ? 'PATCH' : 'POST';
    var res = await fetch(url, {method:method, headers:getHeaders(), body:JSON.stringify({fields:fields})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    if(adminEditId) {
      adminUsers = adminUsers.map(function(u){ return u.id===adminEditId ? data : u; });
    } else {
      adminUsers.push(data);
    }
    document.getElementById('user-modal').style.display='none';
    toast(adminEditId ? 'User updated' : 'User added','ok');
    renderAdminUsers();
  } catch(err){ toast('Save failed: '+err.message,'err'); }
  finally { btn.disabled=false; btn.textContent='Save'; }
}

// ================================================================
// PRICE BOOK
// ================================================================
var pbRecords=[], pbLoaded=false, pbEditId=null, pbOppList=null;

async function loadPriceBook(){
  var tbody=document.getElementById('pb-tbody');
  if(tbody)tbody.innerHTML='<tr><td colspan="8" style="padding:40px;text-align:center;color:var(--txt3)">Loading…</td></tr>';
  var errEl=document.getElementById('pb-err');
  if(errEl){errEl.textContent='';errEl.style.display='none';}
  try{
    var records=[],offset=null;
    do{
      var url=WORKER_URL+'/price-book?pageSize=100'+(offset?'&offset='+encodeURIComponent(offset):'');
      var res=await fetch(url,{headers:getHeaders()});
      if(!res.ok)throw new Error('HTTP '+res.status);
      var data=await res.json();
      records=records.concat(data.records||[]);
      offset=data.offset||null;
    }while(offset);
    pbRecords=records.sort(function(a,b){
      var da=a.fields['QuoteDate']||'',db=b.fields['QuoteDate']||'';
      return db.localeCompare(da);
    });
    pbLoaded=true;
    renderPriceBook();
  }catch(err){
    if(errEl){errEl.textContent='Failed to load: '+err.message;errEl.style.display='block';}
  }
}

function renderPriceBook(){
  var oppSel=document.getElementById('pb-filter-opp');
  if(oppSel){
    var opps=[...new Set(pbRecords.map(function(r){return r.fields['OpportunityName']||'';}).filter(Boolean))].sort();
    var cv=oppSel.value;
    oppSel.innerHTML='<option value="">All Opportunities</option>'+opps.map(function(o){
      return '<option value="'+e(o)+'"'+(o===cv?' selected':'')+'>'+e(o)+'</option>';
    }).join('');
  }
  var schSel=document.getElementById('pb-filter-schedule');
  if(schSel){
    var scheds=[...new Set(pbRecords.map(function(r){return r.fields['Schedule']||'';}).filter(Boolean))].sort();
    var sv=schSel.value;
    schSel.innerHTML='<option value="">All Schedules</option>'+scheds.map(function(s){
      return '<option value="'+e(s)+'"'+(s===sv?' selected':'')+'>'+e(s)+'</option>';
    }).join('');
  }
  var sq=((document.getElementById('pb-search')||{value:''}).value||'').toLowerCase().trim();
  var of=(document.getElementById('pb-filter-opp')||{value:''}).value||'';
  var sf=(document.getElementById('pb-filter-schedule')||{value:''}).value||'';
  var recs=pbRecords.filter(function(r){
    var f=r.fields;
    if(of&&(f['OpportunityName']||'')!==of)return false;
    if(sf&&(f['Schedule']||'')!==sf)return false;
    if(sq){var all=[f['ItemCode'],f['Description'],f['QuoteRef'],f['OpportunityName'],f['Notes'],f['Unit']].join(' ').toLowerCase();if(all.indexOf(sq)===-1)return false;}
    return true;
  });
  var tbody=document.getElementById('pb-tbody');
  if(!tbody)return;
  if(recs.length===0){tbody.innerHTML='<tr><td colspan="8" style="padding:40px;text-align:center;color:var(--txt3)">'+(sq||of||sf?'No matching items.':'No items yet. Click "+ Add Item" to get started.')+'</td></tr>';return;}
  tbody.innerHTML=recs.map(function(r){
    var f=r.fields;
    var price=typeof f['UnitPrice']==='number'?f['UnitPrice'].toLocaleString('en-AE',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
    var desc=f['Description']||'—';
    var descShort=desc.length>90?desc.substring(0,90)+'…':desc;
    return '<tr data-pb-id="'+r.id+'">'
      +'<td style="font-family:monospace;font-size:12px;color:var(--txt2);white-space:nowrap">'+e(f['ItemCode']||'—')+'</td>'
      +'<td style="max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+e(desc)+'">'+e(descShort)+'</td>'
      +'<td style="color:var(--txt2);font-size:12px;white-space:nowrap">'+e(f['Unit']||'—')+'</td>'
      +'<td style="text-align:right;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums">AED '+e(price)+'</td>'
      +'<td style="font-family:monospace;font-size:12px;color:var(--txt2)">'+e(f['QuoteRef']||'—')+'</td>'
      +'<td style="font-size:12px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+e(f['OpportunityName']||'')+'">'+e(f['OpportunityName']||'—')+'</td>'
      +'<td style="font-size:12px;color:var(--txt2);white-space:nowrap">'+e(fmtDate(f['QuoteDate']))+'</td>'
      +'<td style="text-align:right;white-space:nowrap"><button class="icon-btn edit" data-pb-edit="'+r.id+'">'+IC_PENCIL+'</button><button class="icon-btn del" data-pb-del="'+r.id+'">'+IC_TRASH+'</button></td>'
      +'</tr>';
  }).join('');
  tbody.ondblclick=function(ev){var row=ev.target.closest('tr[data-pb-id]');if(row)showPbModal(row.dataset.pbId);};
  tbody.onclick=function(ev){
    var eb=ev.target.closest('[data-pb-edit]');var db=ev.target.closest('[data-pb-del]');
    if(eb){showPbModal(eb.dataset.pbEdit);return;}
    if(db){deletePbItem(db.dataset.pbDel);return;}
  };
}

async function showPbModal(id){
  pbEditId=id;
  var isNew=!id;
  document.getElementById('pb-modal-title').textContent=isNew?'Add Item':'Edit Item';
  var f=isNew?{}:(pbRecords.find(function(r){return r.id===id;})||{}).fields||{};
  document.getElementById('pbf-code').value       =f['ItemCode']||'';
  document.getElementById('pbf-desc').value       =f['Description']||'';
  document.getElementById('pbf-unit').value       =f['Unit']||'';
  document.getElementById('pbf-price').value      =f['UnitPrice']!=null?f['UnitPrice']:'';
  document.getElementById('pbf-schedule').value   =f['Schedule']||'';
  document.getElementById('pbf-quote-ref').value  =f['QuoteRef']||'';
  document.getElementById('pbf-quote-date').value =f['QuoteDate']||'';
  document.getElementById('pbf-notes').value      =f['Notes']||'';
  var db=document.getElementById('pb-modal-delete');
  if(db)db.style.display=isNew?'none':'inline-block';
  var oppSel=document.getElementById('pbf-opp');
  if(oppSel){
    oppSel.innerHTML='<option value="">Loading…</option>';
    if(!pbOppList){
      try{
        var records=[],offset=null;
        do{
          var url=WORKER_URL+'/?pageSize=100'+(offset?'&offset='+encodeURIComponent(offset):'');
          var res=await fetch(url,{headers:getHeaders()});
          var data=await res.json();
          records=records.concat(data.records||[]);
          offset=data.offset||null;
        }while(offset);
        pbOppList=records
          .filter(function(r){return r.fields[F.PROJECT];})
          .map(function(r){return{id:r.id,name:r.fields[F.PROJECT]||'',ref:r.fields[F.QUOTATION]||''};})
          .sort(function(a,b){return a.name.localeCompare(b.name);});
      }catch(err){oppSel.innerHTML='<option value="">-- Error loading --</option>';}
    }
    if(pbOppList){
      oppSel.innerHTML='<option value="">-- No opportunity --</option>'+pbOppList.map(function(o){
        var sel=(f['OpportunityId']===o.id)?' selected':'';
        return '<option value="'+e(o.id)+'" data-name="'+e(o.name)+'"'+sel+'>'+e(o.name)+(o.ref?' · '+o.ref:'')+'</option>';
      }).join('');
    }
  }
  document.getElementById('pb-modal').style.display='flex';
  setTimeout(function(){document.getElementById('pbf-desc').focus();},50);
}

function closePbModal(){
  document.getElementById('pb-modal').style.display='none';
  pbEditId=null;
}

async function savePbItem(){
  var desc=document.getElementById('pbf-desc').value.trim();
  var priceRaw=document.getElementById('pbf-price').value;
  var price=parseFloat(priceRaw);
  if(!desc){toast('Description is required','err');return;}
  if(priceRaw===''||isNaN(price)||price<0){toast('Enter a valid unit price','err');return;}
  var oppSel=document.getElementById('pbf-opp');
  var oppId=oppSel?oppSel.value:'';
  var oppOpt=oppSel&&oppId?oppSel.querySelector('option[value="'+CSS.escape(oppId)+'"]'):null;
  var oppName=oppOpt?(oppOpt.dataset.name||''):'';
  var fields={
    ItemCode:        document.getElementById('pbf-code').value.trim()||null,
    Description:     desc,
    Unit:            document.getElementById('pbf-unit').value.trim()||null,
    UnitPrice:       price,
    Schedule:        document.getElementById('pbf-schedule').value.trim()||null,
    QuoteRef:        document.getElementById('pbf-quote-ref').value.trim()||null,
    QuoteDate:       document.getElementById('pbf-quote-date').value||null,
    Notes:           document.getElementById('pbf-notes').value.trim()||null,
    OpportunityId:   oppId||null,
    OpportunityName: oppName||null
  };
  if(!pbEditId){Object.keys(fields).forEach(function(k){if(fields[k]===null)delete fields[k];});}
  var btn=document.getElementById('pb-modal-save');
  btn.disabled=true;btn.textContent='Saving…';
  try{
    var url=pbEditId?WORKER_URL+'/price-book/'+pbEditId:WORKER_URL+'/price-book';
    var method=pbEditId?'PATCH':'POST';
    var res=await fetch(url,{method:method,headers:getHeaders(),body:JSON.stringify({fields:fields})});
    if(!res.ok)throw new Error('HTTP '+res.status);
    var data=await res.json();
    if(pbEditId){pbRecords=pbRecords.map(function(r){return r.id===pbEditId?data:r;});}
    else{pbRecords.unshift(data);}
    closePbModal();
    renderPriceBook();
    toast(pbEditId?'Item updated':'Item added','ok');
  }catch(err){toast('Save failed: '+err.message,'err');}
  finally{btn.disabled=false;btn.textContent='Save';}
}

async function deletePbItem(id){
  var rec=pbRecords.find(function(r){return r.id===id;});
  var desc=rec?(rec.fields['Description']||'this item').substring(0,60):'this item';
  if(!confirm('Delete "'+desc+'"?'))return;
  closePbModal();
  try{
    var res=await fetch(WORKER_URL+'/price-book/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok)throw new Error('HTTP '+res.status);
    pbRecords=pbRecords.filter(function(r){return r.id!==id;});
    renderPriceBook();
    toast('Item deleted','ok');
  }catch(err){toast('Delete failed: '+err.message,'err');}
}

async function toggleUserActive(id, active) {
  try {
    var res = await fetch(WORKER_URL+'/users/'+id, {method:'PATCH', headers:getHeaders(), body:JSON.stringify({fields:{Active:active}})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    adminUsers = adminUsers.map(function(u){ return u.id===id ? data : u; });
    toast(active ? 'User activated' : 'User deactivated','ok');
    renderAdminUsers();
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

// ── Admin tabs ────────────────────────────────────────────────────
function adminShowTab(tab) {
  ['admin-tab-users','admin-tab-perms','admin-tab-payment-terms','admin-tab-tools'].forEach(function(t){
    var btn = document.getElementById('admintab-'+t.replace('admin-tab-',''));
    var pnl = document.getElementById(t);
    var active = t.replace('admin-tab-','') === tab;
    if(btn){ btn.style.fontWeight=active?'700':'400'; btn.style.borderBottom=active?'2px solid var(--blue)':'2px solid transparent'; btn.style.color=active?'var(--blue)':'var(--txt3)'; }
    if(pnl) pnl.style.display=active?'':'none';
  });
  if(tab==='perms') loadPermissionsGrid();
  if(tab==='payment-terms') adminLoadPaymentTerms();
}

async function adminSendDailyReport() {
  var btn = document.getElementById('admin-send-daily-btn');
  var status = document.getElementById('admin-send-daily-status');
  if(btn) btn.disabled = true;
  if(status) status.textContent = 'Sending…';
  try {
    var res = await fetch(WORKER_URL+'/send-daily-report', {method:'POST', headers:getHeaders()});
    var data = await res.json();
    if(!res.ok) throw new Error(data.error || 'HTTP '+res.status);
    if(status) { status.textContent = 'Sent ✓'; status.style.color = 'var(--green)'; }
    setTimeout(function(){ if(status){ status.textContent=''; status.style.color='var(--txt3)'; } }, 4000);
  } catch(err) {
    if(status) { status.textContent = 'Failed: '+err.message; status.style.color = 'var(--red)'; }
  } finally {
    if(btn) btn.disabled = false;
  }
}

// ── Payment Terms admin ───────────────────────────────────────────
var pendingPTDeleteId = null;

async function adminLoadPaymentTerms() {
  var body = document.getElementById('admin-payment-terms-body');
  if(body) body.innerHTML = '<div style="padding:20px;color:var(--txt3);font-size:13px">Loading…</div>';
  await loadPaymentTerms();
  renderPaymentTermsAdmin();
}

function renderPaymentTermsAdmin() {
  var body = document.getElementById('admin-payment-terms-body');
  if(!body) return;
  if(!paymentTermsRecords.length) {
    body.innerHTML = '<div style="padding:20px;color:var(--txt3);font-size:13px">No payment terms yet. Add one above.</div>';
    return;
  }
  body.innerHTML = '<div style="border:1px solid var(--bdr);border-radius:8px;overflow:hidden">' +
    paymentTermsRecords.map(function(r, i) {
      var term = r.fields['Payment_Terms'] || '—';
      var bdr  = i < paymentTermsRecords.length - 1 ? 'border-bottom:1px solid var(--bdr);' : '';
      return '<div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;'+bdr+'">' +
        '<span style="font-size:14px;color:var(--txt)">'+e(term)+'</span>' +
        '<button class="icon-btn del" onclick="deletePaymentTerm(\''+r.id+'\')" title="Remove" style="opacity:1;flex-shrink:0">'+IC_TRASH+'</button>' +
        '</div>';
    }).join('') +
    '</div>';
}

async function addPaymentTerm() {
  var input = document.getElementById('admin-pt-input');
  var term  = input ? input.value.trim() : '';
  if(!term) { toast('Enter a payment term', 'err'); return; }
  var btn = document.getElementById('admin-pt-add-btn');
  if(btn) { btn.disabled=true; btn.textContent='Adding…'; }
  try {
    var res = await fetch(WORKER_URL+'/payment-terms', {
      method: 'POST', headers: getHeaders(),
      body: JSON.stringify({fields: {'Payment_Terms': term}})
    });
    if(!res.ok) throw new Error('HTTP '+res.status);
    if(input) input.value = '';
    toast('Payment term added', 'ok');
    adminLoadPaymentTerms();
  } catch(err) {
    toast('Failed: '+err.message, 'err');
  } finally {
    if(btn) { btn.disabled=false; btn.textContent='Add'; }
  }
}

function deletePaymentTerm(id) {
  var rec = paymentTermsRecords.find(function(r){ return r.id===id; });
  var term = rec ? (rec.fields['Payment_Terms']||'this payment term') : 'this payment term';
  pendingPTDeleteId = id;
  document.getElementById('confirm-title').textContent = 'Remove payment term?';
  document.getElementById('confirm-body').innerHTML = 'This will remove <b>'+e(term)+'</b> from the list.<br><br>This cannot be undone.';
  document.getElementById('confirm-modal').style.display = 'flex';
}

async function confirmDeletePaymentTerm() {
  if(!pendingPTDeleteId) return;
  var id = pendingPTDeleteId; pendingPTDeleteId = null;
  closeConfirm();
  try {
    var res = await fetch(WORKER_URL+'/payment-terms/'+id, {method:'DELETE', headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    toast('Payment term removed', 'ok');
    adminLoadPaymentTerms();
  } catch(err) {
    toast('Failed: '+err.message, 'err');
  }
}

// ── Permissions grid ──────────────────────────────────────────────
var PERM_ROLES = ['Engineer','Viewer','Finance'];

async function loadPermissionsGrid() {
  var body = document.getElementById('admin-perms-body');
  if(!body) return;
  body.innerHTML='<div style="padding:20px;color:var(--txt3);font-size:13px">Loading…</div>';
  try {
    var res  = await fetch(WORKER_URL+'/role-permissions?pageSize=100', {headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data = await res.json();
    // Also refresh in-memory rolePermissions
    (data.records||[]).forEach(function(r){
      var key = r.fields['Screen'];
      if(key && rolePermissions) {
        rolePermissions[key] = {id:r.id, label:r.fields['Label']||key, section:r.fields['Section']||'',
          engineer:r.fields['Engineer']===true, viewer:r.fields['Viewer']===true, finance:r.fields['Finance']===true};
      }
    });
    renderPermissionsGrid(data.records||[]);
  } catch(err){ body.innerHTML='<div style="padding:20px;color:var(--red)">Failed: '+err.message+'</div>'; }
}

function renderPermissionsGrid(records) {
  var body = document.getElementById('admin-perms-body');
  if(!body) return;
  var sections = {};
  records.forEach(function(r){
    var sec = r.fields['Section']||'Other';
    if(!sections[sec]) sections[sec]=[];
    sections[sec].push(r);
  });
  var colSt = 'padding:8px 12px;text-align:center;font-size:11px;color:var(--txt3);font-weight:600;text-transform:uppercase;letter-spacing:.5px;white-space:nowrap;width:72px';
  var html = '<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--bdr);border-radius:8px">'+
    '<table style="width:100%;min-width:480px;border-collapse:collapse;font-size:14px">'+
    '<thead><tr style="border-bottom:2px solid var(--bdr2)">'+
      '<th style="padding:8px 16px;text-align:left;font-size:11px;color:var(--txt3);font-weight:600;text-transform:uppercase;letter-spacing:.5px">Screen</th>'+
      '<th style="'+colSt+'">Admin</th>'+
      PERM_ROLES.map(function(r){ return '<th style="'+colSt+'">'+r+'</th>'; }).join('')+
    '</tr></thead><tbody>';
  Object.keys(sections).forEach(function(sec){
    html += '<tr><td colspan="'+(2+PERM_ROLES.length)+'" style="padding:8px 16px 4px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:var(--txt3);background:var(--bg2)">'+e(sec)+'</td></tr>';
    sections[sec].forEach(function(r){
      var f = r.fields;
      html += '<tr style="border-bottom:1px solid var(--bdr)">'+
        '<td style="padding:10px 16px;font-weight:500">'+e(f['Label']||f['Screen']||'—')+'</td>'+
        '<td style="text-align:center;padding:10px 12px"><input type="checkbox" checked disabled style="width:15px;height:15px;accent-color:var(--green);opacity:.4;cursor:not-allowed"></td>'+
        PERM_ROLES.map(function(role){
          var checked = f[role]===true;
          return '<td style="text-align:center;padding:10px 12px">'+
            '<input type="checkbox" '+(checked?'checked':'')+' data-perm-id="'+r.id+'" data-perm-role="'+role+'" onchange="savePermission(this)" style="width:15px;height:15px;accent-color:var(--blue);cursor:pointer">'+
          '</td>';
        }).join('')+
      '</tr>';
    });
  });
  html += '</tbody></table></div>';
  body.innerHTML = html;
}

async function savePermission(checkbox) {
  var id   = checkbox.dataset.permId;
  var role = checkbox.dataset.permRole;
  var val  = checkbox.checked;
  checkbox.disabled = true;
  try {
    var fields = {}; fields[role] = val;
    var res = await fetch(WORKER_URL+'/role-permissions/'+id, {method:'PATCH', headers:getHeaders(), body:JSON.stringify({fields:fields})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    // Update in-memory cache
    await loadPermissions();
    applyRoleRestrictions();
  } catch(err){ toast('Save failed: '+err.message,'err'); checkbox.checked=!val; }
  finally { checkbox.disabled=false; }
}

document.addEventListener("DOMContentLoaded",async function(){
  ["login-user","login-pwd"].forEach(function(id){
    var el=document.getElementById(id);
    if(el)el.addEventListener("keydown",function(ev){if(ev.key==="Enter")document.querySelector(".lbtn").click();});
  });
  // Pre-fill remembered credentials
  var savedUser=localStorage.getItem('mbb_remember_user');
  var savedPwd =localStorage.getItem('mbb_remember_pwd');
  if(savedUser && savedPwd) {
    var uEl=document.getElementById('login-user');
    var pEl=document.getElementById('login-pwd');
    var rEl=document.getElementById('login-remember');
    if(uEl) uEl.value=savedUser;
    if(pEl) pEl.value=savedPwd;
    if(rEl) rEl.checked=true;
  }
  var vEl=document.getElementById('app-version');
  if(vEl) vEl.textContent=APP_VERSION;
  var lt=document.getElementById('login-title');
  if(lt){var sv=(APP_VERSION.match(/v\d+\.\d+/)||[''])[0];lt.textContent='Operations Portal '+sv;}
  var hv=document.getElementById('home-version');
  if(hv) hv.textContent=APP_VERSION;
  document.querySelectorAll('.top-bar .app-nav-wrap').forEach(function(navWrap){
    if(navWrap.closest('#home-screen')) return; // home screen uses #home-version instead
    var ver=document.createElement('span');
    ver.style.cssText='font-size:10px;color:rgba(255,255,255,0.45);font-family:monospace;letter-spacing:.4px;margin-right:8px;align-self:center;white-space:nowrap';
    ver.textContent=APP_VERSION;
    navWrap.parentNode.insertBefore(ver,navWrap);
  });
  // Copy logo to screens that use nav-logo placeholder
  var srcLogoEl = document.querySelector('#employees-leave-screen .top-bar img') || document.querySelector('#petty-cash-screen .top-bar img');
  if(srcLogoEl) document.querySelectorAll('.nav-logo').forEach(function(img){ img.src = srcLogoEl.src; });
  // Theme toggle button
  var themeBtn=document.createElement('button');
  themeBtn.id='theme-toggle';
  themeBtn.onclick=toggleTheme;
  document.body.appendChild(themeBtn);
  applyTheme(localStorage.getItem('mbb_theme')==='dark');
  var fsCtrl=document.createElement('div');
  fsCtrl.id='font-size-ctrl';
  fsCtrl.innerHTML='<button class="fs-minus" onclick="changeFontSize(-'+ZOOM_STEP+')" title="Decrease text size">A−</button><span class="fs-label">100%</span><button class="fs-plus" onclick="changeFontSize('+ZOOM_STEP+')" title="Increase text size">A+</button>';
  document.body.appendChild(fsCtrl);
  applyZoom(parseFloat(localStorage.getItem('mbb_zoom')||'1'));
  // Auto-login if cached — runs here so all global arrays are initialised before any show* call
  if(appPassword && currentUser) {
    HEADERS['X-App-Password']=appPassword;
    document.getElementById('login-screen').style.display='none';
    // Fetch permissions if not cached from a previous session load
    if(!rolePermissions) { await loadPermissions(); }
    loadUserNamesForSelect();
    applyRoleRestrictions();
    var lastScreen = sessionStorage.getItem('mbb_screen') || 'home';
    if(lastScreen === 'opportunities')  showOpportunities();
    else if(lastScreen === 'vendors')       showVendors();
    else if(lastScreen === 'dashboard')     showDashboard();
    else if(lastScreen === 'contractors')   showContractors();
    else if(lastScreen === 'suppliers')     showSuppliers();
    else if(lastScreen === 'quality')       showQualityObjectives();
    else if(lastScreen === 'employees')     showEmployees();
    else if(lastScreen === 'renewals')      showRenewals();
    else if(lastScreen === 'company-docs')  showCompanyDocs();
    else if(lastScreen === 'petty-cash')    showPettyCash();
    else if(lastScreen === 'passwords')     showPasswords();
    else if(lastScreen === 'employee-leave') showEmployeeLeave();
    else if(lastScreen === 'leave-requests') showLeaveRequests();
    else if(lastScreen === 'admin')          showAdmin();
    else if(lastScreen === 'knowledge')      showKnowledge();
    else if(lastScreen === 'experiences')    showExperiences();
    else if(lastScreen === 'projects')       showProjects();
    else showHome();
  } else {
    sessionStorage.removeItem('mbb_pwd');
    sessionStorage.removeItem('mbb_user');
    document.getElementById('login-screen').style.display='flex';
  }
});

// ══ KNOWLEDGE BASE ════════════════════════════════════════════════════════════

var knowledgeRecords = [];
var knowledgeLoaded  = false;
var knEditId         = null;
var knFilterCat      = '';

function showKnowledge() {
  if(!canAccess('knowledge')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','knowledge');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen',
   'loading','petty-cash-screen','diag-screen','passwords-screen','leave-requests-screen',
   'admin-screen','employees-leave-screen','price-book-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('knowledge-screen').style.display='flex';
  if(!knowledgeLoaded) loadKnowledge(); else renderKnowledge();
}

async function loadKnowledge() {
  var list=document.getElementById('kn-list');
  if(list) list.innerHTML='<div style="padding:60px;text-align:center;color:var(--txt3)">Loading…</div>';
  try {
    var res=await fetch(WORKER_URL+'/knowledge?pageSize=200',{headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data=await res.json();
    knowledgeRecords=data.records||[];
    knowledgeLoaded=true;
    renderKnowledge();
  } catch(err) {
    var list=document.getElementById('kn-list');
    if(list) list.innerHTML='<div style="padding:20px;color:var(--red)">Failed to load: '+err.message+'</div>';
  }
}

function renderKnowledge() {
  var list  =document.getElementById('kn-list');
  var cntEl =document.getElementById('kn-count');
  if(!list) return;
  var searchQ=((document.getElementById('kn-search')||{}).value||'').toLowerCase().trim();

  var recs=knowledgeRecords.filter(function(r){
    if(knFilterCat && r.fields['category']!==knFilterCat) return false;
    if(searchQ){
      var hay=[(r.fields['title']||''),(r.fields['description']||''),(r.fields['subcategory']||'')].join(' ').toLowerCase();
      if(hay.indexOf(searchQ)===-1) return false;
    }
    return true;
  });

  recs.sort(function(a,b){
    var so=(a.fields['sort_order']||0)-(b.fields['sort_order']||0);
    if(so!==0) return so;
    return (a.fields['title']||'').localeCompare(b.fields['title']||'');
  });

  if(cntEl) cntEl.textContent=recs.length+' article'+(recs.length===1?'':'s');

  if(!recs.length){
    list.innerHTML='<div style="padding:60px;text-align:center;color:var(--txt3)">No articles found</div>';
    return;
  }

  var coOrder=['BSAA','PS','SENCAP','SENTINEL','GENERAL'];
  var coColors={
    'BSAA':    {bg:'#f5e6e8',txt:'#7a1c24',bdr:'#d4a0a6'},
    'PS':      {bg:'#e8f0fb',txt:'#1a56a8',bdr:'#9db8e8'},
    'SENCAP':  {bg:'#e6f4ea',txt:'#1e6b3a',bdr:'#8fccaa'},
    'SENTINEL':{bg:'#fff3e0',txt:'#b35c00',bdr:'#f0c070'},
    'GENERAL': {bg:'#f4f4f4',txt:'#555',   bdr:'#ccc'},
  };

  // Group: company → category → articles
  var byCompany={};
  recs.forEach(function(r){
    var co=r.fields['company']||'GENERAL';
    var cat=r.fields['category']||'General';
    if(!byCompany[co]) byCompany[co]={};
    if(!byCompany[co][cat]) byCompany[co][cat]=[];
    byCompany[co][cat].push(r);
  });

  // Render in fixed company order, then alphabetical category
  var companies=coOrder.filter(function(c){ return byCompany[c]; });
  Object.keys(byCompany).forEach(function(c){ if(coOrder.indexOf(c)===-1) companies.push(c); });

  var html='';
  companies.forEach(function(co,ci){
    var clr=coColors[co]||coColors['GENERAL'];
    html+='<div style="margin-top:'+(ci>0?'18px':'2px')+';margin-bottom:6px;padding:7px 14px;border-radius:var(--r);background:'+clr.bg+';border-left:4px solid '+clr.bdr+';display:flex;align-items:center;gap:10px">'+
      '<span style="font-weight:700;font-size:12px;font-family:monospace;color:'+clr.txt+';text-transform:uppercase;letter-spacing:.6px">'+e(co)+'</span>'+
      '<span style="font-size:11px;color:'+clr.txt+';opacity:.7">'+Object.values(byCompany[co]).reduce(function(s,a){return s+a.length;},0)+' article'+(Object.values(byCompany[co]).reduce(function(s,a){return s+a.length;},0)===1?'':'s')+'</span>'+
    '</div>';
    var cats=Object.keys(byCompany[co]).sort();
    cats.forEach(function(cat){
      if(cats.length>1) html+='<div style="font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:var(--txt3);font-family:monospace;padding:6px 2px 3px;margin-bottom:2px">'+e(cat)+'</div>';
      byCompany[co][cat].forEach(function(r){
        var f=r.fields;
        var hasUrl =!!(f['url']  && f['url'].trim());
        var hasBody=!!(f['body'] && f['body'].trim());
        html+='<div style="background:var(--bg2);border:1px solid var(--bdr2);border-radius:var(--r);padding:7px 12px;margin-bottom:3px;display:flex;align-items:center;gap:10px">'+
          '<div style="flex:1;min-width:0">'+
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">'+
          '<span style="font-weight:600;font-size:13px;color:var(--txt)">'+e(f['title']||'Untitled')+'</span>'+
          (f['subcategory']?'<span style="font-size:10px;padding:1px 7px;border-radius:10px;background:var(--blue-bg);color:var(--blue);font-family:monospace;white-space:nowrap">'+e(f['subcategory'])+'</span>':'')+
          (f['description']?'<span style="font-size:12px;color:var(--txt3);overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:480px">'+e(f['description'])+'</span>':'')+
          '</div>'+
          '</div>'+
          '<div style="display:flex;gap:6px;align-items:center;flex-shrink:0">'+
          (hasBody?'<button class="btn-ghost" style="font-size:12px;padding:3px 9px" onclick="openKnReader(\''+r.id+'\')">Read</button>':'')+
          (hasUrl?'<a href="'+e(f['url'])+'" target="_blank" rel="noopener" class="btn-ghost" style="font-size:12px;padding:3px 9px;text-decoration:none;display:inline-flex;align-items:center">Open ↗</a>':'')+
          '<button class="icon-btn edit" onclick="openKnModal(\''+r.id+'\')" style="opacity:1">'+IC_PENCIL+'</button>'+
          '<button class="icon-btn del"  onclick="deleteKnArticle(\''+r.id+'\')" style="opacity:1">'+IC_TRASH+'</button>'+
          '</div>'+
        '</div>';
      });
    });
  });
  list.innerHTML=html;
}

function setKnCat(cat) {
  knFilterCat=cat;
  document.querySelectorAll('.kn-cat-btn').forEach(function(b){
    var on=b.dataset.cat===cat;
    b.style.background=on?'var(--blue-bg)':'transparent';
    b.style.color=on?'var(--blue)':'var(--txt2)';
    b.style.fontWeight=on?'600':'400';
  });
  renderKnowledge();
}

function openKnReader(id) {
  var r=knowledgeRecords.find(function(x){return x.id===id;});
  if(!r) return;
  var f=r.fields;
  document.getElementById('kn-reader-title').textContent=f['title']||'';
  document.getElementById('kn-reader-body').innerHTML=marked.parse(f['body']||'');
  var linkBtn=document.getElementById('kn-reader-link');
  if(f['url']&&f['url'].trim()){ linkBtn.href=f['url']; linkBtn.style.display='inline-flex'; }
  else { linkBtn.style.display='none'; }
  document.getElementById('kn-reader-modal').style.display='flex';
}

function closeKnReader(){
  document.getElementById('kn-reader-modal').style.display='none';
}

function openKnModal(id) {
  knEditId=id||null;
  var isNew=!id;
  document.getElementById('kn-modal-title').textContent=isNew?'Add Article':'Edit Article';
  var f=isNew?{}:(knowledgeRecords.find(function(r){return r.id===id;})||{}).fields||{};
  document.getElementById('knf-title').value       =f['title']||'';
  document.getElementById('knf-category').value    =f['category']||'Employee Services';
  document.getElementById('knf-subcategory').value =f['subcategory']||'';
  document.getElementById('knf-company').value     =f['company']||'';
  document.getElementById('knf-description').value =f['description']||'';
  document.getElementById('knf-url').value         =f['url']||'';
  document.getElementById('knf-body').value        =f['body']||'';
  document.getElementById('kn-modal').style.display='flex';
  setTimeout(function(){ document.getElementById('knf-title').focus(); },50);
}

function closeKnModal(){
  document.getElementById('kn-modal').style.display='none';
  knEditId=null;
}

async function saveKnArticle() {
  var title=document.getElementById('knf-title').value.trim();
  if(!title){ document.getElementById('knf-title').focus(); return; }
  var fields={
    title:       title,
    category:    document.getElementById('knf-category').value||'Employee Services',
    subcategory: document.getElementById('knf-subcategory').value.trim()||null,
    company:     document.getElementById('knf-company').value.trim()||null,
    description: document.getElementById('knf-description').value.trim()||null,
    url:         document.getElementById('knf-url').value.trim()||null,
    body:        document.getElementById('knf-body').value.trim()||null,
  };
  var savedId=knEditId;
  closeKnModal();
  setSave('saving');
  try {
    if(savedId){
      var res=await fetch(WORKER_URL+'/knowledge/'+savedId,{method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields})});
      if(!res.ok) throw new Error('HTTP '+res.status);
      var idx=knowledgeRecords.findIndex(function(r){return r.id===savedId;});
      if(idx!==-1) knowledgeRecords[idx].fields=Object.assign({},knowledgeRecords[idx].fields,fields);
    } else {
      var res=await fetch(WORKER_URL+'/knowledge',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields})});
      if(!res.ok) throw new Error('HTTP '+res.status);
      var created=await res.json();
      knowledgeRecords.push({id:created.id,fields:fields});
    }
    setSave('saved');
    renderKnowledge();
  } catch(err){
    setSave('err');
    toast('Save failed: '+err.message,'err');
  }
}

async function deleteKnArticle(id) {
  if(!confirm('Delete this article?')) return;
  setSave('saving');
  try {
    var res=await fetch(WORKER_URL+'/knowledge/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    knowledgeRecords=knowledgeRecords.filter(function(r){return r.id!==id;});
    setSave('saved');
    renderKnowledge();
  } catch(err){
    setSave('err');
    toast('Delete failed: '+err.message,'err');
  }
}

// ══ EXPENSE CLAIMS ════════════════════════════════════════════════════════

var ecRecords = [];
var ecLoaded  = false;
var ecFormId  = null;
var ecPendingOpenId = null;

function goToExpenseClaim(id) {
  if(!id) return;
  ecPendingOpenId = id;
  showExpenseClaims();
}

var EC_TYPES = ['FE','EB','GRN'];
var EC_STATUS_LABEL = {draft:'Draft',submitted:'Submitted',verified:'Verified',approved:'Approved'};
var EC_STATUS_COLOR = {draft:'var(--txt3)',submitted:'var(--amber)',verified:'var(--blue)',approved:'var(--green)'};

function showExpenseClaims() {
  if(!canAccess('expense-claims')){ toast('Access restricted','err'); return; }
  sessionStorage.setItem('mbb_screen','expense-claims');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen',
   'loading','petty-cash-screen','diag-screen','passwords-screen','leave-requests-screen',
   'admin-screen','employees-leave-screen','price-book-screen','knowledge-screen','experiences-screen','projects-screen','proj-detail-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('expense-claims-screen').style.display='flex';
  if(!ecLoaded) loadExpenseClaims(); else { renderExpenseClaims(); if(ecPendingOpenId){ var _pid=ecPendingOpenId; ecPendingOpenId=null; openClaimForm(_pid); } }
}

async function loadExpenseClaims() {
  var tbody=document.getElementById('ec-tbody');
  if(tbody) tbody.innerHTML='<tr><td colspan="7" style="padding:40px;text-align:center;color:var(--txt3)">Loading…</td></tr>';
  try {
    var res=await fetch(WORKER_URL+'/expense-claims?pageSize=200',{headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data=await res.json();
    ecRecords=data.records||[];
    ecLoaded=true;
    renderExpenseClaims();
    if(ecPendingOpenId){ var _pid=ecPendingOpenId; ecPendingOpenId=null; openClaimForm(_pid); }
  } catch(err){
    if(tbody) tbody.innerHTML='<tr><td colspan="7" style="padding:20px;color:var(--red)">Failed: '+err.message+'</td></tr>';
  }
}

function renderExpenseClaims() {
  var tbody=document.getElementById('ec-tbody');
  var cntEl=document.getElementById('ec-count');
  var sumEl=document.getElementById('ec-summary');
  if(!tbody) return;
  var isAdminFin=(userRole==='admin'||userRole==='finance');
  var filterStatus=((document.getElementById('ec-filter-status')||{}).value)||'';
  var searchQ=(((document.getElementById('ec-search')||{}).value)||'').toLowerCase().trim();
  var recs=ecRecords.filter(function(r){
    var f=r.fields;
    if(!isAdminFin && f['Created By']!==userName) return false;
    if(filterStatus && f['Status']!==filterStatus) return false;
    if(searchQ && [f['Employee Name'],f['Entity'],f['Notes']].join(' ').toLowerCase().indexOf(searchQ)===-1) return false;
    return true;
  }).sort(function(a,b){
    return new Date(b.fields['Created At']||0)-new Date(a.fields['Created At']||0);
  });
  if(cntEl) cntEl.textContent=recs.length+' claim'+(recs.length===1?'':'s');
  if(sumEl){
    var ct={draft:0,submitted:0,verified:0,approved:0};
    recs.forEach(function(r){ var s=r.fields['Status']||'draft'; if(ct[s]!==undefined) ct[s]++; });
    sumEl.innerHTML=[
      {label:'Total',val:recs.length,cls:''},
      {label:'Draft',val:ct.draft,cls:''},
      {label:'Submitted',val:ct.submitted,cls:ct.submitted>0?'process':''},
      {label:'Approved',val:ct.approved,cls:ct.approved>0?'green':''},
    ].map(function(k){
      return '<div class="dash-kpi '+k.cls+'" style="padding:10px 14px;flex:0;min-width:80px;text-align:center">'+
        '<div class="dash-kpi-lbl">'+k.label+'</div><div class="dash-kpi-val" style="font-size:22px">'+k.val+'</div></div>';
    }).join('');
  }
  if(!recs.length){
    tbody.innerHTML='<tr><td colspan="7" style="padding:40px;text-align:center;color:var(--txt3)">No expense claims found</td></tr>';
    return;
  }
  var fmt2=function(n){ return n?parseFloat(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'; };
  tbody.innerHTML=recs.map(function(r){
    var f=r.fields;
    var submDate=f['Created At']?new Date(f['Created At']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—';
    var from=f['Period From']?new Date(f['Period From']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—';
    var to=f['Period To']?new Date(f['Period To']).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—';
    var st=f['Status']||'draft';
    var stBadge='<span style="font-size:10px;font-weight:700;text-transform:uppercase;padding:2px 8px;border-radius:20px;background:var(--bg2);color:'+EC_STATUS_COLOR[st]+'">'+
      (EC_STATUS_LABEL[st]||st)+'</span>';
    var pm=f['Payment Method']||'Cash';
    var pmBadge=pm==='Credit Card'
      ? '<span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:20px;background:#fff3cd;color:#856404;margin-left:4px">&#x1F4B3; Credit Card</span>'
      : '<span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:20px;background:#d1e7dd;color:#0a4e2a;margin-left:4px">&#x1F4B5; Cash</span>';
    var canVerify=(userRole==='admin'||userRole==='finance')&&st==='submitted';
    var canApprove=(userRole==='admin'||userRole==='finance')&&st==='verified';
    var canEdit=st==='draft'&&(isAdminFin||f['Created By']===userName);
    var total=f['Total Amount']?'AED '+fmt2(f['Total Amount']):'—';
    return '<tr style="border-bottom:1px solid var(--bdr);cursor:pointer" ondblclick="openClaimForm(\''+r.id+'\')">'+
      '<td style="padding:10px 12px;font-weight:500">'+e(f['Employee Name']||'—')+'</td>'+
      '<td style="padding:8px;font-size:12px;color:var(--txt2);white-space:nowrap">'+submDate+'</td>'+
      '<td style="padding:8px"><span style="font-size:10px;padding:2px 8px;border-radius:20px;background:var(--blue-bg);color:var(--blue);font-weight:600;font-family:monospace">'+e(f['Entity']||'—')+'</span></td>'+
      '<td style="padding:8px;font-size:12px;color:var(--txt2);white-space:nowrap">'+from+' – '+to+'</td>'+
      '<td style="padding:8px;font-family:monospace;font-size:12px;text-align:right;white-space:nowrap">'+total+'</td>'+
      '<td style="padding:8px">'+stBadge+pmBadge+'</td>'+
      '<td style="padding:6px 8px;text-align:right;white-space:nowrap">'+
        (canEdit?'<button class="icon-btn edit" onclick="event.stopPropagation();openClaimForm(\''+r.id+'\')">'+IC_PENCIL+'</button>':'')+
        (canVerify?'<button class="btn-sec" style="font-size:11px;padding:4px 10px;margin-right:4px" onclick="event.stopPropagation();ecVerify(\''+r.id+'\')">Verify</button>':'')+
        (canApprove?'<button class="btn-sec" style="font-size:11px;padding:4px 10px;margin-right:4px" onclick="event.stopPropagation();ecApprove(\''+r.id+'\')">Approve</button>':'')+
        '<button class="icon-btn" onclick="event.stopPropagation();openClaimForm(\''+r.id+'\')" style="opacity:.7">'+IC_DOCS+'</button>'+
        '<button class="icon-btn" onclick="event.stopPropagation();duplicateClaim(\''+r.id+'\')" title="Duplicate" style="opacity:.7">&#128203;</button>'+
        (userRole==='admin'||st==='draft'?'<button class="icon-btn" onclick="event.stopPropagation();deleteClaim(\''+r.id+'\')" title="Delete" style="opacity:.7;color:#c0392b">&#128465;</button>':'')+
      '</td>'+
    '</tr>';
  }).join('');
}

// ── Claim form ────────────────────────────────────────────────────────────

async function openClaimForm(id) {
  ecFormId=id||null;
  var overlay=document.getElementById('ec-form-overlay');
  var titleEl=document.getElementById('ec-form-title');

  // Load opportunities for project dropdown if not yet loaded
  if(!items.length) {
    try {
      var oRes=await fetch(WORKER_URL+'/?pageSize=200',{headers:getHeaders()});
      var oData=await oRes.json();
      allRecords=(oData.records||[]);
      parseItems();
    } catch(oErr){ /* silent */ }
  }

  // Populate employee select
  if(!empRecords.length) {
    try {
      var eRes=await fetch(WORKER_URL+'/employees?pageSize=100',{headers:getHeaders()});
      var eData=await eRes.json(); empRecords=eData.records||[];
    } catch(eErr){ /* silent */ }
  }
  var empSel=document.getElementById('ecf-employee');
  var empNames=[];
  if(empSel) {
    empNames=empRecords.map(function(r){return r.fields['Employee Name']||'';}).filter(Boolean).sort();
    empSel.innerHTML='<option value="">— Select Employee —</option>'+
      empNames.map(function(n){return '<option value="'+e(n)+'">'+e(n)+'</option>';}).join('');
    empSel.disabled=(userRole!=='admin');
  }

  if(!id) {
    if(titleEl) titleEl.textContent='New Expense Claim';
    if(empSel) {
      // If current user's name isn't in the employee list, add it so the select can hold the value
      if(userName && empNames.indexOf(userName)===-1) {
        var uOpt=document.createElement('option'); uOpt.value=userName; uOpt.textContent=userName;
        empSel.appendChild(uOpt);
      }
      empSel.value=userName||'';
    }
    document.getElementById('ecf-entity').value='';
    document.getElementById('ecf-from').value='';
    document.getElementById('ecf-to').value='';
    document.getElementById('ecf-payment-method').value='Cash';
    document.getElementById('ecf-notes').value='';
    document.getElementById('ec-items-body').innerHTML='';
    ecAddRow({});
    ecUpdateSigs({});
    ecSetEditable(true);
    ecShowBtns({Status:'draft'});
  } else {
    if(titleEl) titleEl.textContent='Expense Claim';
    var rec=ecRecords.find(function(r){return r.id===id;})||{fields:{}};
    var f=rec.fields;
    if(empSel) {
      var savedEmpName=f['Employee Name']||'';
      if(savedEmpName && empNames.indexOf(savedEmpName)===-1) {
        var eOpt=document.createElement('option'); eOpt.value=savedEmpName; eOpt.textContent=savedEmpName;
        empSel.appendChild(eOpt);
      }
      empSel.value=savedEmpName;
    }
    document.getElementById('ecf-entity').value=f['Entity']||'';
    document.getElementById('ecf-from').value=(f['Period From']||'').substring(0,10);
    document.getElementById('ecf-to').value=(f['Period To']||'').substring(0,10);
    document.getElementById('ecf-payment-method').value=f['Payment Method']||'Cash';
    document.getElementById('ecf-notes').value=f['Notes']||'';
    ecUpdateSigs(f);
    var editable=(f['Status']||'draft')==='draft'||userRole==='admin';
    ecSetEditable(editable);
    ecShowBtns(f);
    // Load items
    var iBody=document.getElementById('ec-items-body');
    iBody.innerHTML='<tr><td colspan="8" style="text-align:center;padding:16px;color:var(--txt3)">Loading…</td></tr>';
    try {
      var iRes=await fetch(WORKER_URL+'/expense-claim-items?claim_id='+id,{headers:getHeaders()});
      var iData=await iRes.json();
      iBody.innerHTML='';
      var iRecs=iData.records||[];
      if(iRecs.length) iRecs.forEach(function(ir){ ecAddRow(ir.fields||{}); });
      else ecAddRow({});
      ecSetEditable(editable);
    } catch(err){ iBody.innerHTML=''; ecAddRow({}); ecSetEditable(editable); }
  }
  ecUpdateTotals();
  if(overlay) overlay.style.display='flex';
  setTimeout(function(){
    var el=document.getElementById('ecf-employee');
    if(el&&!el.disabled) el.focus();
    else { var en=document.getElementById('ecf-entity'); if(en) en.focus(); }
  },80);
}

function closeClaimForm() {
  document.getElementById('ec-form-overlay').style.display='none';
  ecFormId=null;
}

async function saveAndCloseClaim() {
  var id=await saveClaimDraft();
  if(id) { closeClaimForm(); renderExpenseClaims(); }
}

function ecAddRow(f) {
  f=f||{};
  var tbody=document.getElementById('ec-items-body');
  if(!tbody) return;
  var tr=document.createElement('tr');
  tr.style.borderBottom='1px solid var(--bdr)';
  var iStyle='padding:4px 6px;background:var(--bg);border:1px solid var(--bdr2);border-radius:4px;font-size:12px;color:var(--txt);width:100%';
  var savedProj=f['Project']||'';
  var projOpts='<option value=""></option>'+
    items.slice().sort(function(a,b){return (b.sr_no||'').localeCompare(a.sr_no||'');})
      .map(function(i){var v=(i.sr_no||'')+(i.project?' — '+i.project:'');return '<option value="'+e(v)+'"'+(v===savedProj?' selected':'')+'>'+e(v)+'</option>';}).join('');
  tr.innerHTML=
    '<td style="padding:3px 4px;white-space:nowrap"><input type="date" class="ec-idate" value="'+(f['Item Date']||'')+'" style="'+iStyle+';width:120px" oninput="ecUpdateTotals()"></td>'+
    '<td style="padding:3px 4px"><select class="ec-itype" oninput="ecUpdateTotals()" style="'+iStyle+';width:70px">'+
      EC_TYPES.map(function(t){ return '<option'+(t===(f['Item Type']||'FE')?' selected':'')+'>'+t+'</option>'; }).join('')+
    '</select></td>'+
    '<td style="padding:3px 4px"><select class="ec-iproj" oninput="ecUpdateTotals()" style="'+iStyle+';width:190px">'+projOpts+'</select></td>'+
    '<td style="padding:3px 4px"><input class="ec-isubst" value="'+e(f['Sub Station']||'')+'" placeholder="Sub Station" style="'+iStyle+';width:100px"></td>'+
    '<td style="padding:3px 4px"><input class="ec-iactiv" value="'+e(f['Activity']||'')+'" placeholder="Activity" style="'+iStyle+';width:130px"></td>'+
    '<td style="padding:3px 4px"><input class="ec-idesc" value="'+e(f['Description']||'')+'" placeholder="Description" style="'+iStyle+';width:140px"></td>'+
    '<td style="padding:3px 4px"><input type="number" step="0.01" min="0" class="ec-iamt" value="'+(f['Amount']||'')+'" placeholder="0.00" style="'+iStyle+';width:80px;text-align:right" oninput="ecUpdateTotals()"></td>'+
    '<td style="padding:3px 4px;text-align:center;white-space:nowrap">'+
      '<button class="ec-dup-row" onclick="ecDuplicateRow(this)" style="background:none;border:none;cursor:pointer;color:var(--txt3);font-size:13px;line-height:1;padding:0 3px" title="Duplicate row">&#128203;</button>'+
      '<button class="ec-del-row" onclick="ecRemoveRow(this)" style="background:none;border:none;cursor:pointer;color:var(--txt3);font-size:18px;line-height:1;padding:0 3px" title="Remove row">×</button>'+
    '</td>';
  tbody.appendChild(tr);
}

function ecRemoveRow(btn) {
  var tr=btn.closest('tr');
  if(tr){ tr.remove(); ecUpdateTotals(); }
}

function ecDuplicateRow(btn) {
  var tr=btn.closest('tr');
  if(!tr) return;
  var f={
    'Item Date': (tr.querySelector('.ec-idate')||{}).value||'',
    'Item Type': (tr.querySelector('.ec-itype')||{}).value||'FE',
    'Project':   ((tr.querySelector('.ec-iproj')||{}).value||'').trim(),
    'Sub Station':((tr.querySelector('.ec-isubst')||{}).value||'').trim(),
    'Activity':  ((tr.querySelector('.ec-iactiv')||{}).value||'').trim(),
    'Description':((tr.querySelector('.ec-idesc')||{}).value||'').trim(),
    'Amount':    (tr.querySelector('.ec-iamt')||{}).value||'',
  };
  ecAddRow(f);
  ecUpdateTotals();
}

function ecUpdateTotals() {
  var rows=document.querySelectorAll('#ec-items-body tr');
  var alloc={};
  var grand=0;
  rows.forEach(function(row){
    var proj=((row.querySelector('.ec-iproj')||{}).value||'').trim()||'(No Project)';
    var type=(row.querySelector('.ec-itype')||{}).value||'FE';
    var amt=parseFloat((row.querySelector('.ec-iamt')||{}).value)||0;
    if(!alloc[proj]) alloc[proj]={EB:0,GRN:0,FE:0};
    alloc[proj][type]=(alloc[proj][type]||0)+amt;
    grand+=amt;
  });
  var fmt2=function(n){ return (n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}); };
  var tots={EB:0,GRN:0,FE:0};
  var html=Object.keys(alloc).map(function(proj){
    var r=alloc[proj]; tots.EB+=r.EB; tots.GRN+=r.GRN; tots.FE+=r.FE;
    return '<tr style="border-bottom:1px solid var(--bdr)">'+
      '<td style="padding:5px 10px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:0" title="'+e(proj)+'">'+e(proj)+'</td>'+
      ['EB','GRN','FE'].map(function(t){ return '<td style="padding:5px 10px;font-size:12px;text-align:right;font-family:monospace">'+fmt2(r[t])+'</td>'; }).join('')+
      '<td style="padding:5px 10px;font-size:12px;text-align:right;font-family:monospace;font-weight:600">'+fmt2(r.EB+r.GRN+r.FE)+'</td>'+
    '</tr>';
  }).join('');
  html+='<tr style="border-top:2px solid var(--bdr2);font-weight:700">'+
    '<td style="padding:6px 10px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:0">TOTAL</td>'+
    ['EB','GRN','FE'].map(function(t){ return '<td style="padding:6px 10px;font-size:12px;text-align:right;font-family:monospace">'+fmt2(tots[t])+'</td>'; }).join('')+
    '<td style="padding:6px 10px;font-size:12px;text-align:right;font-family:monospace;color:var(--blue)">'+fmt2(tots.EB+tots.GRN+tots.FE)+'</td>'+
  '</tr>';
  var ab=document.getElementById('ec-alloc-body'); if(ab) ab.innerHTML=html;
  var gt=document.getElementById('ec-grand-total'); if(gt) gt.textContent='AED '+fmt2(grand);
}

function ecUpdateSigs(f) {
  var el=document.getElementById('ec-sigs'); if(!el) return;
  var fmt=function(name,at){
    if(!name) return '<span style="color:var(--txt3);font-size:12px;font-style:italic">Not yet</span>';
    var dt=at?new Date(at).toLocaleString('en-GB',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'';
    return '<span style="font-size:13px;font-weight:600">'+e(name)+'</span>'+(dt?'<br><span style="font-size:10px;color:var(--txt3)">'+dt+'</span>':'');
  };
  el.innerHTML=
    '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:1px;background:var(--bdr);border:1px solid var(--bdr);border-radius:6px;overflow:hidden">'+
    [['Prepared By',f['Submitted By'],f['Submitted At']],['Verified By',f['Verified By'],f['Verified At']],['Approved By',f['Approved By'],f['Approved At']]]
    .map(function(s){ return '<div style="padding:10px 14px;background:var(--bg)"><div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--txt3);margin-bottom:4px">'+s[0]+'</div>'+fmt(s[1],s[2])+'</div>'; })
    .join('')+
    '</div>';
}

function ecSetEditable(editable) {
  var iBody=document.getElementById('ec-items-body');
  if(iBody) iBody.querySelectorAll('input,select').forEach(function(inp){ inp.disabled=!editable; });
  ['ecf-entity','ecf-from','ecf-to','ecf-payment-method','ecf-notes'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.disabled=!editable;
  });
  // Employee: admin follows editable state; non-admin always disabled
  var empEl=document.getElementById('ecf-employee');
  if(empEl) empEl.disabled=(userRole!=='admin')||!editable;
  var addBtn=document.getElementById('ec-add-row-btn');
  if(addBtn) addBtn.style.display=editable?'':'none';
  // hide delete/duplicate row buttons when read-only
  if(iBody) iBody.querySelectorAll('.ec-del-row,.ec-dup-row').forEach(function(b){ b.style.display=editable?'':'none'; });
}

function ecShowBtns(f) {
  var st=f['Status']||'draft';
  var isAdminFin=userRole==='admin'||userRole==='finance';
  var isAdmin=userRole==='admin';
  var btns={
    'ec-btn-save':       st==='draft'||isAdmin,
    'ec-btn-save-close': st==='draft'||isAdmin,
    'ec-btn-submit':     st==='draft',
    'ec-btn-verify':     st==='submitted'&&isAdminFin,
    'ec-btn-approve':    st==='verified'&&(userRole==='admin'||userRole==='finance'),
    'ec-btn-export':     st!=='draft',
    'ec-btn-resend':     st!=='draft'&&isAdminFin,
    'ec-btn-delete':     isAdmin,
  };
  Object.keys(btns).forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display=btns[id]?'inline-flex':'none';
  });
}

// ── Read form data ────────────────────────────────────────────────────────

function ecReadItems() {
  var out=[];
  document.querySelectorAll('#ec-items-body tr').forEach(function(row,idx){
    out.push({
      'Item Date':(row.querySelector('.ec-idate')||{}).value||null,
      'Item Type':(row.querySelector('.ec-itype')||{}).value||'FE',
      'Project':  ((row.querySelector('.ec-iproj')||{}).value||'').trim()||null,
      'Sub Station':((row.querySelector('.ec-isubst')||{}).value||'').trim()||null,
      'Activity': ((row.querySelector('.ec-iactiv')||{}).value||'').trim()||null,
      'Description':((row.querySelector('.ec-idesc')||{}).value||'').trim()||null,
      'Amount':   parseFloat((row.querySelector('.ec-iamt')||{}).value)||0,
      'Sort Order':idx,
    });
  });
  return out;
}

function ecReadHeader() {
  var existing=ecFormId?(ecRecords.find(function(r){return r.id===ecFormId;})||{fields:{}}).fields:{};
  return {
    'Employee Name':document.getElementById('ecf-employee').value.trim()||userName||'',
    'Entity':       document.getElementById('ecf-entity').value,
    'Period From':  document.getElementById('ecf-from').value||null,
    'Period To':    document.getElementById('ecf-to').value||null,
    'Payment Method':document.getElementById('ecf-payment-method').value||'Cash',
    'Notes':        document.getElementById('ecf-notes').value.trim()||null,
    'Status':       existing['Status']||'draft',
    'Created By':   existing['Created By']||userName||'',
  };
}

// ── Save / Submit / Verify / Approve ─────────────────────────────────────

async function saveClaimDraft() {
  var entityVal=document.getElementById('ecf-entity').value;
  if(!entityVal){ toast('Please select an Entity','err'); document.getElementById('ecf-entity').focus(); return null; }
  setSave('saving');
  try {
    var hdr=ecReadHeader();
    var lineItems=ecReadItems();
    hdr['Total Amount']=lineItems.reduce(function(s,i){ return s+(i['Amount']||0); },0);
    var claimId=ecFormId;
    if(!claimId) {
      var r1=await fetch(WORKER_URL+'/expense-claims',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:hdr})});
      var d1=await r1.json(); if(!r1.ok) throw new Error((d1.error&&d1.error.message)||'HTTP '+r1.status);
      claimId=d1.id; ecFormId=claimId; ecRecords.push(d1);
    } else {
      var r2=await fetch(WORKER_URL+'/expense-claims/'+claimId,{method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields:hdr})});
      var d2=await r2.json(); if(!r2.ok) throw new Error((d2.error&&d2.error.message)||'HTTP '+r2.status);
      var idx=ecRecords.findIndex(function(r){return r.id===claimId;});
      if(idx!==-1) ecRecords[idx].fields=Object.assign(ecRecords[idx].fields,hdr);
    }
    // Replace items: delete existing, insert new
    var ei=await fetch(WORKER_URL+'/expense-claim-items?claim_id='+claimId,{headers:getHeaders()});
    if(!ei.ok) throw new Error('Failed to fetch existing items: HTTP '+ei.status);
    var ed=await ei.json();
    var delResults=await Promise.all((ed.records||[]).map(function(ir){
      return fetch(WORKER_URL+'/expense-claim-items/'+ir.id,{method:'DELETE',headers:getHeaders()});
    }));
    var delFailed=delResults.find(function(r){return !r.ok;});
    if(delFailed) throw new Error('Failed to delete item: HTTP '+delFailed.status);
    var insResults=await Promise.all(lineItems.map(function(item){
      item['Claim']=claimId;
      return fetch(WORKER_URL+'/expense-claim-items',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:item})})
        .then(function(r){ return r.json().then(function(body){ return {ok:r.ok,status:r.status,body:body}; }); });
    }));
    var insFailed=insResults.find(function(r){return !r.ok;});
    if(insFailed) throw new Error('Failed to save item: '+(insFailed.body&&insFailed.body.error?JSON.stringify(insFailed.body.error):'HTTP '+insFailed.status));
    setSave('saved'); toast('Draft saved','ok');
    return claimId;
  } catch(err){ setSave('err'); toast('Save failed: '+err.message,'err'); return null; }
}

async function ecSubmit() {
  var ok=await appConfirm({
    icon:'&#8679;',
    title:'Submit for Approval',
    body:'Once submitted, <b>this claim cannot be edited</b>. It will be sent to Finance for review.<br><br>Make sure all items and amounts are correct before continuing.',
    confirmLabel:'Submit for Approval',
    confirmStyle:'background:var(--green);color:#fff;border:none',
  });
  if(!ok) return;
  var claimId=await saveClaimDraft();
  if(!claimId) return;
  try {
    var now=new Date().toISOString();
    var sf={'Status':'submitted','Submitted By':userName,'Submitted At':now};
    var res=await fetch(WORKER_URL+'/expense-claims/'+claimId,{method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields:sf})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var idx=ecRecords.findIndex(function(r){return r.id===claimId;});
    if(idx!==-1) Object.assign(ecRecords[idx].fields,sf);
    ecSetEditable(false);
    var updF=Object.assign({},ecReadHeader(),sf);
    ecUpdateSigs(updF); ecShowBtns(updF);
    await ecSendEmail(claimId);
    toast('Submitted','ok');
  } catch(err){ toast('Submit failed: '+err.message,'err'); }
}

async function ecVerify(id) {
  var rec=ecRecords.find(function(r){return r.id===id;})||{fields:{}};
  var vf=rec.fields;
  var ok=await appConfirm({
    icon:'✓',
    title:'Verify Claim',
    body:'You are confirming that <b>'+e(vf['Employee Name']||'this employee')+'\'s</b> expense claim of <b>AED '+parseFloat(vf['Total Amount']||0).toLocaleString('en-US',{minimumFractionDigits:2})+'</b> has been reviewed and the amounts are correct.<br><br>The claim will move to the <b>Approval</b> stage.',
    confirmLabel:'Mark as Verified',
    confirmStyle:'background:var(--blue);color:#fff;border:none',
  });
  if(!ok) return;
  try {
    var now=new Date().toISOString();
    var sf={'Status':'verified','Verified By':userName,'Verified At':now};
    var res=await fetch(WORKER_URL+'/expense-claims/'+id,{method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields:sf})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var idx=ecRecords.findIndex(function(r){return r.id===id;});
    if(idx!==-1) Object.assign(ecRecords[idx].fields,sf);
    toast('Verified','ok'); renderExpenseClaims();
    if(ecFormId===id){ var f=ecRecords[idx].fields; ecUpdateSigs(f); ecShowBtns(f); }
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

async function ecApprove(id) {
  var rec=ecRecords.find(function(r){return r.id===id;})||{fields:{}};
  var af=rec.fields;
  var isCreditCard=(af['Payment Method']||'').toLowerCase().indexOf('credit')!==-1;
  var ok=await appConfirm({
    icon:'✔',
    title:'Approve Claim',
    body: isCreditCard
      ? 'You are approving <b>'+e(af['Employee Name']||'this employee')+'\'s</b> expense claim of <b>AED '+parseFloat(af['Total Amount']||0).toLocaleString('en-US',{minimumFractionDigits:2})+'</b>.<br><br>&#x1F4B3; This was paid with the <b>company credit card</b> — no employee reimbursement is required.'
      : 'You are approving <b>'+e(af['Employee Name']||'this employee')+'\'s</b> expense claim of <b>AED '+parseFloat(af['Total Amount']||0).toLocaleString('en-US',{minimumFractionDigits:2})+'</b> for payment.<br><br>This action will finalise the claim and the employee should be reimbursed.',
    confirmLabel:'Approve',
    confirmStyle:'background:var(--amber);color:#fff;border:none',
  });
  if(!ok) return;
  try {
    var now=new Date().toISOString();
    var sf={'Status':'approved','Approved By':userName,'Approved At':now};
    var res=await fetch(WORKER_URL+'/expense-claims/'+id,{method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields:sf})});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var idx=ecRecords.findIndex(function(r){return r.id===id;});
    if(idx!==-1) Object.assign(ecRecords[idx].fields,sf);
    toast('Approved','ok'); renderExpenseClaims();
    if(ecFormId===id){ var f2=ecRecords[idx].fields; ecUpdateSigs(f2); ecShowBtns(f2); }
    // Auto-create petty cash Cash Out entry (Cash only — skip Credit Card)
    if(!isCreditCard) try {
      var firstName=(af['Employee Name']||'').split(' ')[0]||'Unknown';
      var pcFields={'Type':'Cash Out','Date':now.split('T')[0],'Amount':parseFloat(af['Total Amount'])||0,'Description':firstName+' - Expenses','Source_Claim_Id':id};
      var pcRes=await fetch(WORKER_URL+'/petty-cash',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:pcFields})});
      if(pcRes.ok){ var pcData=await pcRes.json(); if(pcData&&pcData.id) pcRecords.push(pcData); }
      else { toast('Approved, but petty cash entry failed (HTTP '+pcRes.status+')','err'); }
    } catch(pcErr){ toast('Approved, but petty cash entry failed: '+pcErr.message,'err'); }
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

async function ecSendEmail(claimId) {
  try {
    var rec=ecRecords.find(function(r){return r.id===claimId;})||{fields:{}};
    var f=rec.fields;
    var fmtD=function(d){ return d?new Date(d).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—'; };
    var fmt2=function(n){ return (parseFloat(n)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}); };
    var iRes=await fetch(WORKER_URL+'/expense-claim-items?claim_id='+claimId,{headers:getHeaders()});
    var iData=await iRes.json();
    var iRecs=iData.records||[];
    var rowsHtml=iRecs.map(function(ir){
      var fi=ir.fields;
      return '<tr>'+
        '<td style="padding:6px 10px;border-bottom:1px solid #eee;width:80px;white-space:nowrap">'+fmtD(fi['Item Date'])+'</td>'+
        '<td style="padding:6px 10px;border-bottom:1px solid #eee;width:45px;font-family:monospace;font-size:11px">'+e(fi['Item Type']||'')+'</td>'+
        '<td style="padding:6px 10px;border-bottom:1px solid #eee;min-width:260px">'+e(fi['Project']||'—')+'</td>'+
        '<td style="padding:6px 10px;border-bottom:1px solid #eee;min-width:160px">'+e(fi['Description']||'—')+'</td>'+
        '<td style="padding:6px 10px;border-bottom:1px solid #eee;width:110px;text-align:right;font-family:monospace;white-space:nowrap">AED '+fmt2(fi['Amount'])+'</td>'+
      '</tr>';
    }).join('');
    var total=iRecs.reduce(function(s,ir){ return s+(parseFloat(ir.fields['Amount'])||0); },0);
    var submDate=f['Created At']?fmtD(f['Created At']):'—';
    var html='<div style="font-family:sans-serif;font-size:14px;max-width:820px">'+
      '<h2 style="color:#333;margin-bottom:4px">Expense Claim Submitted</h2>'+
      '<p style="color:#666;margin-bottom:16px">Requires review and approval.</p>'+
      '<table style="border-collapse:collapse;margin-bottom:20px">'+
        '<tr><td style="padding:4px 16px 4px 0;color:#666">Employee</td><td style="font-weight:500">'+e(f['Employee Name']||'—')+'</td></tr>'+
        '<tr><td style="padding:4px 16px 4px 0;color:#666">Entity</td><td>'+e(f['Entity']||'—')+'</td></tr>'+
        '<tr><td style="padding:4px 16px 4px 0;color:#666">Submission Date</td><td>'+submDate+'</td></tr>'+
        '<tr><td style="padding:4px 16px 4px 0;color:#666">Period</td><td>'+fmtD(f['Period From'])+' — '+fmtD(f['Period To'])+'</td></tr>'+
        '<tr><td style="padding:4px 16px 4px 0;color:#666">Payment Method</td><td>'+e(f['Payment Method']||'Cash')+'</td></tr>'+
        '<tr><td style="padding:4px 16px 4px 0;color:#666">Total</td><td style="font-weight:700;color:#2980b9">AED '+fmt2(total)+'</td></tr>'+
      '</table>'+
      '<table style="border-collapse:collapse;width:100%;min-width:660px;font-size:13px"><thead>'+
        '<tr style="background:#f5f5f5">'+
          '<th style="padding:7px 10px;text-align:left;width:80px">Date</th>'+
          '<th style="padding:7px 10px;text-align:left;width:45px">Type</th>'+
          '<th style="padding:7px 10px;text-align:left;min-width:260px">Project</th>'+
          '<th style="padding:7px 10px;text-align:left;min-width:160px">Description</th>'+
          '<th style="padding:7px 10px;text-align:right;width:110px">Amount</th>'+
        '</tr></thead>'+
        '<tbody>'+rowsHtml+'</tbody>'+
        '<tfoot><tr style="background:#f0f4ff">'+
          '<td colspan="4" style="padding:8px 10px;font-weight:700;text-align:right">TOTAL</td>'+
          '<td style="padding:8px 10px;font-weight:700;text-align:right;font-family:monospace;color:#2980b9;white-space:nowrap">AED '+fmt2(total)+'</td>'+
        '</tr></tfoot>'+
      '</table>'+
      (f['Notes']?'<p style="margin-top:16px;color:#555"><strong>Notes:</strong> '+e(f['Notes'])+'</p>':'')+
      '<p style="margin-top:20px"><a href="https://mbellab.github.io" style="color:#2980b9">Open in Portal →</a></p></div>';
    await fetch(WORKER_URL+'/send-report',{method:'POST',headers:getHeaders(),body:JSON.stringify({
      subject:'Expense Claim — '+e(f['Employee Name']||'Unknown')+' · '+fmtD(f['Period From'])+' to '+fmtD(f['Period To'])+' · AED '+fmt2(total),
      html:html,
    })});
  } catch(err){ console.warn('Email failed:',err); }
}

async function ecResendEmail() {
  if(!ecFormId) return;
  var rec=ecRecords.find(function(r){return r.id===ecFormId;})||{fields:{}};
  var name=rec.fields['Employee Name']||'this claim';
  var ok=await appConfirm({
    icon:'✉',
    title:'Resend Notification Email',
    body:'This will resend the expense claim notification email for <b>'+e(name)+'</b> to the finance team.',
    confirmLabel:'Resend Email',
    confirmStyle:'background:var(--blue);color:#fff;border:none',
  });
  if(!ok) return;
  try {
    await ecSendEmail(ecFormId);
    toast('Email resent','ok');
  } catch(err){ toast('Failed: '+err.message,'err'); }
}

async function duplicateClaim(id) {
  var src=ecRecords.find(function(r){return r.id===id;})||{fields:{}};
  var sf=src.fields;
  var ok=await appConfirm({
    icon:'📋',
    title:'Duplicate Claim',
    body:'This will create a new <b>draft copy</b> of <b>'+e(sf['Employee Name']||'this claim')+'\'s</b> expense claim with all the same items attached.<br><br>You can edit and update it before submitting.',
    confirmLabel:'Duplicate',
    confirmStyle:'background:var(--blue);color:#fff;border:none',
  });
  if(!ok) return;
  setSave('saving');
  try {
    var newHdr={
      'Employee Name': sf['Employee Name']||'',
      'Entity':        sf['Entity']||'',
      'Period From':   sf['Period From']||null,
      'Period To':     sf['Period To']||null,
      'Notes':         sf['Notes']||null,
      'Status':        'draft',
      'Created By':    userName||'',
    };
    var r1=await fetch(WORKER_URL+'/expense-claims',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:newHdr})});
    var d1=await r1.json(); if(!r1.ok) throw new Error((d1.error&&d1.error.message)||'HTTP '+r1.status);
    var newId=d1.id;
    ecRecords.push(d1);
    // Fetch and copy items
    var iRes=await fetch(WORKER_URL+'/expense-claim-items?claim_id='+id,{headers:getHeaders()});
    var iData=await iRes.json();
    var iRecs=iData.records||[];
    for(var i=0;i<iRecs.length;i++){
      var fi=iRecs[i].fields;
      await fetch(WORKER_URL+'/expense-claim-items',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:{
        'Claim':       newId,
        'Item Date':   fi['Item Date']||null,
        'Item Type':   fi['Item Type']||'FE',
        'Project':     fi['Project']||null,
        'Sub Station': fi['Sub Station']||null,
        'Activity':    fi['Activity']||null,
        'Description': fi['Description']||null,
        'Amount':      fi['Amount']||0,
        'Sort Order':  fi['Sort Order']||i,
      }})});
    }
    setSave('saved');
    toast('Claim duplicated','ok');
    renderExpenseClaims();
    openClaimForm(newId);
  } catch(err){ setSave('err'); toast('Duplicate failed: '+err.message,'err'); }
}

async function deleteClaim(id) {
  var src=ecRecords.find(function(r){return r.id===id;})||{fields:{}};
  var sf=src.fields;
  if(userRole!=='admin'&&(sf['Status']||'draft')!=='draft'){ toast('Only draft claims can be deleted','err'); return; }
  var ok=await appConfirm({
    icon:'🗑',
    title:'Delete Expense Claim',
    body:'This will <b>permanently delete</b> <b>'+e(sf['Employee Name']||'this claim')+'\'s</b> expense claim and all its line items. This cannot be undone.',
    confirmLabel:'Delete',
    confirmStyle:'background:#c0392b;color:#fff;border:none',
  });
  if(!ok) return;
  setSave('saving');
  try {
    // Delete all items first
    var iRes=await fetch(WORKER_URL+'/expense-claim-items?claim_id='+id,{headers:getHeaders()});
    if(!iRes.ok) throw new Error('Could not fetch items: HTTP '+iRes.status);
    var iData=await iRes.json();
    var iRecs=iData.records||[];
    await Promise.all(iRecs.map(function(ir){
      return fetch(WORKER_URL+'/expense-claim-items/'+ir.id,{method:'DELETE',headers:getHeaders()});
    }));
    // Delete the claim header
    var dRes=await fetch(WORKER_URL+'/expense-claims/'+id,{method:'DELETE',headers:getHeaders()});
    if(!dRes.ok) throw new Error('Delete failed: HTTP '+dRes.status);
    ecRecords=ecRecords.filter(function(r){return r.id!==id;});
    // Clear Source_Claim_Id on any linked petty cash entry
    var linkedPC=pcRecords.find(function(r){return r.fields['Source_Claim_Id']===id;});
    if(linkedPC){
      linkedPC.fields['Source_Claim_Id']=null;
      fetch(WORKER_URL+'/petty-cash/'+linkedPC.id,{method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields:{'Source_Claim_Id':null}})});
    }
    setSave('saved');
    toast('Claim deleted','ok');
    closeClaimForm();
    renderExpenseClaims();
  } catch(err){ setSave('err'); toast('Delete failed: '+err.message,'err'); }
}

function ecExportPrint() {
  var overlay=document.getElementById('ec-form-overlay');
  if(!overlay) return;

  // ── Collect form data ────────────────────────────────────────────
  var emp=(document.getElementById('ecf-employee')||{}).value||'';
  var ent=(document.getElementById('ecf-entity')||{}).value||'';
  var frm=(document.getElementById('ecf-from')||{}).value||'';
  var to=(document.getElementById('ecf-to')||{}).value||'';
  var payMethod=(document.getElementById('ecf-payment-method')||{}).value||'Cash';
  var notes=(document.getElementById('ecf-notes')||{}).value||'';
  var ec=ecFormId?(ecRecords.find(function(r){return r.id===ecFormId;})||{fields:{}}).fields:{};

  var fmtDate=function(d){ return d?new Date(d+'T00:00:00').toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'-'; };
  var fmt2=function(n){ return (parseFloat(n)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}); };

  // ── Read items ───────────────────────────────────────────────────
  var rows=Array.from(document.querySelectorAll('#ec-items-body tr'));
  var items=rows.map(function(row,idx){
    return {
      num: idx+1,
      date:(row.querySelector('.ec-idate')||{}).value||'',
      type:(row.querySelector('.ec-itype')||{}).value||'',
      proj:((row.querySelector('.ec-iproj')||{}).value||'').trim(),
      subst:(row.querySelector('.ec-isubst')||{}).value||'',
      activ:(row.querySelector('.ec-iactiv')||{}).value||'',
      desc:(row.querySelector('.ec-idesc')||{}).value||'',
      amt:parseFloat((row.querySelector('.ec-iamt')||{}).value)||0,
    };
  });
  var grand=items.reduce(function(s,i){return s+i.amt;},0);

  // ── Project-wise allocation ──────────────────────────────────────
  var alloc={};
  var allocTots={FE:0,EB:0,GRN:0};
  items.forEach(function(i){
    var proj=i.proj||'(No Project)';
    if(!alloc[proj]) alloc[proj]={FE:0,EB:0,GRN:0};
    if(alloc[proj][i.type]!==undefined) alloc[proj][i.type]+=i.amt;
    if(allocTots[i.type]!==undefined) allocTots[i.type]+=i.amt;
  });

  // ── Styles ───────────────────────────────────────────────────────
  var css=
    '@page{size:A4 landscape;margin:9mm 12mm}'+
    'body{font-family:Calibri,Arial,sans-serif;font-size:8.5pt;color:#1a1a1a;margin:0;padding:12px 16px}'+
    'h1{font-size:12pt;font-weight:700;margin:0 0 1px;color:#1a1a1a}'+
    '.subtitle{font-size:8pt;color:#555;margin-bottom:8px}'+
    '.info-table{border-collapse:collapse;margin-bottom:10px;font-size:8.5pt}'+
    '.info-table td{padding:2px 10px 2px 0}'+
    '.info-table td:nth-child(odd){font-weight:600;color:#444;white-space:nowrap}'+
    '.info-table td:nth-child(even){min-width:120px}'+
    'table.data{border-collapse:collapse;width:100%;margin-bottom:12px;font-size:8pt}'+
    'table.data th{background:#3a3a3a;color:#fff;padding:4px 6px;font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.3px;border:1px solid #3a3a3a;white-space:nowrap}'+
    'table.data td{padding:3px 6px;border:1px solid #c8c8c8;vertical-align:top}'+
    'table.data tbody tr:nth-child(even) td{background:#f7f7f7}'+
    'table.data tfoot td{border-top:2px solid #3a3a3a;font-weight:700;background:#f0f0f0;padding:4px 6px}'+
    '.r{text-align:right;font-family:"Courier New",monospace;white-space:nowrap}'+
    '.sec-title{font-size:7.5pt;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:#555;margin:0 0 4px;padding-bottom:3px;border-bottom:2px solid #3a3a3a}'+
    'table.alloc th{background:#5c5c5c;color:#fff;padding:4px 8px;font-size:7.5pt;font-weight:600;text-transform:uppercase;letter-spacing:.3px;border:1px solid #5c5c5c}'+
    'table.alloc td{padding:3px 8px;border:1px solid #c8c8c8;font-size:8pt}'+
    'table.alloc tbody tr:nth-child(even) td{background:#f7f7f7}'+
    'table.alloc tfoot td{border-top:2px solid #5c5c5c;font-weight:700;background:#f0f0f0;padding:4px 8px}'+
    '.sig-row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:0;border:1px solid #c8c8c8;margin-top:14px}'+
    '.sig-cell{padding:8px 12px;border-right:1px solid #c8c8c8}'+
    '.sig-cell:last-child{border-right:none}'+
    '.sig-label{font-size:7pt;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#888;margin-bottom:6px}'+
    '.sig-name{font-weight:600;font-size:8.5pt;margin-top:2px}'+
    '.sig-date{font-size:7.5pt;color:#777;margin-top:1px}'+
    '.sig-blank{height:28px;border-bottom:1px solid #aaa;margin-top:2px}'+
    '.notes-box{background:#fffbe6;border:1px solid #e8d48a;border-radius:3px;padding:5px 10px;margin-bottom:10px;font-size:8pt}'+
    '@media print{.no-print{display:none!important}}';

  // ── Items rows ───────────────────────────────────────────────────
  var itemRows=items.map(function(i){
    return '<tr>'+
      '<td style="text-align:center;color:#666">'+i.num+'</td>'+
      '<td style="white-space:nowrap">'+fmtDate(i.date)+'</td>'+
      '<td style="text-align:center;font-weight:600">'+e(i.type)+'</td>'+
      '<td>'+e(i.proj)+'</td>'+
      '<td>'+e(i.subst)+'</td>'+
      '<td>'+e(i.activ)+'</td>'+
      '<td>'+e(i.desc)+'</td>'+
      '<td class="r">'+fmt2(i.amt)+'</td>'+
    '</tr>';
  }).join('');

  // ── Allocation rows ──────────────────────────────────────────────
  var allocRows=Object.keys(alloc).map(function(proj){
    var r=alloc[proj];
    var tot=r.FE+r.EB+r.GRN;
    return '<tr>'+
      '<td>'+e(proj)+'</td>'+
      '<td class="r">'+fmt2(r.FE)+'</td>'+
      '<td class="r">'+fmt2(r.EB)+'</td>'+
      '<td class="r">'+fmt2(r.GRN)+'</td>'+
      '<td class="r" style="font-weight:600">'+fmt2(tot)+'</td>'+
    '</tr>';
  }).join('');

  // ── Signatures ───────────────────────────────────────────────────
  var sigFmt=function(name,at){
    if(!name) return '<div class="sig-blank"></div>';
    var dt=at?new Date(at).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'';
    return '<div class="sig-name">'+e(name)+'</div>'+(dt?'<div class="sig-date">'+dt+'</div>':'');
  };
  var sigHtml=
    ['Prepared By','Verified By','Approved By'].map(function(lbl,i){
      var name=[ec['Submitted By'],ec['Verified By'],ec['Approved By']][i];
      var at=[ec['Submitted At'],ec['Verified At'],ec['Approved At']][i];
      return '<div class="sig-cell"><div class="sig-label">'+lbl+'</div>'+sigFmt(name,at)+'</div>';
    }).join('');

  // ── Assemble ─────────────────────────────────────────────────────
  var statusLabel=(ec['Status']||'draft').charAt(0).toUpperCase()+(ec['Status']||'draft').slice(1);
  var html=
    '<h1>mBELLAb — Expense Claim</h1>'+
    '<div class="subtitle">'+statusLabel+' &nbsp;|&nbsp; Printed '+new Date().toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'})+'</div>'+

    '<table class="info-table">'+
      '<tr><td>Employee</td><td>'+e(emp)+'</td><td style="padding-left:40px">Entity</td><td>'+e(ent)+'</td></tr>'+
      '<tr><td>Period</td><td>'+fmtDate(frm)+' – '+fmtDate(to)+'</td><td style="padding-left:40px">Payment Method</td><td><strong>'+e(payMethod)+'</strong>'+(payMethod==='Credit Card'?' <span style="background:#c0392b;color:#fff;font-size:7.5pt;font-weight:700;padding:2px 7px;border-radius:3px;letter-spacing:.4px;vertical-align:middle">PAID WITH COMPANY CREDIT CARD</span>':'')+'</td></tr>'+
    '</table>'+

    '<p class="sec-title">Expense Items</p>'+
    '<table class="data">'+
      '<thead><tr>'+
        '<th style="width:32px">#</th>'+
        '<th style="width:90px">Date</th>'+
        '<th style="width:48px">Type</th>'+
        '<th>Project</th>'+
        '<th style="width:100px">Sub-Station</th>'+
        '<th style="width:100px">Activity</th>'+
        '<th>Description</th>'+
        '<th style="width:100px;text-align:right">Amount (AED)</th>'+
      '</tr></thead>'+
      '<tbody>'+itemRows+'</tbody>'+
      '<tfoot><tr>'+
        '<td colspan="7" style="text-align:right;padding-right:12px">TOTAL</td>'+
        '<td class="r" style="font-size:11pt">'+fmt2(grand)+'</td>'+
      '</tr></tfoot>'+
    '</table>'+

    (notes?'<div class="notes-box"><strong>Notes:</strong> '+e(notes)+'</div>':'')+

    '<p class="sec-title">Project-Wise Allocation of Expenses</p>'+
    '<table class="data alloc">'+
      '<thead><tr>'+
        '<th>Project</th>'+
        '<th style="width:90px;text-align:right">FE</th>'+
        '<th style="width:90px;text-align:right">EB</th>'+
        '<th style="width:90px;text-align:right">GRN</th>'+
        '<th style="width:100px;text-align:right">Total (AED)</th>'+
      '</tr></thead>'+
      '<tbody>'+allocRows+'</tbody>'+
      '<tfoot><tr>'+
        '<td style="font-weight:700">TOTAL</td>'+
        '<td class="r">'+fmt2(allocTots.FE)+'</td>'+
        '<td class="r">'+fmt2(allocTots.EB)+'</td>'+
        '<td class="r">'+fmt2(allocTots.GRN)+'</td>'+
        '<td class="r" style="font-size:11pt">'+fmt2(grand)+'</td>'+
      '</tr></tfoot>'+
    '</table>'+

    '<div class="sig-row">'+sigHtml+'</div>'+

    '<div class="no-print" style="margin-top:28px;display:flex;gap:10px">'+
      '<button onclick="window.print()" style="padding:9px 24px;font-size:13px;cursor:pointer;background:#3a3a3a;color:#fff;border:none;border-radius:4px;font-family:Calibri,sans-serif">Print / Save PDF</button>'+
      '<button onclick="window.close()" style="padding:9px 18px;font-size:13px;cursor:pointer;background:transparent;border:1px solid #aaa;border-radius:4px;font-family:Calibri,sans-serif">Close</button>'+
    '</div>';

  var printWin=window.open('','_blank','width=1100,height=750');
  printWin.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Expense Claim — '+e(emp)+'</title><style>'+css+'</style></head><body>'+html+'</body></html>');
  printWin.document.close();
}

// ══ PROJECT EXPERIENCES ═══════════════════════════════════════════════════════

var experienceRecords = [];
var expLoaded         = false;
var expSelected       = {};

var EXP_CATEGORIES = [
  'System Integrators (RTU/SCMS/FMS)',
  'SCADA/SMCS Consultancy',
  'Telecommunication Systems',
  'Water Network Automation',
];

function showExperiences() {
  sessionStorage.setItem('mbb_screen','experiences');
  ['login-screen','home-screen','app','vendor-screen','dashboard-screen','contractors-screen',
   'suppliers-screen','quality-screen','employees-screen','renewals-screen','company-docs-screen',
   'loading','petty-cash-screen','diag-screen','passwords-screen','leave-requests-screen',
   'admin-screen','employees-leave-screen','price-book-screen','knowledge-screen','expense-claims-screen'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display='none';
  });
  document.getElementById('experiences-screen').style.display='flex';
  if(!expLoaded) loadExperiences(); else renderExperiences();
}

async function loadExperiences() {
  var wrap=document.getElementById('exp-table-wrap');
  if(wrap) wrap.innerHTML='<div style="padding:60px;text-align:center;color:var(--txt3)">Loading…</div>';
  try {
    var res=await fetch(WORKER_URL+'/experiences?pageSize=200',{headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    var data=await res.json();
    experienceRecords=(data.records||[]).sort(function(a,b){ return (a.fields['sort_order']||0)-(b.fields['sort_order']||0); });
    expLoaded=true;
    renderExperiences();
  } catch(err) {
    var wrap=document.getElementById('exp-table-wrap');
    if(wrap) wrap.innerHTML='<div style="padding:20px;color:var(--red)">Failed to load: '+err.message+'</div>';
  }
}

function renderExperiences() {
  var wrap=document.getElementById('exp-table-wrap');
  if(!wrap) return;
  var catFilter=((document.getElementById('exp-filter-cat')||{}).value)||'';
  var clientFilter=((document.getElementById('exp-filter-client')||{}).value)||'';
  var searchQ=((document.getElementById('exp-search')||{}).value||'').toLowerCase().trim();

  var recs=experienceRecords.filter(function(r){
    var f=r.fields;
    if(catFilter && f['category']!==catFilter) return false;
    if(clientFilter && f['client']!==clientFilter) return false;
    if(searchQ){
      var hay=[(f['project_name']||''),(f['description']||''),(f['client']||'')].join(' ').toLowerCase();
      if(hay.indexOf(searchQ)===-1) return false;
    }
    return true;
  });

  var cntEl=document.getElementById('exp-count');
  if(cntEl) cntEl.textContent=recs.length+' project'+(recs.length===1?'':'s');

  var clients=[...new Set(experienceRecords.map(function(r){ return r.fields['client']||''; }).filter(Boolean))].sort();
  var clientSel=document.getElementById('exp-filter-client');
  if(clientSel){
    var curClient=clientSel.value;
    clientSel.innerHTML='<option value="">All Clients</option>'+clients.map(function(c){ return '<option value="'+e(c)+'"'+(c===curClient?' selected':'')+'>'+e(c)+'</option>'; }).join('');
  }

  var selCount=Object.keys(expSelected).length;
  var expBtn=document.getElementById('exp-export-btn');
  if(expBtn){
    expBtn.style.display=selCount>0?'':'none';
    expBtn.textContent='Export Selected ('+selCount+')';
  }

  if(!recs.length){
    wrap.innerHTML='<div style="padding:60px;text-align:center;color:var(--txt3)">No experiences found</div>';
    return;
  }

  var byCategory={};
  recs.forEach(function(r){
    var cat=r.fields['category']||'Other';
    if(!byCategory[cat]) byCategory[cat]=[];
    byCategory[cat].push(r);
  });
  var cats=EXP_CATEGORIES.filter(function(c){ return byCategory[c]; });
  Object.keys(byCategory).forEach(function(c){ if(EXP_CATEGORIES.indexOf(c)===-1) cats.push(c); });

  var isAdmin=(userRole==='admin'||userRole==='engineer');
  var cols=isAdmin?8:7;
  var html='<table class="exp-table"><thead><tr>'
    +'<th style="width:32px"><input type="checkbox" id="exp-chk-all" onchange="toggleAllExp(this.checked)" title="Select all visible"></th>'
    +'<th style="width:36px">#</th>'
    +'<th class="col-scope">Project / Scope</th>'
    +'<th style="width:130px">Client</th>'
    +'<th style="width:65px">Country</th>'
    +'<th style="width:110px">Period</th>'
    +'<th style="width:36px;text-align:center" title="Associated Documents">Docs</th>'
    +(isAdmin?'<th style="width:56px"></th>':'')
    +'</tr></thead><tbody>';

  cats.forEach(function(cat){
    var catRecs=byCategory[cat];
    html+='<tr class="exp-cat-hdr"><td colspan="'+cols+'" class="exp-cat-cell">'+e(cat)+'</td></tr>';
    catRecs.forEach(function(r){
      var f=r.fields;
      var sel=!!expSelected[r.id];
      var ey=f['end_year']||'';
      var yrs=(f['start_year']||'—')+(ey&&ey!==f['start_year']?' – '+ey:'');
      var docsUrl=f['documents_url']||'';
      html+='<tr class="exp-row'+(sel?' exp-row-sel':'')+'">'
        +'<td style="text-align:center"><input type="checkbox" class="exp-chk"'+(sel?' checked':'')+' onchange="toggleExpSel(this)" data-id="'+r.id+'"></td>'
        +'<td class="exp-sn">'+(f['sort_order']||'')+'</td>'
        +'<td class="col-scope"><div class="exp-name">'+e(f['project_name']||'')+'</div>'
          +(f['description']?'<div class="exp-desc">'+e(f['description']).replace(/\.\s+/g,'.<br>')+'</div>':'')
        +'</td>'
        +'<td class="exp-meta">'+e(f['client']||'')+'</td>'
        +'<td class="exp-meta">'+e(f['country']||'')+'</td>'
        +'<td class="exp-meta" style="white-space:nowrap">'+e(yrs)+'</td>'
        +'<td style="text-align:center">'
          +(docsUrl
            ? '<a href="'+e(docsUrl)+'" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open documents" style="color:var(--blue);font-size:17px;text-decoration:none">&#128279;</a>'
            : '<span style="opacity:.15;font-size:17px">&#128279;</span>')
        +'</td>'
        +(isAdmin?'<td style="text-align:center;white-space:nowrap">'
          +'<button class="icon-btn" onclick="openExpModal(\''+r.id+'\')" title="Edit">'+IC_PENCIL+'</button>'
          +'<button class="icon-btn" onclick="deleteExp(\''+r.id+'\')" title="Delete">'+IC_TRASH+'</button>'
          +'</td>':'')
        +'</tr>';
    });
  });

  html+='</tbody></table>';
  wrap.innerHTML=html;

  var chkAll=document.getElementById('exp-chk-all');
  if(chkAll) chkAll.checked=selCount>0&&recs.every(function(r){ return expSelected[r.id]; });
}

function toggleExpSel(chk) {
  var id=chk.dataset.id;
  if(chk.checked) expSelected[id]=true; else delete expSelected[id];
  var selCount=Object.keys(expSelected).length;
  var expBtn=document.getElementById('exp-export-btn');
  if(expBtn){ expBtn.style.display=selCount>0?'':'none'; expBtn.textContent='Export Selected ('+selCount+')'; }
}

function toggleAllExp(checked) {
  experienceRecords.forEach(function(r){ if(checked) expSelected[r.id]=true; else delete expSelected[r.id]; });
  renderExperiences();
}

function openExpModal(id) {
  var r=id?experienceRecords.find(function(x){ return x.id==id; }):null;
  var f=r?r.fields:{};
  document.getElementById('expf-id').value=id||'';
  document.getElementById('expf-category').value=f['category']||EXP_CATEGORIES[0];
  document.getElementById('expf-project-name').value=f['project_name']||'';
  document.getElementById('expf-description').value=f['description']||'';
  document.getElementById('expf-client').value=f['client']||'';
  document.getElementById('expf-start-year').value=f['start_year']||'';
  document.getElementById('expf-end-year').value=f['end_year']||'';
  document.getElementById('expf-country').value=f['country']||'UAE';
  document.getElementById('expf-sort-order').value=f['sort_order']||'';
  document.getElementById('expf-documents-url').value=f['documents_url']||'';
  document.getElementById('exp-modal-title').textContent=id?'Edit Experience':'Add Experience';
  document.getElementById('exp-modal').style.display='flex';
}

function closeExpModal() {
  document.getElementById('exp-modal').style.display='none';
}

async function saveExperience() {
  var id=document.getElementById('expf-id').value;
  var fields={
    'category':     document.getElementById('expf-category').value,
    'project_name': document.getElementById('expf-project-name').value.trim(),
    'description':  document.getElementById('expf-description').value.trim(),
    'client':       document.getElementById('expf-client').value.trim(),
    'start_year':   document.getElementById('expf-start-year').value.trim(),
    'end_year':     document.getElementById('expf-end-year').value.trim(),
    'country':      document.getElementById('expf-country').value.trim()||'UAE',
    'sort_order':    parseInt(document.getElementById('expf-sort-order').value)||0,
    'documents_url': document.getElementById('expf-documents-url').value.trim()||null,
  };
  if(!fields['project_name']){ toast('Project name is required','err'); return; }
  setSave('saving');
  try {
    var res;
    if(id){
      res=await fetch(WORKER_URL+'/experiences/'+id,{method:'PATCH',headers:getHeaders(),body:JSON.stringify({fields:fields})});
    } else {
      res=await fetch(WORKER_URL+'/experiences',{method:'POST',headers:getHeaders(),body:JSON.stringify({fields:fields})});
    }
    if(!res.ok) throw new Error(await res.text());
    setSave('saved');
    closeExpModal();
    expLoaded=false;
    await loadExperiences();
    toast(id?'Updated':'Added','ok');
  } catch(err){ setSave('err'); toast('Save failed: '+err.message,'err'); }
}

async function deleteExp(id) {
  var r=experienceRecords.find(function(x){ return x.id==id; });
  var name=r?(r.fields['project_name']||'this record'):'this record';
  if(!confirm('Delete "'+name+'"?')) return;
  setSave('saving');
  try {
    var res=await fetch(WORKER_URL+'/experiences/'+id,{method:'DELETE',headers:getHeaders()});
    if(!res.ok) throw new Error('HTTP '+res.status);
    delete expSelected[id];
    setSave('saved');
    expLoaded=false;
    await loadExperiences();
    toast('Deleted','ok');
  } catch(err){ setSave('err'); toast('Delete failed: '+err.message,'err'); }
}

function exportExperiencesDoc() {
  var selIds=Object.keys(expSelected);
  if(!selIds.length){ toast('Select at least one experience first','err'); return; }

  var selected=experienceRecords.filter(function(r){ return expSelected[r.id]; });

  var byCategory={};
  selected.forEach(function(r){
    var cat=r.fields['category']||'Other';
    if(!byCategory[cat]) byCategory[cat]=[];
    byCategory[cat].push(r);
  });
  var cats=EXP_CATEGORIES.filter(function(c){ return byCategory[c]; });
  Object.keys(byCategory).forEach(function(c){ if(EXP_CATEGORIES.indexOf(c)===-1) cats.push(c); });

  var TS='font-family:Calibri,Arial,sans-serif;font-size:9.5pt;';
  var logoSrc='data:image/jpeg;base64,'+EVAL_LOGO_B64;
  var today=new Date().toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});

  var html='<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="UTF-8">'
    +'<xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom><w:DoNotOptimizeForBrowser/></w:WordDocument></xml>'
    +'<style>'
    +'@page Section1{size:841.95pt 595.35pt;mso-page-orientation:landscape;margin:1.3cm 1.5cm 1.3cm 1.5cm;mso-header-margin:.35cm;mso-footer-margin:.35cm;}'
    +'div.Section1{page:Section1;}'
    +'body{font-family:Calibri,Arial,sans-serif;font-size:9.5pt;margin:0}'
    +'table{border-collapse:collapse;width:100%}'
    +'p{margin:0;padding:2px 0}'
    +'</style></head><body><div class="Section1">'
    +'<table style="border:none;margin-bottom:10px"><tr>'
    +'<td style="border:none;width:100px;vertical-align:middle"><img src="'+logoSrc+'" style="width:85px"></td>'
    +'<td style="border:none;text-align:center;vertical-align:middle"><div style="font-family:Calibri,Arial,sans-serif;font-size:15pt;font-weight:bold">mBELLAb Power Solutions — Project Experience</div></td>'
    +'<td style="border:none;width:120px;text-align:right;vertical-align:top;font-size:8pt;color:#444;font-family:Calibri,Arial,sans-serif"><div>Date: '+today+'</div></td>'
    +'</tr></table>';

  cats.forEach(function(cat){
    var recs=byCategory[cat];
    html+='<p style="'+TS+'font-weight:bold;font-size:10.5pt;background:#2e5266;color:#fff;padding:5px 8px;margin-bottom:0">'+e(cat)+'</p>'
      +'<table style="margin-bottom:12px"><thead>'
      +'<tr style="background:#d9d9d9">'
      +'<th style="'+TS+'border:1px solid #aaa;padding:4px 7px;text-align:center;width:24px">S/N</th>'
      +'<th style="'+TS+'border:1px solid #aaa;padding:4px 7px;text-align:left;width:180px">Project Name</th>'
      +'<th style="'+TS+'border:1px solid #aaa;padding:4px 7px;text-align:left">Scope of Work</th>'
      +'<th style="'+TS+'border:1px solid #aaa;padding:4px 7px;text-align:left;width:80px">Client</th>'
      +'<th style="'+TS+'border:1px solid #aaa;padding:4px 7px;text-align:center;width:48px">Start</th>'
      +'<th style="'+TS+'border:1px solid #aaa;padding:4px 7px;text-align:center;width:56px">End</th>'
      +'<th style="'+TS+'border:1px solid #aaa;padding:4px 7px;text-align:center;width:52px">Country</th>'
      +'</tr></thead><tbody>';
    recs.forEach(function(r,i){
      var f=r.fields;
      var bg=i%2===1?'background:#f9f9f9;':'';
      html+='<tr>'
        +'<td style="'+TS+bg+'border:1px solid #aaa;padding:4px 7px;text-align:center">'+(i+1)+'</td>'
        +'<td style="'+TS+bg+'border:1px solid #aaa;padding:4px 7px;font-weight:600">'+e(f['project_name']||'')+'</td>'
        +'<td style="'+TS+bg+'border:1px solid #aaa;padding:4px 7px">'+e(f['description']||'')+'</td>'
        +'<td style="'+TS+bg+'border:1px solid #aaa;padding:4px 7px">'+e(f['client']||'')+'</td>'
        +'<td style="'+TS+bg+'border:1px solid #aaa;padding:4px 7px;text-align:center">'+e(f['start_year']||'')+'</td>'
        +'<td style="'+TS+bg+'border:1px solid #aaa;padding:4px 7px;text-align:center">'+e(f['end_year']||'')+'</td>'
        +'<td style="'+TS+bg+'border:1px solid #aaa;padding:4px 7px;text-align:center">'+e(f['country']||'')+'</td>'
        +'</tr>';
    });
    html+='</tbody></table>';
  });

  html+='</div></body></html>';

  var blob=new Blob(['﻿'+html],{type:'application/msword'});
  var url=URL.createObjectURL(blob);
  var a=document.createElement('a');
  a.href=url;
  a.download='mBELLAb_Project_Experience_'+(new Date().toISOString().slice(0,10))+'.doc';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(url); },1000);
  toast('Exported '+selected.length+' experience'+(selected.length===1?'':'s'),'ok');
}
