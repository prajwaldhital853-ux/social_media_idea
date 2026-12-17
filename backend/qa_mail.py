"""Read one-time codes from a controlled file-backed QA mailbox.

The API never returns a plaintext OTP. Live QA runs point Django's file-based email
backend at ``QA_MAIL_DIR`` and read the message that was actually delivered.
"""

import os
import re
import time
from email import policy
from email.parser import BytesParser
from email.utils import getaddresses
from pathlib import Path

CODE = re.compile(r'Your code:\s*(\d{6})\b', re.IGNORECASE)


def latest_code(email, *, since=0.0, timeout=30.0, interval=0.2):
    """Return the newest matching code written after ``since`` or raise TimeoutError."""
    configured = os.environ.get('QA_MAIL_DIR', '').strip()
    if not configured:
        raise RuntimeError('QA_MAIL_DIR is required; point it at Django EMAIL_FILE_PATH.')
    mailbox = Path(configured)
    wanted = email.strip().lower()
    deadline = time.monotonic() + timeout

    while True:
        messages = sorted(
            mailbox.glob('*.eml'),
            key=lambda path: path.stat().st_mtime,
            reverse=True,
        )
        for path in messages:
            try:
                if path.stat().st_mtime < since:
                    continue
                message = BytesParser(policy=policy.default).parsebytes(path.read_bytes())
            except (OSError, ValueError):
                continue
            recipients = [address.lower() for _name, address in getaddresses(message.get_all('to', []))]
            if wanted not in recipients:
                continue
            body = message.get_body(preferencelist=('plain',))
            text = body.get_content() if body is not None else ''
            match = CODE.search(str(text))
            if match:
                return match.group(1)
        if time.monotonic() >= deadline:
            raise TimeoutError(f'No OTP email for {email} appeared in {mailbox} within {timeout:g}s.')
        time.sleep(interval)
