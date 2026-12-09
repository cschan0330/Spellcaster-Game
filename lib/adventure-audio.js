import { createDuelAudio, playDuelTransition } from './spellcaster-audio.js';

// Shared rune cues with Story Mode cues for boss phases and results.
export function createAdventureAudio() {
  const original=createDuelAudio();
  const Ctx=window.AudioContext||window.webkitAudioContext;
  const context=Ctx?new Ctx():null;
  const master=context?.createGain();
  if(master){master.gain.value=.22;master.connect(context.destination);}
  let enabled=true;
  function tone(freq,duration,type='sine',delay=0,fall=.36){
    if(!enabled||!context)return;
    const start=context.currentTime+delay;
    const osc=context.createOscillator(),gain=context.createGain();
    osc.type=type;osc.frequency.setValueAtTime(freq,start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(45,freq*fall),start+duration);
    gain.gain.setValueAtTime(.001,start);
    gain.gain.exponentialRampToValueAtTime(.38,start+.018);
    gain.gain.exponentialRampToValueAtTime(.001,start+duration);
    osc.connect(gain);gain.connect(master);osc.start(start);osc.stop(start+duration+.01);
    osc.onended=()=>{osc.disconnect();gain.disconnect();};
  }
  return {
    resume(){original?.resume();if(context?.state!=='running')context?.resume().catch(()=>{});},
    close(){original?.close();context?.close().catch(()=>{});},
    setEnabled(value){enabled=Boolean(value);original?.setVolume?.(enabled?1:0);if(master)master.gain.value=enabled ? .22 : 0;},
    transition(previous,next){
      if(!enabled||!next||next.paused)return;
      playDuelTransition(original,previous,next);
      if(previous?.id===next.id&&previous.turn===next.turn)return;
      if(next.stagePhase>1&&next.stagePhase!==previous?.stagePhase){tone(155,.8,'sawtooth',0,.2);tone(370,.8,'triangle',.12,.5);}
      if(next.phase==='won'){
        [392,494,587,784].forEach((freq,i)=>tone(freq,.65,'sine',i*.16,.97));
      }
      if(next.phase==='over')tone(195,.6,'triangle',0,.28);
    },
  };
}
