import Head from 'next/head';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';
import AimCanvas from '../components/AimCanvas';
import FocusNotice from '../components/FocusNotice';
import { MusicToggle, useThemeTrack } from '../components/ThemeMusic';
import StoryMap from '../components/StoryMap';
import { arenaEnvironments } from '../lib/spellcaster-environments';
import SpellFlight from '../components/SpellFlight';
import HealthBar from '../components/HealthBar';
import CounterGuide, { Rune } from '../components/CounterGuide';
import IncomingRuneFlights, { chooseRuneVariants, previewCastingSlot, runeStrip } from '../components/IncomingRuneFlights';
import { createAdventureAudio } from '../lib/adventure-audio';
import { damageCue, elements, focusAt, inputPhases, rules } from '../lib/spellcaster-game';
import { loadRecognizer, modelVersion, rasterize } from '../lib/spellcaster-recognizer';
import { saveGameplayRecord, shareGameplaySession, takeStoryGameplayConsent } from '../lib/spellcaster-collection';
import { ACTS, STAGES, STORY_PAGES, STORY_ENDING_KEY, advanceStage, readStageProgress, startStage, writeStageProgress } from '../lib/spellcaster-stages';

const DuelScene=dynamic(()=>import('../components/DuelScene'),{ssr:false});
const msNow=()=>performance.now();
const bossTheme = "/assets/audio/dragon-castle.mp3";
const elementName=(x)=>x?.slice(0,1).toUpperCase()+x?.slice(1);

function Vital({value,max}) {
  return <div className="adv-vital-bar" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
    <span style={{width:`${Math.max(0,value/max)*100}%`}} />
  </div>;
}

export default function StoryMode({ preview }) {
  const setThemeTrack = useThemeTrack();
  const [selected,setSelected]=useState(preview?.stage ?? 0);
  const [unlocked,setUnlocked]=useState(preview ? STAGES.length + 1 : 1);
  const [model,setModel]=useState('loading');
  const [game,setGame]=useState(null);
  const [clock,setClock]=useState(0);
  const [toast,setToast]=useState(null);
  const [playerElement,setPlayerElement]=useState('water');
  const [sensitivity,setSensitivity]=useState(1);
  const [detailsOpen,setDetailsOpen]=useState(Boolean(preview && !preview.cutscene));
  const [difficulty,setDifficulty]=useState("easy");
  const [scenePage,setScenePage]=useState(preview?.cutscene ?? null);
  const [soundOn,setSoundOn]=useState(true);
  const live=useRef(null), predictor=useRef(null), drawing=useRef(null);
  const shareGameplay=useRef(null);
  const collection=useRef(null);
  const view=useRef({yaw:0,pitch:0,sensitivity:1});
  const audio=useRef(null), done=useRef(new Set()), portrait=useRef(null);
  const root=useRef(null), mounted=useRef(false);
  const detailsDialog=useRef(null);
  const enemyRunes=useRef([]);
  const lastRuneVariants=useRef(new Map());
  const onUnlock=useRef(()=>{const current=live.current;if(current&&!current.paused&&!['won','over'].includes(current.phase))send('pause');});

  useEffect(() => () => setThemeTrack(), [setThemeTrack]);

  useEffect(()=>{
    mounted.current=true;
    shareGameplay.current ??= !preview && takeStoryGameplayConsent();
    if (!preview) try {setUnlocked(readStageProgress(window.localStorage));
      if (!window.localStorage.getItem('spellcaster-story-prologue-v2')) setScenePage("prologue");
    } catch {setUnlocked(1);}
    try {const old=Number(localStorage.getItem('spellcaster-mouse-sensitivity'));
      if(old>=.25&&old<=3){view.current.sensitivity=old;setSensitivity(old);}
    } catch {}
    loadRecognizer().then(fn=>{ predictor.current=fn;if(mounted.current)setModel('ready'); })
      .catch(()=>{if(mounted.current)setModel('error');});
    return()=>{mounted.current=false;audio.current?.close();};
  },[]);

  function recordGameplay(game, details) {
    const run = collection.current;
    if (!run || run.id !== game.id) return;
    run.pending = run.pending.then(() => saveGameplayRecord({
      session: game.id, at: Date.now(), turn: game.turn, phase: game.phase,
      modelVersion, rulesVersion: rules.version, ...details,
    }));
    run.pending.catch(() => {});
  }

  function update(next){
    const previous=live.current;
    live.current=next;setGame(next);
    if (next && (next.id !== previous?.id || next.turn !== previous.turn || next.phase !== previous.phase || next.paused !== previous.paused)) {
      const { slot, enemy, player, playerHP, enemyHP, incoming, spell, counter, hits, paused } = next;
      recordGameplay(next, { type: "play", slot, enemy, player, playerHP, enemyHP, incoming, spell, counter, hits: hits ?? [], paused });
    }
    if (collection.current && (!next || ["won", "over"].includes(next.phase))) {
      const run = collection.current;
      collection.current = null;
      run.pending.then(() => shareGameplaySession(run.id)).catch(error => {
        if (mounted.current) setToast({ message: error.message });
      });
    }
    const finalBattle = next?.stageId === STAGES.at(-1).id && !["won", "over"].includes(next.phase);
    setThemeTrack(finalBattle ? bossTheme : undefined);
    audio.current?.transition(previous,next);
    if(next?.phase==='preview' && (next.id!==previous?.id || next.turn!==previous.turn)) {
      enemyRunes.current = chooseRuneVariants(next.incoming, lastRuneVariants.current);
      drawing.current?.clear();
    }
  }
  function send(type,target=live.current,extra={}){
    const current=live.current;
    if(!current||!target)return;
    const next=advanceStage(current,{type,id:target.id,turn:target.turn,now:msNow(),...extra});
    if(next!==current){ update(next);if(next.paused||next.turn!==current.turn)drawing.current?.clear(); }
  }
  function start(index=selected,event){
    if(index+1>unlocked||model!=='ready')return;
    setDetailsOpen(false);
    try {audio.current??=createAdventureAudio();audio.current?.setEnabled(soundOn);audio.current?.resume();}catch{}
    const now=msNow();setClock(now);view.current.yaw=0;view.current.pitch=0;setToast(null);
    const next=startStage(STAGES[index],now,playerElement,Math.random,crypto.randomUUID());
    if (shareGameplay.current) collection.current = { id: next.id, pending: Promise.resolve() };
    update(next);
    if(event?.nativeEvent?.pointerType!=='touch') drawing.current?.lock();
  }
  function exitToMenu(){
    drawing.current?.clear();drawing.current?.unlock();
    update(null);setToast(null);
  }
  function resume(event){
    if(!live.current?.paused)return;
    audio.current?.resume();send('resume');
    if(event?.nativeEvent?.pointerType!=='touch')drawing.current?.lock();
  }
  useEffect(()=>{
    if(!game||['won','over'].includes(game.phase))return;
    const pulse=()=>{
      const time=msNow();setClock(time);
      const current=live.current;
      if(current&&!current.paused&&time>=current.deadline){drawing.current?.clear();send('tick',current);}
    };
    function onVisibility(){if(document.hidden)send('pause');}
    function onKey(event){
      if(event.target instanceof HTMLInputElement)return;
      if(event.key==='Escape'&&!document.pointerLockElement)send('pause');
      if(event.code==='KeyR'){view.current.yaw=0;view.current.pitch=0;}
      if(event.code==='KeyX')drawing.current?.clear();
    }
    pulse();const timer=setInterval(pulse,40);
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('keydown',onKey);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',onVisibility);window.removeEventListener('keydown',onKey);};
  },[game?.id,game?.phase]);
  useEffect(()=>{
    if(game?.phase!=='won'||done.current.has(game.id))return;
    done.current.add(game.id);
    const stageIndex=STAGES.findIndex(s=>s.id===game.stageId);
    const next=Math.max(unlocked,Math.min(STAGES.length+1,stageIndex+2));
    if (!preview) try {setUnlocked(writeStageProgress(localStorage,next));}catch {setUnlocked(next);}
    const interlude = { 0: "bridge", 1: "resolve", 14: "choice" }[stageIndex];
    if (interlude) setScenePage(interlude);
  },[game,unlocked,preview]);
  useEffect(()=>{
    if(!toast)return;
    const timer=setTimeout(()=>setToast(null),1300);
    return()=>clearTimeout(timer);
  },[toast]);
  async function onRelease(points, inputDetails){
    const initial=live.current;
    if(!initial||!inputPhases.includes(initial.phase)||initial.paused||initial.pending||msNow()>=initial.deadline)return;
    const begun=advanceStage(initial,{type:'release',id:initial.id,turn:initial.turn,now:msNow()});
    if(begun===initial||!begun.pending)return;
    update(begun);
    const started = msNow();
    let answer={message:'Try a clearer single-stroke rune.'};
    let stroke = null, prediction = null, outcome = "too-short";
    try {
      stroke=rasterize(points);
      if(stroke){
        prediction=await predictor.current(stroke.pixels);
        outcome = prediction.rune === "none" ? "not-a-rune" : prediction.score >= .60 ? "accepted" : "low-confidence";
        if(outcome === "accepted" && elements.includes(prediction.rune))answer={rune:prediction.rune,drawing:stroke.drawing};
      }
    } catch {outcome = "inference-error"; answer={message:'Rune recognition failed. Retry the stroke.'};}
    recordGameplay(initial, {
      type: "drawing", points, ...inputDetails, pixels: stroke ? Array.from(stroke.pixels) : null, prediction, outcome,
      incoming: initial.phase === "defend" ? initial.incoming[initial.slot] : null,
      recognitionMs: msNow() - started,
    });
    if(live.current?.id===initial.id && live.current.turn===initial.turn){
      send('prediction',initial,answer);
      setToast(answer.rune && answer.rune === initial.sealedElement
        ? { message: `${elementName(answer.rune)} is sealed. Draw another element.`, key: started }
        : { rune: answer.rune, key: started });
      drawing.current?.clear();
    }
  }

  const stage=STAGES[game?STAGES.findIndex(s=>s.id===game.stageId):selected] || STAGES[0];
  const inBattle=Boolean(game&&!['won','over'].includes(game.phase));
  useEffect(()=>{if(game&&['won','over'].includes(game.phase))drawing.current?.unlock();},[game?.phase]);
  const active=Boolean(game&&inputPhases.includes(game.phase)&&!game.paused&&!game.pending&&clock<game.deadline);
  const canAim=Boolean(inBattle&&!game.paused);
  const defending=Boolean(game&&['defend','defenseFlight','defenseResult'].includes(game.phase));
  const incoming=defending?game.incoming[game.slot]:null;
  const playerSpell=game&&['enemyDefense','defenseFlight'].includes(game.phase)?game.spell:null;
  const guard=game?.phase==='enemyDefense'&&game.counter===rules.counterOf[game.spell]?game.counter:null;
  const playerGuard=game?.phase==='defenseResult'&&game.hits?.[0]===0?game.spell:null;
  const focus=focusAt(game?.guardStreak);
  const impact=useMemo(()=>damageCue(game),[game]);
  const playerAction=game?.phase==='over'&&game.playerHP<=0?'elimination':
    game?.phase==='defenseResult'&&game.hits?.some(Boolean)?'damage':
    playerSpell?'cast':playerGuard?'counter':null;
  const castingSlot=previewCastingSlot(game,clock);
  const pose=castingSlot >= 0?(game?.dragonBreath?'breath':'cast'):guard?'defend':
    game?.phase==='won'?'defeat':game?.phase==='attackResult'&&game.hits?.some(Boolean)?'hurt':'idle';
  const cleared=game?.phase==='won';
  const failure=game?.phase==='over';
  const stageIndex=STAGES.findIndex(s=>s.id===stage.id);
  const act=ACTS[stage.act-1];
    const totalCleared=Math.max(0,unlocked-1);
  function closeCutscene() {
    if (!preview && scenePage === "prologue") {
      try { localStorage.setItem("spellcaster-story-prologue-v2", "1"); } catch {}
    }
    const ending = scenePage === "fugitive" || scenePage === "nameless";
    setScenePage(null);
    if (ending) exitToMenu();
  }
  function chooseEnding(ending) {
    if (!preview) try { localStorage.setItem(STORY_ENDING_KEY, ending); } catch {}
    setScenePage(ending);
  }
  const cutscene = scenePage ? STORY_PAGES[scenePage] : null;
  useEffect(() => {
    const dialog = detailsDialog.current;
    if (dialog && detailsOpen && !cutscene && !game) {
      dialog.showModal();
      return () => { if (dialog.open) dialog.close(); };
    }
  }, [detailsOpen, cutscene, game]);

  function selectStage(index) {
    setSelected(index);
    setDetailsOpen(true);
  }

  return <>
    <Head><title>Story Mode | Spellcaster</title><meta name="description" content="Follow an exiled wizard through fifteen stages and discover who poisoned the king." />
      {elements.map(element => <link key={element} rel="preload" as="image" href={runeStrip(element)} />)}
    </Head>
    <main className="adv-page" ref={root}>
      <div className={`arena adv-arena adv-${stage.arena}`} data-paused={game?.paused||undefined}>
        <DuelScene element={stage.element} opponentType={stage.kind} player={game?.player??null}
          pose={pose} view={view} castingSlot={castingSlot} environment={stage.environment} showWhiteWizard={Boolean(game && stage.kind === "dragon" && !cleared)}
          playerAction={playerAction} impact={impact} guard={guard}
          playerGuard={playerGuard} focus={focus} shieldBroken={game?.shieldBroken} turn={game?.turn}
          paused={Boolean(game?.paused)} portraitHost={portrait} castRune={playerSpell} />
        <AimCanvas controls={drawing} canAim={canAim} enabled={active} locked={Boolean(game?.pending)}
          view={view} onUnlock={onUnlock} onRelease={onRelease} />
        <div className="adv-scene-vignette" aria-hidden="true" />
        {inBattle && <>
          <FocusNotice focus={focus} guards={game.guardStreak} />
          <header className="adv-battle-head">
            <div className="adv-chapter-label">CHAPTER {stage.chapter} <span>·</span> {stage.tier.toUpperCase()}</div>
            <div className="adv-enemy-name">{stage.name}</div>
            <Vital value={game.enemyHP} max={game.enemyMaxHP} />
            {game.stagePhase>1&&<div className="adv-enraged">{game.stagePhase===3?'FINAL COMMAND · PHASE THREE':'AWAKENED · PHASE TWO'}</div>}
            {stage.kind==='dragon'&&game.sealedElement&&<span className="adv-dragon-seal">{game.dragonBreath?'FIRE BREATH ×5 · ':game.pendingBreaths?'BREATH INCOMING · ':''}{elementName(game.sealedElement).toUpperCase()} SEALED{game.dragonBreath?' · Guard with Water':''}</span>}
          </header>
          {active && game.phase === "attack" && <div className="focus-combo cast-prompt" aria-hidden="true">Cast!</div>}
          {game.pending && <div className="focus-combo rune-notice rune-reading" role="status" aria-label="Recognizing rune">…</div>}
          {!game.pending && toast && <div key={toast.key} className={`focus-combo rune-notice ${toast.rune ?? ""}`} role="status">
            {toast.message ?? (toast.rune ? `${elementName(toast.rune)}!` : "What?")}
          </div>}
          {canAim && <button className="touch-start mobile-pause" onPointerUp={event => {
            if (event.pointerType === "touch") send("pause");
          }} onClick={() => send("pause")}>Pause</button>}
          {game.phase==='preview' && <IncomingRuneFlights key={game.turn} runes={enemyRunes.current} singleCaster />}
          {playerSpell&&<SpellFlight id={game.turn} element={playerSpell} drawing={game.drawing} />}
          {!game.pending && toast && !toast.rune && !toast.message &&
            <span key={toast.key} className="wand-fizzle" aria-hidden="true"><i /><i /><i /></span>}
          {(guard || playerGuard) && <span key={`ward-${game.turn}`}
            className={`ward-ripple ${playerGuard ? "at-player" : "at-enemy"} ${playerGuard || guard}`} aria-hidden="true" />}
          {game.feedback && <p className="cast-feedback" role="status">{game.feedback}</p>}
          {playerAction === "damage" && <div key={game.turn} className="player-hit" aria-hidden="true" />}
          <section className="hud" aria-label="Duel HUD">
            {difficulty === "easy" && <CounterGuide incoming={incoming} />}
            <div className="player-vitals">
              <button className="player-portrait" type="button" title={game.paused ? "Resume duel" : "Pause duel"}
                aria-label={`${elementName(game.player)} wizard. ${game.paused ? "Resume duel" : "Pause duel"}`}
                onClick={game.paused ? resume : () => send("pause")}>
                <span className="portrait-view" ref={portrait} aria-hidden="true" />
                <span className="portrait-fallback" aria-hidden="true"><Rune element={game.player} /></span>
              </button>
              <div className="player-health">
                <Rune element={game.player} />
                <HealthBar hp={game.playerHP} owner="Player" />
              </div>
            </div>
          </section>
        </>}
        {!game && <section className="adv-selection" aria-label="Stage select">
          <StoryMap selected={detailsOpen ? selected : null} unlocked={unlocked} cleared={totalCleared}
            onSelect={selectStage} />
          <header className="adv-heading">
            <Link href="/" className="adv-back">← Back</Link>
            <div className="adv-map-progress"><h1>Story Mode</h1><small>{totalCleared} / {STAGES.length} cleared</small></div>
            <button className="adv-prologue-open" type="button" onClick={()=>setScenePage("prologue")}>Watch prologue</button>
          </header>
          <dialog className="adv-stage-dialog" ref={detailsDialog} aria-labelledby="stage-dialog-title"
            onCancel={event => { event.preventDefault(); setDetailsOpen(false); }}
            onClick={event => { if (event.target === event.currentTarget) setDetailsOpen(false); }}>
            <div className="adv-stage-details">
              <button type="button" className="adv-map-close" onClick={() => setDetailsOpen(false)}>Close<span className="sr-only"> stage details</span></button>
              <span className="adv-detail-kicker">STAGE {stage.index} · {arenaEnvironments[stage.environment].label}</span>
              <h2 id="stage-dialog-title">{stage.name}</h2>
              <blockquote className="adv-story-excerpt">“{stage.story}”</blockquote>
              <div className="adv-detail-stats"><span><b>{stage.hp}</b> ENEMY HP</span><span><b>{stage.combo}</b> RUNE COMBO</span><span><b>{stage.seconds.toFixed(1)}s</b> PER RUNE</span></div>
              <p className="adv-detail-hint">{stage.note}</p>
              <div className="adv-element-picker"><span>YOUR ELEMENT</span><div>{elements.map(e=><button key={e} type="button" className={playerElement===e?'picked':''} onClick={()=>setPlayerElement(e)} aria-pressed={playerElement===e}>{elementName(e)}</button>)}</div></div>
              <div className="adv-element-picker" role="group" aria-label="Difficulty">
                <span>DIFFICULTY</span>
                <div>{["easy", "hard"].map(mode => (
                  <button key={mode} type="button" className={difficulty === mode ? "picked" : ""}
                    aria-pressed={difficulty === mode} onClick={() => setDifficulty(mode)}>
                    {elementName(mode)}
                  </button>
                ))}</div>
              </div>
              <button className="adv-start" disabled={model!=='ready'} onClick={event => start(selected, event)}>
                {model==='loading'?'AWAKENING THE RUNES…':model==='error'?'MODEL UNAVAILABLE':'Start duel'}
              </button>
              {model==='error'&&<button onClick={()=>{setModel('loading');loadRecognizer().then(fn=>{predictor.current=fn;setModel('ready');}).catch(()=>setModel('error'));}}>Retry model</button>}
            </div>
          </dialog>
        </section>}
        {cutscene && <section className="adv-overlay adv-prologue-overlay" aria-label={cutscene.title}>
          <div className="adv-prologue-card">
            <div className="adv-prologue-top"><span>{cutscene.title}</span>
              {scenePage === "prologue" && <button type="button" onClick={closeCutscene} aria-label="Skip prologue">Skip</button>}
            </div>
            <picture>
              <source media="(max-width: 700px)" srcSet={cutscene.image.replace("/story/", "/story/mobile/")} />
              <img src={cutscene.image} alt={cutscene.title} className="adv-prologue-image" />
            </picture>
            <div className="adv-prologue-bottom">
              <div className="adv-prologue-actions">
                {scenePage === "choice" ? <>
                  <button type="button" onClick={() => chooseEnding("fugitive")}>Kill the White Wizard</button>
                  <button type="button" onClick={() => chooseEnding("nameless")}>Accept the bargain</button>
                </> : <button type="button" onClick={closeCutscene}>
                  {scenePage === "prologue" ? "Enter Story Mode" : "Continue"}
                </button>}
              </div>
            </div>
          </div>
        </section>}
        {game?.paused&&<section className="adv-overlay" aria-label="Paused">
          <div className="adv-result-card"><span className="adv-detail-kicker">STORY MODE PAUSED</span><h2>THE MAGIC RESTS</h2>
            <label className="adv-sensitivity">Mouse sensitivity · {sensitivity.toFixed(2)}×
              <input type="range" min=".25" max="3" step=".05" value={sensitivity} onChange={e=>{
                const n=Number(e.target.value);view.current.sensitivity=n;setSensitivity(n);
                try{localStorage.setItem('spellcaster-mouse-sensitivity',String(n));}catch{}
              }} />
            </label>
            <button className="adv-quiet-button" type="button" onClick={()=>{const next=!soundOn;setSoundOn(next);audio.current?.setEnabled(next);}}>{soundOn?'🔊 SOUND ON · CLICK TO MUTE':'🔇 SOUND OFF · CLICK TO UNMUTE'}</button>
            <MusicToggle />
            <button className="adv-start" onClick={resume}>RESUME THE TRIAL</button>
            <button className="adv-quiet-button" onClick={exitToMenu}>Return to stage selection</button>
          </div>
        </section>}
        {!cutscene && (cleared||failure)&&<section className="adv-overlay" aria-label="Stage results"><div className="adv-result-card">
          <span className="adv-detail-kicker">{cleared?'TRIAL COMPLETE':'TRIAL FAILED'} · CHAPTER {stage.chapter}</span>
          <h2>{cleared?(stageIndex===STAGES.length-1?'THE DRAGON FALLS':'VICTORY IS YOURS'):'THE ROAD CONTINUES'}</h2>
          <p>{cleared?stage.winStory:`${stage.name} bested you. Learn the counter pattern and rise again. The kingdom still needs you.`}</p>
          <div className="adv-result-stats"><span>{game.playerHP} HP remaining</span><span>{game.guardStreak} Focused guards</span></div>
          {cleared&&[4,9,14].includes(stageIndex)&&<p className="adv-story-stakes">{act.ending}</p>}
          {cleared && stageIndex+1<STAGES.length && <button className="adv-start" onClick={event=>{setSelected(stageIndex+1);start(stageIndex+1,event);}}>NEXT CHAPTER →</button>}
          {cleared && stageIndex === STAGES.length - 1 && <button className="adv-start" onClick={() => setScenePage("choice")}>View final choice</button>}
          {failure&&<button className="adv-start" onClick={event=>start(stageIndex,event)}>RETRY CHAPTER ↻</button>}
          <button className="adv-quiet-button" onClick={exitToMenu}>Choose a stage</button>
        </div></section>}
      </div>
    </main>
  </>;
}
