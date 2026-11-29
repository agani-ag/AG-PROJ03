"""Which games there are, and how the service finds the one a table is playing.

Every game offers the same interface, so the service — rooms, seats, the lazy clock, the
compare-and-swap, who may see what — runs any of them without knowing which it is:

    KEY, NAME              how it is stored on a room, and how it is shown
    DEFAULTS, options()    its table rules, and filling in what a room left out
    TARGETS                what a table can be played to
    TURN_SECONDS           (shared — games/timing.py)
    at(), due()            the clock, kept at the edges
    new_round()            a fresh round for these seats
    tick()                 bring a round up to the time: `(state, moved)`
    stuck_seat()           a seat that keeps running out of time, or None
    round_points()         what the winner of a finished round scores
    view()                 THE ONLY THING THAT REACHES A BROWSER
    ACTIONS                what a player can do: name -> fn(...) -> `(state, error)`
    autoplay()             a move with no choice in it, made for somebody who is there
    fallback()             what to do when a move the server chose is refused
    describe()             a few words for the move log
    think_seconds(), wanders_off(), choose(), apply()
                           the seats this server plays
    MAX_SEATS              how many can sit down (optional; six if it is not said)
    COUNT_LABEL, console_row()
                           what the console shows beside each seat

UNO was written first, on its own, and is left as it was: games/uno/game.py only maps its
rules onto this.
"""
from .ludo import game as ludo
from .snakes import game as snakes
from .uno import game as uno

GAMES = {g.KEY: g for g in (uno, snakes, ludo)}

#: For a <select> or a row of buttons: what can be played, in the order it is offered.
CHOICES = [(g.KEY, g.NAME) for g in GAMES.values()]

DEFAULT = uno.KEY


def max_seats(room_or_key, default=6):
    """How many can sit at a table of this game."""
    return getattr(of(room_or_key), 'MAX_SEATS', default)


def of(room_or_key):
    """The game a room is playing, or the game a key names. Anything unknown is UNO, which
    is what every room made before there was a second game is playing."""
    key = getattr(room_or_key, 'game_key', room_or_key)
    return GAMES.get(key or DEFAULT, uno)
