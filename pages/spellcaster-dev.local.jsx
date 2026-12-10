import Head from "next/head";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { elements, enemySequence, focusAt, openDuel, rules } from "../lib/spellcaster-game";
import { arenaEnvironments } from "../lib/spellcaster-environments";
import { STAGES } from "../lib/spellcaster-stages";
import Home from "./index";
import StoryMode from "./story";

const DuelScene = dynamic(() => import("../components/DuelScene"), { ssr: false });
const defaults = {
  fog: null, fogColor: null, skyColor: null, exposure: 1.13, moonlight: 2.25, pixelScale: 1,
  fov: null, yaw: 0, pitch: 0, cameraHeight: 1.7, cameraDistance: 8.8,
};
const combatDefaults = {
  playerHP: rules.startingHP, enemyHP: null, seconds: null, block: null, incoming: "random",
  enemyDamage: rules.baseDamage, playerDamage: rules.playerSpellDamage, weaknessMultiplier: rules.weaknessMultiplier,
  previewSeconds: rules.previewSeconds, resultMs: 650, confidence: .60, sensitivity: 1,
  openingPhase: "preview", weaknessWeight: null, score: null,
};
const hexColor = number => "#" + number.toString(16).padStart(6, "0");

export function getStaticProps() {
  return process.env.NODE_ENV === "development" ? { props: {} } : { notFound: true };
}

function Slider({ label, value, min, max, step, onChange }) {
  return <label className="slider">
    <span>{label} <output>{Number(value.toFixed(3))}</output></span>
    <input type="range" aria-label={label} value={value} min={min} max={max} step={step}
      onChange={event => onChange(Number(event.target.value))} />
  </label>;
}

export default function SpellcasterDev() {
  const [environment, setEnvironment] = useState("outskirts");
  const [status, setStatus] = useState("loading");
  const [settings, setSettings] = useState(defaults);
  const [combat, setCombat] = useState(combatDefaults);
  const [paused, setPaused] = useState(false);
  const [element, setElement] = useState("fire");
  const [player, setPlayer] = useState("water");
  const [rune, setRune] = useState("lightning");
  const [wizardCount, setWizardCount] = useState(null);
  const [difficulty, setDifficulty] = useState(1);
  const [focused, setFocused] = useState(0);
  const [testing, setTesting] = useState(false);
  const [storyStage, setStoryStage] = useState(0);
  const [storyPreview, setStoryPreview] = useState(null);
  useEffect(() => {
    const stage = Number(new URLSearchParams(window.location.search).get("stage"));
    if (Number.isInteger(stage) && stage >= 1 && stage <= STAGES.length) {
      setStoryStage(stage - 1);
      setStoryPreview({ stage: stage - 1 });
    }
  }, []);
  const [mobile, setMobile] = useState(false);
  const [cue, setCue] = useState({ name: "idle", turn: 0 });
  const view = useRef({ yaw: 0, pitch: 0, sensitivity: 1 });
  const select = (key, value) => {
    if (key === "yaw" || key === "pitch") view.current[key] = value * Math.PI / 180;
    setSettings(current => ({ ...current, [key]: value }));
  };
  const play = name => setCue(current => ({ name, turn: current.turn + 1 }));
  const level = rules.levels[difficulty - 1];
  const count = wizardCount ?? level.comboLength;
  const formation = [element, ...elements.filter(value => value !== element)].slice(0, count);
  const pose = { cast: "cast", ward: "defend", hit: "hurt", eliminate: "defeat", shatter: "hurt" }[cue.name] ?? "idle";
  const playerAction = { playerCast: "cast", playerHit: "damage", playerDefeat: "elimination" }[cue.name];
  const target = { hit: "enemy", shatter: "enemy", playerHit: "player", playerDefeat: "player" }[cue.name];
  const impact = target ? { id: String(cue.turn), target, elements: [rune], strong: true } : null;
  const palette = arenaEnvironments[environment];
  const actualSeconds = combat.seconds ?? level.secondsPerRune;
  const actualBlock = combat.block ?? Math.round((1 - level.defenseError) * 100);
  const selectCombat = (key, value) => setCombat(current => ({ ...current, [key]: value }));
  function practiceDuel(run, time) {
    const fixedRune = combat.incoming === "random" ? undefined : combat.incoming;
    const pattern = {
      ...level, comboLength: count, secondsPerRune: actualSeconds, defenseError: 1 - actualBlock / 100,
      grammar: count === level.comboLength && combat.weaknessWeight === null ? level.grammar : "any",
      weaknessRuneWeight: combat.weaknessWeight ?? level.weaknessRuneWeight,
      enemyDamage: combat.enemyDamage, playerDamage: combat.playerDamage, weaknessMultiplier: combat.weaknessMultiplier,
      previewSeconds: combat.previewSeconds, resultMs: combat.resultMs, openingPhase: combat.openingPhase, fixedRune,
    };
    const sequence = fixedRune ? Array(count).fill(fixedRune) : enemySequence(pattern, run.player);
    const duel = openDuel(run, time, element, sequence, pattern);
    const hp = combat.enemyHP ?? duel.enemyMaxHP;
    return { ...duel, playerHP: combat.playerHP, enemyHP: hp, enemyMaxHP: hp,
      enemyWizards: duel.enemyWizards.map(wizard => ({ ...wizard, hp, maxHP: hp })) };
  }

  if (storyPreview) return <>
    <StoryMode preview={storyPreview} />
    <button style={{ position: "fixed", left: 56, top: 12, zIndex: 50 }} onClick={() => setStoryPreview(null)}>Back to Dev Mode</button>
  </>;
  if (testing) return <>
    <Home practice={{ player, score: combat.score ?? level.minScore, guardStreak: focused, environment, sceneSettings: settings, createDuel: practiceDuel, confidence: combat.confidence, sensitivity: combat.sensitivity }} />
    <button style={{ position: "fixed", left: 12, top: 12, zIndex: 50 }} onClick={() => setTesting(false)}>Back to Dev Mode</button>
  </>;
  return <main className="dev-page">
    <Head><title>Spellcaster Dev Mode</title></Head>
    <header><h1>Spellcaster Dev Mode</h1><nav><Link href="/">Solo game</Link><Link href="/pvp">PvP lobby</Link></nav></header>
    <div className="dev-layout">
      <section className={mobile ? "arena dev-arena mobile" : "arena dev-arena"} aria-label="3D arena preview">
        <DuelScene environment={environment} onEnvironmentStatus={setStatus} sceneSettings={settings}
          view={view} element={element} player={player} pose={pose} playerAction={playerAction}
          castRune={playerAction === "cast" ? rune : null} formation={formation} turn={cue.turn}
          guard={cue.name === "ward" ? rune : null} playerGuard={cue.name === "playerWard" ? rune : null}
          impact={impact} focus={focusAt(focused)} shieldBroken={cue.name === "shatter"} paused={paused} />
      </section>
      <aside className="panel">
        <h2>Test duel setup</h2>
        <Slider label="Wizard count" value={count} min={1} max={5} step={1} onChange={setWizardCount} />
        <div className="wizard-count-options" aria-label="Wizard presets">
          {[1, 2, 3, 4, 5].map(value => <button key={value} aria-label={`${value} wizards`}
            aria-pressed={wizardCount === value} onClick={() => setWizardCount(value)}>{value}</button>)}
          <button aria-pressed={wizardCount === null} onClick={() => setWizardCount(null)}>Auto</button>
        </div>
        <button className="primary" onClick={() => setTesting(true)}>Open test duel</button>
        <details open><summary>Story Mode</summary><div className="dev-fields">
          <label>Stage <select aria-label="Story stage" value={storyStage} onChange={event => setStoryStage(Number(event.target.value))}>
            {STAGES.map((stage, index) => <option key={stage.id} value={index}>{stage.chapter} · {stage.name}</option>)}
          </select></label>
          <button onClick={() => setStoryPreview({ stage: storyStage })}>Open stage test</button>
          <div className="dev-buttons">
            {[
              ["prologue", "Prologue"], ["bridge", "After Stage 1"], ["resolve", "After Stage 2"],
              ["choice", "Final choice"], ["fugitive", "Ending 1"], ["nameless", "Ending 2"],
            ].map(([cutscene, label]) => <button key={cutscene} onClick={() => setStoryPreview({ stage: storyStage, cutscene })}>{label}</button>)}
          </div>
        </div></details>
        <details open><summary>Combat rules</summary><div className="dev-fields">

        <Slider label="Difficulty" value={difficulty} min={1} max={10} step={1} onChange={setDifficulty} />
        <Slider label="Seconds per rune" value={actualSeconds} min={.5} max={12} step={.1} onChange={value => selectCombat("seconds", value)} />
        <Slider label="AI block (%)" value={actualBlock} min={0} max={100} step={1} onChange={value => selectCombat("block", value)} />
        <Slider label="Starting player HP" value={combat.playerHP} min={1} max={100} step={1} onChange={value => selectCombat("playerHP", value)} />
        <Slider label="HP per enemy (0 = auto)" value={combat.enemyHP ?? 0} min={0} max={30} step={1} onChange={value => selectCombat("enemyHP", value || null)} />
        <label>Incoming runes <select value={combat.incoming} onChange={event => selectCombat("incoming", event.target.value)}>
          <option value="random">Difficulty pattern</option>
          {elements.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Wizard <select value={element} onChange={event => { setElement(event.target.value); play("idle"); }}>
          {elements.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Player element <select value={player} onChange={event => setPlayer(event.target.value)}>
          {elements.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Focused <select aria-label="Focused" value={focused} onChange={event => setFocused(Number(event.target.value))}>
          <option value="0">Off</option>
          <option value="1">1 guard</option>
          {rules.focusTiers.map(tier => <option value={tier.guards} key={tier.guards}>
            {tier.guards} guards · {tier.damage} damage{tier.breaksShield ? " · breaks shields" : ""}
          </option>)}
        </select></label>
          <label>Start phase <select value={combat.openingPhase} onChange={event => selectCombat("openingPhase", event.target.value)}>
            <option value="preview">Enemy casts first</option><option value="attack">Player attacks first</option>
          </select></label>
          <Slider label="Starting score" value={combat.score ?? level.minScore} min={0} max={10000} step={50} onChange={value => selectCombat("score", value)} />
          <Slider label="Player base damage" value={combat.playerDamage} min={1} max={30} step={1} onChange={value => selectCombat("playerDamage", value)} />
          <Slider label="Enemy base damage" value={combat.enemyDamage} min={1} max={40} step={1} onChange={value => selectCombat("enemyDamage", value)} />
          <Slider label="Weakness damage multiplier" value={combat.weaknessMultiplier} min={1} max={5} step={1} onChange={value => selectCombat("weaknessMultiplier", value)} />
          <Slider label="Bias toward player weakness" value={combat.weaknessWeight ?? level.weaknessRuneWeight} min={1} max={6} step={1} onChange={value => selectCombat("weaknessWeight", value)} />
          <Slider label="Enemy preview seconds" value={combat.previewSeconds} min={1} max={5} step={.1} onChange={value => selectCombat("previewSeconds", value)} />
          <Slider label="Hit and block hold (ms)" value={combat.resultMs} min={100} max={2000} step={50} onChange={value => selectCombat("resultMs", value)} />
          <Slider label="Rune confidence threshold" value={combat.confidence} min={.3} max={.99} step={.01} onChange={value => selectCombat("confidence", value)} />
          <Slider label="Aim sensitivity" value={combat.sensitivity} min={.25} max={3} step={.05} onChange={value => selectCombat("sensitivity", value)} />
          <button onClick={() => { setCombat(combatDefaults); setFocused(0); setDifficulty(1); setWizardCount(null); play("idle"); setPaused(false); }}>Reset combat</button>
        </div></details>
        <details><summary>Arena and camera</summary><div className="dev-fields">

        <label>Background <select value={environment} onChange={event => setEnvironment(event.target.value)}>
          {Object.entries(arenaEnvironments).map(([id, arena]) => <option key={id} value={id}>{arena.label}</option>)}
        </select></label>
        <p role="status">{status === "error" ? "Could not load the arena. Select a different background to retry." : status === "ready" ? "Background ready" : "Loading background…"}</p>
        <label className="toggle"><input type="checkbox" checked={mobile} onChange={event => setMobile(event.target.checked)} /> Mobile framing</label>
        <Slider label="Fog" value={settings.fog ?? palette.density} min={0} max={.065} step={.0005} onChange={value => select("fog", value)} />
        <label>Fog color <input type="color" value={settings.fogColor ?? hexColor(palette.fog)} onChange={event => select("fogColor", event.target.value)} /></label>
        <label>Sky color <input type="color" value={settings.skyColor ?? hexColor(palette.sky)} onChange={event => select("skyColor", event.target.value)} /></label>
        <Slider label="Moon light" value={settings.moonlight} min={0} max={4} step={.05} onChange={value => select("moonlight", value)} />
        <Slider label="Pixel resolution" value={settings.pixelScale} min={.4} max={2} step={.1} onChange={value => select("pixelScale", value)} />
        <Slider label="Exposure" value={settings.exposure} min={.45} max={2} step={.01} onChange={value => select("exposure", value)} />
        <Slider label="Field of view" value={settings.fov ?? (mobile ? 62 : 56)} min={35} max={85} step={1} onChange={value => select("fov", value)} />
        <Slider label="Yaw" value={settings.yaw} min={-135} max={135} step={1} onChange={value => select("yaw", value)} />
        <Slider label="Pitch" value={settings.pitch} min={-60} max={60} step={1} onChange={value => select("pitch", value)} />
        <Slider label="Camera height" value={settings.cameraHeight} min={.9} max={4.5} step={.1} onChange={value => select("cameraHeight", value)} />
        <Slider label="Camera distance" value={settings.cameraDistance} min={4} max={16} step={.1} onChange={value => select("cameraDistance", value)} />
        <button onClick={() => { setSettings(defaults); view.current.yaw = view.current.pitch = 0; }}>Reset view</button>
        </div></details>
        <details><summary>Animations and effects</summary><div className="dev-fields">
        <label>Effect element <select value={rune} onChange={event => setRune(event.target.value)}>
          {elements.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label className="toggle"><input type="checkbox" checked={paused} onChange={event => setPaused(event.target.checked)} /> Freeze animation preview</label>
        <div className="dev-buttons">
          {[["idle", "Idle"], ["cast", "Enemy cast"], ["ward", "Enemy ward"], ["hit", "Enemy hit"],
            ["eliminate", "Elimination"], ["playerCast", "Player cast"], ["playerWard", "Player ward"],
            ["playerHit", "Player hit"], ["playerDefeat", "Player defeat"], ["shatter", "Shield shatter"]].map(([id, label]) =>
            <button key={id} onClick={() => play(id)}>{label}</button>)}
        </div>
        </div></details>
      </aside>
    </div>
    <style jsx>{`
      .dev-page { max-width: 1440px; margin: auto; padding: 1rem; }
      header, nav { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; }
      header { justify-content: space-between; }
      .dev-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(240px, 20rem); gap: 1rem; align-items: start; }
      .dev-arena { position: sticky; top: 1rem; width: 100%; min-height: 0; height: auto; aspect-ratio: 16/9; }
      .dev-arena.mobile { width: min(100%, 350px); aspect-ratio: 9/16; justify-self: center; }
      aside { display: grid; gap: .6rem; padding: 1rem; }
      h2, p { margin: 0; }
      label { display: flex; justify-content: space-between; align-items: center; gap: .4rem; }
      .slider { display: grid; }
      .slider output { float: right; }
      input[type="range"] { width: 100%; }
      .toggle { justify-content: start; }
      details { border-top: 1px solid #a77b56; padding-top: .55rem; }
      summary { font-weight: 700; cursor: pointer; }
      .dev-fields { display: grid; gap: .55rem; padding-top: .55rem; }
      .wizard-count-options { display: flex; flex-wrap: wrap; gap: .3rem; }
      .wizard-count-options button[aria-pressed="true"] { outline: 2px solid #723956; outline-offset: 1px; }
      .dev-buttons { display: flex; flex-wrap: wrap; gap: .35rem; }
      @media (max-width: 760px) {
        .dev-layout { grid-template-columns: 1fr; }
        .dev-arena { position: relative; top: auto; }
      }
    `}</style>
  </main>;
}
