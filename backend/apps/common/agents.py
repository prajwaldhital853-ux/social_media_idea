"""What a browser said about itself, turned into words a member recognises.

Nothing in this platform read ``HTTP_USER_AGENT`` before the sign-in letters: a trusted
device was only ever an id like ``web-4f2a9c11``, which tells the owner of the account
nothing about who is standing in it. Two honest limits come with the header. The caller
types it, so it is evidence of what a browser claimed rather than what the machine is.
And a phone's shop name is only there on Android; Safari never says whether it is an
iPhone 13 or a 15, and no desktop says anything at all.
"""

import re

# Windows 11 still reports 10.0 to every website, so that row is the true label
# rather than a version somebody forgot to bump.
_WINDOWS = {
    '10.0': 'Windows 10 or 11', '6.3': 'Windows 8.1', '6.2': 'Windows 8',
    '6.1': 'Windows 7', '6.0': 'Windows Vista', '5.1': 'Windows XP',
}
# The order is the whole work. Edge, Opera and Samsung Internet all finish their
# string with "Chrome/...", and every one of them still says "Safari" as well, so
# reading the two common names last is what keeps a letter from calling Edge Safari.
_BROWSERS = (
    ('EdgA/', 'Edge'), ('Edg/', 'Edge'), ('OPiOS/', 'Opera'), ('OPR/', 'Opera'),
    ('SamsungBrowser/', 'Samsung Internet'), ('Firefox/', 'Firefox'), ('FxiOS/', 'Firefox'),
    ('CriOS/', 'Chrome'), ('Chrome/', 'Chrome'), ('Version/', 'Safari'),
)


def _number(text, marker):
    """The first one or two digits after this token: 'Chrome/131.0.6778' gives '131.0'.

    The separator is allowed to be a dot or an underscore because Apple writes
    'OS 17_2' where everyone else writes '17.2'.
    """
    match = re.search(re.escape(marker) + r'(\d+)(?:[._](\d+))?', text)
    if not match:
        return ''
    return f'{match.group(1)}.{match.group(2)}' if match.group(2) else match.group(1)


def _browser(text):
    for marker, name in _BROWSERS:
        if marker in text:
            version = _number(text, marker)
            return f'{name} {version}' if version else name
    return 'A browser this site does not recognise'


def _system(text):
    if 'Windows NT' in text:
        # The marker carries its own space: the string reads 'Windows NT 10.0', and a
        # lookup without it found no version and called every Windows box plain
        # 'Windows', which is the one row this letter exists to get right.
        return _WINDOWS.get(_number(text, 'Windows NT '), 'Windows')
    if 'Windows Phone' in text:
        return 'Windows Phone'
    if 'iPhone' in text or 'iPad' in text or 'iPod' in text:
        version = _number(text, 'OS ')
        return f'iOS {version}' if version else 'iOS'
    if 'Mac OS X' in text:
        version = _number(text, 'Mac OS X ')
        return f'macOS {version}' if version else 'macOS'
    if 'Android' in text:
        version = _number(text, 'Android ')
        return f'Android {version}' if version else 'Android'
    if 'CrOS' in text:
        return 'ChromeOS'
    if 'Linux' in text:
        return 'Linux'
    return 'A system this site does not recognise'


def _model(text):
    """The name an Android browser hands over, which is as close to a phone model as a
    website is ever given. Empty for everything else, and for the filler tokens Chrome
    sends instead of a real device.
    """
    match = re.search(r'Android\s+[\d.]+;\s*([^;)]{1,60})', text)
    if not match:
        return ''
    name = match.group(1).split(' Build/')[0].strip()
    if len(name) <= 2 or name.lower() in ('linux', 'mobile', 'wap', 'united states'):
        return ''
    return name[:60]


def _device(text):
    """The shape of the machine, which is the line a person checks first."""
    if 'iPad' in text:
        return 'iPad'
    if 'iPhone' in text or 'iPod' in text:
        return 'iPhone'
    if 'Android' in text:
        return 'Android phone' if 'Mobile' in text else 'Android tablet'
    if 'Windows Phone' in text:
        return 'Windows phone'
    if 'Macintosh' in text:
        return 'Mac computer'
    if 'PlayStation' in text or 'Xbox' in text or 'Nintendo' in text:
        return 'Game console'
    if 'TV' in text:
        return 'Television'
    if 'X11' in text or 'Windows NT' in text or 'CrOS' in text:
        return 'Computer'
    if 'Mobile' in text:
        return 'Phone'
    if 'Linux' in text:
        return 'Phone or tablet'
    return 'A device this site does not recognise'


def describe(user_agent):
    """The lines a sign-in letter reads out, from whatever the browser sent.

    An absent header is its own answer. A real browser always sends one, so a request
    with none attached is a program, and saying so is worth more to the owner than a
    row of blanks.
    """
    text = (user_agent or '').strip()[:400]
    if not text:
        return {'device': 'A program with no browser name', 'model': '', 'system': '', 'browser': ''}
    return {'device': _device(text), 'model': _model(text), 'system': _system(text), 'browser': _browser(text)}
