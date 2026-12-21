const $ = (q, root=document) => root.querySelector(q);
const $$ = (q, root=document) => [...root.querySelectorAll(q)];

async function api(path, options={}) {
  const res = await fetch(path, {headers: options.body instanceof FormData ? {} : {'Content-Type':'application/json'}, ...options});
  if (!res.ok) { let msg=res.statusText; try {msg=(await res.json()).detail||msg} catch{} const error=new Error(msg);error.status=res.status;throw error; }
  if(/^attachment/i.test(res.headers.get('content-disposition')||''))return res;
  const type=res.headers.get('content-type')||''; return type.includes('json') ? res.json() : res;
}
function toast(message, error=false) { const el=document.createElement('div'); el.className='toast'+(error?' error':''); el.textContent=message;const dialogs=$$('dialog[open]');const dialog=dialogs[dialogs.length-1];let root=$('#toast-stack');if(dialog){root=$('.modal-toast-stack',dialog);if(!root){root=document.createElement('div');root.className='toast-stack modal-toast-stack';dialog.append(root)}}root.append(el);setTimeout(()=>{el.remove();if(root.classList.contains('modal-toast-stack')&&!root.children.length)root.remove()},4200); }
let promptQueue=Promise.resolve();
function appPrompt({title='请确认',message='',value='',label='输入内容',confirmText='确认',danger=false,options=null,input=false}){const task=()=>new Promise(resolve=>{const dialog=$('#app-prompt-dialog'),form=$('#app-prompt-form'),field=$('#app-prompt-field'),inputEl=$('#app-prompt-input'),optionsEl=$('#app-prompt-options'),submit=$('#app-prompt-submit');let selected=null,settled=false;$('#app-prompt-title').textContent=title;$('#app-prompt-message').textContent=message;$('#app-prompt-label').textContent=label;submit.textContent=confirmText;submit.classList.toggle('danger',danger);submit.classList.toggle('primary',!danger);field.classList.toggle('hidden',!input);optionsEl.classList.toggle('hidden',!options);optionsEl.replaceChildren();inputEl.value=value;if(options){for(const option of options){const button=document.createElement('button');button.type='button';button.className='app-prompt-option';button.textContent=option.label;button.onclick=()=>{selected=option.value;$$('.app-prompt-option',optionsEl).forEach(x=>x.classList.toggle('selected',x===button));submit.focus()};optionsEl.append(button)}}const finish=result=>{if(settled)return;settled=true;dialog.close();resolve(result)};form.onsubmit=e=>{e.preventDefault();finish(options?selected:(input?inputEl.value:true))};$('#app-prompt-cancel').onclick=()=>finish(null);$('#app-prompt-close').onclick=()=>finish(null);dialog.oncancel=e=>{e.preventDefault();finish(null)};dialog.showModal();setTimeout(()=>input?inputEl.select():(optionsEl.firstElementChild||submit).focus(),0)});const result=promptQueue.then(task,task);promptQueue=result.then(()=>undefined,()=>undefined);return result}
const themedConfirm=(message,{title='请确认',confirmText='确认',danger=false}={})=>appPrompt({title,message,confirmText,danger});
const themedInput=(message,value='',options={})=>appPrompt({title:options.title||'请输入',message,value,label:options.label||'输入内容',confirmText:options.confirmText||'确定',input:true});
const themedChoice=(message,options,title='请选择操作')=>appPrompt({title,message,options,confirmText:'继续'});

function esc(s=''){ return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function uid(){ return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`; }

function formatSize(n){if(n<1024)return `${n} B`;if(n<1048576)return `${(n/1024).toFixed(1)} KB`;return `${(n/1048576).toFixed(1)} MB`}

export { $, $$, api, esc, formatSize, themedChoice, themedConfirm, themedInput, toast, uid };
