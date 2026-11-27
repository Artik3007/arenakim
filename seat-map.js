import {money,ticketPrice,priceBand,sectorPrices} from './pricing.js';
function hull(points){
  const sorted=points.sort((a,b)=>a.x-b.x||a.z-b.z);
  function half(list){
    const h=[];
    for(const p of list){
      while(h.length>=2){
        const a=h.at(-2),b=h.at(-1);
        if((b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x)>0)break;
        h.pop();
      }
      h.push(p);
    }
    return h.slice(0,-1);
  }
  return [...half(sorted),...half([...sorted].reverse())];
}
function inside(poly,p){
  return poly.every((a,i)=>{const b=poly[(i+1)%poly.length];return (b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x)>=0;});
}
export class SeatMap{
  constructor(canvas,seats,sections,selectSector,selectSeat){
    this.canvas=canvas;this.ctx=canvas.getContext('2d');this.view={x:0,z:0,h:53};this.fade=0;
    this.sections=sections.map(({code,labelXZ})=>{
      const members=seats.filter(s=>s.sector===code);
      const corners=members.flatMap(({p})=>[-.24,.24].flatMap(x=>[-.28,.28].map(z=>({x:p.x+x,z:p.z+z}))));
      const poly=hull(corners);
      return {code,seats:members,prices:sectorPrices(members),poly,label:labelXZ,bounds:[Math.min(...poly.map(p=>p.x)),Math.max(...poly.map(p=>p.x)),Math.min(...poly.map(p=>p.z)),Math.max(...poly.map(p=>p.z))]};
    });
    canvas.onpointermove=e=>this.pointer(e);
    canvas.onpointerleave=()=>this.clearHover();
    canvas.onclick=e=>{
      if(this.travel)return;
      const {section,seat}=this.pointer(e);
      if(this.focus===section&&seat)selectSeat(seat);
      else if(section)selectSector(section.code);
    };
  }
  get ratio(){return this.canvas.parentElement.clientWidth/Math.max(1,this.canvas.parentElement.clientHeight);}
  fit(bounds){
    const [l,r,t,b]=bounds,w=this.canvas.parentElement.clientWidth,h=this.canvas.parentElement.clientHeight;
    const mobile=w<=720,right=mobile?0:Math.min(360,w*.26)+52,bottom=mobile?330:0;
    const height=Math.max((b-t)*h/Math.max(120,h-bottom-100),(r-l)*h/Math.max(160,w-right-60));
    return {x:(l+r)/2+right*height/h/2,z:(t+b)/2+bottom*height/h/2,h:height};
  }
  overview(){return this.fit([-34.4,34.4,-26,26]);}
  sectorView(section){
    const [l,r,t,b]=section.bounds;
    return this.fit([l-1,r+1,t-1,b+1]);
  }
  clearHover(){this.hot=null;this.seat=null;document.querySelector('#hover').hidden=true;this.draw();}
  showInfo(section,seat=null){
    const summary=document.querySelector('#sectorSummary');
    summary.hidden=!!this.focus;
    summary.querySelector('b').textContent='Сектор '+section.code;
    summary.querySelector('strong').textContent=money(section.prices.average);
    summary.querySelector('span').textContent='В среднем за место · '+money(section.prices.min)+'–'+money(section.prices.max);
  }
  pointer(e){
    const c=this.canvas,r=c.getBoundingClientRect(),s=this.view.h/r.height;
    const p={x:this.view.x+(e.clientX-r.left-r.width/2)*s,z:this.view.z+(e.clientY-r.top-r.height/2)*s};
    const section=this.sections.find(b=>inside(b.poly,p));
    let seat=null,d=.39**2;
    if(section){for(const item of section.seats){const v=(p.x-item.p.x)**2+(p.z-item.p.z)**2;if(v<d){d=v;seat=item;}}}
    this.hot=section;this.seat=seat;c.style.cursor=section?'pointer':'default';
    const tip=document.querySelector('#hover');tip.hidden=!section||!!this.travel;
    if(section){
      const exact=seat&&this.focus===section;
      tip.replaceChildren();
      const heading=document.createElement('b');heading.textContent=exact?'Ряд '+seat.row+' · место '+seat.number:'Сектор '+section.code;
      const price=document.createElement('strong');price.textContent=money(exact?ticketPrice(seat):section.prices.average);
      const caption=document.createElement('span');caption.textContent=exact?priceBand(ticketPrice(seat)).name+' · за место':'Средняя цена за место';
      tip.append(heading,price,caption);this.showInfo(section,seat);
      tip.style.left=Math.max(8,Math.min(e.clientX-r.left+15,r.width-224))+'px';
      tip.style.top=Math.max(8,Math.min(e.clientY-r.top-105,r.height-110))+'px';
    }
    this.draw();return {section,seat};
  }
  reset(image){
    this.image=image;this.focus=null;this.hot=null;this.seat=null;this.travel=null;
    this.backgroundView=this.overview();this.view={...this.backgroundView};this.fade=0;this.detail=null;
    this.started=performance.now();this.resize();this.draw();
  }
  resize(){
    const c=this.canvas,d=Math.min(devicePixelRatio,1.6);
    c.width=Math.round(c.clientWidth*d);c.height=Math.round(c.clientHeight*d);
  }
  zoom(section,instant=false){
    this.detail=null;this.focus=section;this.clearHover();
    const to=section?this.sectorView(section):this.overview();
    this.travel={from:{...this.view},to,time:performance.now(),ms:instant?1:760};
  }
  tick(now){
    if(this.travel){
      const {from,to,time,ms}=this.travel;let t=Math.min(1,Math.max(0,(now-time)/ms));t=t*t*(3-2*t);
      for(const key of ['x','z','h'])this.view[key]=from[key]+(to[key]-from[key])*t;
      if(t>=1)this.travel=null;
      this.draw();
    }
    if(this.fade<1){this.fade=Math.min(1,Math.max(0,(now-this.started)/550));this.draw();}
  }
  draw(){
    if(!this.image||this.canvas.hidden)return;
    const c=this.canvas,ctx=this.ctx,w=c.width,h=c.height,k=h/this.view.h;
    if(!w||!h)return;
    const X=x=>(x-this.view.x)*k+w/2,Y=z=>(z-this.view.z)*k+h/2;
    const bg=this.backgroundView,bh=bg.h*k,bw=bh*this.image.width/this.image.height;
    ctx.clearRect(0,0,w,h);
    if(this.detail&&!this.travel)ctx.drawImage(this.detail,0,0,w,h);
    else ctx.drawImage(this.image,X(bg.x)-bw/2,Y(bg.z)-bh/2,bw,bh);
    ctx.save();ctx.globalAlpha=this.fade;
    for(const section of this.sections){
      const active=this.hot===section||this.focus===section;
      ctx.beginPath();section.poly.forEach((p,i)=>i?ctx.lineTo(X(p.x),Y(p.z)):ctx.moveTo(X(p.x),Y(p.z)));ctx.closePath();
      ctx.fillStyle=active?'rgba(146,211,71,.19)':'rgba(20,28,16,.16)';ctx.fill();
      ctx.strokeStyle=active?'#a3df61':'#bac5ae66';ctx.lineWidth=active?2.4:1;ctx.stroke();
      if(this.focus===section){
        for(const s of section.seats){
          const hot=this.seat===s,r=k*.202;
          const size=hot?r*2.25:r*1.85;
          ctx.beginPath();ctx.roundRect(X(s.p.x)-size/2,Y(s.p.z)-size/2,size,size,Math.max(1,size*.22));
          ctx.fillStyle=hot?'#f2f8e8':priceBand(ticketPrice(s)).color;ctx.fill();
          if(r>=5){ctx.fillStyle='#192716';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='600 '+Math.max(8,r*1.22)+'px Arial';ctx.fillText(s.number,X(s.p.x),Y(s.p.z));}
        }
      } else {
        const x=X(section.label[0]),y=Y(section.label[1]),size=Math.min(19,Math.max(13,w/87));
        ctx.fillStyle=active?'#c5fc54':'#162116';ctx.fillRect(x-size*1.22,y-size*.71,size*2.44,size*1.42);
        ctx.font='bold '+size+'px Consolas,monospace';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=active?'#172313':'#f2f6e9';ctx.fillText(section.code,x,y);
        ctx.font='500 '+Math.max(10,size*.66)+'px Arial';ctx.fillStyle='#ecf3fa';
        ctx.fillText('от '+money(section.prices.min),x,y+size*1.32);
      }
    }
    if(this.seat&&this.focus!==this.hot){
      ctx.fillStyle='#efffc7';ctx.beginPath();ctx.arc(X(this.seat.p.x),Y(this.seat.p.z),Math.max(3,k*.2),0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
  }
}
