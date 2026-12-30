//! Which of the videos in a window with `autoPlay="visible"` plays: at most one at a time.

use std::time::{Duration, Instant};

use react_gpui::gpui::{Pixels, Point};

/// How much of a video has to be in view for it to play.
pub const ENOUGH: f32 = 0.5;
/// Two of which as much is in view, to within this, go by which is nearer the middle.
const SAME: f32 = 0.05;
/// How much more of another has to be in view to take the turn from the one that has it.
const BETTER: f32 = 0.1;
/// How long the one with the turn has to stay where it is before it starts.
const STILL: Duration = Duration::from_millis(150);

/// A video as it was drawn in the last frame.
#[derive(Clone, Copy)]
pub struct Seen<K> {
    pub key: K,
    /// How much of it is in view, of what could be, from 0 to 1.
    pub share: f32,
    /// How far its middle is from that of the window.
    pub away: f32,
    pub place: Point<Pixels>,
}

/// The one that has the turn.
struct Holder<K> {
    key: K,
    /// Whether it is to play, and not only to be ready.
    go: bool,
    /// Whether the app gave it the turn, or paused it, which holds until less than half of it is
    /// in view.
    held: bool,
    /// Whether half of it has been in view since. It may be asked to play with less.
    half: bool,
    place: Option<Point<Pixels>>,
    /// The last frame it moved in.
    moved: Instant,
}

pub struct Turn<K>(Option<Holder<K>>);

impl<K: Copy + PartialEq> Turn<K> {
    pub fn new() -> Self {
        Self(None)
    }

    /// Whether this one has the turn, and if so, whether it is to play.
    pub fn of(&self, key: K) -> Option<bool> {
        let holder = self.0.as_ref().filter(|holder| holder.key == key)?;

        Some(holder.go)
    }

    /// The app has called `play()`, which takes the turn, or `pause()`, which keeps it. Pausing
    /// one that does not have it changes nothing.
    pub fn ask(&mut self, key: K, play: bool, now: Instant) {
        let has = self.0.as_ref().filter(|holder| holder.key == key);

        if play || has.is_some() {
            let half = has.is_some_and(|holder| holder.half);

            self.0 = Some(Holder {
                key,
                go: play,
                held: true,
                half,
                place: None,
                moved: now,
            });
        }
    }

    /// What the app has asked of this one no longer holds.
    pub fn release(&mut self, key: K) {
        if let Some(holder) = self.0.as_mut().filter(|holder| holder.key == key) {
            holder.held = false;
        }
    }

    /// Decides anew, by what a frame drew.
    pub fn frame(&mut self, seen: &[Seen<K>], now: Instant) {
        if let Some(holder) = self.0.as_mut().filter(|holder| holder.held) {
            let one = seen.iter().find(|one| one.key == holder.key);
            let share = one.map_or(0., |one| one.share);

            holder.half |= share >= ENOUGH;
            holder.held = share >= ENOUGH || (share > 0. && !holder.half);

            if holder.held {
                return;
            }
        }

        let able = || seen.iter().filter(|one| one.share >= ENOUGH);
        let most = able().map(|one| one.share).fold(0., f32::max);
        let keeps = able().find(|one| self.of(one.key).is_some() && one.share >= most - BETTER);
        let nearest = || {
            able()
                .filter(|one| one.share >= most - SAME)
                .min_by(|one, other| one.away.total_cmp(&other.away))
        };
        let Some(best) = keeps.or_else(nearest) else {
            self.0 = None;
            return;
        };

        match &mut self.0 {
            Some(holder) if holder.key == best.key => {
                if holder.place != Some(best.place) {
                    holder.moved = now;
                }

                holder.place = Some(best.place);
            }
            holder => {
                *holder = Some(Holder {
                    key: best.key,
                    go: false,
                    held: false,
                    half: true,
                    place: Some(best.place),
                    moved: now,
                });
            }
        }
    }

    /// Has the one with the turn play once it has been still for long enough, and says how long
    /// that is from now if it has not.
    pub fn settle(&mut self, now: Instant) -> Option<Duration> {
        let holder = self
            .0
            .as_mut()
            .filter(|holder| !holder.go && !holder.held)?;
        let left = STILL.saturating_sub(now.saturating_duration_since(holder.moved));

        holder.go = left.is_zero();
        (!holder.go).then_some(left)
    }
}

#[cfg(test)]
mod tests {
    use react_gpui::gpui::{point, px};

    use super::*;

    /// A feed whose videos are given as (key, share, distance from the middle, y).
    struct Feed(Turn<u8>, Instant);

    impl Feed {
        fn new() -> Self {
            Self(Turn::new(), Instant::now())
        }

        fn frame(&mut self, videos: &[(u8, f32, f32, f32)]) {
            let seen: Vec<_> = videos
                .iter()
                .map(|&(key, share, away, y)| Seen {
                    key,
                    share,
                    away,
                    place: point(px(0.), px(y)),
                })
                .collect();

            self.0.frame(&seen, self.1);
        }

        fn wait(&mut self, ms: u64) -> Option<u64> {
            self.1 += Duration::from_millis(ms);
            self.0
                .settle(self.1)
                .map(|left| u64::try_from(left.as_millis()).unwrap())
        }

        fn ask(&mut self, key: u8, play: bool) {
            self.0.ask(key, play, self.1);
        }

        /// Each that has the turn, of 1 to 4, and whether it plays. There is never more than one.
        fn holder(&self) -> Option<(u8, bool)> {
            let holders: Vec<_> = (1..5)
                .filter_map(|key| Some((key, self.0.of(key)?)))
                .collect();

            assert!(holders.len() < 2);
            holders.first().copied()
        }
    }

    #[test]
    fn the_one_most_in_view_starts_once_it_is_still() {
        let mut feed = Feed::new();

        feed.frame(&[(1, 0.6, 9., 0.), (2, 0.9, 50., 100.)]);
        assert_eq!(feed.holder(), Some((2, false)));
        assert_eq!(feed.wait(0), Some(150));
        assert_eq!(feed.wait(149), Some(1));
        assert_eq!(feed.wait(1), None);
        assert_eq!(feed.holder(), Some((2, true)));
        // Once it plays it may move.
        feed.frame(&[(1, 0.6, 9., 10.), (2, 0.9, 50., 110.)]);
        assert_eq!(feed.wait(0), None);
        assert_eq!(feed.holder(), Some((2, true)));
    }

    #[test]
    fn less_than_half_in_view_is_not_enough() {
        let mut feed = Feed::new();

        feed.frame(&[(1, 0.49, 0., 0.)]);
        assert_eq!((feed.holder(), feed.wait(999)), (None, None));
        feed.frame(&[(1, 0.5, 0., 0.)]);
        assert_eq!(feed.holder(), Some((1, false)));
        feed.frame(&[]);
        assert_eq!(feed.holder(), None);
    }

    #[test]
    fn of_those_as_much_in_view_the_nearest_to_the_middle_plays() {
        let mut feed = Feed::new();

        feed.frame(&[(1, 1., 80., 0.), (2, 0.96, 5., 0.), (3, 0.9, 0., 0.)]);
        assert_eq!(feed.holder(), Some((2, false)));
    }

    #[test]
    fn a_fast_scroll_starts_nothing() {
        let mut feed = Feed::new();

        // Each of them has the turn for longer than it takes to start, and moves all the while.
        for step in 0..60_u8 {
            let y = -f32::from(step) * 50.;
            let key = 1 + step / 20;

            feed.frame(&[(key, 1., 0., y)]);
            assert_eq!(feed.holder(), Some((key, false)));
            assert!(feed.wait(16).is_some());
        }

        assert_eq!(feed.wait(200), None);
        assert_eq!(feed.holder(), Some((3, true)));
    }

    #[test]
    fn the_turn_does_not_go_to_and_fro() {
        let mut feed = Feed::new();

        feed.frame(&[(1, 0.8, 0., 0.), (2, 0.7, 0., 0.)]);
        feed.wait(200);

        for (one, other) in [(0.74, 0.76), (0.76, 0.74), (0.7, 0.8)] {
            feed.frame(&[(1, one, 9., 0.), (2, other, 0., 0.)]);
            assert_eq!(feed.holder(), Some((1, true)));
        }

        feed.frame(&[(1, 0.65, 0., 0.), (2, 0.85, 0., 0.)]);
        // The one it is taken from stops at once, and the other is not started yet.
        assert_eq!(feed.holder(), Some((2, false)));
    }

    #[test]
    fn one_asked_to_play_keeps_the_turn_until_less_than_half_of_it_shows() {
        let mut feed = Feed::new();

        feed.frame(&[(1, 1., 0., 0.), (2, 0.5, 0., 0.)]);
        feed.ask(2, true);
        assert_eq!(feed.holder(), Some((2, true)));
        feed.frame(&[(1, 1., 0., 0.), (2, 0.5, 0., 0.)]);
        assert_eq!(feed.holder(), Some((2, true)));
        feed.frame(&[(1, 1., 0., 0.), (2, 0.4, 0., 0.)]);
        assert_eq!(feed.holder(), Some((1, false)));

        // One that is asked to with less than half in view has the turn until it had that much.
        feed.ask(2, true);
        feed.frame(&[(1, 1., 0., 0.), (2, 0.4, 0., 0.)]);
        assert_eq!(feed.holder(), Some((2, true)));
        feed.frame(&[(1, 1., 0., 0.), (2, 0.6, 0., 0.)]);
        feed.frame(&[(1, 1., 0., 0.), (2, 0.4, 0., 0.)]);
        assert_eq!(feed.holder(), Some((1, false)));

        // Out of view it is not to be heard.
        feed.ask(2, true);
        feed.frame(&[(1, 1., 0., 0.)]);
        assert_eq!(feed.holder(), Some((1, false)));
    }

    #[test]
    fn nothing_else_starts_for_one_that_is_paused() {
        let mut feed = Feed::new();
        let both = [(1, 0.9, 0., 0.), (2, 1., 0., 0.)];

        feed.frame(&[(1, 1., 0., 0.), (2, 1., 9., 0.)]);
        feed.wait(200);
        // Of one without the turn, it says nothing.
        feed.ask(2, false);
        assert_eq!(feed.holder(), Some((1, true)));

        feed.ask(1, false);
        feed.frame(&both);
        assert_eq!((feed.wait(999), feed.holder()), (None, Some((1, false))));
        feed.ask(1, true);
        assert_eq!(feed.holder(), Some((1, true)));
        feed.ask(1, false);
        feed.frame(&[(1, 0.4, 0., 0.), (2, 1., 0., 0.)]);
        assert_eq!((feed.wait(150), feed.holder()), (None, Some((2, true))));

        // So has another video in its place, once it is still.
        feed.ask(2, false);
        feed.0.release(1);
        assert_eq!(feed.holder(), Some((2, false)));
        feed.0.release(2);
        feed.frame(&[(2, 1., 0., 0.)]);
        assert_eq!((feed.wait(0), feed.holder()), (Some(150), Some((2, false))));
        assert_eq!((feed.wait(150), feed.holder()), (None, Some((2, true))));

        // By then the pause is over, for when it is back.
        feed.frame(&[(1, 1., 0., 0.)]);
        assert_eq!((feed.wait(150), feed.holder()), (None, Some((1, true))));
    }
}
