(function(){
  var I18N=window.BarnyardI18n;
  function t(k,vars){ return I18N.t(k,vars); }
  function localizeErr(msg){ return I18N.translateApiError(msg); }
  var KEY_LEGACY='barnyard-demo-v1', S;
  var sessionUser=null, inviteToken='';
  var lastEventJson={}, baseRev={}, syncGen={}, ackedGen={}, deletedAt={};
  var lastCurrent=null, syncTimer=null, pullTimer=null, syncing=false, syncQueued=false;
  var nextPullAt=0, retryDelay=1000, pendingRender=false, booting=false;
  var filterStatus='all', filterQ='';
  var dlgResolve=null, dlgMode='alert', dlgLastFocus=null, peopleLastFocus=null;

  function uid(p){return (p||'id')+Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
  function money(n){ return I18N.formatMoney(n); }
  function esc(s){var d=document.createElement('div');d.textContent=s==null?'':String(s);return d.innerHTML}
  var $=function(i){return document.getElementById(i)};

  function migrate(raw){
    if(!raw||!raw.events) return null;
    raw.version=2;
    raw.events.forEach(function(ev){
      if(typeof ev.feePct!=='number') ev.feePct=0;
      if(!Array.isArray(ev.buyers)) ev.buyers=[];
      if(typeof ev.isExample!=='boolean'){
        ev.isExample=!!(ev.lots&&ev.lots.length&&/wilkes county youth|county fair|example|demo|sample/i.test(ev.name||''));
      }
      if(typeof ev.saleDate!=='string') ev.saleDate='';
      var pd=Number(ev.payoutDeadlineDays);
      if(!Number.isFinite(pd)||pd<0) ev.payoutDeadlineDays=14;
      if(!Array.isArray(ev.payouts)) ev.payouts=[];
      (ev.lots||[]).forEach(function(l){
        if(!l.id) l.id=uid('lot');
        if(!Array.isArray(l.addOns)) l.addOns=[];
        if(l.buyerId===undefined) l.buyerId=null;
        if(l.price===undefined) l.price=null;
        if(l.buyer==null) l.buyer='';
        if(l.club==null) l.club='';
        if(l.weight!=null && l.weight!==''){ var w=Number(l.weight); l.weight=Number.isFinite(w)&&w>0?w:null; } else l.weight=null;
      });
      ev.buyers.forEach(function(b){
        if(!b.id) b.id=uid('buy');
        if(typeof b.paid!=='boolean') b.paid=false;
        if(b.paidAt==null) b.paidAt=b.paid?null:null;
        if(b.business==null) b.business='';
        if(b.phone==null) b.phone='';
        if(b.num==null) b.num=0;
      });
      (ev.payouts||[]).forEach(function(p){
        if(!p.id) p.id=uid('pay');
        if(p.status!=='picked_up'&&p.status!=='owed') p.status='owed';
        if(p.pickupDate==null) p.pickupDate='';
        if(p.pickupDetail==null) p.pickupDetail='';
        if(p.note==null) p.note='';
      });
      if(!Array.isArray(ev.lotTombstones)) ev.lotTombstones=[];
      if(!Array.isArray(ev.buyerTombstones)) ev.buyerTombstones=[];
      stampMissing(ev);
    });
    return raw;
  }

  function stampMissing(ev, t){
    t=t||Date.now();
    if(!ev.metaTouchedAt) ev.metaTouchedAt=t;
    if(!ev.orderTouchedAt) ev.orderTouchedAt=t;
    (ev.lots||[]).forEach(function(l){
      if(!l.touchedAt) l.touchedAt=t;
      (l.addOns||[]).forEach(function(a){ if(a && !a.touchedAt) a.touchedAt=t; });
    });
    (ev.buyers||[]).forEach(function(b){ if(!b.touchedAt) b.touchedAt=t; });
  }
  function touch(obj){ if(obj) obj.touchedAt=Date.now(); return obj; }
  function touchMeta(ev){ ev.metaTouchedAt=Date.now(); }
  function touchOrder(ev){ ev.orderTouchedAt=Date.now(); }
  function addTomb(ev, key, id){
    if(!id) return;
    ev[key]=ev[key]||[];
    ev[key].push({id:id, deletedAt:Date.now()});
    if(ev[key].length>1000) ev[key]=ev[key].slice(-1000);
  }
  function eventLatestTouch(ev){
    if(!ev) return 0;
    var t=Math.max(Number(ev.metaTouchedAt)||0, Number(ev.orderTouchedAt)||0);
    (ev.lots||[]).forEach(function(l){
      t=Math.max(t, Number(l.touchedAt)||0);
      (l.addOns||[]).forEach(function(a){ t=Math.max(t, Number(a&&a.touchedAt)||0); });
    });
    (ev.buyers||[]).forEach(function(b){ t=Math.max(t, Number(b.touchedAt)||0); });
    (ev.payouts||[]).forEach(function(p){ t=Math.max(t, Number(p.touchedAt)||0); });
    return t;
  }
  function blankEvent(name){
    var t=Date.now();
    return {id:uid('e'), name:name, feePct:0, isExample:false, saleDate:'', payoutDeadlineDays:14,
      metaTouchedAt:t, orderTouchedAt:t, buyers:[], lots:[], payouts:[], lotTombstones:[], buyerTombstones:[]};
  }

  function seed(){
    var id=uid('e'), t=Date.now();
    var saleDate=new Date(t-20*86400000).toISOString().slice(0,10);
    var clubs=['North Wilkes 4-H','West Wilkes FFA','Millers Creek 4-H','Roaring River 4-H','Wilkes Central FFA'];
    var specs=[
      {sp:'Rabbit',de:'Pair of Mini Rex, 10 wks',wt:null},
      {sp:'Rabbit',de:'Holland Lop buck',wt:4.2},
      {sp:'Hen',de:'Pen of 3 Buff Orpingtons',wt:null},
      {sp:'Hen',de:'Rhode Island Red pullet',wt:5.5},
      {sp:'Goat',de:'Nubian wether',wt:62},
      {sp:'Goat',de:'Boer market wether',wt:78},
      {sp:'Sheep',de:'Hampshire market lamb',wt:118},
      {sp:'Sheep',de:'Dorset ewe lamb',wt:95},
      {sp:'Pig',de:'Yorkshire barrow',wt:245},
      {sp:'Steer',de:'Angus steer',wt:1120}
    ];
    var exNames=['Maddie R.','Tyler B.','Ava P.','Jordan K.','Sam H.','Casey M.','Riley T.','Alex K.','Drew L.','Emma S.','Noah C.','Lily W.','Ethan D.','Grace F.','Hannah M.'];
    var buyerDefs=[
      {num:3,name:'Hayes Feed & Seed',business:'Hayes Feed & Seed',phone:'828-555-0142',paid:true,paidAt:saleDate},
      {num:7,name:'Pat Lawson',business:'',phone:'828-555-0199',paid:false,paidAt:''},
      {num:12,name:'Mountain View Farms',business:'Mountain View Farms LLC',phone:'828-555-0100',paid:true,paidAt:saleDate},
      {num:15,name:'Hometown Bank',business:'Hometown Bank',phone:'',paid:false,paidAt:''},
      {num:18,name:'Wilkes Co-op',business:'Wilkes Farmers Co-op',phone:'828-555-0177',paid:true,paidAt:''},
      {num:22,name:'Jordan Lee',business:'',phone:'',paid:false,paidAt:''},
      {num:31,name:'Carolina Meats',business:'Carolina Meats Inc',phone:'828-555-0133',paid:false,paidAt:''},
      {num:36,name:'First Baptist BBQ',business:'',phone:'',paid:true,paidAt:saleDate},
      {num:41,name:'Lee Family',business:'',phone:'828-555-0188',paid:false,paidAt:''},
      {num:44,name:'Tractor Town',business:'Tractor Town',phone:'',paid:true,paidAt:''},
      {num:52,name:'Community Support',business:'',phone:'',paid:true,paidAt:''}
    ];
    var buyers=buyerDefs.map(function(b){
      return touch({id:uid('buy'),num:b.num,name:b.name,business:b.business,phone:b.phone,paid:!!b.paid,paidAt:b.paidAt||''});
    });
    var lots=[], sold=0, bi=0;
    for(var n=1;n<=24;n++){
      var spec=specs[(n-1)%specs.length];
      var ex=exNames[(n-1)%exNames.length];
      var club=clubs[(n-1)%clubs.length];
      var soldThis=n<=19;
      var b=soldThis?buyers[bi%buyers.length]:null;
      if(soldThis) bi++;
      var price=soldThis?(40+((n*17)%90)+(spec.wt?Math.round(spec.wt/8):0)):null;
      var lot=touch({id:uid('lot'),n:n,ex:ex,sp:spec.sp,de:spec.de,club:club,weight:spec.wt,
        buyer:soldThis?(b?b.name:''):'',buyerId:soldThis&&b?b.id:null,price:price,addOns:[]});
      if(n===1) lot.addOns=[touch({id:uid('ao'),amount:25,note:'Support from neighbors',buyerName:'Community Support',buyerId:buyers[10].id,touchedAt:t})];
      lots.push(lot);
      if(soldThis) sold++;
    }
    var payouts=[
      touch({id:uid('pay'),ex:'Maddie R.',status:'picked_up',pickupDate:saleDate,pickupDetail:'Mom — check #1042',note:''}),
      touch({id:uid('pay'),ex:'Tyler B.',status:'picked_up',pickupDate:new Date(t-86400000*15).toISOString().slice(0,10),pickupDetail:'Dad',note:''}),
      touch({id:uid('pay'),ex:'Ava P.',status:'owed',pickupDate:'',pickupDetail:'',note:'Traveling — will pick up next week'}),
      touch({id:uid('pay'),ex:'Jordan K.',status:'owed',pickupDate:'',pickupDetail:'',note:''}),
      touch({id:uid('pay'),ex:'Sam H.',status:'picked_up',pickupDate:new Date(t-86400000*12).toISOString().slice(0,10),pickupDetail:'Exhibitor',note:''})
    ];
    return {version:2,current:id,events:[{
      id:id,name:'Demo — Wilkes County Youth Livestock Sale',feePct:5,isExample:true,saleDate:saleDate,payoutDeadlineDays:14,
      metaTouchedAt:t,orderTouchedAt:t,lotTombstones:[],buyerTombstones:[],buyers:buyers,lots:lots,payouts:payouts
    }]};
  }

  function linkBuyers(state){
    (state.events||[]).forEach(function(ev){
      (ev.lots||[]).forEach(function(l){
        if(l.price!=null && l.buyer && !l.buyerId){
          var b=(ev.buyers||[]).find(function(x){return x.name===l.buyer||x.business===l.buyer});
          if(b) l.buyerId=b.id;
        }
      });
    });
  }
  function cacheKey(){ return 'barnyard-cache-'+sessionUser.id; }
  function resetSyncState(){
    lastEventJson={}; baseRev={}; syncGen={}; ackedGen={}; deletedAt={};
    lastCurrent=null; nextPullAt=0; retryDelay=1000;
  }
  function rememberEvents(){
    var seen={};
    (S.events||[]).forEach(function(ev){
      seen[ev.id]=true;
      lastEventJson[ev.id]=JSON.stringify(ev);
    });
    Object.keys(lastEventJson).forEach(function(id){ if(!seen[id]) delete lastEventJson[id]; });
  }
  function loadCache(){
    try{
      var raw=JSON.parse(localStorage.getItem(cacheKey())||'null');
      if(!raw||!Array.isArray(raw.events)) return false;
      var before=raw.events.map(function(ev){ return JSON.stringify(ev); });
      S=migrate(raw);
      if(!S) return false;
      linkBuyers(S);
      baseRev=(raw.sync&&raw.sync.baseRev)||{};
      syncGen=(raw.sync&&raw.sync.syncGen)||{};
      ackedGen=(raw.sync&&raw.sync.ackedGen)||{};
      deletedAt=(raw.sync&&raw.sync.deletedAt)||{};
      S.events.forEach(function(ev,i){
        if(before[i]!==JSON.stringify(ev)) syncGen[ev.id]=(syncGen[ev.id]||0)+1;
      });
      rememberEvents();
      lastCurrent=S.current;
      return true;
    }catch(e){ return false; }
  }
  function persistCache(){
    if(!sessionUser||!S) return;
    try{
      localStorage.setItem(cacheKey(), JSON.stringify({
        version:2, current:S.current, events:S.events,
        sync:{baseRev:baseRev, syncGen:syncGen, ackedGen:ackedGen, deletedAt:deletedAt}
      }));
    }catch(e){}
  }
  function diffEvents(){
    var changed=false, seen={};
    (S.events||[]).forEach(function(ev){
      seen[ev.id]=true;
      var j=JSON.stringify(ev);
      if(lastEventJson[ev.id]!==j){
        lastEventJson[ev.id]=j;
        syncGen[ev.id]=(syncGen[ev.id]||0)+1;
        if(deletedAt[ev.id]) delete deletedAt[ev.id];
        changed=true;
      }
    });
    Object.keys(lastEventJson).forEach(function(id){
      if(!seen[id]){
        delete lastEventJson[id];
        deletedAt[id]=Date.now();
        syncGen[id]=(syncGen[id]||0)+1;
        changed=true;
      }
    });
    return changed;
  }
  function save(){
    if(!S||!sessionUser) return;
    var dataChanged=diffEvents();
    var currentChanged=lastCurrent!==S.current;
    lastCurrent=S.current;
    if(!dataChanged && !currentChanged) return;
    persistCache();
    if(dataChanged) scheduleSync();
  }
  function cur(){
    if(!S||!S.events||!S.events.length) return null;
    var e=S.events.find(function(ev){return ev.id===S.current})||S.events[0];
    if(!e) return null;
    S.current=e.id;
    return e;
  }
  function pickCurrent(){
    if(!S) return;
    if(S.current && S.events.some(function(e){return e.id===S.current})) return;
    var list=S.events.filter(function(e){return !e.isExample});
    if(!list.length) list=S.events.slice();
    if(!list.length){ S.current=null; return; }
    var best=list[0], bestT=eventLatestTouch(best);
    list.forEach(function(ev){
      var t=eventLatestTouch(ev);
      if(t>=bestT){ best=ev; bestT=t; }
    });
    S.current=best.id;
  }

  function setSync(mode){
    var el=$('syncState'); if(!el) return;
    el.classList.remove('ok','wait','bad');
    if(mode==='saving'){ el.textContent=t('sync.saving'); el.classList.add('wait'); }
    else if(mode==='pending'){ el.textContent=t('sync.pending'); el.classList.add('wait'); }
    else if(mode==='offline'){ el.textContent=t('sync.offline'); el.classList.add('bad'); }
    else if(mode==='error'){ el.textContent=t('sync.error'); el.classList.add('bad'); }
    else { el.textContent=t('sync.saved'); el.classList.add('ok'); }
  }
  function offlineSyncMode(){
    if(typeof navigator!=='undefined' && navigator.onLine===false) return hasDirty()?'pending':'offline';
    return null;
  }
  function applyOfflineSyncPill(){
    var mode=offlineSyncMode();
    if(mode) setSync(mode);
  }
  function hasDirty(){
    var ids=Object.keys(syncGen);
    for(var i=0;i<ids.length;i++) if((syncGen[ids[i]]||0)>(ackedGen[ids[i]]||0)) return true;
    return false;
  }
  function scheduleSync(ms){
    if(!sessionUser||booting) return;
    clearTimeout(syncTimer);
    if(offlineSyncMode()) setSync(offlineSyncMode());
    else if(hasDirty()) setSync('saving');
    syncTimer=setTimeout(function(){ flushSync(); }, ms==null?400:ms);
  }
  function startLoops(){
    if(pullTimer) clearInterval(pullTimer);
    pullTimer=setInterval(function(){
      if(sessionUser && document.visibilityState!=='hidden') flushSync({pull:true});
    }, 8000);
  }
  function stopLoops(){
    if(pullTimer) clearInterval(pullTimer);
    pullTimer=null;
    clearTimeout(syncTimer);
    syncTimer=null;
  }
  async function api(path, opts){
    opts=opts||{};
    var headers={'X-Barnyard':'1'};
    if(opts.body!==undefined) headers['Content-Type']='application/json';
    var res;
    try{
      res=await fetch(path,{
        method:opts.method||'GET',
        headers:headers,
        credentials:'same-origin',
        body:opts.body!==undefined?JSON.stringify(opts.body):undefined
      });
    }catch(e){
      var off=new Error('offline'); off.offline=true; throw off;
    }
    var data={};
    try{ data=await res.json(); }catch(e2){ data={}; }
    if(!res.ok){
      var err=new Error((data&&data.error)||'Request failed');
      err.status=res.status; err.data=data; throw err;
    }
    return data;
  }
  function findEvent(id){ return (S.events||[]).find(function(e){return e.id===id})||null; }
  function ackClean(id){ ackedGen[id]=syncGen[id]||0; }
  function applyCleanRemote(sale){
    baseRev[sale.id]=sale.rev||0;
    if(sale.deleted){
      S.events=S.events.filter(function(e){return e.id!==sale.id});
      delete lastEventJson[sale.id];
      delete deletedAt[sale.id];
      if(S.current===sale.id) S.current=null;
      ackClean(sale.id);
      return;
    }
    if(!sale.data) return;
    var idx=S.events.findIndex(function(e){return e.id===sale.id});
    if(idx>=0) S.events[idx]=sale.data; else S.events.push(sale.data);
    lastEventJson[sale.id]=JSON.stringify(sale.data);
    delete deletedAt[sale.id];
    ackClean(sale.id);
  }
  function resolveAgainst(sale){
    if(!sale) return;
    var local=findEvent(sale.id);
    if(sale.deleted){
      if(!local){ baseRev[sale.id]=sale.rev||0; delete deletedAt[sale.id]; ackClean(sale.id); return; }
      if((sale.deletedAt||0)>=eventLatestTouch(local)){
        S.events=S.events.filter(function(e){return e.id!==sale.id});
        delete lastEventJson[sale.id];
        delete deletedAt[sale.id];
        baseRev[sale.id]=sale.rev||0;
        if(S.current===sale.id) S.current=null;
        ackClean(sale.id);
      } else baseRev[sale.id]=sale.rev||0;
      return;
    }
    if(!sale.data){ baseRev[sale.id]=0; return; }
    if(!local){
      if(deletedAt[sale.id] && deletedAt[sale.id]>=eventLatestTouch(sale.data)){
        baseRev[sale.id]=sale.rev||0;
        return;
      }
      delete deletedAt[sale.id];
      S.events.push(sale.data);
      lastEventJson[sale.id]=JSON.stringify(sale.data);
      baseRev[sale.id]=sale.rev||0;
      ackClean(sale.id);
      return;
    }
    var merged=(window.BarnyardMerge&&window.BarnyardMerge.mergeEvents(local, sale.data))||sale.data;
    merged.id=sale.id;
    S.events[S.events.indexOf(local)]=merged;
    lastEventJson[sale.id]=JSON.stringify(merged);
    baseRev[sale.id]=sale.rev||0;
  }
  function userIsEditing(){
    var el=document.activeElement;
    if(!el||!el.closest) return false;
    if(el.tagName!=='INPUT'&&el.tagName!=='TEXTAREA'&&el.tagName!=='SELECT') return false;
    return !!(el.closest('#addForm')||el.closest('#buyerForm')||el.closest('#lots')||el.closest('#feeForm')||el.closest('#dlg')||el.closest('#peopleDlg')||el.closest('#secPayouts'));
  }
  function safeRender(){
    if(!S) return;
    if(userIsEditing()){ pendingRender=true; return; }
    pendingRender=false;
    render();
  }
  function collectPush(){
    var push=[], seen={};
    (S.events||[]).forEach(function(ev){
      seen[ev.id]=true;
      if((syncGen[ev.id]||0)>(ackedGen[ev.id]||0)){
        push.push({id:ev.id, baseRev:baseRev[ev.id]||0, deleted:false, data:ev, gen:syncGen[ev.id]});
      }
    });
    Object.keys(deletedAt).forEach(function(id){
      if(seen[id]) return;
      if((syncGen[id]||0)>(ackedGen[id]||0)){
        push.push({id:id, baseRev:baseRev[id]||0, deleted:true, deletedAt:deletedAt[id], gen:syncGen[id]});
      }
    });
    return push;
  }
  function applyResults(res, pushed){
    var genById={};
    pushed.forEach(function(p){ genById[p.id]=p.gen; });
    (res.results||[]).forEach(function(r){
      if(r.ok){
        baseRev[r.id]=r.rev;
        if((syncGen[r.id]||0)===genById[r.id]){
          if(r.deleted){
            delete deletedAt[r.id];
            delete lastEventJson[r.id];
          } else if(r.data){
            var curEv=findEvent(r.id);
            var j=JSON.stringify(r.data);
            if(curEv && JSON.stringify(curEv)!==j){
              S.events[S.events.indexOf(curEv)]=r.data;
              lastEventJson[r.id]=j;
            }
          }
          ackClean(r.id);
        }
      } else if(r.conflict){
        resolveAgainst(r.sale||{id:r.id, rev:0, deleted:false, data:null});
      }
    });
    (res.changes||[]).forEach(function(sale){
      var dirty=(syncGen[sale.id]||0)>(ackedGen[sale.id]||0);
      if(!dirty) applyCleanRemote(sale);
      else if((baseRev[sale.id]||0)!==(sale.rev||0)) resolveAgainst(sale);
    });
  }
  async function flushSync(opts){
    if(!sessionUser||!S) return;
    opts=opts||{};
    if(syncing){ syncQueued=true; return; }
    var push=collectPush();
    var shouldPull=!!opts.pull || push.length>0 || Date.now()>=nextPullAt;
    if(!push.length && !shouldPull){
      if(navigator.onLine!==false && !hasDirty()) setSync('saved');
      return;
    }
    if(navigator.onLine===false){
      setSync(hasDirty()?'pending':'offline');
      scheduleSync(Math.min(retryDelay, 5000));
      return;
    }
    syncing=true;
    if(push.length) setSync('saving');
    try{
      var body={
        push:push.map(function(p){
          return {id:p.id, baseRev:p.baseRev, deleted:!!p.deleted, deletedAt:p.deletedAt, data:p.deleted?undefined:p.data};
        }),
        known:Object.keys(baseRev).map(function(id){ return {id:id, rev:baseRev[id]}; })
      };
      var res=await api('/api/sync',{method:'POST', body:body});
      applyResults(res, push);
      nextPullAt=Date.now()+5000;
      retryDelay=1000;
      pickCurrent();
      persistCache();
      safeRender();
      if(hasDirty()){ setSync('saving'); scheduleSync(300); }
      else setSync('saved');
    }catch(e){
      if(e.status===401){ forceSignedOut(); return; }
      setSync(e.offline||navigator.onLine===false?(hasDirty()?'pending':'offline'):'error');
      scheduleSync(retryDelay);
      retryDelay=Math.min(15000, retryDelay*2);
    }finally{
      syncing=false;
      if(syncQueued){ syncQueued=false; scheduleSync(50); }
    }
  }
  async function initialPull(){
    var res=await api('/api/sales');
    var sales=res.sales||[];
    var serverIds={};
    sales.forEach(function(sale){ serverIds[sale.id]=true; });
    (S.events||[]).forEach(function(ev){
      if(!serverIds[ev.id]){
        baseRev[ev.id]=0;
        if((syncGen[ev.id]||0)<=(ackedGen[ev.id]||0)) syncGen[ev.id]=(ackedGen[ev.id]||0)+1;
      }
    });
    sales.forEach(function(sale){
      var dirty=(syncGen[sale.id]||0)>(ackedGen[sale.id]||0);
      if(!dirty) applyCleanRemote(sale);
      else if((baseRev[sale.id]||0)!==(sale.rev||0)) resolveAgainst(sale);
    });
    pickCurrent();
    nextPullAt=Date.now()+5000;
    persistCache();
    if(S.events.length) safeRender();
    if(hasDirty()) scheduleSync(80);
  }

  function lotSale(l){return l.price==null?0:Number(l.price)||0}
  function lotAddons(l){return (l.addOns||[]).reduce(function(a,x){return a+(Number(x.amount)||0)},0)}
  function lotFee(l,pct){return lotSale(l)*((Number(pct)||0)/100)}
  function lotNet(l,pct){return lotSale(l)-lotFee(l,pct)+lotAddons(l)}
  function buyerLabel(b){return '#'+b.num+' '+b.name+(b.business?' ('+b.business+')':'')}

  function exhibitorNet(ev,ex){
    var gross=0,fee=0,add=0;
    (ev.lots||[]).forEach(function(l){
      if(l.price==null||l.ex!==ex) return;
      gross+=lotSale(l); fee+=lotFee(l,ev.feePct); add+=lotAddons(l);
    });
    return gross-fee+add;
  }
  function exhibitorsWithSales(ev){
    var seen={}, out=[];
    (ev.lots||[]).forEach(function(l){
      if(l.price==null||!l.ex) return;
      if(!seen[l.ex]){ seen[l.ex]=true; out.push(l.ex); }
    });
    return out.sort();
  }
  function findPayout(ev,ex){
    return (ev.payouts||[]).find(function(p){return p.ex===ex})||null;
  }
  function ensurePayout(ev,ex){
    var p=findPayout(ev,ex);
    if(p) return p;
    p=touch({id:uid('pay'),ex:ex,status:'owed',pickupDate:'',pickupDetail:'',note:''});
    ev.payouts=ev.payouts||[]; ev.payouts.push(p);
    return p;
  }
  function payoutDeadlineDate(ev){
    var days=Number(ev.payoutDeadlineDays);
    if(!Number.isFinite(days)||days<0) days=14;
    var base=ev.saleDate?new Date(ev.saleDate+'T12:00:00'):new Date(ev.metaTouchedAt||Date.now());
    if(isNaN(base.getTime())) base=new Date();
    var d=new Date(base.getTime());
    d.setDate(d.getDate()+days);
    return d;
  }
  function formatDateISO(d){
    if(!d) return '';
    if(typeof d==='string') return d.slice(0,10);
    return d.toISOString().slice(0,10);
  }
  function payoutSummary(ev){
    var totalOwed=0, paidOut=0, outstanding=0;
    exhibitorsWithSales(ev).forEach(function(ex){
      var amt=exhibitorNet(ev,ex);
      if(amt<=0) return;
      totalOwed+=amt;
      var p=findPayout(ev,ex);
      var st=p&&p.status==='picked_up'?'picked_up':'owed';
      if(st==='picked_up') paidOut+=amt; else outstanding+=amt;
    });
    return {totalOwed:totalOwed,paidOut:paidOut,outstanding:outstanding,deadline:payoutDeadlineDate(ev)};
  }

  function findBuyerByNum(ev,num){
    num=String(num).trim();
    if(!num) return null;
    return (ev.buyers||[]).find(function(b){return String(b.num)===num})||null;
  }
  function ensureBuyer(ev, nameOrNum, typedName){
    // Prefer bidder number match; else use typed name; create registry entry only when number matches or we have a name
    var byNum=findBuyerByNum(ev, nameOrNum);
    if(byNum) return byNum;
    var name=(typedName||nameOrNum||'').trim();
    if(!name) return null;
    var existing=(ev.buyers||[]).find(function(b){return b.name.toLowerCase()===name.toLowerCase()});
    if(existing) return existing;
    return null; // keep free-typed buyer without forcing registry
  }

  /* ---------- dialogs (replace prompt/alert/confirm) ---------- */
  function openDlg(opts){
    return new Promise(function(resolve){
      dlgLastFocus=document.activeElement;
      dlgResolve=resolve; dlgMode=opts.mode||'alert';
      $('dlgTitle').textContent=opts.title||'';
      $('dlgMsg').textContent=opts.message||'';
      $('dlgMsg').classList.toggle('hidden',!opts.message);
      var body=$('dlgBody'); body.innerHTML='';
      if(opts.fields){
        opts.fields.forEach(function(f){
          var lab=document.createElement('label'); lab.className='fld';
          lab.innerHTML='<span>'+esc(f.label)+'</span>';
          var inp=document.createElement(f.type==='textarea'?'textarea':'input');
          if(f.type!=='textarea') inp.type=f.type||'text';
          inp.id='dlg_'+f.name; inp.name=f.name;
          if(f.value!=null) inp.value=f.value;
          if(f.placeholder) inp.placeholder=f.placeholder;
          if(f.required) inp.required=true;
          if(f.min!=null) inp.min=f.min;
          if(f.step!=null) inp.step=f.step;
          if(f.autofocus) inp.setAttribute('data-autofocus','1');
          lab.appendChild(inp); body.appendChild(lab);
        });
      }
      $('dlgOk').textContent=opts.okText||t('dlg.ok');
      $('dlgCancel').textContent=opts.cancelText||t('dlg.cancel');
      $('dlgCancel').classList.toggle('hidden', dlgMode==='alert');
      $('dlg').classList.remove('hidden');
      var focusEl=body.querySelector('[data-autofocus]')|| (dlgMode==='alert'?$('dlgOk'):body.querySelector('input,textarea')) || $('dlgOk');
      setTimeout(function(){focusEl&&focusEl.focus()},30);
    });
  }
  function closeDlg(val){
    $('dlg').classList.add('hidden');
    var r=dlgResolve; dlgResolve=null; if(r) r(val);
    if(dlgLastFocus && dlgLastFocus.focus) try{ dlgLastFocus.focus(); }catch(ignore){}
    dlgLastFocus=null;
  }
  function readDlgFields(){
    var out={}; $('dlgBody').querySelectorAll('input,textarea').forEach(function(el){out[el.name]=el.value}); return out;
  }
  function dlgAlert(title,message){return openDlg({mode:'alert',title:title,message:message,okText:t('dlg.ok')})}
  function dlgConfirm(title,message){return openDlg({mode:'confirm',title:title,message:message,okText:t('dlg.yes'),cancelText:t('dlg.cancel')})}
  function dlgPrompt(title,message,fields){return openDlg({mode:'prompt',title:title,message:message,fields:fields,okText:t('dlg.save'),cancelText:t('dlg.cancel')})}

  $('dlgCancel').onclick=function(){closeDlg(null)};
  $('dlgOk').onclick=function(){
    if(dlgMode==='alert') closeDlg(true);
    else if(dlgMode==='confirm') closeDlg(true);
    else {
      var fields=$('dlgBody').querySelectorAll('input,textarea');
      for(var i=0;i<fields.length;i++){ if(fields[i].required && !String(fields[i].value).trim()){ fields[i].focus(); return; } }
      closeDlg(readDlgFields());
    }
  };
  $('dlg').addEventListener('keydown',function(e){
    if(e.key==='Escape'){e.preventDefault();closeDlg(null)}
    if(e.key==='Enter' && e.target.tagName!=='TEXTAREA'){e.preventDefault();$('dlgOk').click()}
    if(e.key==='Tab' && !$('dlg').classList.contains('hidden')){
      var nodes=$('dlg').querySelectorAll('button,input,textarea,select,[href],summary');
      var list=Array.prototype.filter.call(nodes,function(el){return !el.disabled && el.offsetParent!==null;});
      if(!list.length) return;
      var first=list[0], last=list[list.length-1];
      if(e.shiftKey && document.activeElement===first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement===last){ e.preventDefault(); first.focus(); }
    }
  });
  $('dlg').addEventListener('click',function(e){if(e.target===$('dlg')) closeDlg(null)});

  /* ---------- theme ---------- */
  function applyTheme(){
    var t=localStorage.getItem('barnyard-theme');
    if(t==='light'||t==='dark') document.documentElement.setAttribute('data-theme',t);
    else document.documentElement.removeAttribute('data-theme');
  }
  $('themeBtn').onclick=function(){
    var cur=document.documentElement.getAttribute('data-theme');
    var next=cur==='dark'?'light':(cur==='light'?'':'dark');
    if(!cur){
      var prefersDark=window.matchMedia('(prefers-color-scheme:dark)').matches;
      next=prefersDark?'light':'dark';
    }
    if(next){document.documentElement.setAttribute('data-theme',next);localStorage.setItem('barnyard-theme',next)}
    else{document.documentElement.removeAttribute('data-theme');localStorage.removeItem('barnyard-theme')}
  };

  /* ---------- tabs ---------- */
  var TAB_NAMES=['Lots','Buyers','Payouts','Reports'];
  function showTab(name){
    TAB_NAMES.forEach(function(n){
      var on=n===name;
      var tab=$('tab'+n);
      var panel=$('sec'+n);
      tab.setAttribute('aria-selected',on?'true':'false');
      tab.tabIndex=on?0:-1;
      panel.classList.toggle('hidden',!on);
      panel.hidden=!on;
      if(on) panel.setAttribute('tabindex','-1');
    });
  }
  function focusAppTab(name){
    showTab(name);
    var panel=$('sec'+name);
    if(panel && !panel.hidden) panel.focus();
    if(name==='Buyers') renderBuyers();
    if(name==='Payouts') renderPayouts();
  }
  TAB_NAMES.forEach(function(n){
    $('tab'+n).onclick=function(){ focusAppTab(n); if(n==='Lots') render(); };
  });
  $('authTabs').addEventListener('keydown', function(e){
    if($('authTabs').classList.contains('hidden')) return;
    var login=$('authTabLogin').getAttribute('aria-selected')==='true';
    var next=login?'signup':'login';
    if(e.key==='ArrowRight' || e.key==='ArrowDown' || e.key==='ArrowLeft' || e.key==='ArrowUp'){
      e.preventDefault();
      showAuthTab(next);
      (login?$('authTabSignup'):$('authTabLogin')).focus();
    } else if(e.key==='Home'){ e.preventDefault(); showAuthTab('login'); $('authTabLogin').focus(); }
    else if(e.key==='End'){ e.preventDefault(); showAuthTab('signup'); $('authTabSignup').focus(); }
  });
  var saleTablist=document.querySelector('nav[aria-label="Sale sections"] [role="tablist"]');
  if(saleTablist){
    saleTablist.addEventListener('keydown', function(e){
      var idx=TAB_NAMES.findIndex(function(n){ return $('tab'+n).getAttribute('aria-selected')==='true'; });
      if(idx<0) idx=0;
      var next=idx;
      if(e.key==='ArrowRight' || e.key==='ArrowDown') next=(idx+1)%TAB_NAMES.length;
      else if(e.key==='ArrowLeft' || e.key==='ArrowUp') next=(idx-1+TAB_NAMES.length)%TAB_NAMES.length;
      else if(e.key==='Home') next=0;
      else if(e.key==='End') next=TAB_NAMES.length-1;
      else return;
      e.preventDefault();
      focusAppTab(TAB_NAMES[next]);
      $('tab'+TAB_NAMES[next]).focus();
    });
  }

  /* ---------- render ---------- */
  function totals(ev){
    var sold=ev.lots.filter(function(l){return l.price!=null});
    var gross=sold.reduce(function(a,l){return a+lotSale(l)},0);
    var add=ev.lots.reduce(function(a,l){return a+lotAddons(l)},0);
    var fee=sold.reduce(function(a,l){return a+lotFee(l,ev.feePct)},0);
    var net=gross-fee+add;
    var weighedGross=0, wt=0;
    sold.forEach(function(l){
      var w=Number(l.weight);
      if(!Number.isFinite(w)||w<=0) return;
      weighedGross+=lotSale(l);
      wt+=w;
    });
    return {sold:sold.length,gross:gross,add:add,fee:fee,net:net,avg:sold.length?gross/sold.length:0,totalWeight:wt,avgLb:wt>0?weighedGross/wt:0};
  }

  function firstUnsoldIndex(lots){
    for(var i=0;i<lots.length;i++) if(lots[i].price==null) return i;
    return -1;
  }

  function filteredLots(ev){
    var q=filterQ.trim().toLowerCase();
    return ev.lots.map(function(l,i){return {l:l,i:i}}).filter(function(x){
      if(filterStatus==='sold' && x.l.price==null) return false;
      if(filterStatus==='unsold' && x.l.price!=null) return false;
      if(!q) return true;
      return (x.l.ex||'').toLowerCase().indexOf(q)>=0 || (x.l.sp||'').toLowerCase().indexOf(q)>=0 || (x.l.de||'').toLowerCase().indexOf(q)>=0 || (x.l.club||'').toLowerCase().indexOf(q)>=0;
    });
  }

  function render(){
    var ev=cur();
    if(!ev){ save(); return; }
    var sel=$('evt'); sel.innerHTML='';
    S.events.forEach(function(e){
      var o=document.createElement('option'); o.value=e.id; o.textContent=e.name; if(e.id===ev.id)o.selected=true; sel.appendChild(o);
    });
    $('evtline').textContent=ev.name+(ev.feePct?(' · '+ev.feePct+t('fee.suffix')):'');
    $('fFee').value=ev.feePct||0;
    $('fSaleDate').value=ev.saleDate||'';
    $('fPayoutDays').value=ev.payoutDeadlineDays!=null?ev.payoutDeadlineDays:14;
    $('exampleBanner').classList.toggle('hidden',!ev.isExample);

    var tot=totals(ev);
    $('tLots').textContent=ev.lots.length;
    $('tSold').textContent=tot.sold;
    $('tGross').textContent=money(tot.gross);
    $('tAddons').textContent=money(tot.add);
    $('tFee').textContent=money(tot.fee);
    $('tAvg').textContent=tot.sold?money(tot.avg):'—';
    var lbWrap=$('tAvgLbWrap');
    if(tot.totalWeight>0){ lbWrap.classList.remove('hidden'); $('tAvgLb').textContent=money(tot.avgLb)+'/'+t('lot.lb'); }
    else { lbWrap.classList.add('hidden'); }
    $('tNet').textContent=money(tot.net);

    var nextIdx=firstUnsoldIndex(ev.lots);
    var box=$('lots'); box.innerHTML='';
    var list=filteredLots(ev);
    if(!ev.lots.length){box.innerHTML='<div class="empty">'+esc(t('empty.noLots'))+'</div>';save();return}
    if(!list.length){box.innerHTML='<div class="empty">'+esc(t('empty.noMatch'))+'</div>';save();return}

    list.forEach(function(item){
      var l=item.l, i=item.i;
      var d=document.createElement('div');
      d.className='lot'+(l.price!=null?' sold':'')+(i===nextIdx?' next-up':'');
      d.setAttribute('role','listitem');
      d.setAttribute('data-idx',i);

      var nextBadge=i===nextIdx?' <span class="badge">'+esc(t('lot.nextUp'))+'</span>':'';
      var meta=[];
      if(l.club) meta.push(esc(l.club));
      if(l.weight!=null&&Number(l.weight)>0) meta.push(Number(l.weight)+' '+t('lot.lb'));
      var info='<div><h3>'+esc(l.sp)+' &middot; '+esc(l.ex)+nextBadge+'</h3><small>'+esc(l.de||t('lot.noDesc'))+(meta.length?' · '+meta.join(' · '):'')+'</small>';
      var ao=lotAddons(l);
      if(l.price!=null){
        info+='<div class="addons">'+esc(t('lot.sale'))+' '+money(l.price);
        if(ao) info+=' · '+esc(t('print.addons'))+' <strong>'+money(ao)+'</strong>';
        if(ev.feePct) info+=' · '+esc(t('print.fee'))+' '+money(lotFee(l,ev.feePct))+' · '+esc(t('print.net'))+' '+money(lotNet(l,ev.feePct));
        info+='</div>';
      }
      info+='<div class="lot-actions">';
      info+='<button type="button" class="ghost sm" data-edit="'+i+'" aria-label="'+esc(t('aria.editLot',{n:l.n}))+'">'+esc(t('act.edit'))+'</button>';
      info+='<button type="button" class="ghost sm" data-up="'+i+'" '+(i===0?'disabled':'')+' aria-label="'+esc(t('aria.moveLotUp'))+'">↑</button>';
      info+='<button type="button" class="ghost sm" data-down="'+i+'" '+(i===ev.lots.length-1?'disabled':'')+' aria-label="'+esc(t('aria.moveLotDown'))+'">↓</button>';
      if(l.price!=null) info+='<button type="button" class="ghost sm" data-addon="'+i+'" aria-label="'+esc(t('aria.addonLot',{n:l.n}))+'">'+esc(t('act.addon'))+'</button>';
      info+='<button type="button" class="danger sm" data-rm="'+i+'" aria-label="'+esc(t('aria.removeLot',{n:l.n}))+'">'+esc(t('act.remove'))+'</button>';
      info+='</div></div>';

      var right='';
      if(l.price!=null){
        right='<div class="sale"><div><div class="price">'+money(l.price)+'</div><small>'+esc(l.buyer||t('lot.noBuyer'))+'</small></div>'+
          '<button type="button" class="ghost sm" data-undo="'+i+'" aria-label="'+esc(t('aria.undoLot',{n:l.n}))+'">'+esc(t('act.undo'))+'</button></div>';
      } else {
        var opts='<option value="">'+esc(t('lot.bidderOpt'))+'</option>';
        (ev.buyers||[]).slice().sort(function(a,b){return a.num-b.num}).forEach(function(b){
          opts+='<option value="'+esc(String(b.num))+'">'+esc('#'+b.num+' '+b.name)+'</option>';
        });
        right='<form class="sale" data-sell="'+i+'">'+
          '<label class="sr-only" for="buyNum'+i+'">'+esc(t('aria.bidderNum'))+'</label>'+
          '<select id="buyNum'+i+'" name="bidder" aria-label="'+esc(t('aria.bidderNum'))+'">'+opts+'</select>'+
          '<label class="sr-only" for="buyName'+i+'">'+esc(t('buyer.name'))+'</label>'+
          '<input id="buyName'+i+'" name="buyer" placeholder="'+esc(t('lot.buyerPh'))+'" aria-label="'+esc(t('buyer.name'))+'" autocomplete="off">'+
          '<label class="sr-only" for="buyPrice'+i+'">'+esc(t('aria.salePrice'))+'</label>'+
          '<input id="buyPrice'+i+'" name="price" type="number" min="0" step="0.01" placeholder="'+esc(t('lot.pricePh'))+'" aria-label="'+esc(t('aria.salePrice'))+'" required>'+
          '<button type="submit">'+esc(t('act.sell'))+'</button></form>';
      }

      d.innerHTML='<div class="num">'+l.n+'</div>'+info+right;
      box.appendChild(d);
    });
    save();
    if(!$('secBuyers').classList.contains('hidden')) renderBuyers();
    if(!$('secPayouts').classList.contains('hidden')) renderPayouts();
  }

  function renderBuyers(){
    var ev=cur(), box=$('buyers'); box.innerHTML='';
    if(!ev.buyers.length){box.innerHTML='<div class="empty">'+esc(t('empty.noBuyers'))+'</div>';return}
    ev.buyers.slice().sort(function(a,b){return a.num-b.num}).forEach(function(b){
      var due=0;
      ev.lots.forEach(function(l){
        if(l.price==null) return;
        var match=l.buyerId===b.id || (!l.buyerId && l.buyer && l.buyer.toLowerCase()===b.name.toLowerCase());
        if(match) due+=lotSale(l);
        (l.addOns||[]).forEach(function(a){
          if(a.buyerId===b.id || (a.buyerName&&a.buyerName.toLowerCase()===b.name.toLowerCase())) due+=Number(a.amount)||0;
        });
      });
      var row=document.createElement('div'); row.className='buyer-row';
      row.innerHTML='<div class="bn">'+esc(String(b.num))+'</div>'+
        '<div><strong>'+esc(b.name)+'</strong>'+(b.business?'<br><small>'+esc(b.business)+'</small>':'')+
        (b.phone?'<br><small>'+esc(b.phone)+'</small>':'')+
        '<br><small>'+esc(t('buyer.due'))+' '+money(due)+'</small> · <span class="'+(b.paid?'paid':'unpaid')+'">'+(b.paid?t('buyer.paidLbl')+(b.paidAt?' '+esc(b.paidAt):''):t('buyer.unpaidLbl'))+'</span></div>'+
        '<div style="display:flex;flex-direction:column;gap:4px">'+
        '<button type="button" class="ghost sm" data-buyer-paid="'+esc(b.id)+'">'+(b.paid?t('buyer.markUnpaid'):t('buyer.markPaid'))+'</button>'+
        '<button type="button" class="ghost sm" data-buyer-edit="'+esc(b.id)+'">'+esc(t('act.edit'))+'</button>'+
        '<button type="button" class="danger sm" data-buyer-rm="'+esc(b.id)+'">'+esc(t('act.remove'))+'</button></div>';
      box.appendChild(row);
    });
  }

  function renderPayouts(){
    var ev=cur(); if(!ev) return;
    var sum=payoutSummary(ev);
    var dl=I18N.formatDateISO(sum.deadline);
    $('payoutDeadlineLine').textContent=ev.saleDate
      ? t('payout.deadline',{date:dl})+(sum.outstanding>0&&Date.now()>sum.deadline.getTime()?t('payout.deadlineOverdue'):'')
      : t('payout.setSaleDate',{days:ev.payoutDeadlineDays});
    var totEl=$('payoutTotals');
    totEl.innerHTML='<div><b>'+money(sum.totalOwed)+'</b><span class="note">'+esc(t('payout.totalNet'))+'</span></div>'+
      '<div><b>'+money(sum.paidOut)+'</b><span class="note">'+esc(t('payout.pickedUpLbl'))+'</span></div>'+
      '<div><b>'+money(sum.outstanding)+'</b><span class="note">'+esc(t('payout.outstandingLbl'))+'</span></div>';
    var list=$('payoutList'); list.innerHTML='';
    var names=exhibitorsWithSales(ev);
    if(!names.length){ list.innerHTML='<div class="empty">'+esc(t('empty.noPayouts'))+'</div>'; }
    else {
      var now=Date.now();
      names.forEach(function(ex){
        var amt=exhibitorNet(ev,ex);
        var p=ensurePayout(ev,ex);
        var picked=p.status==='picked_up';
        var overdue=!picked&&ev.saleDate&&now>sum.deadline.getTime();
        var row=document.createElement('div');
        row.className='payout-row'+(overdue?' overdue-row':'');
        row.innerHTML='<div><strong>'+esc(ex)+'</strong> · '+esc(t('payout.net'))+' '+money(amt)+
          '<br><span class="'+(picked?'paid':'unpaid')+'">'+(picked?t('payout.pickedUp'):t('payout.owed'))+'</span>'+
          (picked&&p.pickupDate?' · '+esc(p.pickupDate):'')+
          (picked&&p.pickupDetail?' · '+esc(p.pickupDetail):'')+
          (p.note?'<br><small>'+esc(p.note)+'</small>':'')+
          (overdue?' <span class="overdue">'+esc(t('payout.overdueLbl'))+'</span>':'')+
          '</div><div style="display:flex;flex-direction:column;gap:4px">'+
          '<button type="button" class="ghost sm" data-payout-edit="'+esc(p.id)+'">'+(picked?t('payout.editPickup'):t('payout.recordPickup'))+'</button>'+
          (picked?'<button type="button" class="ghost sm" data-payout-unpick="'+esc(p.id)+'">'+esc(t('payout.markOwed'))+'</button>':'')+
          '</div>';
        list.appendChild(row);
      });
    }
    var bal=$('buyerBalanceList'); bal.innerHTML='';
    var unpaid=[];
    (ev.buyers||[]).forEach(function(b){
      var d=buyerDue(ev,b);
      if(d.total>0 && !b.paid) unpaid.push({b:b,d:d});
    });
    if(!unpaid.length){
      bal.innerHTML='<div class="empty">'+esc(t('empty.buyersPaid'))+'</div>';
    } else {
      var rows=unpaid.map(function(x){
        return '<tr><th scope="row">'+esc(String(x.b.num))+'</th><td>'+esc(x.b.name)+'</td><td>'+money(x.d.total)+'</td><td><span class="unpaid">'+esc(t('buyer.unpaidLbl'))+'</span></td></tr>';
      }).join('');
      bal.innerHTML='<table class="data-table"><caption class="sr-only">'+esc(t('buyer.captionOutstanding'))+'</caption><thead><tr><th scope="col">'+esc(t('buyer.num'))+'</th><th scope="col">'+esc(t('buyer.name'))+'</th><th scope="col">'+esc(t('print.amount'))+'</th><th scope="col">'+esc(t('print.status'))+'</th></tr></thead><tbody>'+rows+'</tbody></table>';
    }
    save();
  }

  /* ---------- events ---------- */
  $('evt').onchange=function(e){S.current=e.target.value;render()};
  $('fFee').onchange=function(){
    var v=parseFloat($('fFee').value); if(isNaN(v)||v<0)v=0; if(v>100)v=100;
    var evFee=cur(); if(!evFee) return;
    evFee.feePct=v; touchMeta(evFee); $('fFee').value=v; render();
  };
  $('fSaleDate').onchange=function(){
    var ev=cur(); if(!ev) return;
    ev.saleDate=$('fSaleDate').value||''; touchMeta(ev); render();
  };
  $('fPayoutDays').onchange=function(){
    var ev=cur(); if(!ev) return;
    var v=parseInt($('fPayoutDays').value,10); if(isNaN(v)||v<0)v=14; if(v>120)v=120;
    ev.payoutDeadlineDays=v; touchMeta(ev); $('fPayoutDays').value=v; render();
  };
  $('fStatus').onchange=function(){filterStatus=this.value;render()};
  $('fSearch').oninput=function(){filterQ=this.value;render()};

  $('newEvt').onclick=async function(){
    var res=await dlgPrompt(t('dlg.newEvent.title'),t('dlg.newEvent.msg'),[
      {name:'name',label:t('prompt.eventName'),required:true,autofocus:true}
    ]);
    if(!res||!res.name.trim()) return;
    var created=blankEvent(res.name.trim());
    S.events.push(created);
    S.current=created.id; render();
  };
  $('renEvt').onclick=async function(){
    var ev=cur();
    var res=await dlgPrompt(t('dlg.renameEvent.title'),'',[
      {name:'name',label:t('prompt.eventName'),required:true,value:ev.name,autofocus:true}
    ]);
    if(!res||!res.name.trim()) return;
    ev.name=res.name.trim(); touchMeta(ev); render();
  };
  $('delEvt').onclick=async function(){
    var ev=cur();
    if(S.events.length<2){await dlgAlert(t('dlg.keepOne.title'),t('dlg.keepOne.msg'));return}
    var ok=await dlgConfirm(t('dlg.deleteEvent.title'),t('dlg.deleteEvent.msg',{name:ev.name}));
    if(!ok) return;
    S.events=S.events.filter(function(e){return e.id!==ev.id}); S.current=S.events[0].id; render();
  };
  $('clearExample').onclick=async function(){
    var ok=await dlgConfirm(t('dlg.clearExample.title'),t('dlg.clearExample.msg'));
    if(!ok) return;
    var ev=cur();
    if(S.events.length===1){
      var fresh=blankEvent('My Small Animal Sale');
      S.events=[fresh];
      S.current=fresh.id;
    } else {
      S.events=S.events.filter(function(e){return e.id!==ev.id});
      S.current=S.events[0].id;
    }
    render();
  };

  $('addForm').onsubmit=function(e){
    e.preventDefault(); var ev=cur(); if(!ev) return;
    var n=ev.lots.reduce(function(m,l){return Math.max(m,l.n||0)},0)+1;
    var wt=parseFloat($('fWt').value);
    if(isNaN(wt)||wt<=0) wt=null;
    ev.lots.push(touch({id:uid('lot'),n:n,ex:$('fEx').value.trim(),sp:$('fSp').value.trim(),de:$('fDe').value.trim(),
      club:$('fClub').value.trim(),weight:wt,buyer:'',buyerId:null,price:null,addOns:[]}));
    touchOrder(ev);
    e.target.reset(); $('fEx').focus(); render();
  };

  $('buyerForm').onsubmit=async function(e){
    e.preventDefault(); var ev=cur(); if(!ev) return;
    var num=parseInt($('bNum').value,10);
    var name=$('bName').value.trim();
    if(!num||!name) return;
    if(ev.buyers.some(function(b){return b.num===num})){await dlgAlert(t('dlg.bidderTaken.title'),t('dlg.bidderTaken.msg'));return}
    ev.buyers.push(touch({id:uid('buy'),num:num,name:name,business:$('bBiz').value.trim(),phone:$('bPhone').value.trim(),paid:false}));
    e.target.reset(); $('bNum').focus(); renderBuyers(); save(); render();
  };

  $('lots').addEventListener('change',function(e){
    if(e.target.name!=='bidder') return;
    var form=e.target.closest('form'); if(!form) return;
    var b=findBuyerByNum(cur(), e.target.value);
    if(b) form.buyer.value=b.name;
  });

  $('lots').addEventListener('submit',function(e){
    var i=e.target.getAttribute('data-sell'); if(i==null) return; e.preventDefault();
    i=+i; var ev=cur(), l=ev.lots[i];
    var bidder=e.target.bidder?e.target.bidder.value:'';
    var typed=e.target.buyer.value.trim();
    var price=parseFloat(e.target.price.value);
    if(isNaN(price)||price<0) return;
    var b=findBuyerByNum(ev,bidder);
    if(b){ l.buyerId=b.id; l.buyer=b.name; }
    else { l.buyerId=null; l.buyer=typed; }
    if(!l.buyer){ e.target.buyer.focus(); return; }
    l.price=price; touch(l); render();
  });

  $('lots').addEventListener('click',async function(e){
    var btn=e.target; if(btn.tagName!=='BUTTON') return;
    var ev=cur();
    var undo=btn.getAttribute('data-undo'), rm=btn.getAttribute('data-rm');
    var edit=btn.getAttribute('data-edit'), up=btn.getAttribute('data-up'), down=btn.getAttribute('data-down');
    var addon=btn.getAttribute('data-addon');

    if(undo!=null){
      var l=ev.lots[+undo]; l.price=null; l.buyer=''; l.buyerId=null; l.addOns=[]; touch(l); render(); return;
    }
    if(rm!=null){
      var ok=await dlgConfirm(t('dlg.removeLot.title'),t('dlg.removeLot.msg',{n:ev.lots[+rm].n})); if(!ok) return;
      addTomb(ev,'lotTombstones', ev.lots[+rm].id);
      ev.lots.splice(+rm,1); touchOrder(ev); render(); return;
    }
    if(up!=null){
      var i=+up; if(i>0){ var tmp=ev.lots[i-1]; ev.lots[i-1]=ev.lots[i]; ev.lots[i]=tmp; touchOrder(ev); render(); } return;
    }
    if(down!=null){
      var j=+down; if(j<ev.lots.length-1){ var t2=ev.lots[j+1]; ev.lots[j+1]=ev.lots[j]; ev.lots[j]=t2; touchOrder(ev); render(); } return;
    }
    if(edit!=null){
      var lot=ev.lots[+edit];
      var res=await dlgPrompt(t('dlg.editLot.title'),'',[
        {name:'ex',label:t('lot.exhibitor'),required:true,value:lot.ex,autofocus:true},
        {name:'sp',label:t('lot.species'),required:true,value:lot.sp},
        {name:'club',label:t('prompt.clubChapter'),value:lot.club||''},
        {name:'weight',label:t('prompt.weightLbs'),type:'number',min:'0',step:'0.1',value:lot.weight!=null?lot.weight:''},
        {name:'de',label:t('lot.description'),value:lot.de||''}
      ]);
      if(!res) return;
      lot.ex=res.ex.trim(); lot.sp=res.sp.trim(); lot.de=(res.de||'').trim();
      lot.club=(res.club||'').trim();
      var w=parseFloat(res.weight); lot.weight=!isNaN(w)&&w>0?w:null;
      touch(lot); render(); return;
    }
    if(addon!=null){
      var lot2=ev.lots[+addon];
      var res2=await dlgPrompt(t('dlg.addon.title'),t('dlg.addon.msg'),[
        {name:'amount',label:t('prompt.amount'),type:'number',min:'0',step:'0.01',required:true,autofocus:true},
        {name:'note',label:t('prompt.noteOpt'),placeholder:t('prompt.addonNotePh')},
        {name:'buyer',label:t('prompt.from'),placeholder:t('prompt.fromPh')}
      ]);
      if(!res2) return;
      var amt=parseFloat(res2.amount); if(isNaN(amt)||amt<=0) return;
      var from=res2.buyer.trim();
      var bb=findBuyerByNum(ev,from);
      var entry=touch({id:uid('ao'),amount:amt,note:(res2.note||'').trim(),buyerId:bb?bb.id:null,buyerName:bb?bb.name:from});
      lot2.addOns=lot2.addOns||[]; lot2.addOns.push(entry); touch(lot2); render(); return;
    }
  });

  $('payoutList').addEventListener('click',async function(e){
    var btn=e.target; if(btn.tagName!=='BUTTON') return;
    var ev=cur(); if(!ev) return;
    var edit=btn.getAttribute('data-payout-edit');
    var unpick=btn.getAttribute('data-payout-unpick');
    if(edit){
      var p=(ev.payouts||[]).find(function(x){return x.id===edit}); if(!p) return;
      var res=await dlgPrompt(t('dlg.payout.title'),t('dlg.payout.msg'),[
        {name:'pickupDate',label:t('prompt.pickupDate'),type:'date',value:p.pickupDate||new Date().toISOString().slice(0,10),required:true,autofocus:true},
        {name:'pickupDetail',label:t('prompt.pickupDetail'),value:p.pickupDetail||''},
        {name:'note',label:t('prompt.noteOpt'),value:p.note||'',type:'textarea'}
      ]);
      if(!res) return;
      p.status='picked_up'; p.pickupDate=res.pickupDate||''; p.pickupDetail=(res.pickupDetail||'').trim();
      p.note=(res.note||'').trim(); touch(p); renderPayouts(); render(); return;
    }
    if(unpick){
      var p2=(ev.payouts||[]).find(function(x){return x.id===unpick}); if(!p2) return;
      var ok=await dlgConfirm(t('dlg.markOwed.title'),t('dlg.markOwed.msg'));
      if(!ok) return;
      p2.status='owed'; p2.pickupDate=''; p2.pickupDetail=''; touch(p2); renderPayouts(); render();
    }
  });

  $('buyers').addEventListener('click',async function(e){
    var btn=e.target; if(btn.tagName!=='BUTTON') return;
    var ev=cur();
    var paid=btn.getAttribute('data-buyer-paid');
    var edit=btn.getAttribute('data-buyer-edit');
    var rm=btn.getAttribute('data-buyer-rm');
    if(paid){
      var b=ev.buyers.find(function(x){return x.id===paid});
      if(b){
        if(!b.paid){
          var res=await dlgPrompt(t('dlg.recordPay.title'),'',[
            {name:'paidAt',label:t('prompt.paidDate'),type:'date',value:new Date().toISOString().slice(0,10),autofocus:true}
          ]);
          if(!res) return;
          b.paid=true; b.paidAt=res.paidAt||new Date().toISOString().slice(0,10);
        } else {
          b.paid=false; b.paidAt='';
        }
        touch(b); renderBuyers(); render(); save();
      }
      return;
    }
    if(edit){
      var b2=ev.buyers.find(function(x){return x.id===edit}); if(!b2) return;
      var res=await dlgPrompt(t('dlg.editBuyer.title'),'',[
        {name:'num',label:t('buyer.num'),type:'number',min:'1',required:true,value:b2.num,autofocus:true},
        {name:'name',label:t('buyer.name'),required:true,value:b2.name},
        {name:'business',label:t('buyer.business'),value:b2.business||''},
        {name:'phone',label:t('buyer.phone'),value:b2.phone||''}
      ]);
      if(!res) return;
      var num=parseInt(res.num,10);
      if(ev.buyers.some(function(x){return x.id!==b2.id && x.num===num})){await dlgAlert(t('dlg.bidderTakenOther.title'),t('dlg.bidderTakenOther.msg'));return}
      b2.num=num; b2.name=res.name.trim(); b2.business=(res.business||'').trim(); b2.phone=(res.phone||'').trim();
      touch(b2);
      ev.lots.forEach(function(l){ if(l.buyerId===b2.id){ l.buyer=b2.name; touch(l); } });
      renderBuyers(); render(); return;
    }
    if(rm){
      var ok=await dlgConfirm(t('dlg.removeBuyer.title'),t('dlg.removeBuyer.msg'));
      if(!ok) return;
      addTomb(ev,'buyerTombstones', rm);
      ev.buyers=ev.buyers.filter(function(x){return x.id!==rm});
      renderBuyers(); render();
    }
  });

  /* ---------- reports ---------- */
  function buyerDue(ev,b){
    var lines=[], sale=0, add=0;
    ev.lots.forEach(function(l){
      if(l.price==null) return;
      var match=l.buyerId===b.id || (!l.buyerId && l.buyer && l.buyer.toLowerCase()===b.name.toLowerCase());
      if(match){
        lines.push({kind:'lot',n:l.n,desc:l.sp+' · '+l.ex+(l.de?' — '+l.de:''),amt:lotSale(l)});
        sale+=lotSale(l);
      }
      (l.addOns||[]).forEach(function(a){
        if(a.buyerId===b.id || (a.buyerName&&a.buyerName.toLowerCase()===b.name.toLowerCase())){
          lines.push({kind:'addon',n:l.n,desc:t('addon.onLot',{n:l.n})+(a.note?' ('+a.note+')':''),amt:Number(a.amount)||0});
          add+=Number(a.amount)||0;
        }
      });
    });
    return {lines:lines,sale:sale,add:add,total:sale+add};
  }

  function printHTML(html){
    $('printRoot').innerHTML=html;
    $('printRoot').setAttribute('aria-hidden','false');
    window.print();
    setTimeout(function(){ $('printRoot').innerHTML=''; $('printRoot').setAttribute('aria-hidden','true'); },500);
  }

  $('printInvoices').onclick=function(){
    var ev=cur();
    var buyers=ev.buyers.slice().sort(function(a,b){return a.num-b.num});
    // also include free-typed buyers not in registry
    var extras={};
    ev.lots.forEach(function(l){
      if(l.price==null||!l.buyer) return;
      if(l.buyerId && buyers.some(function(b){return b.id===l.buyerId})) return;
      if(buyers.some(function(b){return b.name.toLowerCase()===l.buyer.toLowerCase()})) return;
      var k=l.buyer.toLowerCase();
      if(!extras[k]) extras[k]={id:'x-'+k,num:'—',name:l.buyer,business:'',phone:'',paid:false};
    });
    var all=buyers.concat(Object.keys(extras).map(function(k){return extras[k]}));
    var sheets=all.map(function(b){
      var d=buyerDue(ev,b);
      if(!d.lines.length) return '';
      var rows=d.lines.map(function(ln){return '<tr><td>'+esc(String(ln.n))+'</td><td>'+esc(ln.desc)+'</td><td>'+money(ln.amt)+'</td></tr>'}).join('');
      return '<div class="print-sheet"><h1>'+esc(t('print.buyerInvoice'))+'</h1>'+
        '<div>'+esc(ev.name)+'</div>'+
        '<div><strong>#'+esc(String(b.num))+' '+esc(b.name)+'</strong>'+(b.business?' · '+esc(b.business):'')+(b.phone?' · '+esc(b.phone):'')+'</div>'+
        '<div>'+esc(t('print.status'))+': '+(b.paid?esc(t('print.statusPaid')):esc(t('print.statusUnpaid')))+'</div>'+
        '<table><thead><tr><th scope="col">'+esc(t('print.lot'))+'</th><th scope="col">'+esc(t('print.description'))+'</th><th scope="col">'+esc(t('print.amount'))+'</th></tr></thead><tbody>'+rows+'</tbody></table>'+
        '<div class="total">'+esc(t('print.totalDue'))+': '+money(d.total)+'</div></div>';
    }).filter(Boolean).join('');
    if(!sheets){ dlgAlert(t('dlg.nothingPrint.title'),t('dlg.nothingPrint.msg')); return; }
    printHTML(sheets);
  };

  $('printSettlements').onclick=function(){
    var ev=cur();
    var byEx={};
    ev.lots.forEach(function(l){
      if(l.price==null) return;
      if(!byEx[l.ex]) byEx[l.ex]=[];
      byEx[l.ex].push(l);
    });
    var names=Object.keys(byEx).sort();
    if(!names.length){ dlgAlert(t('dlg.nothingPrint.title'),t('dlg.nothingPrint.msg')); return; }
    var sheets=names.map(function(ex){
      var lots=byEx[ex], gross=0, fee=0, add=0;
      var rows=lots.map(function(l){
        var s=lotSale(l), f=lotFee(l,ev.feePct), a=lotAddons(l);
        gross+=s; fee+=f; add+=a;
        var clubWt=(l.club?' · '+l.club:'')+(l.weight?' · '+l.weight+' '+t('lot.lb'):'');
        return '<tr><td>'+esc(String(l.n))+'</td><td>'+esc(l.sp)+(l.de?' — '+esc(l.de):'')+esc(clubWt)+'</td><td>'+money(s)+'</td><td>'+money(a)+'</td><td>'+money(f)+'</td><td>'+money(lotNet(l,ev.feePct))+'</td></tr>';
      }).join('');
      var pay=findPayout(ev,ex);
      var payNote=pay&&pay.status==='picked_up'
        ?(t('print.payoutPickedUp')+(pay.pickupDate?(' '+pay.pickupDate):'')+(pay.pickupDetail?(' · '+pay.pickupDetail):''))
        :t('print.payoutStillOwed');
      return '<div class="print-sheet"><h1>'+esc(t('print.settlement'))+'</h1>'+
        '<div>'+esc(ev.name)+'</div><div><strong>'+esc(ex)+'</strong></div>'+
        '<div>'+esc(payNote)+'</div>'+
        (ev.feePct?'<div>'+esc(t('print.saleFeePct',{pct:String(ev.feePct)}))+'</div>':'')+
        '<table><thead><tr><th scope="col">'+esc(t('print.lot'))+'</th><th scope="col">'+esc(t('print.item'))+'</th><th scope="col">'+esc(t('print.sale'))+'</th><th scope="col">'+esc(t('print.addons'))+'</th><th scope="col">'+esc(t('print.fee'))+'</th><th scope="col">'+esc(t('print.net'))+'</th></tr></thead><tbody>'+rows+'</tbody></table>'+
        '<div class="total">'+esc(t('print.grossSummary',{gross:money(gross),addons:money(add),fee:money(fee),net:money(gross+add-fee)}))+'</div></div>';
    }).join('');
    printHTML(sheets);
  };

  $('printBill').onclick=function(){
    var ev=cur();
    var rows=ev.lots.map(function(l){
      var wt=l.weight!=null&&Number(l.weight)>0?String(l.weight):'';
      return '<tr><td>'+esc(String(l.n))+'</td><td>'+esc(l.ex)+'</td><td>'+esc(l.club||'')+'</td><td>'+esc(l.sp)+'</td><td>'+esc(l.de||'')+'</td><td>'+esc(wt)+'</td><td>'+(l.price!=null?money(l.price):'')+'</td><td>'+esc(l.buyer||'')+'</td></tr>';
    }).join('');
    printHTML('<div class="print-sheet"><h1>'+esc(t('print.saleBill'))+'</h1><div>'+esc(ev.name)+'</div>'+
      '<table><thead><tr><th scope="col">#</th><th scope="col">'+esc(t('print.exhibitor'))+'</th><th scope="col">'+esc(t('print.club'))+'</th><th scope="col">'+esc(t('print.species'))+'</th><th scope="col">'+esc(t('print.description'))+'</th><th scope="col">'+esc(t('print.weight'))+'</th><th scope="col">'+esc(t('print.price'))+'</th><th scope="col">'+esc(t('print.buyer'))+'</th></tr></thead><tbody>'+rows+'</tbody></table></div>');
  };

  function payoutRowsForExport(ev){
    var rows=[[t('csv.payout.exhibitor'),t('csv.payout.net'),t('csv.payout.status'),t('csv.payout.pickupDate'),t('csv.payout.pickupDetail'),t('csv.payout.note'),t('csv.payout.overdue')]];
    var sum=payoutSummary(ev);
    exhibitorsWithSales(ev).forEach(function(ex){
      var amt=exhibitorNet(ev,ex);
      var p=findPayout(ev,ex)||{status:'owed',pickupDate:'',pickupDetail:'',note:''};
      var picked=p.status==='picked_up';
      var overdue=!picked&&ev.saleDate&&Date.now()>sum.deadline.getTime();
      rows.push([ex, amt.toFixed(2), picked?'picked_up':'owed', p.pickupDate||'', p.pickupDetail||'', p.note||'', overdue?'yes':'']);
    });
    return rows;
  }

  $('printPayouts').onclick=function(){
    var ev=cur();
    var names=exhibitorsWithSales(ev);
    if(!names.length){ dlgAlert(t('dlg.nothingPrint.title'),t('dlg.nothingPrint.msg')); return; }
    var sum=payoutSummary(ev);
    var rows=names.map(function(ex){
      var amt=exhibitorNet(ev,ex);
      var p=findPayout(ev,ex)||{status:'owed'};
      var overdue=p.status!=='picked_up'&&ev.saleDate&&Date.now()>sum.deadline.getTime();
      return '<tr><td>'+esc(ex)+'</td><td>'+money(amt)+'</td><td>'+(p.status==='picked_up'?esc(t('payout.pickedUp')):esc(t('payout.owed')))+'</td><td>'+esc(p.pickupDate||'')+'</td><td>'+esc(p.pickupDetail||'')+'</td><td>'+(overdue?esc(t('print.overdue')):'')+'</td></tr>';
    }).join('');
    printHTML('<div class="print-sheet"><h1>'+esc(t('print.payoutList'))+'</h1><div>'+esc(ev.name)+'</div>'+
      '<div>'+esc(t('print.deadlineSummary',{date:I18N.formatDateISO(sum.deadline),outstanding:money(sum.outstanding),picked:money(sum.paidOut)}))+'</div>'+
      '<table><thead><tr><th scope="col">'+esc(t('print.exhibitor'))+'</th><th scope="col">'+esc(t('print.net'))+'</th><th scope="col">'+esc(t('print.status'))+'</th><th scope="col">'+esc(t('print.pickupDate'))+'</th><th scope="col">'+esc(t('print.detail'))+'</th><th scope="col">'+esc(t('print.overdue'))+'</th></tr></thead><tbody>'+rows+'</tbody></table></div>');
  };
  $('exportPayouts').onclick=function(){
    var ev=cur();
    var rows=payoutRowsForExport(ev);
    var txt=rows.map(function(r){return r.map(function(c){return '"'+String(c==null?'':c).replace(/"/g,'""')+'"'}).join(',')}).join('\n');
    download(slug(ev.name)+'-payouts.csv', txt, 'text/csv;charset=utf-8');
  };

  /* ---------- CSV / JSON ---------- */
  function download(filename, text, mime){
    var a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([text],{type:mime||'text/plain'}));
    a.download=filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){URL.revokeObjectURL(a.href)},1000);
  }
  function slug(s){return String(s).replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').toLowerCase()||'barnyard'}

  $('csv').onclick=function(){
    var ev=cur();
    var rows=[[t('csv.lot'),t('csv.exhibitor'),t('csv.club'),t('csv.species'),t('csv.description'),t('csv.weightLbs'),t('csv.buyer'),t('csv.bidderNum'),t('csv.price'),t('csv.addons'),t('csv.fee'),t('csv.net'),t('csv.feePct')]];
    ev.lots.forEach(function(l){
      var bidder='';
      if(l.buyerId){var b=ev.buyers.find(function(x){return x.id===l.buyerId}); if(b) bidder=b.num}
      rows.push([l.n,l.ex,l.club||'',l.sp,l.de,l.weight!=null?l.weight:'',l.buyer,bidder,l.price==null?'':l.price,lotAddons(l),l.price==null?'':lotFee(l,ev.feePct),l.price==null?'':lotNet(l,ev.feePct),ev.feePct||0]);
    });
    var txt=rows.map(function(r){return r.map(function(c){return '"'+String(c==null?'':c).replace(/"/g,'""')+'"'}).join(',')}).join('\n');
    download(slug(ev.name)+'.csv', txt, 'text/csv;charset=utf-8');
  };

  $('jsonExport').onclick=function(){
    var ev=cur();
    var payload={format:'barnyard-auction',version:2,exportedAt:new Date().toISOString(),event:ev};
    download(slug(ev.name)+'-backup.json', JSON.stringify(payload,null,2), 'application/json');
  };
  $('jsonImport').onclick=function(){$('jsonFile').click()};
  $('jsonFile').onchange=async function(){
    var f=this.files&&this.files[0]; if(!f) return;
    try{
      var text=await f.text();
      this.value='';
      var data=JSON.parse(text);
      var ev=data.event||data;
      if(!ev||!ev.name||!Array.isArray(ev.lots)){await dlgAlert(t('dlg.invalidFile.title'),t('dlg.invalidFile.msg'));return}
      var ok=await dlgConfirm(t('dlg.importEv.title'),t('dlg.importEv.msg',{name:ev.name}));
      if(!ok) return;
      // deep clone so we do not mutate the parsed object oddly
      ev=JSON.parse(JSON.stringify(ev));
      ev=migrate({version:2,events:[ev],current:ev.id||uid('e')}).events[0];
      ev.id=uid('e'); ev.isExample=false;
      if(!Array.isArray(ev.buyers)) ev.buyers=[];
      S.events.push(ev); S.current=ev.id; render();
      await new Promise(function(r){setTimeout(r,0)});
      await dlgAlert(t('dlg.imported.title'),t('dlg.imported.msg'));
    }catch(err){ this.value=''; await dlgAlert(t('dlg.importFail.title'),t('dlg.importFail.msg')); }
  };

  function setAuthError(msg){
    var el=$('authError');
    el.textContent=msg?localizeErr(msg):'';
    el.classList.toggle('hidden', !msg);
  }
  function paintWho(){
    if(!sessionUser) return;
    var role=sessionUser.role==='owner'?t('people.roleOwner'):t('people.roleClerk');
    $('who').textContent=t('who.signedIn',{name:sessionUser.name,org:sessionUser.org.name,role:role});
    var billing=sessionUser.billing||{};
    var canManage=!!billing.canManage;
    if($('billingBtn')) $('billingBtn').classList.toggle('hidden', !canManage);
    if($('pastDueBanner')){
      var pastDue=billing.status==='past_due';
      $('pastDueBanner').classList.toggle('hidden', !pastDue);
      if($('pastDueBillingBtn')) $('pastDueBillingBtn').classList.toggle('hidden', !(pastDue && canManage));
    }
  }
  async function openBillingPortal(){
    try{
      var data=await api('/api/billing/portal',{method:'POST', body:{}});
      if(data.portalUrl) location.href=data.portalUrl;
    }catch(e){
      await dlgAlert(t('billing.manage'), localizeErr(e.message||t('billing.completeFail')));
    }
  }
  function paintDeleteOrgWarn(){
    var el=$('deleteOrgWarn'); if(!el||!sessionUser) return;
    el.innerHTML=t('people.deleteWarn',{org:'<strong id="deleteOrgLabel">'+esc(sessionUser.org.name)+'</strong>'});
  }
  function showAuth(){
    stopLoops();
    $('appScreen').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    if($('lots')) $('lots').innerHTML='';
    if($('buyers')) $('buyers').innerHTML='';
  }
  function forceSignedOut(){
    sessionUser=null; S=null;
    try{ localStorage.removeItem('barnyard-profile'); }catch(e){}
    showAuth();
    setAuthError(t('err.sessionEnded'));
  }
  function showAuthTab(which){
    var login=which==='login';
    $('authTabLogin').setAttribute('aria-selected', login?'true':'false');
    $('authTabSignup').setAttribute('aria-selected', login?'false':'true');
    $('authTabLogin').tabIndex=login?0:-1;
    $('authTabSignup').tabIndex=login?-1:0;
    $('loginPanel').classList.toggle('hidden', !login);
    $('loginPanel').hidden=!login;
    $('signupPanel').classList.toggle('hidden', login);
    $('signupPanel').hidden=login;
    $('acceptPanel').classList.add('hidden');
    $('acceptPanel').hidden=true;
    $('authTabs').classList.remove('hidden');
    setAuthError('');
  }
  $('authTabLogin').onclick=function(){ showAuthTab('login'); };
  $('authTabSignup').onclick=function(){ showAuthTab('signup'); };
  $('inviteBack').onclick=function(){
    inviteToken='';
    history.replaceState({}, '', '/');
    showAuthTab('login');
  };
  async function prepareInvite(token){
    try{
      var info=await api('/api/invites/'+encodeURIComponent(token));
      inviteToken=token;
      $('inviteOrgShow').textContent=info.orgName;
      $('inviteEmailShow').textContent=info.email;
      $('authTabs').classList.add('hidden');
      $('loginPanel').classList.add('hidden'); $('loginPanel').hidden=true;
      $('signupPanel').classList.add('hidden'); $('signupPanel').hidden=true;
      $('acceptPanel').classList.remove('hidden'); $('acceptPanel').hidden=false;
      setAuthError('');
    }catch(e){
      setAuthError(e.message||t('err.inviteInvalid'));
    }
  }
  function legacyRaw(){
    try{
      var raw=JSON.parse(localStorage.getItem(KEY_LEGACY)||'null');
      raw=migrate(raw);
      if(!raw||!raw.events||!raw.events.length) return null;
      return raw;
    }catch(e){ return null; }
  }
  function refreshImportButton(){
    var btn=$('importDevice');
    if(!btn) return;
    btn.classList.toggle('hidden', !legacyRaw());
  }
  async function takeLegacy(raw){
    var adding=raw.events.map(function(ev){
      ev.isExample=false;
      if(S.events.some(function(e){return e.id===ev.id})) ev.id=uid('e');
      return ev;
    });
    S.events=S.events.filter(function(e){return !e.isExample});
    adding.forEach(function(ev){ S.events.push(ev); });
    if(S.events.length) S.current=S.events[S.events.length-1].id;
    try{ localStorage.removeItem(KEY_LEGACY); }catch(e){}
    pickCurrent();
    render();
    refreshImportButton();
  }
  async function maybeOfferImport(){
    if(localStorage.getItem('barnyard-import-choice')) return;
    var raw=legacyRaw();
    if(!raw) return;
    var names=raw.events.map(function(e){return e.name}).join(', ');
    var key=raw.events.length===1?'dlg.importDevice.msg':'dlg.importDevice.msgMany';
    var ok=await dlgConfirm(t('dlg.importDevice.title'),t(key,{count:raw.events.length,names:names,org:sessionUser.org.name}));
    localStorage.setItem('barnyard-import-choice', ok?'imported':'skipped');
    if(!ok){ refreshImportButton(); return; }
    await takeLegacy(raw);
  }
  $('importDevice').onclick=async function(){
    var raw=legacyRaw();
    if(!raw){ await dlgAlert(t('dlg.nothingImport.title'),t('dlg.nothingImport.msg')); refreshImportButton(); return; }
    var skey=raw.events.length===1?'dlg.importDeviceShort.msg':'dlg.importDeviceShortMany.msg';
    var ok=await dlgConfirm(t('dlg.importDevice.title'),t(skey,{count:raw.events.length,org:sessionUser.org.name}));
    if(!ok) return;
    localStorage.setItem('barnyard-import-choice','imported');
    await takeLegacy(raw);
  };

  async function enterApp(offline){
    booting=true;
    resetSyncState();
    $('authScreen').classList.add('hidden');
    $('appScreen').classList.remove('hidden');
    paintWho();
    if(!loadCache()) S={version:2, current:null, events:[]};
    if(S.events.length){ pickCurrent(); render(); }
    startLoops();
    refreshImportButton();
    if(offline){
      applyOfflineSyncPill();
      if(!S.events.length){ S=seed(); linkBuyers(S); pickCurrent(); render(); }
      booting=false;
      return;
    }
    try{ await initialPull(); }
    catch(e){ setSync(e.offline?'offline':'error'); }
    booting=false;
    await maybeOfferImport();
    if(!S.events.length){ S=seed(); linkBuyers(S); pickCurrent(); render(); }
    refreshImportButton();
    if(hasDirty()) scheduleSync(40);
  }

  $('logoutBtn').onclick=async function(){
    try{
      await api('/api/auth/logout',{method:'POST', body:{}});
    }catch(e){
      if(e.offline){
        setSync('offline');
        await dlgAlert(t('dlg.offlineSignedIn.title'),t('dlg.offlineSignedIn.msg'));
        return;
      }
    }
    sessionUser=null; S=null;
    try{ localStorage.removeItem('barnyard-profile'); }catch(err){}
    showAuth();
  };

  function peopleMsg(text, show){
    $('peopleMsg').textContent=text||'';
    $('peopleMsg').classList.toggle('hidden', !show);
  }
  async function refreshPeople(){
    var data=await api('/api/org/members');
    var box=$('memberList'); box.innerHTML='';
    data.members.forEach(function(m){
      var row=document.createElement('div'); row.className='member-row';
      var label='<div><strong>'+esc(m.name)+'</strong><br><small>'+esc(m.email)+' · '+(m.role==='owner'?esc(t('people.roleOwner')):esc(t('people.roleClerk')))+'</small></div>';
      var btn='';
      if(sessionUser.role==='owner' && m.role!=='owner'){
        btn='<button type="button" class="danger sm" data-remove-member="'+esc(m.id)+'">'+esc(t('people.remove'))+'</button>';
      }
      row.innerHTML=label+btn;
      box.appendChild(row);
    });
  }
  function closePeopleDlg(){
    $('peopleDlg').classList.add('hidden');
    if(peopleLastFocus && peopleLastFocus.focus) try{ peopleLastFocus.focus(); }catch(ignore){}
    peopleLastFocus=null;
  }
  if($('billingBtn')) $('billingBtn').onclick=function(){ openBillingPortal(); };
  if($('pastDueBillingBtn')) $('pastDueBillingBtn').onclick=function(){ openBillingPortal(); };
  $('peopleBtn').onclick=async function(){
    peopleLastFocus=document.activeElement;
    peopleMsg('', false);
    $('inviteUrlWrap').classList.add('hidden');
    var owner=sessionUser.role==='owner';
    $('orgNameForm').classList.toggle('hidden', !owner);
    $('addClerkForm').classList.toggle('hidden', !owner);
    $('inviteClerkForm').classList.toggle('hidden', !owner);
    $('orgNameInput').value=sessionUser.org.name;
    $('peopleOrg').textContent=owner?t('people.ownerBlurb'):t('people.clerkBlurb');
    $('deleteAccountZone').classList.toggle('hidden', !owner);
    paintDeleteOrgWarn();
    $('peopleDlg').classList.remove('hidden');
    try{ await refreshPeople(); }
    catch(e){ peopleMsg(e.message?localizeErr(e.message):t('people.loadFail'), true); }
    setTimeout(function(){ $('peopleClose').focus(); }, 30);
  };
  $('peopleClose').onclick=closePeopleDlg;
  $('peopleDlg').addEventListener('click', function(e){ if(e.target===$('peopleDlg')) closePeopleDlg(); });
  $('peopleDlg').addEventListener('keydown', function(e){
    if(e.key==='Escape'){ e.preventDefault(); closePeopleDlg(); }
    if(e.key==='Tab' && !$('peopleDlg').classList.contains('hidden')){
      var pane=$('peopleDlg').querySelector('.dlg');
      var nodes=pane.querySelectorAll('button,input,textarea,select,[href]');
      var list=Array.prototype.filter.call(nodes,function(el){return !el.disabled && el.offsetParent!==null;});
      if(!list.length) return;
      var first=list[0], last=list[list.length-1];
      if(e.shiftKey && document.activeElement===first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement===last){ e.preventDefault(); first.focus(); }
    }
  });
  $('orgNameForm').onsubmit=async function(e){
    e.preventDefault();
    try{
      var updated=await api('/api/org',{method:'PATCH', body:{name:$('orgNameInput').value.trim()}});
      sessionUser.org.name=updated.org.name;
      localStorage.setItem('barnyard-profile', JSON.stringify(sessionUser));
      paintWho();
      peopleMsg(t('people.nameSaved'), true);
    }catch(err){ peopleMsg(localizeErr(err.message), true); }
  };
  $('addClerkForm').onsubmit=async function(e){
    e.preventDefault();
    var btn=this.querySelector('button[type=submit]'); btn.disabled=true;
    try{
      await api('/api/org/clerks',{method:'POST', body:{
        name:$('clerkName').value.trim(),
        email:$('clerkEmail').value.trim(),
        password:$('clerkPassword').value
      }});
      peopleMsg(t('people.clerkAddedMsg'), true);
      this.reset();
      await refreshPeople();
    }catch(err){ peopleMsg(localizeErr(err.message), true); }
    finally{ btn.disabled=false; }
  };
  $('inviteClerkForm').onsubmit=async function(e){
    e.preventDefault();
    try{
      var data=await api('/api/org/invites',{method:'POST', body:{email:$('inviteEmail').value.trim()}});
      $('inviteUrl').value=location.origin+data.path;
      $('inviteUrlWrap').classList.remove('hidden');
      $('inviteUrl').focus(); $('inviteUrl').select();
      peopleMsg(t('people.inviteExpire'), true);
      this.reset();
    }catch(err){ peopleMsg(localizeErr(err.message), true); }
  };
  $('deleteAccountBtn').onclick=async function(){
    if(sessionUser.role!=='owner') return;
    var res=await dlgPrompt(t('dlg.deleteOrg.title'),t('dlg.deleteOrg.msg'),[
      {name:'confirmName',label:t('prompt.orgNameConfirm'),required:true,placeholder:sessionUser.org.name,autofocus:true}
    ]);
    if(!res||!res.confirmName) return;
    if(res.confirmName!==sessionUser.org.name){
      await dlgAlert(t('dlg.nameMismatch.title'),t('dlg.nameMismatch.msg'));
      return;
    }
  var ok=await dlgConfirm(t('dlg.lastChance.title'),t('dlg.lastChance.msg',{org:sessionUser.org.name}));
    if(!ok) return;
    try{
      await api('/api/org',{method:'DELETE', body:{confirmName:res.confirmName}});
      try{
        var prefix='barnyard-cache-'+sessionUser.id;
        Object.keys(localStorage).forEach(function(k){ if(k.indexOf('barnyard-cache-')===0) localStorage.removeItem(k); });
        localStorage.removeItem('barnyard-profile');
      }catch(err){}
      sessionUser=null; S=null;
      $('peopleDlg').classList.add('hidden');
      showAuth();
      setAuthError('');
      await dlgAlert(t('dlg.accountDeleted.title'),t('dlg.accountDeleted.msg'));
    }catch(err){
      peopleMsg(localizeErr(err.message||t('err.deleteAccount')), true);
    }
  };

  $('memberList').addEventListener('click', async function(e){
    var id=e.target.getAttribute&&e.target.getAttribute('data-remove-member');
    if(!id) return;
    var ok=await dlgConfirm(t('dlg.removeClerk.title'),t('dlg.removeClerk.msg'));
    if(!ok) return;
    try{
      await api('/api/org/members/'+encodeURIComponent(id),{method:'DELETE'});
      await refreshPeople();
      peopleMsg(t('people.clerkRemoved'), true);
    }catch(err){ peopleMsg(localizeErr(err.message), true); }
  });

  document.addEventListener('focusout', function(){
    setTimeout(function(){ if(pendingRender && !userIsEditing()) safeRender(); }, 60);
  });
  window.addEventListener('online', function(){ retryDelay=1000; if(sessionUser) flushSync({pull:true}); });
  window.addEventListener('offline', function(){ if(sessionUser) applyOfflineSyncPill(); });
  document.addEventListener('visibilitychange', function(){
    if(document.visibilityState==='visible' && sessionUser) flushSync({pull:true});
  });
  document.addEventListener('keydown', function(e){
    if(e.key==='Escape' && !$('peopleDlg').classList.contains('hidden') && $('dlg').classList.contains('hidden')){
      $('peopleDlg').classList.add('hidden');
    }
  });

  async function startClerking(user, offline){
    sessionUser=user;
    try{ localStorage.setItem('barnyard-profile', JSON.stringify(sessionUser)); }catch(ignore){}
    await enterApp(!!offline);
  }

  function refreshSyncPill(){
    var mode=offlineSyncMode();
    if(mode) setSync(mode);
    else if(hasDirty()) setSync('saving');
    else setSync('saved');
  }
  function bindLangApp(){
    document.querySelectorAll('[data-lang-set]').forEach(function(btn){
      btn.onclick=function(){
        I18N.setLang(btn.getAttribute('data-lang-set'));
        I18N.applyDocument();
        refreshSyncPill();
        if(sessionUser){
          paintWho();
          paintDeleteOrgWarn();
          render();
          if(!$('peopleDlg').classList.contains('hidden')) refreshPeople().catch(function(){});
        }
      };
    });
  }

  window.BarnyardApp = {
    start: startClerking,
    prepareInvite: prepareInvite,
    showAuth: showAuth,
    setAuthError: setAuthError
  };

  bindLangApp();
  I18N.applyDocument();
})();
