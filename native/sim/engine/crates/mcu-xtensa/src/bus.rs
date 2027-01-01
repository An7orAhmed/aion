use std::rc::Rc;

use crate::{Esp, Family};

const PAGE: usize = 4096;

#[derive(Clone)]
pub(crate) struct Ram {
  pages: Vec<Rc<[u8; PAGE]>>,
}

impl Ram {
  pub fn new(size: usize) -> Ram {
    let zero = Rc::new([0u8; PAGE]);
    Ram { pages: vec![zero; size.div_ceil(PAGE)] }
  }

  pub fn len(&self) -> usize {
    self.pages.len() * PAGE
  }

  fn page(&self, offset: usize) -> (&[u8], usize) {
    (&self.pages[offset / PAGE][..], offset % PAGE)
  }

  fn write(&mut self, offset: usize, byte: u8) {
    if let Some(page) = self.pages.get_mut(offset / PAGE) {
      Rc::make_mut(page)[offset % PAGE] = byte;
    }
  }
}

const ESP32_MUX: [(u32, u8); 26] = [
  (0x44, 0), (0x88, 1), (0x40, 2), (0x84, 3), (0x48, 4), (0x6C, 5), (0x34, 12), (0x38, 13), (0x30, 14), (0x3C, 15), (0x4C, 16), (0x50, 17), (0x70, 18),
  (0x74, 19), (0x7C, 21), (0x80, 22), (0x8C, 23), (0x24, 25), (0x28, 26), (0x2C, 27), (0x1C, 32), (0x20, 33), (0x14, 34), (0x18, 35), (0x04, 36), (0x10, 39),
];
const ESP8266_MUX: [(u32, u8); 10] = [(0x34, 0), (0x18, 1), (0x38, 2), (0x14, 3), (0x3C, 4), (0x40, 5), (0x04, 12), (0x08, 13), (0x0C, 14), (0x10, 15)];
const ESP32_PULL_UP: u32 = 1 << 8;
const ESP8266_PULL_UP: u32 = 1 << 7;
const OPEN_DRAIN: u32 = 1 << 2;
const UART_FIFO: u32 = 0x00;
const UART_CLKDIV: u32 = 0x14;
const UART_STATUS: u32 = 0x1C;
const RTC_GPIO_OUT: u32 = 0x6000_0768;
const RTC_GPIO_ENABLE: u32 = 0x6000_0774;
const RTC_GPIO_IN: u32 = 0x6000_078C;

fn set_bits(target: &mut u64, mask: u64, value: u64) {
  *target = (*target & !mask) | (value & mask);
}

impl Esp {
  fn memory(&self, address: u32) -> Option<(&[u8], usize)> {
    let layout = self.layout();
    if address >= layout.irom {
      let offset = (address - layout.irom) as usize;
      if offset < self.program.irom.len() {
        return Some((&self.program.irom, offset));
      }
    }
    let offset = address.wrapping_sub(layout.dram.0) as usize;
    if offset < self.dram.len() {
      return Some(self.dram.page(offset));
    }
    let offset = address.wrapping_sub(layout.iram.0) as usize;
    if offset < self.iram.len() {
      return Some(self.iram.page(offset));
    }
    let offset = address.wrapping_sub(layout.drom) as usize;
    if offset < self.program.drom.len() {
      return Some((&self.program.drom, offset));
    }
    None
  }

  pub(crate) fn fetch(&self, pc: u32) -> u32 {
    match self.memory(pc) {
      Some((bytes, offset)) if offset + 3 <= bytes.len() => bytes[offset] as u32 | (bytes[offset + 1] as u32) << 8 | (bytes[offset + 2] as u32) << 16,
      _ => (0..3).fold(0, |word, index| word | (self.memory(pc + index).map_or(0, |(bytes, offset)| bytes[offset]) as u32) << (8 * index)),
    }
  }

  pub(crate) fn load(&mut self, address: u32, size: u32) -> u32 {
    let address = address & !(size - 1);
    if let Some((bytes, offset)) = self.memory(address) {
      return (0..size as usize).fold(0, |value, index| value | (*bytes.get(offset + index).unwrap_or(&0) as u32) << (8 * index));
    }
    let layout = self.layout();
    if address >= layout.io.0 && address < layout.io.1 {
      let word = self.io_read(address & !3);
      let shift = 8 * (address & 3);
      let mask = if size == 4 { u32::MAX } else { (1 << (8 * size)) - 1 };
      return (word >> shift) & mask;
    }
    0
  }

  pub(crate) fn store(&mut self, address: u32, size: u32, value: u32) {
    let address = address & !(size - 1);
    let layout = self.layout();
    let dram = address.wrapping_sub(layout.dram.0) as usize;
    let iram = address.wrapping_sub(layout.iram.0) as usize;
    let target = if dram < self.dram.len() {
      Some((&mut self.dram, dram))
    } else if iram < self.iram.len() {
      Some((&mut self.iram, iram))
    } else {
      None
    };
    if let Some((ram, offset)) = target {
      for index in 0..size as usize {
        ram.write(offset + index, (value >> (8 * index)) as u8);
      }
      return;
    }
    if address >= layout.io.0 && address < layout.io.1 {
      let shift = 8 * (address & 3);
      let word = if size == 4 {
        value
      } else {
        let mask = ((1u32 << (8 * size)) - 1) << shift;
        (self.io_read(address & !3) & !mask) | ((value << shift) & mask)
      };
      self.io_write(address & !3, word);
    }
  }

  fn io_read(&mut self, address: u32) -> u32 {
    let layout = self.layout();
    if address >= layout.uart && address < layout.uart + 0x100 {
      return match address - layout.uart {
        UART_FIFO => self.rx.pop_front().unwrap_or(0) as u32,
        UART_STATUS => self.rx.len().min(255) as u32,
        UART_CLKDIV => self.divider,
        _ => self.regs.get(&address).copied().unwrap_or(0),
      };
    }
    if address >= layout.gpio && address < layout.gpio + 0x100 {
      let offset = address - layout.gpio;
      let gpio = &self.gpio;
      let value = match (self.family, offset) {
        (Family::Esp32, 0x04) => Some(gpio.out as u32),
        (Family::Esp32, 0x10) => Some((gpio.out >> 32) as u32),
        (Family::Esp32, 0x20) => Some(gpio.enable as u32),
        (Family::Esp32, 0x2C) => Some((gpio.enable >> 32) as u32),
        (Family::Esp32, 0x3C) => Some(self.inputs() as u32),
        (Family::Esp32, 0x40) => Some((self.inputs() >> 32) as u32),
        (Family::Esp8266, 0x00) => Some(gpio.out as u32 & 0xFFFF),
        (Family::Esp8266, 0x0C) => Some(gpio.enable as u32 & 0xFFFF),
        (Family::Esp8266, 0x18) => Some(self.inputs() as u32 & 0xFFFF),
        _ => None,
      };
      if let Some(value) = value {
        return value;
      }
    }
    if self.family == Family::Esp8266 {
      match address {
        RTC_GPIO_OUT => return self.gpio.rtc_out as u32,
        RTC_GPIO_ENABLE => return self.gpio.rtc_enable as u32,
        RTC_GPIO_IN => return self.input_level(16) as u32,
        _ => {}
      }
    }
    self.regs.get(&address).copied().unwrap_or(0)
  }

  fn io_write(&mut self, address: u32, value: u32) {
    self.regs.insert(address, value);
    let layout = self.layout();
    if address >= layout.uart && address < layout.uart + 0x100 {
      match address - layout.uart {
        UART_FIFO => self.serial_out.push(value as u8),
        UART_CLKDIV => self.divider = value & 0xF_FFFF,
        _ => {}
      }
      return;
    }
    if address >= layout.gpio && address < layout.gpio + 0x100 {
      self.gpio_write(address - layout.gpio, value as u64);
      self.pins_changed();
      return;
    }
    if address >= layout.io_mux && address < layout.io_mux + 0x100 {
      let offset = address - layout.io_mux;
      let (table, pull): (&[(u32, u8)], u32) = match self.family {
        Family::Esp32 => (&ESP32_MUX, ESP32_PULL_UP),
        Family::Esp8266 => (&ESP8266_MUX, ESP8266_PULL_UP),
      };
      if let Some(&(_, gpio)) = table.iter().find(|(at, _)| *at == offset) {
        set_bits(&mut self.gpio.pull, 1 << gpio, if value & pull != 0 { u64::MAX } else { 0 });
        self.pins_changed();
      }
      return;
    }
    if self.family == Family::Esp8266 && (address == RTC_GPIO_OUT || address == RTC_GPIO_ENABLE) {
      if address == RTC_GPIO_OUT { self.gpio.rtc_out = value & 1 != 0 } else { self.gpio.rtc_enable = value & 1 != 0 }
      self.pins_changed();
    }
  }

  fn gpio_write(&mut self, offset: u32, value: u64) {
    let gpio = &mut self.gpio;
    let low = 0xFFFF_FFFFu64;
    let high = 0xFF_0000_0000u64;
    match self.family {
      Family::Esp32 => match offset {
        0x04 => set_bits(&mut gpio.out, low, value),
        0x08 => gpio.out |= value,
        0x0C => gpio.out &= !value,
        0x10 => set_bits(&mut gpio.out, high, value << 32),
        0x14 => gpio.out |= (value << 32) & high,
        0x18 => gpio.out &= !((value << 32) & high),
        0x20 => set_bits(&mut gpio.enable, low, value),
        0x24 => gpio.enable |= value,
        0x28 => gpio.enable &= !value,
        0x2C => set_bits(&mut gpio.enable, high, value << 32),
        0x30 => gpio.enable |= (value << 32) & high,
        0x34 => gpio.enable &= !((value << 32) & high),
        0x88..=0x11C => {
          let pin = (offset - 0x88) / 4;
          set_bits(&mut gpio.open, 1 << pin, if value & OPEN_DRAIN as u64 != 0 { u64::MAX } else { 0 });
        }
        _ => {}
      },
      Family::Esp8266 => match offset {
        0x00 => set_bits(&mut gpio.out, 0xFFFF, value),
        0x04 => gpio.out |= value & 0xFFFF,
        0x08 => gpio.out &= !(value & 0xFFFF),
        0x0C => set_bits(&mut gpio.enable, 0xFFFF, value),
        0x10 => gpio.enable |= value & 0xFFFF,
        0x14 => gpio.enable &= !(value & 0xFFFF),
        0x28..=0x64 => {
          let pin = (offset - 0x28) / 4;
          set_bits(&mut gpio.open, 1 << pin, if value & OPEN_DRAIN as u64 != 0 { u64::MAX } else { 0 });
        }
        _ => {}
      },
    }
  }
}
