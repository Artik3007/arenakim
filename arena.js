// Reads the embedded glTF 2.0 asset directly into shared Three.js geometries.
// The specialised loader batches repeated seats without creating thousands of
// transient Object3Ds. The exported GLB also works with a standard GLTFLoader.
import {SeatMap} from './seat-map.js';
import {money,ticketPrice,priceBand} from './pricing.js';
export async function start(THREE, buffer) {
  const $ = id => document.getElementById(id);
  const dv = new DataView(buffer);
  const jsonSize = dv.getUint32(12, true);
  const g = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonSize)));
  const binary = 28 + jsonSize;
  const meta = g.asset.extras;
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({canvas: $('world'), antialias: true, alpha: false, powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.16;
  scene.background=new THREE.Color(0x0c0f12);
  const persp=new THREE.PerspectiveCamera(meta.seatedFieldOfViewDegrees,1,.045,155);
  persp.rotation.order='YXZ';
  const plan=new THREE.OrthographicCamera(-35,35,27,-27,.1,155);
  plan.position.set(0,48,0);
  plan.rotation.set(-Math.PI/2,0,0);
  let camera=persp;
  const groups={};
  const seatList=[],spectators=[],seatById=new Map();
  let chosen,live=false,state='tour',motion=null,peeled=false;
  let dirty=true;
  const v=(x,y,z)=>new THREE.Vector3(x,y,z);
  const identity=new THREE.Matrix4();
  const matrixOf=n=>new THREE.Matrix4().compose(new THREE.Vector3(...(n.translation||[0,0,0])),
      new THREE.Quaternion(...(n.rotation||[0,0,0,1])),new THREE.Vector3(...(n.scale||[1,1,1])));
  const gpuTextures=await Promise.all(g.images.map(async im=>{
    const view=g.bufferViews[im.bufferView];
    const bytes=new Uint8Array(buffer,binary+(view.byteOffset||0),view.byteLength);
    const blob=new Blob([bytes],{type:im.mimeType});
    const url=URL.createObjectURL(blob);
    try {
      const tex=await new THREE.TextureLoader().loadAsync(url);
      tex.flipY=false;tex.colorSpace=THREE.SRGBColorSpace;
      tex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
      return tex;
    } finally {URL.revokeObjectURL(url);}
  }));
  const mats=g.materials.map(m=>{
    const p=m.pbrMetallicRoughness,f=p.baseColorFactor||[1,1,1,1];
    const material=new (m.name.startsWith('Maple |')?THREE.MeshPhysicalMaterial:THREE.MeshStandardMaterial)({
      name:m.name,color:new THREE.Color(...f.slice(0,3)),roughness:p.roughnessFactor??1,
      metalness:p.metallicFactor??1,opacity:f[3],transparent:m.alphaMode==='BLEND',
      depthWrite:m.alphaMode!=='BLEND',side:m.doubleSided?THREE.DoubleSide:THREE.FrontSide
    });
    if(m.name.startsWith('Maple |')){material.clearcoat=.88;material.clearcoatRoughness=.16;material.roughness=.23;}
    if(m.alphaMode==='MASK')material.alphaTest=m.alphaCutoff??.5;
    if(p.baseColorTexture)material.map=gpuTextures[g.textures[p.baseColorTexture.index].source];
    if(m.emissiveFactor)material.emissive.setRGB(...m.emissiveFactor);
    if(m.emissiveTexture)material.emissiveMap=gpuTextures[g.textures[m.emissiveTexture.index].source];
    material.emissiveIntensity=m.extensions?.KHR_materials_emissive_strength?.emissiveStrength??1;
    return material;
  });
  function attribute(i) {
    const a=g.accessors[i],b=g.bufferViews[a.bufferView];
    const C={5126:Float32Array,5125:Uint32Array,5123:Uint16Array,5121:Uint8Array}[a.componentType];
    const size={VEC3:3,VEC2:2,SCALAR:1}[a.type];
    return new THREE.BufferAttribute(new C(buffer,binary+(b.byteOffset||0)+(a.byteOffset||0),a.count*size),size);
  }
  const meshes=g.meshes.map(mesh=>mesh.primitives.map(p=>{
    const geo=new THREE.BufferGeometry();
    for(const [source,name] of Object.entries({POSITION:'position',NORMAL:'normal',TEXCOORD_0:'uv',COLOR_0:'color'})){
      if(p.attributes[source]!==undefined)geo.setAttribute(name,attribute(p.attributes[source]));
    }
    geo.setIndex(attribute(p.indices));geo.computeBoundingSphere();
    const material=mats[p.material];if(geo.attributes.color)material.vertexColors=true;
    return {geo,material};
  }));
  // A neutral indoor reflection environment gives brushed steel and varnish
  // a response even in the spaces between the arena's discrete luminaires.
  const studio=new THREE.Scene();studio.background=new THREE.Color(.24,.27,.25);
  for(const [x,z,w,h] of [[0,0,15,4],[-13,6,9,2],[14,-5,9,2],[0,13,22,.6],[0,-13,22,.6]]){
    const panel=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({color:new THREE.Color(3.7,3.8,3.4),side:THREE.DoubleSide}));
    panel.position.set(x,12,z);panel.rotation.x=Math.PI/2;studio.add(panel);
  }
  const pmrem=new THREE.PMREMGenerator(renderer);
  const env=pmrem.fromScene(studio,.04);scene.environment=env.texture;scene.environmentIntensity=.58;
  pmrem.dispose();studio.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
  const ambient=new THREE.HemisphereLight(0xe8f0ff,0x797467,1.76);
  ambient.layers.enable(1);
  scene.add(ambient);
  const sun=new THREE.DirectionalLight(0xfff4dd,1.84);
  sun.layers.enable(1);
  sun.position.set(-8,24,6);sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-35,right:35,top:30,bottom:-30,near:1,far:75});
  sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=.022;sun.shadow.bias=-.00017;
  scene.add(sun,sun.target);
  const lampData=g.extensions.KHR_lights_punctual.lights;
  const fixtures=[];
  const staticObjects=[];
  function walk(index,parentMatrix,role,group){
    const n=g.nodes[index],mat=new THREE.Matrix4().multiplyMatrices(parentMatrix,matrixOf(n));
    if(n.extras?.role==='seatEye')return;
    if(n.mesh!==undefined){
      const p=new THREE.Vector3().setFromMatrixPosition(mat);
      if(role==='seating' && n.extras?.id){
        const item={...n.extras,mesh:n.mesh,mat,p,eyeVec:new THREE.Vector3(...n.extras.eye)};
        seatList.push(item);seatById.set(item.id,item);
      }else if(role==='spectators'){
        spectators.push({id:n.extras.seatId,variant:n.extras.variant,mat,p});
      }else{
        for(const {geo,material} of meshes[n.mesh]){
          const obj=new THREE.Mesh(geo,material);
          obj.name=n.name;obj.matrix.copy(mat);obj.matrixAutoUpdate=false;
          obj.receiveShadow=role!=='roof'&&role!=='trusses';
          obj.castShadow=['architecture','court','players','scoreboard','overhead','tunnel'].includes(role)&&!material.transparent;
          if(['court','players','scoreboard','idleScreens','liveScreens'].includes(role)||n.name==='Perimeter LED advertising modules')obj.layers.enable(1);
          group.add(obj);staticObjects.push(obj);
        }
      }
    }
    const li=n.extensions?.KHR_lights_punctual?.light;
    if(li!==undefined){
      // One shared bank of fixtures, with photometry read from both glTF states.
      if(role==='emptyLights'){
        const spec=lampData[li];
        const c=new THREE.Color(...spec.color);const range=spec.range||14;
        const l=spec.type==='spot'?new THREE.SpotLight(c,spec.intensity,range,spec.spot.outerConeAngle,.45,2):new THREE.PointLight(c,spec.intensity,range,2);
        l.position.setFromMatrixPosition(mat);
        if(l.isSpotLight){l.target.position.copy(l.position);l.target.position.y-=1;scene.add(l.target);}
        l.layers.enable(1);
        fixtures.push({l,empty:spec.intensity,position:l.position.clone(),angle:l.angle,color:l.color.clone()});
        scene.add(l);
      }
    }
    for(const child of n.children||[])walk(child,mat,role,group);
  }
  for(const index of new Set([...g.scenes[0].nodes,...g.scenes[1].nodes])){
    const n=g.nodes[index],role=n.extras.role;
    if(n.extras.sharedFrom!==undefined)continue;
    const group=new THREE.Group();group.name=n.name;scene.add(group);groups[role]=group;
    walk(index,identity,role,group);
  }
  // Instance counts change only after a seat change or a material movement of
  // the camera. All chairs remain independent records with exact eye positions.
  const batches=new Map();
  const middleMaterials=new Map();
  function middleMaterial(material){
    if(!middleMaterials.has(material)){
      middleMaterials.set(material,new THREE.MeshLambertMaterial({color:material.color.clone(),map:material.map,
        emissive:new THREE.Color(.003,.004,.012),vertexColors:material.vertexColors,side:material.side,alphaTest:material.alphaTest}));
    }
    return middleMaterials.get(material);
  }
  const silhouetteMaterial=new THREE.MeshBasicMaterial({vertexColors:true,color:new THREE.Color(.43,.47,.62)});
  function shadedSilhouette(geo){
    const copy=geo.clone(),colors=copy.attributes.color.clone(),normals=copy.attributes.normal;
    const key=v(-.25,.88,.38).normalize();
    for(let i=0;i<colors.count;i++){
      const light=.21+.47*Math.max(0,normals.getX(i)*key.x+normals.getY(i)*key.y+normals.getZ(i)*key.z);
      colors.setXYZ(i,colors.getX(i)*light,colors.getY(i)*light,colors.getZ(i)*light);
    }
    copy.setAttribute('color',colors);return copy;
  }
  function batch(index,role,capacity){
    if(batches.has(index))return batches.get(index);
    const parts=meshes[index].map(({geo,material})=>{
      const distant=role==='spectators'&&meta.humanDistant.includes(index);
      const middle=role==='spectators'&&meta.humanFar.includes(index);
      const shading=distant?silhouetteMaterial:middle?middleMaterial(material):material;
      const obj=new THREE.InstancedMesh(distant?shadedSilhouette(geo):geo,shading,capacity);
      obj.name=g.meshes[index].name;obj.count=0;obj.frustumCulled=false;
      obj.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      obj.receiveShadow=role==='seating'&&meta.seatNear.includes(index);
      obj.castShadow=meta.seatNear.includes(index)||meta.humanNear.includes(index);
      groups[role].add(obj);return obj;
    });
    batches.set(index,parts);return parts;
  }
  for(let i=0;i<meta.seatNear.length;i++){
    const n=seatList.filter(s=>s.mesh===meta.seatNear[i]).length;
    batch(meta.seatNear[i],'seating',n);batch(meta.seatFar[i],'seating',n);
  }
  for(let i=0;i<meta.humanNear.length;i++){
    const n=spectators.filter(s=>s.variant===i).length;
    for(const lod of [meta.humanNear,meta.humanFar,meta.humanDistant])batch(lod[i],'spectators',n);
  }
  let activeFanIds=new Set();
  function append(index,mat){for(const obj of batches.get(index)){obj.setMatrixAt(obj.count++,mat);}}
  function detail(){
    const pos=camera.position;
    for(const list of batches.values())for(const obj of list)obj.count=0;
    for(const s of seatList){
      const i=meta.seatNear.indexOf(s.mesh);
      append(pos.distanceToSquared(s.p)<70?s.mesh:meta.seatFar[i],s.mat);
    }
    activeFanIds.clear();
    if(live && !peeled){
      for(const s of spectators){
        if(s.id===chosen?.id)continue;
        const d=pos.distanceToSquared(s.p);
        const lod=d<6.25?meta.humanNear:d<100?meta.humanFar:meta.humanDistant;
        append(lod[s.variant],s.mat);activeFanIds.add(s.id);
      }
    }
    for(const list of batches.values())for(const obj of list)obj.instanceMatrix.needsUpdate=true;
    renderer.shadowMap.needsUpdate=true;dirty=true;
  }
  const prefMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function visibility(){
    for(const role of ['roof','scoreboard','trusses','overhead'])groups[role].visible=!peeled;
    groups.idleScreens.visible=!live&&!peeled;groups.liveScreens.visible=live&&!peeled;
    groups.spectators.visible=live&&!peeled;groups.players.visible=live&&!peeled;
    for(const obj of staticObjects){
      if(obj.name==='Event floor and general circulation')obj.visible=!peeled;
    }

    dirty=true;
  }
  function atmosphere(value){
    live=value;
    $('live').setAttribute('aria-pressed',String(live));$('empty').setAttribute('aria-pressed',String(!live));
    for(const [i,{l,empty,position,angle,color}] of fixtures.entries()){
      l.visible=!live||i===0||i===5;
      l.intensity=live?930:empty*.052;
      if(live)l.color.setRGB(.93,.96,1);else l.color.copy(color);
      l.position.copy(position);
      if(l.isSpotLight){
        l.angle=live?1.04:angle;
        l.penumbra=live?.65:.45;
        l.target.position.copy(position);l.target.position.y=0;
        if(live){l.position.set(i===0?-7:7,11.42,0);l.target.position.set(i===0?-7:7,0,0);}
      }
    }
    ambient.color.setHex(live?0xa7b9eb:0xe8f0ff);
    ambient.groundColor.setHex(live?0x3e424b:0x797467);
    ambient.intensity=live?.31:1.55;sun.intensity=live?.24:1.66;
    sun.color.setHex(live?0xeef2ff:0xfff4dd);
    scene.environmentIntensity=live?.25:.53;
    renderer.toneMappingExposure=live?1.08:1.16;
    mats.find(m=>m.name==='Lime aisle guide').emissiveIntensity=live?1.25:.55;
    visibility();detail();
  }
  const gameMilliseconds=0;
  let previousNow=performance.now();
  const floorObj=staticObjects.find(o=>o.material.name.startsWith('Maple |'));
  const mirror=new THREE.WebGLRenderTarget(384,240,{type:THREE.HalfFloatType});
  const mirrorCamera=new THREE.PerspectiveCamera();
  mirrorCamera.layers.set(1);
  const textureMatrix=new THREE.Matrix4();
  const biasMatrix=new THREE.Matrix4().set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1);
  floorObj.material.onBeforeCompile=shader=>{
    shader.uniforms.courtReflection={value:mirror.texture};
    shader.uniforms.courtMatrix={value:textureMatrix};
    shader.uniforms.courtGloss={value:0};
    floorObj.userData.gloss=shader.uniforms.courtGloss;
    shader.vertexShader='uniform mat4 courtMatrix;varying vec4 courtUV;\n'+shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\ncourtUV=courtMatrix*modelMatrix*vec4(transformed,1.);');
    shader.fragmentShader='uniform sampler2D courtReflection;uniform float courtGloss;varying vec4 courtUV;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',
      'vec2 reflectionUV=courtUV.xy/courtUV.w;float sheen=.05+.13*pow(1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.),3.);outgoingLight=mix(outgoingLight,texture2D(courtReflection,clamp(reflectionUV,0.,1.)).rgb,courtGloss*sheen);\n#include <opaque_fragment>');
  };
  const floorParts=staticObjects.filter(o=>o.name===floorObj.name||o.name==='Event floor and general circulation');
  function renderView(){
    if(floorObj.userData.gloss)floorObj.userData.gloss.value=state==='seat'?1:0;
    if(state==='seat'){
      const forward=persp.getWorldDirection(v(0,0,0)),up=v(0,1,0).applyQuaternion(persp.quaternion);
      mirrorCamera.position.copy(persp.position);mirrorCamera.position.y=.008-persp.position.y;
      forward.y=-forward.y;up.y=-up.y;mirrorCamera.up.copy(up);
      mirrorCamera.lookAt(mirrorCamera.position.clone().add(forward));
      mirrorCamera.projectionMatrix.copy(persp.projectionMatrix);mirrorCamera.updateMatrixWorld();
      textureMatrix.copy(biasMatrix).multiply(mirrorCamera.projectionMatrix).multiply(mirrorCamera.matrixWorldInverse);
      for(const part of floorParts)part.visible=false;
      renderer.setRenderTarget(mirror);renderer.render(scene,mirrorCamera);renderer.setRenderTarget(null);
      for(const part of floorParts)part.visible=true;
    }
    renderer.render(scene,camera);
  }
  const raster=$('plan'),world=$('world'),stage=$('stage');
  const outline=[[-20.9,-24.8],[20.9,-24.8],[32.5,-13.3],[32.5,13.3],[20.9,24.8],[-20.9,24.8],[-32.5,13.3],[-32.5,-13.3]];
  const map=new SeatMap(raster,seatList,meta.sections,openSector,enterSeat);
  const regionNames={North:'Северная трибуна',South:'Южная трибуна',East:'Восточная трибуна',West:'Западная трибуна',
    'North east':'Северо-восточная трибуна','North west':'Северо-западная трибуна','South east':'Юго-восточная трибуна','South west':'Юго-западная трибуна'};
  const sectorButtons=new Map(),sectionsByCode=new Map(map.sections.map(s=>[s.code,s]));
  for(const section of meta.sections){
    const b=document.createElement('button'),sectionData=sectionsByCode.get(section.code);
    const code=document.createElement('b');code.textContent=section.code;
    const price=document.createElement('small');price.textContent='от '+money(sectionData.prices.min);
    b.append(code,price);b.setAttribute('aria-label','Сектор '+section.code+', от '+money(sectionData.prices.min));
    b.onclick=()=>openSector(section.code);b.onpointerenter=()=>{map.hot=sectionData;map.showInfo(sectionData);map.draw();};
    b.onpointerleave=()=>map.clearHover();$('sectorList').append(b);sectorButtons.set(section.code,b);
  }
  const ease=t=>t*t*(3-2*t),downward=new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI/2,0,0));
  const lookTarget=new THREE.Vector3(...meta.seatedLookTarget);
  function toward(pos,target){return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pos,target,v(0,1,0)));}
  function overview(){return map.overview();}
  function setPlan(view){
    const w=view.h*persp.aspect;
    plan.position.set(view.x,48,view.z);plan.left=-w/2;plan.right=w/2;plan.top=view.h/2;plan.bottom=-view.h/2;
    plan.updateProjectionMatrix();plan.updateMatrixWorld();
  }
  function imageAt(view){
    setPlan(view);renderer.render(scene,plan);
    const image=document.createElement('canvas');image.width=world.width;image.height=world.height;
    const ctx=image.getContext('2d'),k=image.height/view.h;
    ctx.beginPath();
    for(const [i,[x,z]] of outline.entries()){
      const X=(x-view.x)*k+image.width/2,Y=(z-view.z)*k+image.height/2;
      i?ctx.lineTo(X,Y):ctx.moveTo(X,Y);
    }
    ctx.closePath();ctx.clip();ctx.drawImage(world,0,0);return image;
  }
  function resize(){
    const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;
    renderer.setSize(w,h,false);persp.aspect=w/h;persp.updateProjectionMatrix();persp.far=Math.max(200,110/persp.aspect);persp.updateProjectionMatrix();
    if(state==='map'){
      map.image=imageAt(overview());map.backgroundView=overview();map.resize();map.travel=null;map.detail=null;
      map.view=map.focus?map.sectorView(map.focus):overview();map.draw();
    }
    dirty=true;
  }
  function pickOptions(el,values,value){
    el.replaceChildren(...values.map(n=>new Option(String(n),String(n))));el.value=String(value);
  }
  function setChoice(s){
    chosen=s;$('tsec').textContent=s.sector;$('trow').textContent=s.row;$('tnum').textContent=s.number;
    const seats=sectionsByCode.get(s.sector).seats;
    pickOptions($('row'),[...new Set(seats.map(s=>s.row))],s.row);
    pickOptions($('number'),seats.filter(item=>item.row===s.row).map(item=>item.number),s.number);
    $('seatPrice').textContent=money(ticketPrice(s));
    $('buy').textContent='Купить за '+money(ticketPrice(s));
    $('seatBand').textContent=priceBand(ticketPrice(s)).name+' · за одно место';
    $('priceCard').hidden=false;
    updateMiniCard();
  }
  function updateMiniCard(){
    const seatView=state==='seat'||state==='map'&&!!map.focus;
    $('miniLocation').textContent=seatView&&chosen?'Сектор '+chosen.sector+' · ряд '+chosen.row+' · место '+chosen.number:'Схема арены · 14 секторов';
    $('miniPrice').textContent=seatView&&chosen?money(ticketPrice(chosen)):'Qewchik Basket';
    $('miniBuy').hidden=state!=='seat';
  }
  let collapsed=false;
  $('panelToggle').onclick=()=>{
    collapsed=!collapsed;
    $('bookingPanel').dataset.collapsed=String(collapsed);
    $('panelToggle').setAttribute('aria-expanded',String(!collapsed));
    $('panelToggle').title=collapsed?'Развернуть панель':'Свернуть панель';
    $('toggleLabel').textContent=collapsed?'Развернуть':'Свернуть';
    $('toggleIcon').textContent=collapsed?'+':'−';
    $('panelDetails').hidden=collapsed;$('miniCard').hidden=!collapsed;
    updateMiniCard();
    if(!prefMotion)$('bookingPanel').animate([{opacity:.65},{opacity:1}],{duration:180,easing:'ease-out'});
  };
  function sync(){
    const mapped=state==='map',focused=mapped&&!!map.focus,seated=state==='seat',touring=state==='tour';
    $('title').textContent=touring?'Вход на арену':mapped?(focused?'Сектор '+map.focus.code:'Сектора'):seated?'Вид с места':'Переход';
    $('description').textContent=touring?'По тоннелю к площадке и трибунам.':mapped?(focused?'Нажмите на кресло, чтобы увидеть площадку глазами зрителя.':''):seated?regionNames[meta.sections.find(s=>s.code===chosen.sector).side]:'Камера перемещается по арене.';
    $('badge').textContent=touring?'Вход игроков':mapped?(focused?'Места сектора '+map.focus.code:'Схема арены'):seated?'Сектор '+chosen.sector+' · ряд '+chosen.row+' · место '+chosen.number:'Обзор арены';
    $('hint').textContent=touring?'Проход к площадке':mapped?(focused?'Выберите кресло':''):seated?'Потяните, чтобы осмотреться':'';
    $('hint').hidden=state==='flight'||mapped&&!focused;$('sectors').hidden=!mapped||focused;$('selection').hidden=!focused;$('ticket').hidden=!seated;
    $('priceCard').hidden=!(focused||seated);
    $('sectorSummary').hidden=!mapped||focused||!map.hot;
    $('legend').hidden=!mapped;
    $('action').hidden=state==='flight'||(mapped&&!focused);$('action').textContent=touring?'Пропустить проход':focused?'Все секторы':'Выбрать другое место';
    $('buy').hidden=!seated;$('empty').disabled=$('live').disabled=state==='flight';
    document.body.dataset.state=state;
    $('hover').hidden=true;raster.hidden=!mapped;world.style.pointerEvents=mapped?'none':'auto';
    world.style.visibility=mapped?'hidden':'visible';
    for(const [code,b] of sectorButtons)b.classList.toggle('sectorActive',map.focus?.code===code);
    visibility();
    updateMiniCard();
    window.dispatchEvent(new CustomEvent('arena:navigation',{detail:{state,sector:map.focus?.code}}));
  }
  function enterMap(){
    motion=null;state='map';camera=plan;peeled=true;map.focus=null;
    sync();setPlan(overview());detail();
    if(floorObj.userData.gloss)floorObj.userData.gloss.value=0;
    const image=imageAt(overview());map.reset(image);
  }
  function openSector(code){
    if(state!=='map')return;
    const section=sectionsByCode.get(code);if(!section)return;
    setChoice(section.seats[0]);map.zoom(section,prefMotion);sync();
  }
  function endSeat(){
    motion=null;state='seat';camera=persp;peeled=false;
    persp.updateProjectionMatrix();persp.position.copy(chosen.eyeVec);persp.quaternion.copy(toward(persp.position,lookTarget));
    sync();detail();world.focus({preventScroll:true});
    window.dispatchEvent(new CustomEvent('arena:seat-selected',{detail:{id:chosen.id,sector:chosen.sector,row:chosen.row,seat:chosen.number}}));
  }
  // Projection changes happen at a stationary nadir camera, with a matching
  // floor-plane scale. Movement uses the regular perspective projection.
  function blendPlan(view,fraction){
    setPlan(view);persp.updateProjectionMatrix();
    const pe=persp.projectionMatrix.elements,oe=plan.projectionMatrix.elements;
    const height=Math.max(1,persp.position.y);
    for(let i=0;i<16;i++)pe[i]=pe[i]/height*(1-fraction)+oe[i]*fraction;
    persp.projectionMatrixInverse.copy(persp.projectionMatrix).invert();
  }
  function flight(toMap){
    if(prefMotion){toMap?enterMap():endSeat();return;}
    const view=toMap?overview():{...map.view};
    let from=persp.position.clone(),q0=persp.quaternion.clone();
    const topHeight=view.h/(2*Math.tan(THREE.MathUtils.degToRad(persp.fov/2)));
    if(!toMap){from.set(view.x,topHeight,view.z);q0.copy(downward);}
    const end=toMap?v(view.x,topHeight,view.z):chosen.eyeVec.clone();
    const q1=toMap?downward:toward(end,lookTarget);
    state='flight';camera=persp;peeled=true;persp.position.copy(from);persp.quaternion.copy(q0);
    motion={goal:toMap?'map':'seat',time:performance.now(),duration:toMap?1900:2200,step(t){
      const movement=toMap?Math.min(1,t/.82):Math.max(0,(t-.18)/.82);
      const f=ease(movement);
      persp.position.lerpVectors(from,end,f);persp.quaternion.slerpQuaternions(q0,q1,f);
      const amount=toMap?ease(Math.max(0,(t-.82)/.18)):1-ease(Math.min(1,t/.18));
      blendPlan(view,amount);
      if(!toMap&&t>.73&&peeled){peeled=false;visibility();detail();}
    },end:toMap?enterMap:endSeat};
    sync();detail();motion.step(0);
  }
  function enterSeat(s){if(state!=='map'||!map.focus)return;setChoice(s);flight(false);}
  function tour(){
    motion=null;state='tour';camera=persp;peeled=false;persp.updateProjectionMatrix();sync();
    const start=v(27.2,1.63,0),reveal=v(16.9,1.7,2.9);
    const view=overview();
    const topHeight=view.h/(2*Math.tan(THREE.MathUtils.degToRad(persp.fov/2)));
    const end=v(view.x,topHeight,view.z);
    function place(t){
      const travel=Math.min(1,t/.86);
      const p=travel<.47?start.clone().lerp(reveal,ease(travel/.47)):
        reveal.clone().lerp(end,ease((travel-.47)/.53));
      persp.position.copy(p);
      const target=p.clone().add(v(-15,-.12,0)).lerp(v(0,1.65,0),ease(THREE.MathUtils.clamp((t-.18)/.40,0,1)));
      persp.quaternion.copy(toward(p,target));
      if(travel>.62)persp.quaternion.slerp(downward,ease((travel-.62)/.38));
      if(p.y>10.6&&!peeled){peeled=true;visibility();}
      blendPlan(overview(),ease(THREE.MathUtils.clamp((t-.86)/.14,0,1)));
    }
    place(0);detail();motion={goal:'map',time:performance.now(),duration:prefMotion?650:6200,step:place,end:enterMap};
  }
  $('action').onclick=()=>{if(state==='tour')enterMap();else if(state==='seat')flight(true);else if(state==='map'){map.zoom(null,prefMotion);sync();}};
$('take').onclick=()=>enterSeat(chosen);
  $('row').onchange=()=>setChoice(map.focus.seats.find(s=>s.row===+$('row').value));
  $('number').onchange=()=>setChoice(map.focus.seats.find(s=>s.row===+$('row').value&&s.number===+$('number').value));
  function switchMode(value){
    atmosphere(value);
    if(state==='map'){map.image=imageAt(overview());map.detail=null;map.draw();}
  }
  $('buy').onclick=()=>{
    $('orderSeat').textContent='Сектор '+chosen.sector+' · ряд '+chosen.row+' · место '+chosen.number;
    $('orderPrice').textContent=money(ticketPrice(chosen));
    $('order').showModal();
  };
  $('miniBuy').onclick=()=>$('buy').click();
  $('closeOrder').onclick=()=>$('order').close();
  $('order').onclick=e=>{if(e.target===$('order'))$('order').close();};
  $('empty').onclick=()=>switchMode(false);$('live').onclick=()=>switchMode(true);
  let drag=null;
  function look(dx,dy){persp.rotation.y-=dx*.0044;persp.rotation.x=THREE.MathUtils.clamp(persp.rotation.x-dy*.0044,-1.31,1.31);dirty=true;}
  world.onpointerdown=e=>{if(state!=='seat')return;drag=[e.clientX,e.clientY];world.setPointerCapture(e.pointerId);};
  world.onpointermove=e=>{if(!drag||state!=='seat')return;look(e.clientX-drag[0],e.clientY-drag[1]);drag=[e.clientX,e.clientY];};
  world.onpointerup=world.onpointercancel=()=>{drag=null;};
  world.onkeydown=e=>{if(state==='seat'&&e.key.startsWith('Arrow')){e.preventDefault();look(e.key==='ArrowLeft'?-14:e.key==='ArrowRight'?14:0,e.key==='ArrowUp'?-14:e.key==='ArrowDown'?14:0);}};
  resize();new ResizeObserver(resize).observe(stage);atmosphere(false);tour();
  $('loadtext').textContent='Готовим плавный проход…';
  // Compile both lighting states while the loading overlay is still covering
  // the arena so the first turn in match mode cannot trigger shader compilation.
  atmosphere(true);
  await renderer.compileAsync(scene,camera);
  renderer.render(scene,camera);
  atmosphere(false);
  await renderer.compileAsync(scene,camera);
  // Measure the already compiled frame behind the loading overlay. Pick one
  // resolution before the flight so quality changes never interrupt movement.
  renderer.render(scene,camera);
  const gl=renderer.getContext();
  gl.finish();
  const benchmark=performance.now();
  for(let i=0;i<3;i++){renderer.render(scene,camera);gl.finish();}
  const frameCost=(performance.now()-benchmark)/3;
  const flightRatio=Math.min(renderer.getPixelRatio(),frameCost>45?.65:frameCost>23?.85:1.25);
  if(flightRatio!==renderer.getPixelRatio()){renderer.setPixelRatio(flightRatio);resize();renderer.render(scene,camera);gl.finish();}
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  $('load').classList.add('ready');
  setTimeout(()=>$('load').hidden=true,750);
  motion.time=performance.now();previousNow=motion.time;

  function frame(now){
    requestAnimationFrame(frame);
    const elapsed=Math.max(0,now-previousNow);previousNow=now;
    if(document.hidden)return;
    if(state==='map'){
      map.tick(now);
      if(map.focus&&!map.travel&&!map.detail){
        map.detail=imageAt(map.view);map.draw();
      }
      return;
    }
    if(motion){
      const delta=THREE.MathUtils.clamp(now-Math.max(motion.time,now-elapsed),0,140);
      motion.elapsed=(motion.elapsed||0)+delta;
      const t=Math.min(1,motion.elapsed/motion.duration);motion.step(t);dirty=true;
      if(t>=1){const done=motion.end;motion=null;done();}
    }
    if(state==='map')return;
    if(dirty){renderView();dirty=false;}
  }
  requestAnimationFrame(frame);
  window.arenaPreview=Object.freeze({getView:()=>({state,sector:map.focus?.code,seat:chosen?.id,live,
    flightDuration:6200,renderRatio:renderer.getPixelRatio(),
    position:camera.position.toArray(),rotation:camera.quaternion.toArray(),hoverSector:map.hot?.code,hoverSeat:map.seat?.id,
    mapView:{...map.view},moving:!!map.travel,matchTime:gameMilliseconds,fans:activeFanIds.size,occupied:activeFanIds.has(chosen?.id),
    progress:motion?Math.min(1,(motion.elapsed||0)/motion.duration):1,
    price:chosen?ticketPrice(chosen):null,
    court:[[-14,-7.5],[14,-7.5],[14,7.5],[-14,7.5]].map(([x,z])=>v(x,0,z).project(camera).toArray())})});
}
