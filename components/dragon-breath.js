import * as T from 'three';

// Three crossed, tapered flame sheets: no textures, per-frame allocations or lights.
export function createDragonBreath() {
  const group=new T.Group();
  group.name='dragon-breath';
  group.position.set(0,2.72,1.52);
  group.rotation.x=.26;
  const uniforms={clock:{value:0},strength:{value:0}};
  const material=new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,side:T.DoubleSide,
    blending:T.AdditiveBlending,toneMapped:false,
    vertexShader:`
      varying vec2 flameUV;
      uniform float clock;
      void main(){
        flameUV=uv;
        vec3 p=position;
        p.x+=sin(uv.y*15.0-clock*9.0)*uv.y*.10;
        p.y+=sin(uv.y*11.0-clock*7.0)*uv.y*.07;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
      }`,
    fragmentShader:`
      varying vec2 flameUV;
      uniform float clock;
      uniform float strength;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){
        vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
      }
      void main(){
        float along=flameUV.y;
        vec2 flow=vec2(flameUV.x*5.0,along*8.0-clock*5.5);
        float turbulence=noise(flow)*.65+noise(flow*2.1)*.35;
        float edge=abs(flameUV.x-.5)*2.0;
        float tongues=1.0-smoothstep(.30,1.05,edge+turbulence*.46);
        float fade=(1.0-smoothstep(.65,1.0,along))*smoothstep(0.0,.025,along);
        float hot=clamp((1.0-edge)*.85-along*.58+turbulence*.25,0.0,1.0);
        vec3 color=mix(vec3(1.0,.055,.006),vec3(1.0,.46,.035),smoothstep(.12,.65,hot));
        color=mix(color,vec3(1.0,.95,.60),smoothstep(.65,.95,hot));
        gl_FragColor=vec4(color,tongues*fade*strength*.68);
      }`,
  });
  const geometry=new T.PlaneGeometry(1,1,6,28);
  const positions=geometry.attributes.position,uv=geometry.attributes.uv;
  for(let i=0;i<positions.count;i++) {
    const along=uv.getY(i);
    positions.setXYZ(i,(uv.getX(i)-.5)*(.27+along*2.8),0,along*7.4);
  }
  geometry.computeVertexNormals();geometry.computeBoundingSphere();
  for(let i=0;i<3;i++) {
    const sheet=new T.Mesh(geometry,material);sheet.rotation.z=i*Math.PI/3;group.add(sheet);
  }
  const sparkGeometry=new T.BufferGeometry();
  const sparkPositions=new Float32Array(54*3);
  sparkGeometry.setAttribute('position',new T.BufferAttribute(sparkPositions,3));
  const sparkMaterial=new T.PointsMaterial({color:0xffb54c,size:.045,transparent:true,opacity:.85,
    blending:T.AdditiveBlending,depthWrite:false,toneMapped:false});
  const sparks=new T.Points(sparkGeometry,sparkMaterial);sparks.frustumCulled=false;group.add(sparks);
  let previousTime=null,elapsed=0,strength=0;
  group.visible=false;
  return {group,update(time,active,frozen){
    const dt=previousTime===null?0:Math.min(.05,Math.max(0,time-previousTime));previousTime=time;
    if(!frozen) {
      elapsed+=dt;
      strength=T.MathUtils.damp(strength,active?1:0,active?14:10,dt);
    } else strength=active?1:0;
    group.visible=strength>.015;
    uniforms.clock.value=elapsed;uniforms.strength.value=strength;
    sparkMaterial.opacity=strength*.85;
    for(let i=0;i<54;i++) {
      const travel=(elapsed*(.85+(i%5)*.09)+i/54)%1;
      const angle=i*2.399+travel*2;
      const spread=.08+travel*(.35+(i%7)*.065);
      sparkPositions[i*3]=Math.cos(angle)*spread;
      sparkPositions[i*3+1]=Math.sin(angle)*spread+travel*travel*.35;
      sparkPositions[i*3+2]=travel*7.7;
    }
    sparkGeometry.attributes.position.needsUpdate=true;
  }};
}
