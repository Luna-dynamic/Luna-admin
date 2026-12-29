"""Postfix transport for Luna Mail. Python 3.11+, standard library only."""
import hashlib
import json
import os
import re
import subprocess
import sys
import uuid
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import formatdate
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

URL = "https://admin.lunadynamic.com/api/mail/transport"
LOCAL = re.compile(r"[a-z]+(?:[._-][a-z]+)*@team\.lunadynamic\.com")
REMOTE = re.compile(r"(?!-)[a-zA-Z0-9_+%-]+(?:\.[a-zA-Z0-9_+%-]+)*@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,63}")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def call(data, content_type="application/json", binary=False):
    secret = Path("/etc/luna-mail/token").read_text().strip()
    if len(secret) < 48:
        raise ValueError("Transport token missing")
    payload = data if isinstance(data, bytes) else json.dumps(data).encode()
    request = Request(URL, data=payload, headers={
        "Authorization": "Bearer " + secret, "Content-Type": content_type,
    })
    with build_opener(NoRedirect).open(request, timeout=35) as response:
        body = response.read()
        return body if binary else json.loads(body)


def remote(address):
    return (REMOTE.fullmatch(address) and not address.lower().endswith(("@lunadynamic.com", "@team.lunadynamic.com"))
            and len(address) <= 254 and len(address.split("@")[0]) <= 64)


def compose(job):
    if not LOCAL.fullmatch(job["from"]) or not job["recipients"] or not all(map(remote, job["recipients"])):
        raise ValueError("Invalid envelope")
    msg = EmailMessage(policy=policy.SMTP)
    msg["From"] = job["from"]
    msg["To"] = ", ".join(job["recipients"])
    msg["Date"] = formatdate(localtime=False)
    msg["Subject"] = job["subject"]
    msg["Message-ID"] = "<" + str(uuid.UUID(job["id"])) + "@team.lunadynamic.com>"
    msg.set_content(job["body"] + ("\n\n" + job["signature"] if job.get("signature") else ""))
    for f in job["files"]:
        data = call({"action": "file", "id": job["id"], "claim": job["claim"], "file": f["id"]}, binary=True)
        if len(data) != f["size"]:
            raise OSError("Incomplete download")
        msg.add_attachment(data, maintype="application", subtype="octet-stream", filename=f["name"])
    return msg.as_bytes()


def submit(job):
    status = "queued"
    try:
        data = compose(job)
        status = "uncertain"
        result = subprocess.run(["/usr/sbin/sendmail", "-i", "-f", job["from"], "--", *job["recipients"]],
                                input=data, timeout=60, check=False)
        status = {0: "submitted", 75: "queued"}.get(result.returncode, "failed")
    except ValueError:
        status = "failed"
    finally:
        call({"action": "finish", "id": job["id"], "claim": job["claim"], "status": status})
    return status


class Plain(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("style", "script", "head"):
            self.hidden += 1
        if tag in ("br", "p", "div", "li"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("style", "script", "head") and self.hidden:
            self.hidden -= 1

    def handle_data(self, text):
        if not self.hidden:
            self.parts.append(text)


def receive(raw, recipient):
    if not LOCAL.fullmatch(recipient) or len(raw) > 6500000:
        raise ValueError("Invalid destination or size")
    msg = BytesParser(policy=policy.default).parsebytes(raw)
    headers = msg.get_all("From", [])
    if len(headers) != 1 or len(headers[0].addresses) != 1:
        raise ValueError("Ambiguous origin")
    sender = headers[0].addresses[0].addr_spec
    if not remote(sender):
        raise ValueError("Invalid sender")
    body = msg.get_body(preferencelist=("plain", "html"))
    text = body.get_content() if body else ""
    if body and body.get_content_subtype() == "html":
        parser = Plain()
        parser.feed(text)
        text = "".join(parser.parts).strip()
    files = []
    for part in msg.walk():
        if part is body or part.is_multipart():
            continue
        if part.get_filename() or part.get_content_disposition() == "attachment":
            data = part.get_payload(decode=True)
            if data:
                files.append((part.get_filename() or 'attachment.bin', data))
    if len(text) > 50000 or len(files) > 5 or sum(len(data) for _, data in files) > 4194304:
        raise ValueError("Portal limits exceeded")
    identifier = uuid.UUID(bytes=hashlib.sha256(recipient.encode()+b"\0"+raw).digest()[:16], version=4)
    fields = {"recipient": recipient, "sender": sender, "id": str(identifier),
              "subject": " ".join(str(msg.get("Subject", "")).split())[:200], "body": text}
    boundary = uuid.uuid4().hex
    parts = []
    def append(name, data):
        parts.append(("--" + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"\r\n\r\n').encode()
                     + data + b"\r\n")
    append("data", json.dumps(fields).encode())
    for filename, data in files:
        name = re.sub(r'[\x00-\x1f"\\/]', "_", filename)[:100]
        append('file"; filename="' + name, data)
    parts.append(("--" + boundary + "--\r\n").encode())
    call(b"".join(parts), "multipart/form-data; boundary=" + boundary)


def main():
    if sys.argv[1:] == ["send"]:
        for _ in range(10):
            job = call({"action": "claim"})["job"]
            if not job or submit(job) == "queued":
                break
    elif sys.argv[1:] == ["directory"]:
        addresses = call({"action": "directory"})["addresses"]
        if not addresses or not all(LOCAL.fullmatch(a) for a in addresses):
            raise ValueError("Invalid or empty recipient map")
        for address in addresses:
            print(address, "OK")
    elif len(sys.argv) == 3 and sys.argv[1] == "receive":
        receive(sys.stdin.buffer.read(6500001), sys.argv[2].lower())
    else:
        return 64
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except HTTPError as exc:
        print("Portal returned", exc.code, file=sys.stderr)
        sys.exit(65 if exc.code in (400, 413, 422) else 75)
    except (ValueError, LookupError) as exc:
        print("Invalid mail data", type(exc).__name__, file=sys.stderr)
        sys.exit(65)
    except Exception as exc:
        print("Transport unavailable", type(exc).__name__, file=sys.stderr)
        sys.exit(75)
