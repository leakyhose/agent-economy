// The front door. It serves the site and gives every visitor a village of their own.
//
// A visitor is a cookie. Their /start opens a game (game.mjs), a process of its own, and from then on every
// API call they make is passed to that process and no other, so nobody can stop, pause, tune
// or read somebody else's village. All the villages share one Solana validator: each has a
// ledger, a mint and purses of its own on it.
//
//   HOSTED=1             the public site (see game.mjs): no key of its own, idle villages are stopped
//   MANAGED_VALIDATOR=1  the validator is this process's child. It costs a core and ~90 MB of
//                        ledger a minute, so it runs only while somebody's village does, or
//                        somebody is at the menu and about to start one.
//   MAX_GAMES=8          villages running at once
//   IDLE_MS=120000       how long a village outlives its last open tab (0 = for ever)
//   WARM_MS=300000       how long a next village is kept ready after the last sign of anybody at the menu
//   KEEP_RUNS=3          saved runs to keep on a small disk (0 = all of them)
//
// RUN_SECONDS or RUN_ROUNDS is headless: no door, one village, a summary, exit.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { fork, spawn, spawnSync } from 'node:child_process';
import { CFG, ROOT } from './config.mjs';
import { MAX_AGENTS } from './chain.mjs';
import { providerNames, hasEnvKey, offered } from './brains/providers.mjs';
import { snapshot as tunableSnapshot } from './tunables.mjs';

if (CFG.RUN_SECONDS || CFG.RUN_ROUNDS) await import('./game.mjs');
else openDoor();

function openDoor() {
  const HOSTED = process.env.HOSTED === '1', MANAGED = process.env.MANAGED_VALIDATOR === '1';
  const num = (name, dflt) => { const v = parseInt(process.env[name], 10); return Number.isFinite(v) ? Math.max(0, v) : dflt; };
  const MAX_GAMES = num('MAX_GAMES', 8) || 1, KEEP_RUNS = num('KEEP_RUNS', 0), MAX_ROUNDS = num('MAX_ROUNDS', 0);
  const IDLE_MS = num('IDLE_MS', HOSTED ? 120_000 : 0);
  const READ_MS = 30 * 60_000;                               // how long a finished one stays open to read
  const LIFE_MS = HOSTED ? 60 * 60_000 : 0;                  // a village on somebody's key, or one left paused, ends after this; a scripted one plays on while a page is open on it
  const DISK_LOW = num('DISK_LOW_MB', 1000) * 1e6;           // room there must be left where the ledger is kept
  const WARM_MS = num('WARM_MS', 5 * 60_000), REST_MS = 60_000;   // what is kept ready after the last sign of somebody at the menu, and after a village ends

  // ---- the games --------------------------------------------------------------------
  // Every village is a process: { child, port, ready, starting, dir, streams, seen, since, warm }. `dir` is
  // the run being written, so a game with one is a game with a village running. A visitor has one to look
  // at (`games`) and, while they are at the menu, the next one, made ready before they ask for it (`nexts`).
  const procs = new Set(), games = new Map(), nexts = new Map();      // the maps are by visitor id
  const running = () => [...procs].filter(g => g.dir || g.starting).length;

  function openGame(id) {
    const g = { starting: false, dir: null, streams: new Set(), seen: Date.now(), since: Date.now(), warm: Date.now(), port: 0 };
    g.child = fork(path.join(ROOT, 'backend/src/game.mjs'), { cwd: ROOT });
    g.ready = new Promise((resolve, reject) => {
      g.child.on('message', m => {
        if (m.port) { g.port = m.port; resolve(g); }
        if ('paused' in m) g.paused = m.paused ? Date.now() : 0;
        if ('running' in m) { g.dir = m.running; g.since = Date.now(); g.endless = !!m.endless; g.paused = 0; if (!g.dir) { pruneRuns(); keepValidator(REST_MS); } }
      });
      g.child.on('error', reject);
      g.child.on('exit', code => {
        reject(new Error(`the village process exited (${code})`));
        procs.delete(g); keepValidator(REST_MS);
        for (const map of [games, nexts]) if (map.get(id) === g) map.delete(id);
      });
    });
    g.ready.catch(() => {});
    procs.add(g);
    return g;
  }
  /** A call of the door's own to a game: { status, body }. */
  const ask = (g, method, route, body) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: g.port, path: route, method }, res => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', d => { text += d; }); res.on('error', reject);
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(text) }); } catch (e) { reject(e); } });
    });
    r.on('error', reject); r.end(body && JSON.stringify(body));
  });
  const full = () => { try { const { bavail, bsize } = fs.statfsSync(LEDGER_TMP); return bavail * bsize < DISK_LOW; } catch { return false; } };
  const stopGame = g => ask(g, 'POST', '/stop?saved').catch(() => {});
  async function closeGame(g) {
    if (g.closing) return;
    g.closing = true;
    if (g.dir) await Promise.race([stopGame(g), new Promise(r => setTimeout(r, 30_000))]);   // so the run is saved
    g.child.kill();
  }
  setInterval(() => {
    const now = Date.now();
    for (const g of nexts.values()) if (now - g.warm > WARM_MS) closeGame(g);
    // The ledger grows as long as anybody plays, and a full disk takes everything on the machine with it.
    if (validator && full()) { console.error('the disk is nearly full: every village is stopped, and the ledger goes'); keepUntil = 0; for (const g of procs) if (g.dir) stopGame(g); }
    if (validator && now > keepUntil && !running()) stopValidator();
    for (const g of games.values()) {
      // gone, or still looking at a village that finished a good while ago
      const left = IDLE_MS && (!g.streams.size && now - g.seen > IDLE_MS || !g.dir && now - g.since > READ_MS), since = g.endless ? g.paused || now : g.since, old = LIFE_MS && g.dir && now - since > LIFE_MS;
      if (left) closeGame(g);
      else if (old) stopGame(g);
    }
  }, 5000).unref();

  // Somebody is at the menu: whatever a village needs that takes time is made ready before they press
  // Start. The page says so when the menu opens, when the number of villagers changes, and as long as
  // there is somebody at it (a page left open says nothing, and after WARM_MS it is let go).
  async function warm(id, agents) {
    const up = startValidator();
    keepValidator(WARM_MS);
    up.catch(() => {});                                      // a start will ask again, and answer for it
    if (!Number.isInteger(agents) || agents < 1 || agents > MAX_AGENTS) return;
    let g = nexts.get(id);
    if (!g || g.closing) {
      if (starting.has(id) || procs.size >= MAX_GAMES * 2) return;
      nexts.set(id, g = openGame(id));
    }
    g.warm = Date.now();
    if (g.agents === agents) return;
    g.agents = agents;
    try {
      const [dials] = await Promise.all([dialsFrom(games.get(id)), g.ready, up]);
      if (g.agents === agents && nexts.get(id) === g) g.child.send({ prepare: { agents, dials } });
    } catch { g.agents = null; }
  }
  // What somebody set for their next village in the settings of the one they have.
  const dialsFrom = async g => {
    if (!g || g.closing) return {};
    const all = (await ask(g, 'GET', '/tunables').catch(() => null))?.body.tunables ?? [];
    return Object.fromEntries(all.filter(t => !t.live && t.moved && t.key !== 'AGENTS').map(t => [t.key, t.value]));
  };

  // Oldest first, and never one that is still being written.
  function pruneRuns() {
    const runs = path.join(ROOT, 'runs');
    if (!KEEP_RUNS || !fs.existsSync(runs)) return;
    const live = new Set([...procs].map(g => g.dir && path.basename(g.dir)));
    for (const d of fs.readdirSync(runs).filter(d => !live.has(d)).sort().slice(0, -KEEP_RUNS))
      fs.rmSync(path.join(runs, d), { recursive: true, force: true });
  }

  // ---- the validator, shared --------------------------------------------------------
  const LEDGER_TMP = path.join(process.env.TMPDIR || '/tmp', 'village-validator');
  let validator = null, keepUntil = 0;                      // { child, up }; and when it may go, if nobody is playing
  const keepValidator = ms => { keepUntil = Math.max(keepUntil, Date.now() + ms); };
  function startValidator() {
    if (!MANAGED) return Promise.resolve();
    if (validator) return validator.up;
    fs.rmSync(LEDGER_TMP, { recursive: true, force: true });
    fs.mkdirSync(LEDGER_TMP, { recursive: true });
    const child = spawn('bash', [path.join(ROOT, 'backend/scripts/validator.sh')],
      { env: { ...process.env, TMPDIR: LEDGER_TMP }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const v = validator = { child };
    v.up = new Promise((resolve, reject) => {
      let out = '';
      const fail = why => { if (validator === v) stopValidator(); reject(new Error(why)); };
      const timer = setTimeout(() => fail(`the validator did not come up in 120s: ${out.slice(-300)}`), 120_000);
      const on = d => { if (out.length < 20_000) out += d; if (/validator on /.test(out)) { clearTimeout(timer); resolve(); } };
      child.stdout.on('data', on); child.stderr.on('data', on);
      child.on('exit', code => {
        clearTimeout(timer);
        if (validator !== v) return;                         // stopped on purpose
        console.error(`the validator exited (${code}):\n${out}\n${validatorLog()}`);
        fail(`the validator exited (${code})`);
        for (const g of procs) if (g.dir) g.child.kill();       // every ledger went with it
      });
    });
    v.up.then(() => console.log('validator up'), () => {});
    return v.up;
  }
  // the validator's own log (it runs --quiet): the last lines, for an error that says why
  function validatorLog() {
    try {
      const f = fs.readdirSync(LEDGER_TMP).map(d => path.join(LEDGER_TMP, d, 'validator.log')).filter(f => fs.existsSync(f)).at(-1);
      const lines = fs.readFileSync(f, 'utf8').split('\n'), bad = lines.filter(l => /ERROR|WARN|panic|error|Unable|failed/i.test(l));
      return (bad.length ? bad : lines).slice(-25).join('\n');
    } catch (e) { return `no validator log (${e.message})`; }
  }
  function stopValidator() {
    if (!validator) return;
    try { process.kill(-validator.child.pid, 'SIGTERM'); } catch { /* already gone */ }
    validator = null;
    for (const g of nexts.values()) g.child.kill();              // whatever was laid for them was on it
    fs.rmSync(LEDGER_TMP, { recursive: true, force: true });     // gigabytes after a long run
  }
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
    for (const g of procs) g.child.kill();
    stopValidator();
    process.exit(0);
  });
  if (MANAGED) {                     // what the container can give a validator, said once at boot
    const sh = c => { try { return String(spawnSync('bash', ['-lc', c], { encoding: 'utf8' }).stdout).trim(); } catch (e) { return e.message; } };
    console.log(`validator host: ${sh('solana-test-validator --version 2>&1 | head -1')} · files ${sh('ulimit -n')} (hard ${sh('ulimit -Hn')}) · ${sh('nproc')} cpu · ${sh("free -m | awk 'NR==2{print $2}'")} MB · avx ${sh("grep -c -m1 avx /proc/cpuinfo")}`);
  }

  // ---- what a visitor with no village yet is told -----------------------------------
  const lobby = () => ({
    running: false, starting: false, hosted: HOSTED, maxRounds: MAX_ROUNDS, maxAgents: MAX_AGENTS, providers: offered(),
    keys: Object.fromEntries(providerNames().filter(n => n !== 'stub').map(n => [n, hasEnvKey(n)])),
    config: { agents: CFG.AGENTS, maxAgents: MAX_AGENTS, provider: CFG.PROVIDER }, policy: [],
  });

  // ---- HTTP -------------------------------------------------------------------------
  const DIST = path.join(ROOT, 'web/dist'), INDEX = path.join(DIST, 'index.html');
  const API = new Set(['/state', '/agent', '/events', '/tunables', '/start', '/stop', '/pause', '/resume', '/speed', '/warm']);
  const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg',
  };
  const zips = (req, type) => /\bgzip\b/.test(req.headers['accept-encoding'] ?? '') && /json|javascript|css|html|svg/.test(type);
  function json(req, res, body, code = 200) {
    const type = 'application/json', text = JSON.stringify(body), zip = zips(req, type) && text.length > 1000;
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...(zip ? { 'content-encoding': 'gzip' } : {}) });
    res.end(zip ? zlib.gzipSync(text) : text);
  }

  // Who is asking. The cookie is the only thing that opens their village, so it is long,
  // random, and out of reach of any script or any other site.
  function visitor(req, res) {
    const had = /(?:^|;\s*)village=([a-f0-9]{32})/.exec(req.headers.cookie ?? '')?.[1];
    if (had) return had;
    const id = randomBytes(16).toString('hex');
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('set-cookie', `village=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`);
    return id;
  }

  // Pass a call through to a game, and its answer back. Resolves with the answer's status.
  function forward(g, req, res) {
    return new Promise(resolve => {
      const stream = req.url.startsWith('/events');
      const { host, cookie, 'accept-encoding': _, ...headers } = req.headers;
      const up = http.request({ host: '127.0.0.1', port: g.port, path: req.url, method: req.method, headers }, r => {
        const type = r.headers['content-type'] ?? '', zip = zips(req, stream ? 'json' : type);
        const head = { 'content-type': type, 'cache-control': stream ? 'no-cache, no-transform' : 'no-store', ...(stream ? { 'x-accel-buffering': 'no' } : {}) };
        res.writeHead(r.statusCode, zip ? { ...head, 'content-encoding': 'gzip' } : head);
        if (stream) res.flushHeaders();
        // at top speed the news repeats itself ten times over; every piece of it still leaves as it comes
        (zip ? r.pipe(zlib.createGzip(stream ? { level: 4, flush: zlib.constants.Z_SYNC_FLUSH } : { level: 4 })) : r).pipe(res);
        r.on('error', () => res.destroy());
      });
      up.on('error', () => { if (!res.headersSent) json(req, res, { error: 'That village has stopped.' }, 502); else res.end(); resolve(res.statusCode); });
      if (stream) { g.streams.add(res); res.on('close', () => { g.streams.delete(res); g.seen = Date.now(); }); }
      res.on('close', () => { up.destroy(); resolve(res.statusCode); });
      req.pipe(up);
    });
  }
  const readBody = req => new Promise((resolve, reject) => {
    let s = ''; req.setEncoding('utf8');
    req.on('data', c => { s += c; if (s.length > 1e5) req.destroy(); });
    req.on('end', () => { try { const o = s ? JSON.parse(s) : {}; resolve(o && typeof o === 'object' ? o : {}); } catch (e) { reject(e); } });
    req.on('error', reject); req.on('close', () => reject(new Error('the call was cut off')));
  });

  const FULL = { error: 'Every village is in use right now. Try again in a few minutes.' };
  const starting = new Map();                                 // visitor id -> the game being started
  // A new village always opens in a process of its own. The one before it, if there is one, is what the
  // visitor sees until the new one is running, and is only then stopped: a mistyped key costs them nothing.
  async function start(id, req, res) {
    const body = await readBody(req), was = games.get(id);
    if (starting.has(id)) return json(req, res, { error: 'Your village is already starting.' }, 409);
    if (was?.dir && !was.closing && !body.replace) return json(req, res, { result: 'already running' });
    if ([...procs].filter(x => (x.dir || x.starting) && !x.closing && x !== was).length >= MAX_GAMES) return json(req, res, FULL, 503);
    let g = nexts.get(id);
    nexts.delete(id);
    if (!g || g.closing) {
      // past twice the limit somebody makes way: one only made ready for its visitor, or the one finished longest
      const oldest = (map, by) => [...map.values()].filter(x => !x.dir && !x.closing).sort((a, b) => a[by] - b[by])[0];
      if (procs.size >= MAX_GAMES * 2) { const out = oldest(nexts, 'warm') ?? oldest(games, 'since'); if (!out) return json(req, res, FULL, 503); closeGame(out); }
      g = openGame(id);
    }
    g.starting = true; starting.set(id, g);
    try {
      const [dials] = await Promise.all([dialsFrom(was), g.ready, startValidator()]);
      const r = await ask(g, 'POST', '/start', { ...body, dials });
      if (r.status === 200) {
        g.seen = Date.now(); games.set(id, g);
        // every page of theirs listens to the new one from here on
        for (const w of [...waiting.get(id) ?? [], ...was?.streams ?? []]) w.end();
        if (was) closeGame(was);
      } else if (!g.closing) { g.agents = null; g.warm = Date.now(); nexts.set(id, g); }          // refused: ready for another try
      json(req, res, r.body, r.status);
    } catch (e) {
      console.error(`start failed: ${e.message}`);
      closeGame(g);
      json(req, res, { error: 'The village could not be started. Try again in a moment.' }, 500);
    } finally { g.starting = false; starting.delete(id); keepValidator(REST_MS); }
  }

  // Somebody with no village still holds the event stream open, so the page has one thing to
  // listen to: it is closed when their village opens, and the browser reconnects to that.
  const waiting = new Map();                                  // visitor id -> Set(res)
  function wait(id, req, res) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    res.write('retry: 1000\n\n');
    if (!waiting.has(id)) waiting.set(id, new Set());
    waiting.get(id).add(res);
    req.on('close', () => { waiting.get(id)?.delete(res); if (!waiting.get(id)?.size) waiting.delete(id); });
  }

  // Only this site's own page may change anything: another site's form would otherwise start a
  // village on the key in .env, or take a visitor's village from them.
  function foreign(req) {
    const site = req.headers['sec-fetch-site'], from = req.headers.origin;
    if (site) return site !== 'same-origin' && site !== 'none';
    try { return !!from && new URL(from).host !== req.headers.host; } catch { return true; }
  }

  async function api(pathname, req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD' && foreign(req)) return json(req, res, { error: 'Not from this site.' }, 403);
    const id = visitor(req, res), g = games.get(id);
    if (g) g.seen = Date.now();
    if (pathname === '/start') {
      if (req.method !== 'POST') return json(req, res, { error: 'not found' }, 404);
      return start(id, req, res);
    }
    if (pathname === '/warm') {
      if (req.method !== 'POST') return json(req, res, { error: 'not found' }, 404);
      const { agents } = await readBody(req);
      warm(id, agents);
      return json(req, res, {});
    }
    if (g && !g.closing) return forward(g, req, res);          // a village answers for itself; until there is one the door does
    if (pathname === '/events') return wait(id, req, res);
    if (pathname === '/state') return json(req, res, { ...lobby(), starting: starting.has(id) });
    if (pathname === '/tunables' && req.method === 'GET') return json(req, res, tunableSnapshot());
    return json(req, res, { error: 'You have no village running.' }, 409);
  }

  // Any real file under web/dist, and the page itself for every other route.
  const files = new Map();
  function file(req, res, pathname) {
    let f = path.resolve(DIST, `.${decodeURIComponent(pathname)}`);
    const real = f.startsWith(DIST + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile();
    if (!real || f === INDEX) { f = INDEX; visitor(req, res); }   // known before the page's first calls, which go out together
    if (!fs.existsSync(f)) { res.writeHead(503, { 'content-type': 'text/plain' }); return res.end('The site is not built yet: npm run web:build\n'); }
    const type = MIME[path.extname(f).toLowerCase()] ?? 'application/octet-stream', hashed = real && pathname.startsWith('/assets/'), zip = zips(req, type);
    let body = hashed && files.get(f + zip);
    if (!body) { body = fs.readFileSync(f); if (zip) body = zlib.gzipSync(body); if (hashed) files.set(f + zip, body); }
    res.writeHead(200, { 'content-type': type, 'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-store', ...(zip ? { 'content-encoding': 'gzip' } : {}) });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (API.has(pathname)) return await api(pathname, req, res);
      if (req.method === 'GET' || req.method === 'HEAD') return file(req, res, pathname);
      json(req, res, { error: 'not found' }, 404);
    } catch (e) {
      console.error(`${req.method} ${req.url} failed: ${e.stack ?? e.message}`);
      if (!res.headersSent) json(req, res, { error: 'Something went wrong.' }, 500);
    }
  });

  (function listen(port) {
    const busy = e => {
      if (e.code !== 'EADDRINUSE' || port >= CFG.PORT + 10) throw e;
      console.warn(`port ${port} is busy; trying ${port + 1}`);
      listen(port + 1);
    };
    server.once('error', busy);
    server.listen(port, () => {
      server.off('error', busy);
      const url = `http://localhost:${port}`;
      console.log(`village: ${url}`);
      if (process.env.OPEN_BROWSER === '0') return;
      const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
      child.on('error', () => {});               // headless shells simply keep the printed URL
      child.unref();
    });
  })(CFG.PORT);
}
