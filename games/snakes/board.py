"""The board: a hundred squares, the ladders up and the snakes down.

The classic layout — nine ladders and ten snakes, the one most people grew up with. It is
data rather than logic, and the rules and the page both take it from here: the page is sent
it with every table rather than keeping a copy of its own, so changing a snake here changes
the board everybody sees.

Squares are numbered 1 to 100. Nought is off the board, where everybody starts.
"""

LAST = 100

#: Bottom of the ladder -> top.
LADDERS = {
    1: 38, 4: 14, 9: 31, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 80: 100,
}

#: Head of the snake -> tail.
SNAKES = {
    16: 6, 47: 26, 49: 11, 56: 53, 62: 19, 64: 60, 87: 24, 93: 73, 95: 75, 98: 78,
}


def lands(square):
    """Where you end up having stopped on `square`, and what took you there."""
    if square in LADDERS:
        return LADDERS[square], 'ladder'
    if square in SNAKES:
        return SNAKES[square], 'snake'
    return square, None


def _check():
    """A square cannot be both, and nothing may lead off the board or loop forever."""
    both = set(LADDERS) & set(SNAKES)
    assert not both, both
    for start, end in LADDERS.items():
        assert 1 <= start < end <= LAST, (start, end)
    for head, tail in SNAKES.items():
        assert 1 <= tail < head < LAST, (head, tail)
    ends = set(LADDERS.values()) | set(SNAKES.values())
    assert not ends & (set(LADDERS) | set(SNAKES)), 'a ladder or snake lands on another'


_check()
