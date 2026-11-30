"""Ludo: the whole game, as plain data in and plain data out.

Nothing here knows about Django, a database, a request, or which seats are played by the
server. The same arrangement as games/uno/rules.py and games/snakes/rules.py, for the same
reasons: it can be tested in microseconds, and the one thing that decides what a browser
may know is `view`.

A turn is two halves. You roll; then, if more than one of your pieces could use that roll,
you choose which. When there is no choice to make — nothing can move, or only one place a
piece could move from — the table makes the move itself rather than asking you to tap to be
told there was nothing to decide. That is the same rule the card table follows when nothing
in a hand matches.

Everything in a state that has one entry per seat is a list indexed by seat position:
`yards`, `pieces`, `misses`.
"""
import random
from datetime import datetime, timedelta

from games.timing import MISSES_BEFORE_TAKEOVER, TURN_SECONDS

from . import board

#: Sixes in a row before the turn is lost. The third six does not move anything: it is the
#: rule that stops a run of luck becoming a turn that never ends.
MAX_SIXES = 3

#: The arguments people have, and what most boards say.
DEFAULTS = {
    'six_to_open': True,     # only a six brings a piece out; off, a one does too
    'six_again': True,       # a six rolls again
    'safe_squares': True,    # nobody can be sent home from a star or a start square
    'bonus_rolls': True,     # sending somebody home, or getting a piece home, rolls again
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
    """Everybody's four pieces in their yard, and a random seat to go first."""
    rng = rng or _SYSTEM
    count = len(seats)
    state = {
        'game': 'ludo',
        'phase': 'playing',
        'seats': list(seats),
        'yards': board.yards_for(count),
        'pieces': [[board.YARD] * board.PIECES for _ in range(count)],
        'turn': rng.randrange(count),
        'step': 'roll',
        'roll': None,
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
    state['step'] = 'roll'
    state['roll'] = None
    _start_turn(state, now)


def _again(state, now):
    """Another roll for the same seat, with a fresh thirty seconds to take it."""
    state['step'] = 'roll'
    state['roll'] = None
    _start_turn(state, now)


def _say(state, text):
    state['log'] = (state['log'] + [text])[-30:]


def _safe(spot, opts):
    return opts['safe_squares'] and spot in board.SAFE


def target(place, rolled, opts):
    """Where a piece at `place` goes on a roll of `rolled`, or None if it cannot move."""
    if place == board.YARD:
        opens = rolled == 6 or (rolled == 1 and not opts['six_to_open'])
        return 0 if opens else None
    if place >= board.HOME:
        return None
    to = place + rolled
    return to if to <= board.HOME else None          # home has to be reached exactly


def movable(state, seat, rolled, opts=None):
    """Every piece of `seat` that `rolled` could move, by index."""
    opts = options(opts)
    return [i for i, place in enumerate(state['pieces'][seat])
            if target(place, rolled, opts) is not None]


def outcome(state, seat, piece, opts=None):
    """What moving one piece by the roll in hand would do — worked out, not done.

    The same three questions `_move` answers, asked without touching anything: where it
    lands, whether it lands safe, and who is standing there to be sent home. The page shows
    this on the choice it offers ("Capture Hari", "Get one home") so nobody has to count
    squares on a board with no numbers on it. It is the server saying what its own rules
    will do, so the page still decides nothing; a test holds this and `_move` to the same
    answer.
    """
    opts = options(opts)
    place = state['pieces'][seat][piece]
    to = target(place, state['roll'], opts)
    if to is None:
        return None
    spot = board.square(state['yards'][seat], to)
    safe = spot is not None and _safe(spot, opts)
    captures = []
    if spot is not None and not safe:
        for other, pieces in enumerate(state['pieces']):
            if other == seat:
                continue
            captures += [[other, i] for i, there in enumerate(pieces)
                         if board.square(state['yards'][other], there) == spot]
    return {'piece': piece, 'from': place, 'to': to, 'opens': place == board.YARD,
            'home': to == board.HOME, 'lane': board.LAST_ON_TRACK < to < board.HOME,
            'safe': safe, 'captures': captures}


def _choices(state, seat, rolled, opts):
    """The moves that are actually different. Two pieces in the yard, or two on the same
    square, are the same move — so a roll with only one of those is not a choice at all."""
    seen, out = set(), []
    for i in movable(state, seat, rolled, opts):
        place = state['pieces'][seat][i]
        if place not in seen:
            seen.add(place)
            out.append(i)
    return out


# --------------------------------------------------------------------------- #
# Rolling, and moving
# --------------------------------------------------------------------------- #
def roll(state, seat, now, rng=None, opts=None, forced=False):
    """Roll for `seat`. Returns `(state, error)`.

    If the roll leaves nothing to decide it is played out at once; otherwise the state
    waits, at step 'move', for `move` to say which piece.
    """
    rng, opts = rng or _SYSTEM, options(opts)
    if state['phase'] != 'playing':
        return state, 'That round is over.'
    if seat != state['turn']:
        return state, 'It is not your turn.'
    if state['step'] != 'roll':
        return state, 'Pick which one to move.'

    rolled = rng.randint(1, 6)
    state['moves'] += 1

    if opts['six_again'] and rolled == 6 and state['sixes'] + 1 >= MAX_SIXES:
        state['last'] = {'kind': 'pass', 'seat': seat, 'roll': rolled, 'reason': 'sixes',
                         'again': False, 'forced': forced}
        _say(state, 'Three sixes — the turn passes')
        _pass(state, now)
        return state, None

    choices = _choices(state, seat, rolled, opts)
    if not choices:
        again = opts['six_again'] and rolled == 6
        state['last'] = {'kind': 'pass', 'seat': seat, 'roll': rolled, 'reason': 'none',
                         'again': again, 'forced': forced}
        _say(state, 'Rolled %d — nothing could move' % rolled)
        if again:
            state['sixes'] += 1
            _again(state, now)
        else:
            _pass(state, now)
        return state, None

    state['roll'] = rolled
    state['step'] = 'move'
    if len(choices) == 1:
        return _move(state, seat, choices[0], now, opts, forced=forced, auto=True)

    state['last'] = {'kind': 'roll', 'seat': seat, 'roll': rolled,
                     'options': movable(state, seat, rolled, opts), 'forced': forced}
    _start_turn(state, now)                  # a fresh thirty seconds to choose
    return state, None


def move(state, seat, piece, now, rng=None, opts=None, forced=False):
    """Move one of `seat`'s pieces by the roll it is holding. Returns `(state, error)`."""
    opts = options(opts)
    if state['phase'] != 'playing':
        return state, 'That round is over.'
    if seat != state['turn']:
        return state, 'It is not your turn.'
    if state['step'] != 'move':
        return state, 'Roll first.'
    if not isinstance(piece, int) or isinstance(piece, bool) \
            or piece not in movable(state, seat, state['roll'], opts):
        return state, 'That one cannot move.'
    state['moves'] += 1
    return _move(state, seat, piece, now, opts, forced=forced, auto=False)


def _move(state, seat, piece, now, opts, forced=False, auto=False):
    rolled = state['roll']
    place = state['pieces'][seat][piece]
    to = target(place, rolled, opts)
    state['pieces'][seat][piece] = to

    # Anybody else standing where this one lands goes back to their yard — unless it is a
    # safe square, where everybody can stand together.
    captured = []
    yard = state['yards'][seat]
    spot = board.square(yard, to)
    if spot is not None and not _safe(spot, opts):
        for other, pieces in enumerate(state['pieces']):
            if other == seat:
                continue
            for i, there in enumerate(pieces):
                if board.square(state['yards'][other], there) == spot:
                    captured.append([other, i, there])
                    pieces[i] = board.YARD

    home = to == board.HOME
    state['last'] = {'kind': 'move', 'seat': seat, 'roll': rolled, 'piece': piece,
                     'from': place, 'to': to, 'captured': captured, 'home': home,
                     'again': False, 'auto': auto, 'forced': forced}
    _say(state, 'Rolled %d, moved a piece to %s%s' % (
        rolled, board.label(to), ' — and sent %d home' % len(captured) if captured else ''))

    if all(p == board.HOME for p in state['pieces'][seat]):
        state['phase'] = 'over'
        state['winner'] = seat
        state['step'] = 'roll'
        state['roll'] = None
        state['turn_until'] = None
        state['think_until'] = None
        return state, None

    again = False
    if opts['six_again'] and rolled == 6:
        state['sixes'] += 1
        again = True
    if opts['bonus_rolls'] and (captured or home):
        again = True
    state['last']['again'] = again
    if again:
        _again(state, now)
    else:
        _pass(state, now)
    return state, None


# --------------------------------------------------------------------------- #
# Choosing for somebody who is not choosing
# --------------------------------------------------------------------------- #
def _danger(state, seat, spot, opts):
    """How many other pieces are one to six squares behind `spot`, and so could land on it."""
    if spot is None or _safe(spot, opts):
        return 0
    count = 0
    for other, pieces in enumerate(state['pieces']):
        if other == seat:
            continue
        for there in pieces:
            theirs = board.square(state['yards'][other], there)
            if theirs is not None and 1 <= (spot - theirs) % board.TRACK <= 6:
                count += 1
    return count


def best(state, seat, opts=None):
    """The piece a sensible player would move with the roll being held.

    In order: send somebody home; get a piece home; get a piece out; get a piece out of
    reach; and otherwise move the one furthest along that is not walking into trouble. Not
    clever, and it is not meant to be — it is how most people play.
    """
    opts = options(opts)
    rolled = state['roll']
    yard = state['yards'][seat]
    scored = []
    for i in movable(state, seat, rolled, opts):
        place = state['pieces'][seat][i]
        to = target(place, rolled, opts)
        spot = board.square(yard, to)
        score = to * 0.1
        if spot is not None and not _safe(spot, opts):
            for other, pieces in enumerate(state['pieces']):
                if other != seat and any(board.square(state['yards'][other], p) == spot
                                         for p in pieces):
                    score += 100
        if to == board.HOME:
            score += 80
        if place == board.YARD:
            score += 60
        if to > board.LAST_ON_TRACK and place <= board.LAST_ON_TRACK:
            score += 40
        if spot is not None and _safe(spot, opts):
            score += 18
        score -= 25 * _danger(state, seat, spot, opts)
        score += 15 * _danger(state, seat, board.square(yard, place), opts)
        scored.append((score, -i, i))
    return max(scored)[2] if scored else None


# --------------------------------------------------------------------------- #
# The lazy clock
# --------------------------------------------------------------------------- #
def tick(state, now, rng=None, opts=None):
    """A turn that ran out is played for, and counted against the seat. Returns
    `(state, moved)`. Nothing runs on a schedule: whoever looks at the table next does this."""
    if state['phase'] != 'playing' or not _due(state['turn_until'], now):
        return state, False
    seat = state['turn']
    state['misses'][seat] += 1
    if state['step'] == 'roll':
        state, _ = roll(state, seat, now, rng, opts, forced=True)
    if state['phase'] == 'playing' and state['turn'] == seat and state['step'] == 'move':
        state, _ = move(state, seat, best(state, seat, opts), now, rng, opts, forced=True)
    return state, True


def stuck_seat(state):
    """The seat that has run out of time too many times in a row, or None."""
    if state['phase'] != 'playing':
        return None
    for seat, misses in enumerate(state['misses']):
        if misses >= MISSES_BEFORE_TAKEOVER:
            return seat
    return None


def round_points(state):
    """One win."""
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
    opts = options(opts)
    playing = state['phase'] == 'playing'
    choosing = playing and state['step'] == 'move'
    return {
        'phase': state['phase'],
        'turn': state['turn'],
        'step': state['step'],
        'roll': state['roll'] if choosing else None,
        'yards': list(state['yards']),
        'pieces': [list(p) for p in state['pieces']],
        'options': movable(state, state['turn'], state['roll'], opts) if choosing else [],
        # One per move that is actually different, with what it would do — see `outcome`.
        'plans': [outcome(state, state['turn'], piece, opts)
                  for piece in _choices(state, state['turn'], state['roll'], opts)]
                 if choosing else [],
        'last': dict(state['last']) if state['last'] else None,
        'moves': state['moves'],
        'winner': state['winner'],
        'turn_until': state['turn_until'],
        'turn_seconds': TURN_SECONDS,
        'can_roll': playing and seat is not None and state['turn'] == seat
                    and state['step'] == 'roll',
        'can_move': choosing and seat is not None and state['turn'] == seat,
        'board': {'track': board.TRACK, 'home': board.HOME, 'starts': list(board.STARTS),
                  'safe': sorted(board.SAFE) if opts['safe_squares'] else [],
                  'colours': list(board.COLOURS)},
    }
