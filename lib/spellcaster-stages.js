import { advance, elements, enemyCastDelay, enemySequence, openDuel, rules } from './spellcaster-game.js';

// The campaign is an isolated single-player mode. It reuses the existing
// five-element combat rules and the live six-class ONNX recognizer.
export const ACTS = Object.freeze([
  { number:1, kicker:'ACT I · THE EXILE', title:'Ashes of a Fallen Crown',
    summary:'The king is dead. Blamed for his murder, a retired wizard fights through the village and its outskirts.',
    ending:'A trail of violet sigils leads out of the village.' },
  { number:2, kicker:'ACT II · THE BOUND LEGIONS', title:'An Army Without a Will',
    summary:'The trail winds into the forest. Enchanted fighters guard the road to the northern mountains.',
    ending:'The road through the forest opens. The White Wizard’s tower lies ahead.' },
  { number:3, kicker:'ACT III · THE NAMELESS THRONE', title:'The Tower Beyond the Snow',
    summary:'Cross the snowy mountains and reach the one wizard who can lift the exile decree.',
    ending:'The dragon falls. The White Wizard finally tells you what happened to the king.' },
]);

const environments = ['village', 'village', 'outskirts', 'outskirts', 'outskirts', 'trail', 'trail',
  'forest', 'forest', 'forest', 'snow', 'snow', 'snow', 'tower', 'tower'];

const make = (i,id,name,kind,element,hp,damage,combo,seconds,defenseError,arena,extra={}) => Object.freeze({
  id,index:i,chapter:String(i).padStart(2,'0'),act:Math.ceil(i/5),name,kind,element,hp,damage,combo,seconds,defenseError,arena,
  environment:environments[i-1],
  grammar:i<=3?'single_basic':combo===1?'single_all':'any',
  weaknessRuneWeight:i>=12?2:1,
  tier:i<=3?'Initiate':i<=6?'Apprentice':i<=10?'Adept':i<=14?'Archmage':'Final Boss',
  ...extra,
});

export const STAGES = Object.freeze([
  make(1,'village-wizard','Village Pursuer','mage','water',3,5,1,5.5,.88,'forest',{
    weapon:'spell',intro:'A village wizard comes to enforce the exile decree.',note:'Watch the incoming rune, then draw its counter.',
    story:'The village wizard blocks your door and orders you to drop your wand.',
    winStory:'The pursuer falls back. The village bridge is your only way out.'}),
  make(2,'goblin','Goblin Scout','goblin','wind',4,6,1,5.3,.82,'forest',{
    weapon:'dagger',intro:'A quick scout attacks with wind-enchanted daggers.',note:'An enchanted weapon carries a readable elemental rune.',
    story:'A scout blocks the village bridge as the search closes in.',
    winStory:'The bridge is clear, but the gates are closing.'}),
  make(3,'kobold','Kobold Emberkeeper','kobold','fire',5,6,1,5.1,.76,'mines',{
    weapon:'spear',intro:'A kobold thrusts a spear burning with stolen embers.',note:'Recognize the element, not the shape of the weapon.',
    story:'On the outskirts, a kobold guards crystals stamped with a violet seal.',
    winStory:'The broken seal points toward the country trail.'}),
  make(4,'apprentice','Royal Apprentice','mage','water',7,7,1,4.9,.71,'courtyard',{
    weapon:'spell',intro:'A human apprentice casts spells under a stolen oath.',note:'Human mages use the game’s original animated wizard model.',
    story:'An apprentice follows the court’s order to arrest you.',
    winStory:'The apprentice lets slip that a wizard in the northern tower can lift the decree.'}),
  make(5,'orc-warrior','Orc Ironblade','orc','earth',8,7,1,4.7,.66,'fortress',{
    weapon:'sword',intro:'An orc warrior swings an earth-forged ironblade.',note:'The first chapter ends at the ruined watchtower.',
    story:'An orc guards the last village watchtower.',
    winStory:'Beyond the watchtower, a trail leads toward the forest.'}),
  make(6,'lizardman','Marsh Lizardman','lizardman','water',9,8,2,4.6,.63,'marsh',{
    weapon:'spear',intro:'A spear fighter chains two waterbound thrusts.',note:'Two incoming runes must be countered in order.',
    story:'A lizardman blocks a stream crossing on the country trail.',
    winStory:'The crossing is yours. A trail marker points into the woods.'}),
  make(7,'orc-shaman','Orc Bone Shaman','shaman','lightning',10,8,2,4.4,.57,'marsh',{
    weapon:'staff',intro:'A bone staff discharges two violent thunder sigils.',note:'Keep your guard streak to awaken Focused magic.',
    story:'A shaman guards the trail’s final shrine.',
    winStory:'The shrine falls silent. You head toward the trees.'}),
  make(8,'hexed-mage','Hexed Court Scholar','mage','wind',12,9,2,4.3,.51,'library',{
    weapon:'spell',intro:'A human scholar launches deceptive wind spells.',note:'The original wizard animations remain in use.',
    story:'A court scholar guards a flooded archive deep in the forest.',
    winStory:'The record contradicts the court’s account of the king’s last meal.'}),
  make(9,'werewolf','Moonbound Werewolf','werewolf','earth',14,9,2,4.1,.47,'moonwood',{
    weapon:'claw',intro:'A bound werewolf strikes with enchanted claws.',note:'Elemental claws can be blocked just like spells.',
    story:'A guardian of the northern forest bears a violet brand.',
    winStory:'The brand breaks and the guardian shows you the mountain pass.'}),
  make(10,'battlemage','Royal Battlemage','battlemage','lightning',16,9,2,3.9,.42,'citadel',{
    weapon:'spell',intro:'A trained royal battlemage knows how to ward your spells.',note:'Enemy shields grow more accurate; maintain Focused.',
    story:'A battlemage bars the forest’s northern edge.',
    winStory:'A witness confirms that a dragon guards the tower.'}),
  make(11,'orc-warlord','Orc Warlord','warlord','fire',18,10,3,3.8,.37,'ruins',{
    weapon:'axe',intro:'Three heavy, firebound axe strikes crash toward you.',note:'Three consecutive counters; each failure breaks your Focus.',
    story:'An orc warlord holds the first mountain pass.',
    winStory:'The path climbs higher through the snow.'}),
  make(12,'demon','Ashen Demon','demon','fire',20,10,3,3.65,.32,'inferno',{
    weapon:'claw',intro:'A demon rends the air with three burning sigils.',note:'Recognize the fire rune even when the attack is a claw.',
    story:'A demon guards the mountain’s violet furnace.',
    winStory:'The furnace goes dark. The chains in the distance begin to weaken.'}),
  make(13,'archmage','Nameless Archmage','archmage','wind',22,11,3,3.5,.26,'citadel',{
    weapon:'spell',intro:'An ancient human mage counters nearly every careless spell.',note:'Build Focused to pierce the mage’s shield.',
    story:'A faceless archmage guards the last stretch of the mountain road.',
    winStory:'The tower finally comes into view.'}),
  make(14,'high-chieftain','Orc High Chieftain','chieftain','earth',24,11,3,3.4,.21,'dragonpass',{
    weapon:'greatsword',intro:'A towering chieftain swings a dragon-scale greatsword.',note:'The final gate demands three precise guards.',
    story:'The high chieftain stands before the tower gate.',
    winStory:'The gate opens. A dragon stirs beside the tower.'}),
  make(15,'ancient-dragon','The Bound Dragon','dragon','fire',45,12,3,3.2,.12,'dragon',{
    weapon:'breath',intro:'A chained dragon attacks while the White Mage controls it from beside the throne.',
    note:'At 55% and 20% health, the dragon unleashes a five-fire-rune breath once. One element is sealed each round; all incoming attacks remain counterable.',
    story:'At the tower gate, the White Wizard stands beside a dragon bound by violet magic.',
    winStory:'The dragon falls. The White Wizard waits with an offer.',
    enrageAt:.55,enrageCombo:4,enrageSeconds:2.75,enrageDefenseError:.07,
    finalAt:.20,finalCombo:5,finalSeconds:2.35,finalDefenseError:.025}),
]);

export const STAGE_STORAGE_KEY='spellcaster-adventure-v1';
export const STORY_ENDING_KEY='spellcaster-adventure-ending-v1';
export const STORY_PAGES = Object.freeze({
  prologue: { image: "/assets/story/spellcaster-01-before-stage-1.png", title: "The Exile Decree" },
  bridge: { image: "/assets/story/spellcaster-02-after-stage-1.png", title: "The Bridge" },
  resolve: { image: "/assets/story/spellcaster-03-after-stage-2.png", title: "The Resolve" },
  choice: { image: "/assets/story/spellcaster-04-after-final-stage.png", title: "Truth and Choice" },
  fugitive: { image: "/assets/story/spellcaster-05-ending-fugitive.png", title: "Into the Fog" },
  nameless: { image: "/assets/story/spellcaster-06-ending-nameless.png", title: "The Nameless One" },
});

export function readStageProgress(storage) {
  try { const raw=JSON.parse(storage?.getItem(STAGE_STORAGE_KEY)??'{}');
    return Math.min(STAGES.length+1,Math.max(1,Number.isInteger(raw.unlocked)?raw.unlocked:1));
  } catch {return 1;}
}
export function writeStageProgress(storage,unlocked) {
  const next=Math.min(STAGES.length+1,Math.max(1,unlocked));
  try {storage?.setItem(STAGE_STORAGE_KEY,JSON.stringify({version:3,unlocked:next}));} catch {}
  return next;
}
export function stageLevel(stage,phase=1) {
  const end=phase===3, enraged=phase===2;
  return {level:stage.index,
    comboLength:end?stage.finalCombo:enraged?stage.enrageCombo:stage.combo,
    secondsPerRune:end?stage.finalSeconds:enraged?stage.enrageSeconds:stage.seconds,
    defenseError:end?stage.finalDefenseError:enraged?stage.enrageDefenseError:stage.defenseError,
    grammar:stage.grammar,weaknessRuneWeight:stage.weaknessRuneWeight, enemyHP:stage.hp, enemyDamage:stage.damage};
}
export function startStage(stage,time,player,random=Math.random,id=`stage-${Date.now()}`) {
  const run={id,turn:0,player,name:'The Exiled Spellcaster',score:0,wins:0,highest:0,guardStreak:0};
  const level=stageLevel(stage);
  const sequence=enemySequence(level,player,random);
  const initial=openDuel(run,time,stage.element,sequence,level);
  const battle={...initial,stageId:stage.id,stagePhase:1};
  return stage.kind==='dragon'?sealDragonRound({...battle,dragonBreath:false,pendingBreaths:0}):battle;
}
// Keep the fire counter available so every breath can be defended.
const dragonSeals=elements.filter(element=>element!==rules.counterOf.fire);
function sealDragonRound(game) {
  const sealedElement=dragonSeals[(dragonSeals.indexOf(game.sealedElement)+1)%dragonSeals.length];
  // A sealed counter must never turn an incoming rune into unavoidable damage.
  const incoming=game.incoming.map(rune=>rules.counterOf[rune]===sealedElement?'fire':rune);
  return {...game,sealedElement,incoming};
}

export function advanceStage(game,event) {
  const stage=STAGES.find(entry=>entry.id===game.stageId);
  if(stage?.kind==='dragon'&&event.type==='prediction'&&event.rune===game.sealedElement) {
    return advance(game,{...event,rune:undefined,message:`${game.sealedElement} is sealed. Draw another element.`});
  }
  let next=advance(game,event);
  if(next===game)return next;
  if(stage?.kind==='dragon'&&next.phase==='preview'&&next.turn!==game.turn) {
    const dragonBreath=game.pendingBreaths>0;
    const incoming=dragonBreath?Array(5).fill('fire'):next.incoming;
    const extraMs=Math.round((enemyCastDelay(incoming.length-1)-enemyCastDelay(next.incoming.length-1))*1000);
    next=sealDragonRound({...next,incoming,deadline:next.deadline+extraMs,remaining:next.remaining+extraMs,
      dragonBreath,pendingBreaths:Math.max(0,(game.pendingBreaths??0)-Number(dragonBreath))});
  }
  if(!stage||!Number.isFinite(next.enemyHP)||next.enemyHP<=0)return next;
  if(stage.kind==='dragon') {
    const crossed=[stage.enrageAt,stage.finalAt].filter(ratio=>game.enemyHP>stage.hp*ratio&&next.enemyHP<=stage.hp*ratio).length;
    if(crossed) {
      const stagePhase=next.enemyHP<=stage.hp*stage.finalAt?3:2;
      return {...next,stagePhase,level:stageLevel(stage,stagePhase),pendingBreaths:(next.pendingBreaths??0)+crossed,
        feedback:'The dragon inhales. Five fire runes are coming next round!'};
    }
  }
  return next;
}
