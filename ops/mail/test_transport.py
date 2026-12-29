import json
import unittest
import uuid
from unittest.mock import patch
from email.parser import BytesParser
from email import policy
import subprocess
import luna_mail as worker


class TestTransport(unittest.TestCase):
    def setUp(self):
        self.job = dict(id=str(uuid.uuid4()), claim=str(uuid.uuid4()), subject="Project", body="Hello",
                        recipients=["client1@example.org"], signature="Luna", files=[])
        self.job["from"] = "alex@team.lunadynamic.com"

    @patch("luna_mail.call")
    def test_incoming(self, call):
        raw = (b"From: Client <client1@example.org>\r\nTo: other@example.org\r\n"
               b"Subject: Example\r\nContent-Type: text/html\r\n\r\n"
               b"<p>Hi</p><script>bad()</script>")
        worker.receive(raw, "alex@team.lunadynamic.com")
        first = call.call_args.args[0]
        self.assertIn(b'"recipient": "alex@team.lunadynamic.com"', first)
        self.assertIn(b'"body": "Hi"', first)
        self.assertNotIn(b"bad()", first)
        worker.receive(raw, "alex@team.lunadynamic.com")
        self.assertEqual(first.split(b'"id": ')[1][:38], call.call_args.args[0].split(b'"id": ')[1][:38])
        with self.assertRaises(ValueError):
            worker.receive(raw.replace(b"example.org", b"lunadynamic.com"), "alex@team.lunadynamic.com")

    @patch("luna_mail.call", return_value=b"abc")
    def test_files(self, call):
        self.job["files"] = [dict(size=3, id=str(uuid.uuid4()), name="report.bin")]
        raw = worker.compose(self.job)
        msg = BytesParser(policy=policy.default).parsebytes(raw)
        self.assertEqual(next(msg.iter_attachments()).get_payload(decode=True), b"abc")
        worker.receive(raw.replace(b"alex@team.lunadynamic.com", b"user@example.org"), "alex@team.lunadynamic.com")
        self.assertIn(b'filename="report.bin"', call.call_args.args[0])
        self.assertIn(b"abc", call.call_args.args[0])

    @patch("luna_mail.call")
    @patch("luna_mail.subprocess.run")
    def test_queue(self, run, call):
        for code, expected in [(0, "submitted"), (75, "queued"), (1, "failed")]:
            run.return_value.returncode = code
            self.assertEqual(worker.submit(self.job), expected)
            self.assertEqual(call.call_args.args[0]["status"], expected)
        run.side_effect = subprocess.TimeoutExpired("sendmail", 60)
        with self.assertRaises(subprocess.TimeoutExpired):
            worker.submit(self.job)
        self.assertEqual(call.call_args.args[0]["status"], "uncertain")

    def test_root_domain_is_never_hosted(self):
        with self.assertRaises(ValueError):
            worker.compose({**self.job, "from": "alex@lunadynamic.com"})
        with self.assertRaises(ValueError):
            worker.receive(b"From: client@example.org\n\nHi", "alex@lunadynamic.com")
        self.assertFalse(worker.remote("alex@team.lunadynamic.com"))
        self.assertIn(b"@team.lunadynamic.com>", worker.compose(self.job))

    def test_invalid_envelope(self):
        for address in ["-x@example.org", "alex@team.lunadynamic.com", "user@example.org\nBcc: victim@example.org"]:
            with self.assertRaises(ValueError):
                worker.compose({**self.job, "recipients": [address]})


if __name__ == "__main__":
    unittest.main()
