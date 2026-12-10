import Head from "next/head";
import dynamic from "next/dynamic";
import HealthBar from "../components/HealthBar";
import FocusNotice from "../components/FocusNotice";
import { useRouter } from "next/router";
import { useEffect, useMemo, useRef, useState } from "react";
import CounterGuide, { Rune } from "../components/CounterGuide";
import AimCanvas from "../components/AimCanvas";
import IncomingRuneFlights, { chooseRuneVariants, previewCastingSlot, runeStrip, runeVariants } from "../components/IncomingRuneFlights";
import { MusicToggle } from "../components/ThemeMusic";
import { createDuelAudio, playDuelTransition } from "../lib/spellcaster-audio";
import { advance, damageCue, elements, enemyCastDelay, enemyCastDuration, enemySequence, focusAt, inputPhases, levelAt, openDuel, playerCastDuration, randomElement, rules } from "../lib/spellcaster-game";
import { loadRecognizer, modelVersion, rasterize } from "../lib/spellcaster-recognizer";
import { arenaForLevel } from "../lib/spellcaster-environments";
import { castOutcome, checkAttempt, currentStep, drawsInPanel, expectedRune, incomingSpell, remainingSpells, startsCombo, skipAfterMisses,
  skipStep, startTutorial, tutorialEnemy, tutorialPlayer, tutorialSteps } from "../lib/spellcaster-tutorial";
import { saveGameplayRecord, setStoryGameplayConsent, shareGameplaySession } from "../lib/spellcaster-collection";

const DuelScene = dynamic(() => import("../components/DuelScene"), { ssr: false });

const titles = {
  preview: "Incoming spell", defend: "Draw your counter", defenseFlight: "Counter cast", defenseResult: "Defense resolved",
  attack: "Draw your attack", enemyDefense: "Opponent counters", attackResult: "Attack resolved",
  won: "Duel won", over: "Run over",
};
const leaderboardKey = "spellcaster-runs-v1";
const sprite = (element, pose = "idle") => `/assets/wizards/${element}-${pose}.png`;
const now = () => performance.now();
const label = (element) => element[0].toUpperCase() + element.slice(1);

// Clean example of each rune from the enemy rune strips, used as a tracing guide.
const guideVariant = { fire: 0, water: 0, earth: 3, wind: 1, lightning: 6 };

function RuneGuide({ element }) {
  return <span className={`tutorial-glyph ${element}`} role="img" aria-label={`${label(element)} rune shape`} style={{
    backgroundImage: `url(${runeStrip(element)})`,
    backgroundPositionX: `${guideVariant[element] * 100 / (runeVariants - 1)}%`,
  }} />;
}

function TutorialPanel({ state, pending, paused, onSkip, onExit, onDuel }) {
  const step = currentStep(state);
  const stepNumber = Math.min(state.step + 1, tutorialSteps.length);
  const incoming = incomingSpell(state);
  const target = incoming ?? (step.kind === "weakness" ? step.enemy : null);
  const rune = expectedRune(state);
  const focus = focusAt(state.guards);
  const titles = {
    trace: "Trace a stroke",
    rune: rune ? `Draw ${label(rune)}` : "Draw a rune",
    scribble: "Try a scribble",
    counter: incoming ? `Block ${label(incoming)}` : "Block the spell",
    focus: "Build Focus",
    shield: "Break the block",
    weakness: "Hit the weakness",
    duel: "Final duel",
  };
  const instructions = {
    trace: "Hold and drag to draw. Release to finish.",
    rune: "Trace the shape in one stroke.",
    scribble: "Draw a messy line. It should cast nothing.",
    counter: "Draw the counter shown.",
    focus: "Block six in a row to break shields.",
    shield: "Cast any rune to shatter the shield.",
    weakness: "Draw the weakness rune for double damage.",
    duel: "Block first, then attack. Win to finish.",
  };
  const comboStart = step.combo ? Math.floor(state.slot / step.combo) * step.combo : 0;
  const sequence = step.incoming?.slice(comboStart, step.combo ? comboStart + step.combo : undefined);

  return <div className="welcome panel tutorial-panel">
    <div className="tutorial-progress">
      <span>Tutorial</span><progress value={stepNumber} max={tutorialSteps.length} aria-label="Tutorial progress" />
      <span>{stepNumber}/{tutorialSteps.length}</span>
    </div>
    <h1>{titles[step.kind]}</h1>
    {sequence?.length > 1 && <ol className="tutorial-incoming" aria-label="Incoming spell order">
      {sequence.map((element, offset) => {
        const index = comboStart + offset;
        return <li key={index} aria-current={index === state.slot ? "step" : undefined}
          className={index < state.slot ? "blocked" : undefined}>
          <span aria-hidden="true">{index < state.slot ? "✓" : offset + 1}</span><Rune element={element} named />
        </li>;
      })}
    </ol>}
    {rune && <div className="tutorial-rune-pair">
      {target && <>
        <div className="tutorial-rune-card">
          <span>{incoming ? "Incoming" : "Enemy"}</span>
          <RuneGuide element={target} />
          <strong>{label(target)}</strong>
        </div>
        <span className="tutorial-arrow" aria-hidden="true">→</span>
      </>}
      <div className="tutorial-rune-card tutorial-rune-target">
        {target && <span>Draw</span>}
        <RuneGuide element={rune} />
        {target && <strong>{label(rune)}</strong>}
      </div>
    </div>}
    {step.kind === "focus" && <div className="tutorial-focus">
      <meter value={state.guards} min={0} max={6} aria-label="Consecutive blocks" />
      <span>{state.guards}/6 blocks</span>
    </div>}
    {step.kind === "shield" && <span className="tutorial-effect">Focused · {focus?.damage ?? 1} damage</span>}
    {step.kind === "duel" && <span className="tutorial-effect"><Rune element={step.enemy} named /> wizard</span>}
    <p className="tutorial-instruction">{instructions[step.kind]}</p>
    <p className="tutorial-message" role="status">{pending ? "Reading rune…" : state.message}</p>
    {paused && step.kind !== "duel" && <p className="tutorial-hint">Select the arena to resume drawing.</p>}
    <div className="row actions">
      {step.kind === "duel" && <button className="primary" onClick={onDuel}>Start duel</button>}
      {state.misses >= skipAfterMisses && step.kind !== "duel" && <button onClick={onSkip}>Skip step</button>}
      <button onClick={onExit}>Exit tutorial</button>
    </div>
  </div>;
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

export async function getStaticProps() {
  if (process.env.NODE_ENV !== "development") return { props: { showDevMode: false } };
  const { existsSync } = await import("node:fs");
  const { join } = await import("node:path");
  return { props: { showDevMode: existsSync(join(process.cwd(), "pages", "spellcaster-dev.local.jsx")) } };
}

export default function Home({ practice: practiceConfig, showDevMode = false }) {
  const router = useRouter();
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
  const [titleRune, setTitleRune] = useState(null);
  const [shareMessage, setShareMessage] = useState("");
  const [cloudOptions, setCloudOptions] = useState(null);
  const [gameplayConsent, setGameplayConsent] = useState(false);
  const [consentTarget, setConsentTarget] = useState("endless");
  const [shareStatus, setShareStatus] = useState("idle");
  const consentDialog = useRef(null);
  const upload = useRef(null);
  const gameplayWrites = useRef(Promise.resolve());
  const pendingDrawing = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [sensitivity, setSensitivity] = useState(1);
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
      setFullscreen(document.fullscreenElement === document.documentElement);
    }
    screenChanged();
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
      if (document.fullscreenElement === document.documentElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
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
      enemyRunes.current = chooseRuneVariants(next.incoming, lastRuneVariants.current);
    }
    live.current = next;
    setGame(next);
    if (next?.shareGameplay && (previous?.id !== next.id || previous.turn !== next.turn || previous.paused !== next.paused)) {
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
      if (next.paused || next.phase === "over" || (next.practice && next.phase === "won")) canvas.current?.unlock();
    }
    return next;
  }

  useEffect(() => {
    if (!runeNotice) return;
    const timer = setTimeout(() => setRuneNotice(null), 1150);
    return () => clearTimeout(timer);
  }, [runeNotice]);

  useEffect(() => {
    if (game || mode !== "title" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let index = 0;
    let hide;
    function demonstrate() {
      setTitleRune({ element: elements[index % elements.length], variant: index % runeVariants, key: index++ });
      hide = setTimeout(() => setTitleRune(null), 1700);
    }
    const interval = setInterval(demonstrate, 4400);
    demonstrate();
    return () => {
      clearInterval(interval);
      clearTimeout(hide);
      setTitleRune(null);
    };
  }, [game, mode]);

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
    if (practiceConfig || game?.phase !== "over" || game.practice || saved.current.has(game.id)) return;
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
  }, [game, practiceConfig]);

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
    const continuing = run.phase === "won";
    const opponents = elements.filter(element => element !== run.enemy);
    const opponent = continuing ? opponents[Math.floor(Math.random() * opponents.length)] : enemy;
    if (continuing) canvas.current?.clear();
    else {
      recenter();
      if (practiceConfig?.sensitivity != null) {
        view.current.sensitivity = practiceConfig.sensitivity;
        setSensitivity(practiceConfig.sensitivity);
      }
    }
    const duel = practiceConfig
      ? practiceConfig.createDuel(run, time, opponent)
      : openDuel(run, time, opponent, enemySequence(levelAt(run.score), run.player));
    publish(continuing ? { ...duel, revealTurn: duel.turn } : duel);
    if (!continuing && !touch) canvas.current?.lock();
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
  const canStart = Boolean(cloudOptions?.localPlay || (cloudOptions?.enabled && gameplayConsent));

  function openConsent(event, target = "endless") {
    if ((target === "endless" && model !== "ready") || live.current) return;
    if (practiceConfig && target === "endless") {
      begin({ id: crypto.randomUUID(), turn: 0, player: practiceConfig.player,
        name: "Practice", score: practiceConfig.score, wins: 0, highest: 0, shareGameplay: false,
        guardStreak: practiceConfig.guardStreak }, event?.nativeEvent?.pointerType === "touch" || !event);
      return;
    }
    setShareMessage("");
    setCloudOptions(null);
    setGameplayConsent(false);
    setConsentTarget(target);
    setMode("consent");
  }

  function start(event) {
    if (live.current || mode !== "consent" || !canStart) return;
    if (consentTarget === "story") {
      setStoryGameplayConsent(Boolean(cloudOptions.enabled && gameplayConsent));
      router.push("/story");
      return;
    }
    if (model !== "ready") return;
    setShareStatus("idle");
    begin({
      id: crypto.randomUUID(), turn: 0, player: randomElement(),
      name: Array.from(name.trim()).slice(0, 20).join("") || "Apprentice",
      score: 0, wins: 0, highest: 0, shareGameplay: Boolean(cloudOptions.enabled && gameplayConsent),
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
      if (practiceConfig) openConsent();
      else openConsent(undefined, "story");
    }
    window.addEventListener("keydown", startOnKey);
    return () => window.removeEventListener("keydown", startOnKey);
  }, [game, mode, model, name, practiceConfig]);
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
      enemyRunes.current = chooseRuneVariants(sequence, lastRuneVariants.current);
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
          : prediction.score >= (practiceConfig?.confidence ?? 0.60) ? "accepted" : "low-confidence";
        result = outcome === "accepted"
          ? { rune: prediction.rune, drawing: stroke.drawing } : { message: "Rune unclear. Try again." };
      }
    } catch {
      outcome = "inference-error";
      result = { message: "Recognition failed. Try the stroke again." };
    }
    if (turn.shareGameplay) queueGameplayRecord({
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
    if (!current || (!current.paused && current.phase !== "won") || current.phase === "over") return;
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
    : playerSpell ? "cast" : null;
  const holdingGuard = game?.phase === "attackResult" && game.hits.length > 0 && game.hits.every(hit => hit === 0);
  const demo = !game && mode === "title" ? titleRune : null;
  const revealingEnemy = Boolean(game?.phase === "preview" && game.revealTurn === game.turn);
  const formation = game?.enemyWizards.map(wizard => wizard.hp > 0 || wizard.element === enemy ? wizard.element : null) ?? [enemy];
  const primarySlot = formation.indexOf(enemy);
  const castingSlot = previewCastingSlot(game, clock);
  const pose = castingSlot === primarySlot || demo ? "cast" : guard || holdingGuard ? "defend"
    : game?.enemyHP === 0 ? "defeat" : game?.phase === "attackResult" && game.hits.some(Boolean) ? "hurt" : "idle";
  const shownPose = game || demo ? pose : practiceView?.pose ?? "idle";
  const shownAction = game ? playerAction : practiceView?.playerAction ?? null;
  const shownTurn = game?.turn ?? practiceView?.turn ?? demo?.key;

  return <>
    <Head>
      <title>Spellcaster | Rune Duels</title>
      <meta name="description" content="Draw elemental runes to attack and counter in an endless wizard duel." />
      {elements.map(element => <link key={element} rel="preload" as="image" href={runeStrip(element)} />)}
    </Head>
    <main className={expanded ? "game expanded" : "game"}>
      <section className={game || practicing ? "arena" : "arena title-arena"} data-paused={game?.paused || undefined} aria-label="Wizard duel arena" onClick={(event) => {
      if (!game && mode === "title" && !event.target.closest(".title-menu")) {
        if (practiceConfig) openConsent();
        else openConsent(undefined, "story");
      }
      if (practicing && practicePaused && !event.target.closest(".tutorial-panel")) resumePractice();
      }}>
        <DuelScene element={enemy} player={game?.player ?? (practicing ? tutorialPlayer : undefined)} pose={shownPose} view={view}
          environment={practiceConfig?.environment ?? (game && !game.practice ? arenaForLevel(game.level.level) : "outskirts")}
          sceneSettings={practiceConfig?.sceneSettings}
          formation={formation} castingSlot={castingSlot} revealEnemy={revealingEnemy}
          castRune={playerSpell ?? practiceView?.spell} playerAction={shownAction} impact={game ? impact : practiceView?.impact ?? null} guard={game ? guard : practiceView?.guard ?? null}
          playerGuard={game ? playerGuard : practiceView?.playerGuard ?? null}
          focus={focus || practiceFocus} shieldBroken={game ? shieldBroken : Boolean(practiceView?.shieldBroken)}
          turn={shownTurn} paused={Boolean(game?.paused)} portraitHost={portraitHost} />
        <img className={`enemy ${shownPose}${revealingEnemy ? " enemy-reveal" : ""}`} src={sprite(enemy, shownPose)} alt={game ? `${label(enemy)} wizard` : ""} />
        <AimCanvas controls={canvas} canAim={canAim || practiceAim} enabled={Boolean(active) || practiceAim}
          locked={Boolean(game?.pending) || (practicing && (practicePending || fxBusy))}
          view={view} onUnlock={onUnlock} onRelease={releaseDrawing} />
        {active && game.phase === "attack" && <div className="focus-combo cast-prompt" aria-hidden="true">Cast!</div>}
        <FocusNotice focus={focus} guards={game?.guardStreak} />
        {(game?.pending || practicePending) && <div className="focus-combo rune-notice rune-reading" role="status" aria-label="Recognizing rune">…</div>}
        {practiceFocus && <div key={`practice-focus-${practice.guards}`} className="focus-combo practice-focus"
          style={{ color: practiceFocus.color }} role="status">
          <span>Focused!</span>
          <span>{practice.guards} guards</span>
        </div>}
        {!game?.pending && !practicePending && runeNotice && runeNotice.id === (game ? game.id : "practice") && <div key={`rune-notice-${runeNotice.key}`}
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
        {game?.enemyWizards.map(({ element, hp, maxHP }, index) => hp > 0 && element !== enemy && <div key={element} className="enemy-vitals supporting-vitals" style={{
          left: `var(--caster-${index}-x, -25%)`,
          top: `var(--caster-${index}-bar-y, -25%)`,
          visibility: `var(--caster-${index}-bar-visibility, hidden)`,
        }}>
          <Rune element={element} />
          <HealthBar hp={hp} maximum={maxHP} owner={`${label(element)} enemy`} />
        </div>)}
        {(game?.phase === "preview" || practiceView?.preview) &&
          <IncomingRuneFlights key={shownTurn} runes={enemyRunes.current} singleCaster={!game} />}
        {(playerSpell || practiceView?.flight) && <div key={`cast-${shownTurn}`} className="cast-flight"
          style={{
            "--cast-duration": `${playerCastDuration}s`,
            "--cast-target-x": `var(--caster-${game?.slot ?? 0}-x, 50%)`,
            "--cast-target-y": `var(--caster-${game?.slot ?? 0}-y, 55%)`,
          }} aria-hidden="true">
          <span className={`wand-cast-flash ${playerSpell ?? practiceView?.spell}`} />
          <img className={playerSpell ?? practiceView?.spell} src={game?.drawing ?? practiceView?.drawing} alt="" />
        </div>}
        {game && !game.pending && runeNotice?.id === game.id && !runeNotice.rune &&
          <span key={`fizzle-${runeNotice.key}`} className="wand-fizzle" aria-hidden="true"><i /><i /><i /></span>}
        {(guard || playerGuard) && <span key={`ward-${game.turn}`}
          className={`ward-ripple ${playerGuard ? "at-player" : "at-enemy"} ${playerGuard || guard}`} aria-hidden="true" />}
        {game?.feedback && !["won", "over"].includes(game.phase) &&
          <p className="cast-feedback" aria-hidden="true">{game.feedback}</p>}
        {["damage", "elimination"].includes(shownAction) &&
          <div key={`damage-${shownTurn}`} className="player-hit" aria-hidden="true" />}
        {!game && (mode === "title" ? <>
          <header className="title-heading">
            <h1>Spellcaster</h1>
            <p>Draw runes to cast and counter.</p>
          </header>
          {demo && <div key={demo.key} className={`title-rune-demo enemy-spell ${demo.element}`} aria-hidden="true">
            <span className="enemy-spell-glyph" style={{
              backgroundImage: `url(${runeStrip(demo.element)})`,
              backgroundSize: `${runeVariants * 100}% 100%`,
              backgroundPositionX: `${demo.variant * 100 / (runeVariants - 1)}%`,
            }} />
          </div>}
          <nav className="title-menu" aria-label="Spellcaster">
            <div className="title-actions">
              {practiceConfig
                ? <button className="primary" disabled={model === "loading"} onClick={model === "error" ? prepare : openConsent}>
                  {model === "error" ? "Retry loading" : "Start test duel"}
                </button>
                : <button className="primary" onClick={event => openConsent(event, "story")}>Play Story Mode</button>}
              {!practiceConfig && <button disabled={model !== "ready"} onClick={openConsent}>Endless</button>}
              <button onClick={() => router.push("/pvp")}>PvP</button>
            </div>
            {model === "loading" && <p role="status">Loading runes…</p>}
            <div className="title-options">
              {showDevMode && <button onClick={() => router.push("/spellcaster-dev.local")}>Dev Mode</button>}
              <button onClick={() => setMode("tutorial")}>How to play</button>
              {!practiceConfig && <button disabled={model !== "ready"} onClick={startPractice}>Tutorial</button>}
              <button onClick={() => setMode("rankings")}>Rankings</button>
              <button onClick={toggleFullscreen}>{fullscreen ? "Exit fullscreen" : expanded ? "Exit expanded view" : "Fullscreen"}</button>
              <MusicToggle />
            </div>
          </nav>
        </> : mode === "consent" ? <dialog ref={consentDialog} className="consent-dialog panel" aria-labelledby="gameplay-consent-title"
          onCancel={event => { event.preventDefault(); setMode("title"); }}>
          <h1 id="gameplay-consent-title">{cloudOptions?.localPlay ? "Local practice" : "Share gameplay data?"}</h1>
          {cloudOptions?.localPlay ? <p>Play locally. Gameplay data will not be collected.</p> : <>
          <p>Your rune drawings, model predictions, timing, and duel events are shared with the project owner for model evaluation and training. Your leaderboard name stays on this device.</p>
          {cloudOptions?.enabled ? <label className="consent-option">
            <input type="checkbox" checked={gameplayConsent} onChange={event => setGameplayConsent(event.target.checked)} />
            <span>I agree to share my gameplay data.</span>
          </label> : <p role="status">{cloudOptions ? "Shared storage is unavailable. The duel cannot start." : "Checking shared storage…"}</p>}
          <p>{consentTarget === "story" ? "Each duel uploads when it ends or you return to the stage map." : "The session uploads when the run ends or you choose End and save."}</p>
          </>}
          <button className="primary" onClick={start} disabled={!canStart || (consentTarget === "endless" && model !== "ready")}>{consentTarget === "story" ? "Enter Story Mode" : "Start duel"}</button>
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
        {game?.paused && <section className="adv-overlay" aria-label="Paused"><div className="adv-result-card">
          <span className="adv-detail-kicker">{game.practice ? "PRACTICE PAUSED" : "ENDLESS PAUSED"}</span>
          <h2>THE MAGIC RESTS</h2>
          <label className="adv-sensitivity" htmlFor="mouse-sensitivity">
            <span>Mouse sensitivity · <output htmlFor="mouse-sensitivity">{sensitivity.toFixed(2)}×</output></span>
            <input id="mouse-sensitivity" type="range" min=".25" max="3" step=".05" value={sensitivity}
              onChange={(event) => changeSensitivity(Number(event.target.value))} />
          </label>
          <button className="adv-quiet-button" onClick={toggleFullscreen}>{fullscreen ? "Exit fullscreen" : expanded ? "Exit expanded view" : "Fullscreen"}</button>
          <MusicToggle />
          <button className="adv-start" onClick={resume}>Resume duel</button>
          <button className="adv-quiet-button" onClick={finish}>{game.practice ? "Leave duel" : practiceConfig ? "End test duel" : "End and save"}</button>
        </div></section>}
        {game?.practice && ["won", "over"].includes(game.phase) && <div className="modal panel">
          {game.phase === "won" ? <>
            <h1>Tutorial complete</h1>
            <p>You won your practice duel.</p>
            <div className="row actions">
              <button className="primary" onClick={event => { leavePracticeDuel(); openConsent(event, "story"); }}>Play Story Mode</button>
              <button onClick={() => leavePracticeDuel()}>Back to title</button>
            </div>
          </> : <>
            <h1>Duel lost</h1>
            <p>{game.playerHP === 0 ? "Your health ran out. Block first, then attack." : "You left the duel."}</p>
            <div className="row actions">
              <button className="primary" onClick={startPracticeDuel}>Try again</button>
              <button onClick={() => leavePracticeDuel()}>Back to title</button>
            </div>
          </>}
        </div>}
        {game && !game.practice && ["won", "over"].includes(game.phase) && <section className="adv-overlay" aria-label="Endless results"><div className="adv-result-card">
          <span className="adv-detail-kicker">ENDLESS RESULTS</span>
          <h2>{titles[game.phase]}</h2>
          <div className="adv-result-stats"><span>{game.score.toLocaleString()} total points</span><span>{game.wins} wins</span><span>Level {game.highest}</span></div>
          {game.phase === "won" ? <>
            <button className="adv-start" onClick={event => begin(game, event.nativeEvent.pointerType === "touch")}>Next duel</button>
            <button className="adv-quiet-button" onClick={finish}>End and save</button>
          </> : <>
            {notice && <p role="status">{notice}</p>}
            {shareMessage && <p role="status">{shareMessage}</p>}
            {shareStatus === "saved" && <p role="status">Gameplay shared with the project owner.</p>}
            {shareStatus === "sending" && <p role="status">Uploading gameplay…</p>}
            {shareStatus === "failed" && <button className="adv-quiet-button" onClick={() => shareCollection(game.id)}>Retry sharing</button>}
            <Leaderboard rows={rows} />
            <button className="adv-start" disabled={shareStatus === "sending"} onClick={() => { publish(null); setMode("title"); }}>Return to title</button>
          </>}
        </div></section>}
      {game && <section className="hud" aria-label="Duel HUD">
        <CounterGuide incoming={incoming} />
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
