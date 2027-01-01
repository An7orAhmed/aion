use khdl::logic::Bit;

use super::{Native, Param};

const SDA: usize = 0;
const SCL: usize = 1;
const EEPROM_BASE: u8 = 0x50;
const EEPROM_SIZES: [usize; 4] = [256, 4096, 8192, 32768];
const LM75_BASE: u8 = 0x48;

pub trait Target {
  fn address(&self) -> u8;
  fn begin(&mut self, _read: bool, _time: f64) {}
  fn write(&mut self, byte: u8, time: f64);
  fn read(&mut self, time: f64) -> u8;
  fn end(&mut self, _time: f64) {}
  fn configure(&mut self, _param: Param) {}
}

#[derive(Clone, Copy, PartialEq)]
enum Phase {
  Idle,
  Address,
  Data,
  Send,
}

pub struct Bus<T: Target> {
  target: T,
  phase: Phase,
  next: Phase,
  bit: u8,
  shift: u8,
  hold: bool,
  sda: bool,
  scl: bool,
  master_ack: bool,
  selected: bool,
}

impl<T: Target> Bus<T> {
  pub fn new(target: T) -> Bus<T> {
    Bus {
      target,
      phase: Phase::Idle,
      next: Phase::Idle,
      bit: 0,
      shift: 0,
      hold: false,
      sda: true,
      scl: true,
      master_ack: false,
      selected: false,
    }
  }

  fn finish(&mut self, time: f64) {
    if self.selected {
      self.selected = false;
      self.target.end(time);
    }
  }

  fn start(&mut self, time: f64) {
    self.finish(time);
    self.phase = Phase::Address;
    self.bit = 0;
    self.shift = 0;
    self.hold = false;
  }

  fn stop(&mut self, time: f64) {
    self.finish(time);
    self.phase = Phase::Idle;
    self.hold = false;
  }

  fn rise(&mut self) {
    if self.phase == Phase::Idle {
      return;
    }
    self.bit += 1;
    match self.phase {
      Phase::Address | Phase::Data if self.bit <= 8 => self.shift = (self.shift << 1) | self.sda as u8,
      Phase::Send if self.bit == 9 => self.master_ack = !self.sda,
      _ => {}
    }
  }

  fn present(&mut self) {
    self.hold = (self.shift >> (7 - self.bit)) & 1 == 0;
  }

  fn load(&mut self, time: f64) {
    self.shift = self.target.read(time);
    self.bit = 0;
    self.present();
  }

  fn fall(&mut self, time: f64) {
    match self.phase {
      Phase::Address if self.bit == 8 => {
        if self.shift >> 1 == self.target.address() {
          let read = self.shift & 1 == 1;
          self.selected = true;
          self.target.begin(read, time);
          self.next = if read { Phase::Send } else { Phase::Data };
          self.hold = true;
        } else {
          self.phase = Phase::Idle;
        }
      }
      Phase::Data if self.bit == 8 => {
        self.target.write(self.shift, time);
        self.next = Phase::Data;
        self.hold = true;
      }
      Phase::Address | Phase::Data if self.bit == 9 => {
        self.hold = false;
        self.bit = 0;
        self.shift = 0;
        self.phase = self.next;
        if self.phase == Phase::Send {
          self.load(time);
        }
      }
      Phase::Send if self.bit < 8 => self.present(),
      Phase::Send if self.bit == 8 => self.hold = false,
      Phase::Send => {
        if self.master_ack {
          self.load(time);
        } else {
          self.phase = Phase::Idle;
          self.hold = false;
        }
      }
      _ => {}
    }
  }
}

fn level(bit: Bit, previous: bool) -> bool {
  match bit {
    Bit::One => true,
    Bit::Zero => false,
    _ => previous,
  }
}

impl<T: Target> Native for Bus<T> {
  fn set_input(&mut self, pin: usize, bit: Bit, time: f64) {
    match pin {
      SDA => {
        let high = level(bit, self.sda);
        if high == self.sda {
          return;
        }
        self.sda = high;
        if self.scl {
          if high { self.stop(time) } else { self.start(time) }
        }
      }
      SCL => {
        let high = level(bit, self.scl);
        if high == self.scl {
          return;
        }
        self.scl = high;
        if high { self.rise() } else { self.fall(time) }
      }
      _ => {}
    }
  }

  fn levels(&self) -> Vec<Bit> {
    vec![if self.hold { Bit::Zero } else { Bit::Z }, Bit::Z]
  }

  fn configure(&mut self, param: Param) {
    self.target.configure(param);
  }
}

pub struct Eeprom {
  base: u8,
  data: Vec<u8>,
  pointer: usize,
  received: usize,
}

impl Eeprom {
  pub fn new() -> Eeprom {
    Eeprom { base: EEPROM_BASE, data: vec![0xFF; EEPROM_SIZES[3]], pointer: 0, received: 0 }
  }

  fn address_bytes(&self) -> usize {
    if self.data.len() > 256 { 2 } else { 1 }
  }

  fn page(&self) -> usize {
    if self.data.len() > 256 { 64 } else { 8 }
  }
}

impl Target for Eeprom {
  fn address(&self) -> u8 {
    self.base
  }

  fn begin(&mut self, read: bool, _time: f64) {
    if !read {
      self.received = 0;
    }
  }

  fn write(&mut self, byte: u8, _time: f64) {
    let size = self.data.len();
    if self.received < self.address_bytes() {
      self.pointer = if self.received == 0 { byte as usize } else { (self.pointer << 8) | byte as usize } % size;
    } else {
      self.data[self.pointer] = byte;
      let page = self.page();
      self.pointer = (self.pointer / page) * page + (self.pointer + 1) % page;
    }
    self.received += 1;
  }

  fn read(&mut self, _time: f64) -> u8 {
    let byte = self.data[self.pointer];
    self.pointer = (self.pointer + 1) % self.data.len();
    byte
  }

  fn configure(&mut self, param: Param) {
    self.base = EEPROM_BASE + (param("a") as u8 & 7);
    let size = EEPROM_SIZES[(param("size") as usize).min(EEPROM_SIZES.len() - 1)];
    if size != self.data.len() {
      self.data = vec![0xFF; size];
      self.pointer = 0;
    }
  }
}

pub struct Thermometer {
  base: u8,
  celsius: f64,
  pointer: usize,
  registers: [u16; 4],
  index: usize,
  received: usize,
}

impl Thermometer {
  pub fn new() -> Thermometer {
    Thermometer { base: LM75_BASE, celsius: 25.0, pointer: 0, registers: [0, 0, 75 << 8, 80 << 8], index: 0, received: 0 }
  }

  fn register(&self, pointer: usize) -> u16 {
    if pointer == 0 {
      (((self.celsius.clamp(-55.0, 125.0) * 2.0).round() as i16) << 7) as u16
    } else {
      self.registers[pointer]
    }
  }
}

impl Target for Thermometer {
  fn address(&self) -> u8 {
    self.base
  }

  fn begin(&mut self, read: bool, _time: f64) {
    self.index = 0;
    if !read {
      self.received = 0;
    }
  }

  fn write(&mut self, byte: u8, _time: f64) {
    if self.received == 0 {
      self.pointer = (byte & 3) as usize;
    } else if self.pointer == 1 {
      self.registers[1] = (byte as u16) << 8;
    } else if self.pointer > 1 {
      let shift = if self.received == 1 { 8 } else { 0 };
      let mask = 0xFF << shift;
      self.registers[self.pointer] = (self.registers[self.pointer] & !mask) | ((byte as u16) << shift);
    }
    self.received += 1;
  }

  fn read(&mut self, _time: f64) -> u8 {
    let value = self.register(self.pointer);
    let byte = if self.pointer == 1 || self.index % 2 == 0 { value >> 8 } else { value & 0xFF };
    self.index += 1;
    byte as u8
  }

  fn configure(&mut self, param: Param) {
    self.base = LM75_BASE + (param("a") as u8 & 7);
    self.celsius = param("value");
  }
}
