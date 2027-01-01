mod bus;
mod center;
mod cpu;
mod dma;
mod fpu;
mod periph;

use std::collections::{BTreeMap, VecDeque};
use std::rc::Rc;

use mcu_core::{Core, Drive, PinEvent, parse_segments};

pub const FLASH_BASE: u32 = 0x0800_0000;
pub const RAM_BASE: u32 = 0x2000_0000;
pub const PIN_COUNT: usize = 35;
const SLEEP_CHUNK: u64 = 50_000_000;
pub(crate) const GPIO_WORDS: usize = 11;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Chip {
  f4: bool,
  flash_kb: usize,
  ram_kb: usize,
}

const fn chip(f4: bool, flash_kb: usize, ram_kb: usize) -> Chip {
  Chip { f4, flash_kb, ram_kb }
}

pub const F1_CHIPS: [Chip; 5] = [chip(false, 64, 20), chip(false, 128, 20), chip(false, 32, 10), chip(false, 32, 6), chip(false, 16, 4)];
pub const F4_CHIPS: [Chip; 7] = [chip(true, 256, 64), chip(true, 512, 96), chip(true, 512, 128), chip(true, 64, 32), chip(true, 512, 256), chip(true, 1536, 320), chip(true, 1536, 320)];

impl Chip {
  pub const STM32F103: Chip = F1_CHIPS[0];
  pub const STM32F401: Chip = F4_CHIPS[0];

  pub fn variant(self, index: f64) -> Chip {
    let chips: &[Chip] = if self.f4 { &F4_CHIPS } else { &F1_CHIPS };
    chips[(index.round().max(0.0) as usize).min(chips.len() - 1)]
  }

  pub fn largest(self) -> Chip {
    let chips: &[Chip] = if self.f4 { &F4_CHIPS } else { &F1_CHIPS };
    *chips.iter().max_by_key(|chip| chip.flash_kb).unwrap()
  }

  pub fn f4(self) -> bool {
    self.f4
  }

  fn flash(self) -> usize {
    self.flash_kb * 1024
  }

  fn ram(self) -> usize {
    self.ram_kb * 1024
  }

  fn flash_kb(self) -> u32 {
    self.flash_kb as u32
  }

  fn hsi(self) -> f64 {
    if self.f4 { 16e6 } else { 8e6 }
  }
}

pub struct Program {
  flash: Vec<u8>,
}

impl Program {
  pub fn from_hex(text: &str, chip: Chip) -> Result<Program, String> {
    let size = chip.flash();
    let mut flash = vec![0xFF; size];
    for segment in parse_segments(text)? {
      let start = if segment.address >= FLASH_BASE { segment.address - FLASH_BASE } else { segment.address } as usize;
      let end = start + segment.bytes.len();
      if segment.address >= 0x1FFF_0000 {
        continue;
      }
      if end > size {
        return Err(format!("Program does not fit in {} KB", size / 1024));
      }
      flash[start..end].copy_from_slice(&segment.bytes);
    }
    Ok(Program { flash })
  }

  pub fn from_bytes(bytes: &[u8], chip: Chip) -> Program {
    let mut flash = vec![0xFF; chip.flash()];
    flash[..bytes.len()].copy_from_slice(bytes);
    Program { flash }
  }
}

#[derive(Clone, Default)]
struct Timer {
  count: u32,
  synced: u64,
  prescale: u32,
  reference: [bool; 4],
  phase: u64,
  top: u32,
  compare: [u32; 4],
}

#[derive(Clone, Default)]
struct Uart {
  shifting: Option<(u8, u64)>,
  holding: Option<u8>,
  queue: VecDeque<u8>,
  dma: Option<usize>,
  incoming: VecDeque<u8>,
  next_receive: Option<u64>,
}

#[derive(Clone, Default)]
struct SysTick {
  next_zero: Option<u64>,
  step: u64,
  current: u32,
}

#[derive(Clone)]
pub struct Stm32 {
  chip: Chip,
  program: Rc<Program>,
  ram: Vec<u8>,
  r: [u32; 16],
  next: u32,
  other_sp: u32,
  n: bool,
  z: bool,
  c: bool,
  v: bool,
  q: bool,
  it: u8,
  ipsr: u32,
  primask: bool,
  faultmask: bool,
  basepri: u8,
  control: u32,
  s: [u32; 32],
  fpscr: u32,
  pending: u128,
  active: u128,
  enabled: u128,
  priority: [u8; 128],
  priority_split: u32,
  exclusive: bool,
  event: bool,
  sleeping: bool,
  locked: bool,
  fault: bool,
  time: u64,
  cycles: u64,
  cycle_ticks: u64,
  hse: f64,
  regs: BTreeMap<u32, u32>,
  gpio: [u32; 8 * GPIO_WORDS],
  known: [u16; 3],
  level: [u16; 3],
  analog: Vec<f64>,
  timers: [Timer; 5],
  systick: SysTick,
  uarts: [Uart; 3],
  adc_done: Option<u64>,
  adc_rank: usize,
  dma_reload: [u32; dma::STREAMS],
  cycle_base: u64,
  serial_out: Vec<u8>,
  drives: u128,
  drives_dirty: bool,
  wake_at: u64,
  quiet: u128,
  events: Vec<PinEvent>,
}

impl Stm32 {
  pub fn new(chip: Chip, program: Rc<Program>, hse: f64) -> Stm32 {
    let hse = if hse > 0.0 { hse } else if chip.f4() { 25e6 } else { 8e6 };
    let mut mcu = Stm32::blank(chip, program, hse);
    mcu.boot();
    mcu
  }

  fn blank(chip: Chip, program: Rc<Program>, hse: f64) -> Stm32 {
    Stm32 {
      chip,
      program,
      ram: vec![0; chip.ram()],
      r: [0; 16],
      next: 0,
      other_sp: 0,
      n: false,
      z: false,
      c: false,
      v: false,
      q: false,
      it: 0,
      ipsr: 0,
      primask: false,
      faultmask: false,
      basepri: 0,
      control: 0,
      s: [0; 32],
      fpscr: 0,
      pending: 0,
      active: 0,
      enabled: 0,
      priority: [0; 128],
      priority_split: 0,
      exclusive: false,
      event: false,
      sleeping: false,
      locked: false,
      fault: false,
      time: 0,
      cycles: 0,
      cycle_ticks: 1,
      hse,
      regs: BTreeMap::new(),
      gpio: [0; 8 * GPIO_WORDS],
      known: [0; 3],
      level: [0; 3],
      analog: vec![0.0; PIN_COUNT],
      timers: Default::default(),
      systick: SysTick::default(),
      uarts: Default::default(),
      adc_done: None,
      adc_rank: 0,
      dma_reload: [0; dma::STREAMS],
      cycle_base: 0,
      serial_out: Vec::new(),
      drives: 0,
      drives_dirty: false,
      wake_at: u64::MAX,
      quiet: 0,
      events: Vec::new(),
    }
  }

  fn boot(&mut self) {
    self.reset_registers();
    self.update_clock();
    self.r[13] = self.load32(0) & !3;
    self.r[14] = 0xFFFF_FFFF;
    self.r[15] = self.load32(4) & !1;
    self.emit_quiet(u128::MAX);
    self.drives = (self.drives & self.quiet) | (self.pack() & !self.quiet);
    self.drives_dirty = true;
  }

  fn reset(&mut self) {
    let mut fresh = Stm32::blank(self.chip, self.program.clone(), self.hse);
    fresh.time = self.time;
    fresh.cycles = self.cycles;
    fresh.known = self.known;
    fresh.level = self.level;
    fresh.analog = std::mem::take(&mut self.analog);
    fresh.serial_out = std::mem::take(&mut self.serial_out);
    fresh.quiet = self.quiet;
    fresh.drives = self.drives;
    fresh.events = std::mem::take(&mut self.events);
    *self = fresh;
    self.boot();
  }

  pub fn register(&self, index: usize) -> u32 {
    self.r[index]
  }

  pub fn read_memory(&mut self, address: u32) -> u32 {
    self.read32(address)
  }

  pub fn clock(&self) -> f64 {
    self.core_clock()
  }

  fn advance(&mut self, cycles: u32) {
    self.cycles += cycles as u64;
    self.time += cycles as u64 * self.cycle_ticks;
  }

  fn idle(&mut self, limit: u64) {
    let target = self.wake_at.min(limit).min(self.time + SLEEP_CHUNK);
    let cycles = target.saturating_sub(self.time).div_ceil(self.cycle_ticks).max(1);
    self.cycles += cycles;
    self.time += cycles * self.cycle_ticks;
  }

  pub fn step(&mut self, limit: u64) {
    if self.locked || (self.sleeping && !self.wakeup()) {
      self.idle(limit);
    } else {
      self.sleeping = false;
      if let Some(exception) = self.ready_exception() {
        let address = self.r[15];
        self.enter(exception, address);
        self.advance(12);
      } else {
        let address = self.r[15];
        let cycles = self.execute();
        if std::mem::take(&mut self.fault) {
          self.r[15] = address;
          self.hard_fault(address);
        }
        self.advance(cycles);
      }
    }
    if self.time >= self.wake_at {
      self.service_events();
    }
  }
}

impl Core for Stm32 {
  fn now(&self) -> u64 {
    self.time
  }

  fn run(&mut self, until: u64, stop_on_change: bool) {
    while self.time < until {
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
    let bits = self.pack() & !self.quiet;
    let changed = bits != self.drives & !self.quiet;
    self.drives = bits | (self.drives & self.quiet);
    changed
  }

  fn pin_count(&self) -> usize {
    PIN_COUNT
  }

  fn drive(&self, pin: usize) -> Drive {
    self.pin_drive(pin)
  }

  fn set_input(&mut self, pin: usize, value: Option<bool>) {
    self.external_input(pin, value);
  }

  fn digital_input(&self, pin: usize) -> bool {
    self.reads_digital(pin)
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

  fn set_quiet(&mut self, pins: u128) -> bool {
    self.quiet = (0..PIN_COUNT).filter(|pin| pins >> pin & 1 != 0).fold(0, |mask, pin| mask | 3 << (2 * pin));
    true
  }

  fn take_events(&mut self) -> Vec<PinEvent> {
    std::mem::take(&mut self.events)
  }
}

