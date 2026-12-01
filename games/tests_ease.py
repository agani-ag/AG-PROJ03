"""The tables made easier: UNO called for you, Ludo's choices said in plain words, dice that
are kind to the person throwing them, and people who each have a nature of their own.

Every one of these was asked for as "easier for the user", and every one of them is the
kind of change that is easy to get subtly wrong — a call left behind by a refused card, a
preview that disagrees with the move it previews, a kind die that is quietly handed to the
seats the server plays as well. Those are what this file is about.
"""
import copy
import random
import re
from pathlib import Path

from django.conf import settings as django_settings
from django.test import TestCase

from games.ludo import board as ludo_board, rules as ludo
from games.snakes import board as snakes_board, game as snakes_game, rules as snakes
from games.tests_rules import Fixed, at, card, other, table
from games.tests_snakes import NOW, Dice, fresh as snakes_fresh
from games.uno import game as uno_game, rules as uno

STATIC = Path(django_settings.BASE_DIR) / 'static' / 'games'
TEMPLATES = Path(django_settings.BASE_DIR) / 'games' / 'templates' / 'games' / 'user'


def play(state, seat, which, opts=None):
    """A card played the way a player's tap arrives: through the game's ACTIONS."""
    return uno_game.ACTIONS['play'](state, seat, {'card': which}, at(1), random.Random(1),
                                    opts)


class UnoIsCalledForYouTests(TestCase):

    def two_left(self):
        return table([[card('red', '9'), card('blue', '1')], [0], [1]], top=card('red', '3'))

    def test_it_is_on_unless_somebody_turns_it_off(self):
        self.assertTrue(uno.DEFAULTS['auto_uno'])
        self.assertTrue(uno.options({})['auto_uno'])

    def test_playing_your_second_to_last_card_calls_it(self):
        state, error = play(self.two_left(), 0, card('red', '9'))
        self.assertIsNone(error)
        self.assertEqual(len(state['hands'][0]), 1)
        self.assertTrue(state['said_uno'][0])
        self.assertIsNone(state['uno'], 'there is no window, so nobody can catch you')
        _, error = uno.catch(state, 1, at(2))
        self.assertEqual(error, 'There is nobody to catch.')

    def test_with_it_off_you_can_still_be_caught(self):
        state, _ = play(self.two_left(), 0, card('red', '9'), {'auto_uno': False})
        self.assertFalse(state['said_uno'][0])
        self.assertEqual(state['uno']['seat'], 0)
        state, error = uno.catch(state, 1, at(2))
        self.assertIsNone(error)
        self.assertEqual(len(state['hands'][0]), 3)

    def test_a_card_the_rules_refuse_leaves_no_call_behind(self):
        """The blue 1 does not go on a red 3. Had the call gone in first, it would still be
        standing when the hand grows again — and count for a UNO never earned."""
        state, error = play(self.two_left(), 0, card('blue', '1'))
        self.assertIsNotNone(error)
        self.assertFalse(state['said_uno'][0])
        self.assertEqual(len(state['hands'][0]), 2)

    def test_it_does_nothing_with_more_than_two_in_hand(self):
        state = table([[card('red', '9'), card('blue', '1'), card('green', '4')], [0], [1]],
                      top=card('red', '3'))
        state, _ = play(state, 0, card('red', '9'))
        self.assertFalse(state['said_uno'][0])

    def test_it_is_somebody_elses_turn_and_nothing_happens(self):
        state = self.two_left()
        state['turn'] = 1
        state, error = play(state, 0, card('red', '9'))
        self.assertEqual(error, 'It is not your turn.')
        self.assertFalse(state['said_uno'][0])

    def test_the_switch_is_on_the_first_screen_and_in_the_lobby(self):
        home = (TEMPLATES / 'home.html').read_text(encoding='utf-8')
        room = (TEMPLATES / 'room.html').read_text(encoding='utf-8')
        self.assertIn('name="auto_uno" checked', home)
        self.assertIn('name="auto_uno" {% if options.auto_uno %}checked{% endif %}', room)

    def test_the_button_only_pulses_to_call_it_when_nobody_calls_it_for_you(self):
        js = (STATIC / 'user.js').read_text(encoding='utf-8')
        self.assertIn('var call = !auto && held > 0 && held <= 2 && !said;', js)


class LudoSaysWhatAMoveDoesTests(TestCase):
    """`outcome` is a second answer to the question `_move` answers. Two answers to one
    question drift — so they are held to each other over thousands of real positions."""

    def test_the_preview_is_exactly_what_the_move_then_does(self):
        rng = random.Random(41)
        opts = ludo.options()
        checked = 0
        for game in range(120):
            state = ludo.new_round(list(range(rng.choice((2, 3, 4)))), NOW, rng)
            for _ in range(400):
                if state['phase'] != 'playing':
                    break
                seat = state['turn']
                if state['step'] == 'roll':
                    state, _ = ludo.roll(state, seat, NOW, rng)
                    continue
                for piece in ludo.movable(state, seat, state['roll'], opts):
                    said = ludo.outcome(state, seat, piece, opts)
                    done, error = ludo.move(copy.deepcopy(state), seat, piece, NOW)
                    self.assertIsNone(error)
                    last = done['last']
                    self.assertEqual(said['to'], last['to'])
                    self.assertEqual(said['from'], last['from'])
                    self.assertEqual(said['home'], last['home'])
                    self.assertEqual(said['captures'], [c[:2] for c in last['captured']])
                    self.assertEqual(said['opens'], last['from'] == ludo_board.YARD)
                    checked += 1
                piece = rng.choice(ludo.movable(state, seat, state['roll'], opts))
                state, _ = ludo.move(state, seat, piece, NOW)
        self.assertGreater(checked, 3000)

    def test_a_capture_is_named_before_it_happens(self):
        state = ludo.new_round([0, 1], NOW, Dice(first=0))
        yards = state['yards']
        # Seat 1's piece stands on the square seat 0 reaches with a two from its 10 — not
        # 13, which is green's start and so a safe square nobody is captured on.
        spot = ludo_board.square(yards[0], 12)
        there = next(p for p in range(51) if ludo_board.square(yards[1], p) == spot)
        # Two of seat 0's out, so a two is a real choice rather than a move made for them.
        state['pieces'] = [[10, 30, -1, -1], [there, -1, -1, -1]]
        state, _ = ludo.roll(state, 0, NOW, Dice(2))
        plans = {p['piece']: p for p in ludo.view(state, 0)['plans']}
        self.assertEqual(plans[0]['captures'], [[1, 0]])
        self.assertFalse(plans[0]['safe'])
        self.assertEqual(plans[1]['captures'], [])

    def test_one_plan_per_move_that_is_actually_different(self):
        """Four in the yard and a six is one choice — bring one out — not four."""
        state = ludo.new_round([0, 1], NOW, Dice(first=0))
        state['pieces'] = [[-1, -1, -1, 20], [-1, -1, -1, -1]]
        state, _ = ludo.roll(state, 0, NOW, Dice(6))
        plans = ludo.view(state, 0)['plans']
        self.assertEqual(len(plans), 2)
        self.assertEqual(sum(1 for p in plans if p['opens']), 1)

    def test_home_and_the_home_lane_are_told_apart(self):
        state = ludo.new_round([0, 1], NOW, Dice(first=0))
        state['pieces'] = [[52, 48, -1, -1], [-1, -1, -1, -1]]
        state, _ = ludo.roll(state, 0, NOW, Dice(4))
        plans = {p['piece']: p for p in ludo.view(state, 0)['plans']}
        self.assertTrue(plans[0]['home'])
        self.assertFalse(plans[0]['lane'])
        self.assertTrue(plans[1]['lane'])
        self.assertFalse(plans[1]['home'])

    def test_nobody_is_asked_to_count_squares_any_more(self):
        js = (STATIC / 'ludo.js').read_text(encoding='utf-8')
        self.assertNotIn('"From " + from', js)
        for words in ('Bring a new one out', 'Get one home!', 'Into your home lane'):
            self.assertIn(words, js)


class KindDiceTests(TestCase):
    """A player's own throw dodges snakes and finds ladders; nobody else's does."""

    def roll(self, at_, *throws, opts=None, seat=0):
        state = snakes_fresh(at=at_, first=seat)
        return snakes_game.ACTIONS['roll'](state, seat, {}, NOW, Dice(*throws), opts)

    def test_it_is_on_unless_somebody_turns_it_off(self):
        self.assertTrue(snakes.DEFAULTS['kind_dice'])

    def test_a_throw_onto_a_snake_is_thrown_again(self):
        # 85 and a three is 88, the snake down to 67; the second throw, a two, is 87.
        state, _ = self.roll([85, 0], 3, 2)
        self.assertEqual(state['at'][0], 87)

    def test_but_only_twice(self):
        # 85: a three is the snake, and so is the third throw — it stands.
        state, _ = self.roll([85, 0], 3, 3, 3)
        self.assertEqual(state['at'][0], 67)

    def test_a_ladder_in_reach_gets_one_more_try_and_is_kept_only_if_it_climbs(self):
        # 32: a four is the ladder at 36. A one misses it; the extra throw, the four, climbs.
        state, _ = self.roll([32, 0], 1, 4)
        self.assertEqual(state['at'][0], 64)
        # And when the extra throw misses too, the first throw stands.
        state, _ = self.roll([32, 0], 1, 2)
        self.assertEqual(state['at'][0], 33)

    def test_with_it_off_the_dice_are_the_dice(self):
        state, _ = self.roll([85, 0], 3, opts={'kind_dice': False})
        self.assertEqual(state['at'][0], 67)

    def test_waiting_for_a_six_it_tries_for_a_six(self):
        opts = {'six_to_start': True}
        state, _ = self.roll([0, 0], 2, 6, 4, opts=opts)
        self.assertEqual(state['last']['roll'], 6)
        self.assertFalse(state['last']['waiting'])

    def test_the_seats_this_server_plays_throw_fair_dice(self):
        """`apply` is how the server's own seats move. It must never be handed the kind die
        — that is the whole of what makes the person playing likelier to win."""
        state = snakes_fresh(at=[85, 0])
        state, _ = snakes_game.apply(state, 0, {'what': 'roll'}, NOW, Dice(3))
        self.assertEqual(state['at'][0], 67, 'a snake for the server is a snake')

    def test_over_many_games_the_person_wins_a_good_share(self):
        """Seat 0 throws through ACTIONS, as a person does; the other three through `apply`,
        as the server's seats do. Fair dice would give seat 0 a quarter of the wins."""
        rng = random.Random(5)
        won = 0
        games = 600
        for _ in range(games):
            state = snakes.new_round([0, 1, 2, 3], NOW, rng)
            while state['phase'] == 'playing':
                seat = state['turn']
                if seat == 0:
                    state, _ = snakes_game.ACTIONS['roll'](state, 0, {}, NOW, rng, None)
                else:
                    state, _ = snakes_game.apply(state, seat, {'what': 'roll'}, NOW, rng)
            won += state['winner'] == 0
        self.assertGreater(won / games, 0.45)
        self.assertLess(won / games, 0.75, 'kind, not certain')

    def test_the_switch_is_on_the_first_screen_and_in_the_lobby(self):
        home = (TEMPLATES / 'home.html').read_text(encoding='utf-8')
        room = (TEMPLATES / 'room_snakes.html').read_text(encoding='utf-8')
        self.assertIn('name="kind_dice" checked', home)
        self.assertIn('name="exact_finish">', home, 'off on a new table: nobody goes back')
        self.assertIn('name="kind_dice" {% if options.kind_dice %}checked{% endif %}', room)


class EverybodyHasANatureTests(TestCase):
    """people.js gives everybody a nature and the habits that go with it; user.css moves
    them. A habit with no animation is somebody who freezes for two seconds."""

    def setUp(self):
        self.js = (STATIC / 'people.js').read_text(encoding='utf-8')
        self.css = (STATIC / 'user.css').read_text(encoding='utf-8')

    def natures(self):
        block = re.search(r'var NATURES = \{(.*?)\n  \};', self.js, re.S).group(1)
        return {name: re.findall(r'"(\w+)"', habits)
                for name, habits in re.findall(r'(\w+):\s*\{[^}]*habits: \[([^\]]*)\]', block)}

    def durations(self):
        block = re.search(r'var HABIT_MS = \{(.*?)\};', self.js, re.S).group(1)
        return dict((k, int(v)) for k, v in re.findall(r'(\w+): (\d+)', block))

    def test_eight_natures_each_with_habits_of_its_own(self):
        natures = self.natures()
        self.assertEqual(len(natures), 8)
        seen = [tuple(sorted(set(h))) for h in natures.values()]
        self.assertEqual(len(set(seen)), 8, 'two natures that do the same things are one')

    def test_every_habit_has_a_length_and_moves_something(self):
        durations = self.durations()
        habits = {h for hs in self.natures().values() for h in hs} | {'cheer', 'shock', 'sad'}
        for habit in sorted(habits):
            with self.subTest(habit=habit):
                self.assertIn(habit, durations)
                rules = re.findall(r'svg\[data-acting\]\.act-' + habit
                                   + r' \.\w+ \{ animation: ([\w-]+) ([\d.]+)s', self.css)
                self.assertTrue(rules, habit + ' moves nothing')
                for name, seconds in rules:
                    self.assertIn('@keyframes ' + name + ' ', self.css)

    def test_four_people_in_a_row_are_four_different_natures(self):
        """The four pieces one Ludo player moves have consecutive seeds. Three steps round
        eight natures never repeats inside four."""
        self.assertIn('n + seed * 3', self.js)
        for base in range(64):
            with self.subTest(base=base):
                got = {(base + seed * 3) % 8 for seed in range(4)}
                self.assertEqual(len(got), 4)

    def test_nobody_does_anything_for_somebody_who_asked_for_less_motion(self):
        self.assertIn('prefers-reduced-motion: reduce', self.js)
        self.assertIn('if (clock || calm || !nextAt) { return; }', self.js)
        self.assertIn('if (calm || !node || !HABIT_MS[how]) { return; }', self.js)

    def test_never_more_than_three_at_once_and_never_while_it_matters(self):
        self.assertIn('MOST_AT_ONCE = 3', self.js)
        for busy in ('"on"', '"pick"', '"turn"', '"leaving"', '".queue"', '".line.mine"'):
            self.assertIn(busy, self.js)

    def test_the_games_tell_people_what_happened_to_them(self):
        for script, hook in (('snakes.js', 'People.react(pieces[seat]'),
                             ('ludo.js', 'People.react(pieces[keyOf(last.seat, last.piece)], "cheer")'),
                             ('user.js', 'People.react(lineNodes[index], "shock")')):
            with self.subTest(script=script):
                self.assertIn(hook, (STATIC / script).read_text(encoding='utf-8'))


class NobodyGoesBackwardsTests(TestCase):

    def test_the_board_holds_no_snake_head_in_the_nineties_but_one(self):
        """Ninety to a hundred is where the old board was cruellest: 93, 95 and 98 were all
        snakes. One is left, and it is short."""
        heads = [h for h in snakes_board.SNAKES if h > 90]
        self.assertEqual(len(heads), 1)
        self.assertLessEqual(heads[0] - snakes_board.SNAKES[heads[0]], 20)

    def test_the_page_never_walks_anybody_back_off_a_hundred(self):
        js = (STATIC / 'snakes.js').read_text(encoding='utf-8')
        self.assertNotIn('bounced', js)
        self.assertIn('for (var n = last.from + 1; n <= last.landed; n += 1) { out.push(n); }',
                      js)


class TheTableSaysWhoGotCardsTests(TestCase):
    """Asked for: "When User Use +2 Or +4 - Show A Proper Message - +4 Will Adding to X User".
    Every way the rules hand somebody cards leaves `news` saying who, how many, why and who
    did it — and a test for each, because the one that is forgotten is the one that leaves
    a count jumping with no explanation."""

    STACK = {'stacking': True}

    def test_a_draw_two_says_who_takes_two_and_who_played_it(self):
        state = table([[card('red', 'draw2'), card('blue', '4')], [0], [1]], top=card('red', '3'))
        state, _ = uno.play(state, 0, card('red', 'draw2'), at(1))
        news = state['news']
        self.assertEqual((news['seat'], news['n'], news['why'], news['by']), (1, 2, 'draw2', 0))

    def test_a_wild_draw_four_says_four(self):
        state = table([[card(None, 'draw4'), card('blue', '4')], [0], [1]], top=card('red', '3'))
        state, _ = uno.play(state, 0, card(None, 'draw4'), at(1))
        state, _ = uno.choose_colour(state, 0, 'blue', at(2))
        news = state['news']
        self.assertEqual((news['seat'], news['n'], news['why'], news['by']), (1, 4, 'draw4', 0))

    def test_going_out_on_a_plus_two_still_says_so(self):
        state = table([[card('red', 'draw2')], [0], [1]], top=card('red', '3'))
        state, _ = uno.play(state, 0, card('red', 'draw2'), at(1))
        self.assertEqual(state['phase'], 'over')
        self.assertEqual((state['news']['seat'], state['news']['n']), (1, 2))

    def test_a_stack_says_how_many_are_waiting_and_then_who_took_them(self):
        state = table([[card('red', 'draw2'), card('blue', '4')],
                       [other('blue', 'draw2'), card('green', '4')],
                       [card('green', '9')]], top=card('red', '3'))
        state, _ = uno.play(state, 0, card('red', 'draw2'), at(1), opts=self.STACK)
        self.assertEqual((state['news']['why'], state['news']['seat'], state['news']['n']),
                         ('stack', 1, 2))
        state, _ = uno.play(state, 1, other('blue', 'draw2'), at(2), opts=self.STACK)
        self.assertEqual((state['news']['why'], state['news']['seat'], state['news']['n'],
                          state['news']['by']), ('stack', 2, 4, 1))
        state, _ = uno.draw(state, 2, at(3), opts=self.STACK)
        self.assertEqual((state['news']['why'], state['news']['seat'], state['news']['n']),
                         ('draw2', 2, 4))

    def test_being_caught_says_who_caught_whom(self):
        state = table([[card('red', '9'), card('blue', '1')], [0], [1]], top=card('red', '3'))
        state, _ = uno.play(state, 0, card('red', '9'), at(1))
        state, _ = uno.catch(state, 2, at(2))
        news = state['news']
        self.assertEqual((news['seat'], news['n'], news['why'], news['by']), (0, 2, 'caught', 2))

    def test_one_card_from_the_pile_says_whether_it_fits_to_its_owner_only(self):
        state = table([[card('blue', '9')], [0], [1]], top=card('red', '3'),
                      pile=[card('green', '2')])
        state, _ = uno.draw(state, 0, at(1))
        self.assertEqual((state['news']['why'], state['news']['n'], state['news']['fits']),
                         ('draw', 1, False))
        mine, theirs = uno.view(state, 0)['news'], uno.view(state, 1)['news']
        self.assertIs(mine['fits'], False)
        self.assertNotIn('fits', theirs, "whether a drawn card fits is nobody else's business")
        self.assertEqual(theirs['n'], 1, "but that they took one is everybody's")

    def test_the_first_card_turned_over_can_be_news_too(self):
        for seed in range(400):
            state = uno.new_round([0, 1, 2], at(0), random.Random(seed))
            if uno.deck.value_of(state['discard'][0]) == 'draw2':
                self.assertEqual((state['news']['why'], state['news']['seat'],
                                  state['news']['n']), ('draw2', 0, 2))
                return
        self.skipTest('no opening draw two in 400 deals')

    def test_each_piece_of_news_is_newer_than_the_last(self):
        state = table([[card('red', 'draw2'), card('red', '5'), card('red', '6')],
                       [card('blue', '7'), card('blue', '8')], [1]], top=card('red', '3'))
        state, _ = uno.play(state, 0, card('red', 'draw2'), at(1))
        first = state['news']['id']
        state['turn'] = 0
        state, _ = uno.draw(state, 0, at(2))
        self.assertGreater(state['news']['id'], first)

    def test_a_turn_that_runs_out_under_a_stack_takes_the_stack(self):
        """It used to take one card and pass the whole stack on to somebody who had done
        nothing."""
        state = table([[card('red', 'draw2'), card('blue', '4')], [card('green', '4')],
                       [card('green', '9')]], top=card('red', '3'))
        state, _ = uno.play(state, 0, card('red', 'draw2'), at(1), opts=self.STACK)
        state, moved = uno.tick(state, at(1 + uno.TURN_SECONDS + 1), rng=Fixed(),
                                opts=self.STACK)
        self.assertTrue(moved)
        self.assertEqual(len(state['hands'][1]), 3, 'their one card and the two waiting')
        self.assertEqual(state['pending']['n'], 0)
        self.assertEqual((state['news']['seat'], state['news']['n']), (1, 2))

    def test_the_table_shows_it(self):
        js = (STATIC / 'user.js').read_text(encoding='utf-8')
        page = (TEMPLATES / 'room.html').read_text(encoding='utf-8')
        self.assertIn('id="news"', page)
        self.assertIn('tell(game);', js)
        for words in (' takes ', 'added to the stack', 'no UNO called',
                      'no match, so your turn passes'):
            self.assertIn(words, js)
