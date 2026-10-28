/* Decorative DOM islands only. No forms, application state, requests or storage writes. */
(()=>{
 'use strict';
 const root=document.getElementById('root');
 if(!root)return;
 const instances=new Map();
 const waitingForIntro=new Set();
 let introStarted=false;
 const enhanced=new WeakSet();
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
 const revealObserver='IntersectionObserver' in window ? new IntersectionObserver(entries=>{
   for(const entry of entries)if(entry.isIntersecting){entry.target.classList.remove('sm-pending');revealObserver.unobserve(entry.target)}
 },{threshold:.12,rootMargin:'0px 0px 20px 0px'}):null;
 function decorative(className,markup){const el=document.createElement('div');el.className=className;el.setAttribute('aria-hidden','true');el.innerHTML=markup;return el}
 function mountCoin(container,mode){
   const canvas=document.createElement('canvas');canvas.className='sm-coin-canvas';canvas.setAttribute('aria-hidden','true');container.appendChild(canvas);
   if(window.SpectrumCoin){
     const instance=window.SpectrumCoin.mount(canvas,{mode,labels:false,intro:mode==='hero'});instances.set(canvas,instance);
     // Prepare and paint the opening point cloud underneath the opaque intro.
     // Start its clock with the fade, not after React removes the overlay.
     if(mode==='hero'&&!introStarted&&root.querySelector('.intro')&&!reduced.matches){instance.pause();waitingForIntro.add(instance)}
   }
 }
 function startIntro(late=false){
   const shell=root.querySelector('.site-shell');
   if(late&&!introStarted)shell?.classList.add('sm-skip-intro');
   introStarted=true;shell?.classList.add('sm-ready');
   for(const instance of waitingForIntro)instance.resume();waitingForIntro.clear();
 }
 root.addEventListener('animationstart',event=>{if(event.animationName==='intro-out'&&event.target.matches('.intro'))startIntro()},true);
 function enhanceHero(stage){
   if(enhanced.has(stage))return;enhanced.add(stage);
   const art=decorative('sm-stage-art','<div class="sm-art-head"><span>MINTBYTE / OBJECT 001<em>TOKEN ORIGIN</em></span><span>POINT CLOUD<br>MB â€” SOLANA</span></div><div class="sm-art-brackets"></div><div class="sm-art-foot"><span>FORM / MATTER / IDENTITY</span><span class="sm-art-ticks"></span><span>01â€”03</span></div>');
   stage.appendChild(art);mountCoin(art,'hero');
   const story=stage.parentElement.querySelector('.hero-story');
   if(story)story.appendChild(decorative('sm-origin','FROM AN IDEA TO YOUR OWN TOKEN'));
 }
 function enhanceProtocol(panel){
   if(enhanced.has(panel))return;enhanced.add(panel);
   const art=decorative('sm-process-art','<div class="sm-process-caption"><span>FIG. 02 / TOKEN ASSEMBLY</span><em>MINTBYTE</em></div><div class="sm-core-wrap"><div class="sm-core-outline"></div><div class="sm-core">MB</div></div><div class="sm-process-track"><span>01 / IDENTITY</span><span>02 / RULES</span><span>03 / REVIEW</span></div>');
   const space=art.querySelector('.sm-core-wrap');
   for(let i=0;i<22;i++){const p=document.createElement('i');p.className='sm-core-particle';const angle=i*2.39996;const r=110+(i%4)*13;const x=95+Math.cos(angle)*r,y=95+Math.sin(angle)*r;p.style.setProperty('--x',`${x}px`);p.style.setProperty('--y',`${y}px`);p.style.setProperty('--dx',`${(95-x)*.65}px`);p.style.setProperty('--dy',`${(95-y)*.65}px`);p.style.setProperty('--delay',`${-(i%8)*.15}s`);space.appendChild(p)}
   panel.appendChild(art);
 }
 function enhanceResult(modal){if(enhanced.has(modal))return;enhanced.add(modal);const art=decorative('sm-result-art','<span class="sm-result-caption">TOKEN / ASSEMBLED</span>');modal.insertBefore(art,modal.firstChild);mountCoin(art,'result')}
 function enhanceProfile(profile){if(enhanced.has(profile))return;enhanced.add(profile);const art=decorative('sm-profile-art','<span class="sm-profile-caption">MINTBYTE / TOKEN OBJECT</span>');profile.appendChild(art);mountCoin(art,'profile')}
 function enhance(){
   const shell=root.querySelector('.site-shell');
   const intro=root.querySelector('.intro');
   // A deferred asset may arrive after animationstart already fired. Catch the
   // active CSS fade without replaying text that the visitor has already seen.
   const fading=!introStarted&&intro?.getAnimations?.().some(animation=>{
     const timing=animation.effect?.getComputedTiming();
     return animation.animationName==='intro-out'&&timing&&timing.progress!==null;
   });
   if(shell&&(reduced.matches||!intro||fading))startIntro(true);
   root.querySelectorAll('.hero-stage').forEach(enhanceHero);
   root.querySelectorAll('.protocol-visual').forEach(enhanceProtocol);
   root.querySelectorAll('.launch-success-modal').forEach(enhanceResult);
   root.querySelectorAll('.profile-hero').forEach(enhanceProfile);
   for(const [canvas,instance] of instances)if(!canvas.isConnected){waitingForIntro.delete(instance);instance.destroy();instances.delete(canvas)}
   if(revealObserver&&!reduced.matches)root.querySelectorAll('.registry-section>.section-heading,.registry-card,.protocol-visual,.protocol-copy,.portfolio-section').forEach(el=>{
     if(el.dataset.smReveal)return;el.dataset.smReveal='';el.classList.add('sm-reveal');if(el.getBoundingClientRect().top>window.innerHeight*.85)el.classList.add('sm-pending');revealObserver.observe(el);
   });
 }
 let queued=false;
 const mutations=new MutationObserver(()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;enhance()})});
 mutations.observe(root,{childList:true,subtree:true});
 enhance();
 window.addEventListener('pagehide',()=>{for(const instance of instances.values())instance.pause()});
 window.addEventListener('pageshow',()=>{for(const instance of instances.values())if(!waitingForIntro.has(instance))instance.resume()});
})();