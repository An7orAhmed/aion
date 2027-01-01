use khdl::logic::Bit;

use super::{Native, Param, Screen};

const RS: usize = 0;
const RW: usize = 1;
const E: usize = 2;
const DATA: usize = 3;
const CS1: usize = 11;
const CS2: usize = 12;
const RST: usize = 13;
const PSB: usize = 14;
pub const PINS: usize = 15;
const WIDTH: usize = 128;
const HEIGHT: usize = 64;
const HALF: usize = 64;
const COLORS: [(u32, u32); 4] = [(0xFFFFFF, 0x2050D0), (0x203020, 0x90C030), (0xFFFFFF, 0x101010), (0x101010, 0xE8E8E8)];

#[derive(Clone, Copy, PartialEq)]
enum Controller {
  Ks0108,
  St7920,
}

#[derive(Clone, Copy, Default)]
struct Half {
  page: usize,
  column: usize,
  start: usize,
  on: bool,
}

pub struct Glcd {
  controller: Controller,
  palette: (u32, u32),
  pins: [Bit; PINS],
  pixels: [[bool; WIDTH]; HEIGHT],
  halves: [Half; 2],
  extended: bool,
  graphic: bool,
  display: bool,
  vertical: Option<usize>,
  row: usize,
  word: usize,
  pending: Option<u8>,
  shift: u32,
  bits: u8,
  serial: Vec<u8>,
  dirty: bool,
}

impl Glcd {
  pub fn new() -> Glcd {
    Glcd {
      controller: Controller::Ks0108,
      palette: COLORS[0],
      pins: [Bit::Z; PINS],
      pixels: [[false; WIDTH]; HEIGHT],
      halves: [Half::default(); 2],
      extended: false,
      graphic: false,
      display: false,
      vertical: None,
      row: 0,
      word: 0,
      pending: None,
      shift: 0,
      bits: 0,
      serial: Vec::new(),
      dirty: true,
    }
  }

  fn high(&self, pin: usize) -> bool {
    self.pins[pin] == Bit::One
  }

  fn bus(&self) -> u8 {
    (0..8).fold(0, |value, bit| value | (self.high(DATA + bit) as u8) << bit)
  }

  fn reset(&mut self) {
    let (controller, palette) = (self.controller, self.palette);
    *self = Glcd { controller, palette, pins: self.pins, ..Glcd::new() };
  }

  fn ks0108(&mut self, data: bool, value: u8) {
    let selected = [self.high(CS1), self.high(CS2)];
    for (index, half) in self.halves.iter_mut().enumerate().filter(|(index, _)| selected[*index]) {
      if data {
        for bit in 0..8 {
          self.pixels[half.page * 8 + bit][index * HALF + half.column] = value >> bit & 1 != 0;
        }
        half.column = (half.column + 1) % HALF;
        self.dirty = true;
      } else if value & 0xFE == 0x3E {
        half.on = value & 1 != 0;
        self.dirty = true;
      } else if value & 0xC0 == 0x40 {
        half.column = (value & 0x3F) as usize;
      } else if value & 0xF8 == 0xB8 {
        half.page = (value & 0x07) as usize;
      } else if value & 0xC0 == 0xC0 {
        half.start = (value & 0x3F) as usize;
        self.dirty = true;
      }
    }
  }

  fn st7920_command(&mut self, value: u8) {
    if value & 0xE0 == 0x20 {
      self.extended = value & 0x04 != 0;
      if self.extended {
        self.graphic = value & 0x02 != 0;
      }
      self.dirty = true;
    } else if value & 0x80 != 0 && self.extended {
      let address = (value & 0x7F) as usize;
      match self.vertical.take() {
        None => self.vertical = Some(address & 0x3F),
        Some(vertical) => {
          self.row = vertical;
          self.word = address & 0x0F;
          self.pending = None;
        }
      }
    } else if value & 0xF8 == 0x08 && !self.extended {
      self.display = value & 0x04 != 0;
      self.dirty = true;
    }
  }

  fn st7920_data(&mut self, value: u8) {
    let Some(first) = self.pending.take() else {
      self.pending = Some(value);
      return;
    };
    let word = (first as u16) << 8 | value as u16;
    let (row, offset) = if self.word >= 8 { (self.row + 32, (self.word - 8) * 16) } else { (self.row, self.word * 16) };
    if row < HEIGHT {
      for bit in 0..16 {
        self.pixels[row][offset + bit] = word >> (15 - bit) & 1 != 0;
      }
      self.dirty = true;
    }
    self.word = (self.word + 1) % 16;
  }

  fn st7920(&mut self, data: bool, value: u8) {
    if data { self.st7920_data(value) } else { self.st7920_command(value) }
  }

  fn latch(&mut self) {
    if self.high(RW) {
      return;
    }
    let (data, value) = (self.high(RS), self.bus());
    match self.controller {
      Controller::Ks0108 => self.ks0108(data, value),
      Controller::St7920 => self.st7920(data, value),
    }
  }

  fn serial_mode(&self) -> bool {
    self.controller == Controller::St7920 && self.pins[PSB] == Bit::Zero
  }

  fn clock_serial(&mut self) {
    if !self.high(RS) {
      return;
    }
    self.shift = self.shift << 1 | self.high(RW) as u32;
    self.bits += 1;
    if self.bits < 8 {
      return;
    }
    let byte = self.shift as u8;
    self.bits = 0;
    if byte & 0xF9 == 0xF8 {
      self.serial = vec![byte];
      return;
    }
    if self.serial.is_empty() {
      return;
    }
    self.serial.push(byte);
    if self.serial.len() == 3 {
      let value = (self.serial[1] & 0xF0) | self.serial[2] >> 4;
      let data = self.serial[0] & 0x02 != 0;
      self.serial.truncate(1);
      self.st7920(data, value);
    }
  }

  fn lit(&self, x: usize, y: usize) -> bool {
    match self.controller {
      Controller::Ks0108 => {
        let half = &self.halves[x / HALF];
        half.on && self.pixels[(y + half.start) % HEIGHT][x]
      }
      Controller::St7920 => self.display && self.graphic && self.pixels[y][x],
    }
  }
}

impl Native for Glcd {
  fn set_input(&mut self, pin: usize, bit: Bit, _time: f64) {
    let Some(&previous) = self.pins.get(pin) else { return };
    self.pins[pin] = bit;
    if pin == RST && bit == Bit::Zero {
      self.reset();
      return;
    }
    if self.serial_mode() {
      if pin == RS && bit != Bit::One {
        self.serial.clear();
        self.bits = 0;
      }
      if pin == E && previous != Bit::One && bit == Bit::One {
        self.clock_serial();
      }
      return;
    }
    if pin == E && previous == Bit::One && bit != Bit::One {
      self.latch();
    }
  }

  fn levels(&self) -> Vec<Bit> {
    vec![Bit::Z; PINS]
  }

  fn configure(&mut self, param: Param) {
    self.controller = if param("controller").round() as i64 == 1 { Controller::St7920 } else { Controller::Ks0108 };
    self.palette = COLORS[(param("color").round().max(0.0) as usize).min(COLORS.len() - 1)];
    self.dirty = true;
  }

  fn take_screen(&mut self) -> Option<Screen> {
    if !self.dirty {
      return None;
    }
    self.dirty = false;
    let rgba = |color: u32| (color >> 16 & 0xFF) | (color & 0xFF00) | (color & 0xFF) << 16 | 0xFF00_0000;
    let (on, off) = (rgba(self.palette.0), rgba(self.palette.1));
    let pixels = (0..HEIGHT).flat_map(|y| (0..WIDTH).map(move |x| (x, y))).map(|(x, y)| if self.lit(x, y) { on } else { off }).collect();
    Some(Screen { width: WIDTH, height: HEIGHT, pixels })
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn set(glcd: &mut Glcd, pin: usize, high: bool) {
    glcd.set_input(pin, if high { Bit::One } else { Bit::Zero }, 0.0);
  }

  fn write(glcd: &mut Glcd, data: bool, value: u8) {
    set(glcd, RS, data);
    set(glcd, RW, false);
    for bit in 0..8 {
      set(glcd, DATA + bit, value >> bit & 1 != 0);
    }
    set(glcd, E, true);
    set(glcd, E, false);
  }

  fn lit_count(screen: &Screen, on: u32) -> usize {
    screen.pixels.iter().filter(|&&pixel| pixel == on).count()
  }

  #[test]
  fn ks0108_draws_columns_on_selected_half() {
    let mut glcd = Glcd::new();
    set(&mut glcd, CS1, false);
    set(&mut glcd, CS2, true);
    write(&mut glcd, false, 0x3F);
    write(&mut glcd, false, 0xB8 | 2);
    write(&mut glcd, false, 0x40 | 5);
    write(&mut glcd, true, 0x81);
    assert!(glcd.lit(HALF + 5, 16));
    assert!(glcd.lit(HALF + 5, 23));
    assert!(!glcd.lit(5, 16));
    let screen = glcd.take_screen().unwrap();
    assert_eq!(lit_count(&screen, 0xFFFF_FFFF), 2);
    assert!(glcd.take_screen().is_none());
  }

  #[test]
  fn st7920_serial_fills_graphic_ram() {
    let mut glcd = Glcd::new();
    glcd.configure(&|name| if name == "controller" { 1.0 } else { 0.0 });
    set(&mut glcd, PSB, false);
    set(&mut glcd, RS, true);
    let send = |glcd: &mut Glcd, data: bool, value: u8| {
      for byte in [0xF8 | (data as u8) << 1, value & 0xF0, value << 4] {
        for bit in (0..8).rev() {
          set(glcd, E, false);
          set(glcd, RW, byte >> bit & 1 != 0);
          set(glcd, E, true);
        }
      }
    };
    send(&mut glcd, false, 0x0C);
    send(&mut glcd, false, 0x36);
    send(&mut glcd, false, 0x80 | 3);
    send(&mut glcd, false, 0x80 | 9);
    send(&mut glcd, true, 0xC0);
    send(&mut glcd, true, 0x01);
    assert!(glcd.lit(16, 35));
    assert!(glcd.lit(17, 35));
    assert!(glcd.lit(31, 35));
    assert!(!glcd.lit(18, 35));
  }
}
