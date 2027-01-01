use khdl::logic::Bit;

use super::{Native, Param};

const INPUTS: usize = 2;
const OUT: usize = 2;

pub struct Averager {
  offset: f64,
  gain: f64,
  period: f64,
  window_end: f64,
  high: [bool; INPUTS],
  since: [f64; INPUTS],
  on_time: [f64; INPUTS],
  pending: Option<f64>,
}

impl Averager {
  pub fn new() -> Averager {
    Averager {
      offset: 0.0,
      gain: 1.0,
      period: 5e-4,
      window_end: 5e-4,
      high: [false; INPUTS],
      since: [0.0; INPUTS],
      on_time: [0.0; INPUTS],
      pending: Some(0.0),
    }
  }

  fn accumulate(&mut self, until: f64) {
    for input in 0..INPUTS {
      if self.high[input] && until > self.since[input] {
        self.on_time[input] += until - self.since[input];
      }
      self.since[input] = self.since[input].max(until);
    }
  }

  fn roll(&mut self, time: f64) {
    while time >= self.window_end {
      let end = self.window_end;
      self.accumulate(end);
      let duty = self.on_time.iter().sum::<f64>() / (INPUTS as f64 * self.period);
      self.pending = Some(self.offset + self.gain * (duty - 0.5));
      self.on_time = [0.0; INPUTS];
      self.window_end += self.period;
    }
    self.accumulate(time);
  }
}

impl Native for Averager {
  fn set_input(&mut self, pin: usize, bit: Bit, time: f64) {
    if pin >= INPUTS {
      return;
    }
    self.roll(time);
    self.high[pin] = bit == Bit::One;
  }

  fn levels(&self) -> Vec<Bit> {
    vec![Bit::Z; OUT + 1]
  }

  fn advance(&mut self, now: f64) {
    self.roll(now);
  }

  fn next_time(&self) -> Option<f64> {
    Some(self.window_end)
  }

  fn configure(&mut self, param: Param) {
    self.offset = param("offset");
    self.gain = param("gain");
    self.period = param("period").max(1e-6);
    self.window_end = self.period;
    self.pending = Some(self.offset + self.gain * -0.5);
  }

  fn input_only(&self, pin: usize) -> bool {
    pin < INPUTS
  }

  fn take_analog(&mut self) -> Vec<(usize, f64, f64)> {
    self.pending.take().map(|volts| vec![(OUT, volts, self.period)]).unwrap_or_default()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn averages_duty_of_both_inputs() {
    let mut averager = Averager::new();
    averager.configure(&|name| match name {
      "offset" => 1.0,
      "gain" => 2.0,
      _ => 1e-3,
    });
    averager.take_analog();
    for cycle in 0..10 {
      let start = cycle as f64 * 1e-4;
      averager.set_input(0, Bit::One, start);
      averager.set_input(0, Bit::Zero, start + 7.5e-5);
    }
    averager.advance(1e-3);
    let out = averager.take_analog();
    assert_eq!(out.len(), 1);
    assert!((out[0].1 - (1.0 + 2.0 * (0.375 - 0.5))).abs() < 1e-9);
  }
}
