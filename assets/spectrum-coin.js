/* Mintbyte â€” deterministic, dependency-free point-cloud coin. Decorative only. */
(function (global) {
  'use strict';
  const INSTANCES = new WeakMap();
  const TAU = Math.PI * 2;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const ease = n => 1 - Math.pow(1 - clamp(n, 0, 1), 3);
  const mix = (a, b, n) => a + (b - a) * n;
  const rand = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const COLORS = Array.from({ length: 32 }, (_, n) => `rgb(${66+n*6},${67+n*6},${70+n*6})`);
  let sharedModel;

  function buildModel() {
    if (sharedModel) return sharedModel;
    const stamp = document.createElement('canvas');
    stamp.width = stamp.height = 256;
    const mask = stamp.getContext('2d', { willReadFrequently: true });
    mask.fillStyle = '#fff';
    // Custom angular glyphs keep the relief identical across system fonts.
    function glyph(vertices) {
      mask.beginPath();
      vertices.forEach((p,i) => i ? mask.lineTo(p[0],p[1]) : mask.moveTo(p[0],p[1]));
      mask.closePath(); mask.fill();
    }
    // Mintbyte monogram, matching mintbyte-mark.svg on a 64-unit design grid.
    glyph([[13,47],[13,19],[22,19],[32,33],[42,19],[51,19],[51,47],[41,47],[41,35],[32,46],[23,35],[23,47]].map(([x,y])=>[(x-32)*3.2+128,(y-33)*3.2+128]));
    const pixels = mask.getImageData(0, 0, 256, 256).data;
    const isStamp = (x, y) => {
      const ix = Math.floor((x / 1.6 + .5) * 256), iy = Math.floor((y / 1.6 + .5) * 256);
      if (ix < 0 || iy < 0 || ix > 255 || iy > 255) return false;
      return pixels[(iy * 256 + ix) * 4 + 3] > 120;
    };
    const points = [];
    let id = 0;
    function point(x, y, z, nx, ny, nz, kind, strength) {
      id++;
      const a = rand(id+10) * TAU, b = rand(id+30) * TAU;
      const radius = 1.6 + rand(id+60) * 1.7;
      points.push({x, y, z, nx, ny, nz, kind, strength: strength || 1,
        seed:rand(id), phase:rand(id+50),
        sx:Math.cos(a)*radius, sy:Math.sin(a)*radius*.82,
        sz:Math.sin(b)*1.5, delay:rand(id+111)*.34});
    }
    // Staggered grid keeps the stipple deliberately raster-like instead of noisy.
    const step = .028;
    for (let row=-36; row<=36; row++) {
      const y=row*step;
      for (let col=-36; col<=36; col++) {
        const x=(col+(row%2)*.5)*step, r=Math.hypot(x,y);
        if(r>.984) continue;
        const raised=isStamp(x,y);
        const edge=raised && (!isStamp(x+step,y) || !isStamp(x-step,y) || !isStamp(x,y+step) || !isStamp(x,y-step));
        const groove=r>.83 && r<.855;
        const z = .12 + (raised ? .062 : 0) + (r>.925 ? .022 : 0) - (groove ? .021 : 0);
        point(x,y,z,edge?-.24:0,edge?-.45:0,1,raised?1:0,groove?.32:1);
        // Letter bevels catch the directional light.
        if(edge) point(x,y,.148,-.35,-.5,.8,2,1);
        point(x,y,-.12,0,0,-1,0,r>.83&&r<.855?.4:1);
      }
    }
    // Fine milling around the edge gives the token tangible thickness.
    for(let a=0;a<320;a++) {
      const t=a/320*TAU, ca=Math.cos(t), sa=Math.sin(t);
      for(let j=0;j<9;j++) {
        const r=(a%3===0?1.007:.994);
        point(ca*r,sa*r,-.12+j*.03,ca,sa,0,3,a%3===0?1:.57);
      }
    }
    // Bright raised rims and inner engraving.
    for(const [r,z,k] of [[1,.122,2],[.986,.145,2],[.916,.128,4],[.81,.123,4],[1,-.122,2]]) {
      for(let a=0;a<370;a++) {
        const t=a/370*TAU;
        point(Math.cos(t)*r,Math.sin(t)*r,z,Math.cos(t)*.15,Math.sin(t)*.15,z>0?1:-1,k,1);
      }
    }
    // Short radial security marks around the face.
    for(let a=0;a<64;a++) {
      const t=a/64*TAU;
      for(let j=0;j<(a%4===0?5:2);j++) {
        const r=.87+j*.006;
        point(Math.cos(t)*r,Math.sin(t)*r,.129,0,0,1,4,.85);
      }
    }
    sharedModel=points;
    return points;
  }

  class Coin {
    constructor(canvas, options) {
      if(!canvas || typeof canvas.getContext !== 'function') throw new TypeError('SpectrumCoin.mount expects a canvas.');
      this.canvas=canvas;
      this.ctx=canvas.getContext('2d', {alpha:true});
      this.options=Object.assign({mode:'hero',labels:true,intro:true},options);
      this.points=buildModel();
      // Reuse projection/depth records: the former hot loop created tens of
      // thousands of short-lived arrays each frame, triggering startup GC.
      this.projected=this.points.map(()=>[0,0,0,0,0,0,0]);
      this.visiblePoints=[];
      this.width=0; this.height=0; this.elapsed=0; this.previous=0;
      this.paused=false; this.visible=true; this.dead=false; this.frame=0;
      this.lastPaint=0; this.pointerX=0; this.pointerY=0; this.targetX=0; this.targetY=0;
      this.reduced=global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)');
      this.draw=this.draw.bind(this);
      this.onMotion=()=>{ this.previous=0; this.render(); this.schedule(); };
      this.onVisibility=()=>{ this.previous=0; this.schedule(); };
      this.onPointer=e=>{
        const box=this.canvas.getBoundingClientRect();
        this.targetX=clamp((e.clientX-box.left)/box.width-.5,-.5,.5);
        this.targetY=clamp((e.clientY-box.top)/box.height-.5,-.5,.5);
      };
      this.onLeave=()=>{this.targetX=this.targetY=0;};
      this.resize=this.resize.bind(this);
      this.canvas.setAttribute('aria-hidden','true');
      this.canvas.addEventListener('pointermove',this.onPointer,{passive:true});
      this.canvas.addEventListener('pointerleave',this.onLeave,{passive:true});
      document.addEventListener('visibilitychange',this.onVisibility);
      if(this.reduced) {
        if(this.reduced.addEventListener) this.reduced.addEventListener('change',this.onMotion);
        else if(this.reduced.addListener) this.reduced.addListener(this.onMotion);
      }
      if(global.ResizeObserver) {
        this.resizeObserver=new ResizeObserver(this.resize);
        this.resizeObserver.observe(canvas);
      } else global.addEventListener('resize',this.resize,{passive:true});
      if(global.IntersectionObserver) {
        this.intersectionObserver=new IntersectionObserver(entries=>{
          this.visible=entries[0].isIntersecting;
          this.previous=0;
          this.schedule();
        },{rootMargin:'100px'});
        this.intersectionObserver.observe(canvas);
      }
      this.resize();
      this.schedule();
    }
    resize() {
      if(this.dead) return;
      const box=this.canvas.getBoundingClientRect();
      const width=Math.max(1,box.width),height=Math.max(1,box.height),dpr=Math.min(global.devicePixelRatio||1,2);
      // ResizeObserver fires once after observe(), even when no size changed.
      if(width===this.width&&height===this.height&&dpr===this.dpr)return;
      this.width=width;this.height=height;this.dpr=dpr;
      this.canvas.width=Math.round(this.width*this.dpr);
      this.canvas.height=Math.round(this.height*this.dpr);
      this.render();
    }
    schedule() {
      if(this.dead || this.frame || this.paused || !this.visible || document.hidden || (this.reduced&&this.reduced.matches)) return;
      this.frame=global.requestAnimationFrame(this.draw);
    }
    draw(now) {
      this.frame=0;
      if(this.dead || this.paused || !this.visible || document.hidden || (this.reduced&&this.reduced.matches)) {this.previous=0;return;}
      if(this.previous) this.elapsed+=Math.min((now-this.previous)/1000,.08);
      this.previous=now;
      const interval=1000/30,delta=now-this.lastPaint;
      if(delta>=interval-.1) {
        this.pointerX=mix(this.pointerX,this.targetX,.08);
        this.pointerY=mix(this.pointerY,this.targetY,.08);
        this.render(); this.lastPaint+=Math.max(1,Math.floor((delta+.1)/interval))*interval;
      }
      this.schedule();
    }
    render() {
      if(this.dead || !this.ctx || this.width<2 || this.height<2) return;
      const ctx=this.ctx, w=this.width,h=this.height;
      ctx.setTransform(this.dpr,0,0,this.dpr,0,0);
      ctx.clearRect(0,0,w,h);
      const hero=this.options.mode==='hero';
      const calm=this.reduced&&this.reduced.matches;
      const t=calm?6:this.elapsed;
      const assemble=(calm||!hero||!this.options.intro)?1:ease((t-.12)/2.9);
      const size=Math.min(w*(hero?.337:.345),h*(hero?.345:.365));
      const cx=w*.5, cy=h*(hero?.505:.5)+Math.sin(t*.7)*size*.016;
      const ry=.42+Math.sin(t*.24)*.22+this.pointerX*.22;
      const rx=-.15+Math.sin(t*.18)*.055+this.pointerY*.14;
      const rz=-.2+Math.sin(t*.21)*.055;
      const sy=Math.sin(ry),coY=Math.cos(ry),sx=Math.sin(rx),coX=Math.cos(rx),sz=Math.sin(rz),coZ=Math.cos(rz);
      // Combined rotation matrix avoids allocating normal/transform arrays for
      // every point. Projection records below remain stable across frames.
      const m00=coY*coZ-sy*sx*sz,m01=-coX*sz,m02=sy*coZ+coY*sx*sz;
      const m10=coY*sz+sy*sx*coZ,m11=coX*coZ,m12=sy*sz-coY*sx*coZ;
      const m20=-sy*coX,m21=sx,m22=coY*coX;
      function transform(x,y,z) {
        const a=x*coY+z*sy, b=-x*sy+z*coY;
        const c=y*coX-b*sx, d=y*sx+b*coX;
        return [a*coZ-c*sz,a*sz+c*coZ,d];
      }
      function project(x,y,z) {
        const p=transform(x,y,z),perspective=4.8/(4.8-p[2]);
        return [cx+p[0]*size*perspective,cy+p[1]*size*perspective,p[2],perspective];
      }
      // The stationary orbital guide is intentionally faint and off-axis.
      if(hero) {
        ctx.save();ctx.translate(cx,cy);ctx.rotate(-.4);
        ctx.strokeStyle='rgba(224,224,230,.105)';ctx.lineWidth=.65;
        ctx.beginPath();ctx.ellipse(0,0,size*1.38,size*.83,0,0,TAU);ctx.stroke();
        ctx.setLineDash([1,7]);ctx.beginPath();ctx.ellipse(0,0,size*1.5,size*1.38,0,0,TAU);ctx.stroke();
        ctx.setLineDash([]);
        const orbit=t*.12;
        ctx.fillStyle='#ff4f9a';ctx.fillRect(Math.cos(orbit)*size*1.38-1.8,Math.sin(orbit)*size*.83-1.8,3.6,3.6);
        ctx.restore();
      }
      // Draw a charcoal body under the stipple. It occludes the far-side particles.
      if(assemble>.68) {
        ctx.save();ctx.globalAlpha=(assemble-.68)/.32;
        ctx.beginPath();
        for(let i=0;i<=100;i++) {
          const a=i/100*TAU,p=project(Math.cos(a),Math.sin(a),.12);
          if(!i)ctx.moveTo(p[0],p[1]);else ctx.lineTo(p[0],p[1]);
        }
        ctx.closePath();ctx.fillStyle='#0b0b0e';ctx.fill();ctx.restore();
      }
      const visible=this.visiblePoints;visible.length=0;
      const stride=size<85?3:size<130?2:1;
      for(let i=0;i<this.points.length;i++) {
        const p=this.points[i];
        if(stride>1 && p.phase>1/stride && p.kind!==1 && p.kind!==2) continue;
        const nx=p.nx*m00+p.ny*m01+p.nz*m02,ny=p.nx*m10+p.ny*m11+p.nz*m12,nz=p.nx*m20+p.ny*m21+p.nz*m22;
        if(nz<-.035 && assemble>.97) continue;
        const amount=clamp((assemble-p.delay*.25)/(1-p.delay*.25),0,1);
        const scattered=1-amount;
        const px=mix(p.sx,p.x,amount),py=mix(p.sy,p.y,amount),pz=mix(p.sz,p.z,amount);
        const depth=px*m20+py*m21+pz*m22,perspective=4.8/(4.8-depth);
        const screenX=cx+(px*m00+py*m01+pz*m02)*size*perspective,screenY=cy+(px*m10+py*m11+pz*m12)*size*perspective;
        if(screenX<-2||screenX>w+2||screenY<-2||screenY>h+2)continue;
        let light=clamp(nx*-.45+ny*-.57+nz*.74,0,1);
        let lum=p.kind===1 ? .83+light*.17 : p.kind===2 ? .78+light*.22 : p.kind===4 ? .47+light*.37 : .24+light*.59;
        if(p.kind===3)lum=(.16+light*.84)*p.strength;
        else lum*=p.strength;
        const grain=p.seed;
        // Ordered breaks leave a halftone surface, especially across the face.
        if(p.kind===0 && grain>.47+lum*.27 && scattered<.015)continue;
        if(p.kind===1 && grain>.94)continue;
        lum=clamp(lum*(.69+grain*.5),0,1);
        const dot=(p.kind===1?2.85:p.kind===3?1.55:p.kind===2?1.6:1.72)*(size/160)*(p.kind===1||p.kind===2?1:Math.sqrt(stride))*perspective;
        const q=this.projected[i];q[0]=screenX;q[1]=screenY;q[2]=depth;q[3]=Math.max(.65,dot);q[4]=Math.round(lum*31);q[5]=p.seed;q[6]=scattered;visible.push(q);
      }
      visible.sort((a,b)=>a[2]-b[2]);
      let lastColor=-1;
      const scan=hero&&!calm?((t*.18)%2.7)-1.35:-10;
      for(const p of visible) {
        if(p[4]!==lastColor){ctx.fillStyle=COLORS[p[4]];lastColor=p[4];}
        ctx.globalAlpha=1-p[6]*.48;
        ctx.fillRect(Math.round(p[0]),Math.round(p[1]),p[3],p[3]);
        // Sparse fragments, never a pink fill over the face.
        if(p[5]>.97 && Math.abs((p[1]-cy)/size-scan)<.035 && assemble>.95) {
          ctx.fillStyle='rgba(255,79,154,.78)';ctx.fillRect(p[0],p[1],p[3]+.35,p[3]+.35);lastColor=-1;
        }
      }
      ctx.globalAlpha=1;
      // Peripheral specks drift on a much slower clock than the coin.
      if(hero) {
        for(let i=0;i<36;i++) {
          const a=rand(i+883)*TAU+t*(i%2?.016:-.012),r=1.14+rand(i+811)*.48;
          const x=cx+Math.cos(a)*size*r,y=cy+Math.sin(a)*size*r*.86;
          ctx.fillStyle=i===4?'rgba(255,79,154,.65)':`rgba(210,210,216,${.1+rand(i+23)*.24})`;
          const d=i%8===0?2:1;ctx.fillRect(x,y,d,d);
        }
      }
      if(this.options.labels && w>330 && h>300 && hero) this.labels(ctx,w,h,t,assemble);
    }
    labels(ctx,w,h,t,assemble) {
      const pad=Math.max(18,w*.045);
      ctx.font='8px "Geist Mono", "SFMono-Regular", Consolas, monospace';
      ctx.textBaseline='top';ctx.fillStyle='rgba(222,220,229,.46)';ctx.textAlign='left';
      ctx.fillText('MB / GENESIS OBJECT',pad,pad);
      ctx.fillText('POINT CLOUD   /   001',pad,pad+13);
      ctx.textAlign='right';ctx.fillText('LIVE RENDER',w-pad,pad);
      ctx.fillStyle='rgba(255,79,154,.7)';ctx.fillRect(w-pad-67,pad+17,3,3);
      ctx.fillStyle='rgba(222,220,229,.4)';ctx.fillText(assemble<.99?'ASSEMBLING':'MATERIALIZED',w-pad,pad+14);
      ctx.textAlign='left';ctx.fillText('SOLANA / SPL',pad,h-pad-9);
      ctx.textAlign='right';ctx.fillText('R '+String(Math.floor(t*.8)%360).padStart(3,'0')+'Â°  /  Z 1.00',w-pad,h-pad-9);
      ctx.strokeStyle='rgba(225,220,230,.19)';ctx.lineWidth=.75;
      for(const [x,y,dx,dy] of [[pad,pad+39,1,1],[w-pad,pad+39,-1,1],[pad,h-pad-22,1,-1],[w-pad,h-pad-22,-1,-1]]) {
        ctx.beginPath();ctx.moveTo(x+8*dx,y);ctx.lineTo(x,y);ctx.lineTo(x,y+8*dy);ctx.stroke();
      }
      ctx.strokeStyle='rgba(255,79,154,.43)';
      const x=w-pad-7,y=h*.62;
      ctx.beginPath();ctx.moveTo(x-4,y);ctx.lineTo(x+4,y);ctx.moveTo(x,y-4);ctx.lineTo(x,y+4);ctx.stroke();
      ctx.textAlign='left';
    }
    renderAt(seconds) {this.elapsed=Math.max(0,Number(seconds)||0);this.render();return this;}
    pause() {this.paused=true;this.previous=0;if(this.frame)cancelAnimationFrame(this.frame);this.frame=0;}
    resume() {this.paused=false;this.previous=0;this.schedule();}
    setMode(mode) {this.options.mode=mode;this.render();}
    destroy() {
      if(this.dead)return;this.pause();this.dead=true;
      if(this.resizeObserver)this.resizeObserver.disconnect();else global.removeEventListener('resize',this.resize);
      if(this.intersectionObserver)this.intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange',this.onVisibility);
      this.canvas.removeEventListener('pointermove',this.onPointer);
      this.canvas.removeEventListener('pointerleave',this.onLeave);
      if(this.reduced){if(this.reduced.removeEventListener)this.reduced.removeEventListener('change',this.onMotion);else if(this.reduced.removeListener)this.reduced.removeListener(this.onMotion);}
      INSTANCES.delete(this.canvas);
    }
    cleanup() {this.destroy();}
  }
  global.SpectrumCoin={
    mount(canvas,options){const old=INSTANCES.get(canvas);if(old)old.destroy();const instance=new Coin(canvas,options);INSTANCES.set(canvas,instance);return instance;},
    unmount(canvas){const instance=INSTANCES.get(canvas);if(instance)instance.destroy();}
  };
})(window);