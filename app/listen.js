/* TF2 Voice Emulator, app/listen.js: the first minute (W4-02): a clip to try the page with, the
 * small player at the foot of the window, and how loud to play a sound into the game.
 * One of the page scripts, loaded in order by index.html after render.js; they share
 * their top-level names. */

/* ------------------------------------------------------------------ */
/* Try a sample                                                       */
/* ------------------------------------------------------------------ */

const sampleButton = document.getElementById('sample');
if (sampleButton) sampleButton.addEventListener('click', () => {
  const clip = TF2Sample.make();
  mountClip(clip.samples, clip.rate, clip.name);
});

/* ------------------------------------------------------------------ */
/* The small player                                                   */
/* ------------------------------------------------------------------ */

// Shown while the player holds a render and is wholly out of view, so a
// setting can be changed and heard without scrolling between the two. It
// drives the page's own player; it plays nothing itself.
const mini = Object.fromEntries(['player', 'play', 'seek', 'time', 'hear'].map((k) => [k, document.getElementById(`mini-${k}`)]));
let playerInView = true;
const clockText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function updateMiniPlayer() {
  if (!mini.player) return;
  const shown = !playerInView && !!els.audio.getAttribute('src');
  if (mini.player.hidden === shown) {
    // The focus is not left on a control that goes away.
    if (!shown && mini.player.contains(document.activeElement)) els.audio.focus({ preventScroll: true });
    mini.player.hidden = !shown;
    document.body.classList.toggle('has-mini-player', shown);
  }
  if (!shown) return;
  const length = Number.isFinite(els.audio.duration) ? els.audio.duration : 0, playing = !els.audio.paused;
  mini.play.textContent = playing ? '❚❚' : '▶';
  mini.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  mini.seek.max = String(length || 1);
  mini.seek.value = String(els.audio.currentTime);
  mini.seek.setAttribute('aria-valuetext', `${clockText(els.audio.currentTime)} of ${clockText(length)}`);
  mini.time.textContent = state.processing ? 'Rendering…' : `${clockText(els.audio.currentTime)} / ${clockText(length)}`;
  mini.hear.textContent = `Hear: ${{ wet: 'Rendered', dry: 'Original', real: 'Real take' }[state.abMode]}`;
  mini.hear.disabled = !canHear();
}

if (mini.player && typeof IntersectionObserver !== 'undefined') {
  new IntersectionObserver((entries) => { playerInView = entries[entries.length - 1].isIntersecting; updateMiniPlayer(); }).observe(els.audio);
  for (const name of ['play', 'pause', 'timeupdate', 'seeked', 'durationchange', 'loadstart', 'emptied', 'ended']) els.audio.addEventListener(name, updateMiniPlayer);
  for (const name of ['tf2:hear', 'tf2:busy']) document.addEventListener(name, updateMiniPlayer);
  mini.play.addEventListener('click', () => { if (els.audio.paused) els.audio.play().catch(() => {}); else els.audio.pause(); });
  mini.seek.addEventListener('input', () => { els.audio.currentTime = Number(mini.seek.value); });
  // The arrow keys move by a second from where the sound is.
  mini.seek.addEventListener('keydown', (event) => {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!by || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const length = Number.isFinite(els.audio.duration) ? els.audio.duration : 0;
    els.audio.currentTime = Math.max(0, Math.min(length, els.audio.currentTime + by));
    updateMiniPlayer();
  });
  mini.hear.addEventListener('click', cycleAbMode);
}

/* ------------------------------------------------------------------ */
/* How loud to play it into the game (mic-level.js)                   */
/* ------------------------------------------------------------------ */

const micLevel = Object.fromEntries(['run', 'load', 'save', 'status', 'box', 'rows'].map((k) => [k, document.getElementById(`mic-level-${k}`)]));
micLevel.panel = document.getElementById('mic-level');
const levelRun = { id: 0, jobs: [], key: null, result: null };

const levelText = (db) => `${db.toFixed(1).replace('-', '−')} dBFS`;
const shareText = (v) => (v > 0 && v < 0.05 ? 'under 0.1%' : `${v.toFixed(1)}%`);

function levelStatus(text, kind = '') {
  micLevel.status.textContent = text;
  micLevel.status.className = `reference-status${kind === 'error' ? ' reference-bad' : ''}`;
}

// Make a clip of the page's own the source, in place of what is there and of
// any file still decoding.
function mountClip(samples, rate, name) {
  if (state.recorder || state.batchRunning) return;
  ++sourceLoadId;
  els.file.value = '';
  mountSource(samples, rate, name);
}

// A new source, or a setting the counts depend on: what was found is not its own any more.
function resetMicLevel() {
  levelRun.id++;
  for (const job of levelRun.jobs) job.cancel();
  levelRun.jobs = []; levelRun.key = null; levelRun.result = null;
  micLevel.panel.hidden = !state.decodedSource;
  micLevel.run.disabled = false;
  micLevel.run.textContent = 'Find the level';
  micLevel.load.hidden = micLevel.save.hidden = micLevel.box.hidden = true;
  levelStatus('');
}

// The settings of the search: the page's codec, gate and gains. Volume 1, no
// room, no lost packet and the file's own timing, so that what is counted is
// what the level does and nothing else.
function levelOptions() {
  return { ...renderOptions(), ...SOURCE_TIMING, room: null, underwater: false, volume: 1, lossPct: 0, jitterMs: 0 };
}

async function findMicLevel() {
  const source = state.decodedSource;
  if (!source) return;
  if (state.sourceDemo) { levelStatus('A demo\u2019s voice has been through voice chat already.'); return; }
  resetMicLevel();
  const id = levelRun.id, opts = levelOptions();
  levelRun.key = JSON.stringify(opts);
  const mono = captureSource(source, opts.captureChannel).getChannelData(0), own = TF2MicLevel.peakDbfs(mono), peak = 10 ** (own / 20);
  if (own === -Infinity) { levelStatus(`${heardPart(source, opts.captureChannel).replace(/^t/, 'T')} is silent.`, 'error'); return; }
  const part = TF2MicLevel.excerpt(mono, source.sampleRate), whole = part.length === mono.length;
  // The file's own level is tried too, so the two can be compared.
  const near = TF2MicLevel.LEVELS.find((d) => Math.abs(d - own) < 0.5);
  const tried = [...TF2MicLevel.LEVELS.filter((d) => d !== near), own].sort((a, b) => b - a), rows = [];
  micLevel.run.disabled = true;
  levelStatus(`Rendering at ${tried.length} levels… 0 of ${tried.length}`);
  const queue = tried.slice(), lanes = canUseWorker() ? Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  const lane = async () => {
    for (let dbfs = queue.shift(); dbfs !== undefined; dbfs = queue.shift()) {
      const x = TF2MicLevel.atPeak(part, dbfs, peak), at = { sampleRate: source.sampleRate, duration: x.length / source.sampleRate, length: x.length, numberOfChannels: 1, getChannelData: () => x };
      const job = canUseWorker() ? startWorkerJob(at, opts) : { promise: TF2Audio.process(at, opts), cancel() {} };
      levelRun.jobs.push(job);
      const r = await job.promise;
      if (id !== levelRun.id) return;
      rows.push({ dbfs, own: dbfs === own, ...TF2MicLevel.count({ samples: r.samples, frames: r.codecInfo.frames, gatedFrames: r.codecInfo.gatedFrames, played: x, micGain: opts.micGain }) });
      levelStatus(`Rendering at ${tried.length} levels… ${rows.length} of ${tried.length}`);
    }
  };
  try {
    await Promise.all(Array.from({ length: lanes }, lane));
  } catch (error) {
    if (id !== levelRun.id) return;
    resetMicLevel();
    levelStatus(`The level could not be found: ${error.message}`, 'error');
    return;
  }
  if (id !== levelRun.id) return;
  levelRun.jobs = [];
  rows.sort((a, b) => b.dbfs - a.dbfs);
  const pick = TF2MicLevel.choose(rows), mine = rows.find((r) => r.own);
  if (pick) levelRun.result = { source, dbfs: pick.dbfs, peak };
  const says = (r) => `${shareText(r.clipped)} of it clips and ${shareText(r.unsent)} is not sent, its pauses included`;
  const change = pick ? pick.dbfs - own : 0;
  if (!pick) levelStatus(`At none of these levels does the voice gate let any of ${whole ? 'it' : 'the pieces tried'} through: what the codec can carry of ${whole ? 'it' : 'them'} is too quiet.`, 'error');
  else levelStatus(pick.own ? `Leave it as it is: with its peaks at ${levelText(own)}, ${says(mine)}.`
    : `Play it with its peaks at ${levelText(pick.dbfs)}, ${Math.abs(change).toFixed(1)} dB ${change < 0 ? 'quieter' : 'louder'} than it is: there ${says(pick)}. As it is, at ${levelText(own)}, ${says(mine)}.`);
  if (!whole) micLevel.status.textContent += ` These shares are of ${TF2MicLevel.PIECES} pieces of ${TF2MicLevel.PIECE_SECONDS} s spread over it, and the whole\u2019s can differ.`;
  micLevel.rows.replaceChildren(...rows.map((r) => {
    const tr = document.createElement('tr');
    if (r === pick) tr.className = 'pick';
    const head = document.createElement('th');
    head.scope = 'row';
    head.textContent = `${levelText(r.dbfs)}${r.own ? ' (as it is)' : ''}${r === pick ? ' · best' : ''}`;
    tr.append(head, ...[r.clipped, r.unsent].map((v) => { const td = document.createElement('td'); td.textContent = shareText(v); return td; }));
    return tr;
  }));
  micLevel.box.hidden = false;
  micLevel.load.hidden = !pick || pick.own;
  micLevel.save.hidden = !pick;
  micLevel.run.disabled = false;
  micLevel.run.textContent = 'Find it again';
}

// The source as the microphone gets it, at the level found.
function levelledSource() {
  const { source, dbfs, peak } = levelRun.result;
  return TF2MicLevel.atPeak(captureSource(source, els.captureChannel.value).getChannelData(0), dbfs, peak);
}
const levelledName = () => `${(state.sourceName || 'clip').replace(/\.[^/.]+$/, '')} for the mic`;

if (micLevel.panel) {
  micLevel.run.addEventListener('click', findMicLevel);
  micLevel.load.addEventListener('click', () => {
    if (levelRun.result) mountClip(levelledSource(), levelRun.result.source.sampleRate, levelledName());
  });
  micLevel.save.addEventListener('click', () => {
    if (levelRun.result) saveBlob(TF2Audio.encodeWav(levelledSource(), levelRun.result.source.sampleRate), `${levelledName().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}.wav`);
  });
  document.addEventListener('tf2:source', resetMicLevel);
  document.addEventListener('tf2:settings', () => {
    if (levelRun.key !== null && JSON.stringify(levelOptions()) !== levelRun.key) resetMicLevel();
  });
}
