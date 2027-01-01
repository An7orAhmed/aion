use khdl::logic::Bit;

use super::{Native, Param, Screen};

const PINS: usize = 14;
const ADDRESS: usize = 6;
const CLK: usize = 11;
const LAT: usize = 12;
const OE: usize = 13;
const SIZES: [(usize, usize); 5] = [(64, 32), (32, 16), (64, 64), (128, 64), (32, 32)];
const CELL: usize = 5;
const DOT: [&str; 4] = [".##.", "####", "####", ".##."];
const UNLIT: u32 = 0xFF1C_1C1C;
const FRAME: f64 = 0.02;

pub fn size(param: Param) -> (usize, usize) {
  SIZES[(param("size").round().max(0.0) as usize).min(SIZES.len() - 1)]
}

pub struct Hub75 {
  width: usize,
  height: usize,
  levels: u16,
  shift: Vec<u8>,
  latched: Vec<u8>,
  energy: Vec<[f32; 3]>,
  since: f64,
  window: f64,
  last: Vec<u32>,
}

impl Hub75 {
  pub fn new() -> Hub75 {
    let mut panel = Hub75 {
      width: 0,
      height: 0,
      levels: 1 << OE,
      shift: Vec::new(),
      latched: Vec::new(),
      energy: Vec::new(),
      since: 0.0,
      window: 0.0,
      last: Vec::new(),
    };
    panel.resize(SIZES[0]);
    panel
  }

  fn resize(&mut self, (width, height): (usize, usize)) {
    self.width = width;
    self.height = height;
    self.shift = vec![0; width];
    self.latched = vec![0; width];
    self.energy = vec![[0.0; 3]; width * height];
    self.last.clear();
  }

  fn high(&self, pin: usize) -> bool {
    self.levels >> pin & 1 != 0
  }

  fn row(&self) -> usize {
    let address = (self.levels >> ADDRESS) as usize & 0x1F;
    address % (self.height / 2)
  }

  fn flush(&mut self, time: f64) {
    let span = (time - self.since).max(0.0) as f32;
    self.since = self.since.max(time);
    if span == 0.0 || self.high(OE) {
      return;
    }
    let half = self.height / 2;
    let row = self.row();
    for (column, &bits) in self.latched.iter().enumerate() {
      for (half_index, top) in [(0, row), (3, row + half)] {
        let cell = &mut self.energy[top * self.width + column];
        for channel in 0..3 {
          if bits >> (half_index + channel) & 1 != 0 {
            cell[channel] += span;
          }
        }
      }
    }
  }

  fn render(&self, scan: f32, window: f32) -> Vec<u32> {
    let (width, height) = (self.width * CELL, self.height * CELL);
    let mut pixels = vec![0xFF00_0000; width * height];
    for y in 0..self.height {
      for x in 0..self.width {
        let cell = self.energy[y * self.width + x];
        let level = |channel: usize| ((cell[channel] * scan / window).min(1.0).powf(0.7) * 255.0).round() as u32;
        let (red, green, blue) = (level(0), level(1), level(2));
        let color = if red + green + blue == 0 { UNLIT } else { 0xFF00_0000 | blue << 16 | green << 8 | red };
        for (dy, line) in DOT.iter().enumerate() {
          for (dx, mark) in line.bytes().enumerate() {
            if mark == b'#' {
              pixels[(y * CELL + dy) * width + x * CELL + dx] = color;
            }
          }
        }
      }
    }
    pixels
  }
}

impl Native for Hub75 {
  fn set_input(&mut self, pin: usize, bit: Bit, time: f64) {
    if pin >= PINS {
      return;
    }
    let high = bit == Bit::One;
    if high == self.high(pin) {
      return;
    }
    if pin >= ADDRESS && pin != CLK {
      self.flush(time);
    }
    if high { self.levels |= 1 << pin } else { self.levels &= !(1 << pin) }
    match pin {
      CLK if high => {
        self.shift.rotate_left(1);
        if let Some(last) = self.shift.last_mut() {
          *last = (self.levels & 0x3F) as u8;
        }
        if self.high(LAT) {
          self.latched.copy_from_slice(&self.shift);
        }
      }
      LAT if high => self.latched.copy_from_slice(&self.shift),
      _ => {}
    }
  }

  fn levels(&self) -> Vec<Bit> {
    vec![Bit::Z; PINS]
  }


  fn configure(&mut self, param: Param) {
    let size = size(param);
    if size != (self.width, self.height) {
      self.resize(size);
    }
  }

  fn take_screen(&mut self) -> Option<Screen> {
    let window = self.since - self.window;
    if window < FRAME {
      return None;
    }
    let pixels = self.render((self.height / 2) as f32, window as f32);
    self.window = self.since;
    self.energy.iter_mut().for_each(|cell| *cell = [0.0; 3]);
    if pixels == self.last {
      return None;
    }
    self.last = pixels.clone();
    Some(Screen { width: self.width * CELL, height: self.height * CELL, pixels })
  }

  fn input_only(&self, pin: usize) -> bool {
    pin < PINS
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn set(panel: &mut Hub75, pin: usize, high: bool, time: f64) {
    panel.set_input(pin, if high { Bit::One } else { Bit::Zero }, time);
  }

  #[test]
  fn shows_shifted_rows() {
    let mut panel = Hub75::new();
    let mut time = 0.0;
    for frame in 0..4 {
      for row in 0..16 {
        for x in 0..64 {
          let red_top = x == 3 && row == 2;
          let blue_bottom = x == 10 && row == 5;
          for pin in 0..6 {
            set(&mut panel, pin, (pin == 0 && red_top) || (pin == 5 && blue_bottom), time);
          }
          set(&mut panel, CLK, false, time);
          time += 1e-7;
          set(&mut panel, CLK, true, time);
        }
        set(&mut panel, OE, true, time);
        for bit in 0..4 {
          set(&mut panel, ADDRESS + bit, row >> bit & 1 != 0, time);
        }
        set(&mut panel, LAT, true, time);
        set(&mut panel, LAT, false, time);
        set(&mut panel, OE, false, time);
        time += 5e-4;
      }
      let _ = frame;
    }
    set(&mut panel, OE, true, time);
    let screen = panel.take_screen().unwrap();
    let at = |x: usize, y: usize| screen.pixels[(y * CELL + 1) * screen.width + x * CELL + 1];
    assert_eq!(at(3, 2), 0xFF00_00FF);
    assert_eq!(at(10, 21), 0xFFFF_0000);
    assert_eq!(at(0, 0), UNLIT);
    assert_eq!(at(3, 18), UNLIT);
  }
}
