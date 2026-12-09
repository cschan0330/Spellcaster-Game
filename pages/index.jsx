import Head from "next/head";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import AimCanvas from "../components/AimCanvas";
import { createDuelAudio, playDuelTransition } from "../lib/spellcaster-audio";
import { advance, damageCue, elements, enemyCastDelay, enemyCastDuration, enemySequence, focusAt, inputPhases, levelAt, openDuel, playerCastDuration, randomElement, rules } from "../lib/spellcaster-game";
import { loadRecognizer, modelVersion, rasterize } from "../lib/spellcaster-recognizer";
import { castOutcome, checkAttempt, currentStep, drawsInPanel, expectedRune, incomingSpell, remainingSpells, startsCombo, skipAfterMisses,
  skipStep, startTutorial, tutorialEnemy, tutorialPlayer, tutorialSteps } from "../lib/spellcaster-tutorial";
import { saveGameplayRecord, shareGameplaySession } from "../lib/spellcaster-collection";

const DuelScene = dynamic(() => import("../components/DuelScene"), { ssr: false });

const titles = {
  preview: "Incoming spell", defend: "Draw your counter", defenseFlight: "Counter cast", defenseResult: "Defense resolved",
  attack: "Draw your attack", enemyDefense: "Opponent counters", attackResult: "Attack resolved",
  won: "Duel won", over: "Run over",
};
const leaderboardKey = "spellcaster-runs-v1";
const runeVariants = 16;
const runeStrip = (element) => `/assets/enemy-runes/${element}.png`;
const sprite = (element, pose = "idle") => `/assets/wizards/${element}-${pose}.png`;
const now = () => performance.now();
const label = (element) => element[0].toUpperCase() + element.slice(1);

function Rune({ element, named = false }) {
  return <span className={`rune ${element}`} role={named ? undefined : "img"} aria-label={named ? undefined : label(element)}>
    <span className="element-pixel" aria-hidden="true" />
    {named && <span>{label(element)}</span>}
  </span>;
}

// Clean example of each rune from the enemy rune strips, used as a tracing guide.
const guideVariant = { fire: 0, water: 0, earth: 3, wind: 1, lightning: 6 };

function RuneGuide({ element }) {
  return <span className={`tutorial-glyph ${element}`} role="img" aria-label={`${label(element)} rune shape`} style={{
    backgroundImage: `url(${runeStrip(element)})`,
    backgroundPositionX: `${guideVariant[element] * 100 / (runeVariants - 1)}%`,
  }} />;
}

function CounterList({ incoming }) {
  return <section className="counter-guide panel" aria-label="Counter spell list">
    <ul>{elements.map((element) => (
      <li key={element} className={element === incoming ? "incoming-counter" : undefined}>
        <Rune element={element} named /><span aria-label="countered by">&rarr;</span><Rune element={rules.counterOf[element]} named />
      </li>
    ))}</ul>
  </section>;
}

function TutorialPanel({ state, pending, paused, onSkip, onExit, onDuel }) {
  const step = currentStep(state);
  const progress = <p className="tutorial-progress">Tutorial · step {Math.min(state.step + 1, tutorialSteps.length)} of {tutorialSteps.length}</p>;
  const message = <p className="tutorial-message" role="status">{pending ? "Reading rune…" : state.message}</p>;
  if (step.kind === "duel") {
    return <div className="welcome panel tutorial-panel">
      {progress}
      <h1>Final duel</h1>
      {message}
      <p>Now try a real duel against a {label(step.enemy)} wizard. The opponent casts first and you have limited time for each rune: block every incoming spell in order, then attack. Win the duel to finish the tutorial.</p>
      <p>Remember: blocks in a row keep you Focused, and the rune that counters your opponent's element deals double damage.</p>
      <p className="tutorial-hint">This practice duel is not saved, shared or ranked.</p>
      <div className="row actions">
        <button className="primary" onClick={onDuel}>Start duel</button>
        <button onClick={onExit}>Exit tutorial</button>
      </div>
    </div>;
  }
  const incoming = ["counter", "focus"].includes(step.kind) ? step.incoming[state.slot]
    : step.kind === "weakness" ? step.enemy : null;
  // A step with several combos lists only the combo being blocked now.
  const comboStart = step.combo ? Math.floor(state.slot / step.combo) * step.combo : 0;
  const shown = step.incoming && (step.combo ? step.incoming.slice(comboStart, comboStart + step.combo) : step.incoming);
  const incomingRow = shown && <p className="tutorial-incoming" aria-label="Incoming spells">
    {shown.map((element, offset) => {
      const index = comboStart + offset;
      return <span key={index}
        className={index < state.slot ? "blocked" : index === state.slot ? "current" : undefined}>
        <Rune element={element} named />
      </span>;
    })}
  </p>;
  return <div className="welcome panel tutorial-panel">
    {progress}
    {step.kind === "trace" ? <>
      <h1>Trace a stroke</h1>
      <p>Hold the left mouse button and move the mouse to trace with the crosshair, then release. On touch, drag with one finger. Draw anything for now.</p>
      <p className="tutorial-hint">X clears a stroke and R recenters.</p>
    </> : step.kind === "rune" ? <>
      <h1>Draw {label(step.rune)}</h1>
      <RuneGuide element={step.rune} />
      <p>Trace this shape in one stroke, then release.</p>
    </> : step.kind === "scribble" ? <>
      <h1>Scribbles are rejected</h1>
      <p>Draw a messy scribble that is not a rune. Drawings that do not look like a rune are rejected and cast nothing.</p>
    </> : step.kind === "focus" ? <>
      <h1>Build your Focus</h1>
      <p>Every spell you block in a row builds your Focus. From 2 guards your attacks hit harder, and at 6 guards they break through the opponent's block. Block three combos in a row to reach 6. Taking a hit resets the streak.</p>
      <p className="tutorial-hint">Combo {Math.floor(state.slot / step.combo) + 1} of {step.incoming.length / step.combo}</p>
      {incomingRow}
      <p className="tutorial-hint">Streak: {state.guards}. {rules.focusTiers.map((tier) =>
        `${tier.guards} guards → ${tier.damage} damage${tier.breaksShield ? ", breaks blocks" : ""}`).join(" · ")}</p>
      <CounterList incoming={incoming} />
    </> : step.kind === "shield" ? <>
      <h1>Break the block</h1>
      <p>When you attack, the opponent may block with the rune that counters yours, and the spell does no damage. With 6 or more guards in a row your spell shatters that block. Attack with any rune.</p>
      <p className="tutorial-hint">Streak: {state.guards} guards → {focusAt(state.guards)?.damage ?? rules.playerSpellDamage} damage{focusAt(state.guards)?.breaksShield ? ", breaks blocks" : ""}</p>
    </> : step.kind === "weakness" ? <>
      <h1>Hit the weakness</h1>
      <p>Your opponent is a {label(step.enemy)} wizard. A spell that counters the opponent's element deals double damage, on top of your Focus. Find the rune that counters {label(step.enemy)} and attack with it.</p>
      <p className="tutorial-hint">Streak: {state.guards} guards → {focusAt(state.guards)?.damage ?? rules.playerSpellDamage} damage, × {rules.weaknessMultiplier} on a weakness hit.</p>
      <CounterList incoming={incoming} />
    </> : <>
      <h1>Counter the incoming {step.incoming.length > 1 ? "spells" : "spell"}</h1>
      <p>{step.incoming.length > 1
        ? "Block incoming spells in the order they arrive. Draw the counter for the highlighted spell."
        : "Each rune is blocked by one other rune. Draw the counter for the incoming spell."}</p>
      {incomingRow}
      <CounterList incoming={incoming} />
    </>}
    {message}
    <div className="row actions">
      {state.misses >= skipAfterMisses && <button onClick={onSkip}>Skip step</button>}
      <button onClick={onExit}>Exit tutorial</button>
    </div>
    <p className="tutorial-hint">{paused ? "Aiming paused. Click the arena to keep drawing."
      : "Press Esc to pause aiming and use these buttons."}</p>
  </div>;
}

function HealthBar({ hp, owner, maximum = rules.startingHP }) {
  return <span className="health-pixels" data-low={hp / maximum <= .3} role="meter"
    aria-label={`${owner} health`} aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={hp}>
    {Array.from({ length: 10 }, (_, index) => {
      const portion = Math.max(0, Math.min(1, hp / maximum * 10 - index));
      return <span key={index} className="health-cell" style={{ "--fill": `${100 * portion}%` }} aria-hidden="true" />;
    })}
  </span>;
}

function storedRuns() {
  try {
    const rows = JSON.parse(localStorage.getItem(leaderboardKey) || "[]");
    return Array.isArray(rows) ? rows.filter((row) => row?.id && Number.isFinite(row.score)) : [];
  } catch { return []; }
}

function Leaderboard({ rows }) {
  return <section className="leaderboard">
    <h2>On this device</h2>
    {rows.length ? <ol>{rows.slice(0, 10).map((row) =>
      <li key={row.id}><span>{row.name}</span><span>{row.score.toLocaleString()} pts · {row.wins} wins</span></li>
    )}</ol> : <p>Finished runs will appear here.</p>}
  </section>;
}

export default function Home() {
  const [game, setGame] = useState(null);
  const [practice, setPractice] = useState(null);
  const [practicePending, setPracticePending] = useState(false);
  const [practicePaused, setPracticePaused] = useState(false);
  const practiceLive = useRef(null);
  const practiceReading = useRef(false);
  // Tutorial effects reuse the duel's scene cues: each stage bumps its own turn counter.
  const [fx, setFx] = useState(null);
  const [fxBusy, setFxBusy] = useState(false);
  const fxTurn = useRef(0);
  const fxTimers = useRef([]);
  const [name, setName] = useState("");
  const [mode, setMode] = useState("title");
  const [clock, setClock] = useState(0);
  const [model, setModel] = useState("loading");
  const [rows, setRows] = useState([]);
  const [notice, setNotice] = useState("");
  const [runeNotice, setRuneNotice] = useState(null);
  const [shareMessage, setShareMessage] = useState("");
  const [cloudOptions, setCloudOptions] = useState(null);
  const [gameplayConsent, setGameplayConsent] = useState(false);
  const [shareStatus, setShareStatus] = useState("idle");
  const consentDialog = useRef(null);
  const upload = useRef(null);
  const gameplayWrites = useRef(Promise.resolve());
  const pendingDrawing = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [sensitivity, setSensitivity] = useState(1);
  const gameRoot = useRef(null);
  const expandedMode = useRef(false);
  const live = useRef(null);
  const predict = useRef(null);
  const canvas = useRef(null);
  const portraitHost = useRef(null);
  const enemyRunes = useRef([]);
  const audio = useRef(null);
  const lastRuneVariants = useRef(new Map());
  const view = useRef({ yaw: 0, pitch: 0, sensitivity: 1 });
  const onUnlock = useRef(() => {
    if (practiceLive.current && !live.current) setPracticePaused(true);
    else send("pause");
  });
  const saved = useRef(new Set());
  const mounted = useRef(false);

  async function prepare() {
    setModel("loading");
    try {
      predict.current = await loadRecognizer();
      if (mounted.current) setModel("ready");
    } catch {
      if (mounted.current) setModel("error");
    }
  }

  useEffect(() => {
    mounted.current = true;
    setRows(storedRuns());
    try {
      const value = Number(localStorage.getItem("spellcaster-mouse-sensitivity"));
      if (value >= .25 && value <= 3) changeSensitivity(value);
    } catch {}
    function screenChanged() {
      setFullscreen(document.fullscreenElement === gameRoot.current);
    }
    window.addEventListener("keydown", fullscreenKey);
    document.addEventListener("fullscreenchange", screenChanged);
    prepare();
    return () => {
      mounted.current = false;
      audio.current?.close();
      audio.current = null;
      window.removeEventListener("keydown", fullscreenKey);
      document.removeEventListener("fullscreenchange", screenChanged);
    };
  }, []);

  function fullscreenKey(event) {
    if (event.key === "Escape" && expandedMode.current) setExpandedMode(false);
    if (event.code !== "KeyF" || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
        event.target instanceof HTMLInputElement || event.target?.isContentEditable) return;
    event.preventDefault();
    toggleFullscreen();
  }

  async function toggleFullscreen() {
    if (expandedMode.current) {
      setExpandedMode(false);
      return;
    }
    try {
      if (document.fullscreenElement === gameRoot.current) await document.exitFullscreen();
      else await gameRoot.current.requestFullscreen();
    } catch {
      if (!document.fullscreenElement) setExpandedMode(true);
    }
  }

  function setExpandedMode(value) {
    expandedMode.current = value;
    setExpanded(value);
  }

  function changeSensitivity(value) {
    view.current.sensitivity = value;
    setSensitivity(value);
    try { localStorage.setItem("spellcaster-mouse-sensitivity", String(value)); } catch {}
  }

  function publish(next) {
    const previous = live.current;
    if (next?.phase === "preview" && (previous?.id !== next.id || previous?.turn !== next.turn)) {
      enemyRunes.current = next.incoming.map((element) => {
        const last = lastRuneVariants.current.get(element);
        let variant = Math.floor(Math.random() * (runeVariants - Number(last !== undefined)));
        if (last !== undefined && variant >= last) variant++;
        lastRuneVariants.current.set(element, variant);
        return { element, variant };
      });
    }
    live.current = next;
    setGame(next);
    if (next && !next.practice && (previous?.id !== next.id || previous.turn !== next.turn || previous.paused !== next.paused)) {
      const { id, turn, phase, slot, enemy, player, playerHP, enemyHP, incoming, spell, counter, hits, paused,
        score, wins, highest } = next;
      queueGameplayRecord({ type: "play", session: id, at: Date.now(), modelVersion, rulesVersion: rules.version,
        turn, phase, slot, enemy, player, playerHP, enemyHP, incoming, spell, counter, hits, paused, score, wins, highest,
      });
      if (phase === "over") shareCollection(id);
    }
    playDuelTransition(audio.current, previous, next);
  }

  function send(type, target = live.current, payload = {}) {
    const current = live.current;
    if (!current || !target) return null;
    let next = advance(current, { type, id: target.id, turn: target.turn, now: now(), ...payload });
    if (next !== current) {
      if (type === "prediction") {
        setRuneNotice(previous => ({ id: next.id, rune: payload.rune, key: (previous?.key ?? 0) + 1 }));
      }
      if (next.turn !== current.turn || next.paused) canvas.current?.clear();
      publish(next);
      if (next.paused || ["won", "over"].includes(next.phase)) canvas.current?.unlock();
    }
    return next;
  }

  useEffect(() => {
    if (!runeNotice) return;
    const timer = setTimeout(() => setRuneNotice(null), 1150);
    return () => clearTimeout(timer);
  }, [runeNotice]);

  useEffect(() => {
    if (!game || ["won", "over"].includes(game.phase)) return;
    function pulse() {
      const current = live.current;
      const time = now();
      setClock(time);
      if (current && !current.paused && time >= current.deadline) {
        canvas.current?.clear();
        send("tick", current);
      }
    }
    function visibility() { if (document.hidden) send("pause"); }
    function keys(event) {
      if (event.repeat || event.target instanceof HTMLInputElement) return;
      if (event.key === "Escape" && !document.pointerLockElement) send("pause");
      if (live.current?.paused) return;
      if (event.code === "KeyR") recenter();
      if (event.code === "KeyX") canvas.current?.clear();
    }
    pulse();
    const timer = setInterval(pulse, 40);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("keydown", keys);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("keydown", keys);
    };
  }, [game?.id, game?.phase]);

  useEffect(() => {
    if (game?.phase !== "over" || game.practice || saved.current.has(game.id)) return;
    saved.current.add(game.id);
    const row = {
      id: game.id, name: game.name, score: game.score, wins: game.wins,
      highest: game.highest, player: game.player, completed: Date.now(),
      rulesVersion: rules.version, modelVersion,
    };
    const next = [...storedRuns().filter((item) => item.id !== row.id), row].sort((a, b) =>
      b.score - a.score || b.wins - a.wins || b.highest - a.highest || a.completed - b.completed);
    setRows(next);
    try { localStorage.setItem(leaderboardKey, JSON.stringify(next)); }
    catch { setNotice("Local storage is unavailable. This score could not be saved."); }
  }, [game]);

  function begin(run, touch = false, enemy = randomElement()) {
    try {
      audio.current ??= createDuelAudio();
      audio.current?.resume();
    } catch {
      // Audio availability must not prevent a duel from starting.
    }
    const time = now();
    setClock(time);
    setNotice("");
    recenter();
    publish(openDuel(run, time, enemy, enemySequence(levelAt(run.score), run.player)));
    if (!touch) canvas.current?.lock();
  }
  function recenter() {
    canvas.current?.clear();
    view.current.yaw = 0;
    view.current.pitch = 0;
  }
  function resume(event) {
    if (live.current?.paused) {
      audio.current?.resume();
      send("resume");
      if (event?.nativeEvent.pointerType !== "touch") canvas.current?.lock();
    }
  }
  const canStart = Boolean(cloudOptions?.enabled && gameplayConsent);

  function openConsent() {
    if (model !== "ready" || live.current) return;
    setShareMessage("");
    setCloudOptions(null);
    setGameplayConsent(false);
    setMode("consent");
  }

  function start(event) {
    if (model !== "ready" || live.current || mode !== "consent" || !canStart) return;
    setShareStatus("idle");
    begin({
      id: crypto.randomUUID(), turn: 0, player: randomElement(),
      name: Array.from(name.trim()).slice(0, 20).join("") || "Apprentice",
      score: 0, wins: 0, highest: 0,
    }, event.nativeEvent.pointerType === "touch");
  }

  useEffect(() => {
    if (mode !== "consent" || game) return;
    const dialog = consentDialog.current;
    dialog.showModal();
    const controller = new AbortController();
    fetch("/api/gameplay-collection", { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error("Storage status unavailable");
        return response.json();
      })
      .then(options => { if (!controller.signal.aborted) setCloudOptions(options); })
      .catch(() => { if (!controller.signal.aborted) setCloudOptions({ enabled: false }); });
    return () => {
      controller.abort();
      dialog.close();
    };
  }, [mode, game]);

  function queueGameplayRecord(record) {
    gameplayWrites.current = gameplayWrites.current.then(() => saveGameplayRecord(record))
      .catch(() => setShareMessage("Some gameplay data could not be saved on this device."));
  }

  async function shareCollection(id) {
    if (upload.current) return;
    setShareStatus("sending");
    upload.current = id;
    try {
      await pendingDrawing.current;
      await gameplayWrites.current;
      await shareGameplaySession(id);
      setShareStatus("saved");
    } catch (error) {
      setShareStatus("failed");
      setShareMessage(error.message || "Upload failed. Saved data stays in this browser.");
    } finally {
      upload.current = null;
    }
  }

  useEffect(() => {
    if (game || mode !== "title" || model !== "ready") return;
    function startOnKey(event) {
      if (event.repeat || event.defaultPrevented || event.isComposing ||
          event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
          ["Tab", "Escape", "Shift", "Control", "Alt", "Meta", "CapsLock", "NumLock"].includes(event.key) ||
          /^F\d+$/.test(event.key) || event.code === "KeyF") return;
      if (event.target?.closest?.("button, a, input, select, textarea, [contenteditable]") &&
          ["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      openConsent();
    }
    window.addEventListener("keydown", startOnKey);
    return () => window.removeEventListener("keydown", startOnKey);
  }, [game, mode, model, name]);
  function updatePractice(next) {
    practiceLive.current = next;
    setPractice(next);
  }

  useEffect(() => () => clearFx(), []);

  function clearFx() {
    fxTimers.current.forEach(clearTimeout);
    fxTimers.current = [];
  }

  // stages: [{ at: milliseconds, run() }]. Drawing waits until the last stage has run.
  function runFx(stages) {
    clearFx();
    if (!stages.length) return;
    setFxBusy(true);
    const end = Math.max(...stages.map(stage => stage.at));
    for (const { at, run } of stages) fxTimers.current.push(setTimeout(run, at));
    fxTimers.current.push(setTimeout(() => setFxBusy(false), end));
  }

  const showFx = (state) => setFx({ ...state, turn: ++fxTurn.current });
  const sound = (name, delay) => audio.current?.play(name, delay);
  const castMs = playerCastDuration * 1000;
  const settleMs = castMs + 650;

  // The opponent casts a whole combo at once, as in the duel's preview phase.
  function previewFx(sequence, at = 0) {
    const previewMs = (rules.previewSeconds + (sequence.length - 1) * (enemyCastDuration + .05)) * 1000;
    return [{ at, run() {
      enemyRunes.current = sequence.map((element) => {
        const last = lastRuneVariants.current.get(element);
        let variant = Math.floor(Math.random() * (runeVariants - Number(last !== undefined)));
        if (last !== undefined && variant >= last) variant++;
        lastRuneVariants.current.set(element, variant);
        return { element, variant };
      });
      showFx({ pose: "cast", preview: true });
      sequence.forEach((element, index) => sound(element, enemyCastDelay(index)));
    } }, { at: at + previewMs, run: () => showFx({ pose: "idle" }) }];
  }

  // Effects for one recognized stroke, as the duel would play them.
  function strokeFx(before, after, attempt, drawing) {
    const step = currentStep(before);
    const stages = [];
    let end = 0;
    if (attempt.outcome === "accepted") {
      const { rune } = attempt;
      stages.push({ at: 0, run() {
        showFx({ playerAction: "cast", flight: true, spell: rune, drawing });
        sound(rune);
      } });
      const incoming = incomingSpell(before);
      if (step.kind === "shield") {
        // As in the duel: the opponent raises the counter as a guard, then the Focused spell shatters it.
        const block = rules.counterOf[rune];
        const breaks = Boolean(focusAt(before.guards)?.breaksShield);
        stages.push({ at: castMs, run() {
          showFx({ pose: "defend", guard: block });
          if (!breaks) sound("blocking");
        } });
        if (breaks) {
          stages.push({ at: castMs + 450, run() {
            showFx({ pose: "hurt", shieldBroken: true, impact: { id: `practice-${fxTurn.current}`, target: "enemy", elements: [rune] } });
            sound("shatter");
            sound("damage", .06);
          } });
        }
      } else if (!incoming) {
        stages.push({ at: castMs, run() {
          showFx({ pose: "hurt", impact: { id: `practice-${fxTurn.current}`, target: "enemy", elements: [rune] } });
          sound("damage");
        } });
      } else if (rune === expectedRune(before)) {
        const focused = !focusAt(before.guards) && focusAt(after.guards);
        stages.push({ at: castMs, run() {
          showFx({ playerAction: "counter", playerGuard: rune });
          sound("blocking");
          if (focused) sound("focus", .08);
        } });
      } else {
        stages.push({ at: castMs, run() {
          showFx({ playerAction: "damage", impact: { id: `practice-${fxTurn.current}`, target: "player", elements: [incoming] } });
          sound("damage");
        } });
      }
      const settle = step.kind === "shield" ? castMs + 1500 : settleMs;
      stages.push({ at: settle, run: () => showFx({ pose: "idle" }) });
      end = settle;
    }
    // The opponent casts its combo when a blocking step starts, and again after the player was hit.
    // Blocking one spell moves on to the next spell of the same combo without a new cast.
    const wasHit = attempt.outcome === "accepted" && incomingSpell(before) && attempt.rune !== expectedRune(before);
    const newCombo = after.step === before.step && after.slot !== before.slot && startsCombo(after);
    if (incomingSpell(after) && !after.done && (after.step !== before.step || wasHit || newCombo)) {
      stages.push(...previewFx(remainingSpells(after), end));
    }
    return stages;
  }

  function startPractice(event) {
    if (model !== "ready" || live.current) return;
    try {
      audio.current ??= createDuelAudio();
      audio.current?.resume();
    } catch {
      // Audio availability must not prevent the tutorial from starting.
    }
    clearFx();
    setFx(null);
    setFxBusy(false);
    setPracticePaused(false);
    setNotice("");
    updatePractice(startTutorial());
    setMode("practice");
    recenter();
    if (event?.nativeEvent?.pointerType !== "touch") canvas.current?.lock();
  }

  // Stop aiming and face the opponent when the panel needs the mouse (duel intro, end).
  function settleAim(state) {
    if (drawsInPanel(state)) return;
    canvas.current?.unlock();
    recenter();
  }

  function resumePractice() {
    if (!practiceLive.current || live.current || !drawsInPanel(practiceLive.current)) return;
    setPracticePaused(false);
    canvas.current?.lock();
  }

  function startPracticeDuel(event) {
    const ended = live.current?.practice && ["won", "over"].includes(live.current.phase);
    if (model !== "ready" || (live.current && !ended)) return;
    clearFx();
    setFx(null);
    setFxBusy(false);
    setPracticePaused(false);
    setShareMessage("");
    setShareStatus("idle");
    begin({ id: crypto.randomUUID(), turn: 0, player: tutorialPlayer, name: "Apprentice",
      score: 0, wins: 0, highest: 0, practice: true }, event?.nativeEvent?.pointerType === "touch", tutorialEnemy);
  }

  function leavePracticeDuel(nextMode = "title") {
    canvas.current?.unlock();
    publish(null);
    updatePractice(null);
    setMode(nextMode);
  }

  function skipPractice() {
    const before = practiceLive.current;
    const after = skipStep(before);
    updatePractice(after);
    settleAim(after);
    const next = incomingSpell(after);
    runFx(next ? previewFx(remainingSpells(after)) : []);
  }

  function exitPractice() {
    clearFx();
    setFx(null);
    setFxBusy(false);
    setPracticePaused(false);
    canvas.current?.unlock();
    canvas.current?.clear();
    updatePractice(null);
    practiceReading.current = false;
    setPracticePending(false);
    setMode("title");
  }

  // Tutorial strokes are recognized like duel strokes but never saved or shared.
  async function practiceRelease(points) {
    const state = practiceLive.current;
    if (!state || state.done || practiceReading.current) return;
    practiceReading.current = true;
    setPracticePending(true);
    let attempt;
    let stroke;
    try {
      stroke = rasterize(points);
      if (!stroke) attempt = { outcome: "too-short" };
      else {
        const prediction = await predict.current(stroke.pixels);
        attempt = { outcome: castOutcome(prediction), rune: prediction.rune };
      }
    } catch {
      attempt = { outcome: "inference-error" };
    } finally {
      practiceReading.current = false;
      setPracticePending(false);
      canvas.current?.clear();
    }
    if (practiceLive.current !== state) return;
    const next = checkAttempt(state, attempt);
    updatePractice(next);
    runFx(strokeFx(state, next, attempt, stroke?.drawing));
    settleAim(next);
    if (["accepted", "not-a-rune", "low-confidence"].includes(attempt.outcome)) {
      setRuneNotice(previous => ({ id: "practice", rune: attempt.outcome === "accepted" ? attempt.rune : null,
        key: (previous?.key ?? 0) + 1 }));
    }
  }

  useEffect(() => {
    if (!practice || game) return;
    function keys(event) {
      if (event.repeat || event.target instanceof HTMLInputElement) return;
      if (event.code === "KeyR") recenter();
      if (event.code === "KeyX") canvas.current?.clear();
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [Boolean(practice), game]);

  function releaseDrawing(points, inputDetails) {
    if (practiceLive.current && !live.current) {
      void practiceRelease(points);
      return;
    }
    const task = recognize(points, inputDetails);
    pendingDrawing.current = task;
    void task.finally(() => {
      if (pendingDrawing.current === task) pendingDrawing.current = null;
    });
  }

  async function recognize(points, inputDetails) {
    const turn = live.current;
    if (!turn || turn.pending || !send("release", turn)?.pending) return;
    const started = now();
    let stroke;
    let prediction;
    let result;
    let outcome;
    try {
      stroke = rasterize(points);
      if (!stroke) {
        outcome = "too-short";
        result = { message: "Draw a longer continuous stroke." };
      } else {
        prediction = await predict.current(stroke.pixels);
        outcome = prediction.rune === "none" ? "not-a-rune"
          : prediction.score >= 0.60 ? "accepted" : "low-confidence";
        result = outcome === "accepted"
          ? { rune: prediction.rune, drawing: stroke.drawing } : { message: "Rune unclear. Try again." };
      }
    } catch {
      outcome = "inference-error";
      result = { message: "Recognition failed. Try the stroke again." };
    }
    if (!turn.practice) queueGameplayRecord({
      type: "drawing", session: turn.id, at: Date.now(), modelVersion, turn: turn.turn,
      phase: turn.phase, rulesVersion: rules.version, incoming: turn.phase === "defend" ? turn.incoming[turn.slot] : null,
      points, ...inputDetails, outcome,
      pixels: stroke ? Array.from(stroke.pixels) : null, prediction: prediction ?? null,
      recognitionMs: now() - started,
    });
    try {
      send("prediction", turn, result);
    } finally {
      if (live.current?.id === turn.id && live.current.turn === turn.turn) canvas.current?.clear();
    }
  }
  function finish() {
    const current = live.current;
    if (!current || current.phase === "over" || (!current.paused && current.phase !== "won")) return;
    canvas.current?.clear();
    publish({ ...current, turn: current.turn + 1, phase: "over", paused: false, pending: false, feedback: "Run ended." });
  }

  const active = game && inputPhases.includes(game.phase) && !game.paused && clock < game.deadline;
  const practicing = Boolean(practice && !game);
  const practiceAim = practicing && drawsInPanel(practice) && !practicePaused;
  const practiceFocus = practicing ? focusAt(practice.guards) : null;
  const practiceView = practicing ? fx : null;
  const canAim = Boolean(game && !game.paused && !["won", "over"].includes(game.phase));
  const defending = game && ["defend", "defenseFlight", "defenseResult"].includes(game.phase);
  const incoming = defending ? game.incoming[game.slot] : null;
  const enemy = game?.enemy || tutorialEnemy;
  const playerSpell = ["enemyDefense", "defenseFlight"].includes(game?.phase) ? game.spell : null;
  const guard = game?.phase === "enemyDefense" && game.counter === rules.counterOf[game.spell] ? game.counter : null;
  const playerGuard = game?.phase === "defenseResult" && game.hits[0] === 0 ? game.spell : null;
  const impact = useMemo(() => damageCue(game), [game]);
  const focus = focusAt(game?.guardStreak);
  const shieldBroken = Boolean(game?.shieldBroken && ["attackResult", "won"].includes(game.phase));
  const playerAction = game?.phase === "over" && game.playerHP === 0 ? "elimination"
    : game?.phase === "defenseResult" && game.hits.some(Boolean) ? "damage"
    : playerSpell ? "cast"
    : game?.phase === "defenseResult" && game.hits.includes(0) ? "counter" : null;
  const holdingGuard = game?.phase === "attackResult" && game.hits.length > 0 && game.hits.every(hit => hit === 0);
  const pose = game?.phase === "preview" ? "cast" : guard || holdingGuard ? "defend"
    : game?.phase === "won" ? "defeat" : game?.phase === "attackResult" && game.hits.some(Boolean) ? "hurt" : "idle";
  const shownPose = game ? pose : practiceView?.pose ?? "idle";
  const shownAction = game ? playerAction : practiceView?.playerAction ?? null;
  const shownTurn = game ? game.turn : practiceView?.turn;

  return <>
    <Head>
      <title>Spellcaster | Rune Duels</title>
      <meta name="description" content="Draw elemental runes to attack and counter in an endless wizard duel." />
      {elements.map(element => <link key={element} rel="preload" as="image" href={runeStrip(element)} />)}
    </Head>
    <main className={expanded ? "game expanded" : "game"} ref={gameRoot}>
      <section className={game || practicing ? "arena" : "arena title-arena"} data-paused={game?.paused || undefined} aria-label="Wizard duel arena" onClick={(event) => {
      if (!game && mode === "title" && !event.target.closest(".title-menu")) openConsent();
      if (practicing && practicePaused && !event.target.closest(".tutorial-panel")) resumePractice();
      }}>
        <DuelScene element={enemy} player={game?.player ?? (practicing ? tutorialPlayer : undefined)} pose={shownPose} view={view}
          playerAction={shownAction} impact={game ? impact : practiceView?.impact ?? null} guard={game ? guard : practiceView?.guard ?? null}
          playerGuard={game ? playerGuard : practiceView?.playerGuard ?? null}
          focus={focus || practiceFocus} shieldBroken={game ? shieldBroken : Boolean(practiceView?.shieldBroken)}
          turn={shownTurn} paused={Boolean(game?.paused)} portraitHost={portraitHost} />
        <img className={`enemy ${shownPose}`} src={sprite(enemy, shownPose)} alt={game ? `${label(enemy)} wizard` : ""} />
        <AimCanvas controls={canvas} canAim={canAim || practiceAim} enabled={Boolean(active) || practiceAim}
          locked={Boolean(game?.pending) || (practicing && (practicePending || fxBusy))}
          view={view} onUnlock={onUnlock} onRelease={releaseDrawing} />
        {active && game.phase === "attack" && <div className="focus-combo cast-prompt" aria-hidden="true">Cast!</div>}
        {focus && <div key={focus.guards} className="focus-combo" style={{ color: focus.color }} role="status">
          <span>Focused!</span>
          <span>{game.guardStreak} guards</span>
        </div>}
        {practiceFocus && <div key={`practice-focus-${practice.guards}`} className="focus-combo practice-focus"
          style={{ color: practiceFocus.color }} role="status">
          <span>Focused!</span>
          <span>{practice.guards} guards</span>
        </div>}
        {runeNotice && runeNotice.id === (game ? game.id : "practice") && <div key={`rune-notice-${runeNotice.key}`}
          className={`focus-combo rune-notice ${runeNotice.rune ?? ""}`} role="status">
          {runeNotice.rune ? `${label(runeNotice.rune)}!` : "What?"}
        </div>}
        {canAim && <button className="touch-start mobile-pause" onPointerUp={event => {
          if (event.pointerType === "touch") send("pause");
        }} onClick={() => send("pause")}>Pause</button>}
        {game && <div className="enemy-vitals">
          <Rune element={enemy} />
          <HealthBar hp={game.enemyHP} maximum={game.enemyMaxHP} owner="Enemy" />
        </div>}
        {(game?.phase === "preview" || practiceView?.preview) && <div key={shownTurn} className="enemy-spells" aria-hidden="true"
          style={{ "--cast-duration": `${enemyCastDuration}s` }}>
          {enemyRunes.current.map(({ element, variant }, index) => <span key={index}
            className={`enemy-spell ${element}`} style={{
              "--cast-delay": `${enemyCastDelay(index)}s`,
            }}>
            <span className="enemy-spell-glyph" style={{
              backgroundImage: `url(${runeStrip(element)})`,
              backgroundSize: `${runeVariants * 100}% 100%`,
              backgroundPositionX: `${variant * 100 / (runeVariants - 1)}%`,
            }} />
          </span>)}
        </div>}
        {(playerSpell || practiceView?.flight) && <div key={`cast-${shownTurn}`} className="cast-flight"
          style={{ "--cast-duration": `${playerCastDuration}s` }} aria-hidden="true">
          <img className={playerSpell || practiceView.spell} src={game ? game.drawing : practiceView.drawing} alt="" />
        </div>}
        {game?.feedback && !["won", "over"].includes(game.phase) &&
          <p className="cast-feedback" aria-hidden="true">{game.feedback}</p>}
        {["damage", "elimination"].includes(shownAction) &&
          <div key={`damage-${shownTurn}`} className="player-hit" aria-hidden="true" />}
        {!game && (mode === "title" ? <>
          <p className="title-announcement" role="status">
            {model === "ready" ? <><span className="keyboard-start">Press any key to play</span><span className="touch-start">Tap to play</span></> : model === "loading" ? "Loading runes…" : "Runes could not load."}
          </p>
          <nav className="title-menu" aria-label="Spellcaster">
            {model === "error" && <button className="primary" onClick={prepare}>Retry loading</button>}
            <button onClick={() => setMode("tutorial")}>How to play</button>
            <button onClick={startPractice} disabled={model !== "ready"}>Tutorial</button>
            <button onClick={() => setMode("rankings")}>Rankings</button>
            {model === "ready" && <button className="primary touch-start" onClick={openConsent}>Play</button>}
            <button onClick={() => window.location.assign("/pvp")}>PvP</button>
            <button onClick={toggleFullscreen}>{fullscreen ? "Exit fullscreen" : expanded ? "Exit expanded view" : "Fullscreen"}</button>
          </nav>
        </> : mode === "consent" ? <dialog ref={consentDialog} className="consent-dialog panel" aria-labelledby="gameplay-consent-title"
          onCancel={event => { event.preventDefault(); setMode("title"); }}>
          <h1 id="gameplay-consent-title">Share gameplay data?</h1>
          <p>Your rune drawings, model predictions, timing, and duel events are shared with the project owner for model evaluation and training. Your leaderboard name stays on this device.</p>
          {cloudOptions?.enabled ? <label className="consent-option">
            <input type="checkbox" checked={gameplayConsent} onChange={event => setGameplayConsent(event.target.checked)} />
            <span>I agree to share my gameplay data.</span>
          </label> : <p role="status">{cloudOptions ? "Shared storage is unavailable. The duel cannot start." : "Checking shared storage…"}</p>}
          <p>The session uploads when the run ends or you choose End and save.</p>
          <button className="primary" onClick={start} disabled={!canStart || model !== "ready"}>Start duel</button>
          <button onClick={() => setMode("title")}>Back</button>
        </dialog> : mode === "practice" && practice ? <TutorialPanel state={practice} pending={practicePending} paused={practicePaused}
          onExit={exitPractice} onDuel={startPracticeDuel} onSkip={skipPractice} />
        : <div className="welcome panel">
            {mode === "tutorial" ? <>
              <h1>How to play</h1>
              <p>Move the mouse to look. Hold the primary button and trace a rune with the crosshair, then release. On touch, drag with one finger. The camera stays fixed while you draw a rune. Match incoming spells in order, or draw a rune to attack.</p>
              <p>Release each stroke to cast it. The counter list highlights the current incoming spell. X clears your stroke and R recenters. Press Esc or select your portrait to pause.</p>
              <div className="tutorial-runes">{elements.map((element) => <Rune key={element} element={element} named />)}</div>
              {model === "ready" && <button className="primary" onClick={startPractice}>Try the tutorial</button>}
            </> : <>
              <Leaderboard rows={rows} />
              <label htmlFor="name">Display name</label>
              <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Apprentice" />
            </>}
            <button onClick={() => setMode("title")}>Back</button>
        </div>)}
        {game?.paused && <div className="modal panel">
          <h1>Paused</h1>
          <label className="sensitivity" htmlFor="mouse-sensitivity">
            <span>Mouse sensitivity</span><output htmlFor="mouse-sensitivity">{sensitivity.toFixed(2)}×</output>
            <input id="mouse-sensitivity" type="range" min=".25" max="3" step=".05" value={sensitivity}
              onChange={(event) => changeSensitivity(Number(event.target.value))} />
          </label>
          <div className="row actions">
            <button className="primary" onClick={resume}>Resume duel</button>
            <button onClick={toggleFullscreen}>{fullscreen ? "Exit fullscreen" : expanded ? "Exit expanded view" : "Fullscreen"}</button>
            <button onClick={finish}>{game.practice ? "Leave duel" : "End and save"}</button>
          </div>
        </div>}
        {game?.practice && ["won", "over"].includes(game.phase) && <div className="modal panel">
          {game.phase === "won" ? <>
            <h1>Tutorial complete</h1>
            <p>You won your first duel. You are ready for a real run: levels get harder, opponents cast longer combos, and your score goes on the rankings.</p>
            <div className="row actions">
              {model === "ready" && <button className="primary" onClick={() => { leavePracticeDuel(); openConsent(); }}>Play</button>}
              <button onClick={() => leavePracticeDuel()}>Back to title</button>
            </div>
          </> : <>
            <h1>Duel lost</h1>
            <p>{game.playerHP === 0 ? "Your health ran out. Block each incoming spell with its counter, then attack." : "You left the duel."} Try the final duel again to finish the tutorial.</p>
            <div className="row actions">
              <button className="primary" onClick={startPracticeDuel}>Try again</button>
              <button onClick={() => leavePracticeDuel()}>Back to title</button>
            </div>
          </>}
        </div>}
        {game && !game.practice && ["won", "over"].includes(game.phase) && <div className="modal panel">
          <h1>{titles[game.phase]}</h1>
          <p>{game.phase === "won" ? `+${game.points} points · ` : ""}{game.score.toLocaleString()} total points · {game.wins} wins · Level {game.highest}</p>
          {game.phase === "won" ? <div className="row">
            <button className="primary" onClick={event => { if (live.current?.phase === "won") begin(live.current, event.nativeEvent.pointerType === "touch"); }}>Next duel</button>
            <button onClick={finish}>End and save</button>
          </div> : <>
            {notice && <p role="status">{notice}</p>}
            {shareMessage && <p role="status">{shareMessage}</p>}
            {shareStatus === "saved" && <p role="status">Gameplay shared with the project owner.</p>}
            {shareStatus === "sending" && <p role="status">Uploading gameplay…</p>}
            {shareStatus === "failed" && <button onClick={() => shareCollection(game.id)}>Retry sharing</button>}
            <Leaderboard rows={rows} />
            <button className="primary" disabled={shareStatus === "sending"} onClick={() => { publish(null); setMode("title"); }}>Return to title</button>
          </>}
        </div>}
      {game && <section className="hud" aria-label="Duel HUD">
        <CounterList incoming={incoming} />
        <div className="player-vitals">
          <button className="player-portrait" type="button" disabled={["won", "over"].includes(game.phase)}
            title={game.paused ? "Resume duel" : "Pause duel"}
            aria-label={`${label(game.player)} wizard. ${game.paused ? "Resume duel" : "Pause duel"}`}
            onClick={game.paused ? resume : () => send("pause")}>
            <span className="portrait-view" ref={portraitHost} aria-hidden="true" />
            <span className="portrait-fallback" aria-hidden="true"><Rune element={game.player} /></span>
          </button>
          <div className="player-health">
            <Rune element={game.player} />
            <HealthBar hp={game.playerHP} owner="Player" />
          </div>
        </div>
        <p className="sr-only" role="status">
          {titles[game.phase]}. {game.feedback} {incoming ? `Incoming: ${label(incoming)}.` : ""}
        </p>
      </section>}
      </section>
    </main>
  </>;
}
