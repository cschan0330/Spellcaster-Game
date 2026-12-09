import * as T from 'three';
import { createDragonBreath } from './dragon-breath.js';

// Original, deliberately low-poly procedural enemies: no external art or model licenses.
const mat = (hex, extra = {}) => new T.MeshStandardMaterial({ color:hex, roughness:.83, flatShading:true, ...extra });
const C = {
  dark:mat(0x242033), iron:mat(0x464459,{metalness:.45}), edge:mat(0x9c91aa,{metalness:.5}),
  cloth:mat(0x272943), gold:mat(0xd5a95d,{metalness:.3}),
  eye:mat(0xffe69a,{emissive:0xf4b345,emissiveIntensity:1.3}),
};

function mesh(parent, geometry, material, pos, scale) {
  const item = new T.Mesh(geometry,material);
  if (pos) item.position.set(...pos);
  if (scale) item.scale.set(...scale);
  parent.add(item);
  return item;
}
const cube = (p,c,pos,size) => mesh(p,new T.BoxGeometry(1,1,1),c,pos,size);
const ball = (p,c,pos,size,seg=9) => mesh(p,new T.SphereGeometry(1,seg,6),c,pos,size);
const cone = (p,c,pos,r,h,seg=6) => mesh(p,new T.ConeGeometry(r,h,seg),c,pos);
const cyl = (p,c,pos,r0,r1,h,seg=8) => mesh(p,new T.CylinderGeometry(r0,r1,h,seg),c,pos);
function beam(p, material, from, to, radius=.08) {
  const a = new T.Vector3(...from), b = new T.Vector3(...to);
  const part = mesh(p,new T.CylinderGeometry(radius,radius,a.distanceTo(b),6),material);
  part.position.copy(a).add(b).multiplyScalar(.5);
  part.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),b.sub(a).normalize());
  return part;
}
function face(p,skin,eyeColor,height,width) {
  ball(p,skin,[0,height,0],[width,.37,.32]);
  for (const side of [-1,1]) {
    ball(p,eyeColor,[side*width*.39,height+.075,.299],[.069,.055,.037],7);
    cube(p,C.dark,[side*width*.39,height+.096,.334],[.033,.035,.014]);
  }
}
function gem(p, color, pos, scale=.16) {
  const glow = mat(color,{emissive:color,emissiveIntensity:.75});
  return mesh(p,new T.OctahedronGeometry(scale),glow,pos);
}
function floorRune(group, color, radius=1.05) {
  const ring = new T.Mesh(new T.TorusGeometry(radius,.014,4,48),new T.MeshBasicMaterial({color,transparent:true,opacity:.26,depthWrite:false}));
  ring.rotation.x = -Math.PI/2;
  ring.position.y=.04;
  group.add(ring);
  return ring;
}
function goblin(group) {
  const skin=mat(0x73a84e), darkGreen=mat(0x456b36), leather=mat(0x704e3a);
  const body = ball(group,leather,[0,1.04,0],[.48,.52,.29]);
  cube(group,C.gold,[0,.99,.29],[.39,.15,.05]);
  for (const s of [-1,1]) {
    beam(group,darkGreen,[s*.27,.75,0],[s*.35,.26,.08],.14);
    cube(group,C.dark,[s*.35,.19,.15],[.32,.24,.44]);
    beam(group,skin,[s*.45,1.31,0],[s*.65,.82,.17],.12);
    const ear = cone(group,skin,[s*.71,1.8,0],.16,.42,4);
    ear.rotation.z = -s*1.26;
  }
  face(group,skin,C.eye,1.67,.43);
  cone(group,darkGreen,[0,2.13,-.05],.38,.48,7);
  ball(group,darkGreen,[0,2.25,-.11],[.1,.1,.1]);
  cube(group,C.dark,[0,1.52,.33],[.19,.07,.06]);
  beam(group,C.iron,[.64,.84,.12],[.88,1.78,.06],.065);
  gem(group,0x9af46a,[.88,1.86,.06],.16);
  for(const s of [-1,1]) {
    cube(group,C.iron,[s*.37,1.28,.23],[.22,.16,.18]).rotation.z=s*.3;
    cone(group,C.edge,[s*.12,1.5,.38],.035,.12,5);
    for(let i=0;i<3;i++)ball(group,C.gold,[s*.30,.89+i*.13,.28],[.025,.025,.02],6);
  }
  beam(group,C.dark,[-.3,1.4,.26],[.27,.76,.29],.045);
  return {body};
}
function orc(group, warlord=false) {
  const skin=mat(warlord?0x527762:0x6b907a), armor=mat(warlord?0x422d35:0x6f5150);
  const breast=ball(group,armor,[0,1.56,0],[.74,.73,.47]);
  cube(group,C.iron,[0,1.46,.45],[.65,.48,.09]);
  for (const s of [-1,1]) {
    beam(group,skin,[s*.38,1.15,.02],[s*.48,.3,.06],.25);
    cube(group,C.dark,[s*.5,.23,.15],[.43,.32,.6]);
    beam(group,skin,[s*.69,1.9,.02],[s*.98,.95,.18],.26);
    ball(group,C.iron,[s*.71,1.94,0],[.44,.25,.38]);
    cone(group,C.edge,[s*.87,2.18,-.02],.13,.35,5).rotation.z = s*.3;
  }
  face(group,skin,C.eye,2.42,.52);
  for (const s of [-1,1]) {
    cone(group,mat(0xe1cda2),[s*.29,2.14,.36],.09,.3,5).rotation.z = Math.PI + s*.28;
    if (warlord) cone(group,C.edge,[s*.37,2.91,-.06],.13,.54,5).rotation.z = s*.25;
  }
  cube(group,C.dark,[0,2.11,.41],[.35,.09,.09]);
  for(const s of [-1,1]) {
    for(let i=0;i<3;i++) {
      cube(group,C.iron,[s*.24,1.22+i*.15,.49],[.20,.11,.06]);
      ball(group,C.gold,[s*.28,1.22+i*.15,.53],[.025,.025,.018],6);
    }
    cube(group,C.iron,[s*.47,.59,.27],[.29,.35,.12]);
    beam(group,C.edge,[s*.47,.45,.34],[s*.47,.73,.34],.025);
  }
  if (warlord) {
    cube(group,C.gold,[0,1.65,.5],[.17,.41,.07]);
    gem(group,0xfb7b44,[0,1.68,.56],.2);
    beam(group,C.iron,[.97,.96,.16],[1.35,2.01,.08],.095);
    cube(group,C.edge,[1.37,2.16,.09],[.47,.64,.18]);
  } else {
    beam(group,C.iron,[.94,.96,.12],[1.2,1.85,.05],.115);
    ball(group,C.iron,[1.23,1.92,.06],[.29,.36,.26]);
  }
  return {body:breast};
}
function mage(group, advanced=false) {
  const robe=mat(advanced?0x4e345c:0x436c89), cape=mat(advanced?0x2d203a:0x304455);
  const gown = cone(group,robe,[0,.94,0],.73,1.86,8);
  gown.rotation.z = Math.PI;
  ball(group,robe,[0,1.7,0],[.45,.58,.29]);
  cube(group,C.gold,[0,1.69,.32],[.13,.48,.06]);
  for (const s of [-1,1]) {
    beam(group,robe,[s*.4,1.84,0],[s*.69,1.11,.13],.17);
    cube(group,C.gold,[s*.66,1.11,.13],[.25,.15,.24]);
  }
  face(group,mat(advanced?0xe2b4a1:0xe6bea8),mat(advanced?0xbd98ff:0xa7eaff,{emissive:advanced?0x9854ff:0x2baaff,emissiveIntensity:.55}),2.33,.36);
  cone(group,cape,[0,2.85,-.07],.43,.58,7);
  cube(group,C.gold,[0,2.53,.23],[.8,.08,.55]);
  if(advanced) {
    gem(group,0xcca3ff,[0,2.85,.1],.13);
    for (const s of [-1,1]) cone(group,C.gold,[s*.33,2.82,.01],.08,.31,5);
  }
  beam(group,C.iron,[.78,.92,.12],[.89,2.9,.1],.062);
  gem(group,advanced?0xd07cff:0x71eaff,[.89,2.93,.1],.18);
  return {body:gown};
}
function dragon(group) {
  const scales=mat(0x512c46), edge=mat(0xa45b58), belly=mat(0xb68b6d);
  const spine=ball(group,scales,[0,1.65,-.38],[1.1,1.16,1.04],10);
  ball(group,belly,[0,1.56,.42],[.83,.99,.36],9);
  for (const s of [-1,1]) {
    beam(group,scales,[s*.62,1.36,.28],[s*.97,.35,.42],.29);
    ball(group,scales,[s*.98,.36,.53],[.35,.2,.44]);
    beam(group,scales,[s*.55,2.19,-.42],[s*1.35,1.75,-.19],.19);
  }
  // Jagged, articulated wings with a semi-transparent red membrane.
  const wingMem = new T.MeshStandardMaterial({color:0x884557,side:T.DoubleSide,roughness:1,transparent:true,opacity:.88,flatShading:true});
  const wings=[];
  for(const s of [-1,1]){
    const wing=new T.Group(); wing.position.set(s*.61,2.26,-.61);
    const vertices=new Float32Array([0,0,0, s*1.20,1.40,-.35,s*2.30,.83,-.35,s*1.60,-.1,.05,s*2.02,-.84,.11,s*.80,-.47,.14]);
    const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(vertices,3));g.setIndex([0,1,2,0,2,3,0,3,4,0,4,5]);g.computeVertexNormals();
    mesh(wing,g,wingMem);
    beam(wing,edge,[0,0,0],[s*1.2,1.4,-.35],.065);
    beam(wing,edge,[0,0,0],[s*2.30,.83,-.35],.05);
    group.add(wing);wings.push(wing);
  }
  beam(group,scales,[0,2.24,-.23],[0,2.93,.45],.46);
  const head=ball(group,scales,[0,3.08,.6],[.62,.49,.65],10);
  ball(group,scales,[0,2.83,1.13],[.49,.26,.55],9);
  for(const s of [-1,1]) {
    ball(group,C.eye,[s*.34,3.17,1.06],[.13,.11,.06]);
    cone(group,belly,[s*.38,3.55,.28],.17,.68,6).rotation.z = s*.34;
    cone(group,edge,[s*.4,2.92,1.22],.09,.26,5).rotation.x=.36;
  }
  for(let i=0;i<4;i++) {
    cone(group,edge,[0,2.45+i*.23,-.62-i*.18],.19,.44,5).rotation.x=-.35;
  }
  beam(group,scales,[0,1.35,-1.02],[0,.63,-2.25],.24);
  cone(group,edge,[0,.48,-2.37],.19,.5,5).rotation.x=-.6;
  const obsidian=mat(0x281d30,{metalness:.3,roughness:.48});
  for(let row=0;row<5;row++) {
    ball(group,belly,[0,.88+row*.31,.71],[.60-row*.045,.14,.10],10);
    for(const s of [-1,1]) {
      const plate=mesh(group,new T.OctahedronGeometry(.23),obsidian,[s*(.75-row*.04),1.05+row*.33,.46],[1,.75,.4]);
      plate.rotation.z=s*.3;
    }
  }
  for(const s of [-1,1]) {
    beam(group,obsidian,[s*.16,3.33,1.03],[s*.51,3.27,.94],.085);
    ball(group,C.dark,[s*.21,2.94,1.59],[.055,.035,.02],7);
    for(let i=0;i<3;i++) {
      cone(group,belly,[s*(.79+i*.17),.28,.93],.07,.31,6).rotation.x=Math.PI/2;
      cone(group,belly,[s*(.16+i*.12),2.69,1.39-i*.08],.045,.17,6).rotation.x=Math.PI;
    }
  }
  for(const [i,wing] of wings.entries()) {
    const s=i===0?-1:1;
    beam(wing,edge,[s*1.2,1.4,-.35],[s*2.3,.83,-.35],.045);
    beam(wing,edge,[0,0,0],[s*1.6,-.1,.05],.035);
    beam(wing,edge,[0,0,0],[s*2.02,-.84,.11],.035);
    cone(wing,belly,[s*1.2,1.55,-.35],.08,.33,6).rotation.z=-s*.4;
  }
  cube(group,C.dark,[0,2.7,1.43],[.56,.10,.14]);
  const breath=createDragonBreath();group.add(breath.group);
  return {body:spine,head,wings,breath};
}


// The following are original low-poly silhouettes, designed for short, readable
// first-person encounters. Each has a recognizable outline and weapon.
function slime(group) {
  const jelly=mat(0x55a5ac,{transparent:true,opacity:.79,metalness:.10,roughness:.18,emissive:0x11505a,emissiveIntensity:.28,side:T.DoubleSide});
  const core=mat(0x8bf8d8,{emissive:0x55c9b2,emissiveIntensity:.7});
  const body=ball(group,jelly,[0,.83,0],[.91,.82,.75],16);
  ball(group,core,[0,.66,.12],[.44,.40,.30],10);
  for(const side of [-1,1]) {
    ball(group,C.dark,[side*.28,1.02,.68],[.115,.16,.06],8);
    ball(group,mat(0xf0fff2),[side*.28-.03,1.06,.73],[.04,.05,.02],6);
  }
  ball(group,mat(0xffd09c),[0,.68,.72],[.16,.06,.04]);
  for(let i=0;i<7;i++)ball(group,core,[Math.sin(i*2.3)*.7,.22+(i%3)*.3,Math.cos(i*2.3)*.4],[.06,.08,.06],6);
  return {body};
}
function kobold(group) {
  const skin=mat(0xa47a4b),belly=mat(0xdbb789),shell=mat(0x544a48);
  const body=ball(group,skin,[0,1.08,0],[.48,.60,.35]);
  ball(group,belly,[0,.94,.31],[.28,.42,.14]);
  for(const side of [-1,1]){
    beam(group,skin,[side*.30,.72,0],[side*.38,.24,.10],.15);
    cube(group,shell,[side*.4,.2,.27],[.3,.22,.43]);
    beam(group,skin,[side*.34,1.37,0],[side*.61,.87,.23],.12);
    cone(group,skin,[side*.37,2.17,-.05],.18,.42,5).rotation.z=side*.35;
  }
  ball(group,skin,[0,1.83,.1],[.43,.39,.38]);
  ball(group,skin,[0,1.61,.48],[.32,.16,.37]);
  for(const side of [-1,1]){
    ball(group,C.eye,[side*.23,1.92,.44],[.074,.07,.045]);
    cone(group,belly,[side*.20,1.55,.66],.06,.17,5).rotation.x=Math.PI;
  }
  beam(group,skin,[0,.93,-.19],[.32,.53,-.92],.11);
  beam(group,C.iron,[.66,.86,.12],[.84,2.2,.07],.08);
  cone(group,C.edge,[.84,2.34,.07],.13,.42,5);
  for(let i=0;i<4;i++) {
    ball(group,shell,[0,1.73+i*.13,-.16],[.18,.09,.20],7);
    cube(group,belly,[0,.75+i*.14,.43],[.33,.08,.035]);
  }
  for(const s of [-1,1])cube(group,shell,[s*.40,1.35,.07],[.24,.13,.27]);
  return {body};
}
function lizardman(group) {
  const skin=mat(0x477d77), scales=mat(0x2c555a),gold=mat(0xb0a87f);
  const body=ball(group,scales,[0,1.55,0],[.62,.73,.43]);
  for(const side of [-1,1]){
    beam(group,skin,[side*.4,1.23,0],[side*.47,.36,.17],.24);
    cube(group,C.dark,[side*.48,.26,.23],[.4,.25,.6]);
    beam(group,skin,[side*.55,1.9,0],[side*.9,1.15,.15],.19);
    for(let i=0;i<3;i++)cone(group,gold,[side*.36,(1.5+i*.25),-.34],.07,.21,4);
  }
  ball(group,skin,[0,2.29,.14],[.46,.35,.39]);
  cube(group,skin,[0,2.11,.49],[.42,.18,.56]);
  for(const side of [-1,1])ball(group,C.eye,[side*.27,2.39,.43],[.09,.07,.05]);
  beam(group,skin,[0,1.21,-.28],[.28,.59,-1.32],.19);
  beam(group,C.iron,[.97,.85,.16],[.97,3.14,.16],.064);
  cone(group,C.edge,[.97,3.18,.16],.2,.58,4);
  for(let i=0;i<5;i++) {
    cube(group,gold,[0,1.13+i*.19,.43],[.48-i*.035,.11,.055]);
    cone(group,scales,[0,2.53+i*.045,.12-i*.15],.11,.32,5);
  }
  for(const s of [-1,1])for(let i=0;i<3;i++) {
    cone(group,gold,[s*(.38+i*.09),.22,.54],.045,.18,5).rotation.x=Math.PI/2;
  }
  return {body};
}
function shaman(group) {
  const original=orc(group);
  const cloth=mat(0x483451),bone=mat(0xd9c9a3),spark=mat(0xae8bff,{emissive:0x774bff,emissiveIntensity:1.2});
  cube(group,cloth,[0,1.63,.51],[.73,.42,.10]);
  for(let i=0;i<5;i++)ball(group,bone,[-.33+i*.17,1.72,.62],[.06,.065,.06],5);
  beam(group,bone,[-.86,.58,.13],[-1.05,2.9,.06],.072);
  ball(group,bone,[-1.05,3.02,.06],[.26,.23,.24],7);
  for(const side of [-1,1])cone(group,spark,[-1.05+side*.18,3.22,.07],.1,.41,5).rotation.z=side*.35;
  return original;
}
function werewolf(group) {
  const fur=mat(0x51485d),mane=mat(0x7a7083),claw=mat(0xd8c8b0);
  const body=ball(group,fur,[0,1.55,0],[.64,.77,.42]);
  ball(group,mane,[0,2.07,-.1],[.68,.5,.43]);
  for(const side of [-1,1]){
    beam(group,fur,[side*.34,1.17,0],[side*.49,.33,.18],.21);
    ball(group,fur,[side*.49,.23,.39],[.27,.18,.48]);
    beam(group,fur,[side*.55,1.88,0],[side*.93,1.08,.27],.19);
    for(let i=0;i<3;i++)cone(group,claw,[side*(.87+i*.072),.92,.43],.046,.23,4).rotation.x=Math.PI/2;
    cone(group,fur,[side*.34,2.78,-.06],.18,.58,4).rotation.z=-side*.3;
  }
  ball(group,fur,[0,2.42,.08],[.48,.37,.37]);
  ball(group,mane,[0,2.29,.43],[.34,.2,.43]);
  for(const side of [-1,1])ball(group,C.eye,[side*.25,2.5,.4],[.09,.055,.036]);
  for(const side of [-1,1])cone(group,claw,[side*.19,2.15,.76],.05,.16,4).rotation.x=Math.PI;
  for(const s of [-1,1])for(let i=0;i<5;i++) {
    const tuft=cone(group,i%2?fur:mane,[s*(.38+i*.055),2.25-i*.10,.12],.14,.38,5);
    tuft.rotation.z=s*(1.8+i*.12);
  }
  ball(group,C.dark,[0,2.32,.82],[.15,.095,.07],7);
  for(const s of [-1,1])beam(group,mane,[s*.12,2.58,.38],[s*.38,2.55,.31],.065);
  return {body};
}
function demon(group) {
  const skin=mat(0x552d4d),chest=mat(0x2d172c),flame=mat(0xf06c53,{emissive:0xd4403f,emissiveIntensity:1.1});
  const body=ball(group,chest,[0,1.65,0],[.65,.82,.44]);
  for(const side of [-1,1]){
    beam(group,skin,[side*.37,1.26,0],[side*.50,.31,.11],.22);
    cube(group,C.dark,[side*.5,.25,.2],[.42,.28,.51]);
    beam(group,skin,[side*.6,1.98,0],[side*1.02,1.06,.21],.23);
    for(let i=0;i<3;i++)cone(group,flame,[side*(.92+i*.07),1.02,.32],.06,.31,4).rotation.x=Math.PI/2;
    cone(group,skin,[side*.35,2.95,-.06],.18,.67,6).rotation.z=side*.40;
  }
  ball(group,skin,[0,2.50,.06],[.51,.39,.37]);
  for(const side of [-1,1])ball(group,flame,[side*.25,2.55,.41],[.11,.07,.045]);
  for(const side of [-1,1]){
    const wing=new T.Group();wing.position.set(side*.53,2.05,-.32);
    const vertices=new Float32Array([0,0,0,side*.8,1,-.2,side*1.49,.55,-.35,side*.86,-.5,-.04,side*1.12,-1.03,.02]);
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(vertices,3));geo.setIndex([0,1,2,0,2,3,0,3,4]);geo.computeVertexNormals();
    mesh(wing,geo,mat(0x782c48,{side:T.DoubleSide,transparent:true,opacity:.81}));group.add(wing);
  }
  gem(group,0xf86a65,[0,1.71,.46],.23);
  for(const s of [-1,1]) {
    for(let i=0;i<3;i++) {
      beam(group,flame,[s*.14,1.42+i*.18,.45],[s*.46,1.48+i*.18,.36],.025);
      cone(group,chest,[s*(.57+i*.14),2.12-i*.05,0],.11,.38-i*.055,5).rotation.z=-s*.45;
    }
    beam(group,chest,[s*.12,2.65,.39],[s*.4,2.62,.31],.07);
  }
  return {body};
}

// Violet binding between the dragon and the separate White Wizard GLB.
function dragonBinding(parent) {
  const curse=mat(0xa755fa,{emissive:0x8e40f7,emissiveIntensity:1.8});
  const chainMaterial=new T.MeshBasicMaterial({color:0xc565ff,transparent:true,opacity:.72,depthWrite:false,blending:T.AdditiveBlending});
  const chainCurve=new T.CatmullRomCurve3([
    new T.Vector3(2.8,2.5,1.1),new T.Vector3(2.35,3.7,.9),
    new T.Vector3(1.20,3.58,.8),new T.Vector3(.20,3.14,.65)]);
  const chain=mesh(parent,new T.TubeGeometry(chainCurve,40,.022,6,false),chainMaterial);
  const locks=[];
  for(let i=0;i<6;i++){
    const gemMesh=mesh(parent,new T.OctahedronGeometry(.055),curse);
    gemMesh.position.copy(chainCurve.getPoint(i/5));locks.push(gemMesh);
  }
  return {group:chain, locks, update(t,reduced){
    const time=reduced?0:t;
    chain.material.opacity=.46+.28*Math.sin(time*3.2);
    for(let i=0;i<locks.length;i++)locks[i].scale.setScalar(.8+.32*Math.sin(time*4+i));
  }};
}

export function createStageOpponent(kind='goblin', element='fire') {
  const group=new T.Group();
  const factories={
    slime:()=>slime(group), goblin:()=>goblin(group),kobold:()=>kobold(group),
    orc:()=>orc(group), lizardman:()=>lizardman(group),shaman:()=>shaman(group),
    werewolf:()=>werewolf(group),warlord:()=>orc(group,true),
    chieftain:()=>orc(group,true),demon:()=>demon(group),dragon:()=>dragon(group),
  };
  const model=(factories[kind]??(()=>mage(group,element==='lightning')))();
  if(kind==='chieftain') {
    const crown=mat(0xe4b872,{metalness:.65});
    for(let i=-2;i<=2;i++)cone(group,crown,[i*.22,3.03,-.01],.09,.28+(i===0?.16:0),5);
    gem(group,0xffa061,[0,2.95,.39],.15);
    beam(group,C.iron,[1.36,1.93,.08],[1.48,3.42,.12],.085);
    cube(group,C.edge,[1.48,3.53,.11],[.68,.72,.19]);
  }
  const binding=kind==='dragon'?dragonBinding(group):null;
  const ring=floorRune(group,element==='fire'?0xff9351:element==='water'?0x66d6ff:element==='earth'?0xb2d476:element==='wind'?0x6decc3:0xcba3ff,kind==='dragon'?2:kind==='slime'?.92:1.18);
  const startingY=0;
  const baseScale=kind==='slime'?.94:kind==='dragon'?.90:kind==='chieftain'?1.05:1;
  group.scale.setScalar(baseScale);
  return {
    group,
    update(time,pose='idle',reduced=false,showBinding=false) {
      const motion=reduced?0:1;
      group.position.y=startingY + Math.sin(time*1.9)*.04*motion + (pose==='defeat' ? -.4 : 0);
      group.rotation.y=(pose==='hurt'?Math.sin(time*30)*.09:Math.sin(time*.6)*.045)*motion;
      model.body.rotation.z=(pose==='cast'?Math.sin(time*7)*.08:0)*motion;
      if(kind==='slime')model.body.scale.y=.82*(1+.07*Math.sin(time*3.1)*motion);
      if(model.wings) for(const [i,w] of model.wings.entries()) w.rotation.z=motion*Math.sin(time*2.7+i*.8)*.14;
      if(model.breath) model.breath.update(time,pose==='breath',reduced);
      ring.material.opacity=.16+Math.sin(time*2)*.08 + (pose==='cast'?.18:0);
      if (binding) {
        binding.group.visible=showBinding;
        for(const lock of binding.locks) lock.visible=showBinding;
        if(showBinding) binding.update(time,reduced);
      }
    },
  };
}
