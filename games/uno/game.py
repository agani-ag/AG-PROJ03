"""UNO, as the service sees it — the same interface every game offers.

UNO's rules were written first and on their own, and they are left exactly as they were.
This file only maps them onto the interface in games/registry.py, so the service can run a
table without knowing which game is on it.
"""
from games.timing import THINK, TURN_SECONDS  # noqa: F401  (part of the interface)

from . import deck, house, rules

KEY = 'uno'
NAME = 'UNO'

DEFAULTS = rules.DEFAULTS
options = rules.options
at = rules._at
due = rules._due
new_round = rules.new_round
round_points = rules.round_points
tick = rules.tick
stuck_seat = rules.stuck_seat
view = rules.view

#: What a table can be played to, in card points.
TARGETS = (0, 200, 500)

#: For the console: what the count beside each seat is.
COUNT_LABEL = 'Cards'

def _play(state, seat, data, now, rng, opts):
    """A card from a player's hand — calling UNO with it, when the table does that for you.

    Called only for a card the rules will accept, and only when it leaves one: the same
    order a person who remembered would tap in, UNO and then the card. A refused card must
    not leave the call behind, or it would still count after the hand had grown again.
    """
    opts = rules.options(opts)
    card = data.get('card')
    if (opts['auto_uno'] and len(state['hands'][seat]) == 2
            and card in rules.legal(state, seat, opts)):
        rules.say_uno(state, seat, now)
    return rules.play(state, seat, card, now, rng, opts)


ACTIONS = {
    'play': _play,
    'draw': lambda state, seat, data, now, rng, opts: rules.draw(state, seat, now, rng, opts),
    'pass': lambda state, seat, data, now, rng, opts: rules.pass_turn(state, seat, now),
    'colour': lambda state, seat, data, now, rng, opts: rules.choose_colour(
        state, seat, data.get('colour'), now, rng, opts),
    'swap': lambda state, seat, data, now, rng, opts: rules.choose_swap(
        state, seat, data.get('seat'), now, rng, opts),
    'uno': lambda state, seat, data, now, rng, opts: rules.say_uno(state, seat, now),
    'catch': lambda state, seat, data, now, rng, opts: rules.catch(state, seat, now),
}


def autoplay(state, turn, now, rng=None, opts=None):
    """Nothing in that hand matches, so the table draws for them. Returns `(state, moved)`.

    Drawing is not a decision — the rules make you take one either way — so tapping to be
    told that is a tap that decides nothing. One card comes; if it fits, the turn waits for
    them to play it or keep it, and if not, the turn moves on.

    Only one condition here, and it is the one this layer owns: whether the hand has
    anything in it. Everything else that must NOT be drawn over — a colour still to be
    named, a hand still to be picked, a card already drawn — is refused by `rules.draw`
    itself, which returns before it touches the state. Repeating those checks here was
    written first and then taken out: removing each one changed no behaviour and broke no
    test, which is the definition of a condition that only looks like it is doing
    something. The rule lives in the rules.
    """
    if rules.legal(state, turn, opts):
        return state, False
    state, refused = rules.draw(state, turn, now, rng, opts)
    return state, not refused


def fallback(state, turn, now, rng=None, opts=None):
    """The rules refused a move these rules chose, which is a bug rather than a situation.
    Draw instead so the table is never stuck on it."""
    return rules.draw(state, turn, now, rng, opts)


def describe(what, data):
    if what == 'play' and isinstance(data.get('card'), int):
        return deck.label(data['card'])
    if what == 'colour':
        return str(data.get('colour') or '')
    return ''


def console_row(state, position):
    """How many cards a seat holds, and which — the console is the one place that may say."""
    hands = state.get('hands') or []
    held = hands[position] if position < len(hands) else []
    return len(held), [deck.label(c) for c in held]


think_seconds = house.think_seconds
wanders_off = house.wanders_off
choose = house.choose
apply = house.apply
