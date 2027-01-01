use khdl::logic::Bit;

use super::{Native, Param};

const TRIG: usize = 0;
const MIN_TRIGGER: f64 = 9e-6;
const BURST: f64 = 4.5e-4;
const SOUND: f64 = 343.0;
const MIN_RANGE: f64 = 2.0;
const MAX_RANGE: f64 = 400.0;
const TIMEOUT: f64 = 0.038;

pub struct Sonar {
  centimeters: f64,
  trig: bool,
  raised: f64,
  echo: bool,
  rise: Option<f64>,
  fall: Option<f64>,
}

impl Sonar {
  pub fn new() -> Sonar {
    Sonar { centimeters: 50.0, trig: false, raised: 0.0, echo: false, rise: None, fall: None }
  }

  fn width(&self) -> f64 {
    if (MIN_RANGE..=MAX_RANGE).contains(&self.centimeters) {
      2.0 * self.centimeters / 100.0 / SOUND
    } else {
      TIMEOUT
    }
  }
}

impl Native for Sonar {
  fn set_input(&mut self, pin: usize, bit: Bit, time: f64) {
    if pin != TRIG {
      return;
    }
    let high = bit == Bit::One;
    if high == self.trig {
      return;
    }
    self.trig = high;
    if high {
      self.raised = time;
    } else if time - self.raised >= MIN_TRIGGER && !self.echo && self.rise.is_none() {
      let start = time + BURST;
      self.rise = Some(start);
      self.fall = Some(start + self.width());
    }
  }

  fn levels(&self) -> Vec<Bit> {
    vec![Bit::Z, if self.echo { Bit::One } else { Bit::Zero }]
  }

  fn advance(&mut self, now: f64) {
    if self.rise.is_some_and(|rise| now >= rise) {
      self.rise = None;
      self.echo = true;
    }
    if !self.echo || self.rise.is_some() {
      return;
    }
    if self.fall.is_some_and(|fall| now >= fall) {
      self.fall = None;
      self.echo = false;
    }
  }

  fn next_time(&self) -> Option<f64> {
    self.rise.or(self.fall)
  }

  fn configure(&mut self, param: Param) {
    self.centimeters = 4.0 * param("value");
  }
}
