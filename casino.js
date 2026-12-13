/* ===================================================================
   🎰 THE CASINO — Lucky Mirage Casino tools (slots, roulette, coin cashier, prize counter)

   Loaded AFTER app.js (index.html). app.js reaches in through ONE guarded hook, renderMap():
       typeof casinoMapHook === "function" → casinoMapHook(map)   a floating panel (or a 🎰 launcher button)
   shown only on a map whose name contains "casino" (the Desert's "Lucky Mirage Casino - Floor").

   COINS are a second currency kept on the player's own Trainer: `trainer.casinoCoins` (and `casinoWon`, the
   once-per-player prizes already claimed). Money buys coins at the cashier; coins are NOT convertible back to
   money (like the games) — they only buy prizes. Poker and blackjack are played at the table; the GM's
   "table" box moves coins in and out of a Trainer's stack.

   FAIRNESS. Slots pay ~96% over the long run (exact odds in CASINO_SLOT_RTP's header comment); European roulette
   (single zero) pays 97.3%. A spin's coins are settled the instant you press Spin (stake out, winnings in) and
   only THEN animated, so closing the tab mid-spin can never save a loss or lose a win.
=================================================================== */

/* ---------- the house rules, as data (edit freely) ---------- */
const CASINO_RATE = 20;                       // $ per coin (the games: $1000 buys 50 coins)
const CASINO_COIN_PACKS = [50, 100, 250, 500];
const CASINO_ROULETTE_MAX = 500;              // coins a player may have on the cloth at once
/* Slot reel: 17 stops, one strip for all three reels. Counts: 7×1  ⚡×2  🔔×3  🔄×3  🔴×4  🍒×4. */
const CASINO_STRIP = ["7","V","C","B","P","R","V","C","B","V","R","C","P","B","V","C","R"];
const CASINO_SYM = { "7":"7️⃣", P:"⚡", B:"🔔", R:"🔄", V:"🔴", C:"🍒" };
/* per LINE: three of a kind. Cherry pays on the first reel(s). 🔄 Replay = a free spin at the same bet.
   Exact return per line: 7 300 · ⚡ 100 · 🔔 18 · 🔴 3 · 🍒 5 (🍒🍒 = 4, 🍒 = 2) ⇒ ≈ 96% of every coin staked. */
const CASINO_SLOT_PAY = { "7":300, P:100, B:18, V:3 };
const CASINO_CHERRY = [0, 2, 4, 5];           // by how many cherries start the line
/* the stake IS the number of lines (so every coin returns the same ~96%): 1 coin = the middle row · 3 = all three rows · 5 = rows + both diagonals */
const CASINO_LINES = [ [[0,1],[1,1],[2,1]], [[0,0],[1,0],[2,0]], [[0,2],[1,2],[2,2]], [[0,0],[1,1],[2,2]], [[0,2],[1,1],[2,0]] ];
const CASINO_LINES_FOR_BET = { 1:[0], 3:[0,1,2], 5:[0,1,2,3,4] };

/* The prize counter. `once` = one per player, ever (the story prizes). Coins ≈ shelf price ÷ $20 ×1.3 — the
   games mark prizes up, and the dearest ones are meant to be a real goal. */
const CASINO_PRIZES = [
  { tier:"Small change", items:[
    { name:"Full Restore", coins:90 }, { name:"Revive", coins:25 }, { name:"Hyper Potion", coins:40 },
    { name:"Leftovers", coins:60 }, { name:"Ultra Ball", coins:50, qty:5 }, { name:"Honey", coins:15, qty:3 } ]},
  { tier:"Held items", items:[
    { name:"Choice Band", coins:200 }, { name:"Choice Specs", coins:200 }, { name:"Choice Scarf", coins:200 },
    { name:"Expert Belt", coins:230 }, { name:"Life Orb", coins:250 }, { name:"Focus Sash", coins:300 },
    { name:"Shell Bell", coins:340 } ]},
  { tier:"TMs", items:[
    { name:"TM Thunderbolt", coins:250 }, { name:"TM Flamethrower", coins:250 }, { name:"TM Ice Beam", coins:250 },
    { name:"TM Psychic", coins:250 }, { name:"TM Shadow Ball", coins:250 }, { name:"TM Focus Blast", coins:250 } ]},
  { tier:"Big prizes", items:[
    { name:"Rare Candy", coins:400 }, { name:"Heart Booster", coins:600 },
    { name:"Voucher: Porygon (GM hands it over)", coins:1200, once:true, desc:"Redeem with the GM for a Porygon. Evolve it later." },
    { name:"Voucher: Smeargle (GM hands it over)", coins:1500, once:true, desc:"Redeem with the GM for a Smeargle." },
    { name:"Voucher: Ditto (GM hands it over)", coins:1500, once:true, desc:"Redeem with the GM for a Ditto." } ]},
  { tier:"Top shelf", items:[
    { name:"Voucher: Mega Stone of your choice", coins:3000, once:true,
      desc:"Redeem with the GM: any Mega Stone from the desert list that you don't already own." },
    { name:"The Candy Hammer", coins:5000, once:true,
      desc:"A Fine Warhammer that deals \"Candy Type\" damage. A joke prize. The GM decides what that means." } ]},
];

/* ---------- state (this screen only) ---------- */
let casinoOpen = false, casinoTab = "slots", casinoBuyerId = null, casinoBet = 5, casinoChip = 5;
let casinoSpinning = false, casinoFree = 0, casinoGrid = null, casinoWinCells = [], casinoNote = "";
let casinoBets = {}, casinoWheel = null, casinoHistory = [], casinoSession = 0;
let casinoNode = null, casinoPos = null;
const casinoTimers = {};

/* ---------- helpers ---------- */
function casinoRand(n){                        // unbiased 0..n-1
  const a = new Uint32Array(1), lim = Math.floor(0x100000000 / n) * n;
  do { crypto.getRandomValues(a); } while(a[0] >= lim);
  return a[0] % n;
}
/* 🧪 GM TEST MODE (2026-12-13): a throwaway sandbox trainer that lives only in THIS tab's memory — not in cloud.byId, never
   saved, never synced, so the GM can play every tab with fake money and no player sees or is touched by it. Only the GM
   gets the toggle; reloading the page throws the sandbox away. */
let casinoTest = false, casinoTestRow = null;
function casinoTestSheet(){
  if(!casinoTestRow){
    const tr = newTrainer(); tr.name = "🧪 Test trainer"; tr.money = 200000;
    casinoTestRow = { id:"__casino_test", owner_name:"test", data:{ name:"🧪 Test trainer", trainer:tr } };
  }
  return casinoTestRow;
}
const casinoIsTest = row => !!row && row.id === "__casino_test";
function casinoBuyer(){
  if(casinoTest && cloud.isGM) return casinoTestSheet();
  const rows = shopBuyerRows();
  return rows.find(r=>r.id===casinoBuyerId) || rows.find(r=>ownsRow(r)) || rows[0] || null;
}
function casinoCoinsOf(t){ const n = Math.floor(Number(t && t.casinoCoins)); return n > 0 ? n : 0; }
function casinoSaveSoon(row){
  if(casinoIsTest(row)) return;                 // the sandbox is never written anywhere
  clearTimeout(casinoTimers[row.id]);
  casinoTimers[row.id] = setTimeout(()=>{ cloudUpsert(row).then(ok=>{ if(!ok) toast("⚠ Sync issue — it'll reconcile on the next change"); }); }, 450);
}
function casinoAdd(row, delta){
  const t = row.data.trainer;
  t.casinoCoins = Math.max(0, casinoCoinsOf(t) + Math.round(delta));
  casinoSaveSoon(row);
}
function casinoCanAct(row){ return !!row && (cloud.isGM || isMapHpViewer() || ownsRow(row)); }

/* ---------- slots ---------- */
function casinoCell(stop, r){ return CASINO_STRIP[(stop + r + CASINO_STRIP.length) % CASINO_STRIP.length]; }
/* score one line: returns {win, replay} */
function casinoScoreLine(a, b, c){
  if(a === b && b === c){
    if(a === "R") return { win:0, replay:true };
    if(a === "C") return { win:CASINO_CHERRY[3], replay:false };
    return { win:CASINO_SLOT_PAY[a] || 0, replay:false };
  }
  if(a === "C") return { win: b === "C" ? CASINO_CHERRY[2] : CASINO_CHERRY[1], replay:false };
  return { win:0, replay:false };
}
function casinoSpinResolve(bet){
  const stops = [0,1,2].map(()=>casinoRand(CASINO_STRIP.length));
  const grid = stops.map(s=>[0,1,2].map(r=>casinoCell(s, r)));      // grid[reel][row]
  let win = 0, replay = false; const cells = [];
  CASINO_LINES_FOR_BET[bet].forEach(i=>{
    const L = CASINO_LINES[i];
    const res = casinoScoreLine(...L.map(([c,r])=>grid[c][r]));
    if(res.win || res.replay){ win += res.win; replay = replay || res.replay; L.forEach(p=>cells.push(p.join(","))); }
  });
  return { grid, win, replay, cells };
}
function casinoSlotsTab(row){
  const t = row.data.trainer, coins = casinoCoinsOf(t);
  const wrap = el("div",{class:"csn-body"});
  const reels = el("div",{class:"csn-reels"});
  const drawGrid = (grid, cells)=>{
    reels.replaceChildren();
    for(let r=0;r<3;r++) for(let c=0;c<3;c++){
      const hit = cells && cells.includes(c+","+r);
      reels.append(el("div",{class:"csn-cell"+(hit?" hit":""),"data-c":c,"data-r":r}, CASINO_SYM[grid[c][r]]));
    }
  };
  drawGrid(casinoGrid || [["7","7","7"],["P","P","P"],["C","C","C"]].map(x=>x), casinoWinCells);
  wrap.append(reels);
  wrap.append(el("div",{class:"csn-note",id:"csnNote"}, casinoNote || (casinoFree ? `🔄 Free spin x${casinoFree}!` : "Match three on a line.")));
  const bets = el("div",{class:"csn-row"}, el("span",{class:"small muted"},"Bet:"));
  [1,3,5].forEach(b=>bets.append(el("button",{class:"csn-chip"+(casinoBet===b?" on":""),disabled:casinoSpinning,
    title: b===1?"middle row":b===3?"all three rows":"rows + both diagonals",
    onclick:()=>{ casinoBet=b; casinoRender(); }}, b+" 🪙")));
  const go = el("button",{class:"btn csn-spin",disabled:casinoSpinning || !casinoCanAct(row) || (!casinoFree && coins < casinoBet),
    onclick:()=>casinoSpin(row)}, casinoFree ? "🔄 Free spin" : "🎰 Spin");
  bets.append(el("span",{style:"flex:1"}), go);
  wrap.append(bets);
  const tbl = el("details",{class:"csn-pay"}, el("summary",{},"Payouts (per line)"),
    el("div",{class:"small"},
      `${CASINO_SYM["7"]}${CASINO_SYM["7"]}${CASINO_SYM["7"]} ${CASINO_SLOT_PAY["7"]} · ${CASINO_SYM.P.repeat(3)} ${CASINO_SLOT_PAY.P} · ` +
      `${CASINO_SYM.B.repeat(3)} ${CASINO_SLOT_PAY.B} · ${CASINO_SYM.V.repeat(3)} ${CASINO_SLOT_PAY.V} · ${CASINO_SYM.C.repeat(3)} ${CASINO_CHERRY[3]}`),
    el("div",{class:"small"}, `${CASINO_SYM.C}${CASINO_SYM.C} first two ${CASINO_CHERRY[2]} · ${CASINO_SYM.C} first reel ${CASINO_CHERRY[1]} · ${CASINO_SYM.R.repeat(3)} = a free spin`),
    el("div",{class:"small muted"},"1 coin plays the middle row, 3 coins play all three rows, 5 coins add both diagonals. Every line pays the full table."));
  wrap.append(tbl);
  return wrap;
}
function casinoSpin(row){
  if(casinoSpinning) return;
  const t = row.data.trainer, free = casinoFree > 0;
  if(!free && casinoCoinsOf(t) < casinoBet){ toast("Not enough coins — see the Cashier"); return; }
  const res = casinoSpinResolve(casinoBet);
  // settle FIRST (stake out, winnings in), animate after — closing the tab can't change the result
  const net = (free ? 0 : -casinoBet) + res.win;
  if(free) casinoFree--;
  if(res.replay) casinoFree++;
  casinoAdd(row, net); casinoSession += net;
  casinoSpinning = true; casinoWinCells = [];
  const reels = casinoNode && casinoNode.querySelector(".csn-reels");
  const cells = reels ? [...reels.children] : [];
  let tick = 0;
  const iv = setInterval(()=>{
    tick++;
    cells.forEach(cell=>{
      const c = +cell.dataset.c;
      if(tick < 6 + c*4) cell.textContent = CASINO_SYM[CASINO_STRIP[casinoRand(CASINO_STRIP.length)]];
      else cell.textContent = CASINO_SYM[res.grid[c][+cell.dataset.r]];
    });
    if(tick >= 6 + 2*4 + 1){
      clearInterval(iv);
      casinoSpinning = false; casinoGrid = res.grid; casinoWinCells = res.cells;
      casinoNote = res.win ? `🎉 Won ${res.win} coin${res.win===1?"":"s"}!` + (res.replay?" + a free spin":"") :
                   res.replay ? "🔄 Free spin!" : "No luck.";
      if(res.win >= 100) toast(`🎰 JACKPOT! ${row.data?.name||"Someone"} won ${res.win} coins!`);
      casinoRender();
    }
  }, 90);
}

/* ---------- roulette ---------- */
const CASINO_REDS = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
const casinoColorOf = n => n === 0 ? "green" : CASINO_REDS.has(n) ? "red" : "black";
function casinoBetWins(key, n){
  if(key.startsWith("n:")) return +key.slice(2) === n;
  if(n === 0) return false;
  switch(key){
    case "red": return CASINO_REDS.has(n);
    case "black": return !CASINO_REDS.has(n);
    case "odd": return n % 2 === 1;
    case "even": return n % 2 === 0;
    case "low": return n <= 18;
    case "high": return n >= 19;
    case "d1": return n <= 12; case "d2": return n >= 13 && n <= 24; case "d3": return n >= 25;
    case "c1": return n % 3 === 1; case "c2": return n % 3 === 2; case "c3": return n % 3 === 0;
  }
  return false;
}
const casinoBetPays = key => key.startsWith("n:") ? 35 : /^[dc][123]$/.test(key) ? 2 : 1;
const casinoOnCloth = () => Object.values(casinoBets).reduce((a,b)=>a+b, 0);
function casinoRoulette(row){
  const coins = casinoCoinsOf(row.data.trainer), onCloth = casinoOnCloth();
  const wrap = el("div",{class:"csn-body"});
  const wheel = el("div",{class:"csn-wheel "+(casinoWheel===null?"":casinoColorOf(casinoWheel)),id:"csnWheel"}, casinoWheel===null ? "—" : String(casinoWheel));
  const hist = el("div",{class:"csn-hist"}, casinoHistory.slice(0,12).map(n=>el("span",{class:"csn-h "+casinoColorOf(n)}, String(n))));
  wrap.append(el("div",{class:"csn-row"}, wheel, hist));
  wrap.append(el("div",{class:"csn-note",id:"csnNote"}, casinoNote || "Place chips, then spin. European wheel: one zero."));
  const chips = el("div",{class:"csn-row"}, el("span",{class:"small muted"},"Chip:"));
  [1,5,10,25,100].forEach(c=>chips.append(el("button",{class:"csn-chip"+(casinoChip===c?" on":""),onclick:()=>{ casinoChip=c; casinoRender(); }}, String(c))));
  wrap.append(chips);
  const put = key => ()=>{
    if(casinoSpinning) return;
    if(onCloth + casinoChip > coins){ toast("Not enough coins for that chip"); return; }
    if(onCloth + casinoChip > CASINO_ROULETTE_MAX){ toast(`Table limit: ${CASINO_ROULETTE_MAX} coins on the cloth`); return; }
    casinoBets[key] = (casinoBets[key]||0) + casinoChip; casinoRender();
  };
  const chipOn = key => casinoBets[key] ? el("i",{class:"csn-stack"}, String(casinoBets[key])) : null;
  const num = n => el("button",{class:"csn-n "+casinoColorOf(n),onclick:put("n:"+n)}, String(n), chipOn("n:"+n));
  const grid = el("div",{class:"csn-grid"});
  grid.append(el("button",{class:"csn-n green csn-zero",onclick:put("n:0")}, "0", chipOn("n:0")));
  for(let r=3;r>=1;r--) for(let c=0;c<12;c++) grid.append(num(c*3 + r));
  wrap.append(grid);
  const out = el("div",{class:"csn-out"});
  [["d1","1st 12"],["d2","2nd 12"],["d3","3rd 12"],["c1","Col 1"],["c2","Col 2"],["c3","Col 3"],
   ["low","1–18"],["even","Even"],["red","Red"],["black","Black"],["odd","Odd"],["high","19–36"]]
    .forEach(([k,l])=>out.append(el("button",{class:"csn-o "+(k==="red"?"red":k==="black"?"black":""),onclick:put(k)}, l, chipOn(k))));
  wrap.append(out);
  const spin = el("button",{class:"btn csn-spin",disabled:casinoSpinning || !onCloth || !casinoCanAct(row),onclick:()=>casinoRouletteSpin(row)},
    `🎡 Spin (${onCloth} on the cloth)`);
  wrap.append(el("div",{class:"csn-row"},
    el("button",{class:"btn ghost",disabled:casinoSpinning || !onCloth,onclick:()=>{ casinoBets={}; casinoRender(); }},"Clear"),
    el("span",{style:"flex:1"}), spin));
  wrap.append(el("div",{class:"small muted"},"Straight number pays 35:1 · dozens and columns 2:1 · red/black, odd/even, low/high 1:1. Zero beats every outside bet."));
  return wrap;
}
function casinoRouletteSpin(row){
  if(casinoSpinning) return;
  const stake = casinoOnCloth();
  if(!stake || casinoCoinsOf(row.data.trainer) < stake){ toast("Not enough coins"); return; }
  const n = casinoRand(37);
  let back = 0;
  Object.entries(casinoBets).forEach(([k,v])=>{ if(casinoBetWins(k, n)) back += v * (casinoBetPays(k) + 1); });
  const net = back - stake;
  casinoAdd(row, net); casinoSession += net;       // settled now, animated after
  casinoSpinning = true;
  const w = casinoNode && casinoNode.querySelector("#csnWheel");
  let tick = 0;
  const iv = setInterval(()=>{
    tick++;
    const s = casinoRand(37);
    if(w){ w.textContent = String(s); w.className = "csn-wheel " + casinoColorOf(s); }
    if(tick >= 16){
      clearInterval(iv);
      casinoSpinning = false; casinoWheel = n; casinoHistory.unshift(n); casinoHistory.length = Math.min(casinoHistory.length, 20);
      casinoNote = net > 0 ? `🎉 ${n} ${casinoColorOf(n)} — you win ${net} coin${net===1?"":"s"}!` :
                   net === 0 ? `${n} ${casinoColorOf(n)} — you break even.` : `${n} ${casinoColorOf(n)} — the house takes ${-net}.`;
      if(back >= 1000) toast(`🎡 ${row.data?.name||"Someone"} just won ${back} coins at roulette!`);
      casinoBets = {};
      casinoRender();
    }
  }, 80 + tick*4);
}

/* ---------- cashier ---------- */
function casinoCashier(row){
  const t = row.data.trainer, wrap = el("div",{class:"csn-body"});
  wrap.append(el("div",{class:"small"}, `Coins cost ${fmtMoney(CASINO_RATE)} each. They don't convert back to money; spend them at the prize counter.`));
  const buy = n => {
    const cost = n * CASINO_RATE;
    if(moneyOf(t) < cost){ toast(`Not enough money — ${fmtMoney(cost)} needed`); return; }
    moneyChange(t, -cost, `Casino: ${n} coins`, {kind:"shop"});
    casinoAdd(row, n); toast(`🪙 Bought ${n} coins for ${fmtMoney(cost)}`); casinoRender();
  };
  const packs = el("div",{class:"csn-row",style:"flex-wrap:wrap"});
  CASINO_COIN_PACKS.forEach(n=>packs.append(el("button",{class:"btn-secondary",disabled:!casinoCanAct(row),onclick:()=>buy(n)}, `${n} 🪙 · ${fmtMoney(n*CASINO_RATE)}`)));
  wrap.append(packs);
  const inp = el("input",{type:"number",min:1,value:10,style:"width:80px"});
  wrap.append(el("div",{class:"csn-row"}, inp, el("button",{class:"btn-secondary",disabled:!casinoCanAct(row),
    onclick:()=>{ const n=Math.floor(+inp.value); if(n>0) buy(n); }},"Buy this many")));
  if(cloud.isGM){
    const box = el("div",{class:"csn-gm"}, el("div",{style:"font-weight:800;font-size:12px"},"GM table — poker, blackjack & rewards"));
    const amt = el("input",{type:"number",min:1,value:50,style:"width:80px"}), why = el("input",{type:"text",placeholder:"why (optional)",style:"flex:1;min-width:0"});
    const move = sign => { const n = Math.floor(+amt.value); if(!(n>0)) return; casinoAdd(row, sign*n);
      toast(`${sign>0?"➕":"➖"} ${n} coins ${sign>0?"to":"from"} ${row.data?.name||"trainer"}${why.value?` (${why.value})`:""}`); casinoRender(); };
    box.append(el("div",{class:"csn-row"}, amt, why),
      el("div",{class:"csn-row"}, el("button",{class:"btn-secondary",onclick:()=>move(1)},"＋ Pay out"),
        el("button",{class:"btn ghost",onclick:()=>move(-1)},"－ Take")));
    wrap.append(box);
  }
  return wrap;
}

/* ---------- prize counter ---------- */
function casinoPrizes(row){
  const t = row.data.trainer, coins = casinoCoinsOf(t), wrap = el("div",{class:"csn-body"});
  const won = Array.isArray(t.casinoWon) ? t.casinoWon : [];
  CASINO_PRIZES.forEach(tier=>{
    wrap.append(el("div",{class:"csn-tier"}, tier.tier));
    tier.items.forEach(p=>{
      const owned = (t.inventory||[]).find(it=>normItemName(it.name)===normItemName(p.name));
      const claimed = p.once && won.includes(p.name);
      const line = el("div",{class:"csn-prize"},
        el("div",{style:"flex:1;min-width:0"},
          el("div",{style:"font-weight:700;font-size:12px"}, (p.qty?`${p.qty}× `:"") + p.name + (owned?` · owns ${owned.qty||1}`:"")),
          p.desc ? el("div",{class:"small muted"}, p.desc) : null),
        el("button",{class:"btn-secondary csn-buy",disabled:claimed || coins < p.coins || !casinoCanAct(row),
          onclick:()=>casinoClaim(row, p)}, claimed ? "claimed" : `${p.coins} 🪙`));
      wrap.append(line);
    });
  });
  return wrap;
}
function casinoClaim(row, p){
  const t = row.data.trainer;
  if(casinoCoinsOf(t) < p.coins){ toast("Not enough coins"); return; }
  if(p.once){ t.casinoWon = Array.isArray(t.casinoWon) ? t.casinoWon : []; if(t.casinoWon.includes(p.name)){ toast("Already claimed"); return; } t.casinoWon.push(p.name); }
  const inv = Array.isArray(t.inventory) ? t.inventory : (t.inventory = []);
  const k = normItemName(p.name), ex = inv.find(it=>normItemName(it.name)===k), q = p.qty || 1;
  if(ex) ex.qty = (parseInt(ex.qty)||0) + q; else inv.push({ name:p.name, qty:q, notes:p.desc||"Casino prize" });
  casinoAdd(row, -p.coins);
  toast(`🎁 ${q>1?q+"× ":""}${p.name} — ${p.coins} coins`);
  casinoRender();
}

/* ---------- the panel ---------- */
function casinoRender(){
  if(!casinoNode) return;
  const box = casinoNode;
  const row = casinoBuyer(), rows = casinoIsTest(row) ? [row] : shopBuyerRows();
  if(row && !casinoIsTest(row)) casinoBuyerId = row.id;
  box.replaceChildren();
  const head = el("div",{class:"csn-head"}, el("span",{style:"font-weight:800;font-size:13px"},"🎰 Lucky Mirage Casino"), el("span",{style:"flex:1"}),
    cloud.isGM ? el("button",{class:"csn-x",title:casinoTest ? "leave test mode (back to the real sheets)" : "GM test mode: play with a throwaway trainer; nothing is saved, no player sees it",
      style:casinoTest ? "background:#2e7d32;color:#fff;border-radius:6px;padding:0 6px" : "padding:0 6px",
      onclick:()=>{ if(casinoSpinning) return; casinoTest = !casinoTest; casinoBets = {}; casinoNote = ""; casinoRender(); }}, casinoTest ? "🧪 test ON" : "🧪") : "",
    el("button",{class:"csn-x",title:"close",onclick:()=>{ casinoOpen=false; casinoMountRefresh(); }},"✕"));
  box.append(head); casinoDrag(head, box);
  if(casinoTest && cloud.isGM) box.append(el("div",{class:"small",style:"padding:4px 8px;background:#fff3cd;color:#664d03;font-weight:700"},
    "🧪 TEST MODE — a throwaway trainer. Nothing is saved or synced; players see nothing. Reload to reset."));
  if(!row){ box.append(el("div",{class:"csn-body small muted"},"No sheet to play with.")); return; }
  const who = el("div",{class:"csn-who"});
  if(rows.length > 1){
    const sel = el("select",{onchange:()=>{ casinoBuyerId = sel.value; casinoBets = {}; casinoRender(); }});
    rows.forEach(r=>sel.append(el("option",{value:r.id,selected:r.id===row.id}, r.data?.name || r.owner_name || "trainer")));
    who.append(sel);
  } else who.append(el("span",{style:"font-weight:700;font-size:12px;flex:1"}, row.data?.name || "You"));
  who.append(el("span",{class:"csn-coins",title:"coins"}, `${casinoCoinsOf(row.data.trainer)} 🪙`),
    el("span",{class:"csn-money",title:"money on hand"}, fmtMoney(moneyOf(row.data.trainer))));
  box.append(who);
  const tabs = el("div",{class:"csn-tabs"});
  [["slots","🎰 Slots"],["roulette","🎡 Roulette"],["cashier","🪙 Cashier"],["prizes","🎁 Prizes"]]
    .forEach(([k,l])=>tabs.append(el("button",{class:"csn-tab"+(casinoTab===k?" on":""),onclick:()=>{ if(casinoSpinning) return; casinoTab=k; casinoNote=""; casinoRender(); }}, l)));
  box.append(tabs);
  box.append(casinoTab==="slots" ? casinoSlotsTab(row) : casinoTab==="roulette" ? casinoRoulette(row)
    : casinoTab==="cashier" ? casinoCashier(row) : casinoPrizes(row));
  if(casinoSession) box.append(el("div",{class:"small muted csn-foot"}, `This visit: ${casinoSession>0?"+":""}${casinoSession} coins`));
}
function casinoDrag(handle, box){
  handle.addEventListener("pointerdown", ev=>{
    if(ev.target.closest("button,input,select")) return;
    ev.preventDefault();
    const r = box.getBoundingClientRect(), offX = ev.clientX - r.left, offY = ev.clientY - r.top;
    const baseX = r.left - (parseFloat(box.style.left)||0), baseY = r.top - (parseFloat(box.style.top)||0);
    try{ handle.setPointerCapture(ev.pointerId); }catch(e){}
    const move = e=>{ box.style.left = (Math.max(0, Math.min(innerWidth-80, e.clientX-offX)) - baseX)+"px";
                      box.style.top  = (Math.max(0, Math.min(innerHeight-36, e.clientY-offY)) - baseY)+"px"; };
    const up = ()=>{ handle.removeEventListener("pointermove",move); handle.removeEventListener("pointerup",up);
                     casinoPos = { left:parseInt(box.style.left)||0, top:parseInt(box.style.top)||0 }; };
    handle.addEventListener("pointermove",move); handle.addEventListener("pointerup",up);
  });
}
function casinoMountRefresh(){ if(typeof renderMap === "function" && currentTab === "map") renderMap(); }
function casinoStyle(){
  if(document.getElementById("csnStyle")) return;
  const s = document.createElement("style"); s.id = "csnStyle";
  s.textContent = `
.csn-float{position:fixed;z-index:61;width:340px;max-width:calc(100vw - 20px);max-height:82vh;overflow:auto;background:var(--panel,#1c1f26);color:var(--text,#eee);
  border:2px solid #c9a227;border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.5)}
.csn-head{display:flex;align-items:center;gap:6px;padding:7px 10px;cursor:move;background:linear-gradient(90deg,#5b1d6b,#8a2c3a);border-radius:10px 10px 0 0;color:#ffe9a8}
.csn-x{background:none;border:0;color:inherit;font-size:14px;cursor:pointer}
.csn-who{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--line,#333)}
.csn-who select{flex:1;min-width:0;font-size:12px;padding:4px 6px}
.csn-coins{font-weight:800;color:#ffd24a;white-space:nowrap}.csn-money{font-weight:800;color:var(--good,#5c5);white-space:nowrap}
.csn-tabs{display:flex;border-bottom:1px solid var(--line,#333)}
.csn-tab{flex:1;padding:6px 2px;font-size:11px;background:none;border:0;color:inherit;cursor:pointer;opacity:.7}
.csn-tab.on{opacity:1;border-bottom:2px solid #ffd24a;font-weight:800}
.csn-body{padding:10px;display:flex;flex-direction:column;gap:8px}
.csn-row{display:flex;align-items:center;gap:6px}
.csn-reels{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;background:#0d0d12;padding:8px;border-radius:10px;border:2px solid #c9a227}
.csn-cell{font-size:34px;text-align:center;background:#f7f1dc;border-radius:6px;padding:4px 0;color:#222}
.csn-cell.hit{outline:3px solid #ffd24a;background:#fff6c2}
.csn-note{text-align:center;font-weight:700;font-size:13px;min-height:18px}
.csn-chip{padding:4px 9px;border-radius:14px;border:1px solid #c9a227;background:none;color:inherit;cursor:pointer;font-size:12px}
.csn-chip.on{background:#c9a227;color:#222;font-weight:800}
.csn-spin{padding:7px 16px;font-weight:800}
.csn-pay summary{cursor:pointer;font-size:12px;opacity:.8}
.csn-wheel{width:64px;height:64px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:900;border:4px solid #c9a227;background:#222;color:#fff}
.csn-wheel.red{background:#b3262d}.csn-wheel.black{background:#111}.csn-wheel.green{background:#1f7a3a}
.csn-hist{display:flex;flex-wrap:wrap;gap:3px;flex:1}
.csn-h{font-size:10px;font-weight:800;border-radius:50%;width:20px;height:20px;display:flex;align-items:center;justify-content:center;color:#fff}
.csn-h.red,.csn-n.red,.csn-o.red{background:#b3262d}.csn-h.black,.csn-n.black,.csn-o.black{background:#111}.csn-h.green,.csn-n.green{background:#1f7a3a}
.csn-grid{display:grid;grid-template-columns:repeat(12,1fr);gap:2px;background:#0f5a2c;padding:4px;border-radius:8px}
.csn-n{position:relative;padding:5px 0;font-size:11px;font-weight:800;color:#fff;border:1px solid #ffffff55;border-radius:3px;cursor:pointer}
.csn-zero{grid-column:1/-1;order:-1;padding:4px 0}
.csn-out{display:grid;grid-template-columns:repeat(6,1fr);gap:3px}
.csn-o{position:relative;padding:6px 0;font-size:10px;font-weight:800;color:#fff;background:#0f5a2c;border:1px solid #ffffff55;border-radius:4px;cursor:pointer}
.csn-stack{position:absolute;right:-2px;top:-5px;background:#ffd24a;color:#222;font-style:normal;font-size:9px;font-weight:900;border-radius:9px;padding:0 4px;min-width:12px}
.csn-tier{font-weight:800;font-size:12px;color:#ffd24a;margin-top:4px}
.csn-prize{display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--line,#333);padding:4px 0}
.csn-buy{white-space:nowrap;padding:4px 8px}
.csn-gm{border:1px dashed #c9a227;border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px}
.csn-foot{padding:0 10px 8px}
.csn-launch{position:fixed;left:14px;bottom:70px;z-index:61;padding:8px 14px;border-radius:22px;border:2px solid #c9a227;background:linear-gradient(90deg,#5b1d6b,#8a2c3a);color:#ffe9a8;font-weight:800;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.4)}
`;
  document.head.append(s);
}

/* the hook renderMap() calls: the panel (or its launcher) on a Casino map, nothing anywhere else */
function casinoMapHook(map){
  if(mode !== "cloud" || !map || !/casino/i.test(map.name || "")) return null;
  casinoStyle();
  if(!casinoOpen){
    return el("button",{class:"csn-launch",onclick:()=>{ casinoOpen = true; casinoMountRefresh(); }}, "🎰 Casino");
  }
  if(!casinoNode){ casinoNode = el("div",{class:"csn-float"}); }
  casinoNode.style.left = (casinoPos ? casinoPos.left : 14) + "px";
  casinoNode.style.top = (casinoPos ? casinoPos.top : 108) + "px";
  if(!casinoSpinning) casinoRender();
  return casinoNode;
}
