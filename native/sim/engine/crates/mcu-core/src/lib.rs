mod hex;

pub use hex::{Segment, parse_segments};

pub const TICKS_PER_SECOND: f64 = 1e12;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Drive {
  Floating,
  PullUp,
  Low,
  High,
}

impl Drive {
  pub fn from_bits(bits: u64) -> Drive {
    match bits & 3 {
      0 => Drive::Floating,
      1 => Drive::PullUp,
      2 => Drive::Low,
      _ => Drive::High,
    }
  }
}

pub fn period(hertz: f64) -> u64 {
  (TICKS_PER_SECOND / hertz.max(1.0)).round().max(1.0) as u64
}

pub trait Core: Clone {
  fn now(&self) -> u64;
  fn run(&mut self, until: u64, stop_on_change: bool);
  fn take_drive_change(&mut self) -> bool;
  fn pin_count(&self) -> usize;
  fn drive(&self, pin: usize) -> Drive;
  fn set_input(&mut self, pin: usize, value: Option<bool>);
  fn digital_input(&self, _pin: usize) -> bool {
    true
  }
  fn set_analog(&mut self, _pin: usize, _volts: f64) {}
  fn serial_input(&mut self, _bytes: &[u8]) {}
  fn take_serial(&mut self) -> Vec<u8> {
    Vec::new()
  }
  fn serial_baud(&self) -> Option<u32> {
    None
  }
  fn stopped(&self) -> Option<String> {
    None
  }
  fn set_quiet(&mut self, _pins: u128) -> bool {
    false
  }
  fn take_events(&mut self) -> Vec<PinEvent> {
    Vec::new()
  }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PinEvent {
  pub time: u64,
  pub pin: usize,
  pub drive: Drive,
}

pub fn pack_drives(count: usize, drive: impl Fn(usize) -> Drive) -> u128 {
  (0..count).fold(0, |bits, pin| {
    let code = match drive(pin) {
      Drive::Floating => 0u128,
      Drive::PullUp => 1,
      Drive::Low => 2,
      Drive::High => 3,
    };
    bits | code << (2 * pin)
  })
}
