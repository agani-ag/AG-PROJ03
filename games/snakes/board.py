"""The board: a hundred squares, the ladders up and the snakes down.

A SIMPLE BOARD, ON PURPOSE. It used to be the classic layout — nine ladders and ten snakes —
and on a phone that was a tangle: snakes and ladders crossing each other over half the
board, numbers hidden under them, and three snakes long enough (87 to 24, 62 to 19, 49 to
11) to undo most of a game in one roll. It was asked to be simpler and easier, so it is now
seven ladders and five snakes, each one close to straight up or down, spread out so nothing
crosses anything, and no snake longer than about two rows. The ladders still outnumber the
snakes, which is what makes it a board people like losing on.

It is data rather than logic, and the rules and the page both take it from here: the page
is sent it with every table rather than keeping a copy of its own, so changing a snake here
changes the board everybody sees.

Squares are numbered 1 to 100. Nought is off the board, where everybody starts.
"""

LAST = 100

#: Bottom of the ladder -> top.
LADDERS = {
    2: 38, 7: 33, 21: 42, 36: 64, 51: 71, 72: 91, 80: 99,
}

#: Head of the snake -> tail.
SNAKES = {
    17: 4, 47: 26, 62: 43, 88: 67, 95: 75,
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
