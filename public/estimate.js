/* Ver4.1.2 – estimate UI, isolated from existing portal data and history. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const ws = () => $('estimateWorkspace');
  const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'})[c]);
  const fmt = value => Number.isFinite(value) ? value.toLocaleString('ja-JP', {maximumFractionDigits:2}) + ' 円' : '—';
  const IDLE = 30*60*1000;
  const categories = {setup:'段取り・データ制作',process:'加工',other:'その他経費'};
  const bases = {lot:'一式（数量に関係なし）',design:'データ種類ごと',unit:'製品1個ごと'};
  const units = ['分','時間','枚','穴','箇所','回','版','cm²','m²','式','個'];
  const modes = {area:'面積比で按分',yield:'取り数で按分',sheet:'必要板枚数（切上げ）',fixed:'使用板枚数を指定（固定）',rollAuto:'ロール長を自動計算',rollManual:'ロール使用長を指定',piece:'個数単価（購入入数で按分）',sqm:'平米単価（手入力）',flat:'固定金額（手入力）'};
  const modeGroup = mode => ['area','yield','sheet','fixed'].includes(mode)?'board':['rollAuto','rollManual'].includes(mode)?'roll':mode;
  const allowedModes = kind => kind==='roll'?['rollAuto','rollManual']:kind==='piece'?['piece']:kind==='board'?['area','yield','sheet','fixed']:Object.keys(modes);
  const modeOptions = r => allowedModes(r.masterKind).map(mode=>[mode,modes[mode]]);
  const defaults = [
    ['データ制作（Illustrator）','setup','design','分'],
    ['機械準備・段取り','setup','lot','分'],
    ['シルク製版','setup','lot','版'],
    ['レーザーカット','process','unit','分'],
    ['レーザー彫刻','process','unit','分'],
    ['印刷','process','unit','枚'],
    ['穴あけ','process','unit','穴'],
    ['面取り','process','unit','箇所'],
    ['両面テープ貼付','process','unit','枚'],
    ['接着','process','unit','箇所'],
    ['検品','process','unit','分'],
    ['梱包・配送','other','lot','式'],
    ['外注・購入品','other','lot','式']
  ];
  let providers, state, rates = [], rateDraft = [], revision = '', ratesLoaded = false, ratesDirty = false;
  let active = false, unlocked = false, authEpoch = 0, authPending = false, forceLogin = false;
  let lastActivity = 0, expires = 0, lastRenew = 0, idleTimer, renewal, loggingOut, entryCheck;
  let rateLoading = false, rateNotice = '', seq = 0, channel, picker = null;

  // Only local IDs: no server credential or sensitive data are stored in browser storage.
  function id(prefix) { return prefix + Date.now().toString(36) + '-' + (++seq).toString(36); }
  function material(p, expanded=false) { return {id:id('m'), materialId:'', manualName:'', masterName:'', price:'', stockH:'', stockW:'', partH:p?.partH||'', partW:p?.partW||'', useCommon:true, expanded, advanced:false, pieces:'1', loss:'0', yield:'', sheets:'', mode:'area', masterKind:'', rollWidth:'', rollLength:'', manualLength:'', lengthBasis:'lot', rotation:'auto', gap:'0', sideMargin:'0', endMargin:'0', packQuantity:'1', spec:'', colorHex:'', priceDate:'', note:''}; }
  function operation(expanded=false) { return {id:id('o'), rateId:'', name:'', category:'process', basis:'unit', unit:'分', amount:'', rate:'', expanded}; }
  function product() { return {id:id('p'), name:'', quantity:'1', designs:'1', partH:'', partW:'', materials:[], operations:[]}; }
  function fresh() { return {client:'',subject:'',date:providers.today(),minimum:'0',overheadRate:'0',margin:'30',rounding:'100',override:'',products:[product()],compareId:'',compareQuantities:'1, 10, 50, 100'}; }
  function defaultRates() { return defaults.map(([name,category,basis,unit],i) => ({id:'preset-'+(i+1),name,category,basis,unit,rate:null})); }

  async function api(path, method='GET', body) {
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const r = await fetch('/api/estimate/'+path, {
        method, credentials:'same-origin', cache:'no-store', signal:ctrl.signal,
        headers: method === 'GET' ? {'Accept':'application/json'} : {'Accept':'application/json','Content-Type':'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      let data;
      try { data=await r.json(); } catch { data=null; }
      if (!r.ok || !data || typeof data !== 'object') {
        const e=new Error(r.status===429?'試行回数の上限です。約3分待って再度お試しください。':
          data?.error || '見積APIに接続できません。デプロイ設定・通信状態をご確認ください。');
        e.status=r.status; throw e;
      }
      return data;
    } finally { clearTimeout(timer); }
  }
  function authMessage(message='', retry=false, disabled=false) {
    $('estimateAuthMessage').textContent=message;
    $('estimateAuthRetry').hidden=!retry;
    $('estimateUnlockButton').disabled=disabled;
    $('estimatePassword').disabled=disabled;
  }
  function sessionExpiry(data) {
    const remaining=Number(data.expiresAt)-Number(data.serverNow);
    if (data.unlocked!==true || !Number.isFinite(remaining) || remaining<=0 || remaining>IDLE+1000) throw new Error('認証情報を確認できません。');
    expires=Date.now()+remaining;
  }
  function clearLocal(message='', retry=false, disabled=false) {
    authEpoch++;
    unlocked=false; expires=0; lastActivity=0; lastRenew=0;
    clearTimeout(idleTimer);
    if($('estimatePicker')?.open)$('estimatePicker').close();
    picker=null; state=null; rates=[]; rateDraft=[]; revision=''; ratesLoaded=false; ratesDirty=false;
    rateLoading=false; rateNotice='';
    ws().replaceChildren(); ws().hidden=true;
    $('estimateGate').hidden=false; $('estimateLockButton').hidden=true;
    $('estimatePassword').value='';
    authMessage(message,retry,disabled);
  }
  function armIdle() {
    clearTimeout(idleTimer);
    if (!unlocked) return;
    const deadline=Math.min(expires,lastActivity+IDLE);
    idleTimer=setTimeout(() => {
      if (!unlocked) return;
      if (Date.now()>=Math.min(expires,lastActivity+IDLE)) void lock('無操作または認証期限によりロックしました。');
      else armIdle();
    },Math.max(0,deadline-Date.now()));
  }
  async function lock(message='ロックしました。', broadcast=true) {
    forceLogin=true;
    clearLocal(message,false,true);
    if (broadcast) channel?.postMessage('lock');
    if (loggingOut) return loggingOut;
    // Revocation on the server prevents reuse of the cookie, including in other tabs.
    loggingOut=(async () => {
      try { await api('session','POST',{action:'logout'}); authMessage(message); }
      catch { authMessage('画面をロックしましたが、サーバーのログアウト確認に失敗しました。通信を回復して再確認してください。',true,true); }
      finally { loggingOut=null; }
    })();
    return loggingOut;
  }
  async function renew() {
    if (renewal || !unlocked) return;
    const epoch=authEpoch;
    lastRenew=Date.now();
    renewal=(async () => {
      try {
        const data=await api('session','POST',{action:'renew'});
        if (epoch!==authEpoch || !unlocked) return;
        sessionExpiry(data); armIdle();
      } catch (err) {
        if(epoch===authEpoch && unlocked) {
          if(err.status===401) { forceLogin=true; clearLocal('認証の有効期限が切れました。'); }
          else await lock('認証を確認できなかったためロックしました。');
        }
      } finally { renewal=null; }
    })();
  }
  function touch(event) {
    if (!unlocked || !active || !event.isTrusted) return;
    const now=Date.now();
    if(now>=Math.min(expires,lastActivity+IDLE)) { void lock('無操作または認証期限によりロックしました。'); return; }
    lastActivity=now; armIdle();
    if(now-lastRenew>=60000) void renew();
  }

  async function enter() {
    if (!active || loggingOut || authPending || entryCheck) return;
    if (unlocked && Date.now()>=Math.min(expires,lastActivity+IDLE)) { await lock('認証の有効期限が切れました。'); return; }
    if (forceLogin && !unlocked) return;
    const epoch=authEpoch;
    if(unlocked) ws().hidden=true; // Don't reveal old prices until the server confirms the session.
    $('estimateGate').hidden=false;
    authMessage('認証状態を確認中…',false,true);
    entryCheck=(async () => {
      try {
        const data=await api('session');
        if(epoch!==authEpoch) return;
        if(!data.unlocked) {
          if(unlocked) clearLocal('認証の有効期限が切れました。');
          else if(data.configured===false) authMessage('管理者による見積パスワードの設定が必要です。',true,true);
          else authMessage('');
          return;
        }
        sessionExpiry(data);
        if(!unlocked) openWorkspace();
        else { $('estimateGate').hidden=true; ws().hidden=false; refreshClientOptions(); armIdle(); }
      } catch(err) {
        if(epoch!==authEpoch) return;
        clearLocal(err?.message || '認証を確認できません。ネットワークを確認してください。',true,true);
      } finally { entryCheck=null; }
    })();
    return entryCheck;
  }

  async function login(e) {
    e.preventDefault();
    if(authPending || loggingOut || unlocked) return;
    authPending=true; const epoch=++authEpoch;
    const password=$('estimatePassword').value;
    $('estimatePassword').value='';
    authMessage('認証中…',false,true);
    try {
      const data=await api('login','POST',{password});
      if(epoch!==authEpoch) return;
      sessionExpiry(data); forceLogin=false; openWorkspace();
    } catch(err) {
      if(epoch!==authEpoch) return;
      authMessage(err.message,err.status===503,false);
      if(active) $('estimatePassword').focus();
    } finally { authPending=false; }
  }
  function openWorkspace() {
    unlocked=true; lastActivity=Date.now(); lastRenew=lastActivity;
    state=fresh(); rates=[]; rateDraft=[]; revision=''; ratesLoaded=false; ratesDirty=false;
    ws().append($('estimateWorkspaceTemplate').content.cloneNode(true)); ws().hidden=false;
    $('estimateGate').hidden=true; $('estimateLockButton').hidden=false;
    fillRoot(); renderProducts(); armIdle();
    void loadRates(true);
  }
  function init(p) {
    providers=p;
    $('estimateLoginForm').addEventListener('submit', login);
    $('estimateAuthRetry').addEventListener('click', () => {
      if(forceLogin) void lock('ロックしました。',false);
      else void enter();
    });
    $('estimateLockButton').addEventListener('click', () => {
      if(window.confirm('見積の入力内容を消去してロックしますか？（共有保存済みの加工単価は保持されます）')) void lock();
    });
    ws().addEventListener('input', onInput);
    ws().addEventListener('change', onChange);
    ws().addEventListener('click', onClick);
    ws().addEventListener('toggle', e => {
      if(!state || !e.target.matches?.('[data-est-advanced]'))return;
      const {row}=getContext(e.target); if(row)row.advanced=e.target.open;
    },true);
    ws().addEventListener('close', e => {
      if(e.target.id==='estimatePicker'&&!e.target.open)picker=null;
    },true);
    // Activity is restricted to the estimate view, not the entire portal.
    $('estimateView').addEventListener('pointerdown',touch);
    $('estimateView').addEventListener('keydown',touch);
    $('estimateView').addEventListener('input',touch);
    document.addEventListener('visibilitychange', () => { if(!document.hidden && active) void enter(); });
    window.addEventListener('pageshow', e => { if(e.persisted && active) void enter(); });
    window.addEventListener('pagehide', e => { if(e.persisted && unlocked) { forceLogin=false; clearLocal(); } });
    if('BroadcastChannel' in window) {
      try {
        channel=new BroadcastChannel('hikari-estimate-lock-v1');
        channel.onmessage=e=>{ if(e.data==='lock') { forceLogin=true; clearLocal('別のタブで見積がロックされました。'); } };
      } catch { /* server revocation still applies */ }
    }
  }
  function navigate(isEstimate) {
    active=isEstimate;
    if(active) void enter();
  }

  /* Estimate UI */
  const field = (key, label, value, opts={}) => {
    const type=opts.type || 'text';
    const attrs=type==='number' ? ' min="'+(opts.min??0)+'" max="'+(opts.max??1e8)+'" step="'+(opts.step??'any')+'" inputmode="'+(opts.step===1?'numeric':'decimal')+'"' : ' maxlength="100"';
    return '<label>'+esc(label)+'<input type="'+type+'" data-field="'+key+'" autocomplete="off" value="'+esc(value)+'"'+attrs+(opts.disabled?' disabled':'')+(opts.placeholder?' placeholder="'+esc(opts.placeholder)+'"':'')+'></label>';
  };
  const select = (key,label,options,value) => '<label>'+esc(label)+'<select data-field="'+key+'">'+options.map(([v,n])=>'<option value="'+esc(v)+'"'+(String(v)===String(value)?' selected':'')+'>'+esc(n)+'</option>').join('')+'</select></label>';
  const num=(key,label,value,opts={})=>field(key,label,value,{type:'number',...opts});
  const pair=(obj)=>Object.entries(obj);
  function refreshClientOptions() {
    const node=$('estimateClientList'); if(!node) return;
    node.innerHTML=providers.clients().filter(c=>c.active!==false).map(c=>'<option value="'+esc(typeof c==='string'?c:c.name)+'"></option>').join('');
  }
  function fillRoot() {
    refreshClientOptions();
    ws().querySelectorAll('[data-root-field]').forEach(el=>el.value=state[el.dataset.rootField]??'');
    $('estimateCompareQuantities').value=state.compareQuantities;
  }
  const kindLabel = {board:'板材',roll:'ロール材',piece:'個数材'};
  const kindOf = m => ['roll','piece'].includes(m.materialKind)?m.materialKind:'board';
  const searchKey = v => String(v??'').normalize('NFKC').toLocaleLowerCase('ja').trim();
  const swatchHtml = hex => /^#[0-9a-f]{6}$/i.test(hex)?'<i class="estimate-color" style="background:'+hex+'" aria-hidden="true"></i>':'';
  const rowName = (r,kind,i) => kind==='material'?(r.masterName||r.manualName||r.spec||'材料 '+(i+1)):(r.name||'工程 '+(i+1));
  const advancedText = r => r.mode==='rollAuto'?'間隔 '+r.gap+' mm ・ 余白 '+r.sideMargin+'/'+r.endMargin+' mm ・ ロス '+r.loss+'% ・ '+({auto:'自動回転',normal:'回転なし',rotated:'90°回転'}[r.rotation]||''):'ロス '+r.loss+'%';
  const advancedHtml = (r,html) => '<details class="estimate-advanced" data-est-advanced'+(r.advanced?' open':'')+'><summary>詳細設定 <span id="est-advanced-'+r.id+'">'+esc(advancedText(r))+'</span></summary><div class="estimate-advanced-body">'+html+'</div></details>';
  function lineHeader(r,i,kind) {
    const isMaterial=kind==='material';
    return '<button type="button" class="estimate-line-toggle" data-est-action="toggle-row" aria-expanded="'+!!r.expanded+'" aria-controls="est-body-'+r.id+'"><span class="estimate-line-index">'+(isMaterial?'材料':'工程')+' '+(i+1)+'</span><span class="estimate-line-main"><strong id="est-name-'+r.id+'">'+esc(rowName(r,kind,i))+'</strong><small id="est-meta-'+r.id+'"></small><small class="estimate-line-status" id="est-status-'+r.id+'" hidden></small></span><strong class="estimate-line-amount" id="est-head-total-'+r.id+'">—</strong><span class="estimate-chevron" aria-hidden="true"></span></button>';
  }
  function lineActions(r,kind) {
    return '<div class="estimate-actions estimate-line-actions"><button type="button" class="text-button" data-est-action="duplicate-row">複製</button><button type="button" class="text-button estimate-delete" data-est-action="remove-row">削除</button></div>';
  }
  function materialHtml(r,i) {
    const swatch=swatchHtml(r.colorHex);
    const specs=r.spec?'<p class="estimate-material-spec">'+swatch+esc(r.spec)+(r.priceDate?' ｜ '+esc(r.priceDate)+' 改定':'')+'</p>':'';
    const note=r.note?'<p class="estimate-note estimate-notice">'+esc(r.note)+'</p>':'';
    let dim='';
    const partFields=()=>num('partH','使用部分 縦 (mm)',r.partH,{min:0.000001,max:10000000,disabled:r.useCommon})+num('partW','使用部分 横 (mm)',r.partW,{min:0.000001,max:10000000,disabled:r.useCommon});
    const partBox=()=>'<div class="estimate-dimensions"><div class="estimate-dimension-head"><span>'+ (r.useCommon?'製品の共通寸法を使用中':'材料個別の寸法')+'</span><button type="button" class="text-button" data-est-action="toggle-dimensions">'+(r.useCommon?'個別指定':'共通寸法に戻す')+'</button></div><div class="estimate-fields estimate-cols-2">'+partFields()+'</div></div>';
    const lossField=()=>num('loss','ロス率 (%)',r.loss,{max:95,step:0.1});
    const rollLength=()=>num('rollLength','ロール全長 (m)',r.rollLength,{min:0.000001,max:10000000});
    if(r.mode==='area') dim='<div class="estimate-fields estimate-cols-2">'+num('stockH','材料 縦 (mm)',r.stockH,{min:0.000001})+num('stockW','材料 横 (mm)',r.stockW,{min:0.000001})+'</div>'+partBox()+advancedHtml(r,'<div class="estimate-fields estimate-cols-2">'+lossField()+'</div>');
    else if(r.mode==='fixed') dim='<div class="estimate-fields estimate-cols-2">'+num('sheets','使用板枚数（固定）',r.sheets,{min:1,max:1000000,step:1})+'<p class="estimate-note">数量を変更してもこの枚数は固定されます。</p></div>';
    else if(r.mode==='yield'||r.mode==='sheet') dim='<div class="estimate-fields estimate-cols-2">'+num('yield','板1枚あたりの取り数',r.yield,{min:1,max:1000000,step:1})+'<p class="estimate-note">'+(r.mode==='sheet'?'不足分は板1枚分の価格で切り上げます。':'必要個数分だけ按分し、残材の利用を想定します。')+'</p></div>';
    else if(r.mode==='rollAuto') {
      dim='<div class="estimate-roll-settings"><div class="estimate-fields estimate-cols-2">'+num('rollWidth','ロール幅 (mm)',r.rollWidth,{min:0.000001,max:10000000})+rollLength()+'</div>'+
        partBox()+advancedHtml(r,'<div class="estimate-fields estimate-cols-4">'+num('gap','製品間隔 (mm)',r.gap,{max:1000000})+num('sideMargin','左右の余白・片側 (mm)',r.sideMargin,{max:1000000})+num('endMargin','前後の余白・片側 (mm)',r.endMargin,{max:1000000})+lossField()+'</div>'+
        '<div class="estimate-fields estimate-cols-2">'+select('rotation','配置方向',[['auto','自動：必要長が少ない方'],['normal','回転なし'],['rotated','90°回転']],r.rotation)+'<p class="estimate-note">同一方向の整列配置で比較します。余白・間隔は実際の出力条件を入力してください。</p></div>')+
        '<p class="estimate-note" id="est-unit-'+r.id+'"></p></div>';
    } else if(r.mode==='rollManual') {
      dim='<div class="estimate-roll-settings"><div class="estimate-fields estimate-cols-3">'+rollLength()+num('manualLength','実使用長 (m)',r.manualLength,{min:0.000001,max:10000000})+select('lengthBasis','使用長の適用単位',[['lot','この製品明細全体（固定）'],['unit','製品1個あたり']],r.lengthBasis)+'</div><p class="estimate-note" id="est-unit-'+r.id+'"></p><p class="estimate-note">余白・ロスを含んだ実使用長を指定してください。固定の場合は数量比較でも長さが変わりません。</p></div>';
    } else if(r.mode==='piece') {
      dim='<div class="estimate-fields estimate-cols-2">'+num('packQuantity','購入単位の入数 (個)',r.packQuantity,{min:1,max:1000000,step:1})+'<p class="estimate-note" id="est-unit-'+r.id+'"></p></div>';
    } else if(r.mode==='sqm') {
      dim=partBox()+advancedHtml(r,'<div class="estimate-fields estimate-cols-2">'+lossField()+'</div>');
    } else if(r.mode==='flat') {
      dim='<p class="estimate-note">この製品明細全体へ一度だけ加算します。</p>';
    }
    const priceLabel=modeGroup(r.mode)==='roll'?'1巻の購入価格 (円)':r.mode==='piece'?'購入単位の価格 (円)':r.mode==='sqm'?'1m²の価格 (円)':r.mode==='flat'?'固定金額 (円)':'板1枚の価格 (円)';
    const hasPieces=!['fixed','flat','rollManual'].includes(r.mode);
    return '<div class="estimate-line" data-kind="material" data-row="'+r.id+'">'+lineHeader(r,i,'material')+
      '<div class="estimate-line-body" id="est-body-'+r.id+'"'+(r.expanded?'':' hidden')+'>'+lineActions(r,'material')+
      '<div class="estimate-material-source"><div><small>材料マスタ</small><strong>'+ (r.materialId?swatch+esc(r.masterName||'取得済み材料'):'手入力')+'</strong></div><div class="estimate-actions"><button class="secondary" type="button" data-est-action="change-material">'+(r.materialId?'材料を変更':'マスタから選択')+'</button>'+(r.materialId?'<button class="text-button" type="button" data-est-action="refresh-material">価格・購入単位を再取得</button><button class="text-button" type="button" data-est-action="detach-material">手入力に切替</button>':'')+'</div></div>'+
      (r.materialId?specs+note:'<div class="estimate-fields estimate-cols-2">'+field('manualName','材料名（任意）',r.manualName,{placeholder:'例：支給材・特注材'})+'</div>')+'<div class="estimate-fields estimate-cols-3">'+select('mode','計算方法',modeOptions(r),r.mode)+num('price',priceLabel,r.price)+ (!hasPieces?'':num('pieces','製品1個あたりの使用片数',r.pieces,{min:1,max:1000000,step:1}))+'</div>'+dim+
      '<div class="estimate-line-result"><span id="est-detail-'+r.id+'"></span><strong id="est-total-'+r.id+'">—</strong></div></div></div>';
  }
  function operationHtml(r,i) {
    return '<div class="estimate-line" data-kind="operation" data-row="'+r.id+'">'+lineHeader(r,i,'operation')+
      '<div class="estimate-line-body" id="est-body-'+r.id+'"'+(r.expanded?'':' hidden')+'>'+lineActions(r,'operation')+
      '<div class="estimate-material-source"><div><small>加工単価マスタ</small><strong>'+esc(r.rateId?(rates.find(x=>x.id===r.rateId)?.name||'取得済み加工'):'手入力')+'</strong></div><div class="estimate-actions"><button class="secondary" type="button" data-est-action="change-operation">'+(r.rateId?'工程を変更':'マスタから選択')+'</button>'+(r.rateId?'<button type="button" class="text-button" data-est-action="refresh-rate">マスタ単価を再取得</button><button type="button" class="text-button" data-est-action="detach-operation">手入力に切替</button>':'')+'</div></div>'+
      '<div class="estimate-fields estimate-cols-2">'+field('name','工程名',r.name,{placeholder:'例：レーザー加工'})+num('amount','作業量 ('+r.unit+'／適用単位)',r.amount)+'</div>'+
      '<div class="estimate-fields estimate-cols-3">'+select('category','原価分類',pair(categories),r.category)+select('basis','費用を加算する単位',pair(bases),r.basis)+select('unit','作業量の単位',units.map(v=>[v,v]),r.unit)+'</div>'+
      '<div class="estimate-fields estimate-cols-2">'+num('rate','原価単価 (円／'+r.unit+')',r.rate)+'</div>'+
      '<div class="estimate-line-result"><span id="est-detail-'+r.id+'"></span><strong id="est-total-'+r.id+'">—</strong></div></div></div>';
  }
  function productHtml(p,i) {
    return '<article class="estimate-card estimate-product" data-product="'+p.id+'"><div class="estimate-card-head estimate-wrap"><h3>製品 '+(i+1)+'</h3><div class="estimate-actions"><button type="button" class="text-button" data-est-action="duplicate-product">複製</button><button type="button" class="text-button estimate-delete" data-est-action="remove-product"'+(state.products.length===1?' disabled':'')+'>削除</button></div></div>'+
      '<div class="estimate-fields estimate-cols-3">'+field('name','製品名',p.name,{placeholder:'例：3t アクリル銘板'})+num('quantity','製作数量 (個)',p.quantity,{min:1,max:1000000,step:1})+num('designs','データ種類数',p.designs,{min:1,max:1000000,step:1})+'</div>'+
      '<div class="estimate-common-dim"><div class="estimate-dimension-head"><strong>製品の共通寸法</strong><span>材料ごとに変更できます</span></div><div class="estimate-fields estimate-cols-2">'+num('partH','縦 (mm)',p.partH,{min:0.000001,max:10000000,placeholder:'例：210'})+num('partW','横 (mm)',p.partW,{min:0.000001,max:10000000,placeholder:'例：297'})+'</div></div>'+
      '<div class="estimate-subhead estimate-wrap"><h4>材料費 <span class="estimate-section-count">'+p.materials.length+'件</span></h4><div class="estimate-actions"><button type="button" class="primary" data-est-action="add-material">＋ 材料を選択</button><button type="button" class="text-button" data-est-action="manual-material">手入力で追加</button></div></div>'+
      (p.materials.map(materialHtml).join('')||'<p class="estimate-note estimate-empty-lines">材料マスタから複数の材料を追加できます。</p>')+
      '<div class="estimate-subtotal"><span>材料費合計</span><strong id="est-material-total-'+p.id+'">—</strong></div>'+
      '<div class="estimate-subhead estimate-wrap"><h4>段取り・加工・経費 <span class="estimate-section-count">'+p.operations.length+'件</span></h4><div class="estimate-actions"><button type="button" class="primary" data-est-action="add-operation">＋ 工程を選択</button><button type="button" class="text-button" data-est-action="manual-operation">手入力で追加</button></div></div>'+
      (p.operations.map(operationHtml).join('')||'<p class="estimate-note estimate-empty-lines">加工単価マスタから複数の工程を追加できます。</p>')+
      '<div class="estimate-subtotal"><span>工程費合計</span><strong id="est-operation-total-'+p.id+'">—</strong></div>'+
      '<div class="estimate-product-foot"><span>製品原価（管理費配賦前）</span><strong id="est-product-total-'+p.id+'">—</strong></div></article>';
  }
  function refreshCompareOptions() {
    const node=$('estimateCompareProduct'); if(!node) return;
    if(!state.products.some(p=>p.id===state.compareId)) state.compareId=state.products[0]?.id||'';
    node.innerHTML=state.products.map((p,i)=>'<option value="'+p.id+'">'+esc(p.name.trim()||'製品 '+(i+1))+'</option>').join('');
    node.value=state.compareId;
  }
  function renderProducts() {
    if(!unlocked || !state) return;
    $('estimateProducts').innerHTML=state.products.map(productHtml).join('');
    refreshCompareOptions(); renderResults(); if(picker&&$('estimatePicker')?.open)renderPicker();
  }
  function getContext(el) {
    const p=state?.products.find(p=>p.id===el.closest('[data-product]')?.dataset.product);
    const line=el.closest('[data-row]'); const list=line?.dataset.kind==='material'?p?.materials:p?.operations;
    return {p,line,list,row:list?.find(r=>r.id===line?.dataset.row)};
  }
  function applyMaterial(r) {
    if(!r.materialId) { r.masterKind='';r.masterName='';r.spec='';r.colorHex='';r.priceDate='';r.note=''; return; }
    const m=providers.materials().find(m=>String(m.id)===r.materialId);
    if(!m) {r.note='マスタから材料を取得できません。入力済みの金額を確認してください。';return;}
    const date=state.date || providers.today();
    const entry=providers.materialPriceAt(m,date);
    const kind=['roll','piece'].includes(m.materialKind)?m.materialKind:'board';
    r.masterKind=kind; r.masterName=m.name||'';
    if(!allowedModes(kind).includes(r.mode))r.mode=allowedModes(kind)[0];
    r.price=entry?.price??'';
    if(kind==='board') {r.stockH=providers.toMm(m.height,m.heightUnit)||'';r.stockW=providers.toMm(m.width,m.widthUnit)||'';}
    if(kind==='roll') {r.rollWidth=m.rollWidth??'';r.rollLength=m.rollLength??'';}
    if(kind==='piece') r.packQuantity=m.packQuantity??'1';
    r.spec=providers.materialLabel(m);r.colorHex=m.colorHex||'';r.priceDate=entry?.effectiveDate||'';
    r.note=r.priceDate>date?'指定日以前に同じ購入単位の価格が未登録です。最初の登録価格を表示しています。価格を確認してください。':'取得した価格はこの見積内で保持します。';
  }
  function applyRate(r) {
    const item=rates.find(x=>x.id===r.rateId);
    if(item) { r.name=item.name; r.unit=item.unit; r.category=item.category; r.basis=item.basis; r.rate=item.rate??''; }
  }
  /* Native modal, staged selection. No quote rows are changed until Add/Change. */
  function pickerItems(kind) {
    if(kind==='material')return providers.materials().sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite)||String(a.name).localeCompare(String(b.name),'ja'));
    return [...rates];
  }
  function pickerRows(p,kind) {return kind==='material'?p.materials:p.operations;}
  function pickerKey(kind) {return kind==='material'?'materialId':'rateId';}
  function pickerContext() {
    const p=state?.products.find(x=>x.id===picker?.productId);
    if(!p||!picker)return {};
    const list=pickerRows(p,picker.kind);
    return {p,list,row:list.find(r=>r.id===picker.rowId)};
  }
  function openPicker(p,kind,row) {
    if(!p)return;
    const list=pickerRows(p,kind);
    if(!row&&list.length>=30){window.alert('明細は各30件まで追加できます。');return;}
    picker={productId:p.id,kind,rowId:row?.id||'',query:'',filter:'all',selected:new Set()};
    if(row?.[pickerKey(kind)])picker.selected.add(row[pickerKey(kind)]);
    $('estimatePickerTitle').textContent=(kind==='material'?'材料':'工程')+(row?'を変更':'をまとめて追加');
    $('estimatePickerSearch').value='';
    $('estimatePickerSearch').placeholder=kind==='material'?'材料名・厚み・色・種類で検索':'工程名で検索';
    renderPicker();
    $('estimatePicker').showModal();
    $('estimatePickerSearch').focus();
  }
  function pickerLimit(list) {return picker.rowId?1:30-list.length;}
  function pickerAvailable(item,list,row) { const key=pickerKey(picker.kind), value=String(item.id); return row?.[key]===value||!list.some(r=>r!==row&&r[key]===value); }
  function updatePickerFooter() {
    if(!picker)return;
    const {list,row}=pickerContext();if(!list)return;
    const count=picker.selected.size, limit=pickerLimit(list);
    $('estimatePickerCount').textContent=count+'件選択中'+(!row?' ／ 追加上限 '+limit+'件':'');
    $('estimatePickerConfirm').textContent=row?'選択した'+(picker.kind==='material'?'材料':'工程')+'に変更':count+'件を追加';
    $('estimatePickerConfirm').disabled=!count||count>limit;
  }
  function renderPicker() {
    if(!picker)return;
    const {list,row}=pickerContext();if(!list)return;
    const mat=picker.kind==='material';
    const filters=mat?[['all','すべて'],['board','板材'],['roll','ロール材'],['piece','個数材'],['favorite','★ お気に入り']]:[['all','すべて'],...pair(categories)];
    $('estimatePickerFilters').innerHTML=filters.map(([key,label])=>'<button type="button" class="estimate-filter'+(picker.filter===key?' active':'')+'" data-est-filter="'+key+'" aria-pressed="'+(picker.filter===key)+'">'+esc(label)+'</button>').join('');
    const items=pickerItems(picker.kind);
    const available=items.filter(item=>pickerAvailable(item,list,row));
    const allowed=new Set(available.map(item=>String(item.id)));
    for(const key of picker.selected)if(!allowed.has(key))picker.selected.delete(key);
    const words=searchKey(picker.query).split(/\s+/).filter(Boolean);
    const filtered=items.filter(item=>{
      const kind=mat?kindOf(item):item.category;
      const label=mat?[providers.materialLabel(item),item.name,item.category,item.thickness,item.color,kindLabel[kind],item.height,item.width,item.rollWidth,item.rollLength,item.packQuantity].join(' '):[item.name,categories[kind],item.unit,bases[item.basis]].join(' ');
      return (picker.filter==='all'||picker.filter==='favorite'&&item.favorite||picker.filter===kind)&&words.every(word=>searchKey(label).includes(word));
    });
    const limit=pickerLimit(list);
    $('estimatePickerList').innerHTML=filtered.length?filtered.map(item=>{
      const key=String(item.id), used=!allowed.has(key), checked=picker.selected.has(key);
      const disabled=used||(!row&&!checked&&picker.selected.size>=limit);
      const kind=mat?kindOf(item):item.category;
      const entry=mat?providers.materialPriceAt(item,state.date||providers.today()):null;
      const validPrice=v=>v!==null&&v!==''&&v!==undefined&&Number.isFinite(Number(v));
      const price=mat?(validPrice(entry?.price)?fmt(Number(entry.price))+'/'+({board:'枚',roll:'巻',piece:'購入単位'}[kind]):'価格未登録'):(validPrice(item.rate)?fmt(Number(item.rate))+'/'+item.unit:'単価未設定');
      const boardH=mat&&kind==='board'?providers.toMm(item.height,item.heightUnit):0,boardW=mat&&kind==='board'?providers.toMm(item.width,item.widthUnit):0;
      const spec=mat?(kindLabel[kind]+' ｜ '+(boardH>0&&boardW>0?boardH+' × '+boardW+' mm ｜ ':'')+providers.materialLabel(item).split(' ｜ ').slice(1).join(' ｜ ')):(categories[kind]+' ｜ '+bases[item.basis]+' ｜ '+item.unit);
      return '<label class="estimate-picker-item'+(used?' is-used':'')+(checked?' is-checked':'')+'"><input type="'+(row?'radio':'checkbox')+'" name="estimate-picker-item" value="'+esc(key)+'" data-est-pick'+(checked?' checked':'')+(disabled?' disabled':'')+'><span class="estimate-picker-item-text"><strong>'+(mat?swatchHtml(item.colorHex):'')+esc(item.name||'名称未設定')+(mat&&item.favorite?' <span class="estimate-star" aria-label="お気に入り">★</span>':'')+'</strong><small>'+esc(spec)+'</small></span><span class="estimate-picker-price">'+esc(used?'追加済み':price)+'</span></label>';
    }).join(''):'<p class="estimate-note estimate-picker-empty">'+(items.length?'一致する項目はありません。':'マスタに登録された項目がありません。')+'</p>';
    $('estimatePickerResultCount').textContent=filtered.length+'件表示';
    updatePickerFooter();
  }
  function changePicked(el) {
    if(!picker)return;
    const {list,row}=pickerContext();if(!list)return;
    const key=el.value;
    if(row){picker.selected.clear();if(el.checked)picker.selected.add(key);}
    else if(el.checked&&picker.selected.size<pickerLimit(list))picker.selected.add(key);
    else if(!el.checked)picker.selected.delete(key);
    // Retain the current focused checkbox and scroll position; limit is enforced in the state.
    $('estimatePickerList').querySelectorAll('[data-est-pick]').forEach(input=>{
      const selected=picker.selected.has(input.value);
      const key=pickerKey(picker.kind), used=row?.[key]!==input.value&&list.some(r=>r!==row&&r[key]===input.value);
      input.checked=selected;input.disabled=used||(!row&&!selected&&picker.selected.size>=pickerLimit(list));
      input.closest('label').classList.toggle('is-checked',selected);
    });
    updatePickerFooter();
  }
  function confirmPicker() {
    if(!picker)return;
    const {p,list,row}=pickerContext();if(!p||!list)return;
    const kind=picker.kind,key=pickerKey(kind), selected=pickerItems(kind).filter(i=>picker.selected.has(String(i.id))&&pickerAvailable(i,list,row));
    if(!selected.length||selected.length!==picker.selected.size||selected.length>pickerLimit(list)){renderPicker();return;}
    const created=[];
    for(const item of selected) {
      const r=row||(kind==='material'?material(p):operation());
      // A replacement is explicit. Refresh on selecting a different item; same selection keeps edits.
      if(r[key]!==String(item.id)){
        r[key]=String(item.id);
        if(kind==='material')applyMaterial(r);else {const beforeUnit=r.unit,beforeBasis=r.basis;applyRate(r);if(row&&(r.unit!==beforeUnit||r.basis!==beforeBasis))r.amount='';}
      }
      if(!row){list.push(r);created.push(r);}
    }
    picker=null;$('estimatePicker').close();
    renderProducts();
    const target=row||created[0];
    if(target)$('est-body-'+target.id)?.closest('[data-row]')?.querySelector('[data-est-action="toggle-row"]')?.focus();
  }
  function cancelPicker(){if($('estimatePicker')?.open)$('estimatePicker').close();picker=null;}
  function syncProductDimensions(p) {
    for(const r of p.materials) {
      if(!r.useCommon)continue;
      r.partH=p.partH;r.partW=p.partW;
      const body=$('est-body-'+r.id);
      for(const key of ['partH','partW']) {const el=body?.querySelector('[data-field="'+key+'"]');if(el)el.value=r[key];}
    }
  }
  function renderResults() {
    if(!state) return;
    const result=window.HikariEstimateMath.quote(state);
    const put=(key,value)=>{ const el=$(key);if(el)el.textContent=value; };
    const map={estimateMaterialTotal:result.categories.material,estimateSetupTotal:result.categories.setup,
      estimateProcessTotal:result.categories.process,estimateOtherTotal:result.categories.other,
      estimateOverheadTotal:result.overhead,estimateCostTotal:result.cost,estimateRecommended:result.recommended,
      estimateSale:result.sale,estimateProfit:result.profit};
    Object.entries(map).forEach(([k,v])=>put(k,result.valid?fmt(v):'—'));
    put('estimateProfitRate',result.valid&&result.profitRate!==null?result.profitRate.toFixed(1)+' %':'—');
    put('estimateMinApplied',result.valid&&result.minimumApplied?'最低受注金額を反映済み':'');
    $('estimateSaleCard').hidden=String(state.override).trim()==='';
    const single=state.products.length===1;
    $('estimateUnitCard').hidden=!single;
    put('estimateUnitLabel',result.override?'設定販売単価（1個）':'推奨販売単価（1個）');
    put('estimateUnitSale',single&&result.valid?fmt(result.products[0].sale/result.products[0].quantity):'—');
    const warning=$('estimateWarning');
    const warn=result.valid?[result.profit<0?'赤字の見積です。':'',result.belowMin?'最低受注金額を下回っています。':'',result.override?'販売価格は手動指定です。':''].filter(Boolean).join(' '):'';
    warning.hidden=!warn; warning.textContent=warn; warning.classList.toggle('is-danger',result.valid&&(result.profit<0||result.belowMin));
    $('estimateProfit').classList.toggle('is-negative',result.valid&&result.profit<0);
    const empty=state.products.every(p=>!p.materials.length&&!p.operations.length);
    const error=$('estimateCalcError');
    error.classList.toggle('is-waiting',empty);
    put('estimateCalcError',result.valid?'':empty?'材料または工程を追加すると計算を開始します。':result.errors[0]||'必要な項目を入力してください。');
    const rootFormat=(v,suffix)=>String(v).trim()===''?'未入力':(Number.isFinite(Number(v))?Number(v).toLocaleString('ja-JP',{maximumFractionDigits:2}):v)+suffix;
    put('estimateSettingsSummary','管理費 '+rootFormat(state.overheadRate,'%')+' ｜ 利益率 '+rootFormat(state.margin,'%')+' ｜ '+rootFormat(state.rounding,'円')+'切上げ ｜ 最低 '+rootFormat(state.minimum,'円')+(String(state.override).trim()!==''?' ｜ 手動 '+rootFormat(state.override,'円'):''));
    for(const p of state.products) {
      for(const [kind,rows] of [['material',p.materials],['operation',p.operations]]) {
        for(const [i,r] of rows.entries()) {
          const detail=result.detail[r.id], err=detail?.error||(!detail?'製作数量・データ種類数を確認してください。':'');
          const valid=!!detail&&!err;
          const amount=valid?fmt(detail.cost):'—';
          put('est-name-'+r.id,rowName(r,kind,i));
          const meta=kind==='material'?[kindLabel[r.masterKind]||'手入力',modes[r.mode],['area','rollAuto','sqm'].includes(r.mode)&&Number(r.partH)>0&&Number(r.partW)>0?r.partH+' × '+r.partW+' mm':''].filter(Boolean).join(' ｜ '):[categories[r.category],bases[r.basis],String(r.amount).trim()!==''?r.amount+' '+r.unit:''].filter(Boolean).join(' ｜ ');
          put('est-meta-'+r.id,meta);
          put('est-total-'+r.id,amount);put('est-head-total-'+r.id,amount);
          put('est-detail-'+r.id,err||detail.detail);
          $('est-detail-'+r.id)?.classList.toggle('is-invalid',!!err);
          const status=$('est-status-'+r.id);
          status.textContent=err;status.hidden=!err||r.expanded;
          status.closest('[data-row]').classList.toggle('is-incomplete',!!err);
          if(kind==='material'){
            put('est-advanced-'+r.id,advancedText(r));
            const group=modeGroup(r.mode);
            if(group==='roll'||group==='piece'){
              const divisor=Number(group==='roll'?r.rollLength:r.packQuantity),price=Number(r.price);
              const good=String(r.price).trim()!==''&&Number.isFinite(price)&&price>=0&&Number.isFinite(divisor)&&divisor>0;
              put('est-unit-'+r.id,good?'換算原価：'+(price/divisor).toLocaleString('ja-JP',{maximumFractionDigits:4})+' 円/'+(group==='roll'?'m':'個'):'購入価格と購入単位を入力してください。');
            }
          }
        }
        const complete=rows.every(r=>result.detail[r.id]&&!result.detail[r.id].error);
        const sum=rows.reduce((acc,r)=>acc+(result.detail[r.id]?.cost||0),0);
        put('est-'+kind+'-total-'+p.id,complete?fmt(sum):'入力待ち');
      }
      const rows=[...p.materials,...p.operations], summary=result.products.find(x=>x.id===p.id);
      const total=rows.reduce((acc,r)=>acc+(result.detail[r.id]?.cost||0),0);
      const complete=!!rows.length&&rows.every(r=>result.detail[r.id]&&!result.detail[r.id].error)&&summary?.quantity>0&&summary.subtotal===total;
      put('est-product-total-'+p.id,complete?fmt(summary.subtotal):'—');
    }
    $('estimateProductSummary').innerHTML=result.valid?result.products.map(p=>'<div class="estimate-product-summary-row"><strong>'+esc(p.name)+'</strong><span>'+p.quantity.toLocaleString('ja-JP')+' 個</span><dl><div><dt>原価（管理費込）</dt><dd>'+fmt(p.totalCost)+'</dd></div><div><dt>販売金額</dt><dd>'+fmt(p.sale)+'</dd></div><div class="estimate-unit-summary"><dt>販売単価／個</dt><dd>'+fmt(p.sale/p.quantity)+'</dd></div></dl></div>').join(''):'<p class="estimate-note">入力完了後に内訳を表示します。</p>';
    renderComparison(result);
  }
  function renderComparison(result=window.HikariEstimateMath.quote(state)) {
    const node=$('estimateComparison'); if(!node) return;
    const p=state.products.find(p=>p.id===state.compareId);
    const raw=String(state.compareQuantities).split(/[,、，\s]+/).filter(Boolean);
    if(!p || !raw.length || raw.some(x=>!/^\d+$/.test(x)||Number(x)<1||Number(x)>1000000)||raw.length>12) {
      node.textContent='1〜1,000,000の整数を最大12件指定してください。';return;
    }
    if(!result.valid){node.innerHTML='<p class="estimate-note estimate-comparison-wait">見積明細の入力が完了すると、数量ごとの価格を表示します。</p>';return;}
    const counts=[...new Set(raw.map(Number))].sort((a,b)=>a-b);
    const html=counts.map(quantity=>{
      const r=window.HikariEstimateMath.quote(state,{id:p.id,quantity});
      const target=r.products.find(x=>x.id===p.id);
      const current=quantity===Number(p.quantity);
      const first='<tr'+(current?' class="is-current"':'')+'><th scope="row">'+quantity.toLocaleString('ja-JP')+'個'+(current?'<small>現在</small>':'')+'</th>';
      return first+(r.valid?'<td>'+fmt(target.totalCost/quantity)+'</td><td>'+fmt(target.sale/quantity)+'</td><td>'+fmt(r.sale)+'</td>':'<td colspan="3" class="estimate-compare-unavailable">'+esc(r.errors[0]||'計算できません')+'</td>')+'</tr>';
    }).join('');
    node.innerHTML='<table class="estimate-compare-table"><thead><tr><th scope="col">製作数量</th><th scope="col">原価／個</th><th scope="col">推奨売価／個</th><th scope="col">全体推奨売価</th></tr></thead><tbody>'+html+'</tbody></table>';
  }

  /* Protected rate master. The unprotected backup API never reads this namespace. */
  function markRates(message) {
    rateNotice=message;
    const node=$('estimateRatesStatus');
    if(node) node.textContent=message;
  }
  function renderRates() {
    if(!$('estimateRateRows')) return;
    $('estimateRateRows').innerHTML=rateDraft.length?rateDraft.map((r,i)=>'<div class="estimate-rate-row" data-rate-row="'+esc(r.id)+'"><div class="estimate-line-head"><strong>加工 '+(i+1)+'</strong><button type="button" class="text-button estimate-delete" data-est-action="remove-rate">削除</button></div><div class="estimate-fields estimate-cols-3">'+field('name','加工名',r.name)+select('category','原価分類',pair(categories),r.category)+select('basis','適用単位',pair(bases),r.basis)+select('unit','作業量の単位',units.map(v=>[v,v]),r.unit)+num('rate','原価単価（円／'+r.unit+'）',r.rate??'',{placeholder:'未設定'})+'</div></div>').join(''):'<p class="estimate-note">加工単価はまだ登録されていません。</p>';
    markRates(rateNotice);
    ws().querySelectorAll('[data-est-action="save-rates"],[data-est-action="add-rate"]').forEach(b=>b.disabled=!ratesLoaded||rateLoading);
    $('estimateRateRows').querySelectorAll('input,select,button').forEach(el=>el.disabled=rateLoading);
  }
  async function loadRates(initial=false) {
    if(!unlocked || rateLoading) return;
    if(!initial && ratesDirty && !window.confirm('保存していない加工単価の変更は消去されます。再読み込みしますか？')) return;
    const epoch=authEpoch;
    rateLoading=true; markRates('共有加工単価を取得中…');renderRates();
    try {
      const data=await api('rates');
      if(epoch!==authEpoch||!unlocked) return;
      if(!Array.isArray(data.rates)||typeof data.revision!=='string') throw new Error('加工単価の応答形式が正しくありません。');
      revision=data.revision;
      rates=data.initialized?data.rates:defaultRates();
      rateDraft=rates.map(r=>({...r,rate:r.rate??''}));
      ratesLoaded=true; ratesDirty=false;
      markRates(data.initialized?'共有マスタ取得済み。必要な単価を変更して共有保存してください。':'加工項目のひな形です（単価未設定）。自社の原価を入力して共有保存してください。');
      renderProducts();
    } catch(err) {
      if(epoch!==authEpoch) return;
      if(err.status===401) {forceLogin=true;clearLocal('認証の有効期限が切れました。');return;}
      markRates('取得失敗：'+err.message+' 「再読み込み」で再試行してください。');
    } finally { if(epoch===authEpoch) {rateLoading=false; renderRates();} }
  }
  async function saveRates() {
    if(!ratesLoaded||rateLoading) return;
    let draft;
    try {
      draft=rateDraft.map(r=>{
        if(!r.name.trim()) throw new Error('加工名を入力してください。');
        const rate=String(r.rate??'').trim()===''?null:Number(r.rate);
        if(rate!==null&&(!Number.isFinite(rate)||rate<0||rate>1e8)) throw new Error('単価は0〜100,000,000円の範囲で入力してください。');
        return {...r,name:r.name.trim(),rate};
      });
    } catch(err) {markRates(err.message);return;}
    const epoch=authEpoch;
    rateLoading=true;markRates('共有保存中…');renderRates();
    // Disable editing until the response arrives so the saved snapshot is not silently overwritten.
    $('estimateRateRows').querySelectorAll('input,select,button').forEach(el=>el.disabled=true);
    try {
      const data=await api('rates','PUT',{rates:draft,revision});
      if(epoch!==authEpoch||!unlocked) return;
      rates=data.rates; revision=data.revision;
      rateDraft=rates.map(r=>({...r,rate:r.rate??''}));ratesDirty=false;
      markRates('全PC共有の加工単価を保存しました。既存見積内の単価は変更していません。');
      renderProducts();
    } catch(err) {
      if(epoch!==authEpoch) return;
      if(err.status===401) {forceLogin=true;clearLocal('認証の有効期限が切れました。');return;}
      markRates('保存失敗：'+err.message);
    } finally {if(epoch===authEpoch){rateLoading=false;renderRates();}}
  }
  function onInput(e) {
    if(!unlocked || !state) return;
    const el=e.target;
    if(el.id==='estimatePickerSearch'){if(picker){picker.query=el.value;renderPicker();}return;}
    if(el.id==='estimateCompareQuantities') {state.compareQuantities=el.value;renderComparison();return;}
    if(el.dataset.rootField) {state[el.dataset.rootField]=el.value;renderResults();return;}
    const k=el.dataset.field;if(!k)return;
    const rr=el.closest('[data-rate-row]');
    if(rr) {
      const r=rateDraft.find(r=>r.id===rr.dataset.rateRow);
      if(r && !rateLoading) {r[k]=el.value;ratesDirty=true;markRates('未保存の変更があります。');}
      return;
    }
    const {p,row}=getContext(el);
    // Apply material/mode selections atomically on change, not before their dependent fields.
    if(row&&['materialId','mode'].includes(k))return;
    if(row)row[k]=el.value;
    else if(p){p[k]=el.value;if(['partH','partW'].includes(k))syncProductDimensions(p);}
    if(p&&k==='name'&&!row) refreshCompareOptions();
    renderResults();
  }
  function onChange(e) {
    if(!unlocked||!state) return;
    const el=e.target, k=el.dataset.field;
    if(el.hasAttribute('data-est-pick')){changePicked(el);return;}
    if(el.id==='estimateCompareProduct') {state.compareId=el.value;renderComparison();return;}
    if(el.dataset.rootField) {state[el.dataset.rootField]=el.value;renderResults();return;}
    if(!k)return;
    const rr=el.closest('[data-rate-row]');
    if(rr) {
      const r=rateDraft.find(r=>r.id===rr.dataset.rateRow);
      if(r&&!rateLoading){r[k]=el.value;ratesDirty=true;markRates('未保存の変更があります。');if(k==='unit')renderRates();}
      return;
    }
    const {row,p}=getContext(el);
    if(row) {
      const previousMode=row.mode;
      row[k]=el.value;
      if(k==='mode'&&!row.materialId&&modeGroup(previousMode)!==modeGroup(row.mode))row.price='';
      if(k==='materialId') {applyMaterial(row);renderProducts();}
      else if(k==='rateId') {applyRate(row);renderProducts();}
      else if(k==='mode'||k==='unit')renderProducts();
      else renderResults();
    } else if(p) {p[k]=el.value;if(['partH','partW'].includes(k))syncProductDimensions(p);renderResults();}
  }
  function onClick(e) {
    if(!unlocked||!state) return;
    const button=e.target.closest('button');if(!button)return;
    if(button.dataset.estFilter&&picker) {
      picker.filter=button.dataset.estFilter;renderPicker();
      $('estimatePickerFilters').querySelector('[data-est-filter="'+picker.filter+'"]')?.focus();
      return;
    }
    if(button.dataset.estTab) {
      const tab=button.dataset.estTab;
      ws().querySelectorAll('[data-est-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.estTab===tab);b.setAttribute('aria-pressed',String(b.dataset.estTab===tab));});
      $('estimateCalcPanel').hidden=tab!=='calc';$('estimateRatesPanel').hidden=tab!=='rates';
      if(tab==='rates')renderRates();
      return;
    }
    const action=button.dataset.estAction;if(!action)return;
    const {p,row,list}=getContext(button);
    switch(action) {
      case 'reset':
        if(window.confirm('見積条件と製品明細をクリアしますか？')){cancelPicker();state=fresh();fillRoot();$('estimateSettings').open=false;renderProducts();}break;
      case 'add-product':
        if(state.products.length<30){state.products.push(product());renderProducts();}else window.alert('製品は30件まで追加できます。');break;
      case 'duplicate-product':
        if(!p)break;
        if(state.products.length>=30){window.alert('製品は30件まで追加できます。');break;}
        state.products.splice(state.products.indexOf(p)+1,0,{...p,id:id('p'),materials:p.materials.map(r=>({...r,id:id('m')})),operations:p.operations.map(r=>({...r,id:id('o')}))});renderProducts();break;
      case 'remove-product':
        if(p&&state.products.length>1&&window.confirm('この製品を削除しますか？')){state.products=state.products.filter(x=>x!==p);renderProducts();}break;
      case 'add-material':if(p)openPicker(p,'material');break;
      case 'add-operation':if(p)openPicker(p,'operation');break;
      case 'change-material':if(row)openPicker(p,'material',row);break;
      case 'change-operation':if(row)openPicker(p,'operation',row);break;
      case 'picker-confirm':confirmPicker();break;
      case 'picker-cancel':cancelPicker();break;
      case 'manual-material':
      case 'manual-operation':{
        if(!p)break;
        const a=action==='manual-material'?p.materials:p.operations;
        if(a.length>=30){window.alert('明細は各30件まで追加できます。');break;}
        const r=action==='manual-material'?material(p,true):operation(true);
        a.push(r);renderProducts();$('est-body-'+r.id)?.querySelector('input:not(:disabled)')?.focus();break;
      }
      case 'toggle-row':if(row){row.expanded=!row.expanded;button.setAttribute('aria-expanded',String(row.expanded));$('est-body-'+row.id).hidden=!row.expanded;renderResults();}break;
      case 'toggle-dimensions':if(row&&p){row.useCommon=!row.useCommon;if(row.useCommon)syncProductDimensions(p);renderProducts();$('est-body-'+row.id)?.querySelector('[data-est-action="toggle-dimensions"]')?.focus();}break;
      case 'duplicate-row':if(row){if(list.length>=30){window.alert('明細は各30件まで追加できます。');break;}const copy={...row,id:id(row.materialId!==undefined?'m':'o'),expanded:true};list.splice(list.indexOf(row)+1,0,copy);renderProducts();$('est-body-'+copy.id)?.querySelector('input:not(:disabled)')?.focus();}break;
      case 'remove-row':if(row&&window.confirm('この明細を削除しますか？')){list.splice(list.indexOf(row),1);renderProducts();}break;
      case 'refresh-material':if(row){applyMaterial(row);renderProducts();}break;
      case 'refresh-rate':if(row){const priorUnit=row.unit,priorBasis=row.basis;applyRate(row);if(row.unit!==priorUnit||row.basis!==priorBasis)row.amount='';renderProducts();}break;
      case 'detach-material':if(row){row.manualName=row.masterName||row.manualName;row.materialId='';applyMaterial(row);renderProducts();}break;
      case 'detach-operation':if(row){row.rateId='';renderProducts();}break;
      case 'reload-rates':void loadRates();break;
      case 'save-rates':void saveRates();break;
      case 'add-rate':
        if(!ratesLoaded||rateLoading)break;
        if(rateDraft.length>=100){markRates('加工単価は100件まで登録できます。');break;}
        rateDraft.push({id:id('rate'),name:'',category:'process',basis:'unit',unit:'分',rate:''});ratesDirty=true;markRates('未保存の変更があります。');renderRates();break;
      case 'remove-rate':{
        const rr=button.closest('[data-rate-row]');if(!rr||rateLoading)break;
        if(window.confirm('この加工項目を削除しますか？（共有保存すると反映）')){rateDraft=rateDraft.filter(r=>r.id!==rr.dataset.rateRow);ratesDirty=true;markRates('未保存の変更があります。');renderRates();}
        break;
      }
    }
  }
  window.HikariEstimate=Object.freeze({init,navigate});
})();
