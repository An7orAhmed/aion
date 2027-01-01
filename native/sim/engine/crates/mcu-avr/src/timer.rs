#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
  Normal,
  Ctc,
  Fast,
  Phase,
  PhaseFrequency,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Top {
  Fixed(u16),
  CompareA,
  Capture,
}

pub const OVERFLOW: u8 = 1;
pub const MATCH_A: u8 = 2;
pub const MATCH_B: u8 = 4;
pub const CAPTURE: u8 = 32;

const SHIFTS_0: [u8; 8] = [0, 0, 3, 6, 8, 10, 0, 0];
const SHIFTS_2: [u8; 8] = [0, 0, 3, 5, 6, 7, 8, 10];

#[derive(Clone, Debug)]
pub struct Timer {
  pub wide: bool,
  pub asynchronous_prescale: bool,
  pub counter: u16,
  pub compare: [u16; 2],
  pub buffer: [u16; 2],
  pub capture: u16,
  pub control_a: u8,
  pub control_b: u8,
  pub output: [bool; 2],
  down: bool,
}

impl Timer {
  pub fn new(wide: bool, asynchronous_prescale: bool) -> Timer {
    Timer {
      wide,
      asynchronous_prescale,
      counter: 0,
      compare: [0; 2],
      buffer: [0; 2],
      capture: 0,
      control_a: 0,
      control_b: 0,
      output: [false; 2],
      down: false,
    }
  }

  fn mode(&self) -> (Kind, Top) {
    let low = self.control_a & 3;
    if self.wide {
      let wgm = low | ((self.control_b >> 1) & 0xC);
      match wgm {
        1 => (Kind::Phase, Top::Fixed(0xFF)),
        2 => (Kind::Phase, Top::Fixed(0x1FF)),
        3 => (Kind::Phase, Top::Fixed(0x3FF)),
        4 => (Kind::Ctc, Top::CompareA),
        5 => (Kind::Fast, Top::Fixed(0xFF)),
        6 => (Kind::Fast, Top::Fixed(0x1FF)),
        7 => (Kind::Fast, Top::Fixed(0x3FF)),
        8 => (Kind::PhaseFrequency, Top::Capture),
        9 => (Kind::PhaseFrequency, Top::CompareA),
        10 => (Kind::Phase, Top::Capture),
        11 => (Kind::Phase, Top::CompareA),
        12 => (Kind::Ctc, Top::Capture),
        14 => (Kind::Fast, Top::Capture),
        15 => (Kind::Fast, Top::CompareA),
        _ => (Kind::Normal, Top::Fixed(0xFFFF)),
      }
    } else {
      let wgm = low | ((self.control_b >> 1) & 4);
      match wgm {
        1 => (Kind::Phase, Top::Fixed(0xFF)),
        2 => (Kind::Ctc, Top::CompareA),
        3 => (Kind::Fast, Top::Fixed(0xFF)),
        5 => (Kind::Phase, Top::CompareA),
        7 => (Kind::Fast, Top::CompareA),
        _ => (Kind::Normal, Top::Fixed(0xFF)),
      }
    }
  }

  fn max(&self) -> u16 {
    if self.wide { 0xFFFF } else { 0xFF }
  }

  fn top(&self, top: Top) -> u16 {
    match top {
      Top::Fixed(value) => value,
      Top::CompareA => self.compare[0],
      Top::Capture => self.capture,
    }
  }

  pub fn shift(&self) -> Option<u8> {
    let select = (self.control_b & 7) as usize;
    let table = if self.asynchronous_prescale { &SHIFTS_2 } else { &SHIFTS_0 };
    match select {
      0 => None,
      6 | 7 if !self.asynchronous_prescale => None,
      _ => Some(table[select]),
    }
  }

  fn mode_of_channel(&self, channel: usize) -> u8 {
    (self.control_a >> (6 - 2 * channel)) & 3
  }

  fn toggles(&self, channel: usize, top: Top) -> bool {
    channel == 0 && top == Top::CompareA
  }

  pub fn connected(&self, channel: usize) -> bool {
    let mode = self.mode_of_channel(channel);
    let (kind, top) = self.mode();
    match mode {
      0 => false,
      1 => matches!(kind, Kind::Normal | Kind::Ctc) || self.toggles(channel, top),
      _ => true,
    }
  }

  pub fn buffered(&self) -> bool {
    !matches!(self.mode().0, Kind::Normal | Kind::Ctc)
  }

  pub fn write_compare(&mut self, channel: usize, value: u16) {
    self.buffer[channel] = value;
    if !self.buffered() {
      self.compare[channel] = value;
    }
  }

  fn load_compare(&mut self) {
    self.compare = self.buffer;
  }

  fn on_match(&mut self, channel: usize, kind: Kind, top: Top) -> bool {
    let before = self.output[channel];
    let mode = self.mode_of_channel(channel);
    self.output[channel] = match (kind, mode) {
      (_, 0) => before,
      (Kind::Normal | Kind::Ctc, 1) => !before,
      (Kind::Normal | Kind::Ctc, 2) => false,
      (Kind::Normal | Kind::Ctc, _) => true,
      (_, 1) if self.toggles(channel, top) => !before,
      (_, 1) => before,
      (Kind::Fast, 2) => false,
      (Kind::Fast, _) => true,
      (_, 2) => self.down,
      _ => !self.down,
    };
    before != self.output[channel]
  }

  fn on_bottom(&mut self, channel: usize) -> bool {
    let before = self.output[channel];
    match self.mode_of_channel(channel) {
      2 => self.output[channel] = true,
      3 => self.output[channel] = false,
      _ => {}
    }
    before != self.output[channel]
  }

  pub fn force(&mut self, channel: usize) -> bool {
    let (kind, top) = self.mode();
    if matches!(kind, Kind::Normal | Kind::Ctc) {
      self.on_match(channel, kind, top)
    } else {
      false
    }
  }

  pub fn tick(&mut self) -> (u8, bool) {
    let (kind, top_source) = self.mode();
    let top = self.top(top_source);
    let max = self.max();
    let mut flags = 0;
    let mut changed = false;
    match kind {
      Kind::Normal | Kind::Ctc | Kind::Fast => {
        let (matched, toggled) = self.compare_now(kind, top_source);
        flags |= matched;
        changed |= toggled;
        let wrap = if kind == Kind::Normal { max } else { top };
        if self.counter == wrap || self.counter == max {
          if self.counter == max || kind == Kind::Fast {
            flags |= OVERFLOW;
          }
          if top_source == Top::Capture && self.counter == top && kind != Kind::Normal {
            flags |= CAPTURE;
          }
          self.counter = 0;
          if kind == Kind::Fast {
            self.load_compare();
            for channel in 0..2 {
              if self.connected(channel) && !self.toggles(channel, top_source) {
                changed |= self.on_bottom(channel);
              }
            }
          }
        } else {
          self.counter += 1;
        }
      }
      Kind::Phase | Kind::PhaseFrequency => {
        if self.down {
          self.counter = self.counter.saturating_sub(1);
          if self.counter == 0 {
            self.down = false;
            flags |= OVERFLOW;
            if kind == Kind::PhaseFrequency {
              self.load_compare();
            }
          }
        } else {
          self.counter += 1;
          if self.counter >= top {
            self.counter = top;
            self.down = true;
            if kind == Kind::Phase {
              self.load_compare();
            }
            if top_source == Top::Capture {
              flags |= CAPTURE;
            }
          }
        }
        let (matched, toggled) = self.compare_now(kind, top_source);
        flags |= matched;
        changed |= toggled;
      }
    }
    (flags, changed)
  }

  fn compare_now(&mut self, kind: Kind, top: Top) -> (u8, bool) {
    let mut flags = 0;
    let mut changed = false;
    for channel in 0..2 {
      if self.counter == self.compare[channel] {
        flags |= if channel == 0 { MATCH_A } else { MATCH_B };
        changed |= self.on_match(channel, kind, top);
      }
    }
    (flags, changed)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn fast_pwm_duty() {
    let mut timer = Timer::new(false, false);
    timer.control_a = 0b1000_0011;
    timer.control_b = 0b011;
    timer.write_compare(0, 63);
    let mut high = 0;
    for _ in 0..256 * 4 {
      timer.tick();
      high += timer.output[0] as u32;
    }
    assert_eq!(high, 64 * 3 + 1);
  }

  #[test]
  fn ctc_toggle_and_flags() {
    let mut timer = Timer::new(true, false);
    timer.control_a = 0b0100_0000;
    timer.control_b = 0b0000_1001;
    timer.write_compare(0, 9);
    let mut toggles = 0;
    let mut matches = 0;
    for _ in 0..100 {
      let (flags, changed) = timer.tick();
      toggles += changed as u32;
      matches += (flags & MATCH_A != 0) as u32;
    }
    assert_eq!((toggles, matches), (10, 10));
    assert_eq!(timer.shift(), Some(0));
  }

  #[test]
  fn phase_correct_overflow_at_bottom() {
    let mut timer = Timer::new(false, true);
    timer.control_a = 1;
    let overflows = (0..510 * 3).filter(|_| timer.tick().0 & OVERFLOW != 0).count();
    assert_eq!(overflows, 3);
  }
}
