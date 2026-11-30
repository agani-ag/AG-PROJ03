"""Snakes and ladders — the rules on their own, then through the service, then the pages.

The dice are the whole game, so most of these load them: `Dice(4, 6, 2)` rolls a four, then
a six, then a two. Everything else about a turn follows from the roll, which is what makes
the edges worth testing — the six that rolls again, the overshoot that bounces back off 100,
the turn that runs out while somebody has put their phone down.
"""
import json
import re
from datetime import timedelta
from pathlib import Path
from unittest import mock

from django.conf import settings as django_settings
from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.urls import reverse
from django.utils import timezone

from games import registry, service
from games.models import Game, Room
from games.snakes import board, game as snakes_game, rules
from games.tests_table import NothingSaysWhichTests, Steady, player, sign_in
from games.timing import MISSES_BEFORE_TAKEOVER, TURN_SECONDS

NOW = timezone.now()


class Dice:
    """Rolls exactly what it is told to, in order, and goes first as seat `first`."""

    def __init__(self, *rolls, first=0):
        self.rolls = list(rolls)
        self.first = first

    def randint(self, low, high):
        value = self.rolls.pop(0)
        assert low <= value <= high, value
        return value

    def randrange(self, n):
        return self.first % n

    def random(self):
        return 0.99


def fresh(seats=2, first=0, opts=None, at=None):
    """A round in progress. The options are NOT kept in it — the service passes the room's
    options on every call — so a test that sets one here has to pass it to `roll` as well."""
    state = rules.new_round(list(range(seats)), NOW, Dice(first=first), opts)
    if at:
        state['at'] = list(at)
    return state


class TheBoardTests(TestCase):

    def test_it_is_the_simple_board(self):
        """Seven ladders and five snakes — more ups than downs, and few enough that the
        numbers can still be read on a phone."""
        self.assertEqual(len(board.LADDERS), 7)
        self.assertEqual(len(board.SNAKES), 5)
        self.assertGreater(len(board.LADDERS), len(board.SNAKES))
        self.assertEqual(board.LADDERS[36], 64)
        self.assertEqual(board.SNAKES[88], 67)

    def test_no_snake_undoes_more_than_about_two_rows(self):
        """The old board had 87 to 24 and 62 to 19: one roll, most of a game gone."""
        for head, tail in board.SNAKES.items():
            with self.subTest(snake=head):
                self.assertLessEqual(head - tail, 22)

    def test_nothing_crosses_anything(self):
        """Two snakes, two ladders or one of each crossing is the tangle this board was
        simplified to get rid of. Each is a line between the middles of its two squares,
        and no two of those lines meet."""
        def where(n):
            row, col = (n - 1) // 10, (n - 1) % 10
            return (9 - col if row % 2 else col) + 0.5, row + 0.5

        def turn(a, b, c):
            v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
            return (v > 1e-9) - (v < -1e-9)

        lines = [(where(a), where(b), (a, b))
                 for a, b in list(board.LADDERS.items()) + list(board.SNAKES.items())]
        for i, (p1, p2, one) in enumerate(lines):
            for q1, q2, other in lines[i + 1:]:
                crosses = (turn(p1, p2, q1) * turn(p1, p2, q2) < 0
                           and turn(q1, q2, p1) * turn(q1, q2, p2) < 0)
                with self.subTest(one=one, other=other):
                    self.assertFalse(crosses)

    def test_ladders_go_up_and_snakes_go_down(self):
        self.assertTrue(all(top > foot for foot, top in board.LADDERS.items()))
        self.assertTrue(all(tail < head for head, tail in board.SNAKES.items()))

    def test_nothing_lands_you_on_another_ladder_or_snake(self):
        """Otherwise one roll could chain — or loop, if a snake led to a ladder that led
        back to it."""
        starts = set(board.LADDERS) | set(board.SNAKES)
        ends = set(board.LADDERS.values()) | set(board.SNAKES.values())
        self.assertFalse(starts & ends)


class ARollTests(TestCase):

    def test_everybody_starts_off_the_board(self):
        state = fresh(4)
        self.assertEqual(state['at'], [0, 0, 0, 0])
        self.assertEqual(state['phase'], 'playing')
        self.assertIsNotNone(state['turn_until'])

    def test_a_roll_moves_you_that_far(self):
        state, error = rules.roll(fresh(at=[10, 0]), 0, NOW, Dice(3))
        self.assertIsNone(error)
        self.assertEqual(state['at'][0], 13)
        self.assertEqual(state['last']['roll'], 3)
        self.assertEqual(state['turn'], 1, 'a three passes the turn')

    def test_a_ladder_takes_you_up(self):
        state, _ = rules.roll(fresh(at=[32, 0]), 0, NOW, Dice(4))       # 36 -> 64
        self.assertEqual(state['at'][0], 64)
        self.assertEqual(state['last']['landed'], 36)
        self.assertEqual(state['last']['via'], 'ladder')

    def test_a_snake_takes_you_down(self):
        state, _ = rules.roll(fresh(at=[84, 0]), 0, NOW, Dice(4))       # 88 -> 67
        self.assertEqual(state['at'][0], 67)
        self.assertEqual(state['last']['landed'], 88)
        self.assertEqual(state['last']['via'], 'snake')

    def test_a_two_off_the_start_is_a_ladder(self):
        state, _ = rules.roll(fresh(), 0, NOW, Dice(2))                 # 0 -> 2 -> 38
        self.assertEqual(state['at'][0], 38)

    def test_rolling_out_of_turn_is_refused(self):
        state, error = rules.roll(fresh(first=0), 1, NOW, Dice(4))
        self.assertEqual(error, 'It is not your turn.')
        self.assertEqual(state['at'], [0, 0])


class TheEndTests(TestCase):

    def test_landing_on_a_hundred_wins(self):
        state, _ = rules.roll(fresh(at=[97, 40]), 0, NOW, Dice(3))
        self.assertEqual(state['phase'], 'over')
        self.assertEqual(state['winner'], 0)
        self.assertIsNone(state['turn_until'], 'a finished round has no clock running')
        self.assertEqual(rules.round_points(state), 1)

    def test_by_default_any_roll_past_a_hundred_wins(self):
        """Asked for: nobody goes back down the board between 90 and 100."""
        self.assertFalse(rules.DEFAULTS['exact_finish'])
        state, _ = rules.roll(fresh(at=[97, 40]), 0, NOW, Dice(5))
        self.assertEqual(state['at'][0], 100)
        self.assertEqual(state['winner'], 0)

    def test_with_an_exact_finish_a_roll_too_big_stays_put(self):
        """Never back: 97 and a five is not used, and 97 is where they stay."""
        opts = {'exact_finish': True}
        state, _ = rules.roll(fresh(at=[97, 40], opts=opts), 0, NOW, Dice(5), opts)
        self.assertTrue(state['last']['short'])
        self.assertEqual(state['at'][0], 97)
        self.assertEqual(state['last']['landed'], 97)
        self.assertIsNone(state['last']['via'])
        self.assertEqual(state['phase'], 'playing')
        state, _ = rules.roll(fresh(at=[97, 40], opts=opts), 0, NOW, Dice(3), opts)
        self.assertEqual(state['winner'], 0, 'the exact number still wins')

    def test_no_roll_anywhere_ever_moves_anybody_backwards_except_a_snake(self):
        for exact in (False, True):
            opts = {'exact_finish': exact}
            for start in range(0, 100):
                for n in range(1, 7):
                    landed, to, via, short = rules.step(start, n, rules.options(opts))
                    with self.subTest(exact=exact, start=start, roll=n):
                        self.assertGreaterEqual(landed, start)
                        if via != 'snake':
                            self.assertGreaterEqual(to, start)

    def test_nobody_can_roll_once_it_is_over(self):
        state, _ = rules.roll(fresh(at=[97, 40]), 0, NOW, Dice(3))
        state, error = rules.roll(state, 1, NOW, Dice(4))
        self.assertEqual(error, 'That round is over.')


class SixesTests(TestCase):

    def test_a_six_rolls_again(self):
        state, _ = rules.roll(fresh(at=[10, 0]), 0, NOW, Dice(6))
        self.assertEqual(state['turn'], 0)
        self.assertTrue(state['last']['again'])

    def test_and_the_extra_roll_gets_a_fresh_clock(self):
        later = NOW + timedelta(seconds=TURN_SECONDS - 2)
        state, _ = rules.roll(fresh(at=[10, 0]), 0, later, Dice(6))
        self.assertEqual(state['turn_until'], rules._at(later + timedelta(seconds=TURN_SECONDS)))

    def test_but_not_for_ever(self):
        """Without a cap a run of luck is a turn nobody else gets to watch the end of."""
        state = fresh(at=[2, 0])
        for _ in range(rules.MAX_SIXES - 1):
            state, _ = rules.roll(state, 0, NOW, Dice(6))
            self.assertEqual(state['turn'], 0)
        state, _ = rules.roll(state, 0, NOW, Dice(6))
        self.assertEqual(state['turn'], 1, 'the last six in a row still moves, then passes')

    def test_with_six_again_off_a_six_passes_like_anything_else(self):
        opts = {'six_again': False}
        state, _ = rules.roll(fresh(at=[10, 0], opts=opts), 0, NOW, Dice(6), opts)
        self.assertEqual(state['turn'], 1)

    def test_six_to_start_keeps_you_off_the_board_until_you_roll_one(self):
        opts = {'six_to_start': True}
        state, _ = rules.roll(fresh(opts=opts), 0, NOW, Dice(4), opts)
        self.assertEqual(state['at'][0], 0)
        self.assertTrue(state['last']['waiting'])
        self.assertEqual(state['turn'], 1)

    def test_and_a_six_lets_you_on(self):
        opts = {'six_to_start': True}
        state, _ = rules.roll(fresh(opts=opts), 0, NOW, Dice(6), opts)
        self.assertEqual(state['at'][0], 6)


class TheClockTests(TestCase):

    def test_a_turn_that_runs_out_is_rolled_for_and_counted(self):
        state = fresh(at=[10, 0])
        late = NOW + timedelta(seconds=TURN_SECONDS + 1)
        state, moved = rules.tick(state, late, Dice(3))
        self.assertTrue(moved)
        self.assertEqual(state['at'][0], 13, 'a phone left on a table cannot hold the game up')
        self.assertTrue(state['last']['forced'])
        self.assertEqual(state['misses'][0], 1)

    def test_nothing_happens_before_the_deadline(self):
        state = fresh(at=[10, 0])
        state, moved = rules.tick(state, NOW + timedelta(seconds=TURN_SECONDS - 1), Dice(3))
        self.assertFalse(moved)
        self.assertEqual(state['at'][0], 10)

    def test_too_many_in_a_row_and_the_seat_is_stuck(self):
        state = fresh()
        state['misses'][1] = MISSES_BEFORE_TAKEOVER
        self.assertEqual(rules.stuck_seat(state), 1)


class WhatABrowserSeesTests(TestCase):
    """The one thing that matters most about any of this."""

    def test_nothing_tells_a_browser_which_seats_the_server_plays(self):
        state = fresh(4)
        state['think_until'] = rules._at(NOW)
        seen = rules.view(state, 0)
        for leak in ('think_until', 'misses', 'seats', 'log'):
            self.assertNotIn(leak, seen, leak)

    def test_it_carries_the_board_so_the_page_never_keeps_its_own(self):
        seen = rules.view(fresh(), 0)
        self.assertEqual(seen['board']['ladders']['36'], 64)
        self.assertEqual(seen['board']['snakes']['88'], 67)
        self.assertEqual(seen['turn_seconds'], TURN_SECONDS)

    def test_only_the_seat_whose_turn_it_is_may_roll(self):
        state = fresh(first=1)
        self.assertTrue(rules.view(state, 1)['can_roll'])
        self.assertFalse(rules.view(state, 0)['can_roll'])
        self.assertFalse(rules.view(state, None)['can_roll'], 'somebody only watching')


# --------------------------------------------------------------------------- #
# Through the service
# --------------------------------------------------------------------------- #
class ASnakesTableTests(TestCase):

    def setUp(self):
        self.player = player()
        self.room = service.make_room(self.player, game_key='snakes')

    def test_the_table_knows_what_it_is_playing(self):
        self.assertEqual(self.room.game_key, 'snakes')
        self.assertEqual(self.room.options, rules.options())
        self.assertIs(registry.of(self.room).KEY, 'snakes')

    def test_it_will_not_be_played_to_an_UNO_score(self):
        room = service.make_room(self.player, target=500, game_key='snakes')
        self.assertEqual(room.target, 0)
        room = service.make_room(self.player, target=3, game_key='snakes')
        self.assertEqual(room.target, 3)

    def test_a_room_made_with_no_game_named_is_UNO(self):
        """Every room made before there was a second game, and every page that does not say."""
        self.assertEqual(service.make_room(self.player).game_key, 'uno')

    @mock.patch.object(snakes_game, 'wanders_off', return_value=False)
    def test_a_table_of_only_the_server_s_seats_plays_itself_out(self, _):
        """With the deliberate missed turn switched off, so that "it finished" means the
        seats played it. Left on, three per cent of turns run out on purpose and the clock
        rolls them — which finishes a round just the same and would prove nothing at all."""
        service.fill(self.room, 3)
        self.room.seats.update(player=None)          # every chair the server's
        game, error = service.start(self.room, rng=Steady(1))
        self.assertIsNone(error)
        for step in range(3000):
            game = service.catch_up(game, NOW + timedelta(seconds=step * 12), Steady(step))
            game.refresh_from_db()
            if game.state['phase'] != 'playing':
                break
        self.assertEqual(game.state['phase'], 'over', 'the round never ended')
        self.assertEqual(game.state['at'][game.state['winner']], 100)
        # And it was the server's seats that played it, not the clock rolling for chairs
        # nobody answered — which would finish the round just the same and prove nothing.
        # Stepping twelve seconds at a time, a ten second think always lands before a thirty
        # second turn runs out, so not one turn should have been taken by the clock.
        self.assertEqual(game.state['misses'], [0] * len(game.state['misses']),
                         'turns ran out: the clock played this, not the seats')
        self.assertFalse(game.state['last']['forced'])

    def test_a_roll_through_the_service(self):
        service.fill(self.room, 2)
        game, _ = service.start(self.room, rng=Steady(1))
        turn = game.state['turn']
        state = dict(game.state)
        state['turn'] = 0
        state['think_until'] = None
        Game.objects.filter(pk=game.pk).update(state=state)
        game.refresh_from_db()
        game, error = service.act(game, 0, 'roll', {}, now=NOW, rng=Dice(3, 3, 3, 3))
        self.assertIsNone(error)
        self.assertEqual(game.state['at'][0], 3)
        self.assertIsNotNone(turn)

    def test_a_move_from_the_other_game_means_nothing_here(self):
        service.fill(self.room, 2)
        game, _ = service.start(self.room, rng=Steady(1))
        game, error = service.act(game, game.state['turn'], 'play', {'card': 4}, now=NOW)
        self.assertEqual(error, 'No such move.')

    def test_the_payload_says_which_game_and_carries_nothing_of_the_other(self):
        service.fill(self.room, 2)
        game, _ = service.start(self.room, rng=Steady(1))
        seat = service.seat_of(self.room, self.player)
        payload = service.table(self.room, game, seat)
        self.assertEqual(payload['game_key'], 'snakes')
        for uno in ('hand', 'playable', 'colour', 'draw_count'):
            self.assertNotIn(uno, payload['game'])


class InARowMeansInARowTests(TestCase):
    """A seat is taken over after its turn runs out three times IN A ROW. The docstring always
    said consecutive; the code never put the count back after a real move, so three slow
    turns spread across a long round handed somebody who was sitting right there to the
    server. On a thirty second turn that stopped being rare."""

    def _time_out(self, game, times):
        for _ in range(times):
            state = dict(game.state)
            state['turn'] = 0
            state['turn_until'] = rules._at(NOW - timedelta(seconds=1))
            state['think_until'] = None
            Game.objects.filter(pk=game.pk).update(state=state)
            game.refresh_from_db()
            game = service.catch_up(game, NOW, Dice(2, 2, 2, 2, 2, 2))
            game.refresh_from_db()
        return game

    def test_a_real_move_between_slow_turns_starts_the_count_again(self):
        me = player()
        room = service.make_room(me, game_key='snakes')
        service.fill(room, 2)
        game, _ = service.start(room, rng=Steady(1))
        game = self._time_out(game, MISSES_BEFORE_TAKEOVER - 1)
        self.assertEqual(game.state['misses'][0], MISSES_BEFORE_TAKEOVER - 1)

        state = dict(game.state)
        state['turn'] = 0
        Game.objects.filter(pk=game.pk).update(state=state)
        game.refresh_from_db()
        game, error = service.act(game, 0, 'roll', {}, now=NOW, rng=Dice(2))
        self.assertIsNone(error)
        self.assertEqual(game.state['misses'][0], 0, 'they were here')

        game = self._time_out(game, MISSES_BEFORE_TAKEOVER - 1)
        seat = room.seats.get(position=0)
        self.assertFalse(seat.away, 'taken over for slow turns that were not in a row')

    def test_but_in_a_row_they_still_are(self):
        me = player()
        room = service.make_room(me, game_key='snakes')
        service.fill(room, 2)
        game, _ = service.start(room, rng=Steady(1))
        self._time_out(game, MISSES_BEFORE_TAKEOVER)
        self.assertTrue(room.seats.get(position=0).away)

    def test_a_seat_the_server_already_plays_cannot_hide_somebody_who_has_gone(self):
        """The rules name only the FIRST stuck seat. A server seat at the front of the queue
        with a count it should never have kept used to stand in front of a real person who
        had walked away, and they were never taken over."""
        me = player()
        room = service.make_room(me, game_key='snakes')
        service.fill(room, 3)                         # seats 1 and 2 are the server's
        game, _ = service.start(room, rng=Steady(1))
        room.seats.filter(position=0).update(player=None)     # 0 is the server's too
        human = room.seats.get(position=2)
        human.player = player('Kavin', 'kavin@example.com')
        human.save()
        state = dict(game.state)
        state['misses'] = [MISSES_BEFORE_TAKEOVER, 0, MISSES_BEFORE_TAKEOVER]
        state['turn_until'] = rules._at(NOW + timedelta(seconds=TURN_SECONDS))
        state['think_until'] = rules._at(NOW + timedelta(seconds=60))
        Game.objects.filter(pk=game.pk).update(state=state)
        game.refresh_from_db()
        service.catch_up(game, NOW, Dice(2, 2, 2, 2))
        self.assertTrue(room.seats.get(position=2).away,
                        'the person who walked off was hidden behind a server seat')

    def test_a_seat_the_server_plays_starts_its_count_again_when_it_moves(self):
        """The same rule as for a person: answering ends the run. Without it a server seat
        kept every turn it deliberately let run out, for the whole round, until it was the
        seat the rules named as stuck."""
        me = player()
        room = service.make_room(me, game_key='snakes')
        service.fill(room, 2)                         # seat 1 is the server's
        game, _ = service.start(room, rng=Steady(1))
        state = dict(game.state)
        state['turn'] = 1
        state['misses'] = [0, MISSES_BEFORE_TAKEOVER - 1]
        state['turn_until'] = rules._at(NOW + timedelta(seconds=TURN_SECONDS))
        state['think_until'] = rules._at(NOW - timedelta(seconds=1))      # its move is due
        Game.objects.filter(pk=game.pk).update(state=state)
        game.refresh_from_db()
        game = service.catch_up(game, NOW, Dice(2, 2, 2))
        game.refresh_from_db()
        self.assertGreater(game.state['moves'], 0, 'the seat never moved')
        self.assertEqual(game.state['misses'][1], 0)


# --------------------------------------------------------------------------- #
# The pages
# --------------------------------------------------------------------------- #
STATIC = Path(django_settings.BASE_DIR) / 'static' / 'games'


def sent_by_default(html, **chosen):
    """What the home page's form sends if nobody touches anything but `chosen`: each
    checked box, and the checked radio of each group. An unchecked box sends nothing."""
    form = html[html.index('action="/games/new"'):]
    form = form[:form.index('</form>')]
    sent = {}
    for tag in re.findall(r'<input[^>]*>', form):
        name = re.search(r'name="([^"]+)"', tag)
        if not name or 'checked' not in tag:
            continue
        value = re.search(r'value="([^"]*)"', tag)
        sent[name.group(1)] = value.group(1) if value else 'on'
    sent.update(chosen)
    return sent


def unescape(text):
    return (text.replace('&quot;', '"').replace('&#x27;', "'").replace('&lt;', '<')
            .replace('&gt;', '>').replace('&amp;', '&'))


class MakingABoardTests(TestCase):
    """The home page offers both games on one form. Only the chosen game's controls may
    count, and a board made without opening its rules has to play by the box."""

    def setUp(self):
        self.player = player()
        sign_in(self.client)
        self.page = self.client.get(reverse('games_home')).content.decode()

    def newest(self):
        return Room.objects.order_by('-id').first()

    def test_uno_is_still_what_you_get_if_you_touch_nothing(self):
        self.client.post(reverse('games_new'), sent_by_default(self.page))
        self.assertEqual(self.newest().game_key, 'uno')

    def test_picking_snakes_makes_a_board_that_plays_by_the_box(self):
        reply = self.client.post(reverse('games_new'), sent_by_default(self.page, game='snakes'))
        self.assertEqual(reply.status_code, 302)
        room = self.newest()
        self.assertEqual(room.game_key, 'snakes')
        self.assertEqual(room.options, rules.DEFAULTS,
                         'a board made without touching its rules plays by different ones')
        self.assertEqual(room.target, 0)

    def test_the_card_games_switches_do_not_leak_onto_a_board(self):
        """draw_until is ticked by default and sits in the same form. It means nothing on
        a board and must not end up stored as if it did."""
        self.client.post(reverse('games_new'), sent_by_default(self.page, game='snakes'))
        self.assertEqual(set(self.newest().options), set(rules.DEFAULTS))

    def test_a_board_plays_to_its_own_kind_of_target(self):
        self.client.post(reverse('games_new'),
                         sent_by_default(self.page, game='snakes', snakes_target='3'))
        self.assertEqual(self.newest().target, 3)
        # A card-table target is not a number of wins; it is refused rather than kept.
        self.client.post(reverse('games_new'),
                         sent_by_default(self.page, game='snakes', snakes_target='200'))
        self.assertEqual(self.newest().target, 0)

    def test_each_games_rules_are_in_a_block_of_their_own(self):
        """So the page can show only the chosen game's — and so a browser that cannot hide
        either still submits both, which the view is fine with."""
        form = self.page[self.page.index('action="/games/new"'):]
        form = form[:form.index('</form>')]
        uno = form[form.index('class="for-uno"'):form.index('class="for-snakes"')]
        snakes = form[form.index('class="for-snakes"'):]
        self.assertIn('name="stacking"', uno)
        self.assertNotIn('name="six_again"', uno)
        self.assertIn('name="six_again"', snakes)
        self.assertNotIn('name="stacking"', snakes)

    def test_your_tables_say_which_game_they_are(self):
        """Read from that table's own row. The game picker on the same page says
        "Snakes & Ladders" too, and a check of the whole page passed with the list blank."""
        room = service.make_room(self.player, game_key='snakes')
        page = self.client.get(reverse('games_home')).content.decode()
        start = page.index('href="%s"' % reverse('games_room', args=[room.code]))
        row = page[start:page.index('</a>', start)]
        self.assertIn('Snakes &amp; Ladders', row)


class TheBoardPageTests(TestCase):

    def setUp(self):
        self.player = player()
        sign_in(self.client)
        self.room = service.make_room(self.player, game_key='snakes')
        service.fill(self.room, 3)

    def page(self):
        return self.client.get(reverse('games_room', args=[self.room.code]))

    def roll(self):
        return self.client.post(reverse('games_move', args=[self.room.code]),
                                data=json.dumps({'what': 'roll'}),
                                content_type='application/json')

    def test_a_board_gets_the_board_page(self):
        reply = self.page()
        self.assertTemplateUsed(reply, 'games/user/room_snakes.html')
        html = reply.content.decode()
        self.assertIn('id="snakes"', html)
        self.assertIn('games/snakes.js', html)
        self.assertIn('games/snakes.css', html)

    def test_the_card_tables_script_finds_nothing_of_its_own_on_it(self):
        """user.js is on every page and takes over anything with #table on it. A board
        page with that id on it would have two scripts fighting over one screen."""
        html = self.page().content.decode()
        self.assertNotIn('id="table"', html)
        self.assertNotIn('data-cards', html)

    def test_a_card_table_still_gets_the_card_table(self):
        other = service.make_room(self.player)
        reply = self.client.get(reverse('games_room', args=[other.code]))
        self.assertTemplateUsed(reply, 'games/user/room.html')

    def test_the_page_ships_with_the_board_in_play(self):
        service.start(self.room, rng=Dice(first=0))
        html = self.page().content.decode()
        boot = json.loads(unescape(re.search(r'data-boot="([^"]*)"', html).group(1)))
        self.assertEqual(boot['game_key'], 'snakes')
        self.assertEqual(boot['game']['at'], [0, 0, 0])
        self.assertTrue(boot['game']['can_roll'])
        self.assertEqual(boot['game']['board']['ladders']['36'], 64)

    def test_rolling_through_the_view(self):
        service.start(self.room, rng=Dice(first=0))
        reply = self.roll()
        self.assertEqual(reply.status_code, 200)
        game = reply.json()['game']
        self.assertEqual(game['moves'], 1)
        self.assertEqual(game['last']['seat'], 0)
        self.assertIn(game['last']['roll'], range(1, 7))
        self.assertEqual(game['at'][0], game['last']['to'])

    def test_rolling_out_of_turn_is_refused_in_words(self):
        service.start(self.room, rng=Dice(first=1))
        reply = self.roll()
        self.assertEqual(reply.json()['error'], 'It is not your turn.')
        self.assertEqual(reply.json()['game']['moves'], 0)

    def test_the_board_page_never_says_who_is_played_by_the_server(self):
        service.start(self.room, rng=Dice(first=0))
        for url in (reverse('games_room', args=[self.room.code]),
                    reverse('games_poll', args=[self.room.code])):
            flat = self.client.get(url).content.decode().lower()
            for word in NothingSaysWhichTests.WORDS:
                with self.subTest(url=url, word=word):
                    self.assertIsNone(re.search(r'\b' + word + r'\b', flat))


class TheConsoleKnowsWhichGameTests(TestCase):
    """The console was written when every table was a card table. A board shown there as
    one has a column of empty hands and the card game's rules listed as its own."""

    def setUp(self):
        self.player = player()
        self.room = service.make_room(self.player, game_key='snakes')
        service.fill(self.room, 2)
        service.start(self.room, rng=Dice(first=0))
        User.objects.create_superuser('admin', 'a@example.com', 'pw-for-tests-1234')
        self.console = Client()
        self.console.force_login(User.objects.get(username='admin'))

    def test_a_board_is_shown_as_a_board(self):
        page = self.console.get(reverse('games_room_admin', args=[self.room.code]))
        self.assertEqual(page.status_code, 200)
        html = page.content.decode()
        self.assertIn('Snakes &amp; Ladders', html)
        self.assertIn('Square', html)
        self.assertIn('six_again', html)
        self.assertNotIn('stacking', html)

    def test_the_list_of_tables_names_the_game(self):
        html = self.console.get(reverse('games_rooms')).content.decode()
        self.assertIn('Snakes &amp; Ladders', html)


class SixPlayersSixColoursTests(TestCase):
    """Each seat wears its own kit, and that only works while there are as many kits as
    there are seats. Raise the seat limit without adding a colour and two players share
    one — on a board where the colour is how you find yourself."""

    def colours(self):
        js = (STATIC / 'snakes.js').read_text(encoding='utf-8')
        listed = re.search(r'var COLOURS = \[([^\]]*)\]', js).group(1)
        return re.findall(r'"(\w+)"', listed)

    def test_there_is_a_colour_for_every_seat(self):
        colours = self.colours()
        self.assertEqual(len(set(colours)), len(colours))
        self.assertGreaterEqual(len(colours), service.MAX_SEATS)

    def test_every_one_of_them_is_a_kit_the_people_have(self):
        people = (STATIC / 'people.js').read_text(encoding='utf-8')
        keys = re.search(r'var KEY = \{([^}]*)\}', people).group(1).replace(' ', '')
        for colour in self.colours():
            with self.subTest(colour=colour):
                self.assertIn(colour + ':', keys)


class NothingOnTheBoardMovesIfAskedTests(TestCase):
    """The boards' stylesheets and scripts obey prefers-reduced-motion as the card table's
    do. Their pieces move by script, so the scripts have to ask as well.

    Three stylesheets now: board.css, which every board page loads and which carries the
    blanket, and one for each board. An animation in any of them has to be switched off —
    by its own sheet or by the blanket every board page has."""

    SHEETS = ('board.css', 'snakes.css', 'ludo.css')

    @staticmethod
    def split(css):
        start = css.index('@media (prefers-reduced-motion: reduce)')
        quiet = re.sub(r'/\*.*?\*/', ' ', css[start:], flags=re.S)
        off = ' '.join(re.findall(r'([^{}]+)\{[^{}]*animation:\s*none', quiet))
        bare = re.sub(r'/\*.*?\*/', ' ', css[:start], flags=re.S)
        used = re.findall(r'([^{}@]+)\{[^{}]*animation:\s*(?!none)([\w-]+)', bare)
        return off, used

    def test_every_animation_on_a_board_page_is_switched_off(self):
        """By a rule that actually switches animation off. An earlier version of this
        accepted any mention of the selector in the quiet block — and the snakes' tongues
        are mentioned there only to be hidden, so removing the real blanket passed."""
        blanket, _ = self.split((STATIC / 'board.css').read_text(encoding='utf-8'))
        checked = 0
        for sheet in self.SHEETS:
            off, used = self.split((STATIC / sheet).read_text(encoding='utf-8'))
            off = off + ' ' + blanket
            for selector, name in used:
                selector = ' '.join(selector.split())
                checked += 1
                with self.subTest(sheet=sheet, animation=name, selector=selector):
                    inside_board = selector.startswith(('.board', '.lines'))
                    # A pseudo-element is not an element, and `.board *` does not reach it.
                    pseudo = '::' in selector
                    covered = inside_board and '.board *' in off and (
                        not pseudo or '.board *::before' in off and '.board *::after' in off)
                    self.assertTrue(covered or (selector.startswith('.die') and '.die' in off),
                                    f'{selector} runs "{name}" and is not switched off')
        self.assertGreaterEqual(checked, 6, 'found suspiciously few animations to check')

    def test_everything_that_moves_is_drawn_inside_the_board(self):
        """The snakes, the squares and the people are all children of the board, so the
        board's blanket is theirs too."""
        base = Path(django_settings.BASE_DIR) / 'games' / 'templates' / 'games' / 'user'
        for template, inner in (('room_snakes.html', 'class="lines"'),
                                ('room_ludo.html', 'class="squares"')):
            page = (base / template).read_text(encoding='utf-8')
            with self.subTest(template=template):
                self.assertLess(page.index('class="board '), page.index(inner))
                self.assertIn('board.css', page)

    def test_the_scripts_ask_before_they_move_anybody(self):
        for script in ('snakes.js', 'ludo.js'):
            js = (STATIC / script).read_text(encoding='utf-8')
            self.assertIn('prefers-reduced-motion: reduce', js)
            lines = js.splitlines()
            calls = [i for i, line in enumerate(lines) if '.animate(' in line]
            self.assertGreaterEqual(len(calls), 2)
            for i in calls:
                with self.subTest(script=script, line=i + 1):
                    self.assertIn('still', ' '.join(lines[max(0, i - 4):i + 1]),
                                  'a piece is animated without checking the preference')


class TheHillOfBlocksTests(TestCase):
    """The board is an isometric island of pixel-art blocks painted into one small canvas,
    and it only looks right while three files agree about its size: the canvas in the page,
    the numbers the script paints with, and the shape the stylesheet gives it on screen. Let
    any one drift and the island is stretched, the people stand off their blocks, or the
    pixels are smeared into a blur."""

    def setUp(self):
        self.js = (STATIC / 'snakes.js').read_text(encoding='utf-8')
        self.css = (STATIC / 'snakes.css').read_text(encoding='utf-8')
        self.page = (Path(django_settings.BASE_DIR) / 'games' / 'templates' / 'games' / 'user'
                     / 'room_snakes.html').read_text(encoding='utf-8')

    def numbers(self):
        found = re.search(r'var BP = (\d+), RISE = (\d+), DEPTH = (\d+), HEAD = (\d+);',
                          self.js).groups()
        n = dict(zip(('BP', 'RISE', 'DEPTH', 'HEAD'), (int(v) for v in found)))
        n['Y0'] = n['HEAD'] + 9 * n['RISE'] + 3
        tall = n['Y0'] + 18 * (n['BP'] // 4) + n['BP'] // 4 + n['DEPTH'] + 2
        return n, 10 * n['BP'], tall

    def test_the_canvas_is_the_size_the_script_paints(self):
        _, wide, tall = self.numbers()
        canvas = re.search(r'<canvas[^>]*id="blocks"[^>]*>', self.page).group(0)
        self.assertIn('width="%d"' % wide, canvas)
        self.assertIn('height="%d"' % tall, canvas)
        self.assertIn('var WIDE = 10 * BP, Y0 = HEAD + 9 * RISE + 3, '
                      'TALL = Y0 + 18 * (BP / 4) + BP / 4 + DEPTH + 2;', self.js)

    def test_and_the_stylesheet_keeps_its_shape(self):
        n, wide, tall = self.numbers()
        rule = re.search(r'\.snakes-board \{[^}]*\}', self.css).group(0)
        self.assertIn('width: calc(var(--c) * %g)' % (wide / n['BP']), rule)
        self.assertIn('height: calc(var(--c) * %g)' % (tall / n['BP']), rule)

    def test_the_people_are_the_size_the_script_stands_them(self):
        """`where` centres somebody on their spot using PW; the stylesheet sizes them with
        --pw. If the two disagree, everybody stands a little to one side of their block."""
        pw = re.search(r'var PW = ([\d.]+);', self.js).group(1)
        rule = re.search(r'\.snakes-board \{[^}]*\}', self.css).group(0)
        self.assertIn('--pw: calc(var(--c) * %s)' % pw.lstrip('0'), rule)

    def test_whoever_reaches_a_hundred_still_fits_on_the_canvas(self):
        """The top block stands highest of all; somebody standing on it must not have their
        head cut off by the top of the canvas."""
        n, _, _ = self.numbers()
        pw = float(re.search(r'var PW = ([\d.]+);', self.js).group(1))
        top_of_100 = n['Y0'] - 9 * n['RISE'] - 3          # its top, standing three proud
        person = pw * n['BP'] * 100 / 64                   # the drawing is 64 by 100
        self.assertGreaterEqual(top_of_100 - person, 0)

    def test_the_pixels_stay_pixels(self):
        rule = re.search(r'\.blocks \{[^}]*\}', self.css).group(0)
        self.assertIn('image-rendering: pixelated', rule)
        # Last, so that a browser which knows it uses it over the older spellings.
        self.assertGreater(rule.index('pixelated'), rule.index('crisp-edges'))

    def test_every_block_is_drawn_furthest_first(self):
        """So a block nearer you always covers the one behind it — which is what makes an
        island of blocks look like one rather than like a pile of stickers. In this view the
        distance is `a + b`."""
        self.assertIn('blocks.push({ depth: p.a + p.b, n: n });', self.js)
        self.assertIn('blocks.sort(function (m, k) { return m.depth - k.depth; });', self.js)

