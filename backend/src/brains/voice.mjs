// What a scripted villager says about what it just decided. stub.mjs passes the facts behind the
// choice, and a clause is only in the running while its fact holds, so the log never gives a
// reason that was not true of that villager in that round.
// The manner is a model's, learned from 2,900 lines of two gpt-6-luna runs (2026-10-13): one plain
// sentence of about 14 words, a claim about the work and a second reason joined to it, hardly ever
// a figure. A line is built here from three things:
//   {a|b*3}  one of these, b three times as likely (they nest)
//   @X       a clause drawn from list X of those that are true now
//   [w, s]   an entry and its weight; a false one is not true of this villager now
// No line is used twice in a village. The dice are the voice's own: what is said never changes
// what is decided.
import { CFG } from '../config.mjs';

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const num = n => WORDS[n] ?? String(n);
const coins = x => x < 10 ? x.toFixed(2) : String(Math.round(x));
const DOING = { gather_food: 'fishing', gather_wood: 'cutting wood', craft_net: 'making nets', smoke_fish: 'smoking fish', build_house: 'building' };
const GOOD = { gather_food: 'food', gather_wood: 'wood', craft_net: 'nets', smoke_fish: 'smoked fish', build_house: 'houses' };
const SKILL = { gather_food: 'gather_food', gather_wood: 'gather_wood', craft_net: 'craft_net', smoke_fish: 'craft_net', build_house: 'craft_net' };
const SUBJECT = {
  gather_food: '{Fishing*40|A fishing shift}', gather_wood: '{Woodcutting*24|Cutting wood}', smoke_fish: '{Smoking*3|Smoking fish*2}',
  craft_net: '{Net-making*5|Crafting nets*5|Crafting a net|Net crafting*2|A net*7}', build_house: '{Building*3|Building houses*2|House building}',
};
const MAKES = { craft_net: '{my next net|the next net}', smoke_fish: '{smoking|the next batch of fish}', build_house: '{building|the next house}' };
const shape = low => low.replace(/[\d.,]+/g, '#');                 // a line in small letters with its figures taken out

export function voice() {
  const dice = new Map(), said = new Map(), own = new Map();      // own: how each villager began and ended its last dozen lines
  let who = null, seed = 0, clock = 0, tries = 24;
  const speaker = id => { if (id === who) return; if (who !== null) dice.set(who, seed); who = id; seed = dice.get(id) ?? CFG.SEED * 31 + id * 7907 + 17; };
  const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  // One of a weighted list; what is not true now is not in the running. A list that takes writing is a function,
  // called if anything draws from it.
  const draw = xs => {
    if (typeof xs === 'function') xs = xs();
    let sum = 0, first = null;
    for (const x of xs) if (x) { sum += x[0]; first ??= x; }
    let r = rnd() * sum;
    for (const x of xs) if (x && (r -= x[0]) <= 0) return x[1];
    return first[1];
  };
  // A line is read once into its parts, and kept: a fast village asks for the same few thousands of times.
  // A part is plain words, a list to draw from ({ from: 'S' }) or a choice, [weight, parts] each.
  const read = new Map();
  function parts(s) {
    let c = read.get(s);
    if (c) return c;
    let i = 0;
    const until = inside => {                                  // reads on to the end, or inside braces to the end of this choice
      const out = []; let words = '';
      const flush = () => { if (words) out.push(words); words = ''; };
      for (; i < s.length; i++) {
        const ch = s[i];
        if (ch === '{') {
          flush(); i++;
          const choice = [];
          for (;; i++) {
            const text = until(true); let w = 1;
            if (s[i] === '*') { const from = i + 1; while (i < s.length && s[i] !== '|' && s[i] !== '}') i++; w = +s.slice(from, i).split('*')[0]; }
            choice.push([w, text]);
            if (s[i] !== '|') break;
          }
          out.push(choice);
        } else if (ch === '@' && s[i + 1] >= 'A' && s[i + 1] <= 'Z') { flush(); out.push({ from: s[++i] }); }
        else if (inside && (ch === '|' || ch === '}' || ch === '*')) break;
        else words += ch;
      }
      flush();
      return out;
    };
    c = until(false);
    if (read.size > 5000) read.clear();
    read.set(s, c);
    return c;
  }
  const write = (ps, lists) => {
    let out = '';
    for (const p of ps) out += typeof p === 'string' ? p : write(p.from ? parts(draw(lists[p.from])) : draw(p), lists);
    return out;
  };
  function expand(s, lists) {
    let out = write(parts(s), lists).trim();
    if (/\s\s| [,;.]/.test(out)) out = out.replace(/\s+/g, ' ').replace(/ ([,;.])/g, '$1').trim();
    return out[0].toUpperCase() + out.slice(1) + '.';
  }
  // how many of its longer words it says twice ("cut" and "cutting" are one)
  function echoes(low) {
    const seen = []; let twice = 0;
    for (let i = 0, from = -1; i <= low.length; i++) {
      const c = low.charCodeAt(i), letter = c >= 97 && c <= 122;
      if (letter) { if (from < 0) from = i; continue; }
      if (from >= 0 && i - from >= 4) {
        const w = low.slice(from, low.endsWith('ing', i) ? i - 3 : low.charCodeAt(i - 1) === 115 ? i - 1 : i);
        if (seen.includes(w)) twice++; else seen.push(w);
      }
      from = -1;
    }
    return twice;
  }
  // its first five words, and its last four
  function ends(s) {
    let a = -1, b = s.length;
    for (let k = 0; k < 5; k++) { a = s.indexOf(' ', a + 1); if (a < 0) { a = s.length; break; } }
    for (let k = 0; k < 4; k++) { b = b > 0 ? s.lastIndexOf(' ', b - 1) : -1; if (b < 0) break; }
    return [s.slice(0, a), s.slice(b + 1)];
  }
  // The first of a few tries that is new to the village, neither clipped nor rambling, and does not say one thing twice.
  function speak(a, lists, [lo, hi] = [9, 20]) {
    speaker(a.id);
    let best = null, mine = own.get(who);
    if (!mine) own.set(who, mine = []);
    lo += rnd() * 5;                                                                            // most lines are nearer 14 words than 9
    for (let k = 0; k < tries; k++) {
      const text = expand(draw(lists.L), lists), low = text.toLowerCase(), form = shape(low), [head, tail] = ends(form), used = said.get(form);
      let n = 1; for (let i = text.indexOf(' '); i >= 0; i = text.indexOf(' ', i + 1)) n++;
      const cost = (used ? 5 - Math.min(1, (clock - used) / 2000) : 0) + (n < lo || n > hi ? 2 : 0) + echoes(low) + (mine.includes(head) || mine.includes(tail) ? 2 : 0);
      if (!best || cost < best.cost) best = { text, cost, form, head, tail };
      if (!cost) break;
    }
    mine.push(best.head, best.tail); if (mine.length > 24) mine.splice(0, 2);
    said.set(best.form, ++clock);
    if (said.size > 20000) said.clear();
    return best.text.includes("'") ? best.text.replace(/'(?=(ll|m|ve|re|t|d)\b)/g, '’') : best.text;
  }

  // ---- what is true of this villager and its market, in the words used below ----
  function facts(a, x) {
    const { v, p } = x, meal = v.lifestyle * CFG.MEAL, F = CFG.TASKS.gather_food;
    const temper = Math.min(3, Math.floor(a.traits.risk * 4)), wary = temper === 0;
    const food = Math.max(0, v.food - v.due.food), wood = Math.max(0, v.wood - v.due.wood);     // after tonight's meal and fire
    const wants = g => v.book[g].wanted > v.book[g].sold && v.book[g].wanted > 1, short = g => v.book[g].wanted > 1.2 * v.book[g].offered && v.book[g].wanted > 1;
    const sells = g => v.sellThrough[g] ?? 1;
    const one = g => v.book[g].wanted === 1 && !v.book[g].sold;
    return { v, p, temper, wary, food, wood, wants, one, short, sells, net: v.netsUsable > 0, twice: F.netYield >= 1.9 * F.yield, homes: v.homes, building: v.building != null,
      thin: food < 2 * meal, bare: food < CFG.MEAL, pays: j => v.jobs.find(k => k.task === j).sure > 1.3 * v.jobs.find(k => k.task === 'gather_wood').sure, deep: food >= 30, foodOver: v.food > v.reserve.food + CFG.MEAL, woodOver: v.wood + v.yields.wood > v.reserve.wood + 4,
      deepWood: wood > (temper < 2 ? 45 : 30), thinWood: wood < 10,
      // what the wood at home is for
      fire: draw([[5, '{the fire*3|my fire*2|warmth*3}'], v.homes > 0 && [7, '{the fire|my fire|warmth} and {house upkeep*2|upkeep|my house}'], v.building != null && [6, '{the fire|my fire|warmth} and my {unfinished house*2|house build}'], (x.wantsHouse || x.trade in MAKES) && [1.5, `{the fire|warmth|fuel} and future {${x.wantsHouse ? 'upkeep|house upkeep' : x.trade === 'build_house' ? 'building' : 'crafting'}}`]]) };
  }
  // How it rates the work: only what the pay (the figures every villager is shown) and its own hands bear out.
  // A shift always brings in what it brought in yesterday, so any work is steady; income is only if it sells.
  function claims(f, task) {
    // (the log lists every job's pay beside the line and greys the ones it lacks materials for: `open` is the best of the rest)
    const { v } = f, sure = Object.fromEntries(v.jobs.map(j => [j.task, j.sure])), at = sure[task], sold = f.sells(GOOD[task]) >= 0.65, maker = SKILL[task] === 'craft_net';
    const rest = v.jobs.filter(j => j.task !== task).sort((x, y) => y.sure - x.sure), next = rest[0], top = at > 0 && at >= next.sure;
    const second = !top && at > 0 && at >= rest[1].sure, open = !top && at > 0 && rest.every(j => !j.can || j.sure <= at);
    const best = Math.max(...Object.values(v.skills)) === v.skills[SKILL[task]], far = at > 1.5 * next.sure && at > 0;
    const R = `{reliable*13|dependable*10|steady*${f.wary ? 14 : 3}}`, noun = `{shift*${maker ? 60 : 26}|work*8${sold ? '|earner*8|income*4|earning shift' : ''}}`;
    const C = () => [
      top && [maker ? 26 : 14, 'strongest {shift*4|work*2|earner}'], top && [maker ? 8 : 30, `strongest ${R} ${noun}`],
      top && [(maker ? 20 : 6) + f.temper * 2, '{best-paying*6|strongest-paying*2|best-paid} {shift*6|work}'], top && [maker ? 14 : 2, '{most profitable*4|highest-return*2|highest-paying|highest-value} {shift*3|work}'],
      top && sold && [f.wary ? 10 : 4, 'strongest steady earner'], top && [11, `best ${R} ${noun}`], top && [9, `most {reliable*3|dependable*3|{reliable|dependable} high-value*2} ${noun}`], top && [3, `{reliable|dependable} {best-paying|best} {work|shift}`],
      !top && best && [open ? 5 : 14, `strongest ${R} {work*4|skill}`], !top && best && [5, 'strongest {work*3|skill|craft}'],
      second && [9, `{next-best*2|${R} second-best*3|second-best} {earner|work*2|shift}`], open && [30, `{best*3|strongest*2} ${R} {shift*4|work}{*5| right now| this round| I have materials for*${maker ? 0 : 1}}`],
      !top && [6, `${R} {work|shift*4${sold ? '|income*4|earner*4' : ''}}`], !top && at > 0.75 * next.sure && [5, `${R} high-value work`], f.wary && [4, `{safest|surest|steadiest} {${top ? 'strong ' : ''}work|{earner|income}*${sold ? 2 : 0}}`],
    ];
    // the same said with a verb
    const P = () => [
      top && [12, `pays best{*7| for me${far ? '| by far*3' : ''}}`], top && [6, '{reliably pays best|still pays best|reliably earns the most}'],
      far && [7, `{pays|earns} far {better|more} than {my other work*2|my other shifts*2|any other shift|${DOING[next.task]}}`],
      sold && at > 0 && [7, '{pays {reliably|steadily}|reliably {earns|pays} well*2|earns {reliably|steadily}|is {reliable*2|steady*2|dependable} income{*7| for me}}'], !(sold && at > 0) && [1.5, `is ${R} work{*7| for me}`],
      top && f.temper === 3 && [8, 'has my {strongest|best} {reliable |}payoff'], at > 0 && at > 0.8 * next.sure && [5, '{pays well|earns well|earns a strong return}{*6| for me}'], best && [0.06, 'is what I do best'],
    ];
    return { C, P, top, at, sure, sold, best, far };
  }

  const JOBS = {
    gather_food(f, x) {
      const { v } = f, eat = v.lifestyle, high = `{larger*4|${eat > 2 ? 'three' : 'two'}-helping*2|higher|fuller}`;
      const L = `{my food reserve*9|my meal reserve*3|my food stock*2|food*5|my food*2|meals*2|food reserves*2|my food buffer${f.thin ? '|my thin food reserve*3|my thin reserve*2' : ''}${f.deep && f.wary ? '|my deep food reserve*6' : ''}}`;
      const refill = '{replenish*6|rebuild*6|restore|refill}', refills = '{replenishes*6|rebuilds*6|restores|refills}', rot = v.food >= 15;
      const T = `{*5| for {my meals|the next meal|meals ahead}*3${rot ? '| after rot*3| after {rot and meals|the meal and rot}*2| before rot {sets in|takes its share}| despite rot' : '| after tonight’s meal'}${eat > 1 ? `| for my ${high} meals*3` : ''}${f.foodOver ? '| while I sell the surplus*2' : ''}}`;
      const N = () => [                                                                             // what it needs, as "I ..."
        !f.deep && [16, `need to ${refill} ${L}${T}`], [f.deep ? 3 : 2, `want to ${refill} {food*2|${L}}${T}`], !f.thin && [f.wary ? 4 : 1.5, `want to keep {my food reserve|food reserves|my reserve} {healthy|deep*${f.wary ? 3 : 0}|safe}${rot ? '{*2| despite rot}' : ''}`],
        f.thin && [12, 'need food {for {the next meal*3|tonight|my next meals|meals*3|tomorrow’s meal}|on hand*3|on hand for {meals|the next meal}|now}'], [3, 'need to keep {my meals|meals*2} {supplied*2|stocked*2|secure|covered}'],
        [3, `need to keep {my food reserve*3|my food stock|my reserve} {healthy*2|safe|from running {down|thin}}`], [2, 'need to keep food {stocked|coming in|on hand}'],
        eat > 1 && [6, `need food {to {sustain|support} my ${high} meals|for my ${high} meals*2|for ${num(eat)} helpings}`], rot && [2, 'need {food|the catch} to replace {what rots|the stock lost to rot}'],
        v.hunger > 0 && [22, `need {to {end the missed meals|stop going hungry|avoid another {hungry|missed} meal}|food after {missing a meal|going hungry}}`]];
      return {
        N, S: () => [[62, 'I @N'],
          f.thin && [12, 'my {food reserve*3|food stock*2|meal reserve} {is {thin*4|low*2|running low}|needs rebuilding*2}'], f.v.food >= CFG.MEAL && !f.deep && [8, `my {reserve*2|food stock|current food} {is only*2|covers only} ${num(Math.floor(v.food / CFG.MEAL))} ${v.food < 2 * CFG.MEAL ? 'meal' : '{meals|helpings}'}`], [7, `{replenishing|rebuilding} {food*3|my food reserve} {protects my meals{*2| against {shortages|a thin market}}|keeps {my meals|meals} secure|will {support|protect} my ${eat > 1 ? high : 'next'} meals|keeps my reserve {healthy|from running down}}`],
          [15, `{the catch*4|it*3|fresh food*3|this catch|the extra catch} {${refills}*3|will ${refill}*2|helps rebuild} ${L}${T}`], [7, '{the catch|the extra catch|more food|fresh food} {keeps|will keep} {my meals|meals|my meals and reserve*2|meals and {surplus|reserves}*2} {covered|secure*2|supplied}'], [4, '{a deep|a safe} food reserve protects {me|my meals} {against shortages|from an empty plate}'], f.deep && [4, 'my food reserve can absorb {a slow market|a poor catch later|the rot}'],
          rot && [13, `my {food reserve*2|food stock|reserve|current food} {will {soon |}{thin|shrink|run down}|is {already |}shrinking} {from rot|after rot and meals|to rot and meals}`],
          f.deep && [f.wary ? 34 : 7, `my {${f.wary ? 'deep*4|cautious' : 'ample*2|own'}} food reserve ` + '{{keeps|will keep} {my meals|meals} {secure|safe}|protects me {from shortages|if the market runs short}|can cover {the coming meals|meals} while I {earn|sell}}'], f.deep && [4, 'my food reserve is {still ample|ample} {for now|for the meals ahead}'],
          f.foodOver && f.sells('food') > 0.45 && [17, 'I can sell {the surplus*7|surplus food*3|the catch*2|the extra food*2}{*3| {before it rots|rather than let it rot}*2| while keeping {enough for meals|my meals secure}*3|| after a full meal}'], f.foodOver && f.sells('food') > 0.45 && [6, '{the surplus|extra food} can be {sold|eaten or sold} {before it rots|once my meals are covered}'],
          f.foodOver && f.sells('food') <= 0.45 && [5, 'what I cannot sell {still feeds me|will still cover my meals}'],
          f.net && [22, `{my net*4|a net|the net*2} ${f.twice ? '{doubles*4|boosts}' : 'boosts'} {the catch*3|my catch|this catch}{*3| while it lasts}`], f.net && [7, 'my net {turns this shift into {a strong|a valuable} {catch*2|food surplus}|makes {this shift worth more|the catch especially valuable}}'], f.short('food') && [9, '{food demand is {strong|far above supply}|the market is {short of*3|hungry for} food|food is {scarce|in short supply}}'],
          [3, 'another catch {supports|covers} {my meals and reserve|meals and surplus}'], f.sells('food') > 0.9 && [6, '{food is selling {well|strongly}|the market has strong demand}'], f.wood > 12 && [1, 'my wood {reserve|stock} {already covers|will cover} the fire'],
          x.bidding && [7, '{I need {income|food}|there is income to earn} while my house bid waits'], x.wantsHouse && f.foodOver && [5, `the surplus {can|will} {help |}fund ${f.homes ? 'another house' : 'a house'}`],
          x.netBid && [5, 'a net {should|would} {amplify|strengthen} {my future catches|the next catches}'], v.debt && x.cash < x.owed && [6, 'I need {cash|coins} {for my loan|before the loan comes due}']],
        V: () => [[10, `${refills} ${L}${T}`], [5, 'keeps {my meals|meals} {secure|supplied|covered}{*2| after rot}'], [2, `{reliably |}supplies my meals`], !f.deep && [3, 'brings in {the food I need|food I need for meals}'], f.foodOver && [3, 'leaves {a surplus|extra food} to sell']],
        W: () => [f.net && [3, 'while my net {is usable|boosts the catch|lasts}'], f.foodOver && [4, 'while {selling|I sell} the surplus'], f.deep && [2, 'while my reserve {is ample|covers meals}'], f.wary && !v.debt && [3, 'without {taking a gamble|risking debt}'], f.short('food') && !f.foodOver && !f.deep && [3, 'while food is scarce'], [2, 'while keeping meals {secure|stocked}'], [1, 'while the {catch|work} is steady']],
        A: () => [f.thin && [16, `I need {food {for {the next meal*3|meals*2|tonight|my next meals|my ${high} meals*${eat > 1 ? 2 : 0}}|on hand*3|on hand for meals}*3|to ${refill} ${L}*2|to {keep|get} {meals|food} {stocked|on hand}}, and fishing {is my @C*3|@P}`], f.thin && [6, `My {food reserve*2|food stock*2|pantry} is {thin*2|low|nearly empty*${f.bare ? 2 : 0}}, so {I'll fish {@W|to {rebuild|refill|restore} it}*2|fishing is the {safest|steadiest|surest} way to {rebuild|refill|protect} it}`],
          f.thin && [3, `I'm short on food, so fishing {is the {steadiest|safest|surest} way to {protect my meals|cover the next meal}|comes first}`], [3, `I'll {fish*3|fish steadily} to ${refill} ${L} @W`], [2, `I'll fish to keep {my meals|meals} {stocked|secure|supplied} and {sell the surplus|hold a {deep|safe} reserve*${f.deep ? 1 : 0}|cover {the next meals|tonight's meal}}`], f.net && [5, 'My net makes fishing {pay well|a strong use of my shift|my @C*2}, and I @N'], [10, 'I @N, and fishing {is my @C*3|@P}'], f.foodOver && [2.5, "I'll fish for {steady|reliable} income and {sell the surplus|keep my reserve up|turn the extra catch into coins}"],
          rot && [2.5, `My food {reserve*2|stock} is {shrinking to rot|losing some to rot}, so I'll fish to {replace it|keep meals secure}`], f.net && f.top && [2, "I have a net and fishing pays best, so I'll {turn this shift into food|make the most of it}"]],
      };
    },
    gather_wood(f, x) {
      const { v } = f, R = `{my reserve*5|my wood reserve*4|my wood stock|my stock*3|${f.wary ? 'my deep {wood |}reserve*5' : 'a {healthy|safe} reserve'}${f.thinWood ? '|my thin reserve*3' : ''}}`, refill = '{rebuild*6|replenish*4|restore|build}', T = f.fire, D = f.wary ? '{deep*6|safe}' : '{healthy|good|safe}';
      const after = `{*4| for ${T}*3| after {the fire|the fire and upkeep}| while keeping the fire lit| before stock runs low}`;
      return {
        S: () => [!f.deepWood ? [38, `I {need*5|want*2} to ${refill} ${R}${after}`] : [8, `my {wood reserve|reserve|stock} {covers|can cover} ${T} while I sell {the rest|the surplus|more}`], [16, `I need {wood*2|fuel|stock*3|reserves*3|a reserve} for ${T}`], [6, `I need {fuel|firewood} and {stock to sell|saleable stock}`], [f.wary ? 22 : 3, `I want {a ${D} reserve|to keep {my reserve|my wood reserve} ${D}}{*2| for ${T}*3}`],
          f.woodOver && f.sells('wood') > 0.4 && [11, 'I can {sell the surplus*6|sell some of it|turn the surplus into {coins|cash}}{*4| for food| while keeping {enough for the fire|a reserve}*2}'], f.short('wood') && [18, '{the market is {short of*3|hungry for} wood|wood is {scarce|in short supply}|demand is {strong|above supply}|buyers are waiting}'],
          f.sells('wood') > 0.85 && [7, '{wood is selling {well|steadily}|the market is still buying}'], [1, 'wood keeps, so nothing is wasted'], f.sells('wood') < 0.5 && [3, 'any left unsold {keeps for the fire|still feeds my fire}'],
          v.cold > 0 && [12, 'I need {to relight my fire|fuel to stay warm}'], f.building && [16, `I need {materials*2|stock|wood} {for my {unfinished house*2|house build}|to finish my {house*2|${f.pays('build_house') ? 'profitable house' : 'house'}}*2}`], x.trade !== 'gather_wood' && x.trade in MAKES && [8, `{I need stock for|it builds stock for} ${MAKES[x.trade]}`],
          x.wantsHouse && [5, `{I need {coins|cash|savings} for|the income can go toward} ${f.homes ? 'another house' : 'a house'}`], x.bidding && [3, 'I need {income|cash} while my house bid waits'], v.debt && x.cash < x.owed && [6, 'I need {cash|coins} {for my loan|before the loan comes due}'],
          x.deal === 'hold' && [5, "I'm holding my spare wood for a better price"], x.deal === 'buy' && [4, 'wood is cheap enough to store'], x.deal === 'cash in' && [6, 'wood prices are good enough to sell what I held back']],
        V: () => [!f.deepWood && [12, `{rebuilds|replenishes|builds} ${R}{*2| for ${T}}`], [5, `{covers|supports} ${T}`], [3, 'keeps {the fire|my fire} {lit|supplied|going}'], [5, `builds the reserve {I need |needed |}for ${T}`], f.sells('wood') > 0.85 && [4, 'sells {well|reliably}']],
        W: () => [f.short('wood') && [3, 'while wood is short'], f.sells('wood') > 0.85 && [2, 'while buyers {remain|are there}'], !f.thin && [2, 'while my food {reserve |}holds out'], f.woodOver && [3, 'while selling the surplus'], [2, 'while earning {steadily|reliably}'], f.wary && !v.debt && [3, 'without {taking a gamble|risking debt}'], [2, `while covering ${T}`]],
        A: () => [[f.thinWood ? 14 : 7, `I need {wood*4|fuel*2|stock*2} for ${T}, and {woodcutting*4|cutting} {is my @C*2|@P}`], [6, `I need {wood*2|fuel|stock} for ${T}, and @S`], !f.deepWood && [6, `I'll ${refill} ${R} {steadily |}@W`], [f.wary ? 9 : 2, `I'll keep my {wood |}reserve ${D} {while earning {steadily|reliably} {from cutting|from {reliable|steady} work}|and cover ${T}}`],
          [5, `Steady woodcutting {rebuilds|replenishes|builds} ${R} and {covers ${T}|is {reliable|dependable} work}`], [4, `Wood is my @C, and @S`], f.building && [8, `I need {wood*3|materials} to finish my {house*3|unfinished house} and {keep {the|my} fire {lit|going}|cover {its upkeep|the fire}|rebuild my reserve}`], [4, `I need {wood*2|stock} to {keep {the|my} fire {lit|supplied}|cover ${T}} and {rebuild my reserve*${f.deepWood ? 0 : 2}|sell the surplus}`], f.sells('wood') > 0.6 && [2, `I'll cut wood to sell and keep {some|enough} for ${T}`]],
      };
    },
    smoke_fish(f, x) {
      const { p } = f, S = CFG.TASKS.smoke_fish, cheap = S.food * p.food + S.wood * p.wood < 0.5 * x.pieces * p['smoked fish'], n = num(x.pieces), good = S.food * p.food + S.wood * p.wood < 0.8 * x.pieces * p['smoked fish'];
      const I = `{food and wood*4|my food and wood*3|my stocked food and wood|${cheap ? 'cheap inputs*4|cheap food and wood*2|modest inputs*3|modestly priced inputs' : 'inputs*3|stocked inputs*2'}|available inputs|stored supplies${f.foodOver ? '|surplus food and wood*3|spare food and wood*2' : ''}}`;
      const O = good ? '{valuable{*2|, lasting|, durable} stock*6|high-value {fish|stock}*4|{valuable|high-value} smoked fish*4|lasting wellbeing*3|durable value*2|valuable wellbeing stock*2|saleable stock}' : '{lasting wellbeing*2|{lasting|saleable} {stock|fish}*3|smoked fish for my meals and stall}', best = f.top ? '{my {strongest|best}-paying {product|output}*2|the strongest {reliable |}return*3|my strongest payoff*2}' : O;
      return {
        S: () => [[18, 'I have {enough*5|the} {food and wood*4|inputs|ingredients|supplies} {for {a|the|another} batch*3|for the shift|to turn into {fish|stock}*2|on hand}'], [8, 'I can sell {the surplus*5|most of the batch|the extra fish}'], [12, `I can turn ${I} into ${O}`], [1.5, 'the fish {lasts without rotting|will not rot before it sells}'], CFG.LEARN && [4, 'it {trains|builds} my {crafting|crafting skill}'], [6, `smoked fish {adds wellbeing${f.sells('smoked fish') > 0.6 ? ' and sells well' : ''}|supports my wellbeing too}`],
          f.wants('smoked fish') && [14, '{buyers are {waiting*2|bidding}|the market {has unmet demand|still wants more}|smoked fish is {scarce|in short supply}}'], f.v.smoked < 1 && [7, 'I need to replenish my {smoked-fish|wellbeing} stock'], [4, 'I can replenish {the inputs|the food and wood} {afterward|at the market}'], x.wantsHouse && [3, `I can put the {sales|surplus} toward ${f.homes ? 'another house' : 'a house'}`], f.v.debt && x.cash < x.owed && [5, 'the sales {can|will} go toward my loan']],
        V: () => [[16, `turns ${I} into ${O}`], [5, '{builds|adds|creates|supports} lasting wellbeing{| stock}'], CFG.LEARN && [2, 'trains my crafting'], [3, 'replenishes my {smoked-fish|wellbeing} stock']],
        W: () => [f.wants('smoked fish') && [3, 'while buyers are waiting'], [2, 'while I have the {inputs|supplies}'], [1, 'while my stock covers the inputs']],
        A: () => [[16, `Smoking {turns*3|converts*2} ${I} into ${best}{, and @S*3| and lasting wellbeing*2|}`], [8, `Smoking {is my @C|fish is my @C}, turning ${I} into ${O}`], [f.top ? 6 : 0, 'Smoking has {my {strongest|best} {reliable|dependable|} {payoff|return}|the best {reliable |}return}, and @S'], [2, `I'll turn ${I} into ${O}, and @S`], x.pieces > 2 && [5, `${n} smoked fish {are my @C|give a strong {return|payoff}${f.top ? '|beat my other shifts*2' : ''}}{, and @S*3| and lasting wellbeing}`]],
      };
    },
    craft_net(f, x) {
      const { v, p } = f, cheap = v.netWood * p.wood < 0.45 * p.nets, wood = `{${cheap ? 'cheap wood*3|' : ''}wood*2|my wood|${v.netWood} wood}`, sale = '{a {valuable|strong|high-value|much more valuable} {sale*3|net*2}*4|one I can sell well}';
      return {
        S: () => [f.one('nets') && [14, 'a buyer is {waiting|bidding}'], f.wants('nets') && [40, '{buyers are {waiting*8|bidding*2|bidding {strongly|well}*3|short of supply*2}|the market has {eager buyers*2|unmet demand}}'], f.short('nets') && [20, '{nets are {scarce*2|in short supply}|the market is short of {them*3|nets}|demand is {strong|far above supply*2|well beyond supply}|scarce supply should help the sale}'],
          [5, 'I can sell {this one*2|the net for cash|one for far more than the wood*' + (cheap ? 2 : 0) + '}'], [3, `I have {enough|the} wood {for one|on hand}`], [0.7, 'fishers will need another before long'], p.nets > 1.6 * v.netWood * p.wood && [5, `{nets still {fetch|sell for} a {good|strong} price|the sale value {far exceeds|is well above} the cost of the wood|a finished one should bring about ${coins(p.nets)} coins*0.6}`], f.top && [3, '{no other shift|nothing else I do} {pays|earns} as much'], CFG.LEARN && [2, 'it {trains|builds} my crafting {skill|}'], x.wantsHouse && [3, `the sale can {fund|go toward} ${f.homes ? 'another house' : 'a house'}`],
          v.debt && x.cash < x.owed && [5, 'the sale {can|will} go toward my loan']],
        V: () => [[6, `turns ${wood} into ${sale}`], f.sells('nets') > 0.8 && [4, 'sells {well|reliably|for a strong price}'], [2, 'makes good use of my crafting skill'], f.short('nets') && [2, 'meets a market short of them']],
        W: () => [f.wants('nets') && [3, 'while buyers are waiting'], f.short('nets') && [2, 'while they are scarce'], [1, 'while my wood lasts']],
        A: () => [[f.top ? 34 : 14, 'Nets are my @C, and @S'], f.short('nets') && [16, `Nets are scarce and {my crafting shift*3|${f.best ? 'my strongest skill' : 'one shift'}|crafting one} {turns|can turn} ${wood} into ${sale}`], f.short('nets') && f.top && [7, 'Nets are scarce and {crafting them|crafting one|this} is my @C'], f.top && [7, `Nets ${f.far ? '{sell for far more|pay far better}' : 'pay better'} than {my other work|my other shifts}, and @S`],
          [3, "I'll {make|craft} {a|another} net to sell @W"], f.top && [5, "{A net|Net-making|Net crafting} has {my strongest|the best} {reliable |}{payoff|return}, and @S"]],
      };
    },
    build_house(f, x) {
      const { v } = f, n = v.buildShifts, near = n <= 2, left = `in ${n === 1 ? 'one {more |}shift' : `${num(n)} {more |steady |}shifts`}`, own = v.homes < 2 && !(x.builder && v.homes === 1), buyers = f.wants('houses');
      const rem = f.building ? '{remaining |}' : '';
      const H = `{the house*4|this house*2|my house${near ? '|the nearly complete house*7|my nearly complete house*3' : ''}|the house already underway*6|the house I've already {started|begun}}`;
      const wb = '{lasting*9|steady*5|enduring|recurring} wellbeing', value = '{strong sale value*5|sale value*2|resale value}', demand = '{strong buyer demand*6|strong demand*2|eager buyers}';
      // one it will live in, or one it will sell (and that keeps it well until it goes)
      const its = own ? (buyers ? `${wb}{ and ${demand}*4| and ${value}*3|*2}` : `${wb}{ and {sale value|resale value}|*2}`) : (buyers ? `{${demand}*2|${value} and ${demand}*2|${wb} or ${value}*3}` : `{${wb} or sale value*2|sale value}`);
      const S = () => [f.one('houses') && [8, 'a buyer is {waiting|bidding}'], buyers && [14, 'buyers are {waiting*5|bidding strongly*2|bidding}'], own && [16, `{its|the} ${wb} is worth {the ${rem}{shifts|wood and shifts}*2|more than {another {quick sale*2|shift's pay}|idle coins|selling the wood}*2|far more than {holding coins|another work shift}}`], !own && [6, '{it adds|a house adds} wellbeing until {it sells|I sell it}'],
        v.homes < 1 && [3, 'I want the wellbeing {of my own home|a first house brings}'], [4, `{the {next share of wood|wood for this shift} is on hand|I have the wood for this shift${v.wood - v.due.wood >= v.trancheWood * n ? '|all the wood it needs is on hand*2' : ''}}`], buyers && [5, '{strong sale value*2|the going price} makes {it|the shifts} worthwhile'], [2, 'an unfinished house {gives|earns} nothing'], v.debt && x.cash < x.owed && [4, 'the sale {can|will} go toward my loan']];
      const gets = own ? `${wb}{ and ${buyers ? value : 'sale value'}*${buyers ? 3 : 1}|*2}` : `{${wb} until it sells|{a strong sale|sale value}*${buyers ? 2 : 0.5}}`;
      const V = () => [[14, `{adds|earns|secures|unlocks*2|gives} ${gets}`], buyers && [5, `turns {stored wood|my wood|the remaining wood} into ${own ? '{lasting wellbeing|lasting value|a valuable home}' : '{a strong sale|lasting value}'}`], [2, 'pays back the wood and shifts'], buyers && [3, 'meets {strong buyer demand|the waiting buyers}']];
      const W = () => [buyers && [4, 'while {buyers are {waiting*2|bidding}|demand is strong*2}'], [2, 'while I have the wood']], B = [[1, its]];
      // "its lasting wellbeing and strong buyer demand justify the remaining shifts"
      const X = () => [own && buyers && [20, `its ${wb} and {${demand}*4|${value}*2} {justify {the ${rem}{shifts|wood and shift}|finishing it}*4|{beat|outweigh} {another job|other work|another quick sale}*3|make {it|the shifts} worthwhile}`], own && !buyers && [10, `its ${wb} {justifies the ${rem}shifts|{beats|outweighs} {another job|other work}}`], buyers && !own && [14, `its {strong sale value|resale value} {justifies the ${rem}shifts|{beats|outweighs} {another job|other work}|makes {it|the shifts} worthwhile}`], [8, '@S']];
      const lead = f.top ? [[12, 'Building is my @C, and @S'], [5, 'Building houses {is my @C|@P}, and @S']] : [];
      return f.building ? { S, V, B, W, X, A: () => [[20, `I'll {finish*14|continue*2|keep building} ${H}; @X`], [13, `I'll {finish*3|continue} ${H} for @B`], [10, `I'll finish ${H} ${left}; @X`], [6, `I'll finish ${H} {@W*2|and secure ${gets}}`], [3, `I will {finish|keep advancing} ${H}, and @S`],
        [20, `Finishing {${near ? 'the nearly complete house*2|' : ''}this house*3|my house*3|the house*2} @V`], [6, `${n === 1 ? 'One {more |steady |}shift finishes' : `${num(n)} {more |steady |}shifts {will |}finish`} {the house*2|this house|my house} and ${n === 1 ? '{unlocks|secures}' : '{unlock|secure}'} ${gets}`], [3, `I can finish {this|the} house ${left}, and @S`], ...lead] }
        : { S, V, B, W, X, A: () => [[10, `I have {enough wood|the wood*2|the materials*2} {for the first building shift|to start a house}, and @S`], [8, `{I'll start*2|I can start} ${f.homes ? 'another' : 'a'} house {${buyers ? 'while buyers are {waiting|bidding}|' : ''}while the wood is ready|with the wood on hand}; @X`], [6, `{Starting a house|A new house} @V`], ...lead.map(([w, s]) => [w * 2, s])] };
    },
  };

  return {
    // at a gallop it takes less care over its words: nobody can read that fast
    quick: on => { tries = on ? 3 : 24; },
    chance: (a, p) => { speaker(a.id); return rnd() < p; },
    // eat: helpings from now on; why: 'heap' | 'worth' (more) · 'broke' | 'thin' | 'dear' (less) · 'same' (as before)
    table: (a, { v, p, usual, from, eat, why, cash, goal }) => {
      speaker(a.id);
      const EAT = CFG.WELLBEING.EAT, held = v.cash / 100, one = Math.abs(eat - from) === 1, big = eat === 3 ? 'third' : 'second', gain = (EAT[eat] - EAT[from]).toFixed(1), cost = CFG.MEAL * p.food * (eat - from), rot = v.food >= 15, dear = p.food > 1.05 * usual;
      const left = v.food - v.due.food, thin = left < 2 * CFG.MEAL * eat, plenty = v.food > v.reserve.food + 2 * CFG.MEAL, temper = Math.min(3, Math.floor(a.traits.risk * 4)), deep = temper === 0 ? '|my deep food reserve*4' : '';
      const n0 = eat > 1 ? 'two helpings' : 'one helping', X = `{extra helping*7|extra meal*2|extra food*4|${one ? `${big} helping*5` : 'extra helpings'}}`, G = `{steady*7|lasting*3|reliable|extra|recurring} wellbeing{*3| gain*3}`;
      const cheap = '{its {food |modest |}cost*2|the {food|modest|steady} cost*3|more than {idle coins*2|the coins it costs|holding cash}*2|having|buying}', each = '{*4| {each*3|every*2} round*3}';
      if (eat > from) return speak(a, { L: [
        cash > 30 && [22, `I can afford the ${X}{,*2|} and {its|the} ${G} is worth ${cheap}`], cash > 30 && [10, `I can afford {more food|the {extra food*3|${X}}*4} for a {steady*3|lasting*2|reliable|modest} wellbeing gain${each}`], cash > 30 && [6, `I can afford the ${X}, {which|and it} {adds|buys} {steady|lasting} wellbeing${each}`],
        plenty && [16, `I have {plenty of*3|enough*4|ample*3|surplus*2|a buffer of} food, {so|and} the {{extra|${one ? big : 'larger'}} helping*3|extra meal|extra wellbeing} is worth {having|its {modest |}cost|more than letting food rot*2|the food}`], plenty && [9, `My food {stock|reserve|supply} {can support|supports|is ample enough for} {the|an} {extra helping|extra meal}, {which|and it} adds {steady|lasting} wellbeing${each}`],
        cash > 30 && !thin && [6, `My food stock and cash can support ${one ? `a ${big} helping` : 'fuller meals'} for a {reliable|steady|lasting} wellbeing gain`],
        why === 'heap' && [8, `My food {is ample|is more than I need|is rotting faster than I eat it|would otherwise rot}, so I'll {eat {better|more of it}|turn {some|the surplus} into {better meals|a ${one ? big : 'fuller'} helping}} {while it lasts|and gain a little wellbeing}`],
        [14, `The ${X} {costs little {for|relative to|compared with} the {steady|lasting|reliable} wellbeing it {brings|adds}|costs little and {adds|earns|buys} {steady|lasting} wellbeing${each}|is worth its {modest |}{food |}cost for {steady|lasting} wellbeing}`], [5, `{The|This} ${X} buys {a {steady|lasting} wellbeing gain|{steady|lasting} wellbeing} at a {modest|manageable} food cost`],
        [4, `The ${X} costs {about ${coins(cost)} coins|only ${num(CFG.MEAL * (eat - from))} food} {each round |}for {a|the} {steady|lasting} ${gain} wellbeing`], [4, `The extra ${gain} wellbeing {each|every} round is worth {the*2|its} {modest*2|steady|extra} food cost`], thin && [6, `The ${X} is worth {the|its} {steady|lasting} wellbeing, {and|but} I need to keep food {stocked|coming in}`], v.hunger > 0 && [60, `{I need to {stop missing meals|end the missed meals|stop going hungry}|I want to stop missing meals|I have ${v.hunger > 1 ? `missed ${v.hunger} meals {running|in a row}` : 'just missed a meal'}}, {and|so} ${n0} {will help once I find food|is what I am aiming for|is worth paying for}`],
      ] }, [10, 20]);
      const n = eat > 1 ? 'two helpings' : '{one helping*12|a single helping}', s = eat > 1 ? '' : 's', es = eat > 1 ? '' : 'es', L = `{food*3|my food*4|my food stock*2|my food reserve*5|my reserve*3|my {thin|small} {food reserve*2|food stock}*${thin ? 5 : 0}${deep}}`;
      const W = left < CFG.MEAL ? [[1, 'until I can find more food']] : [[5, `while still {giving|earning} {steady|decent|solid|reliable} {meal |}wellbeing`], [6, 'while {keeping|preserving} a {positive|steady|full|reliable} meal{*2| each round}'], [6, 'while keeping me fed'], v.hunger > 0 && [4, 'while I get past the hunger']];
      const K = [[6, 'while {keeping|preserving} a {positive|steady|full|reliable} meal{*2| each round}'], v.hunger > 0 && [4, 'while I get past the hunger']];
      const U = [[6, 'until I {can |}{rebuild {it|my reserve|a safe reserve|supplies}|restock}'], [5, 'while I rebuild {my reserve|supplies|stock}'], [2, 'until {food is easier to get|my stores recover|I have a buffer again}'], [2, 'while I {earn more|build income}']];
      const M = [[4, 'until {I have coins again|my earnings recover|I can afford more}'], [4, 'while I {rebuild|build up} {cash|my cash}'], [2, `while {cash is tight|money is short}`]];
      if (why === 'same') return speak(a, { W, K, U, M, L: eat === 1 ? [
        [16, `One helping {preserves*3|protects*2|stretches} ${L} {@W*2|@U}`], [12, `I'll keep {meals modest*3|my meals small|to one helping*2} {@U*3|while I {save for|put coins toward} ${goal}}`], [8, `One helping {is affordable|keeps {food|meal} costs {low|manageable}} {@U|@W}`], thin && [8, `One helping is {enough|all I need} {@U*2|while food is {thin|tight}}`], cash < 30 && [8, `One helping is {affordable|enough} @M`],
      ] : eat === 2 ? [
        [16, `Two helpings {give*4|already give*3|keep|preserve} {me |}{steady*3|solid*2|strong*2|reliable} {meal |}wellbeing {without {draining|stretching|straining} {my {food |}reserve|my food stock}*3|without wasting food*2|at a {modest|manageable} cost}`], [10, `Two helpings {are|give} {the best|a good} {balance|value} {while I keep food {stocked|in reserve}*2|for my food and coins}`],
        [7, `Two helpings {already |}{give|bring} most of the {meal|eating} benefit, {and|so} a third {adds little|is not worth its cost}`], plenty && [8, `Two helpings are {affordable|easy to keep up} {with|while I have} {plenty of|ample|enough} food {in reserve|in stock|on hand}`], thin && [6, `Two helpings {are|remain} worth {it|the food}, {but|and} I need to {rebuild|restock} my {food |}reserve`],
      ] : [[10, `Three helpings {give the best meal wellbeing|give {me |}the most {meal |}wellbeing|keep my meals at their best}{ and I can {afford|supply} them*${cash > 30 ? 3 : 0}| each round}`], plenty && [10, `My food {stock|reserve|supply} {can support|supports|covers} three helpings {each round|for now}{*2| while it lasts}`]] }, [9, 20]);
      return speak(a, { W, K, U, M, L: why === 'broke' ? [
        [7, `${held > 20 ? '{My {coins are|cash is} {tied up|committed}|{Most|Much} of my cash is {spoken for|bid on goods}}' : '{My cash is {low*2|nearly gone}|I\'m {short of coins|low on cash}*2|I have few coins left}'}, so ${n} {${eat > 1 ? 'are' : 'is'} enough|keep${s} me fed} {for now|@M}`], [6, `I'll {eat ${n}|cut meal costs|trim {my |}meals|cut back to ${n}} @M`], [6, `${n} {preserve${s}*2|save${s}} {cash*2|coins|food and cash} {@W|@M}`], [3, `I need to keep {meals|my meals} affordable @M`], [4, `I'll eat ${n} to {preserve|save} cash and {stretch ${L}|keep a steady meal}`],
      ] : why === 'thin' ? [
        [28, `${n} {stretch${es}*8|preserve${s}*4|protect${s}*3} ${L} {@W*3|@U*2}`], [14, `My {food reserve*4|food stock*2|food|food buffer} is {thin*4|low*2|running low}{*4| after rot*${rot ? 2 : 0}}, so {I'll eat ${n}*3|${n} {preserve${s}|protect${s}|stretch${es}} it*3|I'm {cutting back|dropping} to ${n}*2} {@U|for now}`],
        [10, `I'll {stretch*5|protect|conserve*2|preserve} ${L} {with ${n} |}{@U*2|@K*4}`], [10, `I'll eat ${n} {for now |}{to {stretch|protect|preserve} ${L}|so ${L} lasts} {@U|@K}`], [6, `I'm short on food, so {I'll eat ${n}|${n} {protect${s}|stretch${es}} what I have|I'll cut back} @U`], v.food < CFG.MEAL && [8, `I have {no|almost no|too little} food {in reserve|on hand}, so {I'm cutting back to ${n}|${n} is safer*${eat > 1 ? 0 : 1}|I'll eat ${n}} @U`],
      ] : [
        [10, `The {extra helping|extra food|${from === 3 ? 'third' : 'second'} helping} costs {too much|more than it is worth} {right now*2|at this price|}{, so I'll eat ${n} {@K|for now}|, so ${n} {preserve${s}|stretch${es}} food @W}`], dear && [16, `Food is {expensive|costly|dearer than usual}, so ${n} {preserve${s}|save${s}} {cash|coins|food and cash} @W`], [20, `${n} {preserve${s}*3|stretch${es}*4|protect${s}} {${L}*3|food and cash} @W`],
        [8, `I'll {cut|trim} {meal costs*2|my meals} {while food is {expensive|costly}*${dear ? 2 : 0}|and keep {the |}cash for ${goal}*2|until food is cheaper}`], plenty && [12, `I have {enough food*3|plenty of food|ample food}{*3| for now*3| in reserve}, {and*3|but|so} ${n} {leave${s}|will leave} more to sell`], plenty && [9, `${n} free${s} {food|more food} {for market|to sell} @W`],
        [8, `${n} keep${s} {me fed|my meals {steady|positive}} {for less|at a lower cost} while {I {put|save} {coins|cash} toward ${goal}|food costs this much}`], plenty && rot && [8, `My food {reserve |stock |}is ample but rots, so ${n} {preserve${s} {more of it|a reserve}|avoid${s} waste} @W`],
      ] }, [10, 20]);
    },

    // what: 'net' | 'house' (the whole sum it lacks) | 'bid' (what the bank will give towards one) | 'keep' (food, fire and materials)
    borrow: (a, { gap, what, homes }) => {
      speaker(a.id);
      return speak(a, { L: what === 'net' ? [
        [3, `I'll borrow {against {my spare goods|what I own} |}for a net, {which should|since it should} pay back {in stronger catches|through bigger catches}`], [2, `A {small|modest} loan {buys|gets} me a net, and {bigger|stronger} catches should {repay it|pay it back}`], [1, `Fishing without a net costs me more than a loan of ${coins(gap)} would`],
      ] : what === 'keep' ? [
        [5, `A {small|modest} {secured |}loan {gives me|provides} {enough |}{cash|coins} {for|to buy} {food and wood*3|essentials|essential food and fuel} {without {selling|giving up} what I own|until {my work pays|I have goods to sell}}`], [4, `I'm {short of|out of} coins, so I'll borrow against {my spare goods|what I own} {to {buy|cover} food and wood|to keep eating and working}`],
        [3, `I'll {use|take} a {small|modest} {bridge |}loan to {keep {working|food and fuel} {going|covered}|get through until {my work pays|I sell something}}`], a.traits.risk > 0.6 && [3, `I'll borrow against {idle|spare} goods to {fund|finance} my {next|coming} work and keep {fed|meals covered}`],
      ] : what === 'bid' ? [
        [4, `I'll borrow against {idle|spare} goods to {strengthen|raise|help fund} my {house bid*3|bid for a house}`], [3, `I'm {taking|using} {a small loan|the credit I can get} {now |}toward a {lasting |}house {rather than {wait|save slowly}|that pays wellbeing every round}`], [2, `My {idle|spare} goods can back a small loan {toward|for} {a house|a better house bid}`],
      ] : [
        [3, `I'll borrow {the {rest|difference} |}against what I own to {buy ${homes ? 'another' : 'my first'} house|strengthen my house bid}, and {repay|pay it back} from {my earnings|steady work}`], [3, `A {modest|secured} loan {closes the gap|covers what I am short} for ${homes ? 'another' : 'a first'} house and its lasting wellbeing`], a.traits.risk > 0.6 && [3, `I'm borrowing against {idle|spare} goods to bid {strongly|now} for a house rather than {wait|save slowly}`], a.traits.risk <= 0.6 && [3, `I can carry a {small|modest} loan, and a house {earns|gives} wellbeing every round`],
      ] }, [9, 20]);
    },

    // Orders carry a reason too: the island's feed and the log both show it.
    order: (a, { side, good, price, quantity, v, p, cash, woodFor, making, pressed, strapped }) => {
      speaker(a.id);
      const g = { house: 'houses', net: 'nets', smoked_fish: 'smoked fish' }[good] ?? good, last = p[g], b = v.book[g], homes = v.homes, r = price / last;
      const near = r > 1.25 ? '{well|far} over the last price' : r < 0.75 ? 'well under the last price' : r > 1.03 ? '{a little|slightly} over the last price' : r < 0.97 ? '{a little|just} under the last price' : '{near|at about} the last price', eager = b.wanted > b.sold && b.wanted > 0, slow = (v.sellThrough[g] ?? 1) < 0.6;
      const next = { craft_net: '{my next|another} net', build_house: v.building != null ? '{the next building shift|my unfinished house|the house I am building}' : '{the first building shift|a new house}', smoke_fish: '{the next batch of fish|smoking|smoking more fish}' }[making] ?? 'my work';
      const L = {
        'buy food': () => [v.hunger > 0 && [14, `I'm {hungry|already hungry|hungry again} {and need food {on hand|for the next meal|now}|, so {securing a meal|the next meal} comes first}`], v.hunger > 0 && [6, 'I need food after {missing a meal|going hungry}{*2|, bidding @N}'], [9, 'I need food for {the next meal|my next meals|coming meals|meals after this round}{*2|, bidding @N}'], [6, '{Rebuild|Refill|Restore|Replenish|Top up} my {food|meal} {reserve|stock}{*2|; bid @N}'], [5, '{Keep|Secure} {meals|my meals|the next meals} {covered|supplied|in reserve}{*2|; bid @N}'],
          making === 'smoke_fish' && [8, 'I need food {for the next batch|to smoke|for meals and smoking}{*2|, bidding @N}'], eager && [6, 'Food {is short|is scarce|sold out}, so I bid @N to {secure|get} {some|my meals|a meal}'], [3, `I am ${num(quantity)} food short of {the|a} {reserve|stock} I {like|want} to {keep|hold}`]],
        'buy wood': () => [v.cold > 0 && [12, 'I need wood to {relight my fire|get warm again|end the cold}{*2|, bidding @N}'], woodFor > 0 ? [14, `I need {the |}wood for ${next}{*3|, bidding @N}`] : [9, `I need {wood|fuel} for {the fire|warmth|my fire${homes ? '|the fire and house upkeep*3' : ''}}{*2|, bidding @N}`], woodFor > 0 && [4, `{Stock up on|Secure} {wood|materials} for ${next}`], [4, '{Keep|Hold} {fuel|firewood|some wood} in {reserve|stock}{*2|; bid @N}'], eager && [3, 'Wood is {short|scarce}, so I bid @N to {secure|get} some']],
        'buy net': () => [[7, `A net ${CFG.TASKS.gather_food.netYield >= 1.9 * CFG.TASKS.gather_food.yield ? '{doubles|roughly doubles|greatly improves}' : 'improves'} my {catch|fishing catch} {for|over} several shifts{*2|, so I bid @N}`], [5, 'I need a net {to fish well|for {stronger|better} catches|to keep fishing worthwhile}{*2| and will pay @N}'], [6, '{A|This} net {should|will} {pay for itself|pay back} {over several shifts|through bigger catches|in extra food}{*2|, so I bid @N}'], eager && [4, 'Nets are {scarce|short}, so I bid @N {to get one|for one}']],
        'buy smoked_fish': () => r >= 1 ? [[8, 'A piece of smoked fish {adds|gives} {strong|good|extra} wellbeing{*2|, so I bid @N}'], [5, 'I want {smoked fish|a piece} for its wellbeing{*2|, bidding @N}'], [4, '{Keep|Hold} {a piece of|some} smoked fish in stock for {its|the} wellbeing'], eager && [5, 'Smoked fish is {scarce|short}, so I bid @N to {get|secure} {one|a piece}']] : [[3, "I'd {like|take} {a|one} {smoked fish|piece} for its wellbeing, but only at {a fair|my own|a low} price"], [3, 'Smoked fish {adds|gives} {strong|good|extra} wellbeing {if I can get it cheaply|at the right price|, but I will not pay the going price}'], [2, 'I {want|value} the wellbeing {boost|bonus}, but my {coins|cash} {matter more|have better uses} at {this|the going} price']],
        'buy house': () => [[10, `A {${homes === 1 ? 'second house*3|house' : homes ? 'house|further house' : 'first house*3|house*2'}} {gives|earns|pays|adds} {lasting*3|steady} wellbeing{*2|, and {builders need to see {a buyer|my bid}|my coins earn none${cash >= price ? '|I have cash to bid with' : ''}}*3| every round|, so I bid @N}`], [5, `A house's lasting {wellbeing*3|comfort} is worth {this bid|{buying|bidding} @N|{more|far more} than {idle coins|idle cash}}`], [3, `I want ${homes ? 'another' : 'my first'} house {for its {lasting|steady} wellbeing|more than {idle|spare} coins}{*2|, bidding @N}`], b.wanted > 2 && [4, `{Others|Other buyers|${num(b.wanted)} buyers} {are bidding|want houses} too, so I bid @N{*2| for lasting wellbeing}`]],
        'sell food': () => [[8, '{Sell|Offer} {the|my} surplus {food |}{before it rots*2|and keep {enough for meals|a meal reserve}*2}{*2|, asking @N}'], [6, 'I have more food than {I can eat before it rots|my meals need}{*2|, so I ask @N}'], eager && [5, 'Food demand is strong, so I can sell {my|the} {surplus|extra}{*2| @N}'], slow && [6, 'Food is {selling slowly|oversupplied}, so I ask @N to {clear|move} {the|my} surplus'], cash < 8 && [7, 'I need {coins|cash}, so I am selling {what food I can spare|spare food}'], [3, "I'd rather {sell|clear} {spare|surplus} food than let it rot{*2|, asking @N}"]],
        'sell wood': () => [[8, '{Sell|Offer} {surplus|spare|extra} wood @N{ and keep {my|a} reserve|}'], [5, 'I can {sell|spare} this wood {and still keep {the fire|my fire} going|and keep a reserve for the fire}'], [4, 'Turn {surplus|spare} wood into {coins|cash}{*2|, asking @N}'], slow && [7, 'Wood is {oversupplied|selling slowly}, so I ask @N to {clear|move} {some|my surplus}'], eager && [5, '{Buyers want wood|Wood is wanted}, so I {am selling|can sell} my surplus{*2| @N}'], r > 1.12 && [40, "I'm asking {more than|well over} the last price because wood keeps {and can wait|while I wait for a better market}"], cash < 8 && [6, 'I need {coins|cash}, so I am selling {spare wood|what wood I can spare}']],
        'sell net': () => [[6, '{I can spare a net|I can sell this net}{*2|, asking @N}'], [5, 'Turn {a|this} net into {coins|cash}{*2| @N}'], eager && [9, '{Fishers are bidding for nets|Nets are {scarce|wanted}}, so I can sell {one|mine}{*2| @N}'], cash < 30 && [7, 'I need {coins|cash} more than {a|this} net']],
        'sell smoked_fish': () => [[8, `{Sell|Offer} {spare|extra|surplus} smoked fish @N{ and keep some for myself|}`], [6, 'I have more smoked fish than I need{*2|, so I ask @N}'], eager && [6, 'Buyers want smoked fish, so I can sell {my|the} {extra|surplus}{*2| @N}'], slow && [5, 'Smoked fish is selling slowly, so I ask @N'], cash < 30 && [6, 'I need {coins|cash}, so I am selling spare smoked fish']],
        'sell house': () => [pressed && [20, 'I need to sell a house {to cover my loan|before the loan comes due}'], strapped && [14, 'I need coins, so I am selling {a house|one of my houses}{*2| @N}'], homes > 1 && [6, `I can spare one of my ${num(homes)} houses{*2| @N}`], [5, '{Sell|Offer} {the|this|my} finished house @N{*2| to fund {my next work|the next one}}'], eager && [6, 'Buyers are {waiting|bidding} for houses, so I can sell {one|this one}{*2| @N}']],
      }[`${side} ${good}`];
      return L && speak(a, { L, N: [[1, near]] }, [5, 18]);
    },

    // x: everything decide() weighed for the shift (stub.mjs). The case it falls in picks the frames.
    shift: (a, x) => {
      speaker(a.id);
      const { v, p, why, pick, short, from, trade, loan, deal, pressed, strapped } = x, owed = v.debtNow / 100;
      const f = facts(a, x), own = claims(f, pick), J = SUBJECT[pick];
      Object.assign(f, { top: own.top, best: own.best, far: own.far });
      const T = JOBS[pick](f, { ...x, owed }), lists = { ...T, C: own.C, P: own.P }, does = pick === 'gather_wood' ? '{woodcutting*3|cutting wood}' : DOING[pick], DO = { gather_food: 'fish', gather_wood: 'cut wood', craft_net: 'make a net', smoke_fish: 'smoke fish', build_house: 'build' }[pick];
      const say = L => speak(a, { ...lists, L });

      if (why === 'hungry') return say([
        [5, `I need food {urgently|now|on hand} {after {${v.hunger > 1 ? `${num(v.hunger)} missed meals` : 'missing a meal|a missed meal'}|going hungry}|to {end this hunger|stop the missed meals}}, and fishing {is my @C|is the {surest|quickest} way to {get it|eat}|@P}`],
        [4, `I'm hungry {and {out of|nearly out of} food|with {almost |}nothing {in reserve|to eat}}, so {I'll fish {to {secure|cover} the next meal|before anything else}|fishing comes first}`], [3, `I need to {end {the|these} missed meals|stop going hungry}, and {today's catch|a catch today|fishing} {puts food on the table|will cover the next meal|feeds me directly}`],
        x.cash > 8 && [3, `The market has too little food to buy, so I'll {fish|catch my own} to {end this hunger|cover the next meal}`], x.cash <= 8 && [3, `I have {few|too few} coins to buy food, so fishing is the {quickest|surest} way to feed myself`]]);
      if (why === 'cold') return say([
        [5, `I need wood {urgently|now|immediately} ${f.homes ? '{to relight {my|the} fire*2|for warmth|for warmth and house upkeep*2}' : '{to relight {my|the} fire|for warmth}'}, and {cutting it {myself |}is the {surest|quickest} way|woodcutting {is my @C|@P}}`], [3, `My fire is out, so I'll cut wood to {get warm|relight it}{ and rebuild my reserve|}`], [2, `I need {fuel|firewood} to {end the cold|stay warm}, so I'll cut {wood|it myself|my own}`]]);
      if (short) {
        const n = short.wood, m = short.food, lack = [n && `${num(n)} more wood`, m && `${num(m)} more food`].filter(Boolean).join(' and '), next = { craft_net: '{the|my} next net', build_house: f.building ? 'my unfinished house' : 'the first building shift', smoke_fish: '{the next batch of fish|smoking}' }[short.of];
        const to = { craft_net: `to {craft|make} {a|another|the next} {net*3|valuable net|profitable net*${f.pays('craft_net') ? 2 : 0}}`, build_house: f.building ? `{to {finish {my*3|the} {house*4|valuable house*2|profitable house*${f.pays('build_house') ? 2 : 0}}*${v.buildShifts > 1 ? 0 : 3}|continue {my|the} house build*2|keep building}*3|for the next building shift*2}` : 'to start {a|the next} house', smoke_fish: '{for {smoking*2|{the next|another} batch|more smoked fish}|to {keep smoking|smoke {fish|another batch|more fish}}}' }[short.of];
        const toV = { craft_net: 'to {craft|make} {another|the next} net', build_house: f.building ? 'to {finish my*3|continue the} house' : 'to start {a|the next} house', smoke_fish: 'to {keep smoking|smoke fish}' }[short.of];
        const whole = short.of === 'build_house' && f.building ? `to finish {my*3|the} {house*4|valuable house*2|profitable house*${f.pays('build_house') ? 2 : 0}}` : to;
        const pay = own.sure[short.of] > own.sure[pick] && own.sure[short.of] > 0, that = { craft_net: 'crafting', build_house: 'building', smoke_fish: 'smoking' }[short.of];
        if (pick === 'gather_wood' && n) return say([
          [9, `I need {${num(n)} more|more|${num(n)} more} wood ${to}, and {woodcutting*2|cutting} {is the {surest|quickest} way to get it|fills the gap|keeps {the fire|my fire} going too|{is my @C|@P}*3}`], [14, `I need {wood*3|materials|a little more wood*${n < 7 ? 2 : 0}} {${to}|${whole}}, and {@S|{woodcutting|cutting} {is my @C|@P}*2}`], [9, `I need {wood|materials} ${toV} and {keep {my|the} fire {lit|going|supplied}|cover ${f.fire}}`],
          [5, `I'm ${num(n)} wood short {of|for} ${next}, so I'll cut {some|what I need} {this shift|now|before the next one}`], pay && [6, `I need wood {for|to get back to} ${that}, which pays {better|more} than {cutting|woodcutting|selling it}`], [4, `I'll cut wood {for|toward} ${next} {and keep the fire supplied|@W|rather than wait for {a seller|the market}}`], f.building && [4, `My unfinished house needs {${num(n)} more|more} wood, so I'll cut {it|some} {this shift|now|myself}`]]);
        const thing = n ? 'the wood' : 'the food', wait = x.ordered ? `{while I wait for ${thing}|meanwhile|until ${thing} {arrives|comes in}}` : `{for now|meanwhile|until I can get ${thing}}`;
        return say([
          [8, `${J} {is my @C|@P} ${x.ordered ? 'while I wait for' : 'until I have'} {${lack}|{the|enough} ${n ? 'wood' : 'food'}} ${to}`], [7, `I need ${lack} ${to}, so {${does} {fills|can fill} this shift|I'll ${DO} ${wait}}`], x.short.how === 'earn' && x.cash < 25 && [8, `I need {coins|cash|income} for the ${n ? 'wood' : 'food'} ${to}, and ${does} {is my @C|@P}`],
          [5, `I'm {still |}short of ${n ? '{wood|materials}' : 'food'} for ${next}, so ${does} {fills {this shift|the gap}|keeps me earning ${wait}|earns {something|coins} ${wait}}`], [46, `${J} {is my @C*4|@P}, and @S`], [12, `${J} {is my @C|@P} and @V`], pick === 'gather_food' && m && [9, `I need {${num(m)} more|more} food {for smoking|${to}}, and fishing is the {surest|quickest} way to {supply|get} it`]]);
      }
      // now and then something else about its life is the news
      const news = [];
      if (pressed) news.push([14, `My loan is {due soon|coming due} and I cannot cover it, so {I'm selling|I'm giving up} ${v.homes > 1 ? 'a house' : 'my house'} and ${DOING[pick]} {for income|to raise cash}`]);
      else if (loan && loan !== 'repaid') news.push([10, `I {have borrowed|borrowed} {for|toward} ${{ net: 'a net', keep: '{food and materials|essentials}' }[loan] ?? 'a house'}, {and|so} ${does} {is my @C|will {help repay it|pay it back}}`], [6, `${J} {is my @C|@P}, and I now have a loan to repay`]);
      else if (loan === 'repaid') news.push([7, `{My loan is|The loan is} {cleared|repaid|paid off}, {so|and} ${does} {is my @C|now earns for me alone}`], [4, `${J} {is my @C|@P}, and clearing my loan leaves me free to {save|build my reserves}`]);
      else if (v.debt && v.dueIn <= 5) news.push(x.cash < owed ? [7, `${J} {is my @C|@P}, and I need {cash|coins} before my loan comes due`] : [2.5, `${J} {is my @C|@P}, and my cash {already |}covers the loan {when it comes due|coming due}`]);
      if (strapped && !pressed) news.push([9, `I'm short of coins, so I'm selling {a house|one of my houses} {while ${does} {rebuilds my cash|brings in {income|more}}*3|and ${DOING[pick]} for {income|cash}}`]);
      if (why === 'change' && from !== pick) {
        const g = GOOD[from], was = { gather_food: 'fishing', gather_wood: '{woodcutting|cutting wood}', craft_net: '{making nets|net-making}', smoke_fish: 'smoking', build_house: 'building' }[from];
        if (own.sure[pick] > own.sure[from]) news.push([13, `${J} {{now pays|pays} {better|more}|now earns more} than ${was}{*3| for me}, and @S`], pick === 'gather_food' && f.thin && [6, `I need food {for my meals|on hand}, and fishing {now |}pays better than ${was}`]);
        if ((v.sellThrough[g] ?? 1) < 0.65) news.push([12, `${g} {${g === 'nets' || g === 'houses' ? 'are' : 'is'} {selling slowly*2|hard to sell|piling up unsold}|${g === 'nets' || g === 'houses' ? 'have' : 'has'} few buyers} {now|lately|}, so {${does} is the better {shift|use of my time}*2|I'll ${DO} instead*2|${does} makes more sense}`]);
        if (own.sure[from] <= 0) news.push([6, `${was} no longer pays, {so|and} ${does} is {my @C|the better living}`]);
      }
      if (v.hunger > 0 && pick !== 'gather_food') news.push([5, `I'm {short on|low on} food, {but|and} ${does} {is my @C and {can pay for|will buy} meals|earns what I need to buy {meals|it}}`]);
      if (x.catches < 3 && pick !== 'gather_food') news.push([5, `Fishing brings in {almost nothing|very little} now, {so|and} ${does} {is my @C|makes more sense}`]);
      if (x.catches < 3 && pick === 'gather_food') news.push([14, `{Catches are poor|Fishing brings in little now}, but I need {whatever food I can get|food for my meals|the food}`]);
      if (deal === 'hold' && pick !== 'gather_wood') news.push([2, `${J} {is my @C|@P} while my spare wood waits for a better price`]);
      // the common case: a claim about the work and a second reason. A house in hand speaks for itself.
      // (one with nothing better to claim than a steady trade talks more about what it needs)
      const house = pick === 'build_house', C = house ? 0.04 : own.top ? 1 : own.best ? 0.6 : 0.35, P = house ? 0.04 : own.top ? 1 : 1.6, frames = T.A().filter(Boolean), sum = frames.reduce((t, l) => t + l[0], 0), rest = { gather_food: 44, gather_wood: 62, smoke_fish: 60, craft_net: 45, build_house: 150 }[pick];
      return say([...news,
        [52 * C, `${J} {is*30|remains} my @C, and @S`], [15 * C, `${J} is my @C and @V`], [15 * P, `${J} @P, and @S`], [10 * P, `${J} @P and @V`], [7 * C, `${J} {is my @C|@P}; @S`], [4 * C, `${J} is my @C @W`],
        !own.top && !house && [9, `${J} @V, and @S`], !own.top && !house && [5, `${J} @V @W`],
        ...frames.map(([w, s]) => [w / sum * rest, s])]);
    },
  };
}
