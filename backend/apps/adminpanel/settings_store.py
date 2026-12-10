"""Typed access to the console's knobs, with the defaults the contract names.

Every later section reads its numbers through here instead of hard-coding them,
which is what makes "adjustable thresholds" a click rather than a deploy. A row
that cannot be parsed falls back to its default: a settings screen must never be
able to take the dashboard down with a stray "abc" in a number box.
"""

from decimal import Decimal, InvalidOperation

from django.core.cache import cache

from .models import AdminSetting

# key: (default, type, label, help, group)
DEFAULTS = {
    'alert_report_pile': (3, 'int', 'Reports before content is pulled',
                          'How many different people have to report one thing before the platform hides it by '
                          'itself (a post, a comment or a marketplace listing). At 1 the first report pulls it, '
                          'and it stays hidden until a person reviews it. The switch below turns the whole rule off.',
                          'safety'),
    'alert_report_age_hours': (24, 'int', 'A report may sit unanswered for (hours)',
                               'Raises an alert when an open report is older than this.', 'safety'),
    'alert_coin_queue_hours': (24, 'int', 'A coin request may wait for (hours)',
                               'Raises an alert when a payment proof is older than this.', 'payments'),
    'alert_storage_gb': (Decimal('5'), 'dec', 'Storage alert at (GB)',
                        'Raises an alert once uploaded media passes this much space.', 'safety'),
    'alert_email_day': (100, 'int', 'Emails a day before the mail runs out',
                        'What the mail provider allows in one UTC day. The Resend free plan is 100; raise this '
                        'row when the plan changes. At or over it, the desk mails the staff seats once.',
                        'safety'),
    'alert_email_month': (3000, 'int', 'Emails a month before the mail runs out',
                          'What the mail provider allows in one calendar month. The Resend free plan is 3,000. '
                          'The same one letter per crossing, on its own row, because a plan can run out mid-month.',
                          'safety'),
    'alert_staff_lockouts': (2, 'int', 'Staff lockouts that count as a pattern',
                             'Raises an alert when this many seats lock inside an hour.', 'safety'),
    'alert_autohide_day': (10, 'int', 'Auto-hides a day that looks like a wave',
                           'Raises an alert when moderation hides this much content in 24 hours.', 'safety'),
    # Contract 6.9: the rest of the alert list. Every one of these is a sentence the
    # platform can prove from a table it already writes, or from a reporter that
    # stamps itself in `AdminPulse`, which is why "no uptime probe for N minutes"
    # and "nothing has ever reported a backup" are two different alerts, not one.
    'alert_web_stale_minutes': (10, 'int', 'No answer from the public site for (minutes)',
                                'Raises an alert when the uptime probe stops reporting. Site down.', 'safety'),
    'alert_backup_stale_hours': (26, 'int', 'No backup for (hours)',
                                 'Raises an alert when the backup job stops reporting. 26 lets a daily run be a day late.',
                                 'safety'),
    'alert_error_rate': (20, 'int', 'App errors in an hour',
                         'Raises an alert when the error reporter counts more than this in an hour.', 'safety'),
    'alert_backlog_jobs': (50, 'int', 'Jobs waiting before it is a backlog',
                           'Raises an alert when the processing queue reports more than this many jobs waiting.',
                           'safety'),
    'alert_backlog_minutes': (30, 'int', 'No word from the processing queue for (minutes)',
                              'Raises an alert when whatever transcodes uploads stops reporting in.', 'safety'),
    'alert_db_connections': (70, 'int', 'Database connections held before it is a flood',
                             'Raises an alert when the database holds this many sessions at once. The load test '
                             'found this number to be the box behind every 500 at once: hearing about it at 70 '
                             'is hearing about it while members are still reading.', 'safety'),
    'alert_signup_wave': (25, 'int', 'New accounts in an hour that looks like a wave',
                          'Raises an alert when this many accounts join inside an hour. Spam registrations arrive like that.',
                          'safety'),
    'alert_report_spike': (15, 'int', 'Reports in an hour that looks like a spike',
                           'Raises an alert when this many reports arrive inside an hour, whoever they point at.',
                           'safety'),
    'alert_login_locks': (5, 'int', 'Accounts locked at one time',
                          'Raises an alert when this many member accounts are locked out of sign-in at once.', 'safety'),
    'alert_disk_percent': (85, 'int', 'Disk used before it is a problem (%)',
                           'Raises an alert once the volume the uploads and the database sit on passes this.', 'safety'),
    'alert_db_size_mb': (2048, 'int', 'Database size that deserves attention (MB)',
                         'Raises an alert when the database grows past this much.', 'safety'),
    'alert_coin_spike': (10, 'int', 'Coin requests in an hour that is unusual',
                        'Raises an alert when this many people ask for coins inside an hour.', 'safety'),
    'alert_coin_coins_hour': (3000, 'int', 'Coins asked for in an hour that is unusual',
                              'Raises an alert when the requests in one hour add up to more coins than this.', 'safety'),
    # Contract 6.9: the spam desk. Every number here is read again by the door that
    # answers the request, so a save on this desk changes what a member meets rather
    # than only what the desk prints. Zero is not "nothing allowed": a ceiling of
    # zero is the rule switched off. `alert_report_pile`, above, is the auto-hide
    # number, one row, because two knobs that both mean "how many reports pull a
    # post" would drift apart within a month.
    #
    # The help on each line is the sentence a seat reads to know what the box does,
    # so it says who is counted (one address or one account), over how long, and
    # what happens to the request that goes past it -- in the words a person who has
    # never read this code would use.
    'spam_signup_per_hour': (3, 'int', 'Sign-ups one address may start in an hour',
                             'How many new accounts one internet address may create in an hour. Past that the '
                             'sign-up is refused until the hour is up.', 'safety'),
    'spam_login_per_minute': (10, 'int', 'Sign-in tries one account may get in a minute',
                              'How many password tries one email address may make in a minute. Past that the '
                              'sign-in is refused, even with the right password.',
                              'safety'),
    'spam_share_per_minute': (30, 'int', 'Shares one account may make in a minute',
                              'How many times one signed-in person may share in a minute. Past that the share '
                              'button refuses and the reader is told to wait. A visitor with no account is '
                              'counted by their internet address instead. Zero puts no ceiling on it.', 'safety'),
    'spam_view_per_minute': (120, 'int', 'Feed reads one account may make in a minute',
                             'How many posts and reels one signed-in person may count as watched in a minute. '
                             'Past that the watch is not counted, but the post still opens -- nobody is told '
                             'anything. A visitor with no account is counted by their internet address. Nobody '
                             'reaches this by hand. Zero puts no ceiling on it.', 'safety'),
    'spam_post_per_hour': (10, 'int', 'Posts one account may make in an hour',
                           'How many posts one account may publish in an hour. The next one is refused until the '
                           'hour rolls over.', 'safety'),
    'spam_post_per_day': (30, 'int', 'Posts one account may make in a day',
                          'How many posts one account may publish in a day, counted along with the hourly limit.',
                          'safety'),
    'spam_scheduled_posts': (3, 'int', 'Posts one account may have waiting to publish',
                             'How many posts one account can hold in the scheduler at a time. A waiting post '
                             'already spent its share of the hourly and daily limits when it was queued, so this '
                             'is only about how much of the site one person can fill with promises. Zero means '
                             'three, which is what the composer prints on screen.', 'safety'),
    'spam_schedule_per_hour': (10, 'int', 'Times one account may schedule a post in an hour',
                               'How often one account may put a post into the scheduler in an hour, counted '
                               'apart from the posts themselves. Cancelling and re-queueing spends this, so a '
                               'script cannot use the queue as a way to post without limit.', 'safety'),
    'spam_schedule_per_day': (30, 'int', 'Times one account may schedule a post in a day',
                              'The same ceiling over a day. Past it, a person can still publish right now with '
                              'the ordinary Post button.', 'safety'),
    'spam_comment_per_hour': (20, 'int', 'Comments one account may make in an hour',
                              'How many comments one account may send in an hour. This is the one that stops '
                              'the same reply pasted under every post.', 'safety'),
    'spam_follow_per_hour': (30, 'int', 'Accounts one account may follow in an hour',
                             'How many people one account may follow in an hour. Follow-and-drop accounts hit '
                             'this first.', 'safety'),
    'spam_message_per_minute': (20, 'int', 'Messages one account may send in a minute',
                                'How many private messages one account may send in a minute, to anyone. Past '
                                'that the thread answers "too many requests" until the minute is up. This is '
                                'the one that stops somebody pouring twenty lines at a person in one second. '
                                'Zero puts no ceiling on it.', 'safety'),
    # How much one person may read. The first two are the doors DRF itself counts
    # -- every API request one signed-in account, or one visitor address, may make
    # in a minute -- and they were hard-coded in settings.py until the Client asked
    # for them at the desk. The last two bound what a stranger's feed walk may ask
    # the database for. Zero is the rule switched off, as everywhere else on this
    # desk: no ceiling rather than no reading.
    'spam_read_per_minute': (600, 'int', 'Requests one account may make in a minute',
                             'Every door the member app opens -- feed pages, profiles, comments, anything a '
                             'signed-in account reads -- counts against this ceiling. Past it the app answers '
                             '"too many requests" until the minute is up. Zero puts no ceiling on it.', 'safety'),
    'spam_guest_read_per_minute': (120, 'int', 'Requests one visitor may make in a minute',
                                   'The same ceiling for a person with no account, counted by internet address '
                                   'because there is no account to count. Two hundred people on one college '
                                   'wifi share one visitor bucket, so keep this above what one busy address '
                                   'honestly looks like. Zero puts no ceiling on it.', 'safety'),
    'spam_guest_feed_rows': (30, 'int', 'Posts a visitor may walk the feed for',
                             'How far a person with no account may scroll the feed before it stops handing '
                             'them more. Signed-in members are not limited by this. Zero lets a visitor walk '
                             'the whole feed.', 'safety'),
    'spam_guest_feed_cache_seconds': (15, 'int', 'Seconds a visitor\'s first feed page is reused',
                                      'The first page of the feed for a person with no account is served to '
                                      'every visitor from one copy for this long, so a thousand strangers '
                                      'opening the site read one database query. Zero serves every visitor a '
                                      'page built fresh.', 'safety'),
    # The two hold-the-newcomer knobs ship at zero on purpose. They are the only
    # rules on this desk that can lock a genuine member out of their first post
    # without any report or blocked word behind it, so a platform switched on by
    # default would refuse people it has never seen a problem with. A seat turns
    # them on when it wants that wait; the number is enforced the moment it does.
    'spam_new_account_hours': (0, 'int', 'A new account may not post for (hours)',
                               'How long a brand-new account waits before it may post anything. At 0 it can post '
                               'the minute it signs up. At 24 a new account stays silent for its first day.',
                               'safety'),
    'spam_new_account_posts': (0, 'int', 'Posts a first-day account may make',
                               'How many posts an account may make in the first 24 hours of its life. At 0 a new '
                               'account has the same room as anybody else.', 'safety'),
    'spam_autohide': (True, 'bool', 'Pull content out of the feed on report counts alone',
                      'On: the report number above is enough to hide a post with nobody reading it. Off: every '
                      'report waits in the review queue for a person.', 'safety'),
    'spam_link_block': (True, 'bool', 'Refuse a post that carries a blocked link',
                        'On: a post containing one of the blocked domains below is refused as it is written, and '
                        'the author is told which link stopped it. Off: the list is kept but stops nothing.',
                        'safety'),
    # Contract 6.7: the coin desk. A person pays in rupees and the platform decides
    # what a Coin costs, what the smallest purchase is, and which bank account the
    # money goes to, so all three are rows, not constants, and a price change does
    # not need a deploy. The proof retention is a number too because deleting other
    # people's payment screenshots on a schedule is a promise the contract makes.
    'coin_price': (Decimal('10'), 'dec', 'Price of 1 Coin (NPR)',
                   'What the site quotes for a single Coin when a person buys one.', 'payments'),
    'coin_min_purchase': (100, 'int', 'Smallest coin purchase (Coins)',
                          'The floor a coin purchase is quoted with. Coins, not rupees.', 'payments'),
    'coin_bank_name': ('Nepal Bank Ltd', 'str', 'Bank',
                       'Printed above the account number when a person goes to pay.', 'payments'),
    'coin_bank_account': ('0120-4455-8891', 'str', 'Account number',
                          'The account the rupees are sent to.', 'payments'),
    'coin_bank_holder': ('Exposing Pvt Ltd', 'str', 'Account holder',
                         'The name the payer is told to check the account against.', 'payments'),
    'coin_qr_url': ('', 'str', 'Payment QR code',
                    'The image a person scans instead of typing the account number.', 'payments'),
    'coin_proof_days': (30, 'int', 'Keep a payment proof for (days)',
                        'Payment screenshots are deleted this many days after the request is decided.',
                        'payments'),
    # Contract 6.8: what reaches whom. The site's feed used to hard-code these ,
    # three coins for a like, five for a save, two promotions a page, so a
    # promotion that felt too aggressive was a pull request. Now they are rows, and
    # `GET /api/promotions/config/` hands the same numbers to the feed every time it
    # asks what to show.
    'algo_weight_like': (3, 'int', 'Weight of a like', 'Points a past like on this category is worth.', 'promo'),
    'algo_weight_comment': (4, 'int', 'Weight of a comment',
                            'Points a past comment on this category is worth.', 'promo'),
    'algo_weight_save': (5, 'int', 'Weight of a save', 'Points a saved post in this category is worth.', 'promo'),
    'algo_weight_share': (6, 'int', 'Weight of a share',
                          'Points a post this person sent to somebody else is worth. Rarer than a '
                          'save and a stronger endorsement, so it sits beside the follow dial.', 'promo'),
    'algo_weight_watch': (1, 'int', 'Weight of a reel watched',
                         'Points a reel this person played is worth.', 'promo'),
    'algo_weight_follow': (6, 'int', 'Weight of following the payer',
                           'Points a person who already follows this payer is worth.', 'promo'),
    'promo_weight_target': (1, 'int', 'Weight of one audience match',
                            'Points for each of age band, country and city the payer asked for '
                            'that this person actually fits.', 'promo'),
    'algo_relevance_floor': (2, 'int', 'Score that leads the paid queue',
                             'A person scoring this or above is served the campaign ahead of everybody '
                             'else. Below it they are still offered it (the reach a package promises is '
                             'mostly strangers) but only after the readers who fit, and between those ads '
                             'the better-received one goes first.',
                             'promo'),
    'promo_daily_cap': (2, 'int', 'Promotions per person per day',
                        'How often one payer may appear in a feed in a day.', 'promo'),
    'promo_repeat_limit': (3, 'int', 'Times one person may see a campaign in a day',
                           'How many showings of the same campaign one person may be handed per day.', 'promo'),
    'promo_organic_gap': (4, 'int', 'Ordinary posts between two promotions',
                          'How much of the feed a person gets before the next paid card. A feed page is '
                          'ten posts, so a number above that cannot be waited out inside one page: the '
                          'paid card then goes to the bottom of the page instead of nowhere.', 'promo'),
    'promo_global_pause': (False, 'bool', 'Pause every promotion',
                           'Stops the platform showing paid content at all, without ending any campaign.',
                           'promo'),
    # The three packages the site sells, as they were shipped. Written here as JSON
    # so a price, a run length or a reach promise is an edit and not a deploy; blank
    # means the shipped catalog still stands.
    'promo_packages': ('', 'str', 'Promotion packages (JSON)',
                       'What a campaign costs, how long it runs and how far it reaches.', 'promo'),
    # The five doors a seat can close without a deploy. Each one is enforced twice:
    # the member app greys the control, and the endpoint behind it refuses, so a
    # hand-written request gets the same answer as a greyed button. Nothing here
    # deletes content -- a closed marketplace still shows the offers it held, and a
    # person whose wallet is closed still sees the balance they already have.
    'feature_marketplace': (True, 'bool', 'Marketplace',
                            'Off: nobody may list, buy, save or open an offer. The listings that already '
                            'exist stay where they were posted, and the section shows a line saying it is '
                            'closed rather than vanishing from the site.', 'feature'),
    'feature_video': (True, 'bool', 'Video and reels',
                      'Off: no video can be uploaded and no reel can be posted. Reels already on the site '
                      'still play where they are linked, because pulling them out would empty the shelf '
                      'rather than close the door.', 'feature'),
    'feature_wallet': (True, 'bool', 'Coins and the wallet',
                       'Off: no new coin purchase can be filed and a waiting request cannot be re-paid. '
                       'Balances, history and every decision already made stay readable, and the desk '
                       'keeps approving requests that were filed before the door closed.', 'feature'),
    'feature_messages': (True, 'bool', 'Messages',
                         'Off: nobody may send a message, and the typing light stops. Every conversation '
                         'stays open to be read, so a person does not lose the answers they were given, '
                         'and staff letters still arrive.', 'feature'),
    'feature_promotion': (True, 'bool', 'Promotions',
                          'Off: no campaign can be bought and a post cannot be put behind one. Campaigns '
                          'already running keep their coins and keep running -- pause them here or end them '
                          'with the payer if they should stop.', 'feature'),
    # Contract 6.10: the size of one post. These were the member app's own hard
    # numbers, 2,000 characters, four photos, one 60-second video, which made the
    # sentence "the Admin can change the post limits" a deploy. They are rows now,
    # published at `GET /api/limits/config/` for the composer and the upload guard
    # to read; `limits.py` also says out loud when a typed number passes what the
    # server itself can accept today, so a seat is never surprised by a 413.
    'limit_text_chars': (2000, 'int', 'Characters in one post',
                         'How much a person is allowed to write above their photos.', 'platform'),
    'limit_photo_count': (4, 'int', 'Photos in one post',
                          'The attach button stops counting here.', 'platform'),
    'limit_photo_mb': (5, 'int', 'Size of one photo (MB)',
                       'A photo heavier than this is refused before it is stored.', 'platform'),
    'limit_video_count': (1, 'int', 'Videos in one post',
                          'More than one turns a post into a reel shelf, not a post.', 'platform'),
    'limit_video_seconds': (60, 'int', 'Length of one video (seconds)',
                            'The composer measures the clip and refuses past this.', 'platform'),
    'limit_video_mb': (150, 'int', 'Size of one video (MB)',
                       'The upload endpoint refuses a clip heavier than this, up to the wall it keeps '
                       'for every file.', 'platform'),
    # The wording a suspension email ends with. Contract 6.4 promises the person
    # an appeal route, and 6.6 makes these editable from the dashboard. The Client
    # handed over the platform's own boxes, so the default is an address that is read
    # rather than a placeholder on a domain nobody owns.
    'contact_email': ('contact@exposing.online', 'str', 'Contact email for enforcement notices',
                      'Printed at the foot of a suspension or warning email.', 'platform'),
    'contact_phone': ('', 'str', 'Contact phone for enforcement notices',
                      'Left out of the email when blank.', 'platform'),
    'contact_form': ('', 'str', 'Support form link',
                     'The link at the bottom of an enforcement email, instead of the site root.', 'platform'),
    # Who gets told a complaint arrived. The Client asked for this to be a setting,
    # not a constant, because the person who reads reports changes without a deploy.
    # The complaints box they supplied is the default, so a deployment that never
    # opens the console still tells someone that a report landed. Up to three seats,
    # so an admin and a moderator both learn it without anybody forwarding a thread.
    'report_inbox': ('complaints@exposing.online', 'str', 'Complaints inbox',
                     'A copy of every report is mailed to these addresses, up to three, as it '
                     'arrives. Empty keeps complaints inside the console queue.', 'platform'),
    # A coin purchase and a promotion order are money arriving, and the person who
    # clears them is not always the person who reads complaints. Empty falls back to
    # the complaints box so a deployment that filled one box is not silently mute.
    'request_inbox': ('info@exposing.online', 'str', 'Requests inbox',
                      'A coin purchase and a promotion order are mailed to these addresses, up to '
                      'three, as they arrive. Empty sends them to the complaints inbox.', 'platform'),
    # The console is deployed apart from the member site, so a letter that invites
    # somebody to sign in cannot guess its address. It is a setting for the same
    # reason the Client asked for the complaints inbox: a domain can move, and a
    # deploy should not be the only way to follow it.
    #
    # Its own hostname, not a folder on the member origin. A path is not a wall: the
    # console is where coins move and accounts are deleted, and on the member origin one
    # guessed URL plus a leaked staff password is all it takes. On admin.<site> the same
    # Django answers the same /api, so the staff session stays a cookie only that host has.
    'console_url': ('https://user-admin-user.exposing.online', 'str', 'Console address',
                    'The link a new staff seat is sent to, and the door that letter opens. '
                    'Empty sends staff letters to the member site instead.', 'platform'),
    # Contract 6.6: the wording a visitor reads the first time the site loads. The
    # Client has seven days to supply it, so the platform ships with its own line
    # rather than an empty box, and a box cleared on purpose falls back to it.
    'welcome_message': ('Welcome to Exposing, show what you are making, and see what everyone '
                        'else is making.', 'str', 'Welcome message',
                        'The sentence on the card a visitor sees first.', 'platform'),
    'tagline': ('Expose the work.', 'str', 'Tagline',
                'The short line under the welcome message and in the page title.', 'platform'),
    # The one answer on this desk that is not a line of wording. Turning it off is the
    # Client's way of saying the platform shows nothing on a first sign-in -- the boxes
    # keep their sentences, so switching it back on puts the same card out again rather
    # than an emptied one. Only the card is hidden: the open read still answers.
    'welcome_card': (True, 'bool', 'Show the welcome card',
                     'Off: nobody is shown the first-load card when they sign in, and the wording '
                     'boxes above stay written for when it is switched back on.', 'platform'),
}

GROUPS = {'safety': 'Safety and audit', 'payments': 'Coins and payments',
          'promo': 'Promotions and reach', 'platform': 'Platform settings',
          'feature': 'Features members can use'}


def _coerce(raw, kind, fallback):
    if raw is None or raw == '':
        return fallback
    try:
        if kind == 'int':
            return max(0, int(float(raw)))
        if kind == 'dec':
            value = Decimal(str(raw))
            return value if value >= 0 else fallback
        if kind == 'bool':
            return str(raw).strip().lower() in ('1', 'true', 'yes', 'on')
    except (TypeError, ValueError, InvalidOperation):
        return fallback
    return str(raw)


def defaults():
    return {key: spec[0] for key, spec in DEFAULTS.items()}


# How long one read of the whole table is reused, and the key it is reused under.
#
# `values()` sits underneath the DRF throttles, and those run on every request the
# API answers, so an uncached read here is a full-table SELECT charged to every door
# before that door's own work starts. It is also what a post publish repeats four or
# five times over through `rules`. The desks clear this key when they save, so a
# number typed at the console stands on the next request rather than the next deploy;
# the TTL is the backstop for a row written by some other door, and for a worker whose
# in-process cache the writer cannot reach, which is what a hosted tier without Redis
# runs on.
PICTURE_KEY = 'adminpanel.settings.picture'
PICTURE_TTL = 10


def _picture(stored):
    out = {}
    for key, (fallback, kind, label, help_text, group) in DEFAULTS.items():
        out[key] = {
            'key': key,
            'value': _coerce(stored.get(key), kind, fallback),
            'default': fallback,
            'set': key in stored and str(stored[key]).strip() != '',
            'type': kind,
            'label': label,
            'help': help_text,
            'group': group,
        }
    return out


def cached(rows=None):
    """Every known key at its current value, overridden rows winning.

    Pass `rows` to build the picture from rows already in hand; that path reads the
    table for itself and is deliberately not cached, because the caller is asking
    about those rows and not about the platform's current state.
    """
    if rows is not None:
        return _picture(rows)
    try:
        picture = cache.get(PICTURE_KEY)
    except Exception:  # noqa: BLE001 - a cache that cannot be read is a cache miss
        picture = None
    if picture is not None:
        return picture
    stored = {row.key: row.value for row in AdminSetting.objects.all()}
    picture = _picture(stored)
    try:
        cache.set(PICTURE_KEY, picture, PICTURE_TTL)
    except Exception:  # noqa: BLE001 - the read is correct without the reuse
        pass
    return picture


def forget_picture():
    """Drop the reused picture so the next read goes back to the table."""
    try:
        cache.delete(PICTURE_KEY)
    except Exception:  # noqa: BLE001 - the window is short enough to expire on its own
        pass


def _row_touched(*args, **kwargs):
    forget_picture()


def connect():
    """Every save of a knob ends the reused picture, whoever wrote it.

    The desks all go through `write()`, and a plain save covers it; these two are for
    the rows written by anything else: a management command, a fixture, a later
    section that saves an instance directly. A picture that outlives those is a
    console that says it saved and a server that carries on with the old number.
    `AdminSettingQuerySet.update` handles the one write that fires no signal.
    """
    from django.db.models.signals import post_delete, post_save

    post_save.connect(_row_touched, sender=AdminSetting, dispatch_uid='settings_picture_save')
    post_delete.connect(_row_touched, sender=AdminSetting, dispatch_uid='settings_picture_delete')


def lines(keys=None, group=None):
    """The knobs a desk shows, with who last turned each one and when.

    Pass the keys a screen is built from, or a group name for everything in it.
    A desk needs the provenance printed beside the box: a price a stranger could
    not tell apart from a price the Client set yesterday is a price nobody trusts.
    """
    current, rows = _cached_rows()
    out = []
    for key, item in current.items():
        if keys is not None and key not in keys:
            continue
        if group is not None and item['group'] != group:
            continue
        row = rows.get(key)
        out.append({
            **item,
            'by': row.updated_by.username if row is not None and row.updated_by else None,
            'at': row.updated_at.isoformat() if row is not None else None,
        })
    return out


def lines_group(group):
    """Every knob in one group, the shape the safety and coin desks were written against."""
    return lines(group=group)


def _cached_rows():
    """(every knob at its typed value, the rows that override them), read once per desk."""
    current = cached()
    return current, {row.key: row for row in AdminSetting.objects.filter(key__in=current)}


def values():
    return {key: item['value'] for key, item in cached().items()}


def get(key):
    item = cached().get(key)
    return item['value'] if item else None


def written(key, fallback=None):
    """What a seat actually typed, or the value the platform started with.

    `cached()` answers with the shipped default for a key nobody has opened, which
    is right for a desk and wrong for a knob the server was also booted with: the
    fallback here is that environment value, so a deploy's decision stands until a
    person at the desk says otherwise.
    """
    spec = DEFAULTS.get(key)
    if spec is None:
        return None
    row = AdminSetting.objects.filter(key=key).first()
    if row is None or str(row.value).strip() == '':
        return spec[0] if fallback is None else fallback
    return _coerce(row.value, spec[1], spec[0])


def write(actor, updates):
    """Apply {key: value} and hand back the full, typed picture.

    Each save ends the reused picture on its own (`connect`), so a number typed at a
    desk stands on the next request rather than the next deploy.
    """
    for key, value in updates.items():
        if key not in DEFAULTS:
            raise ValueError(f'Unknown setting: {key}')
        row, _ = AdminSetting.objects.get_or_create(key=key)
        row.value = '' if value is None else str(value)
        row.updated_by = actor if getattr(actor, 'pk', None) else None
        row.save(update_fields=['value', 'updated_by'])
    return cached()
