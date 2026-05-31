/* GinIQ app — touch-first UI. Drag cards to spin rank/suit; tap top/bottom to step.
   All compute via window.GINIQ (engine.js). Nothing leaves the device. */
(function(){
const G=window.GINIQ;
const RANKS_ARR=['A','K','Q','J','T','9','8','7','6','5','4','3','2']; // display order high->low
const SUITS_ARR=[['s','♠',false],['h','♥',true],['d','♦',true],['c','♣',false]];

// ---- state ----
const S={
  h:[{r:1,s:1},{r:1,s:2}],            // default K♥ K♦
  board:[{r:-1,s:0},{r:-1,s:0},{r:-1,s:0},{r:-1,s:0},{r:-1,s:0}],
  pos:'CO', bbs:30, spot:'open',
  vstyle:'Balanced', vpos:'BTN'
};

function haptic(ms){try{navigator.vibrate&&navigator.vibrate(ms||8);}catch(e){}}

// ---- card rendering ----
function cardHTML(st, allowEmpty){
  if(st.r<0){
    return `<div class="ghost up">A</div><div class="reel"><div class="rank">—</div></div><div class="ghost dn">2</div>
            <div class="tapzone t" data-z="up"></div><div class="tapzone b" data-z="dn"></div>`;
  }
  const rank=RANKS_ARR[st.r], suit=SUITS_ARR[st.s];
  const up=RANKS_ARR[(st.r-1+13)%13], dn=RANKS_ARR[(st.r+1)%13];
  return `<div class="ghost up">${up}</div>
    <div class="corner tl">${rank}${suit[1]}</div>
    <div class="reel"><div class="rank">${rank}</div><div class="suit">${suit[1]}</div></div>
    <div class="corner br">${rank}${suit[1]}</div>
    <div class="ghost dn">${dn}</div>
    <div class="tapzone t" data-z="up"></div><div class="tapzone b" data-z="dn"></div>`;
}
function paintCard(el, st, allowEmpty){
  el.classList.toggle('empty', st.r<0);
  el.classList.toggle('red', st.r>=0 && SUITS_ARR[st.s][2]);
  el.innerHTML=cardHTML(st, allowEmpty);
}
function pop(el){const r=el.querySelector('.reel');if(r){r.classList.remove('pop');void r.offsetWidth;r.classList.add('pop');}}

// step rank (and suit cycles via horizontal drag / long-press handled below)
function stepRank(st, d, allowEmpty){
  if(allowEmpty){st.r+=d;if(st.r<-1)st.r=12;if(st.r>12)st.r=-1;}
  else st.r=(st.r+d+13)%13;
}
function stepSuit(st, d){if(st.r<0)return;st.s=(st.s+d+4)%4;}

// ---- attach touch/drag/scroll to a card element ----
function bindCard(el, st, allowEmpty, onChange){
  paintCard(el, st, allowEmpty);
  let startY=null, startX=null, acc=0, moved=false, lastStep=0;

  const apply=(rank_d, suit_d)=>{
    if(rank_d)stepRank(st, rank_d, allowEmpty);
    if(suit_d)stepSuit(st, suit_d);
    paintCard(el, st, allowEmpty); pop(el); haptic(7); onChange&&onChange();
  };

  // pointer drag: vertical = rank, horizontal = suit
  el.addEventListener('pointerdown',e=>{
    startY=e.clientY;startX=e.clientX;acc=0;moved=false;
    el.setPointerCapture&&el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove',e=>{
    if(startY===null)return;
    const dy=e.clientY-startY, dx=e.clientX-startX;
    if(Math.abs(dy)>6||Math.abs(dx)>6)moved=true;
    const STEP=26; // px per value
    if(Math.abs(dx)>Math.abs(dy)){
      // horizontal -> suit
      if(Math.abs(dx)>=STEP){const d=dx>0?1:-1;apply(0,d);startX=e.clientX;startY=e.clientY;}
    }else{
      // vertical -> rank (drag down = next/lower toward 2; up = higher toward A)
      if(Math.abs(dy)>=STEP){const d=dy>0?1:-1;apply(d,0);startY=e.clientY;startX=e.clientX;}
    }
  });
  const end=e=>{
    if(startY!==null && !moved){
      // tap: top half = up(stronger/A-ward), bottom half = down
      const rect=el.getBoundingClientRect();
      const z=(e.clientY-rect.top)<rect.height/2?-1:1;
      apply(z,0);
    }
    startY=startX=null;
  };
  el.addEventListener('pointerup',end);
  el.addEventListener('pointercancel',()=>{startY=startX=null;});
  // mouse wheel (desktop)
  el.addEventListener('wheel',e=>{e.preventDefault();apply(e.deltaY>0?1:-1,0);},{passive:false});
  // double-tap toggles suit quickly (handy on mobile)
  let lastTap=0;
  el.addEventListener('pointerup',e=>{
    const now=Date.now();
    if(now-lastTap<280 && !moved){apply(0,1);} // cycle suit on quick double tap
    lastTap=now;
  });
}

// ---- build segmented selectors ----
function buildSeg(containerId, options, current, onPick){
  const el=document.getElementById(containerId);
  el.innerHTML=options.map(o=>{
    const val=Array.isArray(o)?o[0]:o, label=Array.isArray(o)?o[1]:o;
    return `<button data-v="${val}" class="${val===current?'on':''}">${label}</button>`;
  }).join('');
  el.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    el.querySelectorAll('button').forEach(x=>x.classList.remove('on'));
    b.classList.add('on');haptic(6);onPick(b.dataset.v);
  });
}

// ---- init UI ----
function init(){
  bindCard(document.getElementById('h0'), S.h[0], false, ()=>{});
  bindCard(document.getElementById('h1'), S.h[1], false, ()=>{});

  const boardEl=document.getElementById('board');
  boardEl.innerHTML=['flop','flop','flop','turn','river'].map((_,i)=>`<div class="card" id="b${i}"></div>`).join('');
  for(let i=0;i<5;i++)bindCard(document.getElementById('b'+i), S.board[i], true, ()=>{});

  buildSeg('pos',['UTG','MP','LJ','HJ','CO','BTN','SB','BB'],S.pos,v=>S.pos=v);
  buildSeg('spot',[['open','First to act'],['facing_raise','Facing raise'],['facing_3bet','Facing 3-bet'],['facing_jam','Facing all-in']],S.spot,v=>S.spot=v);
  buildSeg('vstyle',['Tight','Balanced','Loose','Maniac'],S.vstyle,v=>S.vstyle=v);
  buildSeg('vpos',['UTG','MP','LJ','HJ','CO','BTN','SB','BB'],S.vpos,v=>S.vpos=v);

  const bbVal=document.getElementById('bb-val');
  const setBB=v=>{S.bbs=Math.max(2,Math.min(200,v));bbVal.textContent=S.bbs;haptic(6);};
  document.getElementById('bb-dn').onclick=()=>setBB(S.bbs-1);
  document.getElementById('bb-up').onclick=()=>setBB(S.bbs+1);
  // long-press +/- for fast change
  [['bb-dn',-1],['bb-up',1]].forEach(([id,d])=>{
    const btn=document.getElementById(id);let t=null;
    btn.addEventListener('pointerdown',()=>{t=setInterval(()=>setBB(S.bbs+d*5),180);});
    ['pointerup','pointerleave','pointercancel'].forEach(ev=>btn.addEventListener(ev,()=>{if(t){clearInterval(t);t=null;}}));
  });

  document.getElementById('analyze').onclick=analyze;
}

function toast(msg){
  const t=document.getElementById('toast');t.textContent=msg;t.classList.add('show');
  setTimeout(()=>t.classList.remove('show'),2600);
}

function cardStr(st){return st.r<0?null:RANKS_ARR[st.r]+SUITS_ARR[st.s][0];}
function ocHTML(cards){return cards.map(c=>{const red=c[1]==='h'||c[1]==='d';return `<span class="oc ${red?'red':''}">${c[0]}${G.SUIT_SYM[c[1]]}</span>`;}).join('');}
function bigCards(str){return G.parseCards(str).map(c=>{const red=c[1]==='h'||c[1]==='d';return `<span class="oc ${red?'red':''}" style="font-size:16px">${c[0]}${G.SUIT_SYM[c[1]]}</span>`;}).join(' ');}

function analyze(){
  const c0=cardStr(S.h[0]), c1=cardStr(S.h[1]);
  const board=S.board.map(cardStr).filter(Boolean);
  const all=[c0,c1,...board];
  const dup=all.find((c,i)=>all.indexOf(c)!==i);
  if(dup){toast('Duplicate card: '+dup[0]+G.SUIT_SYM[dup[1]]+' — each card must be unique.');haptic(40);return;}
  const btn=document.getElementById('analyze');btn.disabled=true;
  const out=document.getElementById('out');
  out.innerHTML=`<div class="placeholder"><span class="spinner"></span>Running ${board.length>=3?'range-vs-range':'preflop'} analysis…</div>`;
  const o={cards:c0+' '+c1,pos:S.pos,bbs:S.bbs,spot:S.spot,board:board.join(' '),vstyle:S.vstyle,vpos:S.vpos};
  setTimeout(()=>{
    let r;try{r=G.recommend(o);}catch(e){out.innerHTML=`<div class="placeholder">Error: ${e.message}</div>`;btn.disabled=false;return;}
    haptic(r.cls==='raise'?[10,40,10]:14);
    let html=`<div class="rec ${r.cls}"><div class="verb">${r.verb}</div><div class="why">${r.why}</div>`;
    // metrics
    const m=[];
    if(r.mode==='postflop'){
      m.push(['Equity vs range',G.pct(r.eq)]);
      m.push(['Your hand',r.ranking]);
      if(r.outs&&r.outs.n)m.push(['Outs',r.outs.n+' · '+G.pct(r.outs.hitPct)+' to hit']);
      m.push(['Villain range','top '+G.pct(r.vfrac)]);
    }else{
      m.push(['Hand strength','top '+G.pct(r.hp)]);
      m.push(['Chen score',r.sc+'/20']);
    }
    html+=`<div class="metrics">`+m.map(x=>`<div class="metric"><div class="k">${x[0]}</div><div class="v">${x[1]}</div></div>`).join('')+`</div>`;
    if(r.mode==='postflop'&&r.outs&&r.outs.cards.length)
      html+=`<div class="metric" style="margin-top:8px"><div class="k">Out cards</div><div class="outs-cards">${ocHTML(r.outs.cards)}</div></div>`;
    if(r.mode==='postflop'){
      html+=`<div class="barwrap"><i style="width:${Math.round(r.eq*100)}%"></i></div>`;
      if(r.n)html+=`<div class="conf">±${Math.round((r.conf[1]-r.conf[0])/2*100)}% (95% CI, ${r.n} sims) · vs ${S.vstyle} ${S.vpos}</div>`;
    }
    html+=`</div>`;
    // spot recap
    html+=`<div class="conf" style="margin-top:10px">${bigCards(c0+' '+c1)} · ${S.pos} · ${S.bbs} BB${board.length?' · '+bigCards(board.join(' ')):''}</div>`;
    out.innerHTML=html;
    btn.disabled=false;
  },40);
}

if(document.readyState!=='loading')init();else document.addEventListener('DOMContentLoaded',init);
})();
