"""A QR code, drawn here: no library, no image, no request to anybody else's server.

Enough of the standard for the one thing this module needs — a link to a table that a phone's
camera can open — and nothing more: byte mode, error correction level M (a code that still
scans with an eighth of it smudged or glared), versions 1 to 10, every mask tried and the
best kept. The arithmetic follows ISO/IEC 18004; the shape of it follows Project Nayuki's
reference implementation, which is the clearest account of the standard there is.

    matrix(text)  ->  rows of True (dark) and False (light), quiet zone not included
    svg(text)     ->  an <svg> to drop straight into a page

A link to a table is about fifty characters, which is version 4: thirty-three modules a
side, about four pixels each at the size it is drawn — large enough to scan from across a
table, small enough to sit beside the code it stands for.
"""

#: Error correction level M: its two format bits, then, for versions 1 to 10, the codewords
#: of correction in each block and how many blocks the data is split into.
_ECL_BITS = 0
_ECC_PER_BLOCK = (None, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26)
_BLOCKS = (None, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5)
MAX_VERSION = 10


class TooLong(ValueError):
    """More than a version 10 code holds at level M — some two hundred characters."""


# --------------------------------------------------------------------------- #
# Reed-Solomon over GF(2^8), the field the standard uses (x^8 + x^4 + x^3 + x^2 + 1)
# --------------------------------------------------------------------------- #
def _multiply(x, y):
    z = 0
    for i in reversed(range(8)):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        z ^= ((y >> i) & 1) * x
    return z


def _divisor(degree):
    result = [0] * (degree - 1) + [1]
    root = 1
    for _ in range(degree):
        for j in range(degree):
            result[j] = _multiply(result[j], root)
            if j + 1 < degree:
                result[j] ^= result[j + 1]
        root = _multiply(root, 0x02)
    return result


def _remainder(data, divisor):
    result = [0] * len(divisor)
    for byte in data:
        factor = byte ^ result.pop(0)
        result.append(0)
        for i, coefficient in enumerate(divisor):
            result[i] ^= _multiply(coefficient, factor)
    return result


# --------------------------------------------------------------------------- #
# Capacity
# --------------------------------------------------------------------------- #
def _raw_modules(version):
    """Modules left for data and correction once every fixed pattern is drawn."""
    result = (16 * version + 128) * version + 64
    if version >= 2:
        count = version // 7 + 2
        result -= (25 * count - 10) * count - 55
        if version >= 7:
            result -= 36
    return result


def _data_codewords(version):
    return _raw_modules(version) // 8 - _ECC_PER_BLOCK[version] * _BLOCKS[version]


def _alignment_positions(version, size):
    if version == 1:
        return []
    count = version // 7 + 2
    step = (version * 8 + count * 3 + 5) // (count * 4 - 4) * 2
    return [6] + sorted(size - 7 - i * step for i in range(count - 1))


# --------------------------------------------------------------------------- #
# The code itself
# --------------------------------------------------------------------------- #
class _Code:

    def __init__(self, version):
        self.version = version
        self.size = version * 4 + 17
        self.dark = [[False] * self.size for _ in range(self.size)]
        self.fixed = [[False] * self.size for _ in range(self.size)]
        self._draw_fixed()

    def _set(self, x, y, dark):
        self.dark[y][x] = dark
        self.fixed[y][x] = True

    def _draw_fixed(self):
        size = self.size
        for i in range(size):                       # the timing lines
            self._set(6, i, i % 2 == 0)
            self._set(i, 6, i % 2 == 0)
        for cx, cy in ((3, 3), (size - 4, 3), (3, size - 4)):     # the three finders
            for dy in range(-4, 5):
                for dx in range(-4, 5):
                    x, y = cx + dx, cy + dy
                    if 0 <= x < size and 0 <= y < size:
                        self._set(x, y, max(abs(dx), abs(dy)) not in (2, 4))
        spots = _alignment_positions(self.version, size)
        last = len(spots) - 1
        for i, ay in enumerate(spots):
            for j, ax in enumerate(spots):
                if (i, j) in ((0, 0), (0, last), (last, 0)):
                    continue                        # those corners are finders
                for dy in range(-2, 3):
                    for dx in range(-2, 3):
                        self._set(ax + dx, ay + dy, max(abs(dx), abs(dy)) != 1)
        self._draw_format(0)                        # reserved now, written for real later
        if self.version >= 7:
            rem = self.version
            for _ in range(12):
                rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
            bits = self.version << 12 | rem
            for i in range(18):
                bit = (bits >> i) & 1 == 1
                a, b = size - 11 + i % 3, i // 3
                self._set(a, b, bit)
                self._set(b, a, bit)

    def _draw_format(self, mask):
        data = _ECL_BITS << 3 | mask
        rem = data
        for _ in range(10):
            rem = (rem << 1) ^ ((rem >> 9) * 0x537)
        bits = (data << 10 | rem) ^ 0x5412

        def bit(i):
            return (bits >> i) & 1 == 1

        size = self.size
        for i in range(6):
            self._set(8, i, bit(i))
        self._set(8, 7, bit(6))
        self._set(8, 8, bit(7))
        self._set(7, 8, bit(8))
        for i in range(9, 15):
            self._set(14 - i, 8, bit(i))
        for i in range(8):
            self._set(size - 1 - i, 8, bit(i))
        for i in range(8, 15):
            self._set(8, size - 15 + i, bit(i))
        self._set(8, size - 8, True)                # the one module that is always dark

    def place(self, codewords):
        """Lay the codewords out in the zig-zag the standard reads them back in."""
        size, i = self.size, 0
        total = len(codewords) * 8
        right = size - 1
        while right >= 1:
            if right == 6:
                right = 5                           # the vertical timing line is skipped
            for vert in range(size):
                for j in range(2):
                    x = right - j
                    upward = ((right + 1) & 2) == 0
                    y = size - 1 - vert if upward else vert
                    if not self.fixed[y][x] and i < total:
                        self.dark[y][x] = (codewords[i >> 3] >> (7 - (i & 7))) & 1 == 1
                        i += 1
            right -= 2

    def apply_mask(self, mask):
        for y in range(self.size):
            for x in range(self.size):
                if not self.fixed[y][x] and _MASKS[mask](x, y):
                    self.dark[y][x] = not self.dark[y][x]

    def penalty(self):
        """How hard the code is to read: long runs, solid blocks, things that look like a
        finder, and too much of one colour. The lowest of the eight masks wins."""
        size, dark, score = self.size, self.dark, 0
        lines = [row for row in dark] + [[dark[y][x] for y in range(size)] for x in range(size)]
        finder = '10111010000'
        for line in lines:
            run, colour = 1, line[0]
            for value in line[1:]:
                if value == colour:
                    run += 1
                else:
                    if run >= 5:
                        score += run - 2
                    run, colour = 1, value
            if run >= 5:
                score += run - 2
            text = ''.join('1' if v else '0' for v in line)
            for pattern in (finder, finder[::-1]):
                start = text.find(pattern)
                while start != -1:
                    score += 40
                    start = text.find(pattern, start + 1)
        for y in range(size - 1):
            for x in range(size - 1):
                colour = dark[y][x]
                if colour == dark[y][x + 1] == dark[y + 1][x] == dark[y + 1][x + 1]:
                    score += 3
        total = sum(sum(row) for row in dark)
        share = total * 20 // (size * size)
        score += abs(share - 10) * 10
        return score


_MASKS = (
    lambda x, y: (x + y) % 2 == 0,
    lambda x, y: y % 2 == 0,
    lambda x, y: x % 3 == 0,
    lambda x, y: (x + y) % 3 == 0,
    lambda x, y: (x // 3 + y // 2) % 2 == 0,
    lambda x, y: x * y % 2 + x * y % 3 == 0,
    lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0,
    lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0,
)


def _codewords(data, version):
    """The data, padded to the version's capacity, split into blocks, each block given its
    correction, and all of it interleaved the way the standard lays it down."""
    capacity = _data_codewords(version)
    count_bits = 8 if version <= 9 else 16
    bits = [0, 1, 0, 0]                                         # byte mode
    bits += [(len(data) >> i) & 1 for i in reversed(range(count_bits))]
    for byte in data:
        bits += [(byte >> i) & 1 for i in reversed(range(8))]
    bits += [0] * min(4, capacity * 8 - len(bits))              # the terminator
    bits += [0] * (-len(bits) % 8)
    out = [int(''.join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    pad = 0xEC
    while len(out) < capacity:
        out.append(pad)
        pad ^= 0xEC ^ 0x11

    blocks_n, ecc_len = _BLOCKS[version], _ECC_PER_BLOCK[version]
    raw = _raw_modules(version) // 8
    short_n = blocks_n - raw % blocks_n
    short_len = raw // blocks_n
    divisor = _divisor(ecc_len)
    blocks, k = [], 0
    for i in range(blocks_n):
        size = short_len - ecc_len + (0 if i < short_n else 1)
        chunk = out[k:k + size]
        k += size
        ecc = _remainder(chunk, divisor)
        if i < short_n:
            chunk = chunk + [0]                     # a gap where a long block has one more
        blocks.append(chunk + ecc)
    result = []
    for i in range(len(blocks[0])):
        for j, block in enumerate(blocks):
            if i != short_len - ecc_len or j >= short_n:
                result.append(block[i])
    return result


def matrix(text):
    """The code for `text`, as rows of booleans — dark is True. No quiet zone."""
    data = text.encode('utf-8')
    for version in range(1, MAX_VERSION + 1):
        count_bits = 8 if version <= 9 else 16
        if 4 + count_bits + 8 * len(data) <= _data_codewords(version) * 8:
            break
    else:
        raise TooLong(text)
    codewords = _codewords(data, version)
    best, best_score = None, None
    for mask in range(8):
        code = _Code(version)
        code.place(codewords)
        code.apply_mask(mask)
        code._draw_format(mask)
        score = code.penalty()
        if best is None or score < best_score:
            best, best_score = code, score
    return best.dark


def svg(text, label=None):
    """An <svg> of the code with its four-module quiet zone, light on dark ink.

    One path: each run of dark modules along a row is one rectangle in it. Crisp edges, so a
    phone that draws it at a size that is not a whole number of pixels per module still draws
    hard squares rather than blurred ones, which is what a camera needs.
    """
    rows = matrix(text)
    size = len(rows)
    parts = []
    for y, row in enumerate(rows):
        x = 0
        while x < size:
            if row[x]:
                start = x
                while x < size and row[x]:
                    x += 1
                parts.append('M%d %dh%dv1h-%dz' % (start, y, x - start, x - start))
            else:
                x += 1
    quiet = 4
    box = size + 2 * quiet
    title = '<title>%s</title>' % _escape(label) if label else ''
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="%d %d %d %d" '
            'shape-rendering="crispEdges" role="img"%s>%s'
            '<rect x="%d" y="%d" width="%d" height="%d" fill="#ffffff"/>'
            '<path fill="#141822" d="%s"/></svg>'
            % (-quiet, -quiet, box, box,
               ' aria-label="%s"' % _escape(label) if label else '', title,
               -quiet, -quiet, box, box, ''.join(parts)))


def _escape(text):
    return (str(text).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
            .replace('"', '&quot;'))
