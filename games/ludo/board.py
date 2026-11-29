"""The board: a cross of squares round four yards, and a way home up the middle of each arm.

Everything here is numbers. Fifty-two squares make the loop round the board; each colour
comes out of its yard onto its own start square, goes once round, and turns off up its own
home column — five squares of its colour — to the middle. Where a square is drawn on the
page is the page's business (static/games/ludo.js); the rules only ever need these.

A piece's place is counted from its OWN start, so the same arithmetic serves all four:

    YARD (-1)      still in the yard, waiting for a six
    0 .. 50        on the loop, that many squares past its start
    51 .. 55       in its home column
    HOME (56)      home, in the middle, finished
"""

#: Squares in the loop round the board.
TRACK = 52

#: The last square of the loop a piece stands on before it turns off for home.
LAST_ON_TRACK = 50

#: Home. A piece has to land on it exactly.
HOME = 56

YARD = -1

PIECES = 4

#: The yards, clockwise from the top left, and the colour each one is.
COLOURS = ('red', 'green', 'yellow', 'blue')

#: Where each yard's pieces come out onto the loop, counted round the loop.
STARTS = (0, 13, 26, 39)

#: The stars, eight squares on from each start. Nobody can be sent home from a star.
STARS = (8, 21, 34, 47)

SAFE = frozenset(STARTS + STARS)


def yards_for(count):
    """Which yard each seat plays from. Two players sit opposite each other, as they would
    across a real board; three take three corners in turn; four take all of them."""
    return {2: [0, 2], 3: [0, 1, 2]}.get(count, list(range(min(count, 4))))


def square(yard, place):
    """Where on the loop a piece of `yard` stands, or None if it is not on the loop."""
    if 0 <= place <= LAST_ON_TRACK:
        return (STARTS[yard] + place) % TRACK
    return None


def label(place):
    if place == YARD:
        return 'yard'
    if place == HOME:
        return 'home'
    if place > LAST_ON_TRACK:
        return 'home column %d' % (place - LAST_ON_TRACK)
    return str(place)


def _check():
    assert len(STARTS) == len(STARS) == len(COLOURS) == 4
    assert all(0 <= s < TRACK for s in SAFE)
    # Every yard's way round ends on the square just before its own start, so the column
    # home is always the turning a piece reaches after one full lap and no more.
    for yard, start in enumerate(STARTS):
        assert square(yard, LAST_ON_TRACK) == (start - 2) % TRACK


_check()
