"""Snakes and ladders: the whole game, as plain data in and plain data out.

Nothing here knows about Django, a database, a request, or which seats are played by the
server. It is the same arrangement as games/uno/rules.py and for the same reasons: it can be
tested in microseconds, and the one thing that decides what a browser may know is `view`.

There are no decisions in this game. Every turn is a roll, and the dice decide everything
after it. That makes the interesting parts the edges — the six that rolls again, the last
few squares where a roll can be too big, the turn that runs out while somebody has put
their phone down — and those are what most of this file is about.

NOBODY EVER GOES BACKWARDS NEAR 100. The printed rule bounces an overshoot back off the end
by the difference, and it was taken out because it was asked to be: a piece on 97 rolling a
five walked to 100 and then back down to 98, onto a snake, and to a child that is the game
cheating. A roll past 100 now wins; with `exact_finish` on, it leaves you where you are.

Everything in a state is a list indexed by seat position: `at`, `misses`.
"""
import random
from datetime import datetime, timedelta

from games.timing import MISSES_BEFORE_TAKEOVER, TURN_SECONDS

from . import board

#: Sixes in a row before the turn passes anyway. Without a cap a run of luck is a turn that
#: never ends, and everybody else watches somebody else's piece for a minute.
MAX_SIXES = 3

#: The arguments people have, and what the box says.
DEFAULTS = {
    'six_again': True,       # a six rolls again
    # OFF: roll past 100 and you have still reached it. On, you need the exact number, and
    # a roll that is too big leaves you where you are — never back down the board.
    'exact_finish': False,
    'six_to_start': False,   # nobody moves onto the board until they have rolled a six
    # ON. A player's own roll that would land on a snake's head is thrown again, up to
    # twice. Read where a player's move comes in (games/snakes/game.py), never here — the
    # rules roll whatever die they are handed.
    'kind_dice': True,
}

_SYSTEM = random.SystemRandom()


def options(given=None):
    """The room's toggles, with anything missing filled in from the box."""
    out = dict(DEFAULTS)
    out.update({k: bool(v) for k, v in (given or {}).items() if k in DEFAULTS})
    return out


# --------------------------------------------------------------------------- #
# Time, kept at the edges
# --------------------------------------------------------------------------- #
def _at(when):
    return when.isoformat() if when else None


def _due(stamp, now):
    """True when `now` has reached a stored deadline. A missing deadline is never due."""
    return bool(stamp) and now >= datetime.fromisoformat(stamp)


# --------------------------------------------------------------------------- #
# A round
# --------------------------------------------------------------------------- #
def new_round(seats, now, rng=None, opts=None):
    """Everybody off the board, and a random seat to go first."""
    rng = rng or _SYSTEM
    count = len(seats)
    state = {
        'game': 'snakes',
        'phase': 'playing',
        'seats': list(seats),
        'at': [0] * count,
        'turn': rng.randrange(count),
        'turn_until': None,
        'think_until': None,
        'misses': [0] * count,
        'sixes': 0,
        'winner': None,
        'last': None,
        'moves': 0,
        'log': [],
    }
    _start_turn(state, now)
    return state


def _start_turn(state, now):
    state['turn_until'] = _at(now + timedelta(seconds=TURN_SECONDS))


def _pass(state, now):
    state['turn'] = (state['turn'] + 1) % len(state['seats'])
    state['sixes'] = 0
    _start_turn(state, now)


def _say(state, text):
    state['log'] = (state['log'] + [text])[-30:]


def step(start, rolled, opts):
    """Where a roll of `rolled` from `start` comes to rest, and how it got there.

    Returns `(landed, to, via, short)`: the square the dice reached, the square you end on
    after any ladder or snake, which of the two it was, and whether the roll was too big to
    use — which only happens with an exact finish, and leaves you exactly where you were.
    Pure arithmetic, so the page can be told exactly what to draw.
    """
    target = start + rolled
    if target > board.LAST:
        if opts['exact_finish']:
            return start, start, None, True
        target = board.LAST
    to, via = board.lands(target)
    return target, to, via, False


def roll(state, seat, now, rng=None, opts=None, forced=False):
    """Roll for `seat`. Returns `(state, error)`.

    `forced` is the clock rolling for somebody whose turn ran out. It moves them exactly as a
    roll of their own would — standing still would let a phone left on a table hold the game
    up for ever — but it does not count as them having been there.
    """
    rng, opts = rng or _SYSTEM, options(opts)
    if state['phase'] != 'playing':
        return state, 'That round is over.'
    if seat != state['turn']:
        return state, 'It is not your turn.'

    rolled = rng.randint(1, 6)
    start = state['at'][seat]
    last = {'seat': seat, 'roll': rolled, 'from': start, 'landed': start, 'to': start,
            'via': None, 'short': False, 'again': False, 'waiting': False,
            'forced': forced}

    if opts['six_to_start'] and start == 0 and rolled != 6:
        # Still waiting at the start. The roll is shown — it is the whole of the turn — and
        # the next seat goes.
        last['waiting'] = True
        _say(state, 'Rolled %d — still waiting for a six' % rolled)
        state['last'] = last
        state['moves'] += 1
        _pass(state, now)
        return state, None

    landed, to, via, short = step(start, rolled, opts)
    state['at'][seat] = to
    last.update(landed=landed, to=to, via=via, short=short)
    _say(state, 'Rolled %d to %d%s' % (rolled, to,
                                       ' up a ladder' if via == 'ladder' else
                                       ' down a snake' if via == 'snake' else ''))

    if to == board.LAST:
        state['phase'] = 'over'
        state['winner'] = seat
        state['turn_until'] = None
        state['think_until'] = None
        state['last'] = last
        state['moves'] += 1
        return state, None

    if opts['six_again'] and rolled == 6 and state['sixes'] + 1 < MAX_SIXES:
        state['sixes'] += 1
        last['again'] = True
        _start_turn(state, now)              # a fresh thirty seconds for the extra roll
    else:
        _pass(state, now)
    state['last'] = last
    state['moves'] += 1
    return state, None


# --------------------------------------------------------------------------- #
# The lazy clock
# --------------------------------------------------------------------------- #
def tick(state, now, rng=None, opts=None):
    """A turn that ran out is rolled for, and counted against the seat. Returns
    `(state, moved)`. Nothing runs on a schedule: whoever looks at the table next does this."""
    if state['phase'] != 'playing' or not _due(state['turn_until'], now):
        return state, False
    seat = state['turn']
    state['misses'][seat] += 1
    state, _ = roll(state, seat, now, rng, opts, forced=True)
    return state, True


def stuck_seat(state):
    """The seat that has run out of time too many times in a row, or None. What to do about
    it is the caller's business — these rules do not know some seats are the server's."""
    if state['phase'] != 'playing':
        return None
    for seat, misses in enumerate(state['misses']):
        if misses >= MISSES_BEFORE_TAKEOVER:
            return seat
    return None


def round_points(state):
    """One win. There are no cards left in anybody's hand to count."""
    return 1 if state.get('winner') is not None else 0


# --------------------------------------------------------------------------- #
# What one seat is shown
# --------------------------------------------------------------------------- #
def view(state, seat, opts=None):
    """The table as one seat sees it.

    ========================= READ THIS BEFORE EDITING =========================
    Nothing in this game is secret from the players — every piece is on the board where
    everybody can see it. The one thing that must never be here is anything that would tell
    a browser which seats this server is playing: `think_until` is when one of those seats
    is going to move, and it is left out on purpose. So is `misses`, which counts down to a
    takeover nobody at the table is told about.
    ============================================================================
    """
    return {
        'phase': state['phase'],
        'turn': state['turn'],
        'at': list(state['at']),
        'last': dict(state['last']) if state['last'] else None,
        'moves': state['moves'],
        'winner': state['winner'],
        'turn_until': state['turn_until'],
        'turn_seconds': TURN_SECONDS,
        'can_roll': state['phase'] == 'playing' and seat is not None and state['turn'] == seat,
        'board': {'last': board.LAST,
                  'ladders': {str(k): v for k, v in board.LADDERS.items()},
                  'snakes': {str(k): v for k, v in board.SNAKES.items()}},
    }
