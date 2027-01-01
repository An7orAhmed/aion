use khdl::logic::Bit;

use super::{Native, Param};

const RS: usize = 0;
const RW: usize = 1;
const E: usize = 2;
const DATA: usize = 3;
const PINS: usize = 11;
const LINES: [usize; 3] = [1, 2, 4];
const COLUMNS: [usize; 2] = [16, 20];
const LINE: usize = 40;
const SECOND_LINE: usize = 0x40;
const BLANK: u8 = b' ';

pub fn size(param: Param) -> (usize, usize) {
  let pick = |name: &str, count: usize| (param(name).round().max(0.0) as usize).min(count - 1);
  (LINES[pick("lines", LINES.len())], COLUMNS[pick("cols", COLUMNS.len())])
}

pub struct Lcd {
  rows: usize,
  columns: usize,
  pins: [bool; PINS],
  ddram: [u8; 2 * LINE],
  address: usize,
  cgram_mode: bool,
  increment: bool,
  follow: bool,
  display: bool,
  two_lines: bool,
  four_bit: bool,
  high_nibble: Option<u8>,
  shift: usize,
}

impl Lcd {
  pub fn new() -> Lcd {
    Lcd {
      rows: 2,
      columns: 16,
      pins: [false; PINS],
      ddram: [BLANK; 2 * LINE],
      address: 0,
      cgram_mode: false,
      increment: true,
      follow: false,
      display: false,
      two_lines: false,
      four_bit: false,
      high_nibble: None,
      shift: 0,
    }
  }

  fn bus(&self) -> u8 {
    (0..8).fold(0, |value, bit| value | (self.pins[DATA + bit] as u8) << bit)
  }

  fn index(address: usize) -> usize {
    if address >= SECOND_LINE { LINE + (address - SECOND_LINE) % LINE } else { address % LINE }
  }

  fn step_address(&mut self, forward: bool) {
    if self.cgram_mode {
      self.address = if forward { (self.address + 1) & 63 } else { (self.address + 63) & 63 };
      return;
    }
    let line = if self.address >= SECOND_LINE { SECOND_LINE } else { 0 };
    let column = self.address - line;
    let column = if forward { (column + 1) % LINE } else { (column + LINE - 1) % LINE };
    let wrapped = (forward && column == 0) || (!forward && column == LINE - 1);
    let line = if wrapped && self.two_lines { SECOND_LINE - line } else { line };
    self.address = line + column;
  }

  fn shift_display(&mut self, right: bool) {
    self.shift = if right { (self.shift + LINE - 1) % LINE } else { (self.shift + 1) % LINE };
  }

  fn command(&mut self, value: u8) {
    if value & 0x80 != 0 {
      self.cgram_mode = false;
      self.address = (value & 0x7F) as usize;
    } else if value & 0x40 != 0 {
      self.cgram_mode = true;
      self.address = (value & 0x3F) as usize;
    } else if value & 0x20 != 0 {
      self.four_bit = value & 0x10 == 0;
      self.two_lines = value & 0x08 != 0;
    } else if value & 0x10 != 0 {
      if value & 0x08 != 0 {
        self.shift_display(value & 0x04 != 0);
      } else {
        self.step_address(value & 0x04 != 0);
      }
    } else if value & 0x08 != 0 {
      self.display = value & 0x04 != 0;
    } else if value & 0x04 != 0 {
      self.increment = value & 0x02 != 0;
      self.follow = value & 0x01 != 0;
    } else if value & 0x02 != 0 {
      self.cgram_mode = false;
      self.address = 0;
      self.shift = 0;
    } else if value & 0x01 != 0 {
      self.ddram = [BLANK; 2 * LINE];
      self.cgram_mode = false;
      self.address = 0;
      self.shift = 0;
      self.increment = true;
    }
  }

  fn data(&mut self, value: u8) {
    if !self.cgram_mode {
      self.ddram[Lcd::index(self.address)] = value;
      if self.follow {
        self.shift_display(!self.increment);
      }
    }
    self.step_address(self.increment);
  }

  fn latch(&mut self) {
    if self.pins[RW] {
      return;
    }
    let bus = self.bus();
    let value = if self.four_bit {
      let nibble = bus >> 4;
      match self.high_nibble.take() {
        Some(high) => (high << 4) | nibble,
        None => {
          self.high_nibble = Some(nibble);
          return;
        }
      }
    } else {
      bus
    };
    if self.pins[RS] { self.data(value) } else { self.command(value) }
    if !self.four_bit {
      self.high_nibble = None;
    }
  }
}

impl Native for Lcd {
  fn set_input(&mut self, pin: usize, bit: Bit, _time: f64) {
    let Some(slot) = self.pins.get_mut(pin) else { return };
    let high = bit == Bit::One;
    let falling = pin == E && *slot && !high;
    *slot = high;
    if falling {
      self.latch();
    }
  }

  fn levels(&self) -> Vec<Bit> {
    vec![Bit::Z; PINS]
  }

  fn configure(&mut self, param: Param) {
    (self.rows, self.columns) = size(param);
  }

  fn outputs(&self, values: &mut [f64]) {
    for row in 0..self.rows {
      let line = row % 2;
      let start = (row / 2) * self.columns;
      for column in 0..self.columns {
        let Some(slot) = values.get_mut(row * self.columns + column) else { return };
        let visible = self.display && (line == 0 || self.two_lines);
        let code = self.ddram[line * LINE + (start + column + self.shift) % LINE];
        *slot = if visible { code as f64 } else { BLANK as f64 };
      }
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn text(lcd: &Lcd) -> Vec<String> {
    let mut values = vec![0.0; lcd.rows * lcd.columns];
    lcd.outputs(&mut values);
    values.chunks(lcd.columns).map(|row| row.iter().map(|&code| code as u8 as char).collect()).collect()
  }

  #[test]
  fn four_line_rows_follow_hd44780_addresses() {
    let mut lcd = Lcd::new();
    lcd.configure(&|name| if name == "lines" { 2.0 } else { 1.0 });
    lcd.command(0x38);
    lcd.command(0x0C);
    for (address, line) in [(0x00, b"top"), (0x40, b"two"), (0x14, b"thr"), (0x54, b"bot")] {
      lcd.command(0x80 | address);
      line.iter().for_each(|&byte| lcd.data(byte));
    }
    let rows = text(&lcd);
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0].len(), 20);
    for (row, expected) in rows.iter().zip(["top", "two", "thr", "bot"]) {
      assert!(row.starts_with(expected), "{row:?}");
    }
  }
}
