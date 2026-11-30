"""Snakes and ladders, as the service sees it — the same interface every game offers.

See games/registry.py for what that interface is and why it exists.
"""
import random

from games.timing import BOARD_THINK, TURN_SECONDS  # noqa: F401  (part of the interface)

#: How long a seat this server plays takes to answer on this board. See games/timing.py.
THINK = BOARD_THINK

from . import rules

KEY = 'snakes'
NAME = 'Snakes & Ladders'

DEFAULTS = rules.DEFAULTS
options = rules.options
at = rules._at
due = rules._due
new_round = rules.new_round
round_points = rules.round_points
tick = rules.tick
stuck_seat = rules.stuck_seat
view = rules.view

#: What a table can be played to. A round is worth one win, so these are wins.
TARGETS = (0, 3, 5)

#: For the console: what the count beside each seat is.
COUNT_LABEL = 'Square'

ACTIONS = {
    'roll': lambda state, seat, data, now, rng, opts: rules.roll(state, seat, now, rng, opts),
}

#: How often a turn is simply not answered. Being reliable is a tell.
VANISH = 0.03

_SYSTEM = random.SystemRandom()


def autoplay(state, turn, now, rng=None, opts=None):
    """Nothing. Rolling is the whole of a turn here, and taking that tap away would take the
    game with it. A turn nobody takes is rolled for by the clock instead (`rules.tick`)."""
    return state, False


def fallback(state, turn, now, rng=None, opts=None):
    """What to do if the rules refuse a move this server chose for one of its seats."""
    return rules.roll(state, turn, now, rng, opts)


def describe(what, data):
    return ''


def console_row(state, position):
    """The square a seat is standing on, and nothing held."""
    squares = state.get('at') or []
    return (squares[position] if position < len(squares) else 0), []


# --------------------------------------------------------------------------- #
# The seats this server plays. There is only ever one move, so there is no choosing.
# --------------------------------------------------------------------------- #
def think_seconds(rng=None):
    return THINK


def wanders_off(rng=None):
    return (rng or _SYSTEM).random() < VANISH


def choose(state, seat, rng=None, opts=None):
    return {'what': 'roll'}


def apply(state, seat, move, now, rng=None, opts=None):
    return rules.roll(state, seat, now, rng, opts)
