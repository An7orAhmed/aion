mod averager;
mod glcd;
mod hub75;
mod i2c;
mod lcd;
mod max7219;
mod rtc;
mod sonar;
mod tft;

use khdl::logic::Bit;

pub type Param<'a> = &'a dyn Fn(&str) -> f64;

pub struct Screen {
  pub width: usize,
  pub height: usize,
  pub pixels: Vec<u32>,
}

pub trait Native {
  fn set_input(&mut self, pin: usize, bit: Bit, time: f64);
  fn levels(&self) -> Vec<Bit>;
  fn advance(&mut self, _now: f64) {}
  fn next_time(&self) -> Option<f64> {
    None
  }
  fn outputs(&self, _values: &mut [f64]) {}
  fn configure(&mut self, _param: Param) {}
  fn take_screen(&mut self) -> Option<Screen> {
    None
  }
  fn input_only(&self, _pin: usize) -> bool {
    false
  }
  fn take_analog(&mut self) -> Vec<(usize, f64, f64)> {
    Vec::new()
  }
}

pub struct Device {
  inner: Box<dyn Native>,
  reported: Vec<Option<Bit>>,
}

impl Device {
  pub fn set_input(&mut self, pin: usize, bit: Bit, time: f64) {
    self.inner.set_input(pin, bit, time);
  }

  pub fn run_until(&mut self, now: f64) -> Vec<(usize, Bit)> {
    self.inner.advance(now);
    let mut changes = Vec::new();
    for (pin, bit) in self.inner.levels().into_iter().enumerate() {
      if self.reported[pin] != Some(bit) {
        self.reported[pin] = Some(bit);
        changes.push((pin, bit));
      }
    }
    changes
  }

  pub fn next_time(&self) -> Option<f64> {
    self.inner.next_time()
  }

  pub fn outputs(&self, values: &mut [f64]) {
    self.inner.outputs(values);
  }

  pub fn configure(&mut self, param: Param) {
    self.inner.configure(param);
  }

  pub fn take_screen(&mut self) -> Option<Screen> {
    self.inner.take_screen()
  }

  pub fn input_only(&self, pin: usize) -> bool {
    self.inner.input_only(pin)
  }

  pub fn take_analog(&mut self) -> Vec<(usize, f64, f64)> {
    self.inner.take_analog()
  }
}

pub fn output_count(kind: Option<&str>, declared: usize, param: Param) -> usize {
  match kind {
    Some("max7219") => {
      let (down, across) = max7219::size(param);
      down * across * 64
    }
    Some("hd44780") => {
      let (rows, cols) = lcd::size(param);
      rows * cols
    }
    _ => declared,
  }
}

pub fn create(kind: &str, pins: usize, param: Param) -> Option<Device> {
  let mut inner: Box<dyn Native> = match kind {
    "hd44780" => Box::new(lcd::Lcd::new()),
    "eeprom" => Box::new(i2c::Bus::new(i2c::Eeprom::new())),
    "ds1307" => Box::new(i2c::Bus::new(rtc::Rtc::new())),
    "lm75" => Box::new(i2c::Bus::new(i2c::Thermometer::new())),
    "hcsr04" => Box::new(sonar::Sonar::new()),
    "max7219" => Box::new(max7219::Max7219::new()),
    "glcd" => Box::new(glcd::Glcd::new()),
    "tft" => Box::new(tft::Tft::new()),
    "phone28" => Box::new(tft::Tft::dual_lane()),
    "hub75" => Box::new(hub75::Hub75::new()),
    "pwm_average" => Box::new(averager::Averager::new()),
    _ => return None,
  };
  inner.configure(param);
  Some(Device { inner, reported: vec![None; pins] })
}
