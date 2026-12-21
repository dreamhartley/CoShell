from pathlib import Path
import re

import quickjs


JS_ROOT = Path("static/js")
ENTRY = Path("static/app.js")
IMPORT = re.compile(r"""^import (?:\{([^}]+)\} from )?['"]([^'"]+)['"];?""", re.M)
EXPORT = re.compile(r"^export \{([^}]+)\};?", re.M)


def js_source(*names):
    paths = [ENTRY if name == "app" else JS_ROOT / f"{name}.js" for name in names]
    return "\n".join(path.read_text(encoding="utf-8") for path in paths or [ENTRY, *sorted(JS_ROOT.glob("*.js"))])


def test_app_javascript_parses():
    """Check the module graph without running browser-dependent event handlers."""
    sources = {path: path.read_text(encoding="utf-8") for path in [ENTRY, *JS_ROOT.glob("*.js")]}
    visited = set()

    def visit(path, parents):
        assert path not in parents, f"Circular import: {parents} -> {path}"
        if path in visited:
            return
        source = sources[path]
        for names, relative in IMPORT.findall(source):
            target = path.parent / relative
            assert target in sources, f"{path} imports missing {target}"
            visit(target, [*parents, path])
            if names:
                exports = EXPORT.search(sources[target])
                assert exports, f"{target} has no exports"
                assert set(map(str.strip, names.split(","))) <= set(map(str.strip, exports[1].split(",")))
        # QuickJS has no filesystem loader. Compile each module with stub imports.
        body = IMPORT.sub(lambda m: "const {" + m[1] + "} = {};" if m[1] else "", source)
        quickjs.Context().eval(f"new Function({EXPORT.sub('', body)!r})")
        visited.add(path)

    visit(ENTRY, [])
    assert visited == sources.keys()


def test_welcome_greeting_uses_local_time_periods_and_all_configured_copy():
    html = Path("static/index.html").read_text(encoding="utf-8")
    source = js_source("app")

    assert 'id="welcome-greeting"' in html
    assert "从主机库选择一台服务器，和 Agent 一起开始工作" not in html
    greetings_source = source[source.index("const WELCOME_GREETINGS="):source.index("function updateWelcomeGreeting")]
    expected = [
        "早呀~我已经在线，准备好陪你建立今天的第一条连接。",
        "早上好。咖啡可以慢慢来，终端这边我帮你守着。",
        "中午好。忙了一上午，记得给自己和服务器都喘口气。我在。",
        "中午好～远程的世界还在转，这里可以安静一点。想连哪边？",
        "嗨，下午好。还有主机要处理的话，我陪你；想歇一会儿也行。",
        "下午好。午后容易犯困，终端这边我帮你盯着。需要连机还是排查？",
        "嗨，傍晚好。想把今天的活儿收个尾，还是先歇会儿再说？",
        "傍晚了。忙了一天，终于能喘口气了吧？我在。",
        "嗨，晚上好。不着急下线的话，我陪你多待会儿。",
        "晚上好。夜色下来了，终端的光刚好。今天想要做什么？",
        "夜深了。终端可以继续连着，人不用，有情况我盯着。",
        "凌晨了。如果你还醒着，那我就陪你一起加班一会儿。",
    ]
    for greeting in expected:
        assert greeting in source

    context = quickjs.Context()
    values = context.eval(
        greetings_source
        + "JSON.stringify([4,5,10,11,13,14,17,18,19,20,23,0].map(hour=>"
        + "WELCOME_GREETINGS.filter(item=>hour>=item.start).slice(-1)[0]?.start??0))"
    )
    assert values == "[0,5,5,11,11,14,14,18,18,20,20,0]"


def test_theme_picker_exposes_all_themes_and_removes_quick_toggle():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("theme")
    css = Path("static/app.css").read_text(encoding="utf-8")

    themes = ("dark", "light", "fresh", "ocean", "midnight")
    assert 'id="theme-btn"' not in html
    assert 'data-settings-panel="theme"' in html
    for theme in themes:
        assert f'data-theme-choice="{theme}"' in html
        assert f"{theme}:{{background:" in javascript
    for theme in themes[1:]:
        assert f':root[data-theme="{theme}"]' in css


def test_theme_panel_customizes_terminal_background_with_theme_mask():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("theme", "terminal", "app")
    css = Path("static/app.css").read_text(encoding="utf-8")

    theme_panel = html[html.index('id="settings-theme"'):html.index('id="settings-backup"')]
    for element in (
        'id="background-toggle"',
        'id="background-input"',
        'id="background-preview"',
        'id="background-preview-empty"',
        'id="background-preview-text"',
        'id="background-blur"',
        'id="background-mask"',
        'id="background-blur-value"',
        'id="background-mask-value"',
    ):
        assert element in theme_panel
    assert 'class="background-preview-text hidden"' in theme_panel
    assert 'ssh web@10.0.0.8' in theme_panel
    assert '✓ 已连接 · 负载 0.42' in theme_panel
    assert 'accept="image/*"' in theme_panel
    assert 'type="range" min="0" max="100"' in theme_panel
    # 单一切换按钮：无背景时上传，有背景时移除
    assert 'id="background-upload"' not in html
    assert 'id="background-remove"' not in html
    assert ">蒙版强度<" in theme_panel
    assert "蒙版浓度" not in html
    assert "图片仅铺满终端区域" not in html
    assert 'aria-label="主题蒙版强度"' in theme_panel

    assert "allowTransparency:true" in javascript
    assert "theme:terminalThemeFor(currentTheme())" in javascript
    assert "t.term.options.theme=terminalThemeFor(theme)" in javascript
    assert "terminal_background_blur" in javascript
    assert "terminal_background_mask" in javascript
    assert "restoreTerminalBackground()" in javascript
    assert "readBackgroundImageFile(file)" in javascript
    assert "toDataURL('image/jpeg',0.86)" in javascript
    assert "classList.toggle('has-background',active)" in javascript
    assert "await Promise.all([restoreTheme(), restoreTerminalBackground()])" in javascript
    assert "$('#background-toggle').textContent=background.image?'移除背景':'设置背景'" in javascript
    assert "state.terminalBackground.image?removeTerminalBackground():$('#background-input').click()" in javascript
    assert "$('#background-preview-text').classList.toggle('hidden',!background.image)" in javascript

    assert ".terminals.has-background::before,.terminals.has-background::after{display:block}" in css
    assert "filter:blur(var(--terminal-bg-blur,0px))" in css
    assert ".terminals::after{inset:0;background:var(--terminal);opacity:var(--terminal-bg-mask,.55)}" in css
    assert ".terminals.has-background .terminal-host,.terminals.has-background .welcome{z-index:1}" in css
    assert ".background-editor{display:flex;align-items:center" in css
    assert ".background-preview{position:relative;display:grid;width:157px;height:118px;flex:none" in css
    # 覆盖 .dialog-form label 的竖排样式，保证滑块行横向排列并与预览框居中对齐
    assert ".background-editor .background-slider{display:grid;grid-template-columns:56px minmax(0,1fr) 40px" in css
    assert ".background-editor .background-slider input{width:100%;height:17px;padding:0;border:0;background:transparent" in css
    assert ".background-editor .background-sliders{display:flex;min-width:0;flex:1;flex-direction:column" in css
    assert ".background-preview-text{position:absolute;z-index:1;top:7px;left:8px" in css
    assert 'font:9.5px/1.45 ui-monospace' in css
    assert ".background-preview-text .cmd em{font-style:normal;color:var(--accent)}" in css


def test_terminal_background_helpers_clamp_and_map_slider_values():
    source = js_source("theme")
    helpers = source[source.index("function backgroundPercent"):source.index("function applyTerminalBackground")]
    context = quickjs.Context()
    result = context.eval(
        "const state={terminalBackground:{image:null}};"
        "const terminalThemes={ocean:{background:'#f4f9fa'},dark:{background:'#1d1325'}};"
        + helpers
        + """
        JSON.stringify({
          percents:[backgroundPercent(null,30),backgroundPercent('',55),backgroundPercent('42',30),
                    backgroundPercent(120,30),backgroundPercent(-3,30),backgroundPercent('abc',55)],
          blur:[terminalBackgroundBlurPx(0),terminalBackgroundBlurPx(50),terminalBackgroundBlurPx(100),terminalBackgroundBlurPx(null)],
          themeTransparent:(state.terminalBackground.image='data:image/jpeg;base64,x',terminalThemeFor('ocean').background),
          themeSolid:(state.terminalBackground.image=null,terminalThemeFor('dark').background)
        })
        """
    )
    assert result == (
        '{"percents":[30,55,42,30,30,55],'
        '"blur":["0px","12px","24px","7.2px"],'
        '"themeTransparent":"rgba(0,0,0,0)",'
        '"themeSolid":"#1d1325"}'
    )


def test_settings_vault_merges_lock_unlock_into_summary_button():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("settings")
    css = Path("static/app.css").read_text(encoding="utf-8")

    summary_line = next(line for line in html.splitlines() if 'id="settings-vault-status"' in line)
    assert 'id="settings-vault-toggle"' in summary_line
    assert "settings-vault-lock" not in html
    assert "settings-vault-unlock" not in html
    assert "settings-vault-indicator" not in html
    assert "toggle.textContent=unlocked?'锁定':initialized?'解锁':'初始化'" in javascript
    assert "toggle.classList.toggle('unlocked',unlocked)" in javascript
    assert "if(!state.vault?.vault_unlocked)return openVault()" in javascript
    assert '.settings-vault-toggle.unlocked::after{mask-image:url("/static/icons/vault-unlocked.svg")' in css
    assert 'mask:url("/static/icons/vault-locked.svg")' in css
    assert Path("static/icons/vault-locked.svg").is_file()
    assert Path("static/icons/vault-unlocked.svg").is_file()


def test_settings_exposes_backup_and_restore_controls():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("settings")

    assert 'data-settings-panel="backup"' in html
    assert 'id="backup-download"' in html
    assert 'id="backup-restore"' in html
    assert "'/api/backup'" in javascript
    assert "'/api/restore'" in javascript
    assert "themedConfirm('还原会整体替换" in javascript


def test_settings_exposes_release_update_and_thanks_page():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("updates", "app")
    css = Path("static/app.css").read_text(encoding="utf-8")

    assert 'data-settings-panel="update"' in html
    assert 'id="settings-update"' in html
    assert 'src="/assets/app-icon.png"' in html
    assert 'id="update-current-version">0.4.0' in html
    assert "https://github.com/dreamhartley/CoShell" in html
    assert "感谢你使用 CoShell。如果你喜欢这个项目，欢迎前往 GitHub 点一个" in html
    assert '<span class="update-star-inline">Star ⭐</span>' in html
    assert ".update-star-inline{white-space:nowrap}" in css
    assert "自动安装仅支持 Windows 发行版" not in html
    assert html.count('>GitHub 仓库</a>') == 1
    assert ">去点 Star</a>" not in html
    assert 'id="update-check"' in html
    assert 'id="update-install"' in html
    assert 'id="update-status-detail"' not in html
    assert "update-status-detail" not in javascript
    assert "check_for_updates" in javascript
    assert "download_and_install_update" in javascript
    assert "if (state.appInfo?.packaged) checkForUpdates(false)" in javascript
    assert ".update-app-icon{display:block;width:132px;height:132px;margin:0 auto" in css


def test_settings_can_generate_and_optionally_import_ssh_key_pair():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("settings")

    assert 'id="ssh-key-generate-toggle"' in html
    assert 'id="ssh-key-generate-form"' in html
    assert 'name="name" maxlength="100" placeholder="留空自动生成"' in html
    assert 'name="file_name" maxlength="100"' in html
    assert 'name="auto_import" type="checkbox" checked' in html
    assert 'value="ed25519"' in html and 'value="rsa"' in html
    assert "'/api/ssh-keys/generate'" in javascript


def test_ssh_key_list_uses_icon_edit_and_delete_buttons():
    javascript = js_source("settings")
    css = Path("static/app.css").read_text(encoding="utf-8")

    assert '<button class="ssh-key-edit" title="编辑密钥" aria-label="编辑密钥"></button>' in javascript
    assert '<button class="ssh-key-delete" title="删除密钥" aria-label="删除密钥"></button>' in javascript
    assert "$('.ssh-key-edit',row).onclick" in javascript
    assert "$('.ssh-key-delete',row).onclick" in javascript
    assert '<button class="edit">' not in javascript
    assert '.ssh-key-edit::before{mask:url("/static/icons/edit.svg")' in css
    assert '.ssh-key-delete::before{mask:url("/static/icons/trash.svg")' in css
    assert Path("static/icons/edit.svg").is_file()


def test_frontend_uses_themed_prompts_instead_of_browser_dialogs():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source()

    assert 'id="app-prompt-dialog"' in html
    assert "themedConfirm" in javascript
    assert "themedInput" in javascript
    assert not re.search(r"\b(?:alert|confirm|prompt)\s*\(", javascript)
    assert "beforeunload" not in javascript


def test_browser_autofill_is_disabled_for_forms_and_credentials():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("forms")

    forms = re.findall(r"<form\b[^>]*>", html)
    assert forms
    assert all('autocomplete="off"' in form for form in forms)
    assert 'name="username" required autocomplete="off"' in html
    assert 'name="password" type="password" minlength="8" required autocomplete="new-password"' in html
    assert html.count('name="passphrase" type="password" autocomplete="new-password"') == 3
    assert "input.autocomplete=type==='password'?'new-password':'off'" in javascript


def test_server_deletion_offers_workspace_cleanup():
    javascript = js_source("hosts")

    assert "对应 workspace 中的所有文件" in javascript
    assert "delete_workspace=${deleteWorkspace}" in javascript


def test_server_editor_switches_authentication_fields():
    source = js_source("hosts")
    source = source[source.index("function updateServerEditorAuthFields"):]

    assert "form.elements.auth_type.addEventListener('change'" in source
    assert "form.elements.ssh_key_id.addEventListener('change'" in source
    assert "input.closest('label').classList.toggle('hidden',!visible)" in source
    assert "input.disabled=!visible" in source
    assert "ssh_key_id:usesKey&&d.ssh_key_id?Number(d.ssh_key_id):null" in source

    context = quickjs.Context()
    result = context.eval(
        """
        const fields={};
        for(const name of ['password','ssh_key_id','private_key','passphrase']){
          fields[name]={
            value:'',
            disabled:false,
            hidden:false,
            closest(){return {classList:{toggle(_name,value){fields[name].hidden=value}}}}
          };
        }
        fields.auth_type={value:'private_key'};
        const form={elements:fields};
        """
        + source.split("function editServer", 1)[0]
        + """
        updateServerEditorAuthFields(form);
        const keyState=Object.fromEntries(
          ['password','ssh_key_id','private_key','passphrase'].map(name=>[
            name,{hidden:fields[name].hidden,disabled:fields[name].disabled}
          ])
        );
        fields.auth_type.value='password';
        updateServerEditorAuthFields(form);
        const passwordState=Object.fromEntries(
          ['password','ssh_key_id','private_key','passphrase'].map(name=>[
            name,{hidden:fields[name].hidden,disabled:fields[name].disabled}
          ])
        );
        JSON.stringify({keyState,passwordState});
        """
    )
    assert result == (
        '{"keyState":{"password":{"hidden":true,"disabled":true},'
        '"ssh_key_id":{"hidden":false,"disabled":false},'
        '"private_key":{"hidden":false,"disabled":false},'
        '"passphrase":{"hidden":false,"disabled":false}},'
        '"passwordState":{"password":{"hidden":false,"disabled":false},'
        '"ssh_key_id":{"hidden":true,"disabled":true},'
        '"private_key":{"hidden":true,"disabled":true},'
        '"passphrase":{"hidden":true,"disabled":true}}}'
    )


def test_terminal_has_custom_context_menu_actions():
    javascript = js_source("terminal")

    assert "showTerminalMenu(event,tab)" in javascript
    for label in ("复制", "粘贴", "Agent 命令", "全选终端内容", "清空终端显示", "断开连接", "重新连接"):
        assert f"label:'{label}'" in javascript
    assert "sendTerminalInput(tab,'/agent ')" in javascript


def test_sftp_is_the_default_sidebar_panel():
    html = Path("static/index.html").read_text(encoding="utf-8")

    assert 'class="side-tab active" data-panel="sftp"' in html
    assert 'id="panel-sftp" class="side-panel active"' in html
    assert 'class="side-tab side-tab-agent active"' not in html
    assert 'id="panel-agent" class="side-panel agent-panel active"' not in html


def test_sftp_uses_vscode_file_type_icons():
    javascript = js_source("file-paths", "sftp")
    css = Path("static/app.css").read_text(encoding="utf-8")
    icon_dir = Path("static/icons/files")
    icon_source = js_source("file-paths").split("export {")[0]

    cases = quickjs.Context().eval(
        icon_source
        + """
        JSON.stringify([
          ['folder',true],['README.md',false],['Dockerfile',false],
          ['docker-compose.yaml',false],['SCRIPT.PS1',false],['.env',false],
          ['.gitignore',false],['server.cpp',false],['data.sqlite3',false],
          ['photo.JPEG',false],['music.flac',false],['movie.mp4',false],
          ['backup.tar.gz',false],['document.pdf',false],['report.xlsx',false],
          ['slides.pptx',false],['id_ed25519',false],['unknown.xyz',false]
        ].map(([name,isDir])=>sftpFileIcon(name,isDir)))
        """
    )
    assert cases == (
        '["default-folder","markdown","docker","docker","powershell","config",'
        '"config","cpp","database","image","audio","video","archive","pdf",'
        '"excel","powerpoint","cert","default-file"]'
    )
    assert '<img class="file-icon" src="${sftpFileIconPath(item)}"' in javascript
    assert "📁" not in javascript
    assert "📄" not in javascript
    assert ".file-icon{display:block;width:24px;height:24px" in css

    expected_icons = {
        "archive", "audio", "binary", "c", "cert", "config", "cpp", "csharp",
        "css", "database", "default-file", "default-folder", "docker", "excel",
        "html", "image", "java", "javascript", "json", "markdown", "pdf", "php",
        "powerpoint", "powershell", "python", "shell", "sql", "svg", "text",
        "toml", "typescript", "video", "word", "xml", "yaml",
    }
    assert {path.stem for path in icon_dir.glob("*.svg")} == expected_icons
    for path in icon_dir.glob("*.svg"):
        source = path.read_text(encoding="utf-8").lower()
        assert "<svg" in source
        assert "<script" not in source
        assert "javascript:" not in source
        assert "<foreignobject" not in source

    sources = (icon_dir / "SOURCES.md").read_text(encoding="utf-8")
    license_text = (icon_dir / "LICENSE.txt").read_text(encoding="utf-8")
    assert "https://www.svgrepo.com/collection/vscode-icons/" in sources
    assert "https://github.com/vscode-icons/vscode-icons" in sources
    assert "Copyright (c) 2016 Roberto Huertas" in license_text


def test_terminal_clipboard_prefers_native_desktop_bridge():
    javascript = js_source("menus", "terminal")

    clipboard_source = js_source("menus")
    terminal_source = javascript[
        javascript.index("function newTerminal"):
        javascript.index("function activateTab")
    ]
    assert "window.pywebview?.api" in clipboard_source
    assert "desktop.read_clipboard()" in clipboard_source
    assert "desktop.write_clipboard(value)" in clipboard_source
    assert "navigator.clipboard.readText()" in clipboard_source
    assert "navigator.clipboard.writeText(value)" in clipboard_source
    assert "term.attachCustomKeyEventHandler" in terminal_source
    assert "key==='c'&&term.hasSelection()" in terminal_source
    assert "key==='v'" in terminal_source
    assert "term.paste(text)" in terminal_source
    assert javascript.count("navigator.clipboard") == 2


def test_connected_host_count_is_synced_to_desktop_close_guard():
    javascript = js_source("terminal")
    update_count = javascript.split("function updateCount()", 1)[1].split("\n", 1)[0]

    assert "t.status==='connected'" in update_count
    assert "desktop.set_active_connections(n)" in update_count


def test_shortcuts_use_compact_rows_context_menu_and_code_editor():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("shortcuts", "forms", "menus", "core")
    css = Path("static/app.css").read_text(encoding="utf-8")

    shortcut_source = js_source("shortcuts")
    assert "group_name" not in shortcut_source
    assert "shortcut-row" in shortcut_source
    assert "shortcut-menu-button" in shortcut_source
    assert "row.oncontextmenu" in shortcut_source
    assert "row.ondblclick" in shortcut_source
    for label in ("编辑", "删除", "填入", "执行"):
        assert f"label:'{label}'" in shortcut_source
    assert 'id="shortcut-add"' in html
    assert 'title="新建快捷指令"' in html
    assert 'aria-label="新建快捷指令"' in html
    assert "maxlength:30" in shortcut_source
    assert "menu.textContent='⋮'" in shortcut_source
    assert "'code'" in shortcut_source
    assert "lineNumbers:true" in javascript
    assert "Enter:shortcutEditorNewline" in javascript
    assert "function shortcutEditorNewline" in javascript
    assert "opensBlock" in javascript
    assert "keepShortcutBlankClickInView(cm)" in javascript
    assert "function showCodeMirrorMenu" in javascript
    assert "showCodeMirrorMenu(event,cm)" in javascript
    assert "cm.getSelection()" in javascript
    assert "cm.replaceSelection('')" in javascript
    assert "const dialogs=$$('dialog[open]')" in javascript
    assert ".shortcut-row" in css
    assert ".shortcut-code-field .CodeMirror" in css


def test_shortcut_editor_blank_click_uses_visible_column_instead_of_long_line_end():
    javascript = js_source("forms")
    handler_source = javascript[
        javascript.index("function keepShortcutBlankClickInView"):
        javascript.index("function openEditor")
    ]
    context = quickjs.Context()
    result = context.eval(
        """
        let handler;
        const calls=[];
        const editor={
          on(_name,value){handler=value},
          coordsChar(coords){
            calls.push(['coords',coords.left,coords.top]);
            return calls.length===1
              ? {line:0,ch:240,outside:1}
              : {line:0,ch:18};
          },
          lastLine(){return 0},
          charCoords(){return {top:10,bottom:30}},
          focus(){calls.push(['focus'])},
          setCursor(pos){calls.push(['cursor',pos.line,pos.ch])},
          extendSelection(pos){calls.push(['extend',pos.line,pos.ch])}
        };
        const event={
          button:0,clientX:150,clientY:200,
          preventDefault(){calls.push(['prevent'])}
        };
        """
        + handler_source
        + """
        keepShortcutBlankClickInView(editor);
        handler(editor,event);
        JSON.stringify(calls);
        """
    )
    assert result == (
        '[["coords",150,200],["prevent"],["coords",150,20],'
        '["focus"],["cursor",0,18]]'
    )


def test_host_library_replaces_sidebar_server_panel_and_supports_card_actions():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("hosts")
    css = Path("static/app.css").read_text(encoding="utf-8")

    assert 'data-panel="servers"' not in html
    assert 'id="panel-servers"' not in html
    assert 'id="host-manager"' in html
    assert 'id="host-manager-search"' in html
    assert 'id="host-library-button"' in html
    assert 'title="打开主机库"' in html
    assert html.index('id="host-library-button"') < html.index('id="terminal-tabs"')
    assert "$('#host-library-button').onclick=showHostManager" in javascript
    assert "card.ondblclick=()=>connectSavedServer(server)" in javascript
    assert "card.oncontextmenu=event=>showHostMenu(event,server)" in javascript
    assert "{label:'编辑',run:()=>editServer(server)}" in javascript
    assert "{label:'删除',run:()=>deleteServer(server)}" in javascript
    assert "saveOnly:true" in javascript
    empty_state = javascript.split("root.innerHTML=query?", 1)[1].split(";", 1)[0]
    assert '<strong>点击右上新建主机</strong></div>' in empty_state
    assert 'class="host-manager-empty-icon"' in empty_state
    assert '<strong>没有匹配的主机</strong></div>' in empty_state
    assert "换一个名称、地址或用户名试试" not in empty_state
    assert "新建一台主机" not in empty_state
    assert '<button class="primary" type="button">新建主机</button>' not in empty_state
    assert 'mask:url("/static/icons/empty-mailbox.svg")' in css
    assert 'mask:url("/static/icons/zoom-glass.svg")' in css
    assert Path("static/icons/empty-mailbox.svg").is_file()
    assert Path("static/icons/zoom-glass.svg").is_file()
    assert "server.os_type" in javascript
    assert '/static/icons/os/${type}.svg' in javascript
    for system in ("default", "ubuntu", "debian", "fedora", "centos", "rocky", "alpine", "arch"):
        assert f"{system}:{{label:" in javascript
        assert f".host-icon-{system}" in css
    icon_dir = Path("static/icons/os")
    for system in ("ubuntu", "debian", "fedora", "centos", "rocky", "alpine", "arch", "windows"):
        icon = icon_dir / f"{system}.svg"
        assert icon.is_file() and "<svg" in icon.read_text(encoding="utf-8")
    assert "www.debian.org/logos/openlogo-nd.svg" in (icon_dir / "SOURCES.md").read_text(encoding="utf-8")
    assert ".host-manager-list" in css
    assert ".host-icon" in css


def test_changed_host_key_dialog_allows_explicit_retrust():
    javascript = js_source("terminal")

    assert "信任新指纹并连接" in javascript
    assert "请先通过可信渠道核对新指纹" in javascript
    assert "$('#host-key-accept').classList.remove('hidden')" in javascript
    assert "为保护连接，本次无法继续" not in javascript


def test_local_terminal_prompt_is_single_and_pinned_to_bottom():
    javascript = js_source("terminal")

    assert "if(tab.localPromptShown)return" in javascript
    assert "writeAtTerminalBottom" in javascript
    assert "function terminalAppendRows(term)" in javascript
    assert "buffer.getLine(row)?.translateToString(true)" in javascript
    assert "contentRow-cursorRow+1" in javascript
    assert "'\\r\\n'.repeat(rows)" in javascript
    assert "tab.term.scrollToBottom()" in javascript
    assert "\\x1b[2K\\r${data}" in javascript
    assert "m.type==='output'&&!tab.localPromptShown" in javascript


def test_terminal_size_is_forced_to_remote_after_connection():
    javascript = js_source("terminal")

    assert "function syncTerminalSize(tab" in javascript
    assert "tab.fit.fit();syncTerminalSize(tab)" in javascript
    resize_source = javascript[javascript.index("function syncTerminalSize"):javascript.index("function scheduleTerminalFit")]
    context = quickjs.Context()
    synced = context.eval(
        "const WebSocket={OPEN:1};const state={activeId:'active'};const sent=[];"
        + resize_source
        + "const tab={id:'active',status:'connected',host:{classList:{contains(){return true}},getBoundingClientRect(){return {width:1200,height:800}}},fit:{fit(){}},term:{cols:132,rows:48,refresh(){}},ws:{readyState:1,send(message){sent.push(JSON.parse(message))}}};"
        + "fitTerminal(tab);JSON.stringify(sent)"
    )
    assert synced == '[{"type":"resize","cols":132,"rows":48}]'
    connected_handler = javascript.split("if(m.type==='connected')", 1)[1].split("else if", 1)[0]
    assert "tab.status='connected'" in connected_handler
    assert "fitTerminal(tab)" in connected_handler


def test_agent_sidebar_has_streaming_chat_and_keeps_answers_out_of_terminal():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("agent-view", "agent-chat", "state", "commands", "attachments")
    css = Path("static/app.css").read_text(encoding="utf-8")

    assert 'data-panel="agent"' in html
    assert 'class="side-tab side-tab-agent active"' not in html
    assert 'class="side-tab active" data-panel="sftp"' in html
    assert 'class="side-tab-agent-icon"' in html
    assert '<button class="side-tab" data-panel="agent">Agent</button>' not in html
    assert ".side-tab-agent{display:grid;width:36px" in css
    assert 'mask:url("/static/icons/ai-hub.svg")' in css
    assert ".side-tab-agent:hover{color:var(--accent)}" in css
    assert Path("static/icons/ai-hub.svg").is_file()
    assert 'id="agent-chat-form"' in html
    assert 'id="panel-agent" class="side-panel agent-panel active"' not in html
    assert 'id="panel-sftp" class="side-panel active"' in html
    assert 'id="agent-new-chat"' in html
    assert 'id="agent-chat-stop"' not in html
    assert 'id="agent-open-settings"' not in html
    assert 'id="agent-attach-terminal"' in html
    assert 'id="agent-terminal-context-tag" class="agent-terminal-context-tag hidden"' in html
    assert 'id="agent-terminal-context-remove"' in html
    assert 'id="agent-permission-mode"' in html
    assert 'id="agent-chat-hint"' not in html
    assert 'id="agent-approval-popover"' in html
    assert html.index('id="agent-approval-popover"') < html.index('id="agent-chat-form"')
    assert 'id="agent-approval-yes"' in html
    assert 'id="agent-approval-no"' in html
    assert 'id="agent-permission-confirm"' in html
    assert 'id="agent-permission-confirm-yes"' in html
    assert 'id="agent-permission-confirm-no"' in html
    assert "启用Agent完全访问模式" in html
    assert 'title="附加终端内容到上下文"' in html
    assert "已插入终端内容 ${pendingContext.lineCount}行" in javascript
    assert "tab.agentPendingContext=null;renderAgentChat();$('#agent-chat-input').focus()" in javascript
    assert ".agent-input-shell.has-terminal-context textarea{padding-top:13px;text-indent:" in css
    assert ".agent-input-shell{overflow:hidden;padding-bottom:48px}" in css
    assert ".agent-composer textarea{width:calc(100% - 8px);height:88px;min-height:88px;padding:13px 14px 10px;overflow-y:auto" in css
    assert ".agent-composer textarea::-webkit-scrollbar-track{margin:9px 0" in css
    assert ".agent-composer textarea::-webkit-scrollbar-thumb{min-height:28px;border:3px solid transparent" in css
    assert ".agent-composer textarea::-webkit-scrollbar-button{display:none" in css
    assert "tag.offsetWidth+7" in javascript
    assert ".agent-terminal-context-tag{" in css
    assert 'placeholder="Enter 发送，Shift+Enter 换行"' in html
    assert "e.key==='Enter'&&!e.shiftKey" in javascript
    assert "const AGENT_WELCOME_PROMPTS=[" in javascript
    assert "'查询 GitHub 仓库文档并在服务器上部署'" in javascript
    assert javascript.split("const AGENT_WELCOME_PROMPTS=[", 1)[1].split("];", 1)[0].count("',") == 10
    assert "startAgentWelcomeTypewriter()" in javascript
    assert ".agent-welcome-prompt::after" in css
    composer = html.split('id="agent-chat-form"', 1)[1].split("</form>", 1)[0]
    assert 'id="agent-attach-terminal"' in composer
    assert composer.index('id="agent-attach-terminal"') < composer.index('id="agent-chat-send"')
    assert "'/api/agent/chat/stream'" in javascript
    assert "event.type==='command_output'" in javascript
    assert "event.type==='answer'" in javascript
    assert "event.type==='answer')tab.term" not in javascript
    assert "event.type==='answer_delta'" in javascript
    assert "process.currentText.text+=event.delta" in javascript
    assert "function settleAgentRetry" in javascript
    assert "event.activity==='retry'" in javascript
    assert "process.retryItem={type:'retry',status:'running',count,text:`正在重试（${count}）`}" in javascript
    assert "重试失败（共 ${item.count} 次）" in javascript
    assert "重试成功（共 ${item.count} 次）" in javascript
    assert "settleAgentRetry(process,status);if(tab.agentProcessTimer)" in javascript
    assert ".agent-command.running,.agent-retry.running{" in css
    assert "renderAgentChatMarkdown(entry.text)" in javascript
    assert ".agent-message.user{width:auto;max-width:85%;align-self:flex-end;padding:9px 12px" in css
    assert ".agent-message.assistant{align-self:stretch;padding:4px 2px;background:transparent" in css
    assert ".agent-message.assistant{align-self:flex-start;background:var(--panel2)}" not in css
    assert "tab.agentActivity.output=" in javascript
    assert "tab.agentAbortController.signal" in javascript
    assert "send.textContent=busy?'■':'↑'" in javascript
    assert "if(tab.agentBusy){tab.agentAbortController?.abort();return}" in javascript
    assert "agent-open-settings" not in javascript
    assert "writeAgentOperation" not in javascript
    assert "'/api/agent/approval'" in javascript
    assert "permission_mode:state.sidebarAgentPermissionMode" in javascript
    assert "request_approval" in javascript
    assert "full_access" in javascript
    assert "event.type==='command_approval_required'" in javascript
    assert ".agent-approval-popover" in css
    assert 'class="agent-approval-popover agent-permission-confirm hidden"' in html
    assert "sidebarAgentPermissionPrompt" in javascript
    permission_handler = javascript.split("$('#agent-permission-mode').onclick=", 1)[1].split(";\n", 1)[0]
    assert "themedConfirm" not in permission_handler
    assert ".agent-permission-mode.full-access" in css
    assert 'mask:url("/static/icons/agent-request-approval.svg")' in css
    assert 'mask-image:url("/static/icons/agent-full-access.svg")' in css
    assert Path("static/icons/agent-request-approval.svg").is_file()
    assert Path("static/icons/agent-full-access.svg").is_file()
    assert "agentChatSelection" in javascript
    assert "$('#agent-chat').addEventListener('contextmenu'" in javascript
    assert "if(!activeTab()?.agentChat.length){event.preventDefault();return}" in javascript
    assert "复制本条消息" in javascript
    assert "已复制选中内容" in javascript
    assert "已复制本条消息" in javascript
    assert "function showAgentComposerMenu" in javascript
    assert "$('#agent-chat-input').addEventListener('contextmenu',showAgentComposerMenu)" in javascript
    assert "writeClipboard(selected)" in javascript
    assert "readClipboard()" in javascript


def test_terminal_agent_is_an_isolated_contextual_quick_fix():
    javascript = js_source("terminal-context", "terminal-agent", "terminal", "agent-view", "agent-chat")
    css = Path("static/app.css").read_text(encoding="utf-8")

    assert "function recentTerminalContext(tab,command='')" in javascript
    assert "'/api/agent/quick-fix/stream'" in javascript
    assert "terminal_context:terminalContext.text||null" in javascript
    assert "runAgent(tab,captured.slice(6).trim(),context)" in javascript
    assert "continue_incident:request.continueIncident" in javascript
    assert "explain_only:request.explainOnly" in javascript
    assert "permission_mode:tab.quickAgentPermissionMode" in javascript
    assert "function handleTerminalAgentModeCommand" in javascript
    assert "const TERMINAL_AGENT_COMPLETIONS=" in javascript
    assert "function createTerminalAgentAutocomplete" in javascript
    assert "function showTerminalAgentAutocomplete" in javascript
    assert "function hideTerminalAgentAutocomplete" in javascript
    assert "function selectTerminalAgentAutocomplete" in javascript
    assert "function handleTerminalAgentAutocompleteKey" in javascript
    assert "tab.agentBuffer==='/agent '" in javascript
    assert "if(!showCompletions)hideTerminalAgentAutocomplete(tab)" in javascript
    assert ".terminal-agent-autocomplete-option.selected" in css
    assert "/agent mode approval" in javascript
    assert "/agent mode full" in javascript
    assert "function handleTerminalAgentApprovalInput" in javascript
    assert "是否允许执行？请输入 是/否" in javascript
    assert "tab.quickAgentApproval={...event" in javascript
    assert "source:'quick'" not in javascript
    assert ".side-tab[data-panel=\"agent\"]" not in javascript
    assert "左侧 Agent 正在操作当前主机" not in javascript
    assert "function redactTerminalContext" in javascript
    assert "tab.lastCommandStart" in javascript
    assert "tab.term.hasSelection" in javascript
    assert "tab.quickAgentAbort?.abort()" in javascript
    assert "tab.term.buffer.active.type!=='alternate'" in javascript
    assert "--no-context" in javascript
    assert "--explain" in javascript
    assert "agent-message-role" not in javascript
    assert "正在执行命令：" in javascript
    assert "agent-command" in css
    assert "text-overflow:ellipsis" in css
    assert ".agent-message,.agent-activity{flex-shrink:0}" in css
    assert ".agent-markdown,.agent-markdown *{-webkit-user-select:text;user-select:text;cursor:auto}" in css
    assert ".agent-chat,.agent-message{cursor:default}" in css
    assert "if(entry.role==='assistant')el.append(createAgentMessageCopyButton(entry.text))" in javascript
    assert "className='agent-message-copy'" in javascript
    assert ".agent-message-copy{display:grid;width:22px;height:22px;margin:3px auto 0 0" in css
    assert 'mask:url("/static/icons/copy.svg")' in css
    assert Path("static/icons/copy.svg").is_file()
    assert "button.setAttribute('aria-label','复制此消息')" in javascript
    assert "function renderAgentProcess" in javascript
    assert "agent-process-toggle" in css
    assert "process?.items.push(tab.agentActivity)" in javascript
    assert "process.currentText=null" in javascript
    assert "process.completedAt=Date.now();process.open=false" in javascript
    assert "chevron.setAttribute('aria-hidden','true')" in javascript
    assert '.agent-process-toggle[aria-expanded="true"] .agent-process-chevron{transform:rotate(90deg)}' in css
    assert "transform-origin:9px 9px" in css
    assert "event.type==='thinking_start'" in javascript
    assert "text:'正在思考'" in javascript
    assert "event.type==='local_tool_prepare'" in javascript
    assert "正在编辑文件：生成内容中…" in javascript
    assert "event.type==='local_tool_start'" in javascript
    assert "event.type==='local_tool_end'" in javascript
    assert "正在${action}" in javascript
    assert "item.status=event.success?'done':'failed'" in javascript
    assert "reasoning_content" not in javascript


def test_terminal_agent_redacts_context_and_parses_quick_fix_modes():
    source = js_source("terminal-context", "terminal-agent")
    redact_source = source[source.index("function redactTerminalContext"):source.index("function terminalBufferText")]
    parse_source = source[source.index("function parseTerminalAgentRequest"):source.index("async function resetTerminalAgent")]
    context = quickjs.Context()
    redacted = context.eval(redact_source + "JSON.stringify(redactTerminalContext('api_key=secret\\nAuthorization: Bearer token'))")
    assert "secret" not in redacted
    assert "token" not in redacted
    assert "已隐藏" in redacted
    modes = context.eval(parse_source + "JSON.stringify([parseTerminalAgentRequest('--explain 原因'),parseTerminalAgentRequest('继续，验证')])")
    assert '"explainOnly":true' in modes
    assert '"continueIncident":true' in modes
    mode_context = quickjs.Context()
    switched = mode_context.eval(parse_source + """
      const output=[];
      const tab={quickAgentPermissionMode:'request_approval',term:{writeln(value){output.push(value)}}};
      handleTerminalAgentModeCommand(tab,'mode full');
      JSON.stringify({mode:tab.quickAgentPermissionMode,output});
    """)
    assert '"mode":"full_access"' in switched
    assert "完全访问模式" in switched


def test_terminal_agent_autocomplete_lists_every_documented_subcommand():
    source = js_source("terminal-agent")
    completion_source = source[source.index("const TERMINAL_AGENT_COMPLETIONS="):source.index("function createTerminalAgentAutocomplete")]
    context = quickjs.Context()
    values = context.eval(completion_source + "JSON.stringify(TERMINAL_AGENT_COMPLETIONS.map(item=>item.value.trim()))")
    assert values == '["--explain","--no-context","继续","mode","mode approval","mode full","clear"]'


def test_streaming_markdown_parser_advances_on_incomplete_prefixes():
    source = js_source("agent-view")
    markdown_functions = source[source.index("function appendAgentMarkdownInline"):source.index("function renderAgentChat(){")]
    dom_stub = """
    const document={
      createElement(tag){return {tag,childNodes:[],dataset:{},append(...items){this.childNodes.push(...items)}}},
      createTextNode(text){return {text}}
    };
    """
    context = quickjs.Context()
    context.set_time_limit(1)
    result = context.eval(dom_stub + markdown_functions + "JSON.stringify(['- ','1. ','# ','* '].map(value=>renderAgentChatMarkdown(value).childNodes.length))")
    assert result == "[1,1,1,1]"


def test_agent_markdown_renders_table_after_unseparated_title():
    source = js_source("agent-view")
    markdown_functions = source[source.index("function appendAgentMarkdownInline"):source.index("function renderAgentChat(){")]
    dom_stub = """
    const document={
      createElement(tag){return {tag,childNodes:[],dataset:{},style:{},append(...items){this.childNodes.push(...items)}}},
      createTextNode(text){return {text}}
    };
    """
    markdown = "**关键文件路径**\n| 用途 | 路径 |\n|------|------|\n| 配置文件 | `/etc/caddy/Caddyfile` |\n| 站点根目录 | `/usr/share/caddy` |\n| 运行数据 | `/var/lib/caddy` |"
    context = quickjs.Context()
    rendered = context.eval(dom_stub + markdown_functions + f"JSON.stringify(renderAgentChatMarkdown({markdown!r}).childNodes.map(node=>node.tag))")
    assert rendered == '["p","table"]'


def test_agent_settings_has_forced_1m_context_toggle_below_model():
    html = Path("static/index.html").read_text(encoding="utf-8")
    javascript = js_source("settings")

    form = html[html.index('id="agent-settings-form"'):html.index('id="settings-theme"')]
    model_line = next(line for line in form.splitlines() if 'name="model_custom"' in line)
    toggle_line = next(line for line in form.splitlines() if 'name="context_1m"' in line)
    assert form.splitlines().index(toggle_line) == form.splitlines().index(model_line) + 1
    assert "启用 1M 上下文窗口" in toggle_line
    assert "f.elements.context_1m.checked=state.agentSettings.context_1m===true" in javascript
    assert "context_1m:f.elements.context_1m.checked" in javascript


def test_agent_history_does_not_display_model():
    """会话与模型分离：历史会话列表不再渲染模型标签。"""
    javascript = js_source("agent-history")
    stylesheet = Path("static/app.css").read_text(encoding="utf-8")
    assert "item.model" not in javascript
    assert "agent-history-model" not in javascript
    assert "agent-history-model" not in stylesheet


def test_backup_json_attachment_is_downloadable():
    source = js_source("core")
    ctx = quickjs.Context()
    ctx.eval(source[source.index("async function api("):source.index("function toast(")])
    ctx.eval("""
        class FormData {}
        let attachment=true, downloaded=false, parsed=false;
        async function fetch(){
          return {ok:true, headers:{get:name=>name==='content-type'?'application/json':attachment?'attachment; filename="backup.json"':''},
                  blob:()=>{downloaded=true}, json:()=>{parsed=true}};
        }
        api('/api/backup').then(res=>res.blob());
    """)
    while ctx.execute_pending_job():
        pass
    assert ctx.eval("downloaded && !parsed")
    ctx.eval("attachment=false; api('/api/servers')")
    while ctx.execute_pending_job():
        pass
    assert ctx.eval("parsed")


def test_agent_reconnect_restores_before_allowing_input_and_ignores_stale_response():
    source = js_source("agent-history", "terminal")
    assert "resumeAgentChat(tab,m.host_changed)" in source
    ctx = quickjs.Context()
    ctx.eval(source[source.index("function agentHistoryQuery("):source.index("function renderAgentHistoryList(")])
    ctx.eval("""
        const tab={sessionId:'new',agentChatId:'chat-123',agentChat:[]};
        let finish,body,warning;
        function api(path,opts){body=JSON.parse(opts.body);return new Promise(resolve=>finish=resolve)}
        function renderAgentChat(){}
        function toast(msg){warning=msg}
        resumeAgentChat(tab,false);
    """)
    def drain():
        while ctx.execute_pending_job():
            pass
    drain()
    assert ctx.eval("tab.agentRestoring && body.session_id==='new' && agentHistoryQuery(tab)==='session_id=new'")
    ctx.eval("finish({display:['restored']})")
    drain()
    assert ctx.eval("!tab.agentRestoring && tab.agentChat[0]==='restored'")
    ctx.eval("resumeAgentChat(tab,false)")
    drain()
    ctx.eval("tab.sessionId='another';finish({display:['stale']})")
    drain()
    assert ctx.eval("tab.agentChat[0]==='restored'")
    ctx.eval("resumeAgentChat(tab,true)")
    drain()
    assert ctx.eval("!!warning && !tab.agentChatId && !tab.agentChat.length && !tab.agentRestoring")


def test_agent_composer_buttons_share_icon_style():
    html = Path("static/index.html").read_text(encoding="utf-8")
    css = Path("static/app.css").read_text(encoding="utf-8")
    group = html.split('class="agent-attach-actions"', 1)[1].split("</div>", 1)[0]
    for name in ("agent-attach-file", "agent-attach-terminal"):
        button = group.split(f'id="{name}"', 1)[1].split("</button>", 1)[0]
        assert 'aria-label=' in button and '<svg viewBox="0 0 24 24"' in button
    assert ".agent-attach-actions svg{" in css and "stroke-linecap:round" in css
    assert '.agent-attach-actions button[aria-pressed="true"]' in css


def test_sidebar_keeps_stop_and_elapsed_time_without_pause_or_budget():
    source = js_source()
    html = Path("static/index.html").read_text(encoding="utf-8")
    assert "agent-pause" not in html + source and "/api/agent/task/control" not in source
    assert "agent-budget" not in html + source and "nextBudget" not in source
    assert "tab.agentAbortController?.abort()" in source
    ctx = quickjs.Context()
    ctx.eval(source[source.index("function agentProcessLabel"):source.index("function startAgentProcess")])
    assert ctx.eval("agentProcessLabel({status:'done',startedAt:1000,completedAt:8000,metrics:{reported:900}})") == "已处理 7s"


def test_sidebar_status_is_local_and_preserves_attachments():
    source = js_source("agent-status", "commands")
    html = Path("static/index.html").read_text(encoding="utf-8")
    assert "附件将发给当前模型，仅本次任务可用" not in html
    assert html.index('id="agent-status"') < html.index('id="agent-chat-input"')
    ctx = quickjs.Context()
    ctx.eval("""
        const controls={},calls=[];
        function element(){return {style:{},parentElement:{},classList:{toggle(){}},children:[],
            focus(){},setSelectionRange(){},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},
            scrollIntoView(){},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]}}}
        const document={createElement:element},$=id=>controls[id]??(controls[id]=element());
        const tab={sessionId:'s1',agentFiles:['pending'],agentChatId:'one',agentChat:[
          {kind:'message',text:'hello'},
          {kind:'process',metrics:{reported:1200,estimated:0}},
          {kind:'process',metrics:{reported:0,estimated:300}}
        ]};
        let current=tab;
        const activeTab=()=>current;
        async function api(path){calls.push(path);return {model:'local-model',window:8000,used:2000}}
        function submit(){ $('#agent-chat-input').value=' /status ';$('#agent-chat-form').onsubmit({preventDefault(){}}) }
    """)
    ctx.eval(EXPORT.sub("", IMPORT.sub("", source)).split("function showAgentComposerMenu(")[0])
    ctx.eval("""
        function type(value){commandInput.value=value;commandInput.oninput()}
        function key(key){commandInput.onkeydown({key,preventDefault(){}})}
        type('/');
    """)
    assert ctx.eval("!commandMenu.hidden && commandMenu.children.length===1")
    assert ctx.eval("commandMenu.children[0].children[0].textContent==='/status'")
    ctx.eval("commandMenu.children[0].onclick()")
    assert ctx.eval("commandMenu.hidden && commandInput.value==='/status' && !calls.length")
    ctx.eval("type('/st');key('Tab')")
    assert ctx.eval("commandMenu.hidden && commandInput.value==='/status' && !calls.length")
    ctx.eval("type('/');key('Escape')")
    assert ctx.eval("commandMenu.hidden && commandInput.value==='/'")
    ctx.eval("type('/var/log')")
    assert ctx.eval("commandMenu.hidden")
    ctx.eval("AGENT_SLASH_COMMANDS.push({name:'/other',description:'other'});type('/');key('ArrowDown');key('Enter')")
    assert ctx.eval("commandInput.value==='/other' && commandMenu.hidden && !calls.length")
    ctx.eval("submit()")
    while ctx.execute_pending_job():
        pass
    assert ctx.eval("calls.length===1 && calls[0]==='/api/agent/status?session_id=s1'")
    assert ctx.eval("tab.agentFiles.length===1 && tab.agentChat.length===3 && !$('#agent-status').hidden")
    assert ctx.eval("sessionTokenUsage(tab.agentChat).reported===1200 && sessionTokenUsage(tab.agentChat).estimated===300")
    assert ctx.eval("$('#agent-status-fill').style.width==='25%' && $('#agent-status-context').textContent.includes('75%')")
    assert ctx.eval("$('#agent-status-detail').textContent.includes('本地估算')")
    ctx.eval("$('#agent-chat-input').onkeydown({key:'Escape',preventDefault(){}})")
    assert ctx.eval("$('#agent-status').hidden && tab.agentStatus===null")
    # A late response belongs to the original tab, even while another is visible.
    ctx.eval("""
        submit();
        current={sessionId:'s2',agentChatId:'other',agentChat:[
          {kind:'process',metrics:{reported:222,estimated:0}}
        ]};
        submit();
    """)
    while ctx.execute_pending_job():
        pass
    assert ctx.eval("$('#agent-status-tokens').textContent==='222'")
    assert ctx.eval("tab.agentStatus.sessionId==='s1' && tab.agentFiles[0]==='pending'")
    ctx.eval("current=tab;renderAgentStatus(tab)")
    assert ctx.eval("$('#agent-status-tokens').textContent.startsWith('≈ ')")
    ctx.eval("hideAgentStatus();submit();tab.agentChatId='two';tab.agentChat=[]")
    while ctx.execute_pending_job():
        pass
    assert ctx.eval("tab.agentStatus===null && sessionTokenUsage(tab.agentChat).reported===0")
