/* 素材洞察（新）改造演示：在投放后台真实页面结构上增加诊断结果、详情抽屉、判断标准弹窗，并新增「提示词优化建议」页面。
   数据：window.RAW（投放后台只读接口拉取的100条素材）。所有修改只保存在浏览器本地。 */
(function(){
// ---------------- 工具与状态 ----------------
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const LS=k=>JSON.parse(localStorage.getItem('mi3_'+k)||'null'), SS=(k,v)=>localStorage.setItem('mi3_'+k,JSON.stringify(v));
const DEF_RULE={minSpend:500,minDays:3,goodRatio:1.2,badRatio:0.7,ctrLowRatio:0.8,cpiHighRatio:1.3,decayPct:30,minGroup:3};
let RULE=Object.assign({},DEF_RULE,LS('rule2')||{}); let RULE_LOG=LS('rulelog')||[]; let SUGG=LS('sugg')||{};
const DIAGS=['违规待处理','继续放量','复刻','改开头','检查素材与剧是否一致','停止投放','衰减预警','继续观察','正常投放'];
const DIAG_TAG={'违规待处理':'danger','检查素材与剧是否一致':'warning','继续放量':'success','复刻':'primary','改开头':'warning','停止投放':'danger','衰减预警':'warning','继续观察':'info','正常投放':'primary'};
// 素材类型：与投放后台「素材类型」筛选项一致（演示按素材名称中的生成方式归类）
const TYPE_OF=r=>r.mode==='人工剪辑'?'投放后台':r.mode==='AI裂变'?'AI裂变':r.mode==='AI文生图'?'AI文生图':r.mode.startsWith('AI二创')?'AI二创':'AI生成';
const TYPES=['投放后台','AI生成','AI裂变','AI二创','AI文生图'];
// 提示词分类：素材平台按素材类型各用一套内置提示词
const CATS=[
 {key:'raw',name:'原片直出素材',prompt:'原片直出提示词',test:r=>r.mode==='AI原片直出'||r.mode==='AI自动原片'},
 {key:'hl',name:'高光素材（二创-提取高光）',prompt:'二创·提取高光提示词',test:r=>r.mode.startsWith('AI二创')},
 {key:'jx',name:'解说素材',prompt:'解说素材提示词',test:r=>/解说/.test(r.mode)||/解说/.test(r.name)},
 {key:'lb',name:'裂变素材',prompt:'裂变提示词',test:r=>r.mode==='AI裂变'},
 {key:'wst',name:'文生图素材',prompt:'文生图提示词',test:r=>r.mode==='AI文生图'},
 {key:'man',name:'人工素材',prompt:'无（人工剪辑，作为参照组）',test:r=>r.mode==='人工剪辑',ref:true},
];
const fmt=v=>v==null||!isFinite(v)?'-':Number(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const plain=v=>v==null||!isFinite(v)?'-':String(Math.round(v*100)/100);
const int=v=>v==null?'-':Math.round(v).toLocaleString('en-US');
const pct=v=>v==null||!isFinite(v)?'-':(v*100).toFixed(2)+'%';
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const median=a=>{const s=a.filter(x=>x!=null&&isFinite(x)).sort((x,y)=>x-y); if(!s.length) return null; const m=Math.floor(s.length/2); return s.length%2?s[m]:(s[m-1]+s[m])/2;};
function agg(l){const sp=l.reduce((a,b)=>a+b.spend,0),pu=l.reduce((a,b)=>a+b.purchase,0),im=l.reduce((a,b)=>a+b.impr,0),cl=l.reduce((a,b)=>a+b.clicks,0);return {n:l.length,spend:sp,purchase:pu,cpp:pu?sp/pu:null,ctr:im?cl/im:null};}
// 衰减：近7天与前7天对比。有营收时比 ROI（下降为衰减），无营收时比购买成本（上升为衰减），统一返回"变差百分比"
function decayOf(r){const d=r.daily; if(d.length<10) return null; const A=x=>{const s=x.reduce((a,b)=>a+b.spend,0),p=x.reduce((a,b)=>a+b.purchase,0),v=x.reduce((a,b)=>a+(b.revenue||0),0); return HAS_REV?(s?v/s:null):(p?s/p:null);}; const a=A(d.slice(-7)),b=A(d.slice(-14,-7)); if(!a||!b) return null; return HAS_REV?(b-a)/b*100:(a-b)/b*100;}
const HAS_REV=RAW.some(r=>r.revenue!=null);   // 当前账号读不到营收，为 false，主指标自动改用购买成本
const HAS_INS=RAW.some(r=>r.install!=null);
function M(){return RAW.map(r=>{const days=r.daily.filter(d=>d.spend>0).length;
  return Object.assign({},r,{type:TYPE_OF(r),cpp:r.purchase?r.spend/r.purchase:null,ctr:r.impr?r.clicks/r.impr:0,cpc:r.clicks?r.spend/r.clicks:null,
    roi:r.revenue!=null&&r.spend?r.revenue/r.spend:null,cpi:r.install?r.spend/r.install:null,days,fspend:r.daily.reduce((a,b)=>a+b.spend,0)});});}
// 主指标的"效率"：越大越好。ROI 直接用；没有营收时用 1/购买成本，使倍数含义一致
const eff=r=>HAS_REV?r.roi:(r.cpp?1/r.cpp:null);
function diagnose(list,rule=RULE){
  const ready=r=>r.spend>=rule.minSpend&&r.days>=rule.minDays&&eff(r)!=null;
  const ok=list.filter(ready), best={};
  const baseOf=r=>{ // 同剧同媒体 → 同语言同媒体 → 全部
    let g=ok.filter(x=>x.drama===r.drama), lvl='同剧';
    if(g.length<rule.minGroup){g=ok.filter(x=>x.lang===r.lang); lvl='同语言';}
    if(g.length<rule.minGroup){g=ok; lvl='全部';}
    return {eff:median(g.map(eff)),cpp:median(g.map(x=>x.cpp)),roi:median(g.map(x=>x.roi)),ctr:median(g.map(x=>x.ctr)),cpc:median(g.map(x=>x.cpc)),cpi:median(g.map(x=>x.cpi)),n:g.length,lvl};};
  ok.forEach(r=>{if(!best[r.drama]||eff(r)>eff(best[r.drama])) best[r.drama]=r;});
  const main=HAS_REV?'ROI':'购买成本';
  list.forEach(r=>{const why=[]; let d; r.decay=decayOf(r); const b=baseOf(r); r.base=b;
    if(r.illegal>=1){d='违规待处理'; why.push(`违规广告数 ${r.illegal}，先处理违规。违规数不按投放日期统计，只作提醒，不参与好坏判断。`);}
    if(!d&&!ready(r)){d='继续观察'; why.push(`累计消耗 $${fmt(r.spend)}，有消耗天数 ${r.days} 天${eff(r)==null?'，暂无'+(HAS_REV?'营收':'购买'):''}；需达到 $${rule.minSpend} 且 ${rule.minDays} 天才下结论。`);}
    if(!d){ const re=eff(r)/b.eff, rt=r.ctr/b.ctr, rci=(r.cpi&&b.cpi)?r.cpi/b.cpi:null;
      why.push(HAS_REV?`ROI ${pct(r.roi)}，是${b.lvl}素材中位数 ${pct(b.roi)} 的 ${(re*100).toFixed(0)}%（比较样本 ${b.n} 条）。`
                      :`购买成本 $${fmt(r.cpp)}，是${b.lvl}素材中位数 $${fmt(b.cpp)} 的 ${(r.cpp/b.cpp*100).toFixed(0)}%（比较样本 ${b.n} 条；营收暂不可读，用购买成本代替 ROI）。`);
      why.push(`CTR ${pct(r.ctr)}，中位数 ${pct(b.ctr)}；单次点击成本 $${fmt(r.cpc)}，中位数 $${fmt(b.cpc)}。`);
      if(re>=rule.goodRatio&&best[r.drama]&&best[r.drama].id===r.id){d='复刻';why.push(`${main}达标，且是同一部剧里${main}最好的素材，建议按同样的剪法再做新版本。`);}
      else if(re>=rule.goodRatio){d='继续放量';why.push(`${main}好于基准的 ${rule.goodRatio} 倍，可以继续加预算。`);}
      else if(re<=rule.badRatio&&rt<rule.ctrLowRatio){d='改开头';why.push(`${main}偏差，且 CTR 低于基准的 ${rule.ctrLowRatio} 倍，用户在点击这一步就流失了，建议换开头后重做。`);}
      else if(re<=rule.badRatio&&rci!=null&&rci>rule.cpiHighRatio){d='检查素材与剧是否一致';why.push(`点击正常，但安装成本是基准的 ${rci.toFixed(2)} 倍，用户点了不安装，可能素材内容和剧对不上。`);}
      else if(re<=rule.badRatio){d='停止投放';why.push(`${main}偏差，点击${HAS_INS?'和安装':''}正常，用户进来了但不付费，改素材作用有限，建议停止投放。${HAS_INS?'':'（安装数据暂不可读，未判断安装环节）'}`);}
      else if(r.decay!=null&&r.decay>rule.decayPct){d='衰减预警';why.push(`近7天${main}比前7天变差 ${r.decay.toFixed(0)}%，超过 ${rule.decayPct}%，建议准备替换素材。`);}
      else{d='正常投放';why.push('各项指标在正常范围内。');}}
    r.diag=d; r.why=why;});
  return list;
}
function message(t,type='success'){const e=document.createElement('div'); e.className='el-message el-message--'+type; e.style.cssText='top:20px;z-index:3000'; e.innerHTML=`<i class="el-message__icon el-icon-${type==='success'?'success':'info'}"></i><p class="el-message__content">${esc(t)}</p>`; document.body.appendChild(e); setTimeout(()=>e.remove(),1800);}
const NEW='<sup style="color:#f5222d;font-size:10px;margin-left:2px;font-weight:500">新</sup>';

// ---------------- 顶栏：按参考截图补齐 ----------------
(function nav(){
  const name=$('.right-menu__avatar-trigger span'); if(name){name.textContent='developer'; name.title='developer';}
  const ctx=$('.navbar-context'), sr=$('.nav-stand-record-trigger');
  const roi=document.createElement('div'); roi.className='nav-search-trigger demo-roi';
  roi.innerHTML='<span class="demo-roi__l">应达标综合ROI0</span><span class="demo-roi__p"><i style="background:#4f8cff"></i>Facebook <i class="el-icon-user" style="background:none;width:auto;height:auto"></i><b>61.36%</b> <i class="el-icon-s-custom" style="background:none;width:auto;height:auto"></i><b>54.82%</b></span><span class="demo-roi__p"><i style="background:#27c3c7"></i>TikTok <i class="el-icon-s-custom" style="background:none;width:auto;height:auto"></i><b>39.33%</b></span>';
  if(sr) sr.parentNode.insertBefore(roi,sr);
  const co=document.createElement('button'); co.type='button'; co.className='nav-search-trigger demo-co'; co.innerHTML='<span>杭州快玩科技有限公司</span><i class="el-icon-arrow-down"></i>';
  const rm=$('.right-menu'); rm.insertBefore(co,rm.firstChild);
  const bell=document.createElement('div'); bell.className='right-menu__item demo-bell'; bell.innerHTML='<i class="el-icon-bell"></i><em>7</em>';
  rm.insertBefore(bell,co.nextSibling);
})();

// ---------------- 侧栏：与参考截图一致 ----------------
let PAGE=(location.hash.slice(1)==='prompt')?'prompt':'insight';
(function side(){
  const groups=$$('.sidebar-container .el-menu > div');
  const titleOf=g=>(g.querySelector('.sidebar-menu-title span')||{}).textContent||'';
  const find=t=>groups.find(g=>titleOf(g).trim()===t);
  const claim=find('认领主页');
  const mkPlain=(txt,ref)=>{const c=(claim||ref).cloneNode(true); const s=c.querySelector('.sidebar-menu-title span'); s.textContent=txt; return c;};
  const mkSub=(txt,ref)=>{const c=ref.cloneNode(true); c.querySelector('.sidebar-menu-title span').textContent=txt; const ul=c.querySelector('ul.el-menu--inline'); if(ul) ul.style.display='none'; return c;};
  const dash=find('数据看板'), ad=find('广告中心'), stat=find('统计报表'), comm=find('投放提成');
  if(dash){ dash.after(mkSub('平台汇总',dash)); }
  if(claim){ const fb=mkSub('FB主页管理',dash); claim.replaceWith(fb); }
  if(comm) comm.after(mkSub('结算统计',stat||dash));
  const badge=(g,n)=>{ if(!g) return; const t=g.querySelector('.sidebar-menu-title'); const b=document.createElement('span'); b.className='demo-badge'; b.textContent=n; t.appendChild(b); };
  badge(find('广告中心'),22); badge(find('统计报表'),79);
  // 素材管理子菜单
  const mat=find('素材管理'); if(!mat) return;
  const li=mat.querySelector('li.el-submenu'); li.classList.add('is-opened','is-active');
  const ul=mat.querySelector('ul.el-menu--inline'); ul.style.display='';
  const tpl=ul.querySelector('.nest-menu');
  const items=[['素材库'],['Snap素材同步'],['素材洞察（新）','insight'],['素材洞察'],['素材使用情况'],['成员统计'],['投手使用统计'],['提示词优化建议','prompt',true]];
  ul.innerHTML='';
  items.forEach(([t,p,isNew])=>{const n=tpl.cloneNode(true); const a=n.querySelector('a'); a.removeAttribute('href'); a.style.cursor='pointer';
    const it=n.querySelector('li'); it.classList.remove('is-active'); it.style.color=''; it.style.backgroundColor='';
    it.querySelector('.sidebar-menu-title span').innerHTML=esc(t)+(isNew?NEW:''); if(p){it.dataset.page=p; a.onclick=e=>{e.preventDefault(); go(p);};} else a.onclick=e=>e.preventDefault();
    ul.appendChild(n);});
  $$('.sidebar-container a').forEach(a=>{ if(a.getAttribute('href')){ a.onclick=e=>e.preventDefault(); } });
})();
function markMenu(){ $$('.sidebar-container li[data-page]').forEach(li=>{ const on=li.dataset.page===PAGE; li.classList.toggle('is-active',on); li.style.color=on?'#fff':''; li.style.background=''; });
  const t=$('.route-heading__title'); if(t) t.textContent=PAGE==='prompt'?'提示词优化建议':'素材洞察（新）'; document.title=(PAGE==='prompt'?'提示词优化建议':'素材洞察（新）')+' - 广告投放系统'; }

// ---------------- 通用下拉（沿用 Element 下拉样式） ----------------
let POP=null;
function closePop(){ if(POP){POP.remove();POP=null;} $$('.el-select .el-input.is-focus').forEach(e=>e.classList.remove('is-focus')); $$('.el-select__caret.is-reverse').forEach(e=>e.classList.remove('is-reverse')); }
document.addEventListener('click',e=>{ if(POP&&!POP.contains(e.target)&&!e.target.closest('.demo-select')) closePop(); });
function bindSelect(field,options,get,set){
  const sel=field.querySelector('.el-select'); if(!sel) return; sel.classList.add('demo-select');
  const inp=sel.querySelector('input.el-input__inner'); const tags=sel.querySelector('.el-select__tags'); if(tags) tags.remove();
  const show=()=>{const v=get(); inp.value=v===''?'':v; inp.placeholder='全部';};
  show();
  sel.onclick=e=>{ e.stopPropagation(); if(POP&&POP._for===sel){closePop();return;} closePop();
    const r=sel.getBoundingClientRect(); const p=document.createElement('div'); p.className='el-select-dropdown el-popper'; p._for=sel;
    p.style.cssText=`position:fixed;top:${r.bottom+6}px;left:${r.left}px;min-width:${r.width}px;z-index:2100`;
    const all=[''].concat(options);
    p.innerHTML=`<div class="el-scrollbar"><div class="el-select-dropdown__wrap el-scrollbar__wrap" style="max-height:274px;overflow:auto"><ul class="el-scrollbar__view el-select-dropdown__list">${all.map(o=>`<li class="el-select-dropdown__item ${o===get()?'selected':''}" data-v="${esc(o)}"><span>${o===''?'全部':esc(o)}</span></li>`).join('')}</ul></div></div><div x-arrow="" class="popper__arrow" style="left:35px"></div>`;
    document.body.appendChild(p); POP=p; sel.querySelector('.el-input').classList.add('is-focus'); const c=sel.querySelector('.el-select__caret'); if(c) c.classList.add('is-reverse');
    $$('li',p).forEach(li=>{li.onmouseenter=()=>{$$('li',p).forEach(x=>x.classList.remove('hover'));li.classList.add('hover');}; li.onclick=ev=>{ev.stopPropagation(); set(li.dataset.v); show(); closePop();};});
  };
  return show;
}
function fieldByLabel(root,label){ return $$('.flow-form-item',root).find(f=>{const l=f.querySelector('.el-form-item__label'); return l&&l.textContent.trim()===label;}); }

// ---------------- 页面一：素材洞察（新） ----------------
const appMain=$('.app-main'); const insightRoot=appMain.firstElementChild; // 原页面根节点
let F={plat:'',kw:'',creator:'',drama:'',lang:'',type:'',diag:'',cmin:'',cmax:'',sort:'total_spend',desc:true,page:1};
const PLAT={Facebook:'脸书',TikTok:'TikTok国际版',Snapchat:'色拉布',Google:'谷歌'};
let rowTpl='', tblInit=false;
function initInsight(){
  const R=insightRoot;
  // 日期显示
  const dr=$$('.el-range-input',R); if(dr.length>=4){dr[0].value='2026-09-15';dr[1].value='2026-12-14';dr[2].value='2026-11-15';dr[3].value='2026-12-14';}
  else if(dr.length>=2){dr[0].value='2026-09-15';dr[1].value='2026-12-14';}
  // 新增「诊断结果」筛选项：复制「分类」字段结构
  const typeF=fieldByLabel(R,'分类'), costF=fieldByLabel(R,'购买成本');
  const nf=typeF.cloneNode(true); nf.dataset.fieldName='diag'; nf.querySelector('.el-form-item__label').innerHTML='诊断结果'+NEW; nf.classList.add('demo-new-field');
  costF.after(nf);
  // 绑定筛选
  bindSelect(fieldByLabel(R,'平台'),Object.keys(PLAT),()=>F.plat,v=>{F.plat=v;F.page=1;renderTable();});
  bindSelect(fieldByLabel(R,'创建人'),[...new Set(RAW.map(r=>r.creator).filter(x=>x&&x!=='-'))].sort((a,b)=>a.localeCompare(b,'zh')),()=>F.creator,v=>{F.creator=v;F.page=1;renderTable();});
  bindSelect(fieldByLabel(R,'语言'),[...new Set(RAW.map(r=>r.lang))],()=>F.lang,v=>{F.lang=v;F.page=1;renderTable();});
  bindSelect(fieldByLabel(R,'素材类型'),TYPES,()=>F.type,v=>{F.type=v;F.page=1;renderTable();});
  bindSelect(nf,DIAGS,()=>F.diag,v=>{F.diag=v;F.page=1;renderTable();});
  ['包','投放组','投放人','业务类型','分类'].forEach(l=>{const f=fieldByLabel(R,l); if(f) bindSelect(f,[],()=>'',()=>{});});
  const kw=fieldByLabel(R,'素材名称/ID'); const kwIn=kw&&kw.querySelector('input'); if(kwIn) kwIn.onkeydown=e=>{if(e.key==='Enter'){F.kw=kwIn.value.trim();F.page=1;renderTable();}};
  const dm=fieldByLabel(R,'剧/网文名/ID'); const dmIn=dm&&dm.querySelector('input'); if(dmIn) dmIn.onkeydown=e=>{if(e.key==='Enter'){F.drama=dmIn.value.trim();F.page=1;renderTable();}};
  const cr=costF.querySelectorAll('input'); cr[0].value='';cr[1].value='';
  // 按钮：搜索、标签管理旁加「判断标准」
  const btns=$$('.configured-search-actions .el-button',R);
  const search=btns.find(b=>b.textContent.includes('搜索')), tagBtn=btns.find(b=>b.textContent.includes('标签管理'));
  search.onclick=()=>{F.kw=kwIn?kwIn.value.trim():'';F.drama=dmIn?dmIn.value.trim():'';F.cmin=cr[0].value.trim();F.cmax=cr[1].value.trim();F.page=1;renderTable();};
  tagBtn.onclick=()=>message('标签管理为投放后台原有功能，演示中不开放','info');
  const rb=tagBtn.parentNode.cloneNode(true); const b=rb.querySelector('button'); b.innerHTML='<i class="el-icon-setting"></i><span>判断标准 </span>'+NEW; b.onclick=openRule; tagBtn.parentNode.after(rb);
  // 表格：去掉右侧固定列副本，操作列在主表显示
  const T=$('.el-table',R); $$('.el-table__fixed-right,.el-table__fixed-right-patch,.el-table__fixed',T).forEach(e=>e.remove());
  $$('.is-hidden',T).forEach(e=>e.classList.remove('is-hidden'));
  // 新增「诊断结果」列（放在「所属短剧」之后）
  const hdrTbl=$('.el-table__header-wrapper table',T), bodyTbl=$('.el-table__body-wrapper table',T);
  const ths=$$('thead th',hdrTbl); const iDrama=ths.findIndex(th=>th.textContent.trim().startsWith('预览'));
  const newTh=ths[iDrama].cloneNode(true); newTh.className=newTh.className.replace(/el-table_1_column_\d+/,'el-table_1_column_diag')+' demo-new-col'; newTh.querySelector('.cell').innerHTML='诊断结果'+NEW; ths[iDrama].after(newTh);
  [hdrTbl,bodyTbl].forEach(t=>{const cols=$$('colgroup col',t); const c=document.createElement('col'); c.setAttribute('name','el-table_1_column_diag'); c.setAttribute('width','220'); cols[iDrama].after(c);});
  T._iDrama=iDrama;
  // 列宽总和
  const sum=$$('colgroup col',hdrTbl).filter(c=>c.getAttribute('name')!=='gutter').reduce((a,c)=>a+(+c.getAttribute('width')||0),0);
  [hdrTbl,bodyTbl].forEach(t=>t.style.width=sum+'px');
  // 排序
  const SORTK={'筛选消耗':'fspend','总消耗':'total_spend','CTR':'ctr','购买次数':'purchase','购买成本':'cpp','违规次数':'illegal'};
  $$('thead th',hdrTbl).forEach(th=>{const txt=th.textContent.trim(); const k=Object.keys(SORTK).find(x=>txt.startsWith(x)); const cw=th.querySelector('.caret-wrapper'); if(!k||!cw) return;
    th.style.cursor='pointer'; th.onclick=e=>{const key=SORTK[k]; if(F.sort===key) F.desc=!F.desc; else {F.sort=key;F.desc=true;} $$('thead th',hdrTbl).forEach(x=>x.classList.remove('ascending','descending')); th.classList.add(F.desc?'descending':'ascending'); F.page=1; renderTable();};
    if(SORTK[k]===F.sort) th.classList.add('descending');});
  // 横向滚动同步
  const bw=$('.el-table__body-wrapper',T), hw=$('.el-table__header-wrapper',T); bw.addEventListener('scroll',()=>{hw.scrollLeft=bw.scrollLeft;});
  // 诊断统计条：放在批量操作旁
  const bo=$('.batch-operation',R); const bar=document.createElement('div'); bar.className='demo-diag-bar'; bo.appendChild(bar);
  tblInit=true;
}
function filtered(){
  const list=diagnose(M());
  return list.filter(r=>(!F.plat||(r.plat[PLAT[F.plat]]||0)>0)&&(!F.kw||r.name.includes(F.kw)||String(r.id).includes(F.kw))&&(!F.creator||r.creator===F.creator)&&(!F.drama||r.drama.includes(F.drama)||String(r.dramaId).includes(F.drama))&&(!F.lang||r.lang===F.lang)&&(!F.type||r.type===F.type)
    &&(F.cmin===''||(r.cpp!=null&&r.cpp>=+F.cmin))&&(F.cmax===''||(r.cpp!=null&&r.cpp<=+F.cmax)));
}
function metric(r){ // 选了平台时，消耗/购买按该平台
  if(F.plat){const k=PLAT[F.plat]; const sp=r.plat[k]||0, pu=r.platPurchase[k]||0; return {fspend:F.plat==='Facebook'?r.fspend:null,total:sp,purchase:pu,cpp:pu?sp/pu:null};}
  return {fspend:r.fspend,total:r.spend,purchase:r.purchase,cpp:r.cpp};
}
function renderTable(){
  const R=insightRoot, T=$('.el-table',R); let L=filtered();
  const cnt={}; L.forEach(r=>cnt[r.diag]=(cnt[r.diag]||0)+1);
  if(F.diag) L=L.filter(r=>r.diag===F.diag);
  const key=F.sort; L.sort((a,b)=>{const va=key==='total_spend'?metric(a).total:key==='fspend'?a.fspend:key==='cpp'?(metric(a).cpp??1e9):key==='purchase'?metric(a).purchase:a[key], vb=key==='total_spend'?metric(b).total:key==='fspend'?b.fspend:key==='cpp'?(metric(b).cpp??1e9):key==='purchase'?metric(b).purchase:b[key]; return F.desc?vb-va:va-vb;});
  $('.demo-diag-bar',R).innerHTML='<span class="demo-diag-bar__t">诊断结果'+NEW+'：</span>'+DIAGS.map(d=>`<span class="el-tag el-tag--${DIAG_TAG[d]} el-tag--mini el-tag--${F.diag===d?'dark':'light'}" data-d="${d}" style="cursor:pointer;margin-right:6px">${d} ${cnt[d]||0}</span>`).join('');
  $$('.demo-diag-bar [data-d]',R).forEach(e=>e.onclick=()=>{F.diag=F.diag===e.dataset.d?'':e.dataset.d;F.page=1;renderTable(); const nf=$('.demo-new-field input',R); if(nf) nf.value=F.diag;});
  const tb=$('.el-table__body-wrapper tbody',T), iD=T._iDrama;
  const ps=20, pages=Math.max(1,Math.ceil(L.length/ps)); F.page=Math.min(F.page,pages);
  const S=L.reduce((a,r)=>{const m=metric(r); a.f+=m.fspend||0;a.t+=m.total;a.p+=m.purchase;a.i+=r.illegal;a.im+=r.impr;a.c+=r.clicks;return a;},{f:0,t:0,p:0,i:0,im:0,c:0});
  const cells=(r,sum)=>{
    if(sum) return [`<div class="cell"></div>`,`<div class="cell">合计 (${L.length} 条)</div>`,`<div class="cell">${F.plat&&F.plat!=='Facebook'?'-':plain(S.f)}</div>`,`<div class="cell">${plain(S.t)}</div>`,'<div class="cell">-</div>','<div class="cell">-</div>','<div class="cell">-</div>',`<div class="cell">${S.im?pct(S.c/S.im):'-'}</div>`,`<div class="cell">${int(S.p)}</div>`,`<div class="cell">${S.p?plain(S.t/S.p):'-'}</div>`,`<div class="cell">${S.i}</div>`,'<div class="cell">-</div>','<div class="cell">-</div>','<div class="cell">-</div>','<div class="cell"></div>'];
    const m=metric(r);
    return [
     `<div class="cell"><label class="el-checkbox"><span class="el-checkbox__input"><span class="el-checkbox__inner"></span></span></label></div>`,
     `<div class="cell"><div style="width:100%;height:140px;position:relative;overflow:hidden"><div style="display:flex;align-items:flex-start"><div style="position:relative;cursor:pointer;height:140px" data-play="${r.id}"><img src="${r.thumb}" loading="lazy" style="width:100px;height:140px;object-fit:cover;display:block;background:#000"><svg viewBox="0 0 1024 1024" width="36" height="36" class="icon" style="position:absolute;bottom:5%;left:61.5px;z-index:9"><path d="M512 52.481c-249.221 0-451.256 202.035-451.256 451.256S262.778 954.992 512 954.992s451.256-202.034 451.256-451.255S761.22 52.48 512 52.48zM703.247 529.41L417.663 694.29c-19.763 11.41-44.466-2.852-44.466-25.672V338.856c0-22.82 24.703-37.083 44.466-25.673l285.584 164.881c19.763 11.41 19.763 39.936 0 51.346z" fill="#e6e6e6"></path></svg><div class="float_tag_out_1"><div style="display:inline-block"><button type="button" class="el-button el-button--default el-button--mini is-circle" style="font-size:15px"><i class="el-icon-star-off"></i></button></div></div></div>
       <span class="material-insight-preview-info" style="padding-left:10px"><span class="ellipsis" title="${esc(r.name)}">${esc(r.name)}</span><span class="el-tag el-tag--primary el-tag--mini el-tag--light">ID:${r.id}</span><br><span class="el-tag el-tag--success el-tag--mini el-tag--light" style="margin-top:4px">创建人:${esc(r.creator)}</span>${r.assign?`<br><span class="el-tag el-tag--warning el-tag--mini el-tag--light" style="margin-top:4px" title="${esc(r.assign)}">指派人:${esc(r.assign)}</span>`:''}</span></div></div></div>`,
     `<div class="cell"><div>${m.fspend==null?'-':`<a class="el-link el-link--primary is-underline"><span class="el-link--inner"> ${fmt(m.fspend)} </span></a>`}</div></div>`,
     `<div class="cell"><div> ${plain(m.total)} </div></div>`,
     `<div class="cell"><div> - </div></div>`,`<div class="cell"><div> - </div></div>`,`<div class="cell"><span>-</span></div>`,
     `<div class="cell"><div> ${pct(r.ctr)} </div></div>`,`<div class="cell"><span>${int(m.purchase)}</span></div>`,`<div class="cell"><span>${plain(m.cpp)}</span></div>`,
     `<div class="cell"><div>${r.illegal?`<span style="color:var(--theme-color,#1a73e8);cursor:pointer">${r.illegal}</span>`:'0'}</div></div>`,
     `<div class="cell"><div> ${esc(r.drama)}<br> ${r.dramaId||'-'} </div></div>`,
     `<div class="cell"><span>${esc(r.created.replace(/-/g,'/'))}:00</span></div>`,
     `<div class="cell"><button type="button" class="el-button el-button--text el-button--mini" data-detail="${r.id}"><span>详情</span></button>${NEW}</div>`];
  };
  const diagCell=r=>r?`<div class="cell"><span class="el-tag el-tag--${DIAG_TAG[r.diag]} el-tag--mini el-tag--light" style="font-weight:600">${r.diag}</span><div style="color:#64748b;line-height:18px;margin-top:4px;white-space:normal">${esc(r.why[r.why.length-1])}</div></div>`:'<div class="cell">-</div>';
  const tr=(r,sum)=>{const c=cells(r,sum); const tds=c.map((h,i)=>`<td rowspan="1" colspan="1" class="el-table_1_column_${i+1} ${i===0?'el-table-column--selection':''} ${i===1?'material-insight-preview-column '+(sum?'material-insight-preview-total':'material-insight-preview-data'):''} ${i===c.length-1?'is-center':''} el-table__cell" ${i===1&&!sum?'style="height:148px;padding:8px 12px;vertical-align:top;overflow:hidden"':''}>${h}</td>`);
    tds.splice(iD+1,0,`<td rowspan="1" colspan="1" class="el-table_1_column_diag demo-new-col el-table__cell">${sum?'<div class="cell">-</div>':diagCell(r)}</td>`);
    return `<tr class="el-table__row" style="height:${sum?48:164}px">${tds.join('')}</tr>`;};
  tb.innerHTML=tr(null,true)+L.slice((F.page-1)*ps,F.page*ps).map(r=>tr(r)).join('');
  const emp=$('.el-table__empty-block',T); if(emp) emp.style.display=L.length?'none':'';
  $$('[data-detail]',tb).forEach(b=>b.onclick=()=>openDetail(+b.dataset.detail));
  $$('[data-play]',tb).forEach(b=>b.onclick=()=>openDetail(+b.dataset.play));
  renderPager($('.el-pagination',R),pages,F.page,L.length,p=>{F.page=p;renderTable();});
}
function renderPager(pg,pages,cur,total,cb){
  if(!pg) return;
  pg.innerHTML=`<span class="el-pagination__total">共 ${total} 条</span><button type="button" class="btn-prev" ${cur<=1?'disabled':''}><i class="el-icon el-icon-arrow-left"></i></button><ul class="el-pager">${Array.from({length:pages},(_,i)=>`<li class="number ${i+1===cur?'active':''}">${i+1}</li>`).join('')}</ul><button type="button" class="btn-next" ${cur>=pages?'disabled':''}><i class="el-icon el-icon-arrow-right"></i></button>`;
  $$('.number',pg).forEach(li=>li.onclick=()=>cb(+li.textContent)); $('.btn-prev',pg).onclick=()=>cur>1&&cb(cur-1); $('.btn-next',pg).onclick=()=>cur<pages&&cb(cur+1);
}

// ---------------- 抽屉与弹窗（Element 结构） ----------------
let charts=[];
function drawer(title,html,width=760){
  closeDrawer();
  const m=document.createElement('div'); m.className='v-modal demo-modal'; m.style.zIndex=2000; m.onclick=closeDrawer;
  const w=document.createElement('div'); w.className='el-drawer__wrapper demo-drawer'; w.style.zIndex=2001; w.style.pointerEvents='none';
  w.innerHTML=`<div class="el-drawer__container el-drawer__open" style="pointer-events:none"><div class="el-drawer rtl" style="width:${width}px;pointer-events:auto"><header class="el-drawer__header"><span role="heading">${title}</span><button type="button" class="el-drawer__close-btn"><i class="el-dialog__close el-icon el-icon-close"></i></button></header><section class="el-drawer__body" style="padding:0 20px 20px">${html}</section></div></div>`;
  document.body.append(m,w); $('.el-drawer__close-btn',w).onclick=closeDrawer; return w;
}
function closeDrawer(){ charts.forEach(c=>c.dispose()); charts=[]; $$('.demo-drawer,.demo-modal').forEach(e=>e.remove()); }
function dialog(title,body,foot,width=640){
  closeDialog();
  const m=document.createElement('div'); m.className='v-modal demo-dmodal'; m.style.zIndex=2002;
  const w=document.createElement('div'); w.className='el-dialog__wrapper demo-dialog'; w.style.zIndex=2003;
  w.innerHTML=`<div role="dialog" class="el-dialog" style="margin-top:10vh;width:${width}px"><div class="el-dialog__header"><span class="el-dialog__title">${title}</span><button type="button" class="el-dialog__headerbtn"><i class="el-dialog__close el-icon el-icon-close"></i></button></div><div class="el-dialog__body">${body}</div><div class="el-dialog__footer">${foot}</div></div>`;
  w.onclick=e=>{if(e.target===w) closeDialog();};
  document.body.append(m,w); $('.el-dialog__headerbtn',w).onclick=closeDialog; return w;
}
function closeDialog(){ $$('.demo-dialog,.demo-dmodal').forEach(e=>e.remove()); }
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeDialog();closeDrawer();closePop();}});
const miniTable=(head,rows)=>`<div class="el-table el-table--fit el-table--border el-table--small demo-mini"><table cellspacing="0" cellpadding="0" border="0" style="width:100%"><thead><tr>${head.map(h=>`<th class="el-table__cell is-leaf"><div class="cell">${h}</div></th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr class="el-table__row ${r._on?'current-row':''}">${r.map(c=>`<td class="el-table__cell"><div class="cell">${c}</div></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
function coreTable(r){const b=r.base, NA='<span style="color:#94a3b8">暂无权限</span>';
  const row=(k,v,bv,f,better)=>{let diff='-'; if(v!=null&&bv){const x=(v/bv-1)*100; const good=better==='high'?x>=0:x<=0; diff=`<span style="color:${good?'#059669':'#dc2626'}">${x>0?'+':''}${x.toFixed(0)}%</span>`;} return [k,v==null?NA:f(v),bv==null?(v==null?NA:'-'):f(bv),diff];};
  return miniTable(['指标','本素材','基准','差异'],[
   row('ROI',r.roi,b.roi,pct,'high'),row('营收($)',r.revenue,null,fmt),row('总消耗($)',r.spend,null,fmt),
   row('CTR',r.ctr,b.ctr,pct,'high'),row('单次点击成本($)',r.cpc,b.cpc,fmt,'low'),row('安装成本($)',r.cpi,b.cpi,fmt,'low'),
   row('购买成本($)',r.cpp,b.cpp,fmt,'low'),row('购买次数',r.purchase,null,int),row('使用率',r.useRate??null,null,pct),row('违规广告数',r.illegal,null,int)]);}
function openDetail(id){
  const list=diagnose(M()); const r=list.find(x=>x.id===id); if(!r) return;
  const same=list.filter(x=>x.drama===r.drama).sort((a,b)=>(a.cpp??1e9)-(b.cpp??1e9));
  const link=r.link.platformMid?`素材平台素材编号 ${r.link.platformMid}，片段 ${r.link.part||'-'}（从素材名称解析）`:(r.link.remixId?`裂变任务编号 ${r.link.remixId}（从素材名称解析）`:(r.type==='投放后台'?'人工上传素材，无素材平台编号':'名称中没有素材平台编号'));
  const plat=Object.keys(r.plat).filter(k=>r.plat[k]>0);
  const kv=(k,v)=>`<div class="demo-kv"><span>${k}</span><b>${v}</b></div>`;
  const w=drawer(`素材详情 · ID ${r.id}`,`
   <div style="display:flex;gap:16px">
    <video src="${r.url}" controls muted preload="none" poster="${r.thumb}" style="width:170px;height:302px;background:#000;border-radius:8px;flex:none"></video>
    <div style="flex:1;min-width:0">
     <div style="font-size:14px;font-weight:600;color:#0f172a;margin-bottom:10px;word-break:break-all">${esc(r.name)}</div>
     <div class="demo-diagbox"><span class="el-tag el-tag--${DIAG_TAG[r.diag]} el-tag--small el-tag--light" style="font-weight:600">诊断结果：${r.diag}</span><ul>${r.why.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>
     <div class="demo-kvs">${kv('素材类型',r.type)}${kv('创建人',esc(r.creator))}${kv('指派人',esc(r.assign||'-'))}${kv('所属短剧',esc(r.drama))}${kv('语言',r.lang)}${kv('企业',r.company)}${kv('创建时间',r.created)}${kv('素材平台对应',link)}</div>
    </div></div>
   <div class="demo-sec">核心数据<small>与基准（${r.base.lvl}素材中位数，${r.base.n} 条）对比</small></div>${coreTable(r)}
   <div class="demo-sec">近30天脸书每日表现<small>柱：每日消耗；线：每日购买成本${r.decay!=null?`。近7天购买成本较前7天 ${r.decay>0?'+':''}${r.decay.toFixed(0)}%`:''}</small></div><div id="dchart" style="height:230px"></div>
   <div class="demo-sec">各平台消耗与购买</div>${miniTable(['平台','消耗($)','购买次数','购买成本($)'],plat.map(k=>[k,fmt(r.plat[k]),int(r.platPurchase[k]),r.platPurchase[k]?fmt(r.plat[k]/r.platPurchase[k]):'-']))}
   <div class="demo-sec">同剧素材对比<small>${same.length} 条，按购买成本从低到高</small></div>${miniTable(['素材','素材类型','购买成本($)','诊断结果'],same.slice(0,6).map(x=>{const a=[`<a class="el-link el-link--primary" data-sw="${x.id}">${esc(x.name)}</a>`,x.type,fmt(x.cpp),`<span class="el-tag el-tag--${DIAG_TAG[x.diag]} el-tag--mini el-tag--light">${x.diag}</span>`]; a._on=x.id===r.id; return a;}))}
  `);
  $$('[data-sw]',w).forEach(a=>a.onclick=()=>openDetail(+a.dataset.sw));
  const c=echarts.init($('#dchart',w)); charts.push(c);
  c.setOption({tooltip:{trigger:'axis'},grid:{left:48,right:48,top:30,bottom:26},xAxis:{type:'category',data:r.daily.map(d=>d.date.slice(4,6)+'/'+d.date.slice(6)),axisLabel:{fontSize:11,color:'#64748b'}},yAxis:[{type:'value',name:'消耗',axisLabel:{fontSize:11}},{type:'value',name:'购买成本',axisLabel:{fontSize:11}}],
    series:[{type:'bar',name:'消耗($)',data:r.daily.map(d=>d.spend.toFixed(2)),itemStyle:{color:'#93b8f4'}},{type:'line',yAxisIndex:1,name:'购买成本($)',data:r.daily.map(d=>d.purchase?(d.spend/d.purchase).toFixed(2):null),itemStyle:{color:'#ef4444'},connectNulls:true,symbolSize:4}]});
}
const RF=[['minSpend','观察门槛：累计消耗达到（美元）','未达到标为「继续观察」'],['minDays','观察天数：有消耗天数不少于（天）','未达到标为「继续观察」'],
 ['goodRatio','达标线：ROI ≥ 基准 ×','达到为「继续放量」，同剧最好者为「复刻」'],['badRatio','偏差线：ROI ≤ 基准 ×','低于此倍数判定为偏差'],
 ['ctrLowRatio','CTR 偏低：CTR < 基准 ×','偏差且 CTR 偏低为「改开头」'],['cpiHighRatio','安装成本偏高：安装成本 > 基准 ×','偏差、CTR 正常但安装成本偏高为「检查素材与剧是否一致」'],
 ['decayPct','衰减预警：近7天比前7天变差超过（%）','与前7天相比'],['minGroup','最少样本：比较组素材数不少于','同剧不足时改用同语言，再不足用全部']];
function openRule(){
  const w=dialog('判断标准',`<div class="demo-tip">以下为演示默认值，正式数值需素材方和投手在需求文档「待确认表格」中共同确认。基准为同剧同媒体素材的中位数，同剧不足时依次改用同语言、全部素材。当前账号读不到营收和安装，演示中主指标用购买成本代替 ROI（倍数按效率换算，含义不变），安装环节暂不判断。</div>
   <form class="el-form el-form--label-left">${RF.map(x=>`<div class="el-form-item el-form-item--small"><label class="el-form-item__label" style="width:250px">${x[1]}</label><div class="el-form-item__content" style="margin-left:250px;display:flex;align-items:center;gap:10px"><div class="el-input el-input--small" style="width:110px"><input type="number" step="any" class="el-input__inner" id="r_${x[0]}" value="${RULE[x[0]]}"></div><span style="color:#94a3b8;font-size:12px">${x[2]}</span></div></div>`).join('')}</form>
   <div class="demo-tip demo-tip--blue" id="rprev"></div>${RULE_LOG.length?`<div style="margin-top:10px;color:#64748b;font-size:12px;line-height:20px">修改记录：<br>${RULE_LOG.slice(-5).reverse().map(l=>`版本 ${l.v} · ${l.t} · developer`).join('<br>')}</div>`:''}`,
   `<button type="button" class="el-button el-button--default el-button--small" id="rreset"><span>恢复默认</span></button><button type="button" class="el-button el-button--default el-button--small" id="rcancel"><span>取消</span></button><button type="button" class="el-button el-button--primary el-button--small" id="rsave"><span>保存</span></button>`,720);
  const read=()=>{const t=Object.assign({},RULE); RF.forEach(x=>{const v=parseFloat($('#r_'+x[0],w).value); if(isFinite(v)) t[x[0]]=v;}); return t;};
  const prev=()=>{const c={}; diagnose(M(),read()).forEach(r=>c[r.diag]=(c[r.diag]||0)+1); $('#rprev',w).textContent='按当前填写的标准，100 条素材的诊断结果：'+DIAGS.filter(k=>c[k]).map(k=>k+' '+c[k]).join('，');};
  prev(); RF.forEach(x=>$('#r_'+x[0],w).oninput=prev);
  $('#rcancel',w).onclick=closeDialog;
  $('#rreset',w).onclick=()=>{RF.forEach(x=>$('#r_'+x[0],w).value=DEF_RULE[x[0]]); prev();};
  $('#rsave',w).onclick=()=>{RULE=read(); SS('rule2',RULE); RULE_LOG.push({v:RULE_LOG.length+1,t:new Date().toLocaleString('zh-CN',{hour12:false})}); SS('rulelog',RULE_LOG); closeDialog(); message('已保存，诊断结果已重新计算'); render();};
}

// ---------------- 页面二：提示词优化建议（按素材分类） ----------------
let promptRoot=null, PF={cat:''};
function catStats(){
  const list=diagnose(M()); const all=agg(list);
  return CATS.map(c=>{const L=list.filter(c.test); const a=agg(L); const dc={}; L.forEach(r=>dc[r.diag]=(dc[r.diag]||0)+1); return Object.assign({},c,{L,a,all,dc,sugg:buildSugg(c,L,a,all,list)});});
}
function groupCmp(L,fn,minN){ const g={}; L.forEach(r=>{const k=fn(r); (g[k]=g[k]||[]).push(r);}); const rows=Object.entries(g).map(([k,v])=>Object.assign({k},agg(v))).filter(x=>x.cpp&&x.n>=minN).sort((a,b)=>a.cpp-b.cpp); if(rows.length<2) return null; const b=rows[0],w=rows[rows.length-1],d=(1-b.cpp/w.cpp)*100; return d>=10?{b,w,d,rows}:null; }
function buildSugg(c,L,a,all,list){
  const out=[]; const mn=RULE.minGroup;
  if(L.length<mn){ out.push({t:'样本不足',x:`当前只有 ${L.length} 条该类素材进入抽样（少于 ${mn} 条），暂不生成建议。正式上线后按全量素材计算。`}); return out; }
  const rc=a.cpp&&all.cpp?a.cpp/all.cpp:null, rt=a.ctr&&all.ctr?a.ctr/all.ctr:null;
  if(c.ref){
    out.push({t:'参照组',x:`人工素材没有提示词，用作对照。购买成本 $${fmt(a.cpp)}，是全部素材的 ${(rc*100).toFixed(0)}%。`});
    const top=L.filter(r=>r.spend>=RULE.minSpend&&r.cpp).sort((x,y)=>x.cpp-y.cpp).slice(0,3);
    if(top.length) out.push({t:'可借鉴的剪法',x:`购买成本最低的人工素材：${top.map(r=>`${r.name}（$${fmt(r.cpp)}）`).join('；')}。可由提示词负责人对照这些素材的开头和节奏，评估能否写进各类 AI 素材的提示词。`});
    return out;
  }
  out.push({t:'整体表现',x:`该类素材 ${a.n} 条，购买成本 $${fmt(a.cpp)}，是全部素材的 ${(rc*100).toFixed(0)}%；CTR ${pct(a.ctr)}，全部素材为 ${pct(all.ctr)}。`});
  if(rc>=1/RULE.badRatio&&rt<RULE.ctrLowRatio) out.push({t:'优化方向：开头',x:'购买成本偏高且 CTR 偏低，点击环节先流失，建议优先调整提示词中开头片段的选取规则。（方向为推断，需小批量对照验证）'});
  else if(rc>=1/RULE.badRatio) out.push({t:'优化方向：转化',x:'购买成本偏高但 CTR 不低，用户点进来后没有购买，建议检查提示词中片段与正片的衔接、结尾引导。（方向为推断，需小批量对照验证）'});
  else if(rc<=1/RULE.goodRatio) out.push({t:'保持并放量',x:'购买成本低于全部素材，建议保持当前提示词，优先增加该类素材的产出。'});
  else out.push({t:'表现持平',x:'购买成本与全部素材接近，暂无明确的修改方向。'});
  const g1=groupCmp(L,r=>r.durBucket,2); if(g1) out.push({t:'目标时长',x:`时长「${g1.b.k}」购买成本 $${fmt(g1.b.cpp)}（${g1.b.n} 条），比「${g1.w.k}」的 $${fmt(g1.w.cpp)}（${g1.w.n} 条）低 ${g1.d.toFixed(0)}%，建议提示词的目标时长向「${g1.b.k}」调整。`});
  const g2=groupCmp(L,r=>r.size,2); if(g2) out.push({t:'输出尺寸',x:`尺寸 ${g2.b.k} 购买成本 $${fmt(g2.b.cpp)}（${g2.b.n} 条），比 ${g2.w.k} 的 $${fmt(g2.w.cpp)}（${g2.w.n} 条）低 ${g2.d.toFixed(0)}%，建议输出规格优先 ${g2.b.k}。`});
  const g3=groupCmp(L,r=>r.lang,2); if(g3) out.push({t:'语言',x:`${g3.b.k}素材购买成本 $${fmt(g3.b.cpp)}，比${g3.w.k}的 $${fmt(g3.w.cpp)} 低 ${g3.d.toFixed(0)}%。语言差异可能来自市场本身，仅作参考。`});
  return out;
}
const ST={'待评估':'info','已采纳':'success','不采纳':'danger'};
function initPrompt(){
  promptRoot=document.createElement('div'); promptRoot.className='demo-prompt-page';
  // 复用原页面筛选卡片样式
  promptRoot.innerHTML=`<div class="demo-pfwrap"></div>
   <div class="el-table el-table--fit el-table--border el-table--small demo-ptable"><table cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed">
    <colgroup><col width="170"><col width="150"><col width="70"><col width="110"><col width="100"><col width="80"><col width="120"><col><col width="90"><col width="150"></colgroup>
    <thead><tr>${['素材分类','对应提示词','素材数','消耗($)','购买成本($)','CTR','较全部素材','优化建议','状态','操作'].map(h=>`<th class="el-table__cell is-leaf"><div class="cell">${h}</div></th>`).join('')}</tr></thead><tbody id="ptbody"></tbody></table></div>`;
  appMain.appendChild(promptRoot);
  // 复用素材洞察（新）的筛选卡片结构，只保留「素材分类」「成效时间」
  const grid=$('.page-filter-grid',insightRoot); let card=grid; while(card.parentElement&&card.parentElement!==insightRoot&&!card.parentElement.querySelector('.el-table')) card=card.parentElement;
  const fc=card.cloneNode(true); $('.demo-pfwrap',promptRoot).appendChild(fc);
  const g=$('.page-filter-grid',fc);
  $$('.flow-form-item',g).forEach(f=>{const l=(f.querySelector('.el-form-item__label')||{}).textContent||''; if(!['素材类型','成效时间'].includes(l.trim())) f.remove();});
  const tf=fieldByLabel(fc,'素材类型'); tf.querySelector('.el-form-item__label').textContent='素材分类'; tf.classList.remove('demo-select');
  const top=$('.page-filter-grid',fc).previousElementSibling; // 创建时间行
  $$('.flow-form-item',fc).forEach(f=>{ if(!g.contains(f)) f.remove(); });
  const acts=$('.configured-search-actions .el-button-group',fc); acts.innerHTML='<span><button type="button" class="el-button el-button--default el-button--small" id="pexp"><i class="el-icon-download"></i><span>导出建议 </span></button></span>';
  const tip=document.createElement('div'); tip.className='demo-tip'; tip.style.margin='12px 0 0'; tip.textContent='素材平台按素材类型各使用一套内置提示词，所以优化建议按分类给出，不针对单条素材。分类按素材名称中的生成方式归类；建议依据投放后台数据自动生成，提示词原文需找素材平台开发获取后再落地修改。';
  g.after(tip);
  const dr=$$('.el-range-input',fc); if(dr.length>=2){dr[0].value='2026-11-15';dr[1].value='2026-12-14';}
  bindSelect(tf,CATS.map(c=>c.name),()=>PF.cat,v=>{PF.cat=v;renderPrompt();});
  $('#pexp',promptRoot).onclick=exportSugg;
}
function renderPrompt(){
  const rows=catStats().filter(c=>!PF.cat||c.name===PF.cat);
  $('#ptbody',promptRoot).innerHTML=rows.map(c=>{const v=SUGG[c.key]||{status:'待评估',note:''}; const rc=c.a.cpp&&c.all.cpp?c.a.cpp/c.all.cpp-1:null;
    return `<tr class="el-table__row"><td class="el-table__cell"><div class="cell"><b style="color:#0f172a">${c.name}</b>${c.ref?'<br><span class="el-tag el-tag--info el-tag--mini el-tag--light" style="margin-top:4px">参照组</span>':''}</div></td>
     <td class="el-table__cell"><div class="cell">${c.prompt}</div></td><td class="el-table__cell"><div class="cell">${c.a.n}</div></td><td class="el-table__cell"><div class="cell">${c.a.n?plain(c.a.spend):'-'}</div></td>
     <td class="el-table__cell"><div class="cell">${plain(c.a.cpp)}</div></td><td class="el-table__cell"><div class="cell">${c.a.n?pct(c.a.ctr):'-'}</div></td>
     <td class="el-table__cell"><div class="cell">${rc==null?'-':`<span style="color:${rc>0?'#dc2626':'#059669'}">购买成本 ${rc>0?'+':''}${(rc*100).toFixed(0)}%</span>`}</div></td>
     <td class="el-table__cell"><div class="cell" style="white-space:normal">${c.sugg.map(s=>`<div class="demo-sg"><span class="el-tag el-tag--primary el-tag--mini el-tag--plain">${s.t}</span> ${esc(s.x)}</div>`).join('')}${v.note?`<div class="demo-sg" style="color:#94a3b8">备注：${esc(v.note)}</div>`:''}</div></td>
     <td class="el-table__cell"><div class="cell"><span class="el-tag el-tag--${ST[v.status]} el-tag--mini el-tag--light">${v.status}</span></div></td>
     <td class="el-table__cell"><div class="cell"><button type="button" class="el-button el-button--text el-button--mini" data-ev="${c.key}"><span>查看依据</span></button><button type="button" class="el-button el-button--text el-button--mini" data-op="${c.key}"><span>处理</span></button></div></td></tr>`;}).join('');
  $$('[data-ev]',promptRoot).forEach(b=>b.onclick=()=>openEvidence(b.dataset.ev));
  $$('[data-op]',promptRoot).forEach(b=>b.onclick=()=>openHandle(b.dataset.op));
}
function openEvidence(key){
  const c=catStats().find(x=>x.key===key); const L=c.L.slice().sort((a,b)=>(a.cpp??1e9)-(b.cpp??1e9));
  const by=fn=>{const g={}; c.L.forEach(r=>{const k=fn(r);(g[k]=g[k]||[]).push(r);}); return Object.entries(g).map(([k,v])=>Object.assign({k},agg(v))).sort((a,b)=>(a.cpp??1e9)-(b.cpp??1e9));};
  const gt=(name,fn)=>`<div class="demo-sec">按${name}</div>`+miniTable([name,'素材数','消耗($)','购买次数','购买成本($)','CTR'],by(fn).map(x=>[x.k+(x.n<RULE.minGroup?' <span class="el-tag el-tag--info el-tag--mini el-tag--light">样本少</span>':''),x.n,fmt(x.spend),int(x.purchase),fmt(x.cpp),pct(x.ctr)]));
  const w=drawer(`${c.name} · 建议依据`,`
   <div class="demo-stat4">${[['素材数',c.a.n],['消耗($)',fmt(c.a.spend)],['购买成本($)',fmt(c.a.cpp)],['CTR',pct(c.a.ctr)]].map(k=>`<div><span>${k[0]}</span><b>${k[1]}</b></div>`).join('')}</div>
   <div class="demo-sec">诊断结果分布</div><div>${DIAGS.filter(d=>c.dc[d]).map(d=>`<span class="el-tag el-tag--${DIAG_TAG[d]} el-tag--small el-tag--light" style="margin:0 6px 6px 0">${d} ${c.dc[d]}</span>`).join('')||'<span style="color:#94a3b8">无</span>'}</div>
   ${c.L.length?gt('时长段',r=>r.durBucket)+gt('尺寸',r=>r.size)+gt('语言',r=>r.lang):''}
   <div class="demo-sec">该类素材明细<small>按购买成本从低到高，点击查看单条素材详情</small></div>${miniTable(['素材','创建人','消耗($)','购买成本($)','诊断结果'],L.map(r=>[`<a class="el-link el-link--primary" data-md="${r.id}">${esc(r.name)}</a>`,esc(r.creator),fmt(r.spend),fmt(r.cpp),`<span class="el-tag el-tag--${DIAG_TAG[r.diag]} el-tag--mini el-tag--light">${r.diag}</span>`]))}
   <div class="demo-tip" style="margin-top:14px">口径：购买成本 = 组内消耗合计 ÷ 购买次数合计；CTR = 点击合计 ÷ 展示合计，不取单条素材比率的平均。数据只说明相关，采纳建议后需用小批量对照验证。</div>`,820);
  $$('[data-md]',w).forEach(a=>a.onclick=()=>openDetail(+a.dataset.md));
}
function openHandle(key){
  const c=CATS.find(x=>x.key===key); const v=SUGG[key]||{status:'待评估',note:''};
  const w=dialog(`处理建议 · ${c.name}`,`<form class="el-form"><div class="el-form-item el-form-item--small"><label class="el-form-item__label" style="width:80px">处理结果</label><div class="el-form-item__content" style="margin-left:80px"><div class="el-radio-group">${['已采纳','不采纳','待评估'].map(s=>`<label class="el-radio-button el-radio-button--small ${v.status===s?'is-active':''}" data-s="${s}"><span class="el-radio-button__inner">${s}</span></label>`).join('')}</div></div></div>
   <div class="el-form-item el-form-item--small"><label class="el-form-item__label" style="width:80px">备注</label><div class="el-form-item__content" style="margin-left:80px"><div class="el-textarea"><textarea class="el-textarea__inner" rows="3" id="hnote" placeholder="如：已与素材平台开发确认，下周调整目标时长">${esc(v.note)}</textarea></div></div></div></form>`,
   `<button type="button" class="el-button el-button--default el-button--small" id="hc"><span>取消</span></button><button type="button" class="el-button el-button--primary el-button--small" id="hs"><span>保存</span></button>`,520);
  let st=v.status; $$('[data-s]',w).forEach(l=>l.onclick=()=>{st=l.dataset.s; $$('[data-s]',w).forEach(x=>x.classList.toggle('is-active',x===l));});
  $('#hc',w).onclick=closeDialog; $('#hs',w).onclick=()=>{SUGG[key]={status:st,note:$('#hnote',w).value}; SS('sugg',SUGG); closeDialog(); message('已保存：'+st); renderPrompt();};
}
function exportSugg(){
  const rows=[['素材分类','对应提示词','素材数','消耗($)','购买成本($)','CTR','优化建议','状态','备注']];
  catStats().forEach(c=>{const v=SUGG[c.key]||{status:'待评估',note:''}; rows.push([c.name,c.prompt,c.a.n,c.a.spend.toFixed(2),c.a.cpp?c.a.cpp.toFixed(2):'',c.a.ctr?(c.a.ctr*100).toFixed(2)+'%':'',c.sugg.map(s=>s.t+'：'+s.x).join('\n'),v.status,v.note]);});
  const csv='\ufeff'+rows.map(r=>r.map(x=>'"'+String(x).replace(/"/g,'""')+'"').join(',')).join('\n');
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'})); a.download='提示词优化建议.csv'; a.click(); message('已导出');
}

// ---------------- 路由 ----------------
function go(p){ PAGE=p; location.hash=p==='prompt'?'prompt':''; render(); }
function render(){ closePop(); markMenu();
  if(PAGE==='prompt'){ if(!promptRoot) initPrompt(); insightRoot.style.display='none'; promptRoot.style.display=''; renderPrompt(); }
  else { if(promptRoot) promptRoot.style.display='none'; insightRoot.style.display=''; if(!tblInit) initInsight(); renderTable(); }
  window.scrollTo(0,0); const am=$('.app-main'); if(am) am.scrollTop=0;
}
window.addEventListener('hashchange',()=>{const p=location.hash.slice(1)==='prompt'?'prompt':'insight'; if(p!==PAGE){PAGE=p;render();}});
render();
})();
