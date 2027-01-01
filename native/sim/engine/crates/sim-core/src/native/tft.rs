use khdl::logic::Bit;

use super::{Native, Param, Screen};

const CS: usize = 0;
const DC: usize = 1;
const MOSI: usize = 2;
const SCK: usize = 3;
const RST: usize = 4;
const LANE2: usize = 1;
const LANE_SCK: usize = 2;
const SDA: usize = 3;
pub const PINS: usize = 5;
const PHONE_DRIVER: usize = 5;
const SIZES: [(usize, usize); 7] = [(128, 128), (128, 160), (80, 160), (135, 240), (240, 240), (240, 320), (320, 480)];
const MY: u8 = 0x80;
const MX: u8 = 0x40;
const MV: u8 = 0x20;
const BGR: u8 = 0x08;

struct Driver {
  memory: (usize, usize),
  flip: u8,
  bgr: bool,
  invert: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum Bus {
  Spi,
  DualLane,
}

const DRIVERS: [Driver; 6] = [
  Driver { memory: (240, 320), flip: MX, bgr: true, invert: false },
  Driver { memory: (132, 162), flip: MX | MY, bgr: false, invert: false },
  Driver { memory: (240, 320), flip: MX | MY, bgr: false, invert: true },
  Driver { memory: (320, 480), flip: MX, bgr: true, invert: false },
  Driver { memory: (128, 160), flip: MX | MY, bgr: true, invert: false },
  Driver { memory: (240, 320), flip: 0, bgr: false, invert: false },
];

pub fn size(param: Param) -> (usize, usize) {
  let index = (param("size").round().max(0.0) as usize).min(SIZES.len() - 1);
  let driver = &DRIVERS[(param("driver").round().max(0.0) as usize).min(DRIVERS.len() - 1)];
  let (width, height) = SIZES[index];
  (width.min(driver.memory.0), height.min(driver.memory.1))
}

fn offset(driver: usize, size: (usize, usize)) -> (usize, usize) {
  match (driver, size) {
    (1, (128, 128)) => (2, 3),
    (1, (80, 160)) => (24, 0),
    (2, (240, 240)) => (0, 80),
    (2, (135, 240)) => (53, 40),
    _ => (0, 0),
  }
}

pub struct Tft {
  bus: Bus,
  landscape: bool,
  low: u8,
  lane_data: bool,
  driver: usize,
  size: (usize, usize),
  origin: (usize, usize),
  memory: Vec<u32>,
  pins: [Bit; PINS],
  shift: u8,
  bits: u8,
  command: u8,
  args: Vec<u8>,
  columns: (usize, usize),
  rows: (usize, usize),
  cursor: (usize, usize),
  pixel: Vec<u8>,
  madctl: u8,
  wide: bool,
  inverted: bool,
  awake: bool,
  on: bool,
  dirty: bool,
}

impl Tft {
  pub fn new() -> Tft {
    let mut tft = Tft {
      bus: Bus::Spi,
      landscape: false,
      low: 0,
      lane_data: false,
      driver: 0,
      size: SIZES[5],
      origin: (0, 0),
      memory: Vec::new(),
      pins: [Bit::Z; PINS],
      shift: 0,
      bits: 0,
      command: 0,
      args: Vec::new(),
      columns: (0, 0),
      rows: (0, 0),
      cursor: (0, 0),
      pixel: Vec::new(),
      madctl: 0,
      wide: true,
      inverted: false,
      awake: false,
      on: false,
      dirty: true,
    };
    tft.reset();
    tft
  }

  pub fn dual_lane() -> Tft {
    let mut tft = Tft::new();
    tft.bus = Bus::DualLane;
    tft.driver = PHONE_DRIVER;
    tft.size = DRIVERS[PHONE_DRIVER].memory;
    tft.reset();
    tft
  }

  fn spec(&self) -> &'static Driver {
    &DRIVERS[self.driver]
  }

  fn reset(&mut self) {
    let (width, height) = self.spec().memory;
    self.memory = vec![0; width * height];
    self.columns = (0, width - 1);
    self.rows = (0, height - 1);
    self.madctl = 0;
    self.wide = true;
    self.inverted = false;
    self.awake = false;
    self.on = false;
    self.args.clear();
    self.pixel.clear();
    self.dirty = true;
  }

  fn logical(&self) -> (usize, usize) {
    let (width, height) = self.spec().memory;
    if self.madctl & MV != 0 { (height, width) } else { (width, height) }
  }

  fn place(&self, column: usize, row: usize) -> Option<usize> {
    let width = self.spec().memory.0;
    let (logical_width, logical_height) = self.logical();
    if column >= logical_width || row >= logical_height {
      return None;
    }
    let column = if self.madctl & MX != 0 { logical_width - 1 - column } else { column };
    let row = if self.madctl & MY != 0 { logical_height - 1 - row } else { row };
    let (x, y) = if self.madctl & MV != 0 { (row, column) } else { (column, row) };
    Some(y * width + x)
  }

  fn store(&mut self, color: u32) {
    let (column, row) = self.cursor;
    if let Some(index) = self.place(column, row) {
      self.memory[index] = color;
      self.dirty = true;
    }
    self.cursor = if column >= self.columns.1 { (self.columns.0, if row >= self.rows.1 { self.rows.0 } else { row + 1 }) } else { (column + 1, row) };
  }

  fn data(&mut self, byte: u8) {
    if matches!(self.command, 0x2C | 0x3C) {
      self.pixel.push(byte);
      let need = if self.wide { 3 } else { 2 };
      if self.pixel.len() < need {
        return;
      }
      let color = if self.wide {
        (self.pixel[0] as u32 & 0xFC) << 16 | (self.pixel[1] as u32 & 0xFC) << 8 | self.pixel[2] as u32 & 0xFC
      } else {
        let value = (self.pixel[0] as u32) << 8 | self.pixel[1] as u32;
        let (red, green, blue) = (value >> 11 & 0x1F, value >> 5 & 0x3F, value & 0x1F);
        (red << 3 | red >> 2) << 16 | (green << 2 | green >> 4) << 8 | (blue << 3 | blue >> 2)
      };
      self.pixel.clear();
      self.store(color);
      return;
    }
    self.args.push(byte);
    let word = |args: &[u8], at: usize| (args[at] as usize) << 8 | args[at + 1] as usize;
    match (self.command, self.args.len()) {
      (0x2A, 4) => self.columns = (word(&self.args, 0), word(&self.args, 2)),
      (0x2B, 4) => self.rows = (word(&self.args, 0), word(&self.args, 2)),
      (0x36, 1) => {
        self.madctl = byte;
        self.dirty = true;
      }
      (0x3A, 1) => self.wide = byte & 0x07 != 0x05,
      _ => {}
    }
  }

  fn color(&mut self, value: u32) {
    let (red, green, blue) = (value >> 11 & 0x1F, value >> 5 & 0x3F, value & 0x1F);
    self.store((red << 3 | red >> 2) << 16 | (green << 2 | green >> 4) << 8 | (blue << 3 | blue >> 2));
  }

  fn lane_clock(&mut self) {
    let high = self.pins[SDA] == Bit::One;
    if self.bits == 0 {
      self.shift = 0;
      self.low = 0;
      self.lane_data = high;
      self.bits = 1;
      return;
    }
    self.shift = self.shift << 1 | high as u8;
    self.low = self.low << 1 | (self.pins[LANE2] == Bit::One) as u8;
    self.bits += 1;
    if self.bits < 9 {
      return;
    }
    self.bits = 0;
    if !self.lane_data {
      self.command(self.shift);
    } else if matches!(self.command, 0x2C | 0x3C) {
      self.color((self.shift as u32) << 8 | self.low as u32);
    } else {
      self.data(self.shift);
    }
  }

  fn command(&mut self, byte: u8) {
    self.command = byte;
    self.args.clear();
    self.pixel.clear();
    match byte {
      0x01 => self.reset(),
      0x10 => self.awake = false,
      0x11 => self.awake = true,
      0x20 => self.inverted = false,
      0x21 => self.inverted = true,
      0x28 => self.on = false,
      0x29 => self.on = true,
      0x2C => self.cursor = (self.columns.0, self.rows.0),
      _ => {}
    }
    self.dirty = true;
  }

  fn shown(&self, color: u32) -> u32 {
    let spec = self.spec();
    let color = if (self.madctl & BGR != 0) != spec.bgr { (color & 0xFF) << 16 | (color & 0xFF00) | color >> 16 & 0xFF } else { color };
    let color = if self.inverted != spec.invert { !color & 0xFF_FFFF } else { color };
    (color >> 16 & 0xFF) | (color & 0xFF00) | (color & 0xFF) << 16 | 0xFF00_0000
  }

  fn pixel_at(&self, x: usize, y: usize) -> u32 {
    let spec = self.spec();
    let (width, height) = spec.memory;
    let x = x + self.origin.0;
    let y = y + self.origin.1;
    let x = if spec.flip & MX != 0 { width - 1 - x } else { x };
    let y = if spec.flip & MY != 0 { height - 1 - y } else { y };
    self.memory[y * width + x]
  }
}

impl Native for Tft {
  fn input_only(&self, pin: usize) -> bool {
    pin < PINS
  }

  fn set_input(&mut self, pin: usize, bit: Bit, _time: f64) {
    let Some(&previous) = self.pins.get(pin) else { return };
    self.pins[pin] = bit;
    if self.bus == Bus::DualLane {
      match pin {
        RST if bit == Bit::Zero => self.reset(),
        CS if bit == Bit::One => self.bits = 0,
        LANE_SCK if previous != Bit::One && bit == Bit::One && self.pins[CS] == Bit::Zero && self.pins[RST] != Bit::Zero => self.lane_clock(),
        _ => {}
      }
      return;
    }
    if pin == RST && bit == Bit::Zero {
      self.reset();
      return;
    }
    if pin == CS && bit == Bit::One {
      self.bits = 0;
      return;
    }
    if pin != SCK || previous == Bit::One || bit != Bit::One || self.pins[CS] == Bit::One {
      return;
    }
    self.shift = self.shift << 1 | (self.pins[MOSI] == Bit::One) as u8;
    self.bits += 1;
    if self.bits == 8 {
      self.bits = 0;
      if self.pins[DC] == Bit::Zero { self.command(self.shift) } else { self.data(self.shift) }
    }
  }

  fn levels(&self) -> Vec<Bit> {
    vec![Bit::Z; PINS]
  }

  fn configure(&mut self, param: Param) {
    if self.bus == Bus::DualLane {
      self.landscape = param("mount").round() == 1.0;
      self.reset();
      return;
    }
    self.driver = (param("driver").round().max(0.0) as usize).min(PHONE_DRIVER - 1);
    self.size = size(param);
    self.origin = offset(self.driver, self.size);
    self.reset();
  }

  fn take_screen(&mut self) -> Option<Screen> {
    if !self.dirty {
      return None;
    }
    self.dirty = false;
    let (width, height) = if self.landscape { (self.size.1, self.size.0) } else { self.size };
    let visible = self.awake && self.on;
    let pixels = (0..height)
      .flat_map(|y| (0..width).map(move |x| (x, y)))
      .map(|(x, y)| if !visible { 0xFF00_0000 } else if self.landscape { self.shown(self.pixel_at(y, width - 1 - x)) } else { self.shown(self.pixel_at(x, y)) })
      .collect();
    Some(Screen { width, height, pixels })
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn send(tft: &mut Tft, data: bool, bytes: &[u8]) {
    tft.set_input(DC, if data { Bit::One } else { Bit::Zero }, 0.0);
    for &byte in bytes {
      for bit in (0..8).rev() {
        tft.set_input(SCK, Bit::Zero, 0.0);
        tft.set_input(MOSI, if byte >> bit & 1 != 0 { Bit::One } else { Bit::Zero }, 0.0);
        tft.set_input(SCK, Bit::One, 0.0);
      }
    }
  }

  fn run(tft: &mut Tft, steps: &[(u8, &[u8])]) {
    tft.set_input(CS, Bit::Zero, 0.0);
    for &(command, args) in steps {
      send(tft, false, &[command]);
      send(tft, true, args);
    }
  }

  #[test]
  fn ili9341_draws_red_rectangle() {
    let mut tft = Tft::new();
    tft.configure(&|_| 0.0);
    assert_eq!(tft.size, (128, 128));
    tft.configure(&|name| if name == "size" { 5.0 } else { 0.0 });
    let red: Vec<u8> = [0xF8, 0x00].repeat(4);
    run(&mut tft, &[(0x11, &[]), (0x3A, &[0x55]), (0x36, &[MX | BGR]), (0x29, &[]), (0x2A, &[0, 10, 0, 11]), (0x2B, &[0, 20, 0, 21]), (0x2C, &red)]);
    let screen = tft.take_screen().unwrap();
    assert_eq!((screen.width, screen.height), (240, 320));
    let at = |x: usize, y: usize| screen.pixels[y * 240 + x];
    assert_eq!(at(10, 20), 0xFF00_00FF);
    assert_eq!(at(11, 21), 0xFF00_00FF);
    assert_eq!(at(12, 20), 0xFF00_0000);
  }

  fn lane_word(tft: &mut Tft, data: bool, high: u8, low: u8) {
    for bit in 0..9 {
      tft.set_input(LANE_SCK, Bit::Zero, 0.0);
      let (first, second) = if bit == 0 { (data, false) } else { (high >> (8 - bit) & 1 != 0, low >> (8 - bit) & 1 != 0) };
      tft.set_input(SDA, if first { Bit::One } else { Bit::Zero }, 0.0);
      tft.set_input(LANE2, if second { Bit::One } else { Bit::Zero }, 0.0);
      tft.set_input(LANE_SCK, Bit::One, 0.0);
    }
  }

  #[test]
  fn dual_lane_panel_draws_landscape_pixel() {
    let mut tft = Tft::dual_lane();
    tft.configure(&|name| if name == "mount" { 1.0 } else { 0.0 });
    tft.set_input(RST, Bit::One, 0.0);
    tft.set_input(CS, Bit::Zero, 0.0);
    for (command, args) in [(0x11u8, vec![]), (0x3A, vec![0x55u8]), (0x36, vec![0x60]), (0x29, vec![]), (0x2A, vec![0, 7, 0, 7]), (0x2B, vec![0, 3, 0, 3])] {
      lane_word(&mut tft, false, command, 0);
      for arg in args {
        lane_word(&mut tft, true, arg, 0);
      }
    }
    lane_word(&mut tft, false, 0x2C, 0);
    lane_word(&mut tft, true, 0xF8, 0x00);
    let screen = tft.take_screen().unwrap();
    assert_eq!((screen.width, screen.height), (320, 240));
    let lit: Vec<usize> = screen.pixels.iter().enumerate().filter(|(_, pixel)| **pixel != 0xFF00_0000).map(|(index, _)| index).collect();
    assert_eq!(lit.len(), 1);
    assert_eq!((lit[0] % 320, lit[0] / 320), (7, 3));
    assert_eq!(screen.pixels[lit[0]], 0xFF00_00FF);
  }

  #[test]
  fn st7789_landscape_rotates_without_mirror() {
    let mut tft = Tft::new();
    tft.configure(&|name| match name {
      "driver" => 2.0,
      "size" => 5.0,
      _ => 0.0,
    });
    let white: Vec<u8> = [0xFF, 0xFF].to_vec();
    run(&mut tft, &[(0x11, &[]), (0x21, &[]), (0x29, &[]), (0x3A, &[0x55]), (0x36, &[MY | MV]), (0x2A, &[0, 5, 0, 5]), (0x2B, &[0, 0, 0, 0]), (0x2C, &white)]);
    let screen = tft.take_screen().unwrap();
    let lit: Vec<usize> = screen.pixels.iter().enumerate().filter(|(_, pixel)| **pixel == 0xFFFF_FFFF).map(|(index, _)| index).collect();
    assert_eq!(lit.len(), 1);
    assert_eq!((lit[0] % 240, lit[0] / 240), (0, 314));
  }
}
