import { $, $$, api, toast, themedConfirm } from './core.js';
import { state } from './state.js';

const terminalThemes={
  dark:{background:'#1d1325',foreground:'#f8f1f7',cursor:'#f08a62',selectionBackground:'#b75c7a66',black:'#30203a',red:'#ff7184',green:'#73d6a2',yellow:'#efc46b',blue:'#8da6ed',magenta:'#d99aef',cyan:'#79d0d1',white:'#f8f1f7'},
  light:{background:'#fffaf0',foreground:'#42372f',cursor:'#c96643',selectionBackground:'#dfa88166',black:'#42372f',red:'#c94f5f',green:'#4c8b69',yellow:'#a87826',blue:'#587cb5',magenta:'#8d6198',cyan:'#397f83',white:'#fffaf0'},
  fresh:{background:'#fbfbed',foreground:'#293426',cursor:'#65a653',selectionBackground:'#82b97055',black:'#293426',red:'#c85d63',green:'#4f9954',yellow:'#a7812c',blue:'#54809b',magenta:'#9a6b96',cyan:'#438b84',white:'#fffdf4'},
  ocean:{background:'#f4f9fa',foreground:'#26383d',cursor:'#438b9a',selectionBackground:'#67a8b455',black:'#26383d',red:'#c45d68',green:'#459172',yellow:'#a77e30',blue:'#3e789d',magenta:'#8d6d9b',cyan:'#368b91',white:'#f9fcfc'},
  midnight:{background:'#0c1522',foreground:'#edf5f7',cursor:'#63c7c6',selectionBackground:'#4e95ad66',black:'#172438',red:'#ff7885',green:'#6ed3a5',yellow:'#e8bd68',blue:'#76a9e8',magenta:'#bb8ddd',cyan:'#63c7c6',white:'#edf5f7'}
};
const themeModes={dark:'dark',light:'light',fresh:'light',ocean:'light',midnight:'dark'};
function currentTheme(){ return document.documentElement.dataset.theme; }
function applyTheme(theme, persist=true){
  if(!terminalThemes[theme])theme='dark';
  document.documentElement.dataset.theme=theme;
  document.documentElement.dataset.themeMode=themeModes[theme];
  $$('.theme-card').forEach(card=>{const selected=card.dataset.themeChoice===theme;card.classList.toggle('selected',selected);card.setAttribute('aria-pressed',String(selected))});
  state.tabs.forEach(t=>{if(t.term)t.term.options.theme=terminalThemeFor(theme)});
  if(state.editor.cm)state.editor.cm.setOption('theme',themeModes[theme]==='dark'?'material-darker':'default');
  if(persist){ localStorage.setItem('webssh-theme',theme); api('/api/settings/theme',{method:'PUT',body:JSON.stringify({value:theme})}).catch(()=>{}); }
}
async function restoreTheme(){
  try{const saved=await api('/api/settings/theme');if(terminalThemes[saved.value])applyTheme(saved.value,false)}catch{}
}

const TERMINAL_BACKGROUND_KEYS={image:'terminal_background',blur:'terminal_background_blur',mask:'terminal_background_mask'};
const TERMINAL_BACKGROUND_LIMIT=6*1024*1024;
function backgroundPercent(raw,fallback){const value=Number(raw);return raw==null||raw===''||!Number.isFinite(value)||value<0||value>100?fallback:Math.round(value)}
function terminalBackgroundBlurPx(percent){return `${Math.round(backgroundPercent(percent,30)*0.24*10)/10}px`}
function terminalThemeFor(theme){
  const base=terminalThemes[theme]||terminalThemes.dark;
  return state.terminalBackground.image?{...base,background:'rgba(0,0,0,0)'}:base;
}
function applyTerminalBackground(partial={}){
  const background=state.terminalBackground={...state.terminalBackground,...partial};
  const root=document.documentElement,active=!!background.image;
  $('#terminals').classList.toggle('has-background',active);
  root.style.setProperty('--terminal-bg-image',active?`url("${background.image}")`:'none');
  root.style.setProperty('--terminal-bg-blur',terminalBackgroundBlurPx(background.blur));
  root.style.setProperty('--terminal-bg-mask',String(backgroundPercent(background.mask,55)/100));
  state.tabs.forEach(t=>{if(t.term)t.term.options.theme=terminalThemeFor(currentTheme())});
  syncTerminalBackgroundControls();
}
function syncTerminalBackgroundControls(){
  const background=state.terminalBackground;
  $('#background-blur').value=background.blur;
  $('#background-mask').value=background.mask;
  $('#background-blur-value').textContent=`${background.blur}%`;
  $('#background-mask-value').textContent=`${background.mask}%`;
  $('#background-toggle').textContent=background.image?'移除背景':'设置背景';
  $('#background-preview').classList.toggle('has-image',!!background.image);
  $('#background-preview-empty').classList.toggle('hidden',!!background.image);
  $('#background-preview-text').classList.toggle('hidden',!background.image);
}
function saveTerminalBackgroundSetting(key,value){api(`/api/settings/${key}`,{method:'PUT',body:JSON.stringify({value})}).catch(()=>{})}
function readBackgroundImageFile(file){
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file),image=new Image();
    image.onload=()=>{
      try{
        const scale=Math.min(1,2560/Math.max(image.naturalWidth||1,image.naturalHeight||1));
        const canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round((image.naturalWidth||1)*scale));
        canvas.height=Math.max(1,Math.round((image.naturalHeight||1)*scale));
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const dataUrl=canvas.toDataURL('image/jpeg',0.86);
        if(dataUrl.length>TERMINAL_BACKGROUND_LIMIT)throw new Error('图片压缩后仍超过 6MB，请换一张更小的图片');
        URL.revokeObjectURL(url);resolve(dataUrl);
      }catch(err){URL.revokeObjectURL(url);reject(err)}
    };
    image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('无法读取所选图片'))};
    image.src=url;
  });
}
async function removeTerminalBackground(){
  if(!await themedConfirm('移除终端背景图片，恢复主题默认背景？',{title:'移除终端背景',confirmText:'移除'}))return;
  try{
    await api(`/api/settings/${TERMINAL_BACKGROUND_KEYS.image}`,{method:'PUT',body:JSON.stringify({value:''})});
    applyTerminalBackground({image:null});
    toast('已恢复默认背景');
  }catch(err){toast(err.message,true)}
}
$('#background-toggle').onclick=()=>state.terminalBackground.image?removeTerminalBackground():$('#background-input').click();
$('#background-input').onchange=async e=>{
  const file=e.target.files&&e.target.files[0];e.target.value='';
  if(!file)return;
  if(!file.type.startsWith('image/'))return toast('请选择图片文件',true);
  try{
    const image=await readBackgroundImageFile(file);
    await api(`/api/settings/${TERMINAL_BACKGROUND_KEYS.image}`,{method:'PUT',body:JSON.stringify({value:image})});
    applyTerminalBackground({image});
    toast('终端背景已更新');
  }catch(err){toast(err.message,true)}
};
$('#background-blur').oninput=e=>applyTerminalBackground({blur:Number(e.target.value)});
$('#background-blur').onchange=e=>saveTerminalBackgroundSetting(TERMINAL_BACKGROUND_KEYS.blur,Number(e.target.value));
$('#background-mask').oninput=e=>applyTerminalBackground({mask:Number(e.target.value)});
$('#background-mask').onchange=e=>saveTerminalBackgroundSetting(TERMINAL_BACKGROUND_KEYS.mask,Number(e.target.value));
async function restoreTerminalBackground(){
  try{
    const [image,blur,mask]=await Promise.all([api(`/api/settings/${TERMINAL_BACKGROUND_KEYS.image}`),api(`/api/settings/${TERMINAL_BACKGROUND_KEYS.blur}`),api(`/api/settings/${TERMINAL_BACKGROUND_KEYS.mask}`)]);
    applyTerminalBackground({image:image.value&&String(image.value).startsWith('data:image/')?image.value:null,blur:backgroundPercent(blur.value,30),mask:backgroundPercent(mask.value,55)});
  }catch{}
}

export { applyTheme, currentTheme, restoreTerminalBackground, restoreTheme, terminalThemeFor, themeModes };
