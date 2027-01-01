mod bus;
mod cpu;

use std::collections::{BTreeMap, VecDeque};
use std::rc::Rc;

use mcu_core::{Core, Drive, PinEvent, parse_segments};

pub const TIMER_INTERRUPT: u32 = 1 << 6;
const LEVEL1_INTERRUPTS: u32 = TIMER_INTERRUPT | 1 << 7;
const UART_DIVIDER: u32 = 694;
const APB_HZ: f64 = 80e6;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Family {
  Esp32,
  Esp8266,
}

pub(crate) struct Layout {
  irom: u32,
  drom: u32,
  dram: (u32, usize),
  iram: (u32, usize),
  io: (u32, u32),
  gpio: u32,
  io_mux: u32,
  uart: u32,
  prid: u32,
  pins: &'static [u8],
}

pub const ESP32_PINS: [u8; 26] = [0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39];
pub const ESP8266_PINS: [u8; 11] = [16, 5, 4, 0, 2, 14, 12, 13, 15, 3, 1];

const ESP32: Layout = Layout {
  irom: 0x400D_0000,
  drom: 0x3F40_0000,
  dram: (0x3FFB_0000, 0x5_0000),
  iram: (0x4008_0000, 0x2_0000),
  io: (0x3FF0_0000, 0x3FF8_0000),
  gpio: 0x3FF4_4000,
  io_mux: 0x3FF4_9000,
  uart: 0x3FF4_0000,
  prid: 0xCDCD,
  pins: &ESP32_PINS,
};

const ESP8266: Layout = Layout {
  irom: 0x4020_0000,
  drom: 0x4020_0000,
  dram: (0x3FFE_8000, 0x1_8000),
  iram: (0x4010_0000, 0x8000),
  io: (0x6000_0000, 0x6000_2000),
  gpio: 0x6000_0300,
  io_mux: 0x6000_0800,
  uart: 0x6000_0000,
  prid: 0,
  pins: &ESP8266_PINS,
};

impl Family {
  pub(crate) fn layout(self) -> &'static Layout {
    match self {
      Family::Esp32 => &ESP32,
      Family::Esp8266 => &ESP8266,
    }
  }

  pub fn default_hz(self) -> f64 {
    match self {
      Family::Esp32 => 240e6,
      Family::Esp8266 => 80e6,
    }
  }

  pub fn clock(self, option: f64) -> f64 {
    let speeds: &[f64] = match self {
      Family::Esp32 => &[240e6, 160e6, 80e6],
      Family::Esp8266 => &[80e6, 160e6],
    };
    speeds[(option.round().max(0.0) as usize).min(speeds.len() - 1)]
  }
}

pub struct Program {
  family: Family,
  irom: Vec<u8>,
  drom: Vec<u8>,
  ram: Vec<(u32, Vec<u8>)>,
  entry: u32,
}

const ROM_LIMIT: usize = 0x40_0000;

fn place(rom: &mut Vec<u8>, offset: usize, bytes: &[u8]) -> Result<(), String> {
  let end = offset + bytes.len();
  if end > ROM_LIMIT {
    return Err("Program does not fit in 4 MB flash".into());
  }
  if rom.len() < end {
    rom.resize(end, 0);
  }
  rom[offset..end].copy_from_slice(bytes);
  Ok(())
}

fn start_address(text: &str) -> Option<u32> {
  text.lines().map(str::trim).find_map(|line| {
    let body = line.strip_prefix(':')?;
    (body.len() >= 16 && &body[6..8] == "05").then(|| u32::from_str_radix(&body[8..16], 16).ok()).flatten()
  })
}

fn within(address: u32, (base, size): (u32, usize)) -> bool {
  address >= base && ((address - base) as usize) < size
}

impl Program {
  pub fn from_hex(text: &str, family: Family) -> Result<Program, String> {
    let layout = family.layout();
    let entry = start_address(text).unwrap_or(layout.irom);
    let mut program = Program { family, irom: Vec::new(), drom: Vec::new(), ram: Vec::new(), entry };
    for segment in parse_segments(text)? {
      let address = segment.address;
      if within(address, layout.dram) || within(address, layout.iram) {
        program.ram.push((address, segment.bytes));
      } else if address >= layout.irom && ((address - layout.irom) as usize) < ROM_LIMIT {
        place(&mut program.irom, (address - layout.irom) as usize, &segment.bytes)?;
      } else if address >= layout.drom && ((address - layout.drom) as usize) < ROM_LIMIT {
        place(&mut program.drom, (address - layout.drom) as usize, &segment.bytes)?;
      } else {
        return Err(format!("Address 0x{address:08X} is outside flash and RAM"));
      }
    }
    if program.irom.is_empty() {
      return Err("No code at the flash start".into());
    }
    program.irom.resize(program.irom.len() + 4, 0);
    program.drom.resize(program.drom.len() + 4, 0);
    Ok(program)
  }

  pub fn family(&self) -> Family {
    self.family
  }
}

#[derive(Clone, Default)]
pub(crate) struct Gpio {
  pub out: u64,
  pub enable: u64,
  pub open: u64,
  pub pull: u64,
  pub level: u64,
  pub known: u64,
  pub rtc_out: bool,
  pub rtc_enable: bool,
}

#[derive(Clone)]
pub struct Esp {
  pub(crate) family: Family,
  pub(crate) program: Rc<Program>,
  pub(crate) dram: bus::Ram,
  pub(crate) iram: bus::Ram,
  pub(crate) ar: Vec<u32>,
  pub(crate) wb: usize,
  pub(crate) pc: u32,
  pub(crate) sar: u32,
  pub(crate) lbeg: u32,
  pub(crate) lend: u32,
  pub(crate) lcount: u32,
  pub(crate) ps: u32,
  pub(crate) br: u32,
  pub(crate) scompare1: u32,
  pub(crate) special: Vec<u32>,
  pub(crate) user: Vec<u32>,
  pub(crate) cycles: u64,
  hz: u64,
  pub(crate) ccount_offset: u32,
  pub(crate) ccompare: u32,
  pub(crate) compare_at: u64,
  pub(crate) interrupt: u32,
  pub(crate) intenable: u32,
  pub(crate) sleeping: bool,
  pub(crate) halted: bool,
  pub(crate) reason: String,
  pub(crate) gpio: Gpio,
  pub(crate) regs: BTreeMap<u32, u32>,
  pub(crate) rx: VecDeque<u8>,
  pub(crate) divider: u32,
  pub(crate) serial_out: Vec<u8>,
  drives: u128,
  quiet: u128,
  dirty: bool,
  events: Vec<PinEvent>,
}

impl Esp {
  pub fn new(program: Rc<Program>, hz: f64) -> Esp {
    let family = program.family;
    let layout = family.layout();
    let mut esp = Esp {
      family,
      dram: bus::Ram::new(layout.dram.1),
      iram: bus::Ram::new(layout.iram.1),
      program,
      ar: vec![0; 64],
      wb: 0,
      pc: 0,
      sar: 0,
      lbeg: 0,
      lend: 0,
      lcount: 0,
      ps: 0x1F,
      br: 0,
      scompare1: 0,
      special: vec![0; 256],
      user: vec![0; 256],
      cycles: 0,
      hz: if hz > 0.0 { hz as u64 } else { family.default_hz() as u64 },
      ccount_offset: 0,
      ccompare: 0,
      compare_at: 1 << 32,
      interrupt: 0,
      intenable: 0,
      sleeping: false,
      halted: false,
      reason: String::new(),
      gpio: Gpio::default(),
      regs: BTreeMap::new(),
      rx: VecDeque::new(),
      divider: UART_DIVIDER,
      serial_out: Vec::new(),
      drives: 0,
      quiet: 0,
      dirty: true,
      events: Vec::new(),
    };
    let segments: Vec<(u32, Vec<u8>)> = esp.program.ram.clone();
    for (address, bytes) in segments {
      for (index, byte) in bytes.iter().enumerate() {
        esp.store(address + index as u32, 1, *byte as u32);
      }
    }
    esp.pc = esp.program.entry;
    esp.drives = esp.pack();
    esp
  }

  pub fn pc(&self) -> u32 {
    self.pc
  }

  pub fn register(&self, index: u32) -> u32 {
    self.a(index)
  }

  pub fn halted(&self) -> bool {
    self.halted
  }

  pub(crate) fn layout(&self) -> &'static Layout {
    self.family.layout()
  }

  fn ticks(&self, cycles: u64) -> u64 {
    (cycles as u128 * 1_000_000_000_000u128 / self.hz as u128) as u64
  }

  fn cycles_at(&self, ticks: u64) -> u64 {
    (ticks as u128 * self.hz as u128).div_ceil(1_000_000_000_000u128) as u64
  }

  pub(crate) fn ccount(&self) -> u32 {
    (self.cycles as u32).wrapping_add(self.ccount_offset)
  }

  pub(crate) fn set_compare(&mut self, value: u32) {
    self.ccompare = value;
    let delta = value.wrapping_sub(self.ccount());
    self.compare_at = self.cycles + if delta == 0 { 1 << 32 } else { delta as u64 };
    self.interrupt &= !TIMER_INTERRUPT;
  }

  pub(crate) fn set_ccount(&mut self, value: u32) {
    self.ccount_offset = value.wrapping_sub(self.cycles as u32);
    let compare = self.ccompare;
    let pending = self.interrupt & TIMER_INTERRUPT;
    self.set_compare(compare);
    self.interrupt |= pending;
  }

  fn interrupt_ready(&self) -> bool {
    self.interrupt & self.intenable & LEVEL1_INTERRUPTS != 0 && self.ps & cpu::PS_EXCM == 0 && self.ps & cpu::PS_INTLEVEL == 0
  }

  fn take_interrupt(&mut self) {
    self.special[cpu::EPC1] = self.pc;
    self.special[cpu::EXCCAUSE] = 4;
    let vector = if self.ps & cpu::PS_UM != 0 { 0x340 } else { 0x300 };
    self.ps |= cpu::PS_EXCM;
    self.pc = self.special[cpu::VECBASE].wrapping_add(vector);
    self.sleeping = false;
  }

  fn tick_timer(&mut self) {
    if self.cycles >= self.compare_at {
      self.interrupt |= TIMER_INTERRUPT;
      self.compare_at += 1 << 32;
    }
  }

  pub fn step(&mut self, limit: u64) {
    if self.interrupt_ready() {
      self.take_interrupt();
      self.cycles += 3;
    } else if self.halted || self.sleeping {
      let wake = if self.halted { limit } else { self.compare_at.min(limit) };
      self.cycles = self.cycles.max(wake).max(self.cycles + 1);
    } else {
      self.cycles += self.execute();
    }
    self.tick_timer();
  }

  pub fn run_cycles(&mut self, until: u64) {
    while self.cycles < until {
      self.step(until);
    }
  }

  pub(crate) fn halt(&mut self, reason: &str) {
    if !self.halted {
      self.halted = true;
      self.reason = format!("{reason} at 0x{:08X}", self.pc);
    }
  }

  pub(crate) fn pin_drive(&self, pin: usize) -> Drive {
    let Some(&gpio) = self.layout().pins.get(pin) else { return Drive::Floating };
    let bit = 1u64 << gpio;
    let (enabled, high) = if self.family == Family::Esp8266 && gpio == 16 {
      (self.gpio.rtc_enable, self.gpio.rtc_out)
    } else {
      let input_only = self.family == Family::Esp32 && gpio >= 34;
      (self.gpio.enable & bit != 0 && !input_only, self.gpio.out & bit != 0)
    };
    let pulled = self.gpio.pull & bit != 0;
    let released = if pulled { Drive::PullUp } else { Drive::Floating };
    match (enabled, high) {
      (false, _) => released,
      (true, true) if self.gpio.open & bit != 0 => released,
      (true, true) => Drive::High,
      (true, false) => Drive::Low,
    }
  }

  pub(crate) fn input_level(&self, gpio: u8) -> bool {
    let bit = 1u64 << gpio;
    let pin = self.layout().pins.iter().position(|&item| item == gpio);
    match pin.map(|pin| self.pin_drive(pin)) {
      Some(Drive::High) => true,
      Some(Drive::Low) => false,
      _ if self.gpio.known & bit != 0 => self.gpio.level & bit != 0,
      _ => self.gpio.pull & bit != 0,
    }
  }

  pub(crate) fn inputs(&self) -> u64 {
    self.layout().pins.iter().fold(0, |bits, &gpio| if self.input_level(gpio) { bits | 1 << gpio } else { bits })
  }

  fn pack(&self) -> u128 {
    mcu_core::pack_drives(self.layout().pins.len(), |pin| self.pin_drive(pin))
  }

  pub(crate) fn pins_changed(&mut self) {
    let bits = self.pack();
    let changed = bits ^ self.drives;
    if changed == 0 {
      return;
    }
    self.drives = bits;
    if changed & !self.quiet != 0 {
      self.dirty = true;
    }
    if changed & self.quiet != 0 {
      let time = self.ticks(self.cycles);
      for pin in 0..self.layout().pins.len() {
        if changed >> (2 * pin) & 3 != 0 && self.quiet >> (2 * pin) & 3 != 0 {
          self.events.push(PinEvent { time, pin, drive: Drive::from_bits((bits >> (2 * pin)) as u64) });
        }
      }
    }
  }

  pub fn baud(&self) -> u32 {
    (APB_HZ / self.divider.max(1) as f64).round() as u32
  }
}

impl Core for Esp {
  fn stopped(&self) -> Option<String> {
    self.halted.then(|| self.reason.clone())
  }

  fn now(&self) -> u64 {
    self.ticks(self.cycles)
  }

  fn run(&mut self, until: u64, stop_on_change: bool) {
    let target = self.cycles_at(until);
    while self.cycles < target {
      self.step(target);
      if stop_on_change && self.take_drive_change() {
        return;
      }
    }
  }

  fn take_drive_change(&mut self) -> bool {
    std::mem::take(&mut self.dirty)
  }

  fn pin_count(&self) -> usize {
    self.layout().pins.len()
  }

  fn drive(&self, pin: usize) -> Drive {
    self.pin_drive(pin)
  }

  fn set_input(&mut self, pin: usize, value: Option<bool>) {
    let Some(&gpio) = self.layout().pins.get(pin) else { return };
    let bit = 1u64 << gpio;
    match value {
      Some(high) => {
        self.gpio.known |= bit;
        if high { self.gpio.level |= bit } else { self.gpio.level &= !bit }
      }
      None => self.gpio.known &= !bit,
    }
  }

  fn serial_input(&mut self, bytes: &[u8]) {
    self.rx.extend(bytes);
  }

  fn take_serial(&mut self) -> Vec<u8> {
    std::mem::take(&mut self.serial_out)
  }

  fn serial_baud(&self) -> Option<u32> {
    Some(self.baud())
  }

  fn set_quiet(&mut self, pins: u128) -> bool {
    self.quiet = (0..self.layout().pins.len()).filter(|pin| pins >> pin & 1 != 0).fold(0, |mask, pin| mask | 3 << (2 * pin));
    true
  }

  fn take_events(&mut self) -> Vec<PinEvent> {
    std::mem::take(&mut self.events)
  }
}
