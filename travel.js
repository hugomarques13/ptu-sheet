/* ===================================================================
   🧭 TRAVEL DICE + AREA ENCOUNTER TABLES (travel.js, v1)

   Loaded AFTER app.js, data/desert-data.js and desert.js. How the table is run (the GM's own way):
     every N squares the party travels (the 🧭 Travel pacer) the GM rolls a die for the AREA they stand in —
        1            → 🎁 a PRIZE
        2 … (C-1)    → nothing, a quiet stretch
        C … (max-1)  → ⚔ a COMBAT (a wild group rolled from the area's table)
        max          → 💀 a HARD combat (one of the area's set-piece fights: Boss / Rogue Mega / Swarm —
                         the Bramblin storm, the Luxray pride… ; usually ONE per rough area, so a hard fight
                         that has already been built is skipped; none left = an ELITE wild pack)
     defaults d12, C = 9. Rougher area → lower C ("🔴 Rough" = 7+). Both are editable per area, and kept on THIS device.

   app.js reaches in only through guarded hooks:
     mapTravelAdvance      → travelCheck(map, tp)         rolls the die for the party's area; non-quiet rolls go to tp.pending
     mapTravelFireCheck    → travelResolve(map, tp)       auto-runs the pending rolls, or flags them for the GM
     openMapTravel         → travelPacerNodes(map, tp, redraw)
     Scene drawer / 🎲 Wild → travelTableBtn(map) / openAreaTable(map, cell)
   =================================================================== */

const TRAVEL = {
  key: "ptu_travel_dice",
  defaults: { die:12, combat:9 },
  dice: [6, 8, 10, 12, 20],
  presets: [["\u{1F7E2} Calm", 12, 11], ["\u{1F7E1} Normal", 12, 9], ["\u{1F534} Rough", 12, 7]],
  hardKinds: ["boss", "rogue", "swarm"],        // legends are story beats and Holy Corpse parts are earned: never a random ambush
  moneyPerLevel: [12, 30],                       // a money prize pays EACH player A × this, to the nearest $10
  prizeWeights: [["money",30], ["heal",18], ["berry",14], ["ball",14], ["xitem",8], ["held",7], ["vitamin",5], ["stone",2], ["tm",2]],
  prizeLabels: { money:"\u{1F4B0} Money", heal:"Healing items", berry:"Berries", ball:"Poké Balls", xitem:"X-Items",
                 held:"Held items", vitamin:"Vitamins", stone:"Evolution Stones", tm:"TMs" },
};
const TRAVEL_FAKE_MAIN = { region:"desert", images:[{ w:38400 }] };   // lets regionAreaHints answer "which tables cover this point?" for a fight's coordinates

/* ---------- per-area dice (local to this device) ---------- */
let travelDiceStore = null;
function travelDiceAll(){
  if(travelDiceStore) return travelDiceStore;
  try{ travelDiceStore = JSON.parse(localStorage.getItem(TRAVEL.key) || "{}"); }catch(e){ travelDiceStore = null; }
  if(!travelDiceStore || typeof travelDiceStore !== "object") travelDiceStore = {};
  return travelDiceStore;
}
function travelDiceSave(){ try{ localStorage.setItem(TRAVEL.key, JSON.stringify(travelDiceAll())); }catch(e){} }
function travelDiceClean(o){
  const die = TRAVEL.dice.includes(o && o.die | 0) ? (o.die | 0) : TRAVEL.defaults.die;
  const rawC = o && o.combat != null ? (o.combat | 0) : TRAVEL.defaults.combat;
  return { die, combat: Math.max(2, Math.min(die, rawC)) };
}
function travelDiceFor(area){
  const all = travelDiceAll();
  return travelDiceClean((area && all[area.id]) || all._default || TRAVEL.defaults);
}
function travelDiceSet(area, d){ travelDiceAll()[area.id] = travelDiceClean(d); travelDiceSave(); }
function travelDiceReset(area){ delete travelDiceAll()[area.id]; travelDiceSave(); }
const travelDiceCustom = area => !!travelDiceAll()[area.id];

function travelKindOf(roll, d){
  if(roll === 1) return "prize";
  if(roll === d.die) return "hard";
  if(roll >= d.combat) return "combat";
  return "none";
}
const TRAVEL_KIND_LABEL = { prize:"\u{1F381} Prize", combat:"⚔ Combat", hard:"\u{1F480} HARD combat", none:"quiet" };
function travelOddsText(d){
  const p = n => Math.round(n / d.die * 100) + "%";
  const rng = (a, b) => a === b ? String(a) : `${a}–${b}`;
  const out = [`1 → \u{1F381} prize (${p(1)})`];
  const qHi = Math.min(d.combat - 1, d.die - 1);
  if(qHi >= 2) out.push(`${rng(2, qHi)} → quiet (${p(qHi - 1)})`);
  if(d.combat <= d.die - 1) out.push(`${rng(d.combat, d.die - 1)} → ⚔ combat (${p(d.die - d.combat)})`);
  out.push(`${d.die} → \u{1F480} hard (${p(1)})`);
  return `d${d.die}:  ` + out.join("  ·  ");
}

/* ---------- which table is the party standing on ---------- */
function travelAreasAt(map, cell){
  const areas = ENC_AREAS.filter(inSiteRegion);
  let h = (cell && typeof regionAreaHints === "function") ? regionAreaHints(map, cell).filter(a => areas.includes(a)) : [];
  if(!h.length && areas.length === 1) h = [areas[0]];            // a region with one table (the Isles): that's it
  return h;
}
/* where to drop a fight: the first group of players, else the middle of the view */
function travelCenter(map){
  const g = (typeof partyGroups === "function") ? partyGroups(map) : [];
  return g.length ? { c:g[0].center, names:g[0].names } : { c:mapViewCenterCell(map, 1), names:[] };
}

/* ---------- hard encounters per area ---------- */
const travelHardCache = {};
function travelHardFor(area){
  if(!area || area.region !== "desert" || typeof DESERT_FIGHTS === "undefined" || typeof regionAreaHints !== "function") return [];
  if(travelHardCache[area.id]) return travelHardCache[area.id];
  return travelHardCache[area.id] = DESERT_FIGHTS.filter(f => TRAVEL.hardKinds.includes(f.kind) && f.map === "Desert Map" && f.at
    && regionAreaHints(TRAVEL_FAKE_MAIN, { x:f.at[0], y:f.at[1] }).includes(area));
}
/* "used" = an encounter built from that recipe is still in the library (from its ⚔ marker or from an earlier roll) */
const travelHardUsed = f => encList().some(e => e && e.desertFight === f.id);
function travelPickHard(area){
  const left = travelHardFor(area).filter(f => !travelHardUsed(f));
  return left.length ? encPickOne(left) : null;
}

/* ---------- actions: place a combat / hard combat / roll a prize ---------- */
function travelDoCombat(map, area, where){
  const enc = rollWildEncounter(area, { quiet:true });
  if(!enc) return null;
  const n = placeEncounterAround(map, enc, where.c, { dist:7, hidden:true });
  return `⚔ ${enc.name}: ${n} appeared near ${where.names.join(", ") || "the party"} (hidden)`;
}
function travelDoHard(map, area, where, forceFight){
  const st = partyStats();
  const f = forceFight || travelPickHard(area);
  if(f && st.A){
    const enc = desertBuildFight(f, st);
    const n = placeEncounterAround(map, enc, where.c, { dist:9, hidden:true });
    const K = DESERT_KINDS[f.kind] || DESERT_KINDS.boss;
    return `\u{1F480} HARD — ${K.icon} ${f.name}: ${n} appeared near ${where.names.join(", ") || "the party"} (hidden)`;
  }
  /* no set-piece left in this area (or no party to scale it against): an ELITE wild pack — a second rare for sure, two more commons */
  const elite = Object.assign({}, area, { name:area.name + " — ELITE", secondRareChance:1, size:[area.size[0] + 2, area.size[1] + 2] });
  const enc = rollWildEncounter(elite, { quiet:true });
  if(!enc) return null;
  const n = placeEncounterAround(map, enc, where.c, { dist:9, hidden:true });
  return `\u{1F480} HARD — ${enc.name}: ${n} appeared (${f ? "" : "no set-piece fight left here, so an elite wild pack"}) near ${where.names.join(", ") || "the party"} (hidden)`;
}
/* roll a prize: money (scaled to the party) or an item from the same lists the 🎒 Pickup roller uses */
function travelPrizeRoll(area){
  const A = Math.max(10, partyStats().A || 20);
  const total = TRAVEL.prizeWeights.reduce((n, w) => n + w[1], 0);
  let cats = null; try{ cats = pkCats(); }catch(e){}
  for(let tries = 0; tries < 12; tries++){
    let r = Math.random() * total, key = "money";
    for(const [k, w] of TRAVEL.prizeWeights){ if((r -= w) < 0){ key = k; break; } }
    if(key === "money"){
      const each = Math.max(10, Math.round(A * encRandInt(TRAVEL.moneyPerLevel[0], TRAVEL.moneyPerLevel[1]) / 10) * 10);
      return { kind:"money", each, label:`${fmtMoney(each)} for each player` };
    }
    const c = cats && cats.find(x => x.key === key);
    if(!c || !c.items || !c.items.length) continue;
    const it = encPickOne(c.items);
    const qty = key === "berry" ? encRandInt(1, 3) : key === "ball" ? encRandInt(2, 3) : key === "heal" ? encRandInt(1, 2) : 1;
    return { kind:"item", name:it.name, qty, cat:TRAVEL.prizeLabels[key], effect:it.effect || "", label:`${qty}× ${it.name}` };
  }
  const each = Math.max(10, Math.round(A * 20 / 10) * 10);
  return { kind:"money", each, label:`${fmtMoney(each)} for each player` };
}
function travelPrizeDialog(area, prize){
  prize = prize || travelPrizeRoll(area);
  let targets = []; try{ targets = itemSendTargets(null) || []; }catch(e){}
  const body = el("div",{});
  const commit = t => { try{ t.commit(); }catch(e){} if(mode !== "cloud") save(); };
  const draw = () => {
    body.innerHTML = "";
    body.append(el("div",{style:"font-size:20px;font-weight:800;margin-bottom:4px"}, (prize.kind === "money" ? "\u{1F4B0} " : "\u{1F381} ") + prize.label),
      el("div",{class:"small muted",style:"margin-bottom:10px"}, prize.kind === "money"
        ? `Found while travelling through ${area.name}. Scaled to the party (Lv ${partyStats().A || "?"}).`
        : `${prize.cat} · found while travelling through ${area.name}.${prize.effect ? "\n" + prize.effect : ""}`));
    if(!targets.length){ body.append(el("div",{class:"small",style:"color:var(--bad)"}, "No player sheets to hand it to — note it down by hand.")); }
    else if(prize.kind === "money"){
      const ticks = targets.map(t => { const cb = el("input",{type:"checkbox"}); cb.checked = !/\(you\)/.test(t.label); return { t, cb }; });
      body.append(el("div",{class:"small",style:"font-weight:700;margin-bottom:4px"}, "Pay to:"),
        ...ticks.map(x => el("label",{class:"inline",style:"gap:6px;cursor:pointer"}, x.cb, el("span",{class:"small"}, x.t.label))),
        el("div",{style:"margin-top:10px"}, el("button",{class:"btn-primary",onclick:() => {
          const who = ticks.filter(x => x.cb.checked);
          if(!who.length){ toast("Nobody is ticked"); return; }
          who.forEach(x => { moneyChange(x.t.char.trainer, prize.each, `Found while travelling — ${area.name}`, { kind:"payday" }); commit(x.t); });
          toast(`\u{1F4B0} Paid ${fmtMoney(prize.each)} to ${who.length} sheet${who.length === 1 ? "" : "s"} ✓`);
          closeModal();
        }}, `\u{1F4B0} Pay ${fmtMoney(prize.each)} each`)));
    } else {
      const sel = el("select");
      targets.forEach((t, i) => sel.append(el("option",{ value:i }, t.label)));
      body.append(el("label",{class:"field"}, el("span",{}, "Give to"), sel),
        el("div",{style:"margin-top:10px"}, el("button",{class:"btn-primary",onclick:() => {
          const t = targets[parseInt(sel.value) || 0];
          benchBagAdd(t.char.trainer, prize.name, prize.qty, `Found travelling — ${area.name}`);
          commit(t);
          toast(`\u{1F381} ${prize.qty}× ${prize.name} → ${t.char.name || "them"} ✓`);
          closeModal();
        }}, `\u{1F381} Give ${prize.label}`)));
    }
  };
  draw();
  modal({ title:"\u{1F381} Travel prize", bodyNode:body, footNodes:[
    el("button",{class:"btn-secondary",onclick:() => { prize = travelPrizeRoll(area); draw(); }}, "\u{1F3B2} Re-roll"),
    el("button",{class:"btn-secondary",onclick:closeModal}, "Close")] });
}

/* run one outcome ({kind, area}); returns a line for the toast, or "" when it opened a dialog / nothing happened */
function travelExecute(map, o){
  const area = ENC_AREAS.find(a => a.id === o.area);
  if(!area){ toast("That table no longer exists"); return ""; }
  const where = travelCenter(map);
  if(o.kind === "combat") return travelDoCombat(map, area, where) || "";
  if(o.kind === "hard")   return travelDoHard(map, area, where) || "";
  if(o.kind === "prize"){ travelPrizeDialog(area); return ""; }
  return "";
}

/* ---------- the pacer hooks ---------- */
const travelPending = tp => Array.isArray(tp.pending) ? tp.pending : (tp.pending = []);
const travelLog = tp => Array.isArray(tp.log) ? tp.log : (tp.log = []);
/* called by app.js once per whole step crossed; returns the outcome when something happened (and queues it) */
function travelCheck(map, tp){
  const c = partyCenterCell(map);
  const area = c ? (travelAreasAt(map, c)[0] || null) : null;
  if(!area){ toast("\u{1F9ED} Travel check — no table where the party stands"); return null; }
  const d = travelDiceFor(area);
  const roll = encRandInt(1, d.die), kind = travelKindOf(roll, d);
  const o = { id:uid(), at:Date.now(), roll, die:d.die, kind, area:area.id, areaName:area.name };
  travelLog(tp).unshift(o); tp.log = tp.log.slice(0, 12);
  if(kind === "none"){ toast(`\u{1F9ED} Travel check in ${area.name}: ${roll} on d${d.die} — quiet`); return null; }
  travelPending(tp).push(o);
  return o;
}
function travelResolve(map, tp){
  const list = travelPending(tp).slice();
  if(!list.length) return;
  const summary = list.map(o => `${o.roll} on d${o.die} → ${TRAVEL_KIND_LABEL[o.kind]}`).join(", ");
  if(!tp.auto){
    tp.ready = true; mapTravelSaveStore();
    toast(`\u{1F9ED} Travel check in ${list[0].areaName}: ${summary} — open the \u{1F9ED} pacer to run it`);
    setTimeout(() => { try{ renderMap(); }catch(e){} }, 0);
    return;
  }
  setTimeout(() => {
    tp.pending = [];
    // several checks crossed at once: the worst fight happens, every prize is still paid
    const fight = list.find(o => o.kind === "hard") || list.find(o => o.kind === "combat");
    let line = "";
    if(fight) line = travelExecute(map, fight);
    list.filter(o => o.kind === "prize").forEach(o => travelExecute(map, o));
    mapTravelSaveStore();
    toast(`\u{1F9ED}\u{1F3B2} ${summary}${line ? " — " + line : ""}`);
  }, 0);
}
/* roll a check by hand for an area right now (the dialog's "Roll a check") */
function travelRollNow(map, area){
  const d = travelDiceFor(area), roll = encRandInt(1, d.die), kind = travelKindOf(roll, d);
  const tp = mapTravelState(map);
  travelLog(tp).unshift({ id:uid(), at:Date.now(), roll, die:d.die, kind, area:area.id, areaName:area.name }); tp.log = tp.log.slice(0, 12);
  mapTravelSaveStore();
  if(kind === "none"){ toast(`\u{1F3B2} d${d.die} → ${roll}: a quiet stretch in ${area.name}`); return; }
  const line = travelExecute(map, { kind, area:area.id });
  toast(`\u{1F3B2} d${d.die} → ${roll}: ${TRAVEL_KIND_LABEL[kind]}${line ? " — " + line : ""}`);
}

/* ---------- UI ---------- */
function travelDiceControls(area, onChange){
  const d = travelDiceFor(area);
  const die = el("select",{ style:"width:72px" });
  TRAVEL.dice.forEach(n => die.append(el("option",{ value:n, selected:n === d.die }, "d" + n)));
  const comb = el("input",{ type:"number", min:2, max:d.die, value:d.combat, style:"width:60px" });
  const apply = () => { travelDiceSet(area, { die:parseInt(die.value) || 12, combat:parseInt(comb.value) || 9 }); onChange(); };
  die.onchange = apply; comb.onchange = apply;
  const row = el("div",{class:"inline",style:"gap:8px;flex-wrap:wrap;align-items:center;margin:4px 0"},
    el("span",{class:"small",style:"font-weight:700"}, "Dice"), die,
    el("span",{class:"small"}, "combat on ≥"), comb);
  TRAVEL.presets.forEach(([label, pd, pc]) => row.append(el("button",{
    class:"btn-secondary" + (d.die === pd && d.combat === pc ? " on" : ""), style:"padding:3px 9px",
    title:`d${pd}: combat on ${pc}+ (1 = prize, ${pd} = hard)`,
    onclick:() => { travelDiceSet(area, { die:pd, combat:pc }); onChange(); } }, label)));
  if(travelDiceCustom(area)) row.append(el("button",{ class:"linkbtn", title:"back to d12, combat on 9+", onclick:() => { travelDiceReset(area); onChange(); } }, "↺ default"));
  return el("div",{}, row, el("div",{class:"small muted"}, travelOddsText(d)));
}
function travelChips(names, area, rare, st){
  const rg = areaLevelRange(area, rare, st);
  const wrap = el("div",{style:"display:flex;flex-wrap:wrap;gap:4px;margin:3px 0 8px"});
  names.forEach(n => {
    const e = (typeof areaDexEntry === "function") ? areaDexEntry(n) : null;
    wrap.append(el("span",{ title: e ? "In the Pokédex" : "NOT in the Pokédex yet",
      style:"font-size:12px;padding:2px 7px;border-radius:10px;border:1px solid " + (e ? "var(--line)" : "var(--bad)") + (e ? "" : ";font-weight:700") },
      (e ? "" : "★ ") + n));
  });
  return wrap;
}
/* the whole table for one area */
function travelAreaNode(map, area, redraw){
  try{ dexScan({ quiet:true }); }catch(e){}
  const st = area.rel ? partyStats() : null;
  const box = el("div",{style:"padding:8px 0"});
  const lvText = (rare) => { const rg = areaLevelRange(area, rare, st); return rg ? `Lv ${rg[0]}–${rg[1]}` : "no party to scale against"; };
  const size = area.size || [2, 4];
  box.append(el("div",{}, el("b",{style:"font-size:15px"}, area.name),
    el("span",{class:"small muted"}, ` ${area.kind ? "· " + area.kind + " " : ""}${st && st.A ? `· party Lv ${st.A}` : ""}`)),
    ...(area.desc ? [el("div",{class:"small muted"}, area.desc)] : []));

  // 1 · the dice
  box.append(el("div",{style:"margin-top:8px;font-weight:800"}, "\u{1F3B2} The roll"), travelDiceControls(area, redraw));
  const act = el("div",{class:"inline",style:"gap:6px;flex-wrap:wrap;margin:6px 0"});
  act.append(
    el("button",{class:"btn-primary",style:"padding:4px 10px",title:"Roll the die for this area and run whatever it says, round the party",
      onclick:() => { closeModal(); travelRollNow(map, area); } }, "\u{1F3B2} Roll a check now"),
    el("button",{class:"btn-secondary",style:"padding:4px 10px",title:"Skip the die: place a combat",onclick:() => { closeModal(); const l = travelDoCombat(map, area, travelCenter(map)); if(l) toast(l); } }, "⚔ Combat"),
    el("button",{class:"btn-secondary",style:"padding:4px 10px",title:"Skip the die: place a hard combat",onclick:() => { closeModal(); const l = travelDoHard(map, area, travelCenter(map)); if(l) toast(l); } }, "\u{1F480} Hard"),
    el("button",{class:"btn-secondary",style:"padding:4px 10px",title:"Skip the die: roll a prize",onclick:() => { closeModal(); travelPrizeDialog(area); } }, "\u{1F381} Prize"));
  box.append(act);

  // 2 · ⚔ the wild table
  const commons = area.common || [], rares = area.rare || [];
  box.append(el("div",{style:"margin-top:8px;font-weight:800"}, "⚔ Combat — the wild table"),
    el("div",{class:"small muted"}, `${size[0]}–${size[1]} common + 1 rare (10% a second), commons may repeat · ★ = not in the Pokédex yet`),
    el("div",{class:"small",style:"font-weight:700;margin-top:4px"}, `Common (${commons.length}) · ${lvText(false)}`),
    travelChips(commons, area, false, st),
    el("div",{class:"small",style:"font-weight:700"}, `Rare (${rares.length}) · ${lvText(true)}`),
    travelChips(rares, area, true, st));

  // 3 · 💀 the hard fights
  const hard = travelHardFor(area);
  box.append(el("div",{style:"margin-top:4px;font-weight:800"}, "\u{1F480} Hard combat — on a max roll"));
  if(!hard.length){
    box.append(el("div",{class:"small muted"}, "No set-piece fight is tied to this area — a max roll gives an ELITE wild pack (a second rare for sure, two more commons)."));
  } else {
    box.append(el("div",{class:"small muted"}, `One is picked at random from the ones not yet built (${hard.filter(f => !travelHardUsed(f)).length} of ${hard.length} left) — usually just one per rough area.`));
    hard.forEach(f => {
      const K = DESERT_KINDS[f.kind] || DESERT_KINDS.boss, used = travelHardUsed(f);
      box.append(el("div",{class:"inline",style:"gap:8px;align-items:flex-start;justify-content:space-between;padding:3px 0;flex-wrap:wrap" + (used ? ";opacity:.55" : "")},
        el("span",{style:"min-width:0;flex:1"}, el("b",{}, `${K.icon} ${f.name}`),
          el("span",{class:"small muted"}, ` · ${K.label} · aimed at ×${f.target[0]}–${f.target[1]}${used ? " · ✓ already built" : ""}`),
          f.note ? el("div",{class:"small muted"}, f.note) : null),
        el("button",{class:"btn-secondary",style:"padding:3px 9px",title:"Build it for the party as it is now and place it hidden round the party",
          onclick:() => { if(used && !confirm("This one is already built. Build another copy?")) return; closeModal(); const l = travelDoHard(map, area, travelCenter(map), f); if(l) toast(l); } },
          "Spring it")));
    });
  }

  // 4 · 🎁 prizes
  const tot = TRAVEL.prizeWeights.reduce((n, w) => n + w[1], 0);
  box.append(el("div",{style:"margin-top:10px;font-weight:800"}, "\u{1F381} Prize — on a 1"),
    el("div",{class:"small"}, TRAVEL.prizeWeights.map(([k, w]) => `${TRAVEL.prizeLabels[k]} ${Math.round(w / tot * 100)}%`).join(" · ")),
    el("div",{class:"small muted"}, `Money pays each player about ${fmtMoney(Math.max(10, Math.round((partyStats().A || 20) * TRAVEL.moneyPerLevel[0] / 10) * 10))}–${fmtMoney(Math.max(10, Math.round((partyStats().A || 20) * TRAVEL.moneyPerLevel[1] / 10) * 10))} (scaled to the party). Items come from the same lists as the \u{1F392} Pickup roller.`));
  return box;
}
/* 📖 the table of the area you are LOOKING at (or where the party is) */
function openAreaTable(map, cell, mode0){
  const body = el("div",{});
  let where = mode0 || "view";
  const draw = () => {
    body.innerHTML = "";
    const c = where === "party" ? travelCenter(map).c : mapViewCenterCell(map, 1);
    const areas = travelAreasAt(map, c);
    body.append(el("div",{class:"inline",style:"gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px"},
      el("button",{class:"btn-secondary" + (where === "view" ? " on" : ""),style:"padding:3px 10px",onclick:() => { where = "view"; draw(); }}, "\u{1F441} Where I'm looking"),
      el("button",{class:"btn-secondary" + (where === "party" ? " on" : ""),style:"padding:3px 10px",onclick:() => { where = "party"; draw(); }}, "\u{1F4CD} Where the party is"),
      el("span",{class:"small muted"}, `(${c.x}, ${c.y})`)));
    if(!areas.length) body.append(el("div",{class:"small muted"}, "No encounter table covers this spot — pick one below."));
    /* every table that covers this spot, nearest zone first (the party's check rolls the FIRST one); the extras fold up */
    areas.forEach((a, i) => {
      if(i === 0) body.append(travelAreaNode(map, a, draw));
      else {
        const det = el("details",{class:"spoiler",style:"margin-top:6px"}, el("summary",{}, el("span",{class:"small"}, `${a.name} — also covers this spot`)));
        det.open = i < 3;
        det.append(travelAreaNode(map, a, draw));
        body.append(det);
      }
    });
    const all = ENC_AREAS.filter(inSiteRegion).filter(a => !areas.includes(a));
    if(all.length){
      const det = el("details",{class:"spoiler",style:"margin-top:10px"}, el("summary",{}, el("span",{class:"small"}, `Every other table (${all.length})`)));
      const pick = el("select",{style:"max-width:100%"}, el("option",{value:""}, "— pick one —"));
      all.forEach((a, i) => pick.append(el("option",{ value:i }, a.name)));
      const slot = el("div",{});
      pick.onchange = () => { slot.innerHTML = ""; if(pick.value !== "") slot.append(travelAreaNode(map, all[+pick.value], draw)); };
      det.append(pick, slot); body.append(det);
    }
  };
  draw();
  modal({ title:"\u{1F4D6} Area encounter table", bodyNode:body, footNodes:[el("button",{class:"btn-secondary",onclick:closeModal},"Close")] });
}
const travelTableBtn = map => el("button",{class:"btn-secondary",onclick:() => openAreaTable(map),
  title:"What is in the area you are looking at: the wild Pokémon, the hard combats, the prizes and the dice" }, "\u{1F4D6} Area table");

/* what the 🧭 Travel pacer panel adds: this area's dice, rolls waiting to be run, and the last few rolls */
function travelPacerNodes(map, tp, redraw){
  const wrap = el("div",{style:"margin:6px 0 10px;padding:8px;border:1px solid var(--line);border-radius:8px"});
  const paint = () => {
    wrap.innerHTML = "";
    const c = partyCenterCell(map), area = c ? (travelAreasAt(map, c)[0] || null) : null;
    wrap.append(el("div",{style:"font-weight:800;margin-bottom:2px"}, "\u{1F3B2} Check die — " + (area ? area.name : "no table where the party stands")));
    if(area){
      wrap.append(travelDiceControls(area, paint),
        el("div",{class:"inline",style:"gap:8px;margin-top:6px"},
          el("button",{class:"btn-secondary",style:"padding:3px 10px",onclick:() => { closeModal(); openAreaTable(map, null, "party"); }}, "\u{1F4D6} Area table")));
    } else wrap.append(el("div",{class:"small muted"}, "Each check rolls the die of the area the party is in (default d12: 9+ combat, max hard, 1 prize)."));
    const pend = travelPending(tp);
    if(pend.length){
      wrap.append(el("div",{style:"font-weight:800;margin-top:10px;color:var(--bad)"}, `❗ Waiting (${pend.length})`));
      pend.slice().forEach(o => wrap.append(el("div",{class:"inline",style:"gap:8px;justify-content:space-between;flex-wrap:wrap;padding:2px 0"},
        el("span",{class:"small"}, `${o.roll} on d${o.die} in ${o.areaName} → `, el("b",{}, TRAVEL_KIND_LABEL[o.kind])),
        el("span",{class:"inline",style:"gap:6px"},
          el("button",{class:"btn-primary",style:"padding:3px 10px",onclick:() => {
            tp.pending = pend.filter(x => x !== o); mapTravelSaveStore();
            const l = travelExecute(map, o); if(l) toast(l);
            if(!tp.pending.length) tp.ready = false;
            mapTravelSaveStore(); paint(); redraw(); } }, o.kind === "prize" ? "\u{1F381} Roll prize" : "▶ Run it"),
          el("button",{class:"btn-secondary",style:"padding:3px 10px",onclick:() => { tp.pending = pend.filter(x => x !== o); if(!tp.pending.length) tp.ready = false; mapTravelSaveStore(); paint(); redraw(); } }, "✕")))));
    }
    const log = travelLog(tp);
    if(log.length) wrap.append(el("div",{class:"small muted",style:"margin-top:8px"},
      "Last rolls: " + log.slice(0, 8).map(o => `${o.roll}${o.kind === "none" ? "" : " " + TRAVEL_KIND_LABEL[o.kind].split(" ")[0]}`).join(" · ")));
  };
  paint();
  return wrap;
}
