use std::collections::VecDeque;
use std::rc::Rc;

use mcu_core::{Core, Drive, pack_drives, parse_segments, period};

const MEMORY: usize = 0x1000;
const EEPROM_WORDS: usize = 512;
const EEPROM_BASE: u32 = 0x7F_FC00;
const CONFIG_BASE: u32 = 0xF8_0000;
const SLEEP_CHUNK: u64 = 4096;
const FRC: f64 = 7.3728e6;
const REFERENCE: f64 = 5.0;

const TBLPAG: u16 = 0x32;
const PSVPAG: u16 = 0x34;
const RCOUNT: u16 = 0x36;
const DCOUNT: u16 = 0x38;
const SR: u16 = 0x42;
const CORCON: u16 = 0x44;
const DISICNT: u16 = 0x52;
const INTCON1: u16 = 0x80;
const INTCON2: u16 = 0x82;
const IFS0: u16 = 0x84;
const IEC0: u16 = 0x8C;
const IPC0: u16 = 0x94;
const IPC_COUNT: u16 = 12;
const CNEN1: u16 = 0xC0;
const CNPU1: u16 = 0xC4;
const TMR: [u16; 5] = [0x100, 0x106, 0x10A, 0x114, 0x118];
const PR: [u16; 5] = [0x102, 0x10C, 0x10E, 0x11A, 0x11C];
const TCON: [u16; 5] = [0x104, 0x110, 0x112, 0x11E, 0x120];
const TIMER_IRQ: [usize; 5] = [3, 6, 7, 21, 22];
const TMR3HLD: u16 = 0x108;
const TMR5HLD: u16 = 0x116;
const PRESCALE: [u32; 4] = [1, 8, 64, 256];
const OC_BASE: u16 = 0x180;
const OC_IRQ: [usize; 4] = [2, 5, 19, 20];
const UART_BASE: [u16; 2] = [0x20C, 0x216];
const RX_IRQ: [usize; 2] = [9, 24];
const TX_IRQ: [usize; 2] = [10, 25];
const ADCBUF0: u16 = 0x280;
const ADCON1: u16 = 0x2A0;
const ADCON2: u16 = 0x2A2;
const ADCON3: u16 = 0x2A4;
const ADCHS: u16 = 0x2A6;
const ADPCFG: u16 = 0x2A8;
const ADCSSL: u16 = 0x2AA;
const ADC_IRQ: usize = 11;
const NVM_IRQ: usize = 12;
const PTCON: u16 = 0x1C0;
const PTMR: u16 = 0x1C2;
const PTPER: u16 = 0x1C4;
const PWMCON1: u16 = 0x1C8;
const DTCON1: u16 = 0x1CC;
const OVDCON: u16 = 0x1D4;
const PDC1: u16 = 0x1D6;
const PWM_IRQ: usize = 39;
const PWM_PRESCALE: [u32; 4] = [1, 4, 16, 64];
const NVMCON: u16 = 0x760;
const NVMADR: u16 = 0x762;
const NVMADRU: u16 = 0x764;
const CN_IRQ: usize = 15;
const PORT_BASE: u16 = 0x2C0;
const PINS_4013: [(usize, u16); 30] = [
  (0, 11),
  (1, 0),
  (1, 1),
  (1, 2),
  (1, 3),
  (1, 4),
  (1, 5),
  (1, 6),
  (1, 7),
  (1, 8),
  (1, 9),
  (1, 10),
  (1, 11),
  (1, 12),
  (2, 13),
  (2, 14),
  (2, 15),
  (3, 0),
  (3, 1),
  (3, 2),
  (3, 3),
  (3, 8),
  (3, 9),
  (5, 0),
  (5, 1),
  (5, 2),
  (5, 3),
  (5, 4),
  (5, 5),
  (5, 6),
];

const PINS_2010: [(usize, u16); 20] = [
  (1, 0),
  (1, 1),
  (1, 2),
  (1, 3),
  (1, 4),
  (1, 5),
  (2, 13),
  (2, 14),
  (2, 15),
  (3, 0),
  (3, 1),
  (4, 0),
  (4, 1),
  (4, 2),
  (4, 3),
  (4, 4),
  (4, 5),
  (4, 8),
  (5, 2),
  (5, 3),
];

const CN_2010: [(u16, usize, u16); 8] = [(0, 2, 14), (1, 2, 13), (2, 1, 0), (3, 1, 1), (4, 1, 2), (5, 1, 3), (6, 1, 4), (7, 1, 5)];
const CN_4013: [(u16, usize, u16); 10] =
  [(0, 2, 14), (1, 2, 13), (2, 1, 0), (3, 1, 1), (4, 1, 2), (5, 1, 3), (6, 1, 4), (7, 1, 5), (17, 5, 4), (18, 5, 5)];

struct Layout {
  pins: &'static [(usize, u16)],
  port_masks: [u16; 6],
  int_pins: [(usize, u16, usize); 3],
  cn_pins: &'static [(u16, usize, u16)],
  analog_pins: &'static [usize],
  adc_bits: u32,
  flash_words: usize,
  flash_label: &'static str,
  fpr_mask: u32,
}

const LAYOUT_4013: Layout = Layout {
  pins: &PINS_4013,
  port_masks: [0x0800, 0x1FFF, 0xE000, 0x030F, 0, 0x007F],
  int_pins: [(0, 11, 0), (3, 8, 16), (3, 9, 23)],
  cn_pins: &CN_4013,
  analog_pins: &[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
  adc_bits: 12,
  flash_words: 0x4000,
  flash_label: "48 KB",
  fpr_mask: 0x1F,
};

const LAYOUT_2010: Layout = Layout {
  pins: &PINS_2010,
  port_masks: [0, 0x003F, 0xE000, 0x0003, 0x013F, 0x000C],
  int_pins: [(4, 8, 0), (3, 0, 16), (3, 1, 23)],
  cn_pins: &CN_2010,
  analog_pins: &[0, 1, 2, 3, 4, 5],
  adc_bits: 10,
  flash_words: 0x1000,
  flash_label: "12 KB",
  fpr_mask: 0x0F,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DspicChip {
  Dspic30f4013,
  Dspic30f2010,
}

impl DspicChip {
  fn layout(self) -> &'static Layout {
    match self {
      DspicChip::Dspic30f4013 => &LAYOUT_4013,
      DspicChip::Dspic30f2010 => &LAYOUT_2010,
    }
  }

  pub fn pin_count(self) -> usize {
    self.layout().pins.len()
  }
}

const CARRY: u16 = 0;
const ZERO: u16 = 1;
const OVERFLOW: u16 = 2;
const NEGATIVE: u16 = 3;
const DIGIT: u16 = 8;

pub struct DspicProgram {
  flash: Vec<u32>,
  eeprom: Vec<u16>,
  config: [u32; 8],
}

impl DspicProgram {
  pub fn from_hex(text: &str, chip: DspicChip) -> Result<DspicProgram, String> {
    let layout = chip.layout();
    let mut program = DspicProgram::blank();
    for segment in parse_segments(text)? {
      for (offset, byte) in segment.bytes.iter().enumerate() {
        let address = segment.address + offset as u32;
        let lane = address % 4;
        if lane == 3 {
          continue;
        }
        let shift = 8 * lane;
        let index = address / 4;
        let location = index * 2;
        let merge = |value: u32| (value & !(0xFF << shift)) | (*byte as u32) << shift;
        if (index as usize) < layout.flash_words {
          program.flash[index as usize] = merge(program.flash[index as usize]);
        } else if (EEPROM_BASE..EEPROM_BASE + 2 * EEPROM_WORDS as u32).contains(&location) {
          if lane < 2 {
            let slot = ((location - EEPROM_BASE) / 2) as usize;
            program.eeprom[slot] = merge(program.eeprom[slot] as u32) as u16;
          }
        } else if (CONFIG_BASE..CONFIG_BASE + 16).contains(&location) {
          let slot = ((location - CONFIG_BASE) / 2) as usize;
          program.config[slot] = merge(program.config[slot]);
        } else if location < CONFIG_BASE {
          return Err(format!("Program does not fit in {}", layout.flash_label));
        }
      }
    }
    Ok(program)
  }

  pub fn from_words(words: &[u32]) -> DspicProgram {
    let mut program = DspicProgram::blank();
    program.flash[..words.len()].copy_from_slice(words);
    program
  }

  fn blank() -> DspicProgram {
    DspicProgram { flash: vec![0xFF_FFFF; LAYOUT_4013.flash_words], eeprom: vec![0xFFFF; EEPROM_WORDS], config: [0xFF_FFFF; 8] }
  }

  fn word(&self, address: u32) -> u32 {
    let address = address & !1;
    if (EEPROM_BASE..CONFIG_BASE).contains(&address) {
      return self.eeprom.get(((address - EEPROM_BASE) / 2) as usize).copied().unwrap_or(0xFFFF) as u32;
    }
    if address >= CONFIG_BASE {
      return self.config.get(((address - CONFIG_BASE) / 2) as usize).copied().unwrap_or(0xFF_FFFF);
    }
    self.flash.get((address / 2) as usize).copied().unwrap_or(0xFF_FFFF)
  }

  fn oscillator(&self, crystal: f64, fpr_mask: u32) -> f64 {
    let config = self.config[0];
    let source = (config >> 8) & 3;
    let mode = config & fpr_mask;
    match source {
      0 => 512e3,
      1 => FRC,
      2 => 32768.0,
      _ => match mode {
        0x01 => FRC * 4.0,
        0x0A => FRC * 8.0,
        0x03 => FRC * 16.0,
        0x05 | 0x0D => crystal * 4.0,
        0x06 | 0x0E => crystal * 8.0,
        0x07 | 0x0F => crystal * 16.0,
        0x11 => crystal / 2.0 * 4.0,
        0x12 => crystal / 2.0 * 8.0,
        0x13 => crystal / 2.0 * 16.0,
        0x15 => crystal / 3.0 * 4.0,
        0x16 => crystal / 3.0 * 8.0,
        0x17 => crystal / 3.0 * 16.0,
        _ => crystal,
      },
    }
  }
}

#[derive(Clone, Default)]
struct Uart {
  shifting: Option<(u8, u64)>,
  holding: VecDeque<u8>,
  fifo: VecDeque<u8>,
  incoming: VecDeque<u8>,
  next_receive: Option<u64>,
}

#[derive(Clone, Copy)]
struct DoLoop {
  start: u32,
  end: u32,
  count: u32,
}

#[derive(Clone, Copy)]
enum Place {
  Register(u32),
  Memory(u16),
}

#[derive(Clone)]
pub struct Dspic {
  layout: &'static Layout,
  program: Rc<DspicProgram>,
  crystal: f64,
  mem: Vec<u8>,
  pc: u32,
  cycles: u64,
  tcy: u64,
  fcy: f64,
  repeating: bool,
  do_loop: Option<DoLoop>,
  do_outer: Option<DoLoop>,
  disi: u32,
  sleeping: bool,
  shadow: [u16; 5],
  known: [u16; 6],
  level: [u16; 6],
  analog: Vec<f64>,
  prescale: [u32; 5],
  oc_out: [bool; 4],
  adc_done: Option<u64>,
  adc_slot: u16,
  adc_scan: u16,
  adc_sequence: u16,
  pwm_phase: u32,
  pwm_prescale: u32,
  pwm_postscale: u16,
  pwm_duty: [bool; 3],
  pwm_edge: [u64; 3],
  pwm_out: u8,
  eeprom: Vec<u16>,
  nvm_latch: [Option<u16>; 16],
  uarts: [Uart; 2],
  serial_out: Vec<u8>,
  drives: u128,
  drives_dirty: bool,
}

fn signed(value: u32, bits: u32) -> i32 {
  ((value << (32 - bits)) as i32) >> (32 - bits)
}

fn relative(address: u32, offset: i32) -> u32 {
  (address as i32 + 2 + 2 * offset) as u32 & 0x7F_FFFE
}

fn mask(byte: bool) -> u16 {
  if byte { 0xFF } else { 0xFFFF }
}

fn size(byte: bool) -> u16 {
  if byte { 1 } else { 2 }
}

fn width(op: u32) -> u32 {
  if matches!(op >> 16, 0x02 | 0x04 | 0x08) { 4 } else { 2 }
}

impl Dspic {
  pub fn new(program: Rc<DspicProgram>, crystal: f64) -> Dspic {
    Dspic::with_chip(DspicChip::Dspic30f4013, program, crystal)
  }

  pub fn with_chip(chip: DspicChip, program: Rc<DspicProgram>, crystal: f64) -> Dspic {
    let crystal = if crystal > 0.0 { crystal } else { FRC };
    let mut mcu = Dspic::blank(chip.layout(), program, crystal);
    mcu.drives = mcu.pack();
    mcu.drives_dirty = true;
    mcu
  }

  fn blank(layout: &'static Layout, program: Rc<DspicProgram>, crystal: f64) -> Dspic {
    let fcy = program.oscillator(crystal, layout.fpr_mask) / 4.0;
    let mut mcu = Dspic {
      layout,
      program: program.clone(),
      crystal,
      mem: vec![0; MEMORY],
      pc: 0,
      cycles: 0,
      tcy: period(fcy),
      fcy,
      repeating: false,
      do_loop: None,
      do_outer: None,
      disi: 0,
      sleeping: false,
      shadow: [0; 5],
      known: [0; 6],
      level: [0; 6],
      analog: vec![0.0; layout.pins.len()],
      prescale: [0; 5],
      oc_out: [false; 4],
      adc_done: None,
      adc_slot: 0,
      adc_scan: 0,
      adc_sequence: 0,
      pwm_phase: 0,
      pwm_prescale: 0,
      pwm_postscale: 0,
      pwm_duty: [false; 3],
      pwm_edge: [0; 3],
      pwm_out: 0,
      eeprom: program.eeprom.clone(),
      nvm_latch: [None; 16],
      uarts: Default::default(),
      serial_out: Vec::new(),
      drives: 0,
      drives_dirty: false,
    };
    mcu.set_w(15, 0x0800);
    mcu.set_raw(CORCON, 0x0020);
    for index in 0..IPC_COUNT {
      mcu.set_raw(IPC0 + 2 * index, 0x4444);
    }
    for period in PR {
      mcu.set_raw(period, 0xFFFF);
    }
    for base in UART_BASE {
      mcu.set_raw(base + 2, 0x0110);
    }
    for (slot, port_mask) in layout.port_masks.iter().enumerate() {
      mcu.set_raw(PORT_BASE + 6 * slot as u16, *port_mask);
    }
    mcu.set_raw(PTPER, 0x7FFF);
    mcu.set_raw(OVDCON, 0xFF00);
    if mcu.program.config[2] & 0x80 == 0 {
      mcu.set_raw(PWMCON1, 0x00FF);
    }
    mcu
  }

  fn reset(&mut self) {
    let mut fresh = Dspic::blank(self.layout, self.program.clone(), self.crystal);
    fresh.cycles = self.cycles;
    fresh.known = self.known;
    fresh.level = self.level;
    fresh.analog = std::mem::take(&mut self.analog);
    fresh.serial_out = std::mem::take(&mut self.serial_out);
    fresh.eeprom = std::mem::take(&mut self.eeprom);
    fresh.drives = self.drives;
    fresh.drives_dirty = true;
    *self = fresh;
  }

  pub fn register(&self, index: u32) -> u16 {
    self.w(index)
  }

  pub fn clock(&self) -> f64 {
    self.fcy
  }

  fn time(&self) -> u64 {
    self.cycles * self.tcy
  }

  fn raw(&self, address: u16) -> u16 {
    let index = address as usize & !1;
    u16::from_le_bytes([self.mem[index], self.mem[index + 1]])
  }

  fn set_raw(&mut self, address: u16, value: u16) {
    let index = address as usize & !1;
    self.mem[index..index + 2].copy_from_slice(&value.to_le_bytes());
  }

  fn w(&self, index: u32) -> u16 {
    self.raw((index * 2) as u16)
  }

  fn set_w(&mut self, index: u32, value: u16) {
    self.set_raw((index * 2) as u16, value);
  }

  fn write_register(&mut self, index: u32, value: u16, byte: bool) {
    let value = if byte { (self.w(index) & 0xFF00) | (value & 0xFF) } else { value };
    self.set_w(index, value);
  }

  fn flag(&self, bit: u16) -> bool {
    self.raw(SR) & (1 << bit) != 0
  }

  fn put_flag(&mut self, bit: u16, on: bool) {
    let sr = self.raw(SR);
    self.set_raw(SR, if on { sr | 1 << bit } else { sr & !(1 << bit) });
  }

  fn arith(&mut self, a: u16, b: u16, carry: bool, byte: bool, sticky: bool) -> u16 {
    let width = mask(byte) as u32;
    let sign = if byte { 0x80 } else { 0x8000 };
    let half = if byte { 0x10 } else { 0x100 };
    let (a, b) = (a as u32 & width, b as u32 & width);
    let sum = a + b + carry as u32;
    let result = sum & width;
    self.put_flag(CARRY, sum > width);
    self.put_flag(DIGIT, (a & (half - 1)) + (b & (half - 1)) + carry as u32 >= half);
    self.put_flag(OVERFLOW, (a ^ result) & (b ^ result) & sign != 0);
    self.put_flag(NEGATIVE, result & sign != 0);
    let zero = result == 0 && (!sticky || self.flag(ZERO));
    self.put_flag(ZERO, zero);
    result as u16
  }

  fn subtract(&mut self, a: u16, b: u16, carry: bool, byte: bool, sticky: bool) -> u16 {
    self.arith(a, !b, carry, byte, sticky)
  }

  fn logic(&mut self, value: u16, byte: bool) -> u16 {
    let value = value & mask(byte);
    let sign = if byte { 0x80 } else { 0x8000 };
    self.put_flag(NEGATIVE, value & sign != 0);
    self.put_flag(ZERO, value == 0);
    value
  }

  fn port_slot(address: u16) -> Option<(usize, u16)> {
    if !(PORT_BASE..PORT_BASE + 36).contains(&address) {
      return None;
    }
    let offset = address - PORT_BASE;
    Some(((offset / 6) as usize, offset % 6))
  }

  fn cn_index(&self, slot: usize, bit: u16) -> Option<u16> {
    self.layout.cn_pins.iter().find(|(_, port, pin)| *port == slot && *pin == bit).map(|(index, _, _)| *index)
  }

  fn cn_bit(&self, base: u16, index: u16) -> bool {
    self.raw(base + 2 * (index / 16)) & (1 << (index % 16)) != 0
  }

  fn pull_up(&self, slot: usize, bit: u16) -> bool {
    self.cn_index(slot, bit).is_some_and(|index| self.cn_bit(CNPU1, index))
  }

  fn input_level(&self, slot: usize, bit: u16) -> bool {
    let bit_mask = 1 << bit;
    if self.known[slot] & bit_mask != 0 { self.level[slot] & bit_mask != 0 } else { self.pull_up(slot, bit) }
  }

  fn port_value(&self, slot: usize) -> u16 {
    let port_mask = self.layout.port_masks[slot];
    let tris = self.raw(PORT_BASE + 6 * slot as u16);
    let lat = self.raw(PORT_BASE + 6 * slot as u16 + 4);
    let mut value = 0;
    for bit in 0..16 {
      let bit_mask = 1 << bit;
      if port_mask & bit_mask == 0 {
        continue;
      }
      let high = if tris & bit_mask == 0 { lat & bit_mask != 0 } else { self.input_level(slot, bit) };
      if high {
        value |= bit_mask;
      }
    }
    if slot == 1 {
      value &= self.raw(ADPCFG);
    }
    value
  }

  fn uart_tx_pin(&self, unit: usize) -> (usize, u16) {
    if unit == 1 {
      (5, 5)
    } else if self.raw(UART_BASE[0]) & 0x0400 != 0 {
      (2, 13)
    } else {
      (5, 3)
    }
  }

  fn peripheral_output(&self, slot: usize, bit: u16) -> Option<bool> {
    for (unit, base) in UART_BASE.iter().enumerate() {
      if self.raw(*base) & 0x8000 != 0 && self.uart_tx_pin(unit) == (slot, bit) {
        return Some(true);
      }
    }
    if slot == 3 && bit < 4 && self.raw(OC_BASE + 6 * bit + 4) & 7 != 0 {
      return Some(self.oc_out[bit as usize]);
    }
    if slot == 4 && bit < 6 && self.pwm_owns(bit) {
      return Some(self.pwm_level(bit));
    }
    None
  }

  fn pwm_owns(&self, bit: u16) -> bool {
    let enable = if bit % 2 == 1 { 4 + bit / 2 } else { bit / 2 };
    self.raw(PWMCON1) & (1 << enable) != 0
  }

  fn pwm_level(&self, bit: u16) -> bool {
    let overrides = self.raw(OVDCON);
    let active = if overrides & (0x100 << bit) != 0 { self.pwm_out & (1 << bit) != 0 } else { overrides & (1 << bit) != 0 };
    let polarity = if bit % 2 == 1 { 0x200 } else { 0x100 };
    active == (self.program.config[2] & polarity != 0)
  }

  fn dead_time(&self) -> u64 {
    let control = self.raw(DTCON1);
    (control & 0x3F) as u64 * (1 << ((control >> 6) & 3)) as u64
  }

  fn tick_mcpwm(&mut self, count: u32) {
    let control = self.raw(PTCON);
    if control & 0x8000 == 0 {
      if self.pwm_out != 0 {
        self.pwm_out = 0;
        self.drives_dirty = true;
      }
      return;
    }
    let rate = PWM_PRESCALE[((control >> 2) & 3) as usize];
    self.pwm_prescale += count;
    let steps = if rate == 1 { std::mem::take(&mut self.pwm_prescale) } else {
      let steps = self.pwm_prescale / rate;
      self.pwm_prescale %= rate;
      steps
    };
    let top = (self.raw(PTPER) & 0x7FFF) as u32;
    let centered = control & 0x02 != 0;
    let period = if centered { (2 * top).max(1) } else { top + 1 };
    let total = self.pwm_phase.min(period - 1) + steps;
    let wraps = total / period;
    self.pwm_phase = total % period;
    let (timer, down) = if centered && self.pwm_phase > top { (period - self.pwm_phase, true) } else { (self.pwm_phase, false) };
    self.set_raw(PTMR, timer as u16 | if down { 0x8000 } else { 0 });
    if wraps > 0 {
      let postscale = (control >> 4) & 0x0F;
      self.pwm_postscale += wraps as u16;
      if self.pwm_postscale > postscale {
        self.pwm_postscale = 0;
        self.raise(PWM_IRQ);
      }
    }
    let mode = self.raw(PWMCON1);
    let dead = self.dead_time();
    let mut out = 0u8;
    for unit in 0..3 {
      let duty = self.raw(PDC1 + 2 * unit as u16) as u32 > 2 * timer;
      if duty != self.pwm_duty[unit] {
        self.pwm_duty[unit] = duty;
        self.pwm_edge[unit] = self.cycles;
      }
      let (low, high) = if mode & (0x100 << unit) != 0 {
        (duty, duty)
      } else {
        let settled = self.cycles - self.pwm_edge[unit] >= dead;
        (!duty && settled, duty && settled)
      };
      out |= (low as u8) << (2 * unit) | (high as u8) << (2 * unit + 1);
    }
    if out != self.pwm_out {
      self.pwm_out = out;
      self.drives_dirty = true;
    }
  }

  fn eeprom_word(&self, location: u32) -> Option<u16> {
    (EEPROM_BASE..CONFIG_BASE).contains(&location).then(|| self.eeprom.get(((location - EEPROM_BASE) / 2) as usize).copied().unwrap_or(0xFFFF))
  }

  fn program_word(&self, location: u32) -> u32 {
    self.eeprom_word(location & !1).map_or_else(|| self.program.word(location), |word| word as u32)
  }

  fn write_nvmcon(&mut self, value: u16) {
    if value & 0xC000 != 0xC000 {
      self.set_raw(NVMCON, value & !0x8000);
      return;
    }
    let location = (self.raw(NVMADRU) as u32 & 0xFF) << 16 | self.raw(NVMADR) as u32 & !1;
    if (EEPROM_BASE..CONFIG_BASE).contains(&location) {
      let word = ((location - EEPROM_BASE) / 2) as usize;
      let row = word & !15;
      match value & 0x7F {
        0x44 => self.eeprom[word] = 0xFFFF,
        0x45 => self.eeprom[row..row + 16].fill(0xFFFF),
        0x04 => self.eeprom[word] = self.nvm_latch[word & 15].unwrap_or(0xFFFF),
        0x05 => {
          for (index, latch) in self.nvm_latch.iter().enumerate() {
            if let Some(data) = latch {
              self.eeprom[row + index] = *data;
            }
          }
        }
        _ => {}
      }
    }
    self.nvm_latch = [None; 16];
    self.set_raw(NVMCON, value & !0x8000);
    self.raise(NVM_IRQ);
  }

  fn pin_drive(&self, pin: usize) -> Drive {
    let (slot, bit) = self.layout.pins[pin];
    if let Some(high) = self.peripheral_output(slot, bit) {
      return if high { Drive::High } else { Drive::Low };
    }
    let bit_mask = 1 << bit;
    let base = PORT_BASE + 6 * slot as u16;
    if self.raw(base) & bit_mask == 0 {
      return if self.raw(base + 4) & bit_mask != 0 { Drive::High } else { Drive::Low };
    }
    if self.pull_up(slot, bit) { Drive::PullUp } else { Drive::Floating }
  }

  fn pack(&self) -> u128 {
    pack_drives(self.layout.pins.len(), |pin| self.pin_drive(pin))
  }

  fn external_input(&mut self, pin: usize, value: Option<bool>) {
    let Some(&(slot, bit)) = self.layout.pins.get(pin) else { return };
    let bit_mask = 1 << bit;
    let before = self.input_level(slot, bit);
    match value {
      Some(high) => {
        self.known[slot] |= bit_mask;
        if high {
          self.level[slot] |= bit_mask;
        } else {
          self.level[slot] &= !bit_mask;
        }
      }
      None => self.known[slot] &= !bit_mask,
    }
    let after = self.input_level(slot, bit);
    if before == after {
      return;
    }
    let input = self.raw(PORT_BASE + 6 * slot as u16) & bit_mask != 0;
    if input && self.cn_index(slot, bit).is_some_and(|index| self.cn_bit(CNEN1, index)) {
      self.raise(CN_IRQ);
    }
    let polarity = self.raw(INTCON2);
    for (line, (port, pin_bit, irq)) in self.layout.int_pins.iter().enumerate() {
      if *port == slot && *pin_bit == bit {
        let falling = polarity & (1 << line) != 0;
        if after != falling {
          self.raise(*irq);
        }
      }
    }
  }

  fn raise(&mut self, irq: usize) {
    let address = IFS0 + 2 * (irq / 16) as u16;
    self.set_raw(address, self.raw(address) | 1 << (irq % 16));
  }

  fn psv(&self, address: u16) -> u16 {
    if self.raw(CORCON) & 0x04 == 0 {
      return 0;
    }
    let location = (self.raw(PSVPAG) as u32) << 15 | (address & 0x7FFE) as u32;
    self.program_word(location) as u16
  }

  fn load(&mut self, address: u16, byte: bool) -> u16 {
    let word = self.load_word(address & !1);
    if byte { (word >> (8 * (address & 1))) & 0xFF } else { word }
  }

  fn load_word(&mut self, address: u16) -> u16 {
    if address >= 0x8000 {
      return self.psv(address);
    }
    if address as usize >= MEMORY {
      return 0;
    }
    if let Some((slot, 2)) = Dspic::port_slot(address) {
      return self.port_value(slot);
    }
    for (unit, base) in UART_BASE.iter().enumerate() {
      if address == base + 6 {
        let value = self.uarts[unit].fifo.pop_front().unwrap_or(0);
        self.refresh_uart(unit);
        return value as u16;
      }
    }
    if address == TMR[1] && self.raw(TCON[1]) & 0x08 != 0 {
      self.set_raw(TMR3HLD, self.raw(TMR[2]));
    }
    if address == TMR[3] && self.raw(TCON[3]) & 0x08 != 0 {
      self.set_raw(TMR5HLD, self.raw(TMR[4]));
    }
    self.raw(address)
  }

  fn store(&mut self, address: u16, value: u16, byte: bool) {
    let base = address & !1;
    let value = if byte {
      let current = match Dspic::port_slot(base) {
        Some((_, 2)) => self.raw(base + 2),
        _ if (base as usize) < MEMORY => self.raw(base),
        _ => 0,
      };
      if address & 1 == 1 { (current & 0x00FF) | (value & 0xFF) << 8 } else { (current & 0xFF00) | (value & 0xFF) }
    } else {
      value
    };
    self.store_word(base, value);
  }

  fn store_word(&mut self, address: u16, value: u16) {
    if address as usize >= MEMORY {
      return;
    }
    if let Some((slot, offset)) = Dspic::port_slot(address) {
      let target = if offset == 2 { address + 2 } else { address };
      self.set_raw(target, value & self.layout.port_masks[slot]);
      self.drives_dirty = true;
      return;
    }
    for unit in 0..2 {
      let base = UART_BASE[unit];
      if address == base {
        let was = self.raw(base) & 0x8000 != 0;
        self.set_raw(base, value);
        if value & 0x8000 == 0 {
          self.uarts[unit].shifting = None;
          self.uarts[unit].holding.clear();
          self.uarts[unit].fifo.clear();
        } else if !was {
          self.refresh_uart(unit);
        }
        self.drives_dirty = true;
        return;
      }
      if address == base + 2 {
        let old = self.raw(address);
        let next = (value & 0x8CE0) | (old & 0x031D) | (old & value & 0x02);
        self.set_raw(address, next);
        if next & 0x0400 != 0 && old & 0x0400 == 0 {
          self.raise(TX_IRQ[unit]);
        }
        self.refresh_uart(unit);
        return;
      }
      if address == base + 4 {
        self.set_raw(address, value);
        self.transmit(unit, value as u8);
        return;
      }
    }
    match address {
      ADCON1 => self.write_adcon1(value),
      NVMCON => self.write_nvmcon(value),
      PTMR => {
        self.set_raw(PTMR, value & 0x7FFF);
        self.pwm_phase = (value & 0x7FFF) as u32;
      }
      PTCON | PWMCON1 | OVDCON | DTCON1 => {
        self.set_raw(address, value);
        self.drives_dirty = true;
      }
      DISICNT => {
        self.disi = (value & 0x3FFF) as u32;
        self.set_raw(address, value & 0x3FFF);
      }
      _ => {
        self.set_raw(address, value);
        if (OC_BASE..OC_BASE + 24).contains(&address) && (address - OC_BASE) % 6 == 4 {
          let unit = ((address - OC_BASE) / 6) as usize;
          self.oc_out[unit] = value & 7 == 2;
          self.drives_dirty = true;
        }
        if (CNPU1..CNPU1 + 4).contains(&address) {
          self.drives_dirty = true;
        }
        if let Some(index) = TMR.iter().position(|timer| *timer == address) {
          self.prescale[index] = 0;
        }
      }
    }
  }

  fn console(&self) -> usize {
    if self.raw(UART_BASE[0]) & 0x8000 == 0 && self.raw(UART_BASE[1]) & 0x8000 != 0 { 1 } else { 0 }
  }

  fn char_ticks(&self, unit: usize) -> u64 {
    160 * (self.raw(UART_BASE[unit] + 8) as u64 + 1) * self.tcy
  }

  fn transmit(&mut self, unit: usize, byte: u8) {
    let base = UART_BASE[unit];
    if self.raw(base) & 0x8000 == 0 || self.raw(base + 2) & 0x0400 == 0 {
      return;
    }
    let done = self.time() + self.char_ticks(unit);
    let uart = &mut self.uarts[unit];
    if uart.shifting.is_none() {
      uart.shifting = Some((byte, done));
      self.raise(TX_IRQ[unit]);
    } else if uart.holding.len() < 4 {
      uart.holding.push_back(byte);
    }
    self.refresh_uart(unit);
  }

  fn refresh_uart(&mut self, unit: usize) {
    let address = UART_BASE[unit] + 2;
    let uart = &self.uarts[unit];
    let mut status = self.raw(address) & !0x0311;
    if uart.holding.len() >= 4 {
      status |= 0x0200;
    }
    if uart.shifting.is_none() && uart.holding.is_empty() {
      status |= 0x0100;
    }
    if uart.incoming.is_empty() {
      status |= 0x0010;
    }
    if !uart.fifo.is_empty() {
      status |= 0x0001;
    }
    self.set_raw(address, status);
  }

  fn write_adcon1(&mut self, value: u16) {
    let old = self.raw(ADCON1);
    if value & 0x8000 == 0 {
      self.set_raw(ADCON1, value);
      self.adc_done = None;
      return;
    }
    let mut value = value;
    if value & 0x04 != 0 && self.adc_done.is_none() {
      value |= 0x02;
    }
    self.set_raw(ADCON1, value);
    let source = (value >> 5) & 7;
    let sampling = value & 0x02 != 0;
    if self.adc_done.is_some() {
      return;
    }
    if source == 7 && sampling {
      self.schedule_conversion(true);
    } else if source == 0 && !sampling && old & 0x02 != 0 && old & 0x8000 != 0 {
      self.schedule_conversion(false);
    }
  }

  fn schedule_conversion(&mut self, sample: bool) {
    let control = self.raw(ADCON3);
    let tad = (self.tcy * ((control & 0x3F) as u64 + 1)).div_ceil(2);
    let sampling = if sample { ((control >> 8) & 0x1F).max(1) as u64 } else { 0 };
    let extra = 12 * (self.adc_channels().len() as u64 - 1);
    self.adc_done = Some(self.time() + tad * (14 + extra + sampling));
    self.set_raw(ADCON1, self.raw(ADCON1) & !0x01);
  }

  fn adc_channels(&self) -> Vec<u16> {
    let select = self.raw(ADCHS);
    let first = if select & 0x10 != 0 { 3 } else { 0 };
    let extra = match (self.raw(ADCON2) >> 8) & 3 {
      0 => 0,
      1 => 1,
      _ => 3,
    };
    std::iter::once(select & 0x0F).chain(first..first + extra).collect()
  }

  fn adc_result(&self, channel: u16) -> u16 {
    let bits = self.layout.adc_bits;
    let full = ((1u32 << bits) - 1) as f64;
    let half = 1i16 << (bits - 1);
    let shift = 16 - bits;
    let volts = self.layout.analog_pins.get(channel as usize).map_or(0.0, |pin| self.analog[*pin]);
    let result = (volts / REFERENCE * full).round().clamp(0.0, full) as u16;
    match (self.raw(ADCON1) >> 8) & 3 {
      0 => result,
      1 => (result as i16 - half) as u16,
      2 => result << shift,
      _ => ((result as i16 - half) << shift) as u16,
    }
  }

  fn finish_conversion(&mut self) {
    let control2 = self.raw(ADCON2);
    let mut channels = self.adc_channels();
    let mut channel = channels[0];
    let scan = self.raw(ADCSSL) & 0x1FFF;
    if control2 & 0x0400 != 0 && scan != 0 {
      let mut next = self.adc_scan;
      while scan & (1 << next) == 0 {
        next = (next + 1) % 16;
      }
      channel = next;
      self.adc_scan = (next + 1) % 16;
    }
    channels[0] = channel;
    for channel in channels {
      self.set_raw(ADCBUF0 + 2 * self.adc_slot, self.adc_result(channel));
      self.adc_slot = (self.adc_slot + 1) % 16;
    }
    let control1 = self.raw(ADCON1);
    let samples = (control2 >> 2) & 0x0F;
    if self.adc_sequence >= samples {
      self.adc_slot = 0;
      self.adc_sequence = 0;
      self.adc_scan = 0;
      self.raise(ADC_IRQ);
    } else {
      self.adc_sequence += 1;
    }
    let automatic = control1 & 0x04 != 0;
    let next = if automatic { control1 | 0x03 } else { (control1 | 0x01) & !0x02 };
    self.set_raw(ADCON1, next);
    if automatic && (control1 >> 5) & 7 == 7 {
      self.schedule_conversion(true);
    }
  }

  fn service_events(&mut self) {
    let now = self.time();
    if self.adc_done.is_some_and(|done| now >= done) {
      self.adc_done = None;
      self.finish_conversion();
    }
    for unit in 0..2 {
      let ticks = self.char_ticks(unit);
      if let Some((byte, done)) = self.uarts[unit].shifting
        && now >= done
      {
        if unit == self.console() {
          self.serial_out.push(byte);
        }
        let uart = &mut self.uarts[unit];
        uart.shifting = uart.holding.pop_front().map(|next| (next, now + ticks));
        let empty = uart.holding.is_empty();
        let moved = uart.shifting.is_some();
        let on_empty = self.raw(UART_BASE[unit] + 2) & 0x8000 != 0;
        if (moved && !on_empty) || (on_empty && empty) {
          self.raise(TX_IRQ[unit]);
        }
        self.refresh_uart(unit);
      }
      if self.uarts[unit].next_receive.is_some_and(|due| now >= due) {
        let enabled = self.raw(UART_BASE[unit]) & 0x8000 != 0;
        let status = self.raw(UART_BASE[unit] + 2);
        let uart = &mut self.uarts[unit];
        let mut received = false;
        let mut overrun = false;
        if let Some(byte) = uart.incoming.pop_front()
          && enabled
        {
          if uart.fifo.len() < 4 {
            uart.fifo.push_back(byte);
            received = true;
          } else {
            overrun = true;
          }
        }
        uart.next_receive = if uart.incoming.is_empty() { None } else { Some(now + ticks) };
        let depth = uart.fifo.len();
        if overrun {
          self.set_raw(UART_BASE[unit] + 2, status | 0x02);
        }
        let needed = match (status >> 6) & 3 {
          2 => 3,
          3 => 4,
          _ => 1,
        };
        if received && depth >= needed {
          self.raise(RX_IRQ[unit]);
        }
        self.refresh_uart(unit);
      }
    }
  }

  fn next_event(&self) -> u64 {
    let mut next = self.adc_done.unwrap_or(u64::MAX);
    for uart in &self.uarts {
      if let Some((_, done)) = uart.shifting {
        next = next.min(done);
      }
      if let Some(due) = uart.next_receive {
        next = next.min(due);
      }
    }
    next
  }

  fn tick(&mut self, count: u32) {
    self.cycles += count as u64;
    if self.disi > 0 {
      self.disi = self.disi.saturating_sub(count);
      self.set_raw(DISICNT, self.disi as u16);
    }
    for timer in 0..5 {
      self.tick_timer(timer, count);
    }
    self.update_pwm();
    self.tick_mcpwm(count);
  }

  fn tick_timer(&mut self, timer: usize, count: u32) {
    let control = self.raw(TCON[timer]);
    if control & 0x8000 == 0 || control & 0x02 != 0 {
      return;
    }
    if (timer == 2 || timer == 4) && self.raw(TCON[timer - 1]) & 0x08 != 0 {
      return;
    }
    let rate = PRESCALE[((control >> 4) & 3) as usize];
    let total = self.prescale[timer] + count;
    if total < rate {
      self.prescale[timer] = total;
      return;
    }
    let steps = total / rate;
    self.prescale[timer] = total % rate;
    let paired = (timer == 1 || timer == 3) && control & 0x08 != 0;
    if paired {
      let value = (self.raw(TMR[timer + 1]) as u64) << 16 | self.raw(TMR[timer]) as u64;
      let top = (self.raw(PR[timer + 1]) as u64) << 16 | self.raw(PR[timer]) as u64;
      let (next, wrapped) = Dspic::count_up(value, top, steps as u64, 0xFFFF_FFFF);
      self.set_raw(TMR[timer], next as u16);
      self.set_raw(TMR[timer + 1], (next >> 16) as u16);
      if wrapped {
        self.raise(TIMER_IRQ[timer + 1]);
        if timer == 1 {
          self.timer3_trigger();
        }
      }
      return;
    }
    let value = self.raw(TMR[timer]) as u64;
    let top = self.raw(PR[timer]) as u64;
    let (next, wrapped) = Dspic::count_up(value, top, steps as u64, 0xFFFF);
    self.set_raw(TMR[timer], next as u16);
    if wrapped {
      self.raise(TIMER_IRQ[timer]);
      if timer == 2 {
        self.timer3_trigger();
      }
    }
    if timer == 1 || timer == 2 {
      self.compare(timer, value as u16, next as u16, wrapped);
    }
  }

  fn count_up(value: u64, top: u64, steps: u64, limit: u64) -> (u64, bool) {
    let total = value + steps;
    if value <= top {
      if total > top { ((total - top - 1) % (top + 1), true) } else { (total, false) }
    } else if total > limit {
      ((total - limit - 1) % (top + 1), false)
    } else {
      (total, false)
    }
  }

  fn timer3_trigger(&mut self) {
    let control = self.raw(ADCON1);
    if control & 0x8000 != 0 && (control >> 5) & 7 == 2 && self.adc_done.is_none() {
      self.schedule_conversion(false);
    }
  }

  fn compare(&mut self, timer: usize, old: u16, new: u16, wrapped: bool) {
    for (unit, irq) in OC_IRQ.iter().enumerate() {
      let base = OC_BASE + 6 * unit as u16;
      let control = self.raw(base + 4);
      let mode = control & 7;
      let source = if control & 0x08 != 0 { 2 } else { 1 };
      if mode == 0 || source != timer {
        continue;
      }
      if mode >= 6 {
        if wrapped {
          self.set_raw(base + 2, self.raw(base));
          self.raise(*irq);
        }
        continue;
      }
      let target = self.raw(base + 2);
      let crossed = if wrapped { target > old || target <= new } else { old < target && target <= new };
      if !crossed {
        continue;
      }
      let next = match mode {
        1 => true,
        2 => false,
        3 => !self.oc_out[unit],
        _ => !self.oc_out[unit],
      };
      if next != self.oc_out[unit] {
        self.oc_out[unit] = next;
        self.drives_dirty = true;
      }
      self.raise(*irq);
    }
  }

  fn update_pwm(&mut self) {
    for unit in 0..4 {
      let base = OC_BASE + 6 * unit as u16;
      let control = self.raw(base + 4);
      if control & 7 < 6 {
        continue;
      }
      let timer = if control & 0x08 != 0 { 2 } else { 1 };
      let high = self.raw(TMR[timer]) < self.raw(base + 2);
      if high != self.oc_out[unit] {
        self.oc_out[unit] = high;
        self.drives_dirty = true;
      }
    }
  }

  fn pwm_active(&self) -> bool {
    self.raw(PTCON) & 0x8000 != 0 || (0..4).any(|unit| self.raw(OC_BASE + 6 * unit + 4) & 7 >= 6)
  }

  fn priority(&self, irq: usize) -> u16 {
    (self.raw(IPC0 + 2 * (irq / 4) as u16) >> (4 * (irq % 4))) & 7
  }

  fn cpu_level(&self) -> u16 {
    if self.raw(CORCON) & 0x08 != 0 { 8 } else { (self.raw(SR) >> 5) & 7 }
  }

  fn pending_mask(&self) -> u64 {
    (0..3u16).fold(0, |mask, group| mask | ((self.raw(IFS0 + 2 * group) & self.raw(IEC0 + 2 * group)) as u64) << (16 * group))
  }

  fn ready_interrupt(&self) -> Option<(usize, u16)> {
    if self.repeating {
      return None;
    }
    let mut mask = self.pending_mask();
    if mask == 0 {
      return None;
    }
    let level = self.cpu_level();
    let mut best: Option<(usize, u16)> = None;
    while mask != 0 {
      let irq = mask.trailing_zeros() as usize;
      mask &= mask - 1;
      let priority = self.priority(irq);
      if priority > level && (self.disi == 0 || priority == 7) && best.is_none_or(|(_, top)| priority > top) {
        best = Some((irq, priority));
      }
    }
    best
  }

  fn wakeup(&self) -> bool {
    let mut mask = self.pending_mask();
    while mask != 0 {
      let irq = mask.trailing_zeros() as usize;
      mask &= mask - 1;
      if self.priority(irq) > 0 {
        return true;
      }
    }
    false
  }

  fn push(&mut self, value: u16) {
    let pointer = self.w(15);
    self.store(pointer, value, false);
    self.set_w(15, pointer.wrapping_add(2));
  }

  fn pop(&mut self) -> u16 {
    let pointer = self.w(15).wrapping_sub(2);
    self.set_w(15, pointer);
    self.load(pointer, false)
  }

  fn push_return(&mut self, address: u32) {
    self.push(address as u16);
    self.push(((address >> 16) & 0x7F) as u16);
  }

  fn pop_return(&mut self) {
    let high = self.pop();
    let low = self.pop();
    self.pc = low as u32 & 0xFFFE | ((high & 0x7F) as u32) << 16;
  }

  fn enter(&mut self, irq: usize, priority: u16) {
    let pc = self.pc;
    let sr = self.raw(SR);
    let ipl3 = (self.raw(CORCON) >> 3) & 1;
    self.push(pc as u16);
    self.push((sr & 0xFF) << 8 | ipl3 << 7 | ((pc >> 16) & 0x7F) as u16);
    let level = if self.raw(INTCON1) & 0x8000 != 0 { 7 } else { priority };
    self.set_raw(SR, (sr & !0xE0) | level << 5);
    let table = if self.raw(INTCON2) & 0x8000 != 0 { 0x94 } else { 0x14 };
    self.pc = self.program.word(table + 2 * irq as u32) & 0x7F_FFFE;
    self.sleeping = false;
  }

  fn return_from_interrupt(&mut self) {
    let high = self.pop();
    let low = self.pop();
    self.pc = low as u32 & 0xFFFE | ((high & 0x7F) as u32) << 16;
    self.set_raw(SR, (self.raw(SR) & 0xFF00) | high >> 8);
    let corcon = self.raw(CORCON);
    self.set_raw(CORCON, if high & 0x80 != 0 { corcon | 0x08 } else { corcon & !0x08 });
  }

  fn idle(&mut self, limit: u64) {
    let cap = if self.pwm_active() { 16 } else { SLEEP_CHUNK };
    let now = self.time();
    let target = self.next_event().min(limit).min(now + cap * self.tcy);
    let cycles = target.saturating_sub(now).div_ceil(self.tcy).clamp(1, cap);
    self.tick(cycles as u32);
  }

  pub fn step(&mut self, limit: u64) {
    if self.sleeping && !self.wakeup() {
      self.idle(limit);
    } else {
      self.sleeping = false;
      if let Some((irq, priority)) = self.ready_interrupt() {
        self.enter(irq, priority);
        self.tick(4);
      } else {
        let cycles = self.execute();
        self.tick(cycles);
      }
    }
    if self.time() >= self.next_event() {
      self.service_events();
    }
  }

  fn fetch(&self, address: u32) -> u32 {
    self.program.flash.get((address >> 1) as usize).copied().unwrap_or(0xFF_FFFF)
  }

  fn execute(&mut self) -> u32 {
    let address = self.pc;
    let op = self.fetch(address);
    self.pc = (address + 2) & 0x7F_FFFE;
    let repeated = self.repeating;
    let cycles = self.dispatch(op, address);
    if repeated {
      let count = self.raw(RCOUNT);
      if count > 0 {
        self.set_raw(RCOUNT, count - 1);
        self.pc = address;
      } else {
        self.repeating = false;
      }
    } else if let Some(mut active) = self.do_loop
      && address == active.end
      && self.pc == address + width(op)
    {
      if active.count > 0 {
        active.count -= 1;
        self.pc = active.start;
        self.do_loop = Some(active);
        self.set_raw(DCOUNT, active.count as u16);
      } else {
        self.do_loop = self.do_outer.take();
      }
    }
    cycles
  }

  fn locate(&mut self, mode: u32, register: u32, offset: u32, step: u16) -> Place {
    let base = self.w(register);
    match mode {
      0 => Place::Register(register),
      1 => Place::Memory(base),
      2 => {
        self.set_w(register, base.wrapping_sub(step));
        Place::Memory(base)
      }
      3 => {
        self.set_w(register, base.wrapping_add(step));
        Place::Memory(base)
      }
      4 => {
        let address = base.wrapping_sub(step);
        self.set_w(register, address);
        Place::Memory(address)
      }
      5 => {
        let address = base.wrapping_add(step);
        self.set_w(register, address);
        Place::Memory(address)
      }
      _ => Place::Memory(base.wrapping_add(self.w(offset))),
    }
  }

  fn read_place(&mut self, place: Place, byte: bool) -> u16 {
    match place {
      Place::Register(index) => self.w(index) & mask(byte),
      Place::Memory(address) => self.load(address, byte),
    }
  }

  fn write_place(&mut self, place: Place, value: u16, byte: bool) {
    match place {
      Place::Register(index) => self.write_register(index, value, byte),
      Place::Memory(address) => self.store(address, value, byte),
    }
  }

  fn source_place(&mut self, op: u32, byte: bool) -> Place {
    self.locate((op >> 4) & 7, op & 15, (op >> 15) & 15, size(byte))
  }

  fn source(&mut self, op: u32, byte: bool) -> u16 {
    let place = self.source_place(op, byte);
    self.read_place(place, byte)
  }

  fn destination(&mut self, op: u32, value: u16, byte: bool) {
    let place = self.locate((op >> 11) & 7, (op >> 7) & 15, (op >> 15) & 15, size(byte));
    self.write_place(place, value, byte);
  }

  fn operand(&mut self, op: u32, byte: bool) -> u16 {
    if (op >> 5) & 3 == 3 { (op & 0x1F) as u16 } else { self.source(op, byte) }
  }

  fn skip(&mut self) -> u32 {
    let next = self.fetch(self.pc);
    self.pc += width(next);
    if width(next) == 4 { 3 } else { 2 }
  }

  fn dispatch(&mut self, op: u32, address: u32) -> u32 {
    let byte = op & 0x4000 != 0;
    let high = op & 0x8000 != 0;
    match op >> 16 {
      0x01 => self.computed_jump(op, address),
      0x02 => {
        let target = (op & 0xFFFE) | (self.fetch(address + 2) & 0x7F) << 16;
        self.push_return(address + 4);
        self.pc = target;
        2
      }
      0x04 => {
        self.pc = (op & 0xFFFE) | (self.fetch(address + 2) & 0x7F) << 16;
        2
      }
      0x05 => {
        self.write_register(op & 15, ((op >> 4) & 0x3FF) as u16, byte);
        self.pop_return();
        3
      }
      0x06 => {
        if byte {
          self.return_from_interrupt();
        } else {
          self.pop_return();
        }
        3
      }
      0x07 => {
        self.push_return(address + 2);
        self.pc = relative(address, signed(op & 0xFFFF, 16));
        2
      }
      0x08 => self.start_loop(op, address),
      0x09 => {
        let count = if high { self.w(op & 15) & 0x3FFF } else { (op & 0x3FFF) as u16 };
        self.set_raw(RCOUNT, count);
        self.repeating = true;
        1
      }
      0x10..=0x1F | 0x40..=0x77 => self.alu(op, byte),
      0x20..=0x2F => {
        self.set_w(op & 15, (op >> 4) as u16);
        1
      }
      0x30..=0x3E => self.branch(op, address),
      0x78..=0x7F => {
        let value = self.source(op, byte);
        self.destination(op, value, byte);
        1
      }
      0x80..=0x87 => {
        let value = self.load((((op >> 4) & 0x7FFF) << 1) as u16, false);
        self.set_w(op & 15, value);
        1
      }
      0x88..=0x8F => {
        let value = self.w(op & 15);
        self.store((((op >> 4) & 0x7FFF) << 1) as u16, value, false);
        1
      }
      0x90..=0x9F => self.move_offset(op, byte),
      0xA0..=0xA7 | 0xAD => self.bit_register(op),
      0xA8..=0xAC | 0xAE | 0xAF => self.bit_file(op),
      0xB0..=0xB3 => self.literal(op, byte, high),
      0xB4..=0xB7 | 0xBD | 0xBF => self.file_alu(op, byte, high),
      0xB8 | 0xB9 => self.multiply(op),
      0xBA | 0xBB => self.table(op, byte, high),
      0xBC => self.multiply_file(op, byte),
      0xBE => self.move_double(op, high),
      0xCF => self.find_first(op, high),
      0xD0..=0xD3 => {
        let value = self.source(op, byte);
        let result = self.shift(((op >> 16) & 3) << 1 | high as u32, value, byte);
        self.destination(op, result, byte);
        1
      }
      0xD4..=0xD7 => {
        let address = (op & 0x1FFF) as u16;
        let value = self.load(address, byte);
        let result = self.shift(((op >> 16) & 3) << 1 | high as u32, value, byte);
        self.file_result(op, address, result, byte);
        1
      }
      0xD8 => self.divide(op),
      0xD9 => self.divide_fraction(op),
      0xDD | 0xDE => self.shift_multi(op),
      0xE0 | 0xE1 => self.compare_register(op),
      0xE2 | 0xE3 => self.compare_file(op, byte, high),
      0xE6 | 0xE7 => self.compare_skip(op),
      0xE8..=0xEB => self.unary_register(op, byte, high),
      0xEC..=0xEF => self.unary_file(op, byte, high),
      0xF8 => {
        let value = self.load((op & 0xFFFE) as u16, false);
        self.push(value);
        1
      }
      0xF9 => {
        let value = self.pop();
        self.store((op & 0xFFFE) as u16, value, false);
        1
      }
      0xFA => {
        if high {
          self.set_w(15, self.w(14));
          let frame = self.pop();
          self.set_w(14, frame);
        } else {
          self.push(self.w(14));
          self.set_w(14, self.w(15));
          self.set_w(15, self.w(15).wrapping_add((op & 0x3FFF) as u16));
        }
        1
      }
      0xFB => self.extend(op, high),
      0xFC => {
        self.disi = (op & 0x3FFF) + 1;
        self.set_raw(DISICNT, self.disi as u16);
        1
      }
      0xFD => self.exchange(op),
      0xFE => self.system(op),
      _ => 1,
    }
  }

  fn computed_jump(&mut self, op: u32, address: u32) -> u32 {
    let value = self.w(op & 15);
    match (op >> 13) & 3 {
      0 => {
        self.push_return(address + 2);
        self.pc = value as u32 & 0xFFFE;
      }
      1 => {
        self.push_return(address + 2);
        self.pc = relative(address, value as i16 as i32);
      }
      2 => self.pc = value as u32 & 0xFFFE,
      _ => self.pc = relative(address, value as i16 as i32),
    }
    2
  }

  fn start_loop(&mut self, op: u32, address: u32) -> u32 {
    let count = if op & 0x8000 != 0 { (self.w(op & 15) & 0x3FFF) as u32 } else { op & 0x3FFF };
    let offset = signed(self.fetch(address + 2) & 0xFFFF, 16);
    self.pc = address + 4;
    self.do_outer = self.do_loop.take();
    self.do_loop = Some(DoLoop { start: address + 4, end: (address as i32 + 4 + 2 * offset) as u32, count });
    self.set_raw(DCOUNT, count as u16);
    2
  }

  fn alu(&mut self, op: u32, byte: bool) -> u32 {
    let base = self.w((op >> 15) & 15) & mask(byte);
    let operand = self.operand(op, byte);
    let carry = self.flag(CARRY);
    let result = match op >> 19 {
      0x02 => self.subtract(operand, base, true, byte, false),
      0x03 => self.subtract(operand, base, carry, byte, true),
      0x08 => self.arith(base, operand, false, byte, false),
      0x09 => self.arith(base, operand, carry, byte, true),
      0x0A => self.subtract(base, operand, true, byte, false),
      0x0B => self.subtract(base, operand, carry, byte, true),
      0x0C => self.logic(base & operand, byte),
      0x0D => self.logic(base ^ operand, byte),
      _ => self.logic(base | operand, byte),
    };
    self.destination(op, result, byte);
    1
  }

  fn branch(&mut self, op: u32, address: u32) -> u32 {
    let carry = self.flag(CARRY);
    let zero = self.flag(ZERO);
    let overflow = self.flag(OVERFLOW);
    let negative = self.flag(NEGATIVE);
    let taken = match (op >> 16) & 0x0F {
      0 => overflow,
      1 => carry,
      2 => zero,
      3 => negative,
      4 => zero || negative != overflow,
      5 => negative != overflow,
      6 => !carry || zero,
      7 => true,
      8 => !overflow,
      9 => !carry,
      10 => !zero,
      11 => !negative,
      12 => !zero && negative == overflow,
      13 => negative == overflow,
      _ => carry && !zero,
    };
    if taken {
      self.pc = relative(address, signed(op & 0xFFFF, 16));
      2
    } else {
      1
    }
  }

  fn move_offset(&mut self, op: u32, byte: bool) -> u32 {
    let field = ((op >> 15) & 15) << 6 | ((op >> 11) & 7) << 3 | ((op >> 4) & 7);
    let offset = signed(field, 10) * if byte { 1 } else { 2 };
    if op & 0x08_0000 == 0 {
      let address = (self.w(op & 15) as i32 + offset) as u16;
      let value = self.load(address, byte);
      self.write_register((op >> 7) & 15, value, byte);
    } else {
      let address = (self.w((op >> 7) & 15) as i32 + offset) as u16;
      let value = self.w(op & 15);
      self.store(address, value, byte);
    }
    1
  }

  fn test_bit(&mut self, use_zero: bool, set: bool) {
    if use_zero {
      self.put_flag(ZERO, !set);
    } else {
      self.put_flag(CARRY, set);
    }
  }

  fn bit_register(&mut self, op: u32) -> u32 {
    let kind = op >> 16;
    let byte = op & 0x400 != 0 && kind != 0xA5 && kind != 0xAD;
    let number = if kind == 0xA5 || kind == 0xAD { self.w((op >> 11) & 15) & 15 } else { ((op >> 12) & 15) as u16 };
    let bit = 1 << if byte { number & 7 } else { number };
    let place = self.source_place(op, byte);
    let value = self.read_place(place, byte);
    let set = value & bit != 0;
    match kind {
      0xA0 => self.write_place(place, value | bit, byte),
      0xA1 => self.write_place(place, value & !bit, byte),
      0xA2 => self.write_place(place, value ^ bit, byte),
      0xA3 => self.test_bit(op & 0x800 != 0, set),
      0xA4 => {
        self.test_bit(op & 0x800 != 0, set);
        self.write_place(place, value | bit, byte);
      }
      0xA5 => self.test_bit(op & 0x8000 != 0, set),
      0xA6 if set => return self.skip(),
      0xA7 if !set => return self.skip(),
      0xAD => {
        let on = if op & 0x8000 != 0 { !self.flag(ZERO) } else { self.flag(CARRY) };
        self.write_place(place, if on { value | bit } else { value & !bit }, byte);
      }
      _ => {}
    }
    1
  }

  fn bit_file(&mut self, op: u32) -> u32 {
    let address = (op & 0x1FFF) as u16;
    let bit = 1 << ((op >> 13) & 7);
    let value = self.load(address, true);
    let set = value & bit != 0;
    match op >> 16 {
      0xA8 => self.store(address, value | bit, true),
      0xA9 => self.store(address, value & !bit, true),
      0xAA => self.store(address, value ^ bit, true),
      0xAB => self.put_flag(ZERO, !set),
      0xAC => {
        self.put_flag(ZERO, !set);
        self.store(address, value | bit, true);
      }
      0xAE if set => return self.skip(),
      0xAF if !set => return self.skip(),
      _ => {}
    }
    1
  }

  fn literal(&mut self, op: u32, byte: bool, high: bool) -> u32 {
    let register = op & 15;
    let value = ((op >> 4) & 0x3FF) as u16;
    if op >> 16 == 0xB3 && high {
      self.write_register(register, value, true);
      return 1;
    }
    let base = self.w(register) & mask(byte);
    let carry = self.flag(CARRY);
    let result = match (op >> 16, high) {
      (0xB0, false) => self.arith(base, value, false, byte, false),
      (0xB0, true) => self.arith(base, value, carry, byte, true),
      (0xB1, false) => self.subtract(base, value, true, byte, false),
      (0xB1, true) => self.subtract(base, value, carry, byte, true),
      (0xB2, false) => self.logic(base & value, byte),
      (0xB2, true) => self.logic(base ^ value, byte),
      _ => self.logic(base | value, byte),
    };
    self.write_register(register, result, byte);
    1
  }

  fn file_result(&mut self, op: u32, address: u16, value: u16, byte: bool) {
    if op & 0x2000 != 0 {
      self.store(address, value, byte);
    } else {
      self.write_register(0, value, byte);
    }
  }

  fn file_alu(&mut self, op: u32, byte: bool, high: bool) -> u32 {
    let address = (op & 0x1FFF) as u16;
    let wreg = self.w(0) & mask(byte);
    if op >> 16 == 0xB7 && high {
      self.store(address, wreg, byte);
      return 1;
    }
    let value = self.load(address, byte);
    let carry = self.flag(CARRY);
    let result = match (op >> 16, high) {
      (0xB4, false) => self.arith(value, wreg, false, byte, false),
      (0xB4, true) => self.arith(value, wreg, carry, byte, true),
      (0xB5, false) => self.subtract(value, wreg, true, byte, false),
      (0xB5, true) => self.subtract(value, wreg, carry, byte, true),
      (0xB6, false) => self.logic(value & wreg, byte),
      (0xB6, true) => self.logic(value ^ wreg, byte),
      (0xB7, _) => self.logic(value | wreg, byte),
      (0xBD, false) => self.subtract(wreg, value, true, byte, false),
      (0xBD, true) => self.subtract(wreg, value, carry, byte, true),
      _ => self.logic(value, byte),
    };
    self.file_result(op, address, result, byte);
    1
  }

  fn multiply(&mut self, op: u32) -> u32 {
    let left = self.w((op >> 11) & 15);
    let right = self.operand(op, false);
    let target = (op >> 7) & 14;
    let left = if op >> 16 == 0xB9 { left as i16 as i64 } else { left as i64 };
    let right = if op & 0x8000 != 0 { right as i16 as i64 } else { right as i64 };
    let product = (left * right) as u32;
    self.set_w(target, product as u16);
    self.set_w(target + 1, (product >> 16) as u16);
    1
  }

  fn multiply_file(&mut self, op: u32, byte: bool) -> u32 {
    let value = self.load((op & 0x1FFF) as u16, byte) as u32;
    let product = (self.w(0) & mask(byte)) as u32 * value;
    self.set_w(2, product as u16);
    if !byte {
      self.set_w(3, (product >> 16) as u16);
    }
    1
  }

  fn table(&mut self, op: u32, byte: bool, high: bool) -> u32 {
    if op >> 16 == 0xBB {
      let value = self.source(op, byte);
      let offset = match self.locate((op >> 11) & 7, (op >> 7) & 15, 0, size(byte)) {
        Place::Memory(address) => address,
        Place::Register(index) => self.w(index),
      };
      let location = ((self.raw(TBLPAG) & 0x7F) as u32) << 16 | offset as u32;
      if !high && !byte && (EEPROM_BASE..CONFIG_BASE).contains(&location) {
        self.nvm_latch[((location >> 1) & 15) as usize] = Some(value);
      }
      return 2;
    }
    let offset = match self.source_place(op, byte) {
      Place::Memory(address) => address,
      Place::Register(index) => self.w(index),
    };
    let location = ((self.raw(TBLPAG) & 0x7F) as u32) << 16 | offset as u32;
    let word = self.program_word(location);
    let odd = offset & 1 != 0;
    let value = match (high, byte) {
      (false, false) => word & 0xFFFF,
      (false, true) => (word >> if odd { 8 } else { 0 }) & 0xFF,
      (true, true) if odd => 0,
      (true, _) => (word >> 16) & 0xFF,
    };
    self.destination(op, value as u16, byte);
    2
  }

  fn move_double(&mut self, op: u32, store: bool) -> u32 {
    if store {
      let source = op & 14;
      let (low, high) = (self.w(source), self.w(source + 1));
      match self.locate((op >> 11) & 7, (op >> 7) & 15, 0, 4) {
        Place::Register(index) => {
          self.set_w(index & 14, low);
          self.set_w((index & 14) + 1, high);
        }
        Place::Memory(address) => {
          self.store(address, low, false);
          self.store(address.wrapping_add(2), high, false);
        }
      }
    } else {
      let (low, high) = match self.locate((op >> 4) & 7, op & 15, 0, 4) {
        Place::Register(index) => (self.w(index & 14), self.w((index & 14) + 1)),
        Place::Memory(address) => (self.load(address, false), self.load(address.wrapping_add(2), false)),
      };
      let target = (op >> 7) & 14;
      self.set_w(target, low);
      self.set_w(target + 1, high);
    }
    2
  }

  fn find_first(&mut self, op: u32, left: bool) -> u32 {
    let value = self.source(op, false);
    let position = if value == 0 {
      0
    } else if left {
      value.leading_zeros() as u16 + 1
    } else {
      value.trailing_zeros() as u16 + 1
    };
    self.put_flag(CARRY, value == 0);
    self.set_w((op >> 7) & 15, position);
    1
  }

  fn shift(&mut self, kind: u32, value: u16, byte: bool) -> u16 {
    let bits = if byte { 8 } else { 16 };
    let width = mask(byte);
    let sign = 1 << (bits - 1);
    let value = value & width;
    let carry = self.flag(CARRY) as u16;
    let (result, carry_out) = match kind {
      0 | 1 => ((value << 1) & width, Some(value & sign != 0)),
      2 => (value >> 1, Some(value & 1 != 0)),
      3 => ((value >> 1) | (value & sign), Some(value & 1 != 0)),
      4 => (((value << 1) | (value >> (bits - 1))) & width, None),
      5 => (((value << 1) | carry) & width, Some(value & sign != 0)),
      6 => ((value >> 1) | ((value & 1) << (bits - 1)), None),
      _ => ((value >> 1) | (carry << (bits - 1)), Some(value & 1 != 0)),
    };
    if let Some(out) = carry_out {
      self.put_flag(CARRY, out);
    }
    self.logic(result, byte)
  }

  fn shift_multi(&mut self, op: u32) -> u32 {
    let value = self.w((op >> 11) & 15);
    let amount = if op & 0x40 != 0 { op & 15 } else { (self.w(op & 15) & 0x1F) as u32 };
    let result = match (op >> 16, op & 0x8000 != 0) {
      (0xDD, _) => value.checked_shl(amount).unwrap_or(0),
      (_, false) => value.checked_shr(amount).unwrap_or(0),
      (_, true) => (value as i16).checked_shr(amount).unwrap_or(if value & 0x8000 != 0 { -1 } else { 0 }) as u16,
    };
    let result = self.logic(result, false);
    self.set_w((op >> 7) & 15, result);
    1
  }

  fn finish_repeat(&mut self) -> u32 {
    if !self.repeating {
      return 0;
    }
    let rest = self.raw(RCOUNT) as u32;
    self.set_raw(RCOUNT, 0);
    rest
  }

  fn divide(&mut self, op: u32) -> u32 {
    let unsigned = op & 0x8000 != 0;
    let double = op & 0x40 != 0;
    let low = self.w((op >> 7) & 15);
    let upper = self.w((op >> 11) & 15);
    let divisor = self.w(op & 15);
    let extra = self.finish_repeat();
    if divisor == 0 {
      self.put_flag(OVERFLOW, true);
      return 1 + extra;
    }
    let (quotient, remainder) = if unsigned {
      let dividend = if double { (upper as i64) << 16 | low as i64 } else { low as i64 };
      (dividend / divisor as i64, dividend % divisor as i64)
    } else {
      let dividend = if double { ((upper as u32) << 16 | low as u32) as i32 as i64 } else { low as i16 as i64 };
      let divisor = divisor as i16 as i64;
      (dividend / divisor, dividend % divisor)
    };
    let fits = if unsigned { quotient <= 0xFFFF } else { (-32768..=32767).contains(&quotient) };
    self.set_w(0, quotient as u16);
    self.set_w(1, remainder as u16);
    self.put_flag(OVERFLOW, !fits);
    self.put_flag(NEGATIVE, !unsigned && quotient < 0);
    self.put_flag(ZERO, quotient as u16 == 0);
    self.put_flag(CARRY, remainder != 0);
    1 + extra
  }

  fn divide_fraction(&mut self, op: u32) -> u32 {
    let dividend = self.w((op >> 7) & 15) as i16 as i64;
    let divisor = self.w(op & 15) as i16 as i64;
    let extra = self.finish_repeat();
    if divisor == 0 {
      self.put_flag(OVERFLOW, true);
      return 1 + extra;
    }
    let quotient = (dividend << 15) / divisor;
    self.set_w(0, quotient as u16);
    self.set_w(1, ((dividend << 15) % divisor) as u16);
    self.put_flag(OVERFLOW, !(-32768..=32767).contains(&quotient));
    1 + extra
  }

  fn compare_register(&mut self, op: u32) -> u32 {
    let byte = op & 0x400 != 0;
    if op >> 16 == 0xE0 {
      let value = self.source(op, byte);
      self.subtract(value, 0, true, byte, false);
    } else {
      let base = self.w((op >> 11) & 15) & mask(byte);
      let operand = self.operand(op, byte);
      let borrow = op & 0x8000 != 0;
      let carry = if borrow { self.flag(CARRY) } else { true };
      self.subtract(base, operand, carry, byte, borrow);
    }
    1
  }

  fn compare_file(&mut self, op: u32, byte: bool, borrow: bool) -> u32 {
    let value = self.load((op & 0x1FFF) as u16, byte);
    if op >> 16 == 0xE2 {
      self.subtract(value, 0, true, byte, false);
    } else {
      let wreg = self.w(0) & mask(byte);
      let carry = if borrow { self.flag(CARRY) } else { true };
      self.subtract(value, wreg, carry, byte, borrow);
    }
    1
  }

  fn compare_skip(&mut self, op: u32) -> u32 {
    let byte = op & 0x400 != 0;
    let left = self.w((op >> 11) & 15) & mask(byte);
    let right = self.w(op & 15) & mask(byte);
    let widen = |value: u16| if byte { value as u8 as i8 as i32 } else { value as i16 as i32 };
    let hit = match (op >> 16, op & 0x8000 != 0) {
      (0xE6, false) => widen(left) > widen(right),
      (0xE6, true) => widen(left) < widen(right),
      (_, false) => left != right,
      (_, true) => left == right,
    };
    if hit { self.skip() } else { 1 }
  }

  fn unary(&mut self, kind: u32, second: bool, value: u16, byte: bool) -> u16 {
    let step = if second { 2 } else { 1 };
    match kind {
      0 => self.arith(value, step, false, byte, false),
      1 => self.subtract(value, step, true, byte, false),
      2 if !second => self.subtract(0, value, true, byte, false),
      2 => self.logic(!value, byte),
      _ => {
        if second {
          mask(byte)
        } else {
          0
        }
      }
    }
  }

  fn unary_register(&mut self, op: u32, byte: bool, second: bool) -> u32 {
    let kind = (op >> 16) & 3;
    let value = if kind == 3 { 0 } else { self.source(op, byte) };
    let result = self.unary(kind, second, value, byte);
    self.destination(op, result, byte);
    1
  }

  fn unary_file(&mut self, op: u32, byte: bool, second: bool) -> u32 {
    let kind = (op >> 16) & 3;
    let address = (op & 0x1FFF) as u16;
    let value = if kind == 3 { 0 } else { self.load(address, byte) };
    let result = self.unary(kind, second, value, byte);
    self.file_result(op, address, result, byte);
    1
  }

  fn extend(&mut self, op: u32, zero: bool) -> u32 {
    let value = self.source(op, true);
    let result = if zero { value & 0xFF } else { value as u8 as i8 as i16 as u16 };
    let result = self.logic(result, false);
    self.put_flag(CARRY, zero || result & 0x8000 == 0);
    self.set_w((op >> 7) & 15, result);
    1
  }

  fn exchange(&mut self, op: u32) -> u32 {
    let register = op & 15;
    let value = self.w(register);
    match (op >> 14) & 3 {
      0 => {
        let other = (op >> 7) & 15;
        let swapped = self.w(other);
        self.set_w(other, value);
        self.set_w(register, swapped);
      }
      1 => {
        let mut low = value & 0xFF;
        let mut carry = self.flag(CARRY);
        if low & 0x0F > 9 || self.flag(DIGIT) {
          low += 6;
        }
        if low > 0x9F || carry {
          low += 0x60;
          carry = true;
        }
        self.put_flag(CARRY, carry || low > 0xFF);
        self.write_register(register, low, true);
      }
      2 => self.set_w(register, value.rotate_left(8)),
      _ => self.write_register(register, (value & 0x0F) << 4 | (value & 0xF0) >> 4, true),
    }
    1
  }

  fn system(&mut self, op: u32) -> u32 {
    match (op >> 13) & 7 {
      0 => self.reset(),
      2 => self.sleeping = true,
      4 => {
        for index in 0..4 {
          self.set_w(index, self.shadow[index as usize]);
        }
        let sr = self.raw(SR);
        self.set_raw(SR, (sr & !0x010F) | self.shadow[4]);
      }
      5 => {
        for index in 0..4 {
          self.shadow[index as usize] = self.w(index);
        }
        self.shadow[4] = self.raw(SR) & 0x010F;
      }
      _ => {}
    }
    1
  }

  fn console_baud(&self) -> Option<u32> {
    let unit = self.console();
    if self.raw(UART_BASE[unit]) & 0x8000 == 0 {
      return None;
    }
    Some((self.fcy / (16.0 * (self.raw(UART_BASE[unit] + 8) as f64 + 1.0))).round() as u32)
  }

  fn receive(&mut self, bytes: &[u8]) {
    let unit = self.console();
    let due = self.time() + self.char_ticks(unit);
    let uart = &mut self.uarts[unit];
    uart.incoming.extend(bytes);
    if uart.next_receive.is_none() && !uart.incoming.is_empty() {
      uart.next_receive = Some(due);
    }
    self.refresh_uart(unit);
  }
}

impl Core for Dspic {
  fn now(&self) -> u64 {
    self.time()
  }

  fn run(&mut self, until: u64, stop_on_change: bool) {
    while self.time() < until {
      self.step(until);
      if stop_on_change && self.take_drive_change() {
        return;
      }
    }
  }

  fn take_drive_change(&mut self) -> bool {
    if !self.drives_dirty {
      return false;
    }
    self.drives_dirty = false;
    let bits = self.pack();
    let changed = bits != self.drives;
    self.drives = bits;
    changed
  }

  fn pin_count(&self) -> usize {
    self.layout.pins.len()
  }

  fn drive(&self, pin: usize) -> Drive {
    self.pin_drive(pin)
  }

  fn set_input(&mut self, pin: usize, value: Option<bool>) {
    self.external_input(pin, value);
  }

  fn set_analog(&mut self, pin: usize, volts: f64) {
    if let Some(slot) = self.analog.get_mut(pin) {
      *slot = volts;
    }
  }

  fn serial_input(&mut self, bytes: &[u8]) {
    self.receive(bytes);
  }

  fn take_serial(&mut self) -> Vec<u8> {
    std::mem::take(&mut self.serial_out)
  }

  fn serial_baud(&self) -> Option<u32> {
    self.console_baud()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  const HALT: u32 = 0x37_FFFF;

  fn chip(words: &[u32]) -> Dspic {
    Dspic::new(Rc::new(DspicProgram::from_words(words)), 8e6)
  }

  fn steps(mcu: &mut Dspic, count: usize) {
    for _ in 0..count {
      mcu.step(u64::MAX);
    }
  }

  fn mov(value: u16, register: u32) -> u32 {
    0x20_0000 | (value as u32) << 4 | register
  }

  #[test]
  fn adds_with_overflow_flags() {
    let mut mcu = chip(&[mov(0x7FFF, 0), 0x40_0061 | 1 << 7, HALT]);
    steps(&mut mcu, 3);
    assert_eq!(mcu.register(1), 0x8000);
    assert!(mcu.flag(OVERFLOW));
    assert!(mcu.flag(NEGATIVE));
    assert!(!mcu.flag(CARRY));
  }

  #[test]
  fn loops_and_repeats() {
    let mut mcu = chip(&[0x08_0004, 0x00_0000, 0xE8_0000, 0x09_0009, 0xE8_0081, HALT]);
    steps(&mut mcu, 30);
    assert_eq!(mcu.register(0), 5);
    assert_eq!(mcu.register(1), 10);
  }

  #[test]
  fn calls_and_divides() {
    let mut mcu = chip(&[mov(1000, 2), mov(7, 3), 0x02_0010, 0x00_0000, HALT, 0, 0, 0, 0x09_0011, 0xD8_0103, 0x06_0000]);
    steps(&mut mcu, 12);
    assert_eq!(mcu.register(0), 142);
    assert_eq!(mcu.register(1), 6);
    assert_eq!(mcu.register(15), 0x0800);
    assert_eq!(mcu.pc, 8);
  }

  #[test]
  fn drives_port_pins() {
    let mut mcu = chip(&[mov(0xFFFC, 0), 0x88_0000 | (0x2D2 >> 1) << 4, mov(0x0002, 1), 0x88_0001 | (0x2D6 >> 1) << 4, HALT]);
    steps(&mut mcu, 5);
    assert_eq!(mcu.drive(17), Drive::Low);
    assert_eq!(mcu.drive(18), Drive::High);
    assert_eq!(mcu.drive(19), Drive::Floating);
  }

  #[test]
  fn small_chip_maps_port_e_pins() {
    let words = [mov(0xFFFE, 0), 0x88_0000 | (0x2D8 >> 1) << 4, mov(0x0001, 1), 0x88_0001 | (0x2DC >> 1) << 4, HALT];
    let mut mcu = Dspic::with_chip(DspicChip::Dspic30f2010, Rc::new(DspicProgram::from_words(&words)), 8e6);
    steps(&mut mcu, 5);
    assert_eq!(mcu.pin_count(), 20);
    assert_eq!(mcu.drive(11), Drive::High);
    assert_eq!(mcu.drive(12), Drive::Floating);
  }

  #[test]
  fn adc_width_follows_chip() {
    for (chip, expected) in [(DspicChip::Dspic30f4013, 2048), (DspicChip::Dspic30f2010, 512)] {
      let mut mcu = Dspic::with_chip(chip, Rc::new(DspicProgram::from_words(&[HALT])), 8e6);
      let first = chip.layout().analog_pins[0];
      mcu.set_analog(first, 2.5);
      mcu.finish_conversion();
      assert_eq!(mcu.raw(ADCBUF0), expected);
    }
  }

  #[test]
  fn rejects_programs_past_small_flash() {
    let text = ":020000040000FA\n:0440000000000000BC\n:00000001FF\n";
    assert!(DspicProgram::from_hex(text, DspicChip::Dspic30f4013).is_ok());
    assert!(DspicProgram::from_hex(text, DspicChip::Dspic30f2010).is_err());
  }
}
