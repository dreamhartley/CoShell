import base64
import io
import json
import zipfile
from pathlib import Path
from types import SimpleNamespace

import pytest
import quickjs
from fastapi.testclient import TestClient
from PIL import Image

from app import agent, agent_attachments, main
from app.agent_attachments import prepare_attachments
from app.database import Database


def file(name, content, mime="application/octet-stream"):
    return SimpleNamespace(filename=name, file=io.BytesIO(content), content_type=mime)


def picture():
    buf = io.BytesIO()
    Image.new("RGBA", (2200, 1100), "blue").save(buf, "PNG")
    return buf.getvalue()


def test_document_extraction_and_text_only_model():
    word = io.BytesIO()
    with zipfile.ZipFile(word, "w") as archive:
        archive.writestr("word/document.xml", '<w:document xmlns:w="urn:example"><w:p><w:r><w:t>正文</w:t></w:r></w:p></w:document>')
    batch = prepare_attachments([
        file("C:\\test\\中文.log", "测试日志".encode("gb18030")),
        file("note.docx", word.getvalue()), file("code.py", b"print('ok')"),
    ])
    assert batch.names == ["中文.log", "note.docx", "code.py"]
    text = batch.content("看看")
    assert isinstance(text, str)
    assert all(term in text for term in ("测试日志", "正文", "print('ok')"))


def test_pdf_extracts_text_and_rejects_empty_scan():
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    pdf = PdfWriter()
    page = pdf.add_blank_page(300, 300)
    buf = io.BytesIO()
    pdf.write(buf)
    with pytest.raises(ValueError, match="未提取"):
        prepare_attachments([file("scan.pdf", buf.getvalue())])
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                             NameObject("/BaseFont"): NameObject("/Helvetica")})
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 20 50 Td (sample-text) Tj ET")
    page[NameObject("/Contents")] = stream
    buf = io.BytesIO()
    pdf.write(buf)
    assert "sample-text" in prepare_attachments([file("read.pdf", buf.getvalue())]).content("read")


@pytest.mark.parametrize("name,data", [
    ("empty", b""), ("broken.png", b"invalid"), ("binary.bin", b"a\x00b"), ("broken.docx", b"bad"),
    ("long.txt", b"x" * 100001),
], ids=["empty", "image", "binary", "docx", "length"])
def test_invalid_attachments(name, data):
    with pytest.raises(ValueError, match=name):
        prepare_attachments([file(name, data)])


def test_attachment_limits(monkeypatch):
    with pytest.raises(ValueError, match="6"):
        prepare_attachments([file("f", b"a") for _ in range(7)])
    monkeypatch.setattr(agent_attachments, "MAX_FILE_BYTES", 4)
    monkeypatch.setattr(agent_attachments, "MAX_TOTAL_BYTES", 6)
    with pytest.raises(ValueError):
        prepare_attachments([file("f", b"12345")])
    with pytest.raises(ValueError):
        prepare_attachments([file("f", b"1234"), file("g", b"5678")])


def test_sidebar_multipart_model_input_and_history(monkeypatch, tmp_path):
    db = Database(tmp_path / "history.db")
    session = SimpleNamespace(server_id=3)  # no SFTP client or write access
    monkeypatch.setattr(main, "db", db)
    monkeypatch.setattr(main, "agents", agent.AgentRegistry())
    monkeypatch.setattr(main.sessions, "get", lambda _: session)
    monkeypatch.setattr(main, "agent_setting_row", lambda: {"api_url": "https://example.test", "model": "vision"})
    monkeypatch.setattr(main, "agent_api_key", lambda: "")
    monkeypatch.setattr(main, "detect_context_window", lambda *a, **kw: 32000)
    monkeypatch.setattr(main.agent_workspace, "agent_instructions", lambda _: None)
    monkeypatch.setattr(main, "execute_agent_command", lambda *args: {"exit_code": 0})
    requests = []

    def stream(base, key, path, payload, **kwargs):
        requests.append(json.loads(json.dumps(payload)))
        if len(requests) == 1:
            delta = {"tool_calls": [{"id": "check", "type": "function", "function": {
                "name": "execute_command", "arguments": '{"command":"pwd"}'}}]}
        else:
            delta = {"content": "done"}
        yield {"choices": [{"delta": delta}]}

    monkeypatch.setattr(agent, "openai_stream_request", stream)
    client = TestClient(main.app)
    body = {"session_id": "s", "chat_id": "attached-chat", "message": "inspect", "terminal_context": "example log"}
    files = [("files", ("config.txt", b"secret-in-file", "text/plain")),
             ("files", ("shot.png", picture(), "image/png"))]
    response = client.post("/api/agent/chat/stream/attachments", data={"payload": json.dumps(body)}, files=files)
    assert response.status_code == 200 and '"type": "answer"' in response.text
    assert len(requests) == 2
    for request in requests:
        parts = next(m["content"] for m in request["messages"] if m["role"] == "user")
        assert all(term in parts[0]["text"] for term in ("inspect", "secret-in-file", "example log", "shot.png"))
        url = parts[1]["image_url"]["url"]
        assert url.startswith("data:image/jpeg;base64,")
        assert Image.open(io.BytesIO(base64.b64decode(url.split(",")[1]))).size == (2048, 1024)
    row = db.fetchone("SELECT display,context FROM agent_chats")
    assert all("shot.png" in value and "secret-in-file" not in value and "base64," not in value for value in row.values())
    assert client.post("/api/agent/chat/stream", json={**body, "message": "follow up"}).status_code == 200
    assert "secret-in-file" not in str(requests[-1]) and "base64," not in str(requests[-1])

    def no_vision(*args, **kwargs):
        raise agent.AgentError("image unsupported", 400)

    monkeypatch.setattr(agent, "openai_stream_request", no_vision)
    response = client.post("/api/agent/chat/stream/attachments", data={"payload": json.dumps(body)}, files=files)
    assert '"type": "error"' in response.text and "视觉输入" in response.text
    db.close()


def test_composer_uses_separate_attachment_endpoint_and_releases_preview():
    source = Path("static/js/attachments.js").read_text(encoding="utf-8")
    js = quickjs.Context()
    js.eval("""
        const tab={sessionId:'s'},activeTab=()=>tab,urls=[],requests=[],notices=[];
        const URL={createObjectURL:f=>'preview',revokeObjectURL:url=>urls.push(url)};
        const $=id=>({focus(){}}),toast=t=>notices.push(t),renderAgentFiles=()=>{};
        class FormData{constructor(){this.values=[]}append(k,v){this.values.push([k,v])}}
        function fetch(path,opts){requests.push([path,opts])}
    """)
    js.eval(source[source.index("function clearAgentFiles"):source.index("function renderAgentFiles")])
    js.eval(source[source.index("function sendSidebarRequest"):source.index("export {")])
    js.eval("""
        addAgentFiles(tab,[{name:'shot.png',size:9,type:'image/png'},{name:'log.txt',size:7,type:'text/plain'}]);
        sendSidebarRequest({message:'inspect'},tab.agentFiles);
        clearAgentFiles(tab);
        sendSidebarRequest({message:'plain'},tab.agentFiles);
    """)
    assert js.eval("requests[0][0]==='/api/agent/chat/stream/attachments' && requests[0][1].body.values.length===3")
    assert js.eval("requests[1][0]==='/api/agent/chat/stream' && urls.length===1 && !tab.agentFiles.length")
