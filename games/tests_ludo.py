"""Ludo — the rules on their own, then through the service, then the pages.

The dice are loaded the same way as on the snakes board: `Dice(6, 3)` rolls a six, then a
three. A piece's place is counted from its own start (games/ludo/board.py), so most of these
set pieces down by hand and roll exactly what the test needs.
"""
import json
import re
from datetime import timedelta
from pathlib import Path

from django.conf import settings as django_settings
from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.urls import reverse
from django.utils import timezone

from games import registry, service
from games.ludo import board, game as ludo_game, rules
from games.models import Game, Room
from games.tests_snakes import STATIC, Dice, sent_by_default, unescape
from games.tests_table import NothingSaysWhichTests, player, sign_in
from games.timing import MISSES_BEFORE_TAKEOVER, TURN_SECONDS

NOW = timezone.now()
Y, H = board.YARD, board.HOME


def fresh(seats=2, first=0, pieces=None):
    state = rules.new_round(list(range(seats)), NOW, Dice(first=first))
    if pieces:
        state['pieces'] = [list(p) for p in pieces]
    return state


def roll(state, *dice, seat=None, opts=None):
    seat = state['turn'] if seat is None else seat
    return rules.roll(state, seat, NOW, Dice(*dice), opts)


class TheBoardTests(TestCase):

    def test_four_yards_four_starts_four_stars(self):
        self.assertEqual(board.COLOURS, ('red', 'green', 'yellow', 'blue'))
        self.assertEqual(board.STARTS, (0, 13, 26, 39))
        self.assertEqual(board.STARS, (8, 21, 34, 47))

    def test_two_players_sit_opposite_each_other(self):
        self.assertEqual(board.yards_for(2), [0, 2])
        self.assertEqual(board.yards_for(3), [0, 1, 2])
        self.assertEqual(board.yards_for(4), [0, 1, 2, 3])

    def test_every_colour_turns_for_home_just_before_its_own_start(self):
        for yard, start in enumerate(board.STARTS):
            with self.subTest(yard=yard):
                self.assertEqual(board.square(yard, 0), start)
                self.assertEqual(board.square(yard, board.LAST_ON_TRACK), (start - 2) % 52)
                self.assertIsNone(board.square(yard, 51))
                self.assertIsNone(board.square(yard, Y))

    def test_the_page_draws_the_same_starts_and_colours(self):
        """The page turns 'this many past its start' into a square with lists of its own.
        If its starts or its colours drift from these, pieces are drawn on the wrong squares
        in the wrong yards and nothing else notices."""
        js = (STATIC / 'ludo.js').read_text(encoding='utf-8')
        starts = re.search(r'var STARTS = \[([^\]]*)\]', js).group(1)
        self.assertEqual(tuple(int(s) for s in starts.split(',')), board.STARTS)
        colours = re.findall(r'"(\w+)"', re.search(r'var COLOURS = \[([^\]]*)\]', js).group(1))
        self.assertEqual(tuple(colours), board.COLOURS)


class ComingOutTests(TestCase):

    def test_everybody_starts_in_the_yard(self):
        state = fresh(4)
        self.assertEqual(state['pieces'], [[Y] * 4] * 4)
        self.assertEqual(state['step'], 'roll')

    def test_a_six_brings_one_out_and_rolls_again(self):
        state, error = roll(fresh(), 6)
        self.assertIsNone(error)
        self.assertEqual(state['pieces'][0], [0, Y, Y, Y])
        self.assertEqual(state['turn'], 0, 'a six rolls again')
        self.assertEqual(state['step'], 'roll')
        self.assertEqual(state['last']['kind'], 'move')
        self.assertTrue(state['last']['auto'], 'four in the yard are one choice, not four')

    def test_anything_else_with_everybody_in_the_yard_passes(self):
        state, _ = roll(fresh(), 3)
        self.assertEqual(state['pieces'][0], [Y] * 4)
        self.assertEqual(state['turn'], 1)
        self.assertEqual(state['last']['kind'], 'pass')
        self.assertEqual(state['last']['reason'], 'none')

    def test_with_the_house_rule_a_one_brings_one_out_too(self):
        opts = {'six_to_open': False}
        state, _ = roll(fresh(), 1, opts=opts)
        self.assertEqual(state['pieces'][0], [0, Y, Y, Y])
        state, _ = roll(fresh(), 2, opts=opts)
        self.assertEqual(state['pieces'][0], [Y] * 4)


class ChoosingTests(TestCase):

    def test_two_different_moves_wait_for_a_choice(self):
        state, _ = roll(fresh(pieces=[[3, 20, Y, Y], [Y] * 4]), 4)
        self.assertEqual(state['step'], 'move')
        self.assertEqual(state['roll'], 4)
        self.assertEqual(state['pieces'][0], [3, 20, Y, Y], 'nothing moved yet')
        self.assertEqual(state['last']['kind'], 'roll')
        self.assertEqual(sorted(state['last']['options']), [0, 1])

    def test_two_on_one_square_are_one_choice(self):
        state, _ = roll(fresh(pieces=[[7, 7, Y, Y], [Y] * 4]), 2)
        self.assertEqual(state['step'], 'roll')
        self.assertEqual(sorted(state["pieces"][0]), [Y, Y, 7, 9])

    def test_the_choice_is_made(self):
        state, _ = roll(fresh(pieces=[[3, 20, Y, Y], [Y] * 4]), 4)
        state, error = rules.move(state, 0, 1, NOW, opts=None)
        self.assertIsNone(error)
        self.assertEqual(state['pieces'][0], [3, 24, Y, Y])
        self.assertEqual(state['turn'], 1)
        self.assertFalse(state['last']['auto'])

    def test_what_cannot_be_chosen(self):
        state, _ = roll(fresh(pieces=[[3, 20, Y, Y], [Y] * 4]), 4)
        for seat, piece, why in ((0, 2, 'That one cannot move.'),
                                 (0, 9, 'That one cannot move.'),
                                 (0, None, 'That one cannot move.'),
                                 (0, True, 'That one cannot move.'),
                                 (1, 0, 'It is not your turn.')):
            with self.subTest(piece=piece):
                _, error = rules.move(state, seat, piece, NOW)
                self.assertEqual(error, why)
        _, error = rules.roll(state, 0, NOW, Dice(1))
        self.assertEqual(error, 'Pick which one to move.')
        _, error = rules.move(fresh(), 0, 0, NOW)
        self.assertEqual(error, 'Roll first.')


class SendingHomeTests(TestCase):
    """Red starts at 0 and green — the second seat of four — at 13. A red piece 13 squares
    past its start stands on green's start; one 15 past stands two in front of it."""

    def test_landing_on_somebody_sends_them_back_and_rolls_again(self):
        # Green's piece is 2 past its start: square 15. Red at 11 rolls a 4 onto it.
        state = fresh(4, pieces=[[11, Y, Y, Y], [2, Y, Y, Y], [Y] * 4, [Y] * 4])
        state, _ = roll(state, 4)
        self.assertEqual(state['pieces'][1][0], Y)
        self.assertEqual(state['last']['captured'], [[1, 0, 2]])
        self.assertEqual(state['turn'], 0, 'sending somebody home earns another roll')

    def test_nobody_can_be_sent_home_from_a_star(self):
        # Square 8 is a star. Green's piece 47 past its start is on it (13 + 47 = 60 = 8).
        state = fresh(4, pieces=[[5, Y, Y, Y], [47, Y, Y, Y], [Y] * 4, [Y] * 4])
        state, _ = roll(state, 3)
        self.assertEqual(state['pieces'][1][0], 47)
        self.assertEqual(state['last']['captured'], [])

    def test_or_from_a_start_square(self):
        # Red's piece lands on green's start (13), where green has just come out.
        state = fresh(4, pieces=[[9, Y, Y, Y], [0, Y, Y, Y], [Y] * 4, [Y] * 4])
        state, _ = roll(state, 4)
        self.assertEqual(state['pieces'][1][0], 0)

    def test_without_safe_squares_a_star_is_just_a_square(self):
        state = fresh(4, pieces=[[5, Y, Y, Y], [47, Y, Y, Y], [Y] * 4, [Y] * 4])
        state, _ = roll(state, 3, opts={'safe_squares': False})
        self.assertEqual(state['pieces'][1][0], Y)

    def test_your_own_never_send_each_other_home(self):
        state = fresh(pieces=[[3, 7, Y, Y], [Y] * 4])
        state, _ = roll(state, 4)
        state, _ = rules.move(state, 0, 0, NOW)
        self.assertEqual(state['pieces'][0][:2], [7, 7])

    def test_no_bonus_roll_without_the_rule(self):
        state = fresh(4, pieces=[[11, Y, Y, Y], [2, Y, Y, Y], [Y] * 4, [Y] * 4])
        state, _ = roll(state, 4, opts={'bonus_rolls': False})
        self.assertEqual(state['pieces'][1][0], Y)
        self.assertEqual(state['turn'], 1)


class GettingHomeTests(TestCase):

    def test_home_has_to_be_reached_exactly(self):
        state = fresh(pieces=[[53, Y, Y, Y], [Y] * 4])
        state, _ = roll(state, 5)
        self.assertEqual(state['pieces'][0][0], 53, 'a five from 53 would overshoot')
        self.assertEqual(state['last']['kind'], 'pass')
        state = fresh(pieces=[[53, Y, Y, Y], [Y] * 4])
        state, _ = roll(state, 3)
        self.assertEqual(state['pieces'][0][0], H)
        self.assertTrue(state['last']['home'])
        self.assertEqual(state['turn'], 0, 'getting one home earns another roll')

    def test_the_last_one_home_wins(self):
        state = fresh(pieces=[[H, H, H, 52], [Y] * 4])
        state, _ = roll(state, 4)
        self.assertEqual(state['phase'], 'over')
        self.assertEqual(state['winner'], 0)
        self.assertIsNone(state['turn_until'])
        self.assertEqual(rules.round_points(state), 1)
        _, error = rules.roll(state, 1, NOW, Dice(2))
        self.assertEqual(error, 'That round is over.')


class SixesTests(TestCase):

    def test_three_sixes_in_a_row_lose_the_turn(self):
        state = fresh(pieces=[[10, Y, Y, Y], [Y] * 4])
        state, _ = roll(state, 6)          # out comes another, or the first moves: a choice
        if state['step'] == 'move':
            state, _ = rules.move(state, 0, 0, NOW)
        state, _ = roll(state, 6)
        if state['step'] == 'move':
            state, _ = rules.move(state, 0, 0, NOW)
        self.assertEqual(state['turn'], 0)
        before = [list(p) for p in state['pieces']]
        state, _ = roll(state, 6)
        self.assertEqual(state['last']['reason'], 'sixes')
        self.assertEqual(state['pieces'], before, 'the third six moves nothing')
        self.assertEqual(state['turn'], 1)

    def test_a_six_with_nothing_to_move_still_rolls_again(self):
        state = fresh(pieces=[[53, H, H, H], [Y] * 4])
        state, _ = roll(state, 6)
        self.assertEqual(state['last']['kind'], 'pass')
        self.assertTrue(state['last']['again'])
        self.assertEqual(state['turn'], 0)

    def test_without_the_rule_a_six_is_just_a_six(self):
        state, _ = roll(fresh(pieces=[[10, Y, Y, Y], [Y] * 4]), 6, opts={'six_again': False})
        if state['step'] == 'move':
            state, _ = rules.move(state, 0, 0, NOW, opts={'six_again': False})
        self.assertEqual(state['turn'], 1)


class TheClockTests(TestCase):

    def test_a_turn_that_runs_out_is_rolled_and_moved_for(self):
        state = fresh(pieces=[[3, 20, Y, Y], [Y] * 4])
        later = NOW + timedelta(seconds=TURN_SECONDS + 1)
        state, moved = rules.tick(state, later, Dice(4))
        self.assertTrue(moved)
        self.assertEqual(state['misses'][0], 1)
        self.assertEqual(state['turn'], 1, 'the roll was used, not left waiting')
        self.assertTrue(state['last']['forced'])

    def test_nothing_happens_before_time(self):
        state = fresh()
        state, moved = rules.tick(state, NOW + timedelta(seconds=5), Dice(4))
        self.assertFalse(moved)

    def test_three_in_a_row_names_the_seat(self):
        state = fresh()
        state['misses'][1] = MISSES_BEFORE_TAKEOVER
        self.assertEqual(rules.stuck_seat(state), 1)

    def test_the_clock_alone_can_finish_a_game(self):
        """A table everybody has walked away from still ends, rather than sitting there
        for ever with a clock nobody looks at."""
        import random
        state, t = fresh(), NOW
        for i in range(20000):
            if state['phase'] != 'playing':
                break
            t += timedelta(seconds=TURN_SECONDS + 1)
            state, _ = rules.tick(state, t, random.Random(i))
        self.assertEqual(state['phase'], 'over')


class ChoosingForSomebodyTests(TestCase):

    def setUp(self):
        self.state = fresh(4, pieces=[[11, 30, Y, Y], [2, Y, Y, Y], [Y] * 4, [Y] * 4])
        self.state['step'], self.state['roll'] = 'move', 4

    def test_sending_somebody_home_comes_first(self):
        self.assertEqual(rules.best(self.state, 0), 0)

    def test_then_getting_one_home(self):
        state = fresh(pieces=[[52, 20, Y, Y], [Y] * 4])
        state['step'], state['roll'] = 'move', 4
        self.assertEqual(rules.best(state, 0), 0)

    def test_the_server_rolls_and_moves_in_one_answer(self):
        """One think a turn. A roll and then a second ten-second wait to see which piece
        moves is a turn nobody would sit through twice."""
        state = fresh(pieces=[[3, 20, Y, Y], [Y] * 4])
        state, error = ludo_game.apply(state, 0, ludo_game.choose(state, 0), NOW, Dice(4))
        self.assertIsNone(error)
        self.assertEqual(state['step'], 'roll')
        self.assertEqual(state['turn'], 1)
        self.assertEqual(state['last']['kind'], 'move')


class WhatABrowserSeesTests(TestCase):

    def test_nothing_about_who_is_played_by_the_server(self):
        state = fresh()
        state['think_until'] = NOW.isoformat()
        view = rules.view(state, 0)
        self.assertNotIn('think_until', view)
        self.assertNotIn('misses', view)

    def test_the_choice_is_shown_to_the_one_making_it(self):
        state, _ = roll(fresh(pieces=[[3, 20, Y, Y], [Y] * 4]), 4)
        mine, theirs = rules.view(state, 0), rules.view(state, 1)
        self.assertTrue(mine['can_move'])
        self.assertFalse(theirs['can_move'])
        self.assertFalse(mine['can_roll'])
        self.assertEqual(mine['roll'], 4)
        self.assertEqual(sorted(mine['options']), [0, 1])

    def test_safe_squares_are_only_sent_when_they_are_safe(self):
        self.assertEqual(len(rules.view(fresh(), 0)['board']['safe']), 8)
        self.assertEqual(rules.view(fresh(), 0, {'safe_squares': False})['board']['safe'], [])


# --------------------------------------------------------------------------- #
# Through the service
# --------------------------------------------------------------------------- #
class ALudoTableTests(TestCase):

    def setUp(self):
        self.player = player()

    def test_it_is_in_the_registry(self):
        self.assertIs(registry.of('ludo'), ludo_game)
        self.assertIn(('ludo', 'Ludo'), registry.CHOICES)

    def test_four_is_the_most(self):
        room = service.make_room(self.player, game_key='ludo')
        service.fill(room, 6)
        self.assertEqual(room.seats.count(), 4)
        late = player('Ravi', 'ravi@example.com')
        seat, error = service.join(room, late)
        self.assertIsNone(seat)
        self.assertEqual(error, 'That table is full.')

    def test_the_other_games_still_seat_six(self):
        room = service.make_room(self.player)
        service.fill(room, 6)
        self.assertEqual(room.seats.count(), 6)

    def test_a_game_through_the_service(self):
        room = service.make_room(self.player, game_key='ludo')
        service.fill(room, 2)
        game, error = service.start(room, rng=Dice(first=0))
        self.assertIsNone(error)
        self.assertEqual(game.state['yards'], [0, 2])
        game, error = service.act(game, 0, 'roll', {}, rng=Dice(6, 2))
        self.assertIsNone(error)
        self.assertEqual(game.state['pieces'][0][0], 0)

    def test_the_seat_the_server_plays_answers_once_a_turn(self):
        room = service.make_room(self.player, game_key='ludo')
        service.fill(room, 2)
        game, _ = service.start(room, rng=Dice(first=1))
        self.assertTrue(game.state['think_until'])
        later = timezone.now() + timedelta(seconds=ludo_game.THINK + 1)
        game = service.catch_up(game, later, Dice(3, 3, 3))
        self.assertEqual(game.state['turn'], 0, 'it rolled, had nothing to move, and passed')


# --------------------------------------------------------------------------- #
# The pages
# --------------------------------------------------------------------------- #
class MakingALudoTableTests(TestCase):

    def setUp(self):
        self.player = player()
        sign_in(self.client)
        self.page = self.client.get(reverse('games_home')).content.decode()

    def newest(self):
        return Room.objects.order_by('-id').first()

    def test_picking_ludo_makes_a_table_that_plays_by_the_box(self):
        reply = self.client.post(reverse('games_new'), sent_by_default(self.page, game='ludo'))
        self.assertEqual(reply.status_code, 302)
        room = self.newest()
        self.assertEqual(room.game_key, 'ludo')
        self.assertEqual(room.options, rules.DEFAULTS)
        self.assertEqual(room.target, 0)

    def test_the_boards_six_and_ludos_six_do_not_answer_for_each_other(self):
        """Both games have a "six rolls again" on the one form. Untick the board's, leave
        Ludo's ticked, and the board must not come out with it on — which is what one name
        for two boxes did."""
        sent = sent_by_default(self.page, game='snakes')
        sent.pop('six_again')
        self.client.post(reverse('games_new'), sent)
        self.assertFalse(self.newest().options['six_again'])
        sent = sent_by_default(self.page, game='ludo')
        sent.pop('ludo_six_again')
        self.client.post(reverse('games_new'), sent)
        self.assertEqual(self.newest().game_key, 'ludo')
        self.assertFalse(self.newest().options['six_again'])

    def test_a_ludo_table_plays_to_wins(self):
        self.client.post(reverse('games_new'),
                         sent_by_default(self.page, game='ludo', ludo_target='5'))
        self.assertEqual(self.newest().target, 5)

    def test_its_rules_are_in_a_block_of_their_own(self):
        form = self.page[self.page.index('action="/games/new"'):]
        form = form[:form.index('</form>')]
        ludo = form[form.index('class="for-ludo"'):]
        self.assertIn('name="ludo_six_to_open"', ludo)
        self.assertNotIn('name="stacking"', ludo)


class TheLudoPageTests(TestCase):

    def setUp(self):
        self.player = player()
        sign_in(self.client)
        self.room = service.make_room(self.player, game_key='ludo')
        service.fill(self.room, 4)

    def page(self):
        return self.client.get(reverse('games_room', args=[self.room.code]))

    def test_a_ludo_table_gets_the_ludo_page(self):
        reply = self.page()
        self.assertTemplateUsed(reply, 'games/user/room_ludo.html')
        html = reply.content.decode()
        for asset in ('games/ludo.js', 'games/ludo.css', 'games/board.css'):
            self.assertIn(asset, html)
        self.assertNotIn('id="table"', html)
        self.assertIn('Four is the most', html)

    def test_the_page_ships_with_the_board_in_play(self):
        service.start(self.room, rng=Dice(first=0))
        html = self.page().content.decode()
        boot = json.loads(unescape(re.search(r'data-boot="([^"]*)"', html).group(1)))
        self.assertEqual(boot['game_key'], 'ludo')
        self.assertEqual(boot['game']['pieces'], [[Y] * 4] * 4)
        self.assertTrue(boot['game']['can_roll'])

    def test_rolling_and_choosing_through_the_view(self):
        game, _ = service.start(self.room, rng=Dice(first=0))
        state = dict(game.state)
        state['pieces'][0] = [3, 20, Y, Y]
        Game.objects.filter(pk=game.pk).update(state=state)
        url = reverse('games_move', args=[self.room.code])
        reply = self.client.post(url, data=json.dumps({'what': 'roll'}),
                                 content_type='application/json')
        self.assertEqual(reply.status_code, 200)
        view = reply.json()['game']
        if view['can_move']:
            reply = self.client.post(url, data=json.dumps({'what': 'move',
                                                           'piece': view['options'][0]}),
                                     content_type='application/json')
            self.assertIsNone(reply.json().get('error'))
            self.assertEqual(reply.json()['game']['last']['kind'], 'move')

    def test_the_page_never_says_who_is_played_by_the_server(self):
        service.start(self.room, rng=Dice(first=0))
        for url in (reverse('games_room', args=[self.room.code]),
                    reverse('games_poll', args=[self.room.code])):
            flat = self.client.get(url).content.decode().lower()
            for word in NothingSaysWhichTests.WORDS:
                with self.subTest(url=url, word=word):
                    self.assertIsNone(re.search(r'\b' + word + r'\b', flat))

    def test_the_console_shows_pieces_home(self):
        service.start(self.room, rng=Dice(first=0))
        User.objects.create_superuser('admin', 'a@example.com', 'pw-for-tests-1234')
        console = Client()
        console.force_login(User.objects.get(username='admin'))
        html = console.get(reverse('games_room_admin', args=[self.room.code])).content.decode()
        self.assertIn('Ludo', html)
        self.assertIn('<th>Home</th>', html)
        self.assertIn('safe_squares', html)
        self.assertIn('yard', html)


class HowLongTheServerThinksTests(TestCase):
    """Ten seconds was asked for at the card table and three on a board, and they are
    different numbers on purpose: a card is a decision and a roll is not."""

    def test_a_board_answers_in_three(self):
        from games.snakes import game as snakes_game
        from games.timing import BOARD_THINK
        self.assertEqual(BOARD_THINK, 3.0)
        for g in (snakes_game, ludo_game):
            with self.subTest(game=g.KEY):
                self.assertEqual(g.think_seconds(), BOARD_THINK)

    def test_the_card_table_still_answers_in_ten(self):
        from games.timing import THINK
        self.assertEqual(THINK, 10.0)
        self.assertEqual(registry.of('uno').think_seconds(), THINK)

    def test_through_the_service_a_board_seat_waits_three_seconds(self):
        room = service.make_room(player(), game_key='snakes')
        service.fill(room, 2)
        game, _ = service.start(room, rng=Dice(first=1))
        started = timezone.datetime.fromisoformat(game.state['turn_until']) \
            - timedelta(seconds=TURN_SECONDS)
        answers = timezone.datetime.fromisoformat(game.state['think_until'])
        self.assertAlmostEqual((answers - started).total_seconds(), 3.0, delta=0.5)


class TheScriptsAreSafeToShipTests(TestCase):
    """Two things nothing else watches on the client."""

    def test_no_script_in_the_module_names_the_thing_it_must_not(self):
        for script in ('ludo.js', 'board.css', 'ludo.css', 'people.js'):
            text = (STATIC / script).read_text(encoding='utf-8').lower()
            for word in ('bot', 'robot', 'computer', 'cpu'):
                with self.subTest(script=script, word=word):
                    self.assertIsNone(re.search(r'\b' + word + r'\b', text))

    def test_the_people_say_how_tall_they_are(self):
        """Every board stands people on squares by their feet, using the drawing's own
        proportions. If the drawing changes shape and the scripts keep a number of their
        own, everybody floats a little off the board or sinks into it."""
        people = (STATIC / 'people.js').read_text(encoding='utf-8')
        self.assertIn('RATIO: VIEW.h / VIEW.w', people)
        for script in ('snakes.js', 'ludo.js', 'user.js'):
            js = (STATIC / script).read_text(encoding='utf-8')
            with self.subTest(script=script):
                self.assertIn('People.RATIO', js)
                self.assertNotIn('118 / 64', js)
