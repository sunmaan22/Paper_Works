"""논문 정리 HTML을 모아 두는 로컬 사이트. 표준 라이브러리만 사용한다.

site/papers/<id>/index.html  올린 HTML 원본 (수정하지 않음)
site/papers/<id>/meta.json   제목, 태그 등
site/papers.json, search.json  위 내용으로 자동 생성되는 목록과 본문 검색용 데이터
trash/                       사이트에서 삭제한 논문
notes/<id>.json              내 노트. 배포할 site 폴더 밖에 두어 공개되지 않게 한다.
"""
import base64
import datetime
import json
import os
import re
import sys
import threading
import time
import webbrowser
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
PAPERS = SITE / "papers"
TRASH = ROOT / "trash"
NOTES = ROOT / "notes"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8321
MAX_BODY = 200 * 1024 * 1024
LOCK = threading.Lock()


class TextExtractor(HTMLParser):
    SKIP = {"script", "style", "title", "svg"}

    def __init__(self):
        super().__init__()
        self.parts, self.skip = [], None

    def handle_starttag(self, tag, attrs):
        if self.skip is None and tag in self.SKIP:
            self.skip = tag

    def handle_endtag(self, tag):
        if tag == self.skip:
            self.skip = None

    def handle_data(self, data):
        if self.skip is None:
            self.parts.append(data)


def html_text(raw):
    try:
        source = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        source = raw.decode("cp949", errors="replace")
    parser = TextExtractor()
    parser.feed(source)
    return " ".join(" ".join(parser.parts).split())


def write_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    for attempt in range(20):
        try:
            return os.replace(tmp, path)
        except PermissionError:  # Windows: 다른 요청이나 백신이 파일을 읽는 중
            if attempt == 19:
                raise
            time.sleep(0.05)


def rebuild():
    papers, texts = [], {}
    for folder in PAPERS.iterdir():
        if not (folder / "meta.json").is_file():
            continue
        try:
            meta = clean_meta(json.loads((folder / "meta.json").read_text(encoding="utf-8-sig")))
            texts[folder.name] = html_text((folder / "index.html").read_bytes())
        except (OSError, ValueError) as error:
            print(f"[건너뜀] {folder.name}: {error}")
            continue
        papers.append({"id": folder.name, **meta})
    papers.sort(key=lambda p: (p["added"], p["id"]), reverse=True)
    write_json(SITE / "papers.json", papers)
    write_json(SITE / "search.json", texts)


def clean_meta(meta):
    if not isinstance(meta, dict):
        raise ValueError("잘못된 논문 정보입니다.")
    out = {k: str(meta.get(k) or "").strip()
           for k in ("title", "authors", "venue", "year", "link", "note", "added")}
    if not out["title"]:
        raise ValueError("제목을 입력해 주세요.")
    if out["link"] and not re.match(r"https?://", out["link"], re.I):
        raise ValueError("원문 링크는 http:// 또는 https://로 시작해야 합니다.")
    out["added"] = out["added"] or datetime.date.today().isoformat()
    try:
        datetime.date.fromisoformat(out["added"])
    except ValueError:
        raise ValueError("정리한 날짜가 올바르지 않습니다.") from None
    tags = meta.get("tags") or []
    if not isinstance(tags, list):
        raise ValueError("태그 형식이 올바르지 않습니다.")
    out["tags"] = list(dict.fromkeys(str(t).strip() for t in tags if str(t).strip()))
    return out


def clean_note(note):
    def text(value):
        if not isinstance(value, str) or len(value) > 200_000:
            raise ValueError("노트 형식이 올바르지 않거나 너무 깁니다.")
        return value
    questions = note.get("questions", [])
    if not isinstance(questions, list) or not all(isinstance(q, dict) for q in questions):
        raise ValueError("노트 형식이 올바르지 않습니다.")
    return {
        "thought": text(note.get("thought", "")), "opinion": text(note.get("opinion", "")),
        "questions": [{"text": text(q.get("text", "")), "answer": text(q.get("answer", "")), "done": q.get("done") is True}
                      for q in questions if (str(q.get("text", "")) + str(q.get("answer", ""))).strip()],
    }


def read_note(path):
    if not path.is_file():
        return {"rev": 0, **clean_note({})}
    try:
        note = json.loads(path.read_text(encoding="utf-8-sig"))
        return {"rev": int(note["rev"]), **clean_note(note)}
    except (ValueError, KeyError, TypeError, AttributeError):
        # 읽지 못하는 노트를 빈 노트로 여기고 덮어쓰지 않는다.
        raise ValueError(f"노트 파일을 읽지 못했습니다: notes/{path.name}") from None


def all_notes():
    notes = {}
    for path in NOTES.glob("*.json"):
        try:
            notes[path.stem] = read_note(path)
        except (OSError, ValueError) as error:
            print(f"[건너뜀] {error}")
    return notes


class Conflict(Exception):
    pass


def new_folder(meta):
    slug = re.sub(r"[^a-z0-9]+", "-", meta["title"].lower()).strip("-")[:60].strip("-")
    base = f"{meta['added']}-{slug or 'paper'}"
    name, n = base, 2
    while (PAPERS / name).exists() or (TRASH / name).exists():
        name, n = f"{base}-{n}", n + 1
    return PAPERS / name


def decode_html(value):
    raw = base64.b64decode(value or "", validate=True)
    if not raw.strip():
        raise ValueError("HTML 파일이 비어 있습니다.")
    return raw


class Handler(SimpleHTTPRequestHandler):
    # Windows 레지스트리 설정에 따라 .js가 text/plain이 되는 것을 막는다.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
        ".json": "application/json", ".svg": "image/svg+xml",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(SITE), **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        # no-cache는 초 단위로 비교해서, 연달아 저장하면 이전 목록이 보일 수 있다.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def reply(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/status":
            return self.reply(200, {"app": "paper-archive"})
        if self.path == "/api/notes":
            if not self.is_local():
                return self.reply(403, {"error": "허용되지 않은 요청입니다."})
            with LOCK:
                notes = all_notes()
            return self.reply(200, notes)
        super().do_GET()

    def is_local(self):
        host, origin = self.headers.get("Host"), self.headers.get("Origin")
        return host in {f"localhost:{PORT}", f"127.0.0.1:{PORT}"} and (not origin or origin == f"http://{host}")

    def do_POST(self):
        self.change()

    def do_PUT(self):
        self.change()

    def do_DELETE(self):
        self.change()

    def change(self):
        # 다른 웹사이트가 브라우저를 통해 이 서버에 쓰지 못하게 한다.
        if not self.is_local():
            self.close_connection = True
            return self.reply(403, {"error": "허용되지 않은 요청입니다."})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                self.close_connection = True
                return self.reply(413, {"error": "파일이 너무 큽니다."})
            data = json.loads(self.rfile.read(length)) if length else {}
            if not isinstance(data, dict):
                raise ValueError("잘못된 요청입니다.")
            with LOCK:
                result = self.apply(data)
            self.reply(200, result)
        except Conflict as error:
            self.reply(409, {"error": "다른 창에서 이 노트를 고쳤습니다.", "note": error.args[0]})
        except LookupError:
            self.reply(404, {"error": "논문을 찾을 수 없습니다."})
        except ValueError as error:
            self.reply(400, {"error": str(error)})
        except OSError as error:
            self.reply(500, {"error": f"파일을 저장하지 못했습니다: {error}"})

    def save_note(self, name, data):
        if self.command != "PUT" or not (PAPERS / name / "meta.json").is_file():
            raise LookupError
        path = NOTES / f"{name}.json"
        now, note = read_note(path), clean_note(data)
        # 다른 창에서 먼저 저장한 글을 모르고 덮어쓰지 않게 한다.
        if data.get("rev") != now["rev"]:
            raise Conflict(now)
        note = {"rev": now["rev"] + 1, **note}
        NOTES.mkdir(exist_ok=True)
        write_json(path, note)
        return {"rev": note["rev"]}

    def apply(self, data):
        if match := re.fullmatch(r"/api/notes/([0-9A-Za-z-]+)", self.path):
            return self.save_note(match[1], data)
        if self.command == "POST" and self.path == "/api/papers":
            meta, raw = clean_meta(data.get("meta")), decode_html(data.get("html"))
            folder = new_folder(meta)
            folder.mkdir()
            (folder / "index.html").write_bytes(raw)
            write_json(folder / "meta.json", meta)
        else:
            match = re.fullmatch(r"/api/papers/([0-9A-Za-z-]+)", self.path)
            folder = PAPERS / match[1] if match else None
            if not folder or not (folder / "meta.json").is_file():
                raise LookupError
            if self.command == "PUT":
                meta = clean_meta(data.get("meta"))
                if data.get("html"):
                    (folder / "index.html").write_bytes(decode_html(data["html"]))
                write_json(folder / "meta.json", meta)
            elif self.command == "DELETE":
                os.replace(folder, TRASH / folder.name)
            else:
                raise LookupError
        rebuild()
        return {"id": folder.name}


class Server(ThreadingHTTPServer):
    # Windows에서는 True이면 같은 포트에 서버가 두 개 뜰 수 있다.
    allow_reuse_address = False
    daemon_threads = True

    def handle_error(self, request, client_address):
        # 브라우저가 페이지를 떠나며 연결을 끊는 것은 오류가 아니다.
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


def main():
    PAPERS.mkdir(parents=True, exist_ok=True)
    TRASH.mkdir(exist_ok=True)
    url = f"http://127.0.0.1:{PORT}/"
    try:
        server = Server(("127.0.0.1", PORT), Handler)
    except OSError:
        print(f"{PORT}번 포트가 이미 사용 중입니다. 열려 있는 사이트로 이동합니다: {url}")
        webbrowser.open(url)
        return
    rebuild()
    print(f"논문 노트: {url}\n이 창을 닫으면 사이트도 종료됩니다.")
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
