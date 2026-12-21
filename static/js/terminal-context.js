function redactTerminalContext(value=''){
  let count=0,text=String(value);const replace=(pattern,replacer)=>{text=text.replace(pattern,(...args)=>{count++;return typeof replacer==='function'?replacer(...args):replacer})};
  replace(/-----BEGIN [^-]*(?:PRIVATE KEY|OPENSSH PRIVATE KEY)-----[\s\S]*?-----END [^-]*(?:PRIVATE KEY|OPENSSH PRIVATE KEY)-----/gi,'[已隐藏私钥]');
  replace(/\b(authorization\s*:\s*(?:bearer|basic)\s+)[^\s]+/gi,(_,prefix)=>`${prefix}[已隐藏]`);
  replace(/\b((?:api[_-]?key|access[_-]?token|secret|password|passwd|pwd)\s*[=:]\s*)[^\s'";]+/gi,(_,prefix)=>`${prefix}[已隐藏]`);
  return {text,count}
}
function terminalBufferText(tab,start,end){const buffer=tab.term.buffer.active;let text='',lines=0;for(let index=Math.max(0,start);index<Math.min(end,buffer.length);index++){const line=buffer.getLine(index);if(!line)continue;const value=line.translateToString(true);if(text&&!line.isWrapped){text+='\n';lines++}text+=value}return {text:text.trimEnd(),lines:Math.max(lines,text?1:0)}}
function recentTerminalContext(tab,command=''){
  const selected=tab.term.hasSelection?.()?tab.term.getSelection().trim():'';let raw,source;
  if(selected){raw={text:selected,lines:selected.split(/\r?\n/).length};source='selection'}else{const buffer=tab.term.buffer.active,end=Math.min(buffer.length,buffer.baseY+buffer.cursorY+1),start=tab.lastCommandStart===null?Math.max(0,end-120):Math.max(tab.lastCommandStart,end-120);raw=terminalBufferText(tab,start,end);source=tab.lastCommandStart===null?'recent':'last_command'}
  let text=raw.text;if(command&&text.endsWith(command))text=text.slice(0,-command.length).trimEnd();text=text.slice(-20000);const redacted=redactTerminalContext(text);return {text:redacted.text,lineCount:redacted.text?redacted.text.split('\n').length:0,source,redactions:redacted.count}
}

export { recentTerminalContext };
