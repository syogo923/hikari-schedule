/* Ver4.1.1 – estimate UI, isolated from existing portal data and history. */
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
  let rateLoading = false, rateNotice = '', seq = 0, channel;

  // Only local IDs: no server credential or sensitive data are stored in browser storage.
  function id(prefix) { return prefix + Date.now().toString(36) + '-' + (++seq).toString(36); }
  function material(source) { return {id:id('m'), materialId:'', manualName:'', price:'', stockH:'', stockW:'', partH:source?.partH||'', partW:source?.partW||'', pieces:'1', loss:'0', yield:'', sheets:'', mode:'area', masterKind:'', rollWidth:'', rollLength:'', manualLength:'', lengthBasis:'lot', rotation:'auto', gap:'0', sideMargin:'0', endMargin:'0', packQuantity:'1', spec:'', colorHex:'', priceDate:'', note:''}; }
  function operation() { return {id:id('o'), rateId:'', name:'', category:'process', basis:'unit', unit:'分', amount:'', rate:''}; }
  function product() { return {id:id('p'), name:'', quantity:'1', designs:'1', materials:[material()], operations:[]}; }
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
    state=null; rates=[]; rateDraft=[]; revision=''; ratesLoaded=false; ratesDirty=false;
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
    return '<label>'+esc(label)+'<input type="'+type+'" data-field="'+key+'" autocomplete="off" value="'+esc(value)+'"'+attrs+(opts.placeholder?' placeholder="'+esc(opts.placeholder)+'"':'')+'></label>';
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
  function materialOptions(r) {
    const items=providers.materials().sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite)||String(a.name).localeCompare(String(b.name),'ja'));
    const list=[['','手入力・選択しない'],...items.map(m=>[String(m.id),providers.materialLabel(m)])];
    if(r.materialId && !items.some(m=>String(m.id)===r.materialId)) list.push([r.materialId,'登録なし（取得済み価格を保持）']);
    return list;
  }
  function materialHtml(r,i) {
    const swatch=/^#[0-9a-f]{6}$/i.test(r.colorHex)?'<i class="estimate-color" style="background:'+r.colorHex+'" aria-hidden="true"></i>':'';
    const specs=r.spec?'<p class="estimate-material-spec">'+swatch+esc(r.spec)+(r.priceDate?' ｜ '+esc(r.priceDate)+' 改定':'')+'</p>':'';
    const note=r.note?'<p class="estimate-note estimate-notice">'+esc(r.note)+'</p>':'';
    let dim='';
    const partFields=()=>num('partH','使用部分 縦 (mm)',r.partH,{min:0.000001})+num('partW','使用部分 横 (mm)',r.partW,{min:0.000001});
    const lossField=()=>num('loss','ロス率 (%)',r.loss,{max:95,step:0.1});
    const rollLength=()=>num('rollLength','ロール全長 (m)',r.rollLength,{min:0.000001,max:10000000});
    if(r.mode==='area') dim='<div class="estimate-fields estimate-cols-4">'+num('stockH','材料 縦 (mm)',r.stockH,{min:0.000001})+num('stockW','材料 横 (mm)',r.stockW,{min:0.000001})+partFields()+lossField()+'</div>';
    else if(r.mode==='fixed') dim='<div class="estimate-fields estimate-cols-2">'+num('sheets','使用板枚数（固定）',r.sheets,{min:1,max:1000000,step:1})+'<p class="estimate-note">数量を変更してもこの枚数は固定されます。</p></div>';
    else if(r.mode==='yield'||r.mode==='sheet') dim='<div class="estimate-fields estimate-cols-2">'+num('yield','板1枚あたりの取り数',r.yield,{min:1,max:1000000,step:1})+'<p class="estimate-note">'+(r.mode==='sheet'?'不足分は板1枚分の価格で切り上げます。':'必要個数分だけ按分し、残材の利用を想定します。')+'</p></div>';
    else if(r.mode==='rollAuto') {
      dim='<div class="estimate-roll-settings"><div class="estimate-fields estimate-cols-2">'+num('rollWidth','ロール幅 (mm)',r.rollWidth,{min:0.000001,max:10000000})+rollLength()+'</div>'+
        '<div class="estimate-fields estimate-cols-2">'+partFields()+'</div>'+
        '<div class="estimate-fields estimate-cols-4">'+num('gap','製品間隔 (mm)',r.gap,{max:1000000})+num('sideMargin','左右の余白・片側 (mm)',r.sideMargin,{max:1000000})+num('endMargin','前後の余白・片側 (mm)',r.endMargin,{max:1000000})+lossField()+'</div>'+
        '<div class="estimate-fields estimate-cols-2">'+select('rotation','配置方向',[['auto','自動：必要長が少ない方'],['normal','回転なし'],['rotated','90°回転']],r.rotation)+'<p class="estimate-note">同一方向の整列配置で比較します。余白・間隔は実際の出力条件を入力してください。</p></div>'+
        '<p class="estimate-note" id="est-unit-'+r.id+'"></p></div>';
    } else if(r.mode==='rollManual') {
      dim='<div class="estimate-roll-settings"><div class="estimate-fields estimate-cols-3">'+rollLength()+num('manualLength','実使用長 (m)',r.manualLength,{min:0.000001,max:10000000})+select('lengthBasis','使用長の適用単位',[['lot','この製品明細全体（固定）'],['unit','製品1個あたり']],r.lengthBasis)+'</div><p class="estimate-note" id="est-unit-'+r.id+'"></p><p class="estimate-note">余白・ロスを含んだ実使用長を指定してください。固定の場合は数量比較でも長さが変わりません。</p></div>';
    } else if(r.mode==='piece') {
      dim='<div class="estimate-fields estimate-cols-2">'+num('packQuantity','購入単位の入数 (個)',r.packQuantity,{min:1,max:1000000,step:1})+'<p class="estimate-note" id="est-unit-'+r.id+'"></p></div>';
    } else if(r.mode==='sqm') {
      dim='<div class="estimate-fields estimate-cols-3">'+partFields()+lossField()+'</div>';
    } else if(r.mode==='flat') {
      dim='<p class="estimate-note">この製品明細全体へ一度だけ加算します。</p>';
    }
    const priceLabel=modeGroup(r.mode)==='roll'?'1巻の購入価格 (円)':r.mode==='piece'?'購入単位の価格 (円)':r.mode==='sqm'?'1m²の価格 (円)':r.mode==='flat'?'固定金額 (円)':'板1枚の価格 (円)';
    const hasPieces=!['fixed','flat','rollManual'].includes(r.mode);
    return '<div class="estimate-line" data-kind="material" data-row="'+r.id+'"><div class="estimate-line-head"><strong>材料 '+(i+1)+'</strong><button type="button" class="text-button estimate-delete" data-est-action="remove-row" aria-label="材料'+(i+1)+'を削除">削除</button></div>'+
      '<div class="estimate-fields estimate-cols-2 estimate-material-picker">'+select('materialId','材料マスタ',materialOptions(r),r.materialId)+'<button class="secondary" type="button" data-est-action="refresh-material"'+(!r.materialId?' disabled':'')+'>マスタ価格を再取得</button></div>'+
      specs+note+(!r.materialId?'<div class="estimate-fields estimate-cols-2">'+field('manualName','材料名（任意）',r.manualName,{placeholder:'例：支給材・特注材'})+'</div>':'')+'<div class="estimate-fields estimate-cols-3">'+select('mode','計算方法',modeOptions(r),r.mode)+num('price',priceLabel,r.price)+ (!hasPieces?'':num('pieces','製品1個あたりの使用片数',r.pieces,{min:1,max:1000000,step:1}))+'</div>'+dim+
      '<div class="estimate-line-result"><span id="est-detail-'+r.id+'"></span><strong id="est-total-'+r.id+'">—</strong></div></div>';
  }
  function operationOptions(r) {
    const list=[['','手入力'],...rates.map(rate=>[rate.id,rate.name+'（'+(rate.rate==null?'単価未設定':fmt(rate.rate)+'/'+rate.unit)+'）'])];
    if(r.rateId&&!rates.some(x=>x.id===r.rateId)) list.push([r.rateId,'登録なし（取得済み単価を保持）']);
    return list;
  }
  function operationHtml(r,i) {
    return '<div class="estimate-line" data-kind="operation" data-row="'+r.id+'"><div class="estimate-line-head"><strong>工程 '+(i+1)+'</strong><button type="button" class="text-button estimate-delete" data-est-action="remove-row">削除</button></div>'+
      '<div class="estimate-fields estimate-cols-2">'+select('rateId','加工単価マスタ',operationOptions(r),r.rateId)+field('name','工程名',r.name,{placeholder:'例：レーザー加工'})+'</div>'+
      '<div class="estimate-fields estimate-cols-3">'+select('category','原価分類',pair(categories),r.category)+select('basis','費用を加算する単位',pair(bases),r.basis)+select('unit','作業量の単位',units.map(v=>[v,v]),r.unit)+'</div>'+
      '<div class="estimate-fields estimate-cols-2">'+num('amount','作業量 ('+r.unit+'／適用単位)',r.amount)+num('rate','原価単価 (円／'+r.unit+')',r.rate)+'</div>'+(r.rateId?'<div class="estimate-actions"><button type="button" class="text-button" data-est-action="refresh-rate">マスタ単価を再取得</button></div>':'')+
      '<div class="estimate-line-result"><span id="est-detail-'+r.id+'"></span><strong id="est-total-'+r.id+'">—</strong></div></div>';
  }
  function productHtml(p,i) {
    return '<article class="estimate-card estimate-product" data-product="'+p.id+'"><div class="estimate-card-head estimate-wrap"><h3>製品 '+(i+1)+'</h3><div class="estimate-actions"><button type="button" class="text-button" data-est-action="duplicate-product">複製</button><button type="button" class="text-button estimate-delete" data-est-action="remove-product"'+(state.products.length===1?' disabled':'')+'>削除</button></div></div>'+
      '<div class="estimate-fields estimate-cols-3">'+field('name','製品名',p.name,{placeholder:'例：3t アクリル銘板'})+num('quantity','製作数量 (個)',p.quantity,{min:1,max:1000000,step:1})+num('designs','データ種類数',p.designs,{min:1,max:1000000,step:1})+'</div>'+
      '<div class="estimate-subhead"><h4>材料費</h4><button type="button" class="secondary" data-est-action="add-material">＋ 材料</button></div>'+
      (p.materials.map(materialHtml).join('')||'<p class="estimate-note">材料費なし（支給材など）</p>')+
      '<div class="estimate-subhead"><h4>段取り・加工・経費</h4><button type="button" class="secondary" data-est-action="add-operation">＋ 工程</button></div>'+
      (p.operations.map(operationHtml).join('')||'<p class="estimate-note">必要なデータ制作・加工工程・外注費などを追加できます。</p>')+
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
    refreshCompareOptions(); renderResults();
  }
  function getContext(el) {
    const p=state?.products.find(p=>p.id===el.closest('[data-product]')?.dataset.product);
    const line=el.closest('[data-row]'); const list=line?.dataset.kind==='material'?p?.materials:p?.operations;
    return {p,line,list,row:list?.find(r=>r.id===line?.dataset.row)};
  }
  function applyMaterial(r) {
    if(!r.materialId) { r.masterKind='';r.spec='';r.colorHex='';r.priceDate='';r.note=''; return; }
    const m=providers.materials().find(m=>String(m.id)===r.materialId);
    if(!m) {r.note='マスタから材料を取得できません。入力済みの金額を確認してください。';return;}
    const date=state.date || providers.today();
    const entry=providers.materialPriceAt(m,date);
    const kind=['roll','piece'].includes(m.materialKind)?m.materialKind:'board';
    r.masterKind=kind;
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
    const warning=$('estimateWarning');
    const warn=result.valid?[result.profit<0?'赤字の見積です。':'',result.belowMin?'最低受注金額を下回っています。':'',result.override?'販売価格は手動指定です。':''].filter(Boolean).join(' '):'';
    warning.hidden=!warn; warning.textContent=warn; warning.classList.toggle('is-danger',result.valid&&(result.profit<0||result.belowMin));
    $('estimateProfit').classList.toggle('is-negative',result.valid&&result.profit<0);
    put('estimateCalcError',result.valid?'':result.errors[0]||'必要な項目を入力してください。');
    for(const [key,detail] of Object.entries(result.detail)) {
      put('est-total-'+key,detail.error?'—':fmt(detail.cost));
      put('est-detail-'+key,detail.error||detail.detail);
      $('est-detail-'+key)?.classList.toggle('is-invalid',!!detail.error);
    }
    // Clear any stale line outputs when a parent quantity is invalid.
    for(const p of state.products) for(const row of [...p.materials,...p.operations]) if(!result.detail[row.id]) {put('est-total-'+row.id,'—');put('est-detail-'+row.id,'数量・種類数を確認してください。');}
    for(const p of state.products) for(const r of p.materials) {
      const group=modeGroup(r.mode);
      if(group!=='roll'&&group!=='piece')continue;
      const divisor=Number(group==='roll'?r.rollLength:r.packQuantity);
      const price=Number(r.price);
      const valid=String(r.price).trim()!==''&&Number.isFinite(price)&&price>=0&&Number.isFinite(divisor)&&divisor>0;
      put('est-unit-'+r.id,valid?'換算原価：'+(price/divisor).toLocaleString('ja-JP',{maximumFractionDigits:4})+' 円/'+(group==='roll'?'m':'個'):'購入価格と購入単位を入力してください。');
    }
    for(const p of result.products) put('est-product-total-'+p.id,result.valid?fmt(p.subtotal):'—');
    $('estimateProductSummary').innerHTML=result.valid?result.products.map(p=>'<div class="estimate-product-summary-row"><strong>'+esc(p.name)+'</strong><span>'+p.quantity.toLocaleString('ja-JP')+' 個</span><dl><div><dt>原価（管理費込）</dt><dd>'+fmt(p.totalCost)+'</dd></div><div><dt>販売金額</dt><dd>'+fmt(p.sale)+'</dd></div><div><dt>平均販売単価</dt><dd>'+fmt(p.sale/p.quantity)+'</dd></div></dl></div>').join(''):'<p class="estimate-note">入力完了後に内訳を表示します。</p>';
    renderComparison();
  }
  function renderComparison() {
    const node=$('estimateComparison'); if(!node) return;
    const p=state.products.find(p=>p.id===state.compareId);
    const raw=String(state.compareQuantities).split(/[,、，\s]+/).filter(Boolean);
    if(!p || !raw.length || raw.some(x=>!/^\d+$/.test(x)||Number(x)<1||Number(x)>1000000)||raw.length>12) {
      node.textContent='1〜1,000,000の整数を最大12件指定してください。';return;
    }
    const counts=[...new Set(raw.map(Number))].sort((a,b)=>a-b);
    const html=counts.map(quantity=>{
      const r=window.HikariEstimateMath.quote(state,{id:p.id,quantity});
      const target=r.products.find(x=>x.id===p.id);
      return '<div class="estimate-comparison-row"><strong>'+quantity.toLocaleString('ja-JP')+' 個</strong>'+
        (r.valid?'<div><small>対象原価／個</small>'+fmt(target.totalCost/quantity)+'</div><div><small>対象推奨売価／個</small>'+fmt(target.sale/quantity)+'</div><div><small>全体推奨売価</small>'+fmt(r.sale)+'</div>':'<p class="estimate-note">'+esc(r.errors[0])+'</p>')+'</div>';
    }).join('');
    node.innerHTML=html;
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
    else if(p)p[k]=el.value;
    if(p&&k==='name'&&!row) refreshCompareOptions();
    renderResults();
  }
  function onChange(e) {
    if(!unlocked||!state) return;
    const el=e.target, k=el.dataset.field;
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
    } else if(p) {p[k]=el.value;renderResults();}
  }
  function onClick(e) {
    if(!unlocked||!state) return;
    const button=e.target.closest('button');if(!button)return;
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
        if(window.confirm('見積条件と製品明細をクリアしますか？')){state=fresh();fillRoot();renderProducts();}break;
      case 'add-product':
        if(state.products.length<30){state.products.push(product());renderProducts();}else window.alert('製品は30件まで追加できます。');break;
      case 'duplicate-product':
        if(!p)break;
        if(state.products.length>=30){window.alert('製品は30件まで追加できます。');break;}
        state.products.splice(state.products.indexOf(p)+1,0,{...p,id:id('p'),materials:p.materials.map(r=>({...r,id:id('m')})),operations:p.operations.map(r=>({...r,id:id('o')}))});renderProducts();break;
      case 'remove-product':
        if(p&&state.products.length>1&&window.confirm('この製品を削除しますか？')){state.products=state.products.filter(x=>x!==p);renderProducts();}break;
      case 'add-material':
      case 'add-operation': {
        if(!p)break;
        const a=action==='add-material'?p.materials:p.operations;
        if(a.length>=30){window.alert('明細は各30件まで追加できます。');break;}
        a.push(action==='add-material'?material(p.materials.find(r=>Number(r.partH)>0&&Number(r.partW)>0)):operation());renderProducts();break;
      }
      case 'remove-row': if(row){list.splice(list.indexOf(row),1);renderProducts();}break;
      case 'refresh-material': if(row){applyMaterial(row);renderProducts();}break;
      case 'refresh-rate': if(row){applyRate(row);renderProducts();}break;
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
