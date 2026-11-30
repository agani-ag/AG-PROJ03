"""Bringing people to a table: the QR code, the link it holds, and the WhatsApp button.

The QR code is drawn by our own encoder (games/qr.py), so it is read back here by a reader
written separately from it, straight from the standard: the format bits are checked, the mask
is taken off, the codewords are walked out of the zig-zag, every block's correction is checked
against its data, and the text is decoded. A code that passes that is a code a camera reads —
which was also checked once against an independent decoder in a real browser while it was
being written.
"""
import re
from pathlib import Path
from urllib.parse import quote, unquote

from django.conf import settings as django_settings
from django.test import TestCase
from django.urls import reverse

from games import qr, service
from games.models import Room
from games.tests_snakes import STATIC
from games.tests_table import player, sign_in

TEMPLATES = Path(django_settings.BASE_DIR) / 'games' / 'templates' / 'games' / 'user'

# Everything the reader needs from the standard is written out again here rather than taken
# from the encoder, so a mistake in one of the encoder's tables cannot hide behind itself.
# Level M, versions 1 to 10: total codewords, correction codewords per block, and blocks.
TOTAL = (None, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346)
ECC = (None, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26)
BLOCKS = (None, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5)

# GF(256) with the standard's polynomial, by log and antilog tables.
EXP, LOG = [0] * 512, [0] * 256
_v = 1
for _i in range(255):
    EXP[_i], LOG[_v] = _v, _i
    _v <<= 1
    if _v & 0x100:
        _v ^= 0x11D
for _i in range(255, 512):
    EXP[_i] = EXP[_i - 255]


def _gf(a, b):
    return 0 if a == 0 or b == 0 else EXP[LOG[a] + LOG[b]]


def clean(codeword, correction):
    """A Reed-Solomon codeword is clean when it vanishes at each of the generator's roots."""
    for j in range(correction):
        value = 0
        for c in codeword:
            value = _gf(value, EXP[j]) ^ c
        if value:
            return False
    return True


# The eight masks.
MASKS = (
    lambda x, y: (x + y) % 2 == 0, lambda x, y: y % 2 == 0, lambda x, y: x % 3 == 0,
    lambda x, y: (x + y) % 3 == 0, lambda x, y: (x // 3 + y // 2) % 2 == 0,
    lambda x, y: (x * y) % 2 + (x * y) % 3 == 0,
    lambda x, y: ((x * y) % 2 + (x * y) % 3) % 2 == 0,
    lambda x, y: ((x + y) % 2 + (x * y) % 3) % 2 == 0,
)


def read(rows):
    """Decode a QR code matrix the way a scanner does, failing loudly at any step."""
    size = len(rows)
    version = (size - 17) // 4
    assert size == version * 4 + 17 and 1 <= version <= qr.MAX_VERSION, size

    def dark(x, y):
        return rows[y][x]

    # The format: fifteen bits round the top-left finder.
    places = [(8, i) for i in range(6)] + [(8, 7), (8, 8), (7, 8)] \
        + [(14 - i, 8) for i in range(9, 15)]
    bits = sum(dark(x, y) << i for i, (x, y) in enumerate(places)) ^ 0x5412
    data, check = bits >> 10, bits & 0x3FF
    rem = data
    for _ in range(10):
        rem = (rem << 1) ^ ((rem >> 9) * 0x537)
    assert rem & 0x3FF == check, 'the format bits do not check out'
    level, mask = data >> 3, data & 7
    assert level == 0, 'not error correction level M'
    # And the second copy, split between the other two finders, says the same.
    second = [(size - 1 - i, 8) for i in range(8)] + [(8, size - 15 + i) for i in range(8, 15)]
    assert sum(dark(x, y) << i for i, (x, y) in enumerate(second)) ^ 0x5412 == bits
    assert dark(8, size - 8), 'the always-dark module is light'

    fixed = qr._Code(version).fixed          # where the patterns are, not what they hold
    for cx, cy in ((3, 3), (size - 4, 3), (3, size - 4)):
        for d in range(-3, 4):               # every finder's outer ring is dark
            assert dark(cx + d, cy - 3) and dark(cx + d, cy + 3)
            assert dark(cx - 3, cy + d) and dark(cx + 3, cy + d)

    stream, right = [], size - 1
    while right >= 1:
        if right == 6:
            right = 5
        for vert in range(size):
            for j in range(2):
                x = right - j
                y = size - 1 - vert if ((right + 1) & 2) == 0 else vert
                if not fixed[y][x]:
                    stream.append(dark(x, y) ^ MASKS[mask](x, y))
        right -= 2
    raw = TOTAL[version]
    assert len(stream) // 8 == raw, 'the wrong number of codewords for this version'
    words = [int(''.join('1' if b else '0' for b in stream[i * 8:i * 8 + 8]), 2)
             for i in range(raw)]

    blocks_n, ecc = BLOCKS[version], ECC[version]
    short_n, short_len = blocks_n - raw % blocks_n, raw // blocks_n
    lengths = [short_len - ecc + (0 if i < short_n else 1) for i in range(blocks_n)]
    blocks, k = [[] for _ in range(blocks_n)], 0
    for i in range(max(lengths)):
        for j in range(blocks_n):
            if i < lengths[j]:
                blocks[j].append(words[k])
                k += 1
    corrections = [[] for _ in range(blocks_n)]
    for i in range(ecc):
        for j in range(blocks_n):
            corrections[j].append(words[k])
            k += 1
    assert k == raw
    for block, correction in zip(blocks, corrections):
        assert clean(block + correction, ecc), 'a block fails its correction'

    bits = ''.join(format(b, '08b') for block in blocks for b in block)
    assert bits[:4] == '0100', 'not byte mode'
    width = 8 if version <= 9 else 16
    count = int(bits[4:4 + width], 2)
    end = 4 + width + count * 8
    body = bits[4 + width:end]
    # Then up to four zero bits, zeros to the byte, and the two pad bytes taking turns.
    pad_from = -(-min(end + 4, len(bits)) // 8)
    assert set(bits[end:pad_from * 8]) <= {'0'}, 'the terminator is not zeros'
    pads = [int(bits[i:i + 8], 2) for i in range(pad_from * 8, len(bits), 8)]
    assert pads == [(0xEC, 0x11)[i % 2] for i in range(len(pads))], 'the pad bytes are wrong'
    return bytes(int(body[i:i + 8], 2) for i in range(0, len(body), 8)).decode('utf-8')


class TheCodeTests(TestCase):

    def test_a_table_link_reads_back(self):
        url = 'https://microman3000.pythonanywhere.com/games/t/XN2CN'
        rows = qr.matrix(url)
        self.assertEqual(len(rows), 33, 'a table link should be version 4')
        self.assertEqual(read(rows), url)

    def test_every_version_reads_back_at_its_fullest(self):
        """The edges are where an encoder goes wrong: the last byte a version holds, and the
        first that pushes it to the next — blocks of two lengths start at version 5, and
        the version information appears at 7."""
        for version in range(1, qr.MAX_VERSION + 1):
            full = qr._data_codewords(version) - (2 if version <= 9 else 3)
            for text in ('x' * full, 'y' * (full + 1)):
                if len(text) > qr._data_codewords(qr.MAX_VERSION) - 3:
                    continue
                with self.subTest(version=version, length=len(text)):
                    rows = qr.matrix(text)
                    self.assertEqual(read(rows), text)
                    expected = version if len(text) == full else version + 1
                    self.assertEqual((len(rows) - 17) // 4, expected)

    def test_any_text_reads_back(self):
        for text in ('A', 'HELLO', 'Ünïcödé — tea ☕', 'http://localhost:8000/games/t/ABCDE'):
            with self.subTest(text=text):
                self.assertEqual(read(qr.matrix(text)), text)

    def test_too_long_is_said_rather_than_drawn_wrong(self):
        with self.assertRaises(qr.TooLong):
            qr.matrix('x' * 400)

    def test_the_drawing_has_its_quiet_zone_and_hard_edges(self):
        svg = qr.svg('HELLO', label='A "test" <label>')
        self.assertIn('viewBox="-4 -4 29 29"', svg)
        self.assertIn('shape-rendering="crispEdges"', svg)
        self.assertIn('fill="#ffffff"', svg)
        self.assertIn('aria-label="A &quot;test&quot; &lt;label&gt;"', svg)
        self.assertNotIn('<label>', svg)


class TheLinkTests(TestCase):
    """/games/t/CODE: opening it while a table is filling IS sitting down."""

    def setUp(self):
        self.host = player('Meena', 'meena@example.com')
        self.room = service.make_room(self.host, game_key='ludo')
        self.url = reverse('games_invite', args=[self.room.code])

    def test_somebody_new_is_asked_their_name_and_comes_back_to_sit_down(self):
        reply = self.client.get(self.url)
        self.assertEqual(reply.status_code, 302)
        self.assertEqual(reply['Location'], reverse('games_join') + '?next=' + self.url)
        reply = self.client.post(reverse('games_join'),
                                 {'what': 'guest', 'name': 'Priya', 'next': self.url})
        self.assertEqual(reply['Location'], self.url)
        reply = self.client.get(self.url)
        self.assertRedirects(reply, reverse('games_room', args=[self.room.code]),
                             fetch_redirect_response=False)
        self.assertEqual([s.name for s in self.room.seats.order_by('position')],
                         ['Meena', 'Priya'])

    def test_a_signed_in_player_sits_straight_down(self):
        player()
        sign_in(self.client)
        reply = self.client.get(self.url)
        self.assertRedirects(reply, reverse('games_room', args=[self.room.code]),
                             fetch_redirect_response=False)
        self.assertEqual(self.room.seats.count(), 2)

    def test_opening_it_twice_does_not_sit_you_down_twice(self):
        player()
        sign_in(self.client)
        self.client.get(self.url)
        self.client.get(self.url)
        self.assertEqual(self.room.seats.count(), 2)

    def test_the_code_is_not_fussy_about_case(self):
        player()
        sign_in(self.client)
        self.client.get(reverse('games_invite', args=[self.room.code.lower()]))
        self.assertEqual(self.room.seats.count(), 2)

    def test_once_it_has_started_it_says_so_and_seats_nobody(self):
        service.fill(self.room, 2)
        service.start(self.room)
        player()
        sign_in(self.client)
        reply = self.client.get(self.url)
        self.assertEqual(reply.status_code, 200)
        self.assertContains(reply, 'already started')
        self.assertContains(reply, 'Back to Tables')
        self.assertEqual(self.room.seats.count(), 2)

    def test_a_full_table_says_so(self):
        service.fill(self.room, 4)
        player()
        sign_in(self.client)
        self.assertContains(self.client.get(self.url), 'That table is full.')
        self.assertEqual(self.room.seats.count(), 4)

    def test_a_finished_table_says_so(self):
        service.close(self.room)
        player()
        sign_in(self.client)
        self.assertContains(self.client.get(self.url), 'That table has finished.')

    def test_no_such_table(self):
        player()
        sign_in(self.client)
        reply = self.client.get(reverse('games_invite', args=['ZZZZZ']))
        self.assertEqual(reply.status_code, 404)
        self.assertContains(reply, 'no table with that code', status_code=404)

    def test_it_seats_nobody_from_another_site(self):
        """Sitting down on a GET is only safe because the session cookie travels on a link
        somebody followed and never on an image or frame another site put in a page. If
        this setting changes, that view has to become a form."""
        self.assertEqual(django_settings.SESSION_COOKIE_SAMESITE, 'Lax')


class TheLobbyHandsItOutTests(TestCase):

    def setUp(self):
        self.me = player()
        sign_in(self.client)

    def lobby(self, game_key):
        room = service.make_room(self.me, game_key=game_key)
        page = self.client.get(reverse('games_room', args=[room.code])).content.decode()
        return room, page, 'http://testserver' + reverse('games_invite', args=[room.code])

    def test_every_game_shows_the_code_the_link_and_whatsapp(self):
        for game_key in ('uno', 'snakes', 'ludo'):
            with self.subTest(game=game_key):
                room, page, url = self.lobby(game_key)
                # The QR on the page is the code for the link, exactly.
                self.assertIn(qr.svg(url, label='Scan to join table %s' % room.code), page)
                self.assertIn('data-share="%s"' % url, page)
                wa = re.search(r'href="(https://wa\.me/\?text=[^"]+)"', page).group(1)
                self.assertIn(url, unquote(wa))
                self.assertIn(quote(url, safe=''), wa)

    def test_the_drawn_code_on_the_page_reads_back_as_the_link(self):
        room, page, url = self.lobby('uno')
        rows = qr.matrix(url)
        self.assertEqual(read(rows), url)

    def test_the_whatsapp_message_says_what_and_whose(self):
        room, page, url = self.lobby('snakes')
        wa = unquote(re.search(r'href="https://wa\.me/\?text=([^"]+)"', page).group(1))
        self.assertIn('Snakes & Ladders', wa)
        self.assertIn('Anand', wa)


class ScanningTests(TestCase):

    def test_the_scan_button_waits_for_the_script_to_say_it_can(self):
        page = (TEMPLATES / 'home.html').read_text(encoding='utf-8')
        tag = re.search(r'<button[^>]*data-scan[^>]*>', page).group(0)
        self.assertIn('hidden', tag)
        js = (STATIC / 'user.js').read_text(encoding='utf-8')
        self.assertIn('"BarcodeDetector" in window', js)

    def test_it_only_ever_follows_our_own_table_links(self):
        """A QR code can say anything. The scanner goes to one of this site's tables or
        nowhere — never to whatever address the camera happened to see."""
        js = (STATIC / 'user.js').read_text(encoding='utf-8')
        body = js[js.index('function tableIn('):js.index('function scanForATable(')]
        self.assertIn('url.origin !== location.origin', body)
        self.assertIn('url.pathname.indexOf(base) !== 0', body)
        scan = js[js.index('function scanForATable('):]
        self.assertIn('location.href = base + code', scan)
        self.assertNotIn('location.href = codes', scan)
