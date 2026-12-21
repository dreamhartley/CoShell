const sftpIconByExtension=Object.freeze({
  txt:'text',log:'text',rtf:'text',nfo:'text',
  conf:'config',cfg:'config',ini:'config',env:'config',properties:'config',editorconfig:'config',service:'config',desktop:'config',rc:'config',lock:'config',
  toml:'toml',
  json:'json',json5:'json',jsonl:'json',
  yaml:'yaml',yml:'yaml',
  xml:'xml',xsd:'xml',xsl:'xml',plist:'xml',
  md:'markdown',mdx:'markdown',markdown:'markdown',
  js:'javascript',mjs:'javascript',cjs:'javascript',jsx:'javascript',
  ts:'typescript',mts:'typescript',cts:'typescript',tsx:'typescript',
  py:'python',pyw:'python',pyi:'python',pyc:'python',
  sh:'shell',bash:'shell',zsh:'shell',fish:'shell',ksh:'shell',csh:'shell',tcsh:'shell',
  ps1:'powershell',psm1:'powershell',psd1:'powershell',
  html:'html',htm:'html',xhtml:'html',
  css:'css',scss:'css',sass:'css',less:'css',
  c:'c',h:'c',
  cc:'cpp',cpp:'cpp',cxx:'cpp',hpp:'cpp',hh:'cpp',hxx:'cpp',
  cs:'csharp',csproj:'csharp',
  java:'java',jar:'java',class:'java',war:'java',
  php:'php',phtml:'php',
  sql:'sql',
  db:'database',sqlite:'database',sqlite3:'database',mdb:'database',
  svg:'svg',
  png:'image',jpg:'image',jpeg:'image',gif:'image',bmp:'image',webp:'image',ico:'image',tif:'image',tiff:'image',avif:'image',heic:'image',
  mp3:'audio',wav:'audio',flac:'audio',aac:'audio',ogg:'audio',m4a:'audio',wma:'audio',opus:'audio',
  mp4:'video',mkv:'video',avi:'video',mov:'video',webm:'video',wmv:'video',flv:'video',m4v:'video',mpeg:'video',mpg:'video',
  zip:'archive','7z':'archive',rar:'archive',tar:'archive',gz:'archive',bz2:'archive',xz:'archive',tgz:'archive',tbz2:'archive',txz:'archive',zst:'archive',lz:'archive',
  pdf:'pdf',
  doc:'word',docx:'word',docm:'word',dotx:'word',odt:'word',
  xls:'excel',xlsx:'excel',xlsm:'excel',xlsb:'excel',ods:'excel',csv:'excel',tsv:'excel',
  ppt:'powerpoint',pptx:'powerpoint',pptm:'powerpoint',odp:'powerpoint',
  exe:'binary',dll:'binary',so:'binary',dylib:'binary',bin:'binary',appimage:'binary',msi:'binary',deb:'binary',rpm:'binary',apk:'binary',iso:'binary',img:'binary',wasm:'binary',
  pem:'cert',crt:'cert',cer:'cert',cert:'cert',key:'cert',pub:'cert',pfx:'cert',p12:'cert',jks:'cert'
});
const sftpNamedIcons=Object.freeze({
  dockerfile:'docker','docker-compose.yml':'docker','docker-compose.yaml':'docker','compose.yml':'docker','compose.yaml':'docker',
  makefile:'config','cmakelists.txt':'config',hosts:'config',fstab:'config',crontab:'config',
  license:'text',copying:'text',readme:'text',
  authorized_keys:'cert',known_hosts:'cert'
});
function sftpFileIcon(name,isDir){
  if(isDir)return 'default-folder';
  const lower=String(name||'').toLowerCase();
  if(sftpNamedIcons[lower])return sftpNamedIcons[lower];
  if(lower.startsWith('dockerfile.'))return 'docker';
  if(/^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/.test(lower))return 'cert';
  if(/^\.(?:bashrc|zshrc|profile|bash_profile|zprofile|fishrc)$/.test(lower))return 'shell';
  if(/^\.(?:gitignore|gitattributes|gitmodules|npmrc|yarnrc|prettierrc|eslintrc|htaccess)$/.test(lower))return 'config';
  const dot=lower.lastIndexOf('.'),extension=dot>=0?lower.slice(dot+1):'';
  return sftpIconByExtension[extension]||'default-file';
}
function sftpFileIconPath(item){return `/static/icons/files/${sftpFileIcon(item.name,item.is_dir)}.svg`}

function joinRemote(a,b){return `${a.replace(/\/$/,'')}/${b}`}

export { joinRemote, sftpFileIconPath };
