"""A dependency-free sentiment playground for Archil Spaces."""
import os
import re
from threading import Lock
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

POSITIVE = set("good love lovely loved like happy great amazing brilliant fun wonderful beautiful best witty excellent".split())
NEGATIVE = set("bad hate hated sad boring dull slow awful terrible worst annoying disappointed poor ugly".split())


predictions = 0
counter_lock = Lock()


class Mood(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Keep user input out of request logs.

    def do_GET(self):
        global predictions
        with counter_lock:
            if "text" in parse_qs(urlsplit(self.path).query, keep_blank_values=True):
                predictions += 1
                print(f"Prediction {predictions}", flush=True)
            count = predictions
        text = parse_qs(urlsplit(self.path).query, keep_blank_values=True).get(
            "text", ["Great acting, but a slow ending. I loved the music!"])[0][:500]
        words = re.findall("[a-z]+", text.lower())
        hits = [(word, 1 if word in POSITIVE else -1) for word in words if word in POSITIVE | NEGATIVE]
        score = sum(value for _, value in hits)
        mood = "Positive" if score > 0 else "Negative" if score < 0 else "Neutral"
        tags = "".join(f'<span class="v{v}">{word} {v:+d}</span>' for word, v in hits)
        body = f"""<!doctype html><html lang="en"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Mood Meter</title><style>
        body{{font:16px system-ui;color:#252337;margin:6vh auto;padding:0 5%;max-width:620px}}
        h1{{letter-spacing:-.05em}}textarea,button{{font:inherit;padding:12px;border-radius:12px}}
        textarea{{box-sizing:border-box;width:100%;border:1px solid #ccc;margin:12px 0}}
        button{{background:#ffcf44;font-weight:bold;border:none;cursor:pointer}}
        span{{display:inline-block;padding:6px 12px;border-radius:16px;background:#c9f6df;margin:0 6px 6px 0}}
        .v-1{{background:#ffd9ce}}small{{color:#686376}}</style>
        <h1>Mood Meter</h1><form><label for="text">How does your sentence sound?</label>
        <textarea id="text" name="text" rows="3" maxlength="500">{escape(text)}</textarea>
        <button>Score sentiment</button></form>
        <h2>{mood} · {score:+d}</h2>{tags or 'No matching words.'}
        <p>Predictions since launch: <strong>{count}</strong></p>
        <p><small>Simple word counts can miss sarcasm and negation.</small></p></html>""".encode()
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", 8080))), Mood).serve_forever()
