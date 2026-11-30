"""Ludo, as the service sees it — the same interface every game offers.

See games/registry.py for what that interface is and why it exists.
"""
import random

from games.timing import BOARD_THINK, TURN_SECONDS  # noqa: F401  (part of the interface)

#: How long a seat this server plays takes to answer on this board. See games/timing.py.
THINK = BOARD_THINK

from . import board, rules

KEY = 'ludo'
NAME = 'Ludo'

#: Four yards, so four players at most.
MAX_SEATS = 4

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

#: For the console: what the count beside each seat is, and what it is out of.
COUNT_LABEL = 'Home'

#: Its switches on the home page's form, which carries every game's side by side. Snakes
#: and ladders also has a "six rolls again", and two boxes of one name would answer for
#: each other.
FORM_PREFIX = 'ludo_'

ACTIONS = {
    'roll': lambda state, seat, data, now, rng, opts: rules.roll(state, seat, now, rng, opts),
    'move': lambda state, seat, data, now, rng, opts: rules.move(
        state, seat, data.get('piece'), now, rng, opts),
}

#: How often a turn is simply not answered. Being reliable is a tell.
VANISH = 0.03

_SYSTEM = random.SystemRandom()


def autoplay(state, turn, now, rng=None, opts=None):
    """Nothing. A roll with no choice in it is already played out by `rules.roll`; one with
    a choice is the player's to make."""
    return state, False


def fallback(state, turn, now, rng=None, opts=None):
    """What to do if the rules refuse a move this server chose for one of its seats."""
    if state['step'] == 'move':
        return rules.move(state, turn, rules.best(state, turn, opts), now, rng, opts)
    return rules.roll(state, turn, now, rng, opts)


def describe(what, data):
    if what == 'move' and isinstance(data.get('piece'), int):
        return 'piece %d' % (data['piece'] + 1)
    return ''


def console_row(state, position):
    """How many of a seat's pieces are home, and where each of the four is."""
    pieces = (state.get('pieces') or [])
    mine = pieces[position] if position < len(pieces) else []
    return sum(1 for p in mine if p == board.HOME), [board.label(p) for p in mine]


# --------------------------------------------------------------------------- #
# The seats this server plays. One think a turn: the roll, and the choice after it.
# --------------------------------------------------------------------------- #
def think_seconds(rng=None):
    return THINK


def wanders_off(rng=None):
    return (rng or _SYSTEM).random() < VANISH


def choose(state, seat, rng=None, opts=None):
    if state['step'] == 'move':
        return {'what': 'move', 'piece': rules.best(state, seat, opts)}
    return {'what': 'roll'}


def apply(state, seat, move, now, rng=None, opts=None):
    """A person rolls and then moves without putting the phone down in between, so the
    roll and the choice after it are one answer here, not two ten-second thinks."""
    if move.get('what') == 'move':
        return rules.move(state, seat, move.get('piece'), now, rng, opts)
    state, error = rules.roll(state, seat, now, rng, opts)
    if not error and state['phase'] == 'playing' and state['turn'] == seat \
            and state['step'] == 'move':
        state, error = rules.move(state, seat, rules.best(state, seat, opts), now, rng, opts)
    return state, error
