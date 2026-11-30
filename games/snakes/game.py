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

class KindDie:
    """A die on the side of the person throwing it.

    Two kindnesses, and nothing else about the throw is touched:

      * a throw that would land on a snake's head — or leave somebody still waiting for a
        six at the start — is thrown again, up to twice;
      * with a ladder in reach and a throw that misses it, one more throw is made, and kept
        only if it climbs that ladder. It can only ever help.

    A six is still a six, and now and then the third throw is a snake anyway, so it never
    stops feeling like dice. Asked for in so many words: the person playing should win a
    good share of the time.

    Only ever handed to a roll a player made themselves (`ACTIONS`), never to the clock
    rolling for an empty chair or to a seat this server plays — which is the point. Over
    20,000 simulated games on this board, against three fair dice the person throwing this
    one won 57% of the time rather than 25%; against two, 67% rather than 33%; one against
    one, 80% rather than 50%.
    """
    RETHROWS = 2

    def __init__(self, rng, start, opts):
        self.rng, self.start, self.opts = rng or _SYSTEM, start, opts

    def _via(self, n):
        return rules.step(self.start, n, self.opts)[2]

    def randint(self, low, high):
        waiting = self.opts['six_to_start'] and self.start == 0
        n = self.rng.randint(low, high)
        for _ in range(self.RETHROWS):
            if (n == 6) if waiting else self._via(n) != 'snake':
                break
            n = self.rng.randint(low, high)
        if waiting or self._via(n) == 'ladder':
            return n
        if any(self._via(k) == 'ladder' for k in range(low, high + 1)):
            again = self.rng.randint(low, high)
            if self._via(again) == 'ladder':
                return again
        return n


def _roll(state, seat, data, now, rng, opts):
    opts = rules.options(opts)
    if opts['kind_dice'] and isinstance(state.get('at'), list) and seat < len(state['at']):
        rng = KindDie(rng, state['at'][seat], opts)
    return rules.roll(state, seat, now, rng, opts)


ACTIONS = {
    'roll': _roll,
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
