use khdl::logic::Bit;

use super::{Native, Param};

const DIN: usize = 0;
const CS: usize = 1;
const CLK: usize = 2;
const TILE: usize = 8;
const INTENSITY: u16 = 0xA;
const SCAN_LIMIT: u16 = 0xB;
const SHUTDOWN: u16 = 0xC;
const DISPLAY_TEST: u16 = 0xF;

#[derive(Clone, Default)]
struct Chip {
  shift: u16,
  rows: [u8; TILE],
  intensity: u8,
  scan_limit: usize,
  running: bool,
  test: bool,
}

impl Chip {
  fn latch(&mut self) {
    let address = (self.shift >> 8) & 0xF;
    let data = (self.shift & 0xFF) as u8;
    match address {
      1..=8 => self.rows[address as usize - 1] = data,
      INTENSITY => self.intensity = data & 0xF,
      SCAN_LIMIT => self.scan_limit = (data & 7) as usize,
      SHUTDOWN => self.running = data & 1 != 0,
      DISPLAY_TEST => self.test = data & 1 != 0,
      _ => {}
    }
  }

  fn glow(&self, row: usize, col: usize) -> f64 {
    if self.test {
      return 1.0;
    }
    let lit = self.running && row <= self.scan_limit && self.rows[row] & (0x80 >> col) != 0;
    if lit { (self.intensity as f64 + 1.0) / 16.0 } else { 0.0 }
  }
}

pub fn size(param: Param) -> (usize, usize) {
  let tiles = |name: &str| param(name).round().max(0.0) as usize + 1;
  (tiles("rows"), tiles("cols"))
}

pub struct Max7219 {
  din: bool,
  cs: bool,
  clk: bool,
  dout: bool,
  across: usize,
  chips: Vec<Chip>,
}

impl Max7219 {
  pub fn new() -> Max7219 {
    Max7219 { din: false, cs: true, clk: false, dout: false, across: 1, chips: vec![Chip::default()] }
  }

  fn shift(&mut self) {
    let mut carry = self.din;
    for chip in &mut self.chips {
      let out = chip.shift & 0x8000 != 0;
      chip.shift = (chip.shift << 1) | carry as u16;
      carry = out;
    }
  }
}

impl Native for Max7219 {
  fn set_input(&mut self, pin: usize, bit: Bit, _time: f64) {
    let high = bit == Bit::One;
    match pin {
      DIN => self.din = high,
      CS => {
        if high && !self.cs {
          self.chips.iter_mut().for_each(Chip::latch);
        }
        self.cs = high;
      }
      CLK => {
        if high && !self.clk {
          self.shift();
        } else if !high && self.clk {
          self.dout = self.chips.last().is_some_and(|chip| chip.shift & 0x8000 != 0);
        }
        self.clk = high;
      }
      _ => {}
    }
  }

  fn levels(&self) -> Vec<Bit> {
    vec![Bit::Z, Bit::Z, Bit::Z, if self.dout { Bit::One } else { Bit::Zero }]
  }

  fn outputs(&self, values: &mut [f64]) {
    let width = self.across * TILE;
    for (index, chip) in self.chips.iter().enumerate() {
      let top = index / self.across * TILE;
      let left = index % self.across * TILE;
      for row in 0..TILE {
        for col in 0..TILE {
          if let Some(value) = values.get_mut((top + row) * width + left + col) {
            *value = chip.glow(row, col);
          }
        }
      }
    }
  }

  fn input_only(&self, pin: usize) -> bool {
    pin < 3
  }

  fn configure(&mut self, param: Param) {
    let (down, across) = size(param);
    if down * across != self.chips.len() || across != self.across {
      self.across = across;
      self.chips = vec![Chip::default(); down * across];
    }
  }
}
