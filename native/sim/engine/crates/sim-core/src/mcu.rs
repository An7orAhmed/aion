use std::rc::Rc;

use khdl::logic::Bit;
use mcu_arm::Stm32;
use mcu_avr::{Avr, AvrChip, Program};
use mcu_core::{Core, Drive, PinEvent, TICKS_PER_SECOND};
use mcu_pic::{Chip, Dspic, DspicChip, DspicProgram, Pic14};
use mcu_xtensa::{Esp, Family};

const MIN_HORIZON: f64 = 1e-4;
const MAX_HORIZON: f64 = 2e-2;

pub trait Controller {
  fn next_time(&mut self) -> f64;
  fn run_until(&mut self, now: f64) -> Vec<(usize, Drive)>;
  fn set_input(&mut self, pin: usize, bit: Bit, time: f64);
  fn set_analog(&mut self, pin: usize, volts: f64);
  fn serial_input(&mut self, bytes: &[u8]);
  fn serial_baud(&self) -> Option<u32>;
  fn take_serial(&mut self) -> Vec<u8>;
  fn stopped(&self) -> Option<String>;
  fn set_quiet(&mut self, pins: u128) -> bool;
  fn take_events(&mut self) -> Vec<(f64, usize, Drive)>;
}

pub enum Firmware {
  Avr(Rc<Program>),
  Pic(Chip, Rc<mcu_pic::Program>),
  Arm(mcu_arm::Chip, Rc<mcu_arm::Program>),
  Dspic(DspicChip, Rc<DspicProgram>),
  Xtensa(Rc<mcu_xtensa::Program>),
}

fn esp_family(kind: &str) -> Option<Family> {
  match kind {
    "esp32" => Some(Family::Esp32),
    "esp8266" => Some(Family::Esp8266),
    _ => None,
  }
}

fn pic_chip(kind: &str) -> Option<Chip> {
  match kind {
    "pic12f675" => Some(Chip::Pic12f675),
    "pic16f877a" => Some(Chip::Pic16f877a),
    "pic16f876a" => Some(Chip::Pic16f876a),
    _ => None,
  }
}

fn dspic_chip(kind: &str) -> Option<DspicChip> {
  match kind {
    "dspic30f4013" => Some(DspicChip::Dspic30f4013),
    "dspic30f2010" => Some(DspicChip::Dspic30f2010),
    _ => None,
  }
}

fn arm_chip(kind: &str) -> Option<mcu_arm::Chip> {
  match kind {
    "stm32f103" => Some(mcu_arm::Chip::STM32F103),
    "stm32f401" => Some(mcu_arm::Chip::STM32F401),
    _ => None,
  }
}

pub fn load(kind: &str, text: &str) -> Result<Option<Firmware>, String> {
  if text.trim().is_empty() {
    return Ok(None);
  }
  match kind {
    "avr" => Ok(Some(Firmware::Avr(Rc::new(Program::from_hex(text)?)))),
    _ => {
      if let Some(family) = esp_family(kind) {
        return Ok(Some(Firmware::Xtensa(Rc::new(mcu_xtensa::Program::from_hex(text, family)?))));
      }
      if let Some(chip) = dspic_chip(kind) {
        return Ok(Some(Firmware::Dspic(chip, Rc::new(DspicProgram::from_hex(text, chip)?))));
      }
      if let Some(chip) = pic_chip(kind) {
        return Ok(Some(Firmware::Pic(chip, Rc::new(mcu_pic::Program::from_hex(text, chip)?))));
      }
      match arm_chip(kind) {
        Some(chip) => Ok(Some(Firmware::Arm(chip, Rc::new(mcu_arm::Program::from_hex(text, chip.largest())?)))),
        None => Ok(None),
      }
    }
  }
}

pub fn create(firmware: &Firmware, param: crate::native::Param) -> Box<dyn Controller> {
  match firmware {
    Firmware::Avr(program) => Box::new(Mcu::new(Avr::with_chip(program.clone(), AvrChip::variant(param("chip"))))),
    Firmware::Pic(chip, program) => Box::new(Mcu::new(Pic14::with_variant(*chip, chip.variant(param("chip")), program.clone(), param("clock")))),
    Firmware::Arm(chip, program) => Box::new(Mcu::new(Stm32::new(chip.variant(param("chip")), program.clone(), param("hse")))),
    Firmware::Dspic(chip, program) => Box::new(Mcu::new(Dspic::with_chip(*chip, program.clone(), param("clock")))),
    Firmware::Xtensa(program) => Box::new(Mcu::new(Esp::new(program.clone(), program.family().clock(param("clock"))))),
  }
}

pub fn is_mcu(kind: &str) -> bool {
  kind == "avr" || esp_family(kind).is_some() || dspic_chip(kind).is_some() || pic_chip(kind).is_some() || arm_chip(kind).is_some()
}

pub fn supply(kind: &str) -> f64 {
  if kind.starts_with("stm32") || esp_family(kind).is_some() { 3.3 } else { 5.0 }
}

pub struct Mcu<C: Core> {
  committed: C,
  ahead: Option<C>,
  reported: Vec<Drive>,
  pending: bool,
  last_input: f64,
  serial: Vec<u8>,
  events: Vec<PinEvent>,
}

fn ticks_at(time: f64) -> u64 {
  (time * TICKS_PER_SECOND).round().max(0.0) as u64
}

fn seconds<C: Core>(core: &C) -> f64 {
  core.now() as f64 / TICKS_PER_SECOND
}

fn reached<C: Core>(core: &C, now: f64) -> bool {
  core.now() <= ticks_at(now)
}

impl<C: Core> Mcu<C> {
  pub fn new(core: C) -> Mcu<C> {
    let pins = core.pin_count();
    Mcu { committed: core, ahead: None, reported: vec![Drive::Floating; pins], pending: false, last_input: 0.0, serial: Vec::new(), events: Vec::new() }
  }

  fn horizon(&self) -> f64 {
    (seconds(&self.committed) - self.last_input).clamp(MIN_HORIZON, MAX_HORIZON)
  }

  fn lookahead(&mut self) -> &C {
    if self.ahead.is_none() {
      let mut ahead = self.committed.clone();
      let until = ticks_at(seconds(&self.committed) + self.horizon());
      ahead.run(until.max(ahead.now() + 1), true);
      self.ahead = Some(ahead);
    }
    self.ahead.as_ref().unwrap()
  }

  fn catch_up(&mut self, time: f64) {
    let target = ticks_at(time);
    if target > self.committed.now() {
      self.committed.run(target, false);
      self.pending |= self.committed.take_drive_change();
      self.serial.extend(self.committed.take_serial());
      self.events.extend(self.committed.take_events());
    }
  }
}

impl<C: Core> Controller for Mcu<C> {
  fn next_time(&mut self) -> f64 {
    seconds(self.lookahead())
  }

  fn run_until(&mut self, now: f64) -> Vec<(usize, Drive)> {
    while reached(self.lookahead(), now) {
      let mut next = self.ahead.take().unwrap();
      self.serial.extend(next.take_serial());
      self.events.extend(next.take_events());
      self.committed = next;
      self.pending = true;
    }
    if !std::mem::take(&mut self.pending) {
      return Vec::new();
    }
    let mut changes = Vec::new();
    for pin in 0..self.reported.len() {
      let drive = self.committed.drive(pin);
      if drive != self.reported[pin] {
        self.reported[pin] = drive;
        changes.push((pin, drive));
      }
    }
    changes
  }

  fn set_input(&mut self, pin: usize, bit: Bit, time: f64) {
    let value = match bit {
      Bit::One => Some(true),
      Bit::Zero => Some(false),
      _ => None,
    };
    if matches!(self.committed.drive(pin), Drive::High | Drive::Low) || !self.committed.digital_input(pin) {
      self.committed.set_input(pin, value);
      if let Some(ahead) = &mut self.ahead {
        ahead.set_input(pin, value);
      }
      return;
    }
    self.catch_up(time);
    self.committed.set_input(pin, value);
    self.ahead = None;
    self.last_input = time;
  }

  fn set_analog(&mut self, pin: usize, volts: f64) {
    self.committed.set_analog(pin, volts);
    if let Some(ahead) = &mut self.ahead {
      ahead.set_analog(pin, volts);
    }
  }

  fn serial_input(&mut self, bytes: &[u8]) {
    self.committed.serial_input(bytes);
    if let Some(ahead) = &mut self.ahead {
      ahead.serial_input(bytes);
    }
  }

  fn serial_baud(&self) -> Option<u32> {
    self.committed.serial_baud()
  }

  fn stopped(&self) -> Option<String> {
    self.committed.stopped()
  }

  fn take_serial(&mut self) -> Vec<u8> {
    std::mem::take(&mut self.serial)
  }

  fn set_quiet(&mut self, pins: u128) -> bool {
    self.ahead = None;
    self.committed.set_quiet(pins)
  }

  fn take_events(&mut self) -> Vec<(f64, usize, Drive)> {
    self.events.drain(..).map(|event| (event.time as f64 / TICKS_PER_SECOND, event.pin, event.drive)).collect()
  }
}
