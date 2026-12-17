import { useEffect, useRef, useState } from 'react';
import { extractPeaks, formatTime, readLocal } from '../lib/solo-loop-trainer.js';
import { Timeline } from './SoloLoopTimeline.jsx';
import SoloLoopIsolation from "./SoloLoopIsolation.jsx";
import SoloLoopMusic, { TrackCredit } from './SoloLoopMusic.jsx';
const demoTrackUrl = '/solo-loop-trainer/covered-in-rain.mp3';

async function fetchDemoRecording() {
  const chunkSize = 1024 * 1024;
  const chunks = [];
  let offset = 0;
  let total = 0;
  do {
    const response = await fetch(demoTrackUrl, {
      headers: { Range: 'bytes=' + offset + '-' + (offset + chunkSize - 1) }
    });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) {
      throw new Error('Demo audio unavailable');
    }
    const data = await response.blob();
    if (!data.size) throw new Error('Demo audio is empty');
    if (offset === 0 && response.status === 200) {
      return new File([data], 'covered-in-rain.mp3', { type: 'audio/mpeg' });
    }
    const range = response.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    if (response.status !== 206 || !range || Number(range[1]) !== offset ||
        Number(range[2]) + 1 !== offset + data.size || (total && total !== Number(range[3]))) {
      throw new Error('Invalid demo audio range');
    }
    total = Number(range[3]);
    chunks.push(data);
    offset += data.size;
  } while (offset < total);
  return new File(chunks, 'covered-in-rain.mp3', { type: 'audio/mpeg' });
}

const MIN_LOOP = .05;
const MAX_SPEED = 150;
const CLEAR_NOTICE_MS = 2000;
const phaseLabel = {
  paused: 'Paused',
  listening: 'Listening',
  playing: 'Your turn · Silent',
  rating: 'Rate your take'
};
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
function MarkerTime({
  marker,
  time,
  onChange
}) {
  const [draft, setDraft] = useState(null);
  const canceled = useRef(false);
  return <label className="marker-time">
    {marker}
    <input aria-label={marker + ' time in seconds'} type="text" inputMode="decimal" value={draft ?? time.toFixed(2)} onFocus={event => {
      canceled.current = false;
      setDraft(event.target.value);
      event.target.select();
    }} onChange={event => setDraft(event.target.value)} onBlur={() => {
      const value = draft?.trim().replace(',', '.');
      if (!canceled.current && value && /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number.isFinite(Number(value))) {
        onChange(Number(value));
      }
      setDraft(null);
    }} onKeyDown={event => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        canceled.current = event.key === 'Escape';
        event.currentTarget.blur();
      }
    }} />
    <span aria-hidden="true">s</span>
  </label>;
}
export default function SoloLoopTrainer() {
  const audio = useRef(null);
  const settingsDialog = useRef(null);
  const running = useRef(false);
  const silentStart = useRef(0);
  const phase = useRef('listening');
  const loadId = useRef(0);
  const objectUrl = useRef('');
  const pendingMix = useRef(null);
  const extraction = useRef(null);
  const repeats = useRef(0);
  const pendingPhrase = useRef(null);
  const savedPhraseIndex = useRef(null);
  const [active, setActive] = useState(false);
  const [currentPhase, setCurrentPhase] = useState('listening');
  const [mode, setMode] = useState('loop');
  const [isDemo, setIsDemo] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [sourceFile, setSourceFile] = useState(null);
  const [stem, setStem] = useState(null);
  const [mix, setMix] = useState('original');
  const [videoTools, setVideoTools] = useState(false);
  const [catalogTrack, setCatalogTrack] = useState(null);
  const [linkedClip, setLinkedClip] = useState(null);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [speed, setSpeed] = useState(100);
  const [zoom, setZoom] = useState(1);
  const [heldLeft, setHeldLeft] = useState(null);
  const [peaks, setPeaks] = useState([]);
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [ramp, setRamp] = useState(false);
  const [every, setEvery] = useState(3);
  const [target, setTarget] = useState(100);
  const [repetition, setRepetition] = useState(0);
  const [cleanStreak, setCleanStreak] = useState(0);
  const [promotion, setPromotion] = useState(null);
  const [highestClearedSpeed, setHighestClearedSpeed] = useState(0);
  const [phrases, setPhrases] = useState([]);
  const span = duration / zoom;
  const left = clamp(heldLeft ?? position - span / 2, 0, duration - span);
  const right = left + span;
  const visiblePhase = active ? currentPhase : 'paused';
  const filledDots = promotion ? 3 : cleanStreak;
  useEffect(() => {
    setPhrases(readLocal('slt-phrases', []));
    return () => {
      loadId.current += 1;
      running.current = false;
      extraction.current?.abort();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);
  useEffect(() => {
    if (!promotion) return;
    const timeout = window.setTimeout(() => setPromotion(null), CLEAR_NOTICE_MS);
    return () => window.clearTimeout(timeout);
  }, [promotion]);
  function changePhase(next) {
    phase.current = next;
    setCurrentPhase(next);
  }
  function stop() {
    running.current = false;
    audio.current?.pause();
    setActive(false);
    changePhase('listening');
  }
  function playAudio() {
    const player = audio.current;
    const requestedSource = player.src;
    player.play().catch(failure => {
      if (!running.current || phase.current !== 'listening' || failure.name === 'AbortError' || player.src !== requestedSource) return;
      stop();
      setError('Playback could not start. Check the recording and press Play again.');
    });
  }
  function seek(time) {
    const player = audio.current;
    if (!duration) return;
    const next = clamp(time, 0, duration);
    if (running.current && mode === 'listen') stop();
    player.currentTime = next;
    setPosition(next);
  }
  function setMarker(marker, time) {
    if (duration < MIN_LOOP) return;
    const next = marker === 'A' ? clamp(time, 0, end - MIN_LOOP) : clamp(time, start + MIN_LOOP, duration);
    if (next === (marker === 'A' ? start : end)) return;
    if (running.current && mode === 'listen') stop();
    resetPhraseProgress();
    if (marker === 'A') setStart(next);else setEnd(next);
  }
  function moveLoop(first, last) {
    if (first === start && last === end) return;
    if (running.current && mode === 'listen') stop();
    resetPhraseProgress();
    setStart(first);
    setEnd(last);
  }
  function toggle() {
    if (running.current) {
      if (phase.current === 'playing') seek(position);
      stop();
      return;
    }
    if (!duration || end - start < MIN_LOOP - .000001) return;
    const player = audio.current;
    if (mode === 'listen' || position < start || position >= end) seek(start);
    player.playbackRate = speed / 100;
    player.preservesPitch = true;
    running.current = true;
    changePhase('listening');
    setActive(true);
    playAudio();
  }
  function selectMode(next) {
    if (mode === next) return;
    stop();
    setMode(next);
    setCleanStreak(0);
    setPromotion(null);
    repeats.current = 0;
    setRepetition(0);
  }
  function changeSpeed(value) {
    audio.current.playbackRate = value / 100;
    setSpeed(value);
  }
  function resetPhraseProgress() {
    savedPhraseIndex.current = null;
    setCleanStreak(0);
    setPromotion(null);
    setHighestClearedSpeed(0);
  }
  function rateTake(clean) {
    if (phase.current !== 'rating' || !running.current) return;
    const nextStreak = clean ? cleanStreak + 1 : 0;
    setPromotion(null);
    if (nextStreak === 3) {
      const nextSpeed = Math.min(MAX_SPEED, speed + 5);
      setPromotion({ cleared: speed, next: nextSpeed });
      const cleared = Math.max(speed, highestClearedSpeed);
      setHighestClearedSpeed(cleared);
      const index = savedPhraseIndex.current;
      if (index !== null && cleared > (phrases[index]?.highestClearedSpeed ?? 0)) {
        const updated = phrases.map((entry, i) => i === index ? {
          ...entry,
          highestClearedSpeed: cleared
        } : entry);
        try {
          localStorage.setItem('slt-phrases', JSON.stringify(updated));
          setPhrases(updated);
        } catch {
          setError('This browser could not save your cleared speed.');
        }
      }
      changeSpeed(nextSpeed);
    }
    setCleanStreak(nextStreak === 3 ? 0 : nextStreak);
    const player = audio.current;
    player.currentTime = start;
    setPosition(start);
    changePhase('listening');
    playAudio();
  }
  useEffect(() => {
    if (!active || currentPhase === 'rating') return;
    const player = audio.current;
    let request = 0;
    function nextCycle() {
      if (ramp && repeats.current % every === 0 && player.playbackRate * 100 < target - .001) {
        const nextSpeed = Math.min(target, Math.round(player.playbackRate * 100) + 5);
        player.playbackRate = nextSpeed / 100;
        setSpeed(nextSpeed);
      }
      player.currentTime = start;
      setPosition(start);
      changePhase('listening');
      if (player.paused) playAudio();
    }
    function tick(now) {
      if (!running.current) return;
      if (phase.current === 'playing') {
        const time = start + Math.max(0, now - silentStart.current) * player.playbackRate / 1000;
        if (time >= end) {
          setPosition(end);
          changePhase('rating');
          return;
        }
        setPosition(time);
      } else if (player.currentTime >= end && !player.seeking || player.ended) {
        repeats.current += 1;
        setRepetition(repeats.current);
        if (mode === 'listen') {
          player.pause();
          silentStart.current = now;
          changePhase('playing');
          setPosition(start);
        } else nextCycle();
      } else if (player.currentTime < start && !player.seeking) {
        player.currentTime = start;
        setPosition(start);
      } else {
        setPosition(player.currentTime);
      }
      request = requestAnimationFrame(tick);
    }
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [active, currentPhase, start, end, mode, ramp, every, target]);
  useEffect(() => {
    const onKey = event => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target.closest('input, textarea, select, [contenteditable]')) return;
      if (event.code === 'Space' && !event.target.closest('button, a')) {
        event.preventDefault();
        toggle();
      }
      const key = event.key.toUpperCase();
      if (key === 'A' || key === 'B') setMarker(key, position);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  async function loadRecording(file, restore, videoUrl = null, track = null) {
    stop();
    extraction.current?.abort();
    setLinkedClip(videoUrl);
    setCatalogTrack(track);
    resetPhraseProgress();
    const token = ++loadId.current;
    const player = audio.current;
    player.removeAttribute('src');
    player.load();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = '';
    pendingMix.current = null;
    pendingPhrase.current = restore ?? null;
    setSourceFile(file ?? null);
    setStem(null);
    setMix('original');
    setError('');
    setNote('');
    setIsDemo(!file);
    setLoadingDemo(!file);
    setFilename(file?.name ?? 'Covered in Rain · Live, September 2002');
    setDuration(0);
    setPeaks([]);
    setZoom(1);
    setPosition(0);
    setStart(0);
    setEnd(0);
    repeats.current = 0;
    setRepetition(0);
    let media;
    try {
      media = file ?? await fetchDemoRecording();
    } catch {
      if (token === loadId.current) {
        pendingPhrase.current = null;
        setLoadingDemo(false);
        setError('Could not load the demo. Try Load demo again.');
      }
      return;
    }
    if (token !== loadId.current) return;
    setLoadingDemo(false);
    if (!file) setSourceFile(media);
    loadMedia(media, token);
  }
  function loadMedia(media, token) {
    const player = audio.current;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = URL.createObjectURL(media);
    player.src = objectUrl.current;
    player.load();
    void (async () => {
      let context;
      try {
        const buffer = await media.arrayBuffer();
        if (token !== loadId.current) return;
        context = new AudioContext();
        const decoded = await context.decodeAudioData(buffer);
        const waveform = extractPeaks(decoded.getChannelData(0));
        if (token === loadId.current) setPeaks(waveform);
      } catch {
        if (token === loadId.current) setError('The waveform could not be decoded. Try a different audio file.');
      } finally {
        await context?.close();
      }
    })();
  }
  function switchMix(next, guitarTrack = stem) {
    if (!guitarTrack || !sourceFile || !duration || mix === next) return;
    stop();
    setError('');
    setNote('');
    const token = ++loadId.current;
    pendingMix.current = { start, end, position };
    setMix(next);
    setDuration(0);
    setPeaks([]);
    loadMedia(next === 'guitar' ? guitarTrack : sourceFile, token);
  }
  function recoverMix() {
    if (!pendingMix.current || mix !== 'guitar' || !sourceFile) return false;
    setStem(null);
    setMix('original');
    setError('The isolated track could not be played. The original has been restored.');
    loadMedia(sourceFile, ++loadId.current);
    return true;
  }
  function openLocal(file) {
    if (!file) return;
    const restore = pendingPhrase.current;
    if (restore && !restore.entry.bundled && restore.entry.filename !== file.name) {
      setError('Reopen ' + restore.entry.filename + ' to restore the saved phrase.');
      return;
    }
    void loadRecording(file, restore?.entry.bundled ? undefined : restore ?? undefined);
  }
  async function openVideoAudio(clip) {
    extraction.current?.abort();
    setLinkedClip(null);
    if (!clip) {
      setNote('');
      return;
    }
    stop();
    setError('');
    setNote('Preparing the local video audio…');
    const request = new AbortController();
    extraction.current = request;
    try {
      const ext = clip.blob.name?.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ??
        (clip.blob.type.includes('mp4') ? 'mp4' : 'webm');
      const query = new URLSearchParams({ op: 'extract', ext });
      const response = await fetch('/api/solo-loop/stems?' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: clip.blob, signal: request.signal,
      });
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}));
        throw new Error(error || 'Could not prepare this local video.');
      }
      const media = await response.blob();
      if (request.signal.aborted) return;
      extraction.current = null;
      const filename = clip.title.replace(/\.[^.]+$/, '') + '.mp3';
      const file = new File([media], filename, { type: 'audio/mpeg' });
      const restore = pendingPhrase.current;
      void loadRecording(file, restore?.entry.filename === filename ? restore : undefined, clip.url);
    } catch (error) {
      if (!request.signal.aborted) {
        setNote('');
        setError(error.message);
      }
    }
  }

  function openBundled(restore) {
    void loadRecording(undefined, restore);
  }
  function onMetadata() {
    const player = audio.current;
    const length = player.duration;
    if (!Number.isFinite(length) || length < MIN_LOOP) {
      if (recoverMix()) return;
      setError('This recording is too short or has no usable duration.');
      return;
    }
    setDuration(length);
    player.playbackRate = speed / 100;
    if (pendingMix.current) {
      const previous = pendingMix.current;
      pendingMix.current = null;
      const last = clamp(previous.end, MIN_LOOP, length);
      const first = clamp(previous.start, 0, last - MIN_LOOP);
      const playhead = clamp(previous.position, 0, length);
      if (first !== previous.start || last !== previous.end) resetPhraseProgress();
      setStart(first);
      setEnd(last);
      setPosition(playhead);
      player.currentTime = playhead;
      return;
    }
    const saved = pendingPhrase.current;
    const restored = saved?.entry;
    pendingPhrase.current = null;
    const valid = restored && restored.end <= length && restored.start >= 0 && restored.end - restored.start >= MIN_LOOP - .000001;
    const first = valid ? restored.start : 0;
    setStart(first);
    setEnd(valid ? restored.end : length);
    player.currentTime = first;
    setPosition(first);
    if (valid && saved) {
      savedPhraseIndex.current = saved.index;
      const cleared = restored.highestClearedSpeed ?? 0;
      setHighestClearedSpeed(cleared);
      setCleanStreak(0);
      setPromotion(null);
      if (cleared) setMode('listen');
      changeSpeed(cleared ? Math.min(MAX_SPEED, cleared + 5) : restored.speed);
    }
    if (restored && !valid) setError('The saved bounds do not fit this recording.');
  }
  function savePhrase(event) {
    event.preventDefault();
    if (!name.trim() || !duration) return;
    const entry = {
      name: name.trim(),
      filename,
      start,
      end,
      speed,
      bundled: isDemo,
      highestClearedSpeed
    };
    try {
      const next = [...phrases, entry];
      localStorage.setItem('slt-phrases', JSON.stringify(next));
      setPhrases(next);
      savedPhraseIndex.current = next.length - 1;
      setName('');
      setNote('');
      settingsDialog.current?.close();
    } catch {
      setError('This browser could not save the phrase.');
    }
  }
  function restorePhrase(entry, index) {
    const matchesLoaded = duration > 0 && (entry.bundled ? isDemo : !isDemo && entry.filename === filename);
    if (matchesLoaded) {
      stop();
      setError('');
      setNote('');
      repeats.current = 0;
      setRepetition(0);
      pendingPhrase.current = {
        entry,
        index
      };
      onMetadata();
    } else if (entry.bundled) {
      openBundled({
        entry,
        index
      });
    } else if (entry.filename === 'Afterglow demo') {
      setNote('This phrase belongs to the previous demo, which is no longer bundled.');
    } else {
      stop();
      pendingPhrase.current = {
        entry,
        index
      };
      setNote('Reopen the original local file to restore this phrase: ' + entry.filename);
      document.getElementById('audio-file')?.focus();
    }
  }
  function focusSearch() {
    document.getElementById('music-search-input')?.focus();
  }
  return <div className="solo-loop-trainer">
    <header className="site-header"><div className="header-inner"><h1>Solo Loop Trainer</h1>
      <section id="recording" className="record-panel" aria-label="Recording">
          <nav className="row trainer-nav" aria-label="Trainer navigation">
          <label className="file-button" onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault();
            openLocal(event.dataTransfer.files[0]);
          }}>
            Load music<input id="audio-file" type="file" accept="audio/*" onChange={event => {
              openLocal(event.target.files?.[0]);
              event.target.value = '';
            }} /></label>
          <button type="button" onClick={focusSearch}>Search</button>
          <button type="button" aria-controls="practice" onClick={() => document.getElementById('practice')?.focus()}>Practice</button>
          </nav>
      </section>
    </div></header>
    <main>
      <SoloLoopMusic loadedTrack={catalogTrack}
          onLoad={(file, track) => { void loadRecording(file, undefined, null, track); }} />
      <audio ref={audio} preload="metadata" onLoadedMetadata={onMetadata} onError={() => {
        if (objectUrl.current && !recoverMix()) {
          stop();
          setDuration(0);
          setError('The recording could not be played. Try a different file.');
        }
      }} />
      <div className="status" aria-live="polite">{error ? <p role="alert">{error}</p> : note && <p>{note}</p>}</div>
      <section id="practice" tabIndex={-1} className="panel practice audio-dock" data-phase={visiblePhase} aria-label="Audio practice controls">
        <div className="section-head">
          <div className="track-heading">
            <span className="audio-caption">Practice audio</span>
            <h2 title={filename || undefined}>{isDemo ? 'Covered in Rain' : filename || 'Search for a recording or load a file'}</h2>
            {isDemo && <p>John Mayer · Live, September 2002</p>}
            {catalogTrack && <p><TrackCredit track={catalogTrack} />{mix === 'guitar' && ' · Demucs guitar stem'}</p>}
          </div>
          <div className="timeline-controls">
            {duration > 0 && <span className="timeline-clock" aria-label="Playback time">{position.toFixed(2)} / {formatTime(duration)}</span>}
            <label className="compact">Zoom<select value={zoom} disabled={!duration} onChange={event => setZoom(Number(event.target.value))}>
              {[1, 2, 4, 8, 16, 32, 64, 128].map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
          </div>
        </div>
        <Timeline {...{
          peaks,
          duration,
          left,
          right,
          position,
          start,
          end,
          seek,
          setMarker,
          moveLoop
        }} holdViewport={held => setHeldLeft(held ? left : null)} />
        {duration > 0 && <div className="practice-details"><div className="loop-info">
          <div className="bounds">
            <MarkerTime marker="A" time={start} onChange={value => setMarker('A', value)} />
            <MarkerTime marker="B" time={end} onChange={value => setMarker('B', value)} />
            <span className="loop-duration">{formatTime(end - start)} loop</span>
          </div>
          <p>Drag the handles to trim or the shaded loop to move it.</p>
        </div>
        {mode === 'listen' && <div className="ladder" aria-label="Clean Take Ladder">
          <div className="ladder-progress">
            <div className="ladder-heading">
              <strong>Clean Take Ladder</strong>
              <div className="ladder-dots" aria-hidden="true">
                {[1, 2, 3].map(step => <span key={step} className={step <= filledDots ? 'ladder-dot filled' : 'ladder-dot'} />)}
              </div>
            </div>
            <span className="ladder-status" aria-live="polite" aria-atomic="true">{promotion
              ? promotion.cleared === promotion.next
                ? promotion.cleared + '% cleared · Max'
                : promotion.cleared + '% cleared → ' + promotion.next + '% next'
              : cleanStreak + '/3 clean · ' + speed + '%' + (highestClearedSpeed > 0 ? ' · Best ' + highestClearedSpeed + '%' : '')}</span>
          </div>
          <div className="row">
            <button type="button" disabled={currentPhase !== 'rating'} onClick={() => rateTake(true)}>Clean</button>
            <button type="button" disabled={currentPhase !== 'rating'} onClick={() => rateTake(false)}>Try again</button>
          </div>
        </div>}
        </div>}
        <div className="transport">
          <button className="primary play" disabled={!duration} onClick={toggle}>{active ? 'Pause' : 'Play'}</button>
          <label className="compact">Speed<select value={speed} onChange={event => {
              if (mode === 'listen') stop();
              setCleanStreak(0);
              setPromotion(null);
              changeSpeed(Number(event.target.value));
            }}>
            {Array.from({
                length: 21
              }, (_, index) => 50 + index * 5).map(value => <option key={value} value={value}>{value}%</option>)}</select></label>
          <label className="compact">Mode<select value={mode} onChange={event => selectMode(event.target.value)}>
            <option value="loop">Loop</option><option value="listen">Listen → Play</option></select></label>
          <button onClick={() => settingsDialog.current?.showModal()}>Options</button>
          {stem ? <div className="mix-toggle" role="group" aria-label="Practice audio mix">
            <button type="button" aria-pressed={mix === 'original'} disabled={!duration}
              onClick={() => switchMix('original')}>Original</button>
            <button type="button" aria-pressed={mix === 'guitar'} disabled={!duration}
              onClick={() => switchMix('guitar')}>Guitar only</button>
          </div> : <SoloLoopIsolation browser file={sourceFile} ready={!!duration} onReady={(media, file) => {
            if (file !== sourceFile) return;
            setStem(media);
            switchMix('guitar', media);
          }} />}
          <span className="phase" aria-live="polite">{phaseLabel[visiblePhase]}</span>
        </div>
        {phrases.length > 0 && <section className="saved" aria-labelledby="saved-title">
          <h3 id="saved-title">Saved phrases</h3>
          <div className="phrase-pills">{phrases.map((entry, i) => <button key={i} title={entry.name + ' · ' + formatTime(entry.start) + '–' + formatTime(entry.end)} onClick={() => restorePhrase(entry, i)}>{entry.name}{!!entry.highestClearedSpeed && <small> · {entry.highestClearedSpeed}% cleared</small>}</button>)}</div>
        </section>}
        </section>
        <dialog ref={settingsDialog} aria-labelledby="options-title">
        <div className="dialog-head"><h2 id="options-title">Practice options</h2>
          <button onClick={() => settingsDialog.current?.close()}>Done</button></div>
        <div className="practice-options">
          {mode === 'loop' && <div className="ramp"><label><input type="checkbox" checked={ramp} onChange={event => {
                setRamp(event.target.checked);
                repeats.current = 0;
                setRepetition(0);
              }} /> Speed ramp</label>
          {ramp && <div className="row"><label className="compact">Repeats per step <input type="number" min="1" max="99" value={every} onChange={event => setEvery(clamp(Math.floor(Number(event.target.value)), 1, 99))} /></label>
            <label className="compact">Target <select value={target} onChange={event => setTarget(Number(event.target.value))}>
              {Array.from({
                    length: 21
                  }, (_, i) => 50 + i * 5).map(value => <option key={value} value={value}>{value}%</option>)}</select></label></div>}
          <small>Audible repeats: {repetition}</small></div>}
          <form className="save" onSubmit={savePhrase}>
            <label className="field">Phrase name<input value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Opening lick" maxLength={60} /></label>
            <button disabled={!duration || !name.trim()}>Save phrase</button>
          </form>
        </div>
          {error && <p className="dialog-message" role="alert">{error}</p>}
          {!error && note && <p className="dialog-message" aria-live="polite">{note}</p>}
        </dialog>
    </main>
  </div>;
}
