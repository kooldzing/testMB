/* Server-backed SOL checkout. A browser action never marks an order paid. */
(()=>{
 'use strict';
 if(!crypto.randomUUID)Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=>{const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`}});
 const TREASURY='9HAuev1R43e2bNChfZV5Nj4HnEezsBc9qNbzSSYh1K75',STORAGE='spectrummint_invoice_v1';
 const networks=new Set(['devnet','mainnet-beta']),statuses=new Set(['awaiting_payment','partially_paid','paid','expired','late_payment','manual_review']);
 // Manual incoming-payment review is separate from forwarding status.
 const SUPPORT_URL='https://t.me/Specmintsup';
 function validateReview(order){
   const review=order.manualReview;
   if(review==null)return;
   if(typeof review!=='object'||Array.isArray(review)||review.kind!=='payment'||!['pending','approved','rejected'].includes(review.status)||review.supportUrl!==SUPPORT_URL||typeof review.reasonCode!=='string'||!/^[a-z0-9_]{1,64}$/.test(review.reasonCode)||(review.status==='pending'?review.decidedAt!==null:typeof review.decidedAt!=='string'||!Number.isFinite(Date.parse(review.decidedAt))))throw Error('Unable to verify the manual review status. Keep your order ID and contact support.');
   if(review.status==='approved'?order.paymentStatus!=='paid':!['manual_review','late_payment'].includes(order.paymentStatus))throw Error('The payment review status is inconsistent. Keep your order ID and contact support.');
 }
 let active=null;
 const read=()=>{try{return JSON.parse(sessionStorage.getItem(STORAGE)||'null')}catch{return null}};
 const save=v=>{try{sessionStorage.setItem(STORAGE,JSON.stringify(v))}catch{}};
 const forget=()=>{try{sessionStorage.removeItem(STORAGE)}catch{}};
 const sol=v=>{const n=BigInt(v);return `${n/1000000000n}.${(n%1000000000n).toString().padStart(9,'0').replace(/0+$/,'').padEnd(2,'0')}`};
 const short=v=>`${v.slice(0,8)}â€¦${v.slice(-6)}`;
 function lamports(v){if(typeof v!=='string'||!/^\d+(\.\d{1,9})?$/.test(v))throw Error('Invalid invoice amount.');const[a,b='']=v.split('.');return BigInt(a)*1000000000n+BigInt(b.padEnd(9,'0'))}
 function invoice(v,network,previous){
   if(!v||!/^[-0-9a-f]{36}$/i.test(v.id)||!networks.has(v.network)||v.network!==network||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v.depositAddress)||v.treasuryAddress!==TREASURY||!/^\d+$/.test(v.amountLamports)||BigInt(v.amountLamports)<=0n||!statuses.has(v.paymentStatus)||!Number.isFinite(Date.parse(v.expiresAt))||!/^\d+$/.test(v.receivedLamports||'0'))throw Error('Unexpected invoice data. Do not send a payment; try again.');
   const uri=new URL(v.paymentUri);
   if(lamports(v.amountSol)!==BigInt(v.amountLamports)||uri.protocol!=='solana:'||uri.pathname!==v.depositAddress||lamports(uri.searchParams.get('amount'))!==BigInt(v.amountLamports)||uri.searchParams.has('spl-token'))throw Error('Invalid payment link or amount.');
   validateReview(v);
   if(previous&&['id','depositAddress','amountLamports','network','expiresAt'].some(key=>previous[key]!==v[key]))throw Error('Invoice details have changed. Keep your order ID and contact support.');
   return v;
 }
 async function request(path,{method='GET',body,token}={}){
   const c=new AbortController(),timeout=setTimeout(()=>c.abort(),12000);
   try{const r=await fetch(path,{method,credentials:'same-origin',cache:'no-store',redirect:'error',signal:c.signal,headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});let data;try{data=await r.json()}catch{throw Error('The payment service did not respond correctly. Please retry.')}if(!r.ok)throw Error(typeof data.error==='string'?data.error:'Checkout is unavailable. Please retry.');return data}finally{clearTimeout(timeout)}
 }
 function open(config,options={}){
   if(active){active.dialog.focus();return}
   const priorFocus=document.activeElement,oldOverflow=document.body.style.overflow;
   const s={closed:false,settings:null,session:null,order:null,busy:false,timer:null,clock:null,qrUrl:null,failures:0,announced:false,policyAccepted:false};
   const dialog=document.createElement('dialog');s.dialog=dialog;active=s;dialog.className='sm-checkout';dialog.setAttribute('aria-labelledby','sm-checkout-title');
   dialog.innerHTML=`<header class="sm-pay-header"><div class="sm-pay-brand"><span class="sm-pay-brand-mark" aria-hidden="true"></span><div><span class="sm-pay-eyebrow">MINTBYTE / CHECKOUT</span><h2 id="sm-checkout-title">Complete your launch</h2></div></div><button class="sm-pay-close" type="button" aria-label="Close payment">Ã—</button></header><div class="sm-pay-body"></div><p class="sm-pay-feedback" role="status" aria-live="polite"></p><footer class="sm-pay-footer"><span class="sm-pay-security-dot" aria-hidden="true"></span><span>Payments on Solana</span></footer>`;
   const body=dialog.querySelector('.sm-pay-body'),feedback=dialog.querySelector('.sm-pay-feedback');
   const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
   const button=(text,fn,secondary=false)=>{const n=el('button','sm-pay-button'+(secondary?' secondary':''),text);n.type='button';n.addEventListener('click',fn);return n};
   const close=()=>dialog.close(),notify=text=>{if(!s.closed)feedback.textContent=text};
   function freeQr(){if(s.qrUrl){URL.revokeObjectURL(s.qrUrl);s.qrUrl=null}}
   function stop(){clearTimeout(s.timer);clearInterval(s.clock);freeQr()}
   dialog.querySelector('.sm-pay-close').addEventListener('click',close);
   dialog.addEventListener('close',()=>{s.closed=true;stop();dialog.remove();document.body.style.overflow=oldOverflow;active=null;if(priorFocus?.isConnected)priorFocus.focus({preventScroll:true})},{once:true});
   dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()});
   document.body.appendChild(dialog);document.body.style.overflow='hidden';dialog.showModal();
   const setBody=(...nodes)=>{if(!s.closed)body.replaceChildren(...nodes)};
   const note=(text,kind='')=>el('p','sm-pay-note '+kind,text);
   function line(label,value){const n=el('div','sm-pay-line');n.append(el('span','',label),el('span','',value));return n}
   function summary(amount,estimated=false){
     const n=el('section','sm-pay-summary'),token=el('div','sm-pay-token');token.append(el('span','sm-pay-token-mark',(config.symbol||'MB').slice(0,2)),el('div'));token.lastChild.append(el('strong','',config.name||'Token launch'),el('small','',(config.symbol||'TOKEN')+' / TOKEN LAUNCH'));
     const row=el('div','sm-pay-amount-row');row.append(el('strong','sm-pay-amount',amount),el('span','sm-pay-currency','SOL'));n.append(token,el('div','sm-pay-label',estimated?'ESTIMATED TOTAL':'AMOUNT TO PAY'),row);return n;
   }
   function network(){const n=el('div','sm-pay-network');n.append(el('span','sm-pay-sol-mark','â‰‹'),el('strong','','SOL'),el('span','sm-pay-network-name',!s.settings?'Solana':s.settings.network==='mainnet-beta'?'Solana mainnet':'Solana devnet'));return n}
   async function copy(value,label){
     try{if(!navigator.clipboard?.writeText)throw Error();await navigator.clipboard.writeText(value);notify(label+' copied.');return}catch{}
     const area=el('textarea','sm-pay-copy-helper');area.value=value;area.setAttribute('readonly','');dialog.appendChild(area);area.select();
     try{if(!document.execCommand?.('copy'))throw Error();notify(label+' copied.')}catch{notify('Select the '+label.toLowerCase()+' and copy it manually.')}finally{area.remove()}
   }
   function manageToken(){
     if(s.closed||s.order?.paymentStatus!=='paid')return;
     if(typeof options.onManageToken!=='function'){notify('Unable to open your token workspace. Please refresh the page and try again.');return}
     const o=s.order,receipt={id:o.id,network:o.network,paymentStatus:o.paymentStatus,fulfillmentStatus:o.fulfillmentStatus,sweepStatus:o.sweepStatus,amountLamports:o.amountLamports,receivedLamports:o.receivedLamports};
     try{options.onManageToken(receipt);close()}catch{notify('Unable to open your token workspace. Your receipt is saved. Please try again.')}
   }
   function intro(){
     if(s.closed)return;freeQr();clearInterval(s.clock);dialog.querySelector('.sm-pay-history-link')?.remove();s.policyAccepted=false;const enabled=s.settings?.acceptingPayments===true;
     const consent=el('label','sm-pay-consent'),input=el('input'),consentText=el('span'),policy=el('a','sm-pay-policy-link','Security Policy');input.type='checkbox';input.disabled=!enabled;input.id='sm-pay-policy-consent';policy.href='./security-policy.html?v=15';policy.target='_blank';policy.rel='noopener noreferrer';policy.setAttribute('aria-label','Security Policy (opens in a new tab)');consentText.append(s.settings?.network==='devnet'?'I have reviewed my token settings and agree to the ':'I have reviewed my token settings and agree to the ',policy,'.');consent.append(input,consentText);
     const create=button('Create invoice',createInvoice);create.disabled=true;input.addEventListener('change',()=>{s.policyAccepted=input.checked;create.disabled=!enabled||!s.policyAccepted||s.busy});
     const amount=/^\d+(\.\d{1,9})?$/.test(String(config.fee))?sol(lamports(String(config.fee))):'â€”';
     setBody(summary(amount,true),network(),note(enabled?'Your order receives a dedicated payment address. Send the exact amount shown on your invoice.':'Checkout is temporarily unavailable. Please try again shortly.'),consent,create);
     if(!enabled)body.append(button('Retry connection',connect,true));
   }
   async function createInvoice(){
     if(s.busy||s.closed||!s.settings?.acceptingPayments||!s.policyAccepted)return;s.busy=true;for(const n of body.querySelectorAll('button,input'))n.disabled=true;notify('Creating your payment invoiceâ€¦');
     try{
       const fingerprint=JSON.stringify(config),previous=read(),idempotencyKey=(previous?.fingerprint===fingerprint&&previous.idempotencyKey)||crypto.randomUUID();
       s.session={fingerprint,idempotencyKey};save(s.session);
       const raw=await request('/api/orders',{method:'POST',body:{config,idempotencyKey}}),order=invoice(raw,s.settings.network);
       if(typeof raw.accessToken!=='string'||raw.accessToken.length<16)throw Error('Unable to open your invoice. Please try again.');
       s.session={...s.session,id:order.id,accessToken:raw.accessToken};save(s.session);
       if(s.closed)return;s.order=order;notify('');render();schedule();
     }catch(e){if(!s.closed){intro();notify(e.message||'Invoice creation failed. Try again.')}}finally{s.busy=false}
   }
   function qr(order){
     const wrap=el('div','sm-pay-qr-wrap');if(typeof order.qrSvg!=='string'||!order.qrSvg.includes('<svg')){wrap.append(note('QR unavailable. Use the address below.'));return wrap}
     const img=el('img','sm-pay-qr');s.qrUrl=URL.createObjectURL(new Blob([order.qrSvg],{type:'image/svg+xml'}));img.src=s.qrUrl;img.alt='Payment QR for this invoice and exact SOL amount';img.width=176;img.height=176;
     img.addEventListener('error',()=>{img.hidden=true;notify('QR could not load. Copy the address and exact amount below.')},{once:true});wrap.append(img);return wrap;
   }
   function render(){
     if(s.closed||!s.order)return;const o=s.order;freeQr();clearInterval(s.clock);
     const paid=o.paymentStatus==='paid',expired=Date.now()>=Date.parse(o.expiresAt),partial=o.paymentStatus==='partially_paid',payable=!expired&&['awaiting_payment','partially_paid'].includes(o.paymentStatus);
     dialog.dataset.paymentStage=paid?'paid':'invoice';setBody(summary(sol(o.amountLamports)),network());
     if(!dialog.querySelector('.sm-pay-history-link')){const history=el('a','sm-pay-history-link','Order history â†—');history.href='./order-history.html';dialog.querySelector('.sm-pay-footer').append(history);}
     const review=o.manualReview;
     if(review&&review.status!=='approved'){
       const rejected=review.status==='rejected';dialog.dataset.paymentStage=rejected?'review_rejected':'review_pending';
       body.querySelector('.sm-pay-label').textContent='INVOICE AMOUNT';
       body.append(el('h3','sm-pay-state-title',rejected?'Manual review result':'Manual verification in progress'),note(rejected?'Manual verification failed. Please contact support.':'Automatic verification could not determine the result. Your payment is being reviewed. Do not send another payment.','center'));
       const receipt=el('div','sm-pay-receipt');receipt.append(line('Order ID',o.id),line('Last observed balance',sol(o.receivedLamports||'0')+' SOL'));body.append(receipt);
       const support=el('a','sm-pay-button','Contact support');support.href=SUPPORT_URL;support.target='_blank';support.rel='noopener noreferrer';body.append(support);
       if(!rejected)body.append(button('Check payment',()=>poll(true),true));
       body.append(button('Copy order ID',()=>copy(o.id,'Order ID'),true),button('Close',close,true));
       notify('');return;
     }
     if(paid){
       const manuallyApproved=review?.status==='approved';
       body.append(el('div','sm-pay-success','âœ“'),el('h3','sm-pay-state-title',manuallyApproved?'Manual verification approved':'Payment confirmed'),note(manuallyApproved?'Your payment was accepted after manual review. Keep your order ID.':'Payment confirmed. Your token is launched. Open your token workspace to manage it.','center'));
       const status={pending:'Queued',submitted:'Confirming transfer',confirmed:'Forwarded',manual_review:'Requires review'}[o.sweepStatus]||'Processing',receipt=el('div','sm-pay-receipt');receipt.append(line('Order',short(o.id)),line(manuallyApproved?'Verification':'Token status',manuallyApproved?'Manual review passed':'Launched'),line('Forwarding',status));
       if(o.sweepStatus==='confirmed'&&o.forwardedLamports)receipt.append(line('Forwarded amount',sol(o.forwardedLamports)+' SOL'));
       const manage=button('Manage token â†—',manageToken),copyOrder=button('Copy order ID',()=>copy(o.id,'Order ID'),true),actions=el('div','sm-pay-actions');manage.classList.add('sm-pay-manage');copyOrder.classList.add('sm-pay-copy-order');actions.append(copyOrder,manage);body.append(receipt,actions);
       if(o.sweepSignature&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(o.sweepSignature)){const a=el('a','sm-pay-explorer','View transfer â†—');a.href='https://explorer.solana.com/tx/'+o.sweepSignature+(o.network==='devnet'?'?cluster=devnet':'');a.target='_blank';a.rel='noopener noreferrer';body.append(a)}
       if(!s.announced){s.announced=true;window.dispatchEvent(new CustomEvent('spectrum:payment-paid',{detail:{orderId:o.id,paymentStatus:'paid',fulfillmentStatus:o.fulfillmentStatus}}))}return;
     }
     if(payable&&!partial)body.append(qr(o));
     const countdown=el('p','sm-pay-expiry');body.append(countdown);
     const tick=()=>{const remaining=Math.max(0,Math.ceil((Date.parse(o.expiresAt)-Date.now())/1000));countdown.textContent=remaining&&payable?'Pay within '+String(Math.floor(remaining/60)).padStart(2,'0')+':'+String(remaining%60).padStart(2,'0'):'Do not send to this invoice';if(!remaining&&payable){clearInterval(s.clock);render();void poll();return false}return true};if(!tick())return;if(payable)s.clock=setInterval(tick,1000);
     if(partial){const due=BigInt(o.amountLamports)-BigInt(o.receivedLamports||'0'),n=el('div','sm-pay-receipt');n.append(line('Received',sol(o.receivedLamports||'0')+' SOL'),line('Still due',sol(due>0n?due:0n)+' SOL'));body.append(n)}
     if(payable){
       const address=el('div','sm-pay-address');address.append(el('span','sm-pay-label','DEPOSIT ADDRESS'),el('code','',o.depositAddress),button('Copy address',()=>copy(o.depositAddress,'Address'),true));body.append(address);
       const check=button('Iâ€™ve sent payment',()=>poll(true),true);check.classList.add('sm-pay-check');
       body.append(check,note(o.network==='devnet'?'Send the exact amount on Solana devnet. Check the network in your wallet before sending.':'Send the exact amount on Solana mainnet. Check the network in your wallet before sending.','sm-pay-instructions'));
     }else{
       const text={expired:'Invoice expired. If you already sent SOL, wait for verification before paying again.',late_payment:'Late payment detected. Keep your order ID and contact support.',manual_review:'This payment needs review. Do not send another payment.'}[o.paymentStatus]||'This invoice is no longer payable. Keep the order ID.';
       body.append(note(text,'sm-pay-release-note'),button('Check payment',()=>poll(true),true),button('Copy order ID',()=>copy(o.id,'Order ID'),true));
       if(o.paymentStatus==='expired'&&BigInt(o.receivedLamports||'0')===0n&&s.settings.acceptingPayments)body.append(button('New invoice',()=>{stop();forget();s.order=null;s.session=null;intro()}));
     }
     const status=el('div','sm-pay-status');status.append(el('span','sm-pay-status-dot'),el('div'));status.lastChild.append(el('strong','',partial?'Partial payment received':payable?'Waiting for payment':'Payment verification'),el('small','','Your payment status updates automatically.'));body.append(status);
   }
   async function poll(manual=false){
     if(s.closed||s.busy||!s.session?.id||s.order?.manualReview?.status==='rejected')return;s.busy=true;if(manual)notify('Checking the blockchainâ€¦');
     for(const b of body.querySelectorAll('button'))if(['Iâ€™ve sent payment','Check payment'].includes(b.textContent))b.disabled=true;
     try{const result=invoice(await request('/api/orders/'+encodeURIComponent(s.session.id),{token:s.session.accessToken}),s.settings.network,s.order);if(s.closed)return;s.failures=0;const changed=JSON.stringify([result.paymentStatus,result.sweepStatus,result.receivedLamports,result.sweepSignature,result.manualReview])!==JSON.stringify([s.order.paymentStatus,s.order.sweepStatus,s.order.receivedLamports,s.order.sweepSignature,s.order.manualReview]);s.order=result;if(changed)render();notify(result.manualReview?.status==='rejected'?'':manual?(result.manualReview?.status==='approved'?'Manual verification approved.':result.manualReview?.status==='pending'?'Manual verification is in progress.':result.paymentStatus==='paid'?'Payment confirmed.':'Waiting for network confirmation. Your payment status will update automatically.'):'')}
     catch(e){s.failures++;notify('Unable to refresh your payment status. Your invoice is saved. Please try again. '+(manual?e.message:''))}
     finally{s.busy=false;for(const b of body.querySelectorAll('button'))if(['Iâ€™ve sent payment','Check payment'].includes(b.textContent))b.disabled=false;schedule()}
   }
   function schedule(){clearTimeout(s.timer);if(s.closed||!s.session?.id||s.order?.manualReview?.status==='rejected'||(s.order?.paymentStatus==='paid'&&['confirmed','manual_review'].includes(s.order.sweepStatus)))return;s.timer=setTimeout(()=>{if(document.hidden)schedule();else void poll()},Math.min(30000,5000*Math.max(1,s.failures)))}
   async function connect(){
     if(s.busy||s.closed)return;s.busy=true;notify('');setBody(el('div','sm-pay-orb'),note('Connecting to checkoutâ€¦','center'));
     try{if(location.protocol==='file:')throw Error('Checkout is unavailable. Please refresh the page or try again later.');const settings=await request('/api/config');if(!networks.has(settings.network)||settings.treasuryAddress!==TREASURY||typeof settings.acceptingPayments!=='boolean')throw Error('Checkout is temporarily unavailable. Please try again shortly.');if(s.closed)return;s.settings=settings;const saved=read();if(saved?.fingerprint===JSON.stringify(config)&&saved.id&&saved.accessToken){s.session=saved;const result=invoice(await request('/api/orders/'+encodeURIComponent(saved.id),{token:saved.accessToken}),settings.network);if(result.id!==saved.id)throw Error('The invoice ID does not match.');if(s.closed)return;s.order=result;render();schedule()}else intro()}
     catch(e){if(!s.closed){s.settings=null;intro();notify(e.message||'Checkout is unavailable. Please retry.')}}finally{s.busy=false}
   }
   void connect();
 }
 window.SpectrumPayments=Object.freeze({open});
})();