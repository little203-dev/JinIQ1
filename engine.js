/* GinIQ engine — 100% local. Range-aware Monte Carlo equity, exact outs,
   GTO-based preflop range charts, and a calibrated recommendation.
   No network, no GTO solver claim: this is equity-vs-range + charts + heuristics. */

const RANKS="23456789TJQKA";
const RV={}; for(let i=0;i<RANKS.length;i++)RV[RANKS[i]]=i+2;
const SUITS="cdhs";
const SUIT_SYM={c:'♣',d:'♦',h:'♥',s:'♠'};

function deck(){const d=[];for(const r of RANKS)for(const s of SUITS)d.push(r+s);return d;}
function parseCards(s){return (s.match(/[2-9TJQKA][cdhs]/g)||[]);}
function combos(a,k){const r=[];(function go(s,acc){if(acc.length===k){r.push(acc.slice());return;}for(let i=s;i<a.length;i++){acc.push(a[i]);go(i+1,acc);acc.pop();}})(0,[]);return r;}

function score5(cs){
  const vals=cs.map(c=>RV[c[0]]).sort((a,b)=>b-a);
  const suits=cs.map(c=>c[1]);
  const flush=new Set(suits).size===1;
  const uniq=[...new Set(vals)].sort((a,b)=>b-a);
  let st=false,sh=0;
  for(let i=0;i<=uniq.length-5;i++){if(uniq[i]-uniq[i+4]===4){st=true;sh=uniq[i];break;}}
  if([14,5,4,3,2].every(v=>vals.includes(v))){st=true;sh=5;}
  const cnt={};vals.forEach(v=>cnt[v]=(cnt[v]||0)+1);
  const ent=Object.entries(cnt).map(([v,c])=>[+v,c]).sort((a,b)=>b[1]-a[1]||b[0]-a[0]);
  const counts=ent.map(e=>e[1]);const kick=ent.map(e=>e[0]);
  if(st&&flush)return[8,sh];
  if(counts[0]===4)return[7,kick[0],kick[1]];
  if(counts[0]===3&&counts[1]>=2)return[6,kick[0],kick[1]];
  if(flush)return[5,...vals];
  if(st)return[4,sh];
  if(counts[0]===3)return[3,...kick];
  if(counts[0]===2&&counts[1]===2)return[2,...kick];
  if(counts[0]===2)return[1,...kick];
  return[0,...vals];
}
function cmp(a,b){for(let i=0;i<Math.max(a.length,b.length);i++){const x=a[i]||0,y=b[i]||0;if(x!==y)return x-y;}return 0;}
function best7(cs){let b=null;for(const c of combos(cs,5)){const s=score5(c);if(!b||cmp(s,b)>0)b=s;}return b;}

const HAND_NAMES=['High card','One pair','Two pair','Three of a kind','Straight','Flush','Full house','Four of a kind','Straight flush'];
function rankName(v){return ({14:'Ace',13:'King',12:'Queen',11:'Jack',10:'Ten',9:'Nine',8:'Eight',7:'Seven',6:'Six',5:'Five',4:'Four',3:'Three',2:'Two'})[v]||v;}
function rankPlural(v){const n=rankName(v);return n==='Six'?'Sixes':n+'s';}

/* ---- preflop hand class & percentile (combo-weighted) ---- */
function preflopScore(cards){
  let r1=RV[cards[0][0]],r2=RV[cards[1][0]];if(r1<r2)[r1,r2]=[r2,r1];
  const suited=cards[0][1]===cards[1][1];const pair=r1===r2;
  let base=({14:10,13:8,12:7,11:6}[r1])||r1/2;let sc=base;
  if(pair)sc=Math.max(5,base*2);if(suited)sc+=2;
  const gap=r1-r2;
  if(!pair){if(gap===1)sc+=1;else if(gap===2)sc-=1;else if(gap===3)sc-=2;else if(gap>=4)sc-=4;}
  if(!pair&&r1<12&&gap<=1)sc+=1;
  return Math.round(sc*10)/10;
}
const _PCTL=(function(){
  const classes=[];
  for(let i=0;i<13;i++)for(let j=0;j<13;j++){
    const hi=RANKS[12-Math.min(i,j)], lo=RANKS[12-Math.max(i,j)];
    if(i<j) classes.push({score:preflopScore([hi+'s',lo+'s']), w:4, key:hi+lo+'s'});
    else if(i>j) classes.push({score:preflopScore([hi+'s',lo+'h']), w:12, key:hi+lo+'o'});
    else classes.push({score:preflopScore([hi+'s',hi+'h']), w:6, key:hi+hi});
  }
  classes.sort((a,b)=>b.score-a.score);
  const total=classes.reduce((s,c)=>s+c.w,0);
  let cum=0;const map={};
  for(const c of classes){cum+=c.w;map[c.key]=cum/total;}
  return {map};
})();
function handKey(c){
  let r1=RV[c[0][0]], r2=RV[c[1][0]];
  const hi=r1>=r2?c[0][0]:c[1][0], lo=r1>=r2?c[1][0]:c[0][0];
  if(c[0][0]===c[1][0])return c[0][0]+c[0][0];
  return hi+lo+(c[0][1]===c[1][1]?'s':'o');
}
function handPct(c){const k=handKey(c);return _PCTL.map[k]!==undefined?_PCTL.map[k]:Math.max(0.01,Math.min(1,1-(preflopScore(c)/20)));}

/* ---- villain range model: style × position -> fraction of hands played ---- */
const VPOS_OPEN={UTG:0.12,MP:0.16,LJ:0.18,HJ:0.22,CO:0.28,BTN:0.42,SB:0.36,BB:0.50};
const VSTYLE_MULT={Tight:0.7,Balanced:1.0,Loose:1.45,Maniac:1.9};
function villainRangeFrac(vpos,vstyle){
  let base=VPOS_OPEN[vpos]!==undefined?VPOS_OPEN[vpos]:0.25;
  base*=(VSTYLE_MULT[vstyle]!==undefined?VSTYLE_MULT[vstyle]:1.0);
  return Math.max(0.04,Math.min(0.95,base));
}

/* ---- equity vs a RANGE (range-aware Monte Carlo) ---- */
/* Returns {eq, lo, hi, n}: mean equity + ~95% confidence interval. */
function equityVsRange(hero,board,frac,iters){
  const known=new Set([...hero,...board]);
  const base=deck().filter(c=>!known.has(c));
  let sum=0,sumsq=0,counted=0,guard=0;
  const maxGuard=iters*60;
  while(counted<iters && guard<maxGuard){
    guard++;
    // sample villain hole cards
    let a=base[(Math.random()*base.length)|0], b=base[(Math.random()*base.length)|0];
    if(a===b)continue;
    if(handPct([a,b])>frac)continue; // reject hands outside villain's range
    const used=new Set([...known,a,b]);
    const rem=base.filter(c=>c!==a&&c!==b);
    // shuffle remaining for runout
    for(let i=rem.length-1;i>0;i--){const j=(Math.random()*(i+1))|0;[rem[i],rem[j]]=[rem[j],rem[i]];}
    const need=5-board.length;
    const full=board.concat(rem.slice(0,need));
    const hr=best7(hero.concat(full));
    const vr=best7([a,b].concat(full));
    const c=cmp(hr,vr);
    const v=c>0?1:(c===0?0.5:0);
    sum+=v;sumsq+=v*v;counted++;
  }
  if(counted===0){const e=equityRandom(hero,board,iters);return {eq:e,lo:e,hi:e,n:0};}
  const mean=sum/counted;
  const variance=Math.max(0,sumsq/counted-mean*mean);
  const se=Math.sqrt(variance/counted);
  return {eq:mean, lo:Math.max(0,mean-1.96*se), hi:Math.min(1,mean+1.96*se), n:counted};
}
function equityRandom(hero,board,iters){
  const known=new Set([...hero,...board]);
  const base=deck().filter(c=>!known.has(c));
  let win=0,tie=0;
  for(let it=0;it<iters;it++){
    const pool=base.slice();
    for(let i=pool.length-1;i>0;i--){const j=(Math.random()*(i+1))|0;[pool[i],pool[j]]=[pool[j],pool[i]];}
    const v=[pool[0],pool[1]];const need=5-board.length;
    const b=board.concat(pool.slice(2,2+need));
    const c=cmp(best7(hero.concat(b)),best7(v.concat(b)));
    if(c>0)win++;else if(c===0)tie++;
  }
  return (win+tie*0.5)/iters;
}

/* ---- EXACT outs: cards that bring hero to a STRONG made hand (two-pair+ or a
   completed straight/flush) — the meaningful "outs to a likely winner" players study.
   We exclude marginal high-card->weak-pair bumps so a straight/flush draw shows its
   true out count (e.g. open-ender = 8, flush draw = 9). ---- */
function exactOuts(hero,board){
  if(board.length<3||board.length>=5)return {n:0,cards:[],hitPct:0};
  const cur=best7(hero.concat(board));
  const curCat=cur[0];
  const used=new Set([...hero,...board]);
  const rest=deck().filter(c=>!used.has(c));
  const cards=[];
  for(const c of rest){
    const nr=best7(hero.concat(board.concat([c])));
    const cat=nr[0];
    // out = card that brings hero to a genuinely strong hand: two-pair+ (2), trips (3),
    // straight (4), flush (5) or better. Bare one-pair is NOT counted, so a straight/flush
    // draw reports its true outs (open-ender 8, flush 9) instead of every pairing card.
    if(cat>curCat && cat>=2)cards.push(c);
  }
  const unseen=rest.length;
  const toCome=5-board.length;
  let hit = toCome===2
    ? 1-((unseen-cards.length)/unseen)*((unseen-1-cards.length)/(unseen-1))
    : cards.length/unseen;
  return {n:cards.length, cards, hitPct:hit};
}

/* ---- made-hand + draw description ---- */
function handRankDesc(hero,board){
  if(board.length<3)return preflopHandDesc(hero);
  const s=best7(hero.concat(board));
  let made=HAND_NAMES[s[0]]||'High card';
  if(s[0]===1)made=`Pair of ${rankPlural(s[1])}`;
  else if(s[0]===0)made=`${rankName(s[1])}-high`;
  else if(s[0]===2)made=`Two pair, ${rankPlural(s[1])} & ${rankPlural(s[2])}`;
  else if(s[0]===3)made=`Trip ${rankPlural(s[1])}`;
  const draws=[];
  if(board.length<5){
    const cards=hero.concat(board);
    const bySuit={};cards.forEach(c=>bySuit[c[1]]=(bySuit[c[1]]||0)+1);
    if(Object.values(bySuit).some(n=>n===4)&&s[0]<5)draws.push('flush draw');
    const vals=[...new Set(cards.map(c=>RV[c[0]]))].sort((a,b)=>a-b);
    if(vals.includes(14))vals.unshift(1);
    let oesd=false,gut=false;
    for(let i=0;i<vals.length-3;i++){const w=vals.slice(i,i+4);if(w[3]-w[0]===3)oesd=true;else if(w[3]-w[0]===4)gut=true;}
    if(s[0]<4){if(oesd)draws.push('open-ended straight draw');else if(gut)draws.push('gutshot');}
  }
  return draws.length?`${made} + ${draws.join(' + ')}`:made;
}
function preflopHandDesc(cards){
  if(cards.length<2)return '—';
  let a=RV[cards[0][0]],b=RV[cards[1][0]];if(a<b)[a,b]=[b,a];
  const suited=cards[0][1]===cards[1][1];
  if(a===b)return `Pair of ${rankPlural(a)}`;
  return `${rankName(a)}-${rankName(b)} ${suited?'suited':'offsuit'}`;
}

/* ---- GTO-BASED PREFLOP RANGE CHARTS ----
   Standard ~100bb cash open / vs-open thresholds expressed as top-fraction of hands,
   by hero position. These are widely-taught reference ranges (not solver output for
   this exact node, but the charts players study). Used preflop only. */
const OPEN_CHART={UTG:0.16,MP:0.18,LJ:0.21,HJ:0.26,CO:0.31,BTN:0.45,SB:0.42,BB:0.55};
// vs a single raise: continue (call+3bet) fraction & the 3-bet (value/bluff) fraction
const VS_RAISE={
  UTG:{cont:0.09,threeb:0.045},MP:{cont:0.10,threeb:0.05},LJ:{cont:0.11,threeb:0.055},
  HJ:{cont:0.13,threeb:0.06},CO:{cont:0.15,threeb:0.07},BTN:{cont:0.20,threeb:0.09},
  SB:{cont:0.13,threeb:0.075},BB:{cont:0.30,threeb:0.08}
};
const NASH={8:0.42,10:0.36,12:0.30,15:0.24,20:0.17};
function closestNash(b){return Object.keys(NASH).map(Number).reduce((p,c)=>Math.abs(c-b)<Math.abs(p-b)?c:p);}

function pct(x){return Math.round(x*100)+'%';}

/* ---- THE RECOMMENDATION ---- */
/* spot in {open, facing_raise, facing_3bet, facing_jam} */
function recommend(o, iters){
  const hero=parseCards(o.cards), board=parseCards(o.board||'');
  const bbs=+o.bbs;
  const vfrac=villainRangeFrac(o.vpos||'CO', o.vstyle||'Balanced');
  iters=iters|| (board.length>=3?2600:1500);

  if(board.length>=3){
    // ---- POSTFLOP: equity vs villain range + exact outs ----
    const er=equityVsRange(hero,board,vfrac,iters);
    const eq=er.eq;
    const outs=exactOuts(hero,board);
    const ranking=handRankDesc(hero,board);
    let verb,cls,why;
    if(eq>=0.66){verb='BET / RAISE';cls='raise';
      why=`You're a clear favorite here — about ${pct(eq)} equity against ${styleDesc(o)}. Bet for value (≈55–70% pot): you want worse hands and draws to pay. Checking wastes a strong hand.`;}
    else if(eq>=0.50){verb='BET (thin) / CALL';cls='raise';
      why=`You're ahead of this range (${pct(eq)} equity) but not crushing it. A smaller value bet (≈33–50% pot) gets called by worse and protects against draws. Don't build a huge pot without a clearer edge.`;}
    else if(eq>=0.40){verb='CHECK / CALL';cls='call';
      why=`Marginal but playable — ${pct(eq)} equity vs ${styleDesc(o)}. Keep the pot small: check rather than bet, and call reasonable bets. ${outs.n?`You have ${outs.n} outs (${pct(outs.hitPct)} to improve), which adds value to continuing.`:''}`;}
    else if(eq>=0.28){verb='CHECK / FOLD to pressure';cls='call';
      why=`Behind but not dead (${pct(eq)} equity). Take a free card if you can. ${outs.n?`With ${outs.n} outs (${pct(outs.hitPct)} to hit) you can continue for a cheap price, but fold to a big bet.`:`Fold to real pressure — there's little to draw to.`}`;}
    else{verb='CHECK / FOLD';cls='fold';
      why=`Only ${pct(eq)} equity against this range — you're well behind with little to improve to. No value in betting and no price worth calling. Give it up unless you have a strong, specific bluff plan.`;}
    return {
      mode:'postflop', verb, cls, why, eq, conf:[er.lo,er.hi], n:er.n,
      ranking, outs, vfrac
    };
  }

  // ---- PREFLOP: chart-based + short-stack Nash ----
  const hp=handPct(hero);             // top-fraction of this hand (lower = stronger)
  const desc=preflopHandDesc(hero);
  const sc=preflopScore(hero);
  // short stack: push/fold via Nash
  if(bbs<=15 && (o.spot==='open'||o.spot==='facing_jam')){
    const thr=NASH[closestNash(bbs)];
    if(hp<=thr) return {mode:'preflop',verb:'SHOVE (all-in)',cls:'raise',
      why:`At ${bbs} BB this is a push/fold spot. ${desc} is in the top ${pct(hp)} of hands and the Nash jamming range at this depth is about the top ${pct(thr)} — so shoving is profitable and avoids tricky postflop play short-stacked.`,sc,hp};
    return {mode:'preflop',verb:'FOLD',cls:'fold',
      why:`At ${bbs} BB, ${desc} (top ${pct(hp)}) is outside the Nash jam range (~top ${pct(thr)}). Folding preserves chips for a stronger shove.`,sc,hp};
  }
  const pos=o.pos||'CO';
  if(o.spot==='open'){
    const thr=OPEN_CHART[pos]!==undefined?OPEN_CHART[pos]:0.25;
    if(hp<=thr) return {mode:'preflop',verb:'RAISE (open ≈2.2–2.5x)',cls:'raise',
      why:`${desc} is in the top ${pct(hp)} of hands — inside a standard ${pos} opening range (about the top ${pct(thr)}). Open-raise to take the betting lead and fold out the field.`,sc,hp};
    return {mode:'preflop',verb:'FOLD',cls:'fold',
      why:`${desc} (top ${pct(hp)}) is outside a disciplined ${pos} opening range (~top ${pct(thr)}). Folding here keeps your range strong; opening junk from this seat leaks chips.`,sc,hp};
  }
  if(o.spot==='facing_raise'){
    const ch=VS_RAISE[pos]||{cont:0.13,threeb:0.06};
    if(hp<=ch.threeb) return {mode:'preflop',verb:'3-BET',cls:'raise',
      why:`${desc} (top ${pct(hp)}) is strong enough to 3-bet for value from ${pos} — it's inside the ~top ${pct(ch.threeb)} you should re-raise. Build the pot now while you hold the best hand.`,sc,hp};
    if(hp<=ch.cont) return {mode:'preflop',verb:'CALL',cls:'call',
      why:`${desc} (top ${pct(hp)}) can profitably continue against a raise from ${pos} — within the ~top ${pct(ch.cont)} calling range. Not strong enough to 3-bet, but too good to fold.`,sc,hp};
    return {mode:'preflop',verb:'FOLD',cls:'fold',
      why:`${desc} (top ${pct(hp)}) is too weak to continue against a raise here. Calling means playing a dominated hand out of position; releasing it now is the disciplined play.`,sc,hp};
  }
  if(o.spot==='facing_3bet'){
    const ch=VS_RAISE[pos]||{cont:0.13,threeb:0.06};
    if(hp<=ch.threeb*0.55) return {mode:'preflop',verb:'4-BET / CALL',cls:'raise',
      why:`${desc} (top ${pct(hp)}) is premium — continue against a 3-bet, 4-betting your strongest hands for value and calling the rest. You're at the very top of your range.`,sc,hp};
    if(hp<=ch.threeb) return {mode:'preflop',verb:'CALL (carefully)',cls:'call',
      why:`${desc} (top ${pct(hp)}) is borderline against a 3-bet. You can call in position with a plan, but fold the weaker end out of position — facing a 3-bet demands a tighter continuing range.`,sc,hp};
    return {mode:'preflop',verb:'FOLD',cls:'fold',
      why:`${desc} (top ${pct(hp)}) should be folded to a 3-bet. Continuing bleeds chips against a range that has you dominated.`,sc,hp};
  }
  // facing_jam, deep
  const thr=NASH[closestNash(Math.min(20,bbs))];
  if(hp<=thr) return {mode:'preflop',verb:'CALL the jam',cls:'raise',
    why:`${desc} (top ${pct(hp)}) is strong enough to call an all-in here (calling range ~top ${pct(thr)}). You have the equity to take the flip/edge.`,sc,hp};
  return {mode:'preflop',verb:'FOLD',cls:'fold',
    why:`${desc} (top ${pct(hp)}) doesn't have the equity to call an all-in profitably (need ~top ${pct(thr)}). Fold and wait for a better spot.`,sc,hp};
}
function styleDesc(o){
  const s=(o.vstyle||'Balanced').toLowerCase();
  const p=o.vpos||'CO';
  return `a ${s} opponent in ${p} (range ≈ top ${pct(villainRangeFrac(o.vpos||'CO',o.vstyle||'Balanced'))})`;
}

// expose for app.js
window.GINIQ={recommend,parseCards,pct,SUIT_SYM,RANKS,SUITS,handRankDesc,preflopHandDesc};
