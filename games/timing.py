"""How long things take, for every game at every table.

One file, because these were asked for as rules about the tables rather than about any one
game: thirty seconds to take your turn, and the seats this server plays answer in ten. A
second game that kept its own copies would drift from the first the next time either was
changed, and nobody would notice until a turn ran out at the wrong moment.

Nothing here knows about Django.
"""

#: A turn, before it is taken for you. Long enough to pick a phone up.
TURN_SECONDS = 30

#: How long one of the seats this server plays takes to answer.
#:
#: It used to be a spread — a quick answer one time in eight, a long think one in six,
#: somewhere in the middle the rest of the time — because an interval that never varies is
#: the clearest tell there is that nobody is really sitting there. It is a flat ten now,
#: which was asked for and is a fair trade: twenty-six seconds of somebody else thinking, on
#: a thirty second turn, is a long time to hold a phone and watch a bar drain.
#:
#: If the evenness ever starts to show, a spread of eight to twelve would keep the ten and
#: lose the metronome, and it is this one number.
THINK = 10.0

#: The same, on a board — Snakes & Ladders and Ludo. Asked for separately, and for a good
#: reason: a card is a decision and a roll is not. Ten seconds to throw a die, three seats
#: in a row, was half a minute between your own turns in a game that is hundreds of turns
#: long. A board's seats answer in three.
BOARD_THINK = 3.0

#: Turns run out of time in a row before a seat is played for whoever is in it. In a row:
#: a real move puts it back to nought (see `service.act`).
MISSES_BEFORE_TAKEOVER = 3
