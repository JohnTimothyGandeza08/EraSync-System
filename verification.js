import {onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import {auth,isSchoolUser,otpRequest,logout} from './auth-common.js';
const $ = id => document.getElementById(id);
const inputs = Array.from($('digits').querySelectorAll('input'));
inputs.forEach((input,i)=>input.setAttribute('aria-label',`Digit ${i+1}`));
inputs.forEach((input,i)=>{
    input.addEventListener('input',()=>{input.value=input.value.replace(/\D/g,'');if(input.value) inputs[i+1]?.focus();});
    input.addEventListener('keydown',e=>{if(e.key==='Backspace'&&!input.value) inputs[i-1]?.focus();});
    input.addEventListener('paste',e=>{e.preventDefault();const code=e.clipboardData.getData('text').replace(/\D/g,'').slice(0,6);code.split('').forEach((n,j)=>inputs[j].value=n);inputs[Math.min(code.length,6)-1]?.focus();});
});
const go = role => location.replace(role==='admin'?'admin-welcome.html':'dashboard.html');
let busy=false, timer;
async function send(){
    if(busy)return;busy=true;$('resend').disabled=true;$('continue').disabled=true;
    try{const r=await otpRequest('send');if(r.verified)return go(r.role);$('delivery').textContent='We have dispatched a 6-digit authentication code to your registered academic email.';$('message').textContent='Code sent. Check your inbox.';inputs[0].focus();}
    catch(e){$('message').textContent=e.message;}
    finally{busy=false;$('continue').disabled=false;let left=30;clearInterval(timer);$('resend').textContent=`RESEND (${left}s)`;timer=setInterval(()=>{if(--left<=0){clearInterval(timer);$('resend').disabled=false;$('resend').textContent='RESEND CODE';}else $('resend').textContent=`RESEND (${left}s)`;},1000);}
}
$('back').onclick=$('change').onclick=e=>{e.preventDefault();logout().catch(console.error);};$('resend').onclick=send;
$('otp-form').onsubmit=async e=>{e.preventDefault();if(busy)return;const code=inputs.map(i=>i.value).join('');if(code.length!==6){$('message').textContent='Enter all six digits.';return;}busy=true;$('continue').disabled=true;try{const r=await otpRequest('verify',code);go(r.role);}catch(e){$('message').textContent=e.message;}finally{busy=false;$('continue').disabled=false;}};
$('resend').disabled=true;
if(!auth) location.replace('login.html');else onAuthStateChanged(auth,async user=>{if(!isSchoolUser(user)){location.replace('login.html');return;}$('email').textContent=user.email;try{const r=await otpRequest('status');if(r.verified)return go(r.role);await send();}catch(e){$('message').textContent=e.message;$('resend').disabled=false;}});
