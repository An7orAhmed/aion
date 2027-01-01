use mcu_core::{Drive, PinEvent, pack_drives, period};

use crate::{PIN_COUNT, Stm32};

const SYSTICK_RELOAD: u32 = 0xE000_E014;
const ADC_TICKS: u64 = 2_000_000;
const MANAGED_IRQS: [u32; 18] = [6, 7, 8, 9, 10, 18, 23, 24, 25, 27, 28, 29, 30, 37, 38, 39, 40, 50];
const SAMPLE_CYCLES: [f64; 8] = [3.0, 15.0, 28.0, 56.0, 84.0, 112.0, 144.0, 480.0];
const BREAK_PIN: usize = 28;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
  Input,
  Output,
  Alternate,
  Analog,
}

#[derive(Clone, Copy)]
enum Source {
  Channel(usize, usize),
  Complement(usize, usize),
  Transmit(usize),
}

enum Block {
  Rcc(u32),
  Gpio(usize, u32),
  Timer(usize, u32),
  Usart(usize, u32),
  Adc(u32),
  Dma(u32),
  Exti(u32),
  Pwr(u32),
  Other,
}

use Source::{Channel, Complement, Transmit};

const F1_SOURCES: [(usize, &[Source]); 20] = [
  (29, &[Complement(0, 0)]),
  (30, &[Complement(0, 1)]),
  (31, &[Complement(0, 2)]),
  (0, &[Channel(1, 0)]),
  (1, &[Channel(1, 1)]),
  (2, &[Transmit(1), Channel(1, 2)]),
  (3, &[Channel(1, 3)]),
  (6, &[Channel(2, 0)]),
  (7, &[Channel(2, 1)]),
  (8, &[Channel(0, 0)]),
  (9, &[Transmit(0), Channel(0, 1)]),
  (10, &[Channel(0, 2)]),
  (11, &[Channel(0, 3)]),
  (16, &[Channel(2, 2)]),
  (17, &[Channel(2, 3)]),
  (22, &[Channel(3, 0)]),
  (23, &[Channel(3, 1)]),
  (24, &[Channel(3, 2)]),
  (25, &[Channel(3, 3)]),
  (26, &[Transmit(2)]),
];

const F4_SOURCES: [(usize, u32, Source); 36] = [
  (29, 1, Complement(0, 0)),
  (30, 1, Complement(0, 1)),
  (31, 1, Complement(0, 2)),
  (7, 1, Complement(0, 0)),
  (16, 1, Complement(0, 1)),
  (17, 1, Complement(0, 2)),
  (8, 1, Channel(0, 0)),
  (9, 1, Channel(0, 1)),
  (10, 1, Channel(0, 2)),
  (11, 1, Channel(0, 3)),
  (0, 1, Channel(1, 0)),
  (1, 1, Channel(1, 1)),
  (2, 1, Channel(1, 2)),
  (3, 1, Channel(1, 3)),
  (5, 1, Channel(1, 0)),
  (15, 1, Channel(1, 0)),
  (19, 1, Channel(1, 1)),
  (26, 1, Channel(1, 2)),
  (6, 2, Channel(2, 0)),
  (7, 2, Channel(2, 1)),
  (16, 2, Channel(2, 2)),
  (17, 2, Channel(2, 3)),
  (20, 2, Channel(2, 0)),
  (21, 2, Channel(2, 1)),
  (22, 2, Channel(3, 0)),
  (23, 2, Channel(3, 1)),
  (24, 2, Channel(3, 2)),
  (25, 2, Channel(3, 3)),
  (0, 2, Channel(4, 0)),
  (1, 2, Channel(4, 1)),
  (2, 2, Channel(4, 2)),
  (3, 2, Channel(4, 3)),
  (9, 7, Transmit(0)),
  (22, 7, Transmit(0)),
  (2, 7, Transmit(1)),
  (11, 8, Transmit(2)),
];

fn location(pin: usize) -> (usize, u32) {
  match pin {
    0..16 => (0, pin as u32),
    16..32 => (1, pin as u32 - 16),
    _ => (2, pin as u32 - 19),
  }
}

fn pin_at(port: usize, bit: u32) -> Option<usize> {
  match port {
    0 | 1 => Some(port * 16 + bit as usize),
    2 if bit >= 13 => Some(bit as usize + 19),
    _ => None,
  }
}

fn ahb_divider(code: u32) -> f64 {
  if code < 8 { 1.0 } else { [2.0, 4.0, 8.0, 16.0, 64.0, 128.0, 256.0, 512.0][code as usize - 8] }
}

fn apb_divider(code: u32) -> f64 {
  if code < 4 { 1.0 } else { (1u32 << (code - 3)) as f64 }
}

impl Stm32 {
  fn rcc_base(&self) -> u32 {
    if self.chip.f4() { 0x4002_3800 } else { 0x4002_1000 }
  }

  fn cfgr(&self) -> u32 {
    self.reg(self.rcc_base() + if self.chip.f4() { 8 } else { 4 })
  }

  fn gpio_base(&self, port: usize) -> u32 {
    (if self.chip.f4() { 0x4002_0000 } else { 0x4001_0800 }) + 0x400 * port as u32
  }

  fn timer_base(&self, index: usize) -> Option<u32> {
    match (index, self.chip.f4()) {
      (0, false) => Some(0x4001_2C00),
      (0, true) => Some(0x4001_0000),
      (1..=3, _) => Some(0x4000_0000 + 0x400 * (index as u32 - 1)),
      (4, true) => Some(0x4000_0C00),
      _ => None,
    }
  }

  fn uart_base(&self, index: usize) -> u32 {
    if self.chip.f4() { [0x4001_1000, 0x4000_4400, 0x4001_1400][index] } else { [0x4001_3800, 0x4000_4400, 0x4000_4800][index] }
  }

  fn adc_base(&self) -> u32 {
    if self.chip.f4() { 0x4001_2000 } else { 0x4001_2400 }
  }

  fn exti_base(&self) -> u32 {
    if self.chip.f4() { 0x4001_3C00 } else { 0x4001_0400 }
  }

  fn exticr_base(&self) -> u32 {
    if self.chip.f4() { 0x4001_3808 } else { 0x4001_0008 }
  }

  pub(crate) fn reset_registers(&mut self) {
    let rcc = self.rcc_base();
    self.set_reg(rcc, 0x83);
    if self.chip.f4() {
      self.set_reg(rcc + 4, 0x2400_3010);
      self.set_reg(rcc + 0x74, 0x0E00_0000);
      self.set_reg(0x4002_0000, 0xA800_0000);
      self.set_reg(0x4002_0008, 0x0C00_0000);
      self.set_reg(0x4002_000C, 0x6400_0000);
      self.set_reg(0x4002_0400, 0x280);
      self.set_reg(0x4002_0408, 0xC0);
      self.set_reg(0x4002_040C, 0x100);
    } else {
      self.set_reg(rcc + 0x14, 0x14);
      self.set_reg(rcc + 0x24, 0x0C00_0000);
      for port in 0..5 {
        let base = self.gpio_base(port);
        self.set_reg(base, 0x4444_4444);
        self.set_reg(base + 4, 0x4444_4444);
      }
    }
    for index in 0..5 {
      if let Some(base) = self.timer_base(index) {
        self.set_reg(base + 0x2C, self.timer_max(index));
      }
    }
    for index in 0..3 {
      let base = self.uart_base(index);
      self.set_reg(base, 0xC0);
    }
  }

  pub(crate) fn core_clock(&self) -> f64 {
    let cfgr = self.cfgr();
    let system = match (cfgr >> 2) & 3 {
      1 => self.hse,
      2 => self.pll_clock(),
      _ => self.chip.hsi(),
    };
    system / ahb_divider((cfgr >> 4) & 0xF)
  }

  fn pll_clock(&self) -> f64 {
    if self.chip.f4() {
      let config = self.reg(self.rcc_base() + 4);
      let input = if config & 1 << 22 != 0 { self.hse } else { self.chip.hsi() };
      let divider = (config & 0x3F).max(2) as f64;
      let multiplier = ((config >> 6) & 0x1FF) as f64;
      let post = (((config >> 16) & 3) + 1) as f64 * 2.0;
      input / divider * multiplier / post
    } else {
      let cfgr = self.cfgr();
      let input = if cfgr & 1 << 16 != 0 { self.hse / if cfgr & 1 << 17 != 0 { 2.0 } else { 1.0 } } else { self.chip.hsi() / 2.0 };
      input * (((cfgr >> 18) & 0xF) + 2).min(16) as f64
    }
  }

  fn bus_clock(&self, high_speed: bool) -> (f64, f64) {
    let cfgr = self.cfgr();
    let shift = match (self.chip.f4(), high_speed) {
      (false, false) => 8,
      (false, true) => 11,
      (true, false) => 10,
      (true, true) => 13,
    };
    let divider = apb_divider((cfgr >> shift) & 7);
    (self.core_clock() / divider, divider)
  }

  fn timer_clock(&self, index: usize) -> f64 {
    let (clock, divider) = self.bus_clock(index == 0);
    if divider > 1.0 { clock * 2.0 } else { clock }
  }

  pub(crate) fn timer_max(&self, index: usize) -> u32 {
    if self.chip.f4() && (index == 1 || index == 4) { u32::MAX } else { 0xFFFF }
  }

  fn timer_tick(&self, index: usize) -> u64 {
    let scale = self.timers[index].prescale as f64 + 1.0;
    (scale * 1e12 / self.timer_clock(index)).round().max(1.0) as u64
  }

  pub(crate) fn update_clock(&mut self) {
    let ticks = period(self.core_clock());
    if ticks != self.cycle_ticks {
      for index in 0..5 {
        self.sync_timer(index);
      }
      self.cycle_ticks = ticks;
      self.systick_restart();
    }
  }

  pub(crate) fn systick_current(&self) -> u32 {
    match self.systick.next_zero {
      Some(zero) if self.time < zero => (zero - self.time).div_ceil(self.systick.step) as u32,
      Some(_) => 0,
      None => self.systick.current,
    }
  }

  pub(crate) fn systick_restart(&mut self) {
    self.systick.current = self.systick_current();
    let control = self.reg(crate::bus::SYSTICK);
    let clock = if control & 4 != 0 { self.core_clock() } else { self.core_clock() / 8.0 };
    self.systick.step = period(clock);
    self.systick.next_zero = (control & 1 != 0).then(|| {
      let counts = if self.systick.current == 0 { self.reg(SYSTICK_RELOAD) as u64 + 1 } else { self.systick.current as u64 };
      self.time + counts * self.systick.step
    });
    self.reschedule();
  }

  fn service_systick(&mut self) {
    let Some(mut zero) = self.systick.next_zero else { return };
    if self.time < zero {
      return;
    }
    let control = self.reg(crate::bus::SYSTICK);
    self.set_reg(crate::bus::SYSTICK, control | 0x1_0000);
    if control & 2 != 0 {
      self.pend(15);
    }
    let reload = self.reg(SYSTICK_RELOAD) as u64;
    if reload == 0 {
      self.systick.next_zero = None;
      self.systick.current = 0;
      return;
    }
    let span = (reload + 1) * self.systick.step;
    zero += span;
    if zero <= self.time {
      zero += (self.time - zero) / span * span + span;
    }
    self.systick.next_zero = Some(zero);
  }

  fn pin_config(&self, pin: usize) -> (Mode, bool, Option<bool>) {
    let (port, bit) = location(pin);
    let base = self.gpio_base(port);
    if self.chip.f4() {
      let mode = match (self.reg(base) >> (2 * bit)) & 3 {
        0 => Mode::Input,
        1 => Mode::Output,
        2 => Mode::Alternate,
        _ => Mode::Analog,
      };
      let open_drain = self.reg(base + 4) >> bit & 1 != 0;
      let pull = match (self.reg(base + 0xC) >> (2 * bit)) & 3 {
        1 => Some(true),
        2 => Some(false),
        _ => None,
      };
      (mode, open_drain, pull)
    } else {
      let nibble = self.reg(base + 4 * (bit / 8)) >> (4 * (bit % 8)) & 0xF;
      let config = nibble >> 2;
      if nibble & 3 == 0 {
        match config {
          0 => (Mode::Analog, false, None),
          2 => (Mode::Input, false, Some(self.reg(base + 0xC) >> bit & 1 != 0)),
          _ => (Mode::Input, false, None),
        }
      } else {
        (if config & 2 != 0 { Mode::Alternate } else { Mode::Output }, config & 1 != 0, None)
      }
    }
  }

  fn odr_offset(&self) -> u32 {
    if self.chip.f4() { 0x14 } else { 0xC }
  }

  pub(crate) fn reads_digital(&self, pin: usize) -> bool {
    pin >= PIN_COUNT || self.pin_config(pin).0 != Mode::Analog
  }

  pub(crate) fn pin_drive(&self, pin: usize) -> Drive {
    let (mode, open_drain, pull) = self.pin_config(pin);
    let level = match mode {
      Mode::Analog => return Drive::Floating,
      Mode::Input => None,
      Mode::Output => {
        let (port, bit) = location(pin);
        Some(self.reg(self.gpio_base(port) + self.odr_offset()) >> bit & 1 != 0)
      }
      Mode::Alternate => self.af_level(pin),
    };
    match level {
      Some(false) => Drive::Low,
      Some(true) if !open_drain => Drive::High,
      _ if pull == Some(true) => Drive::PullUp,
      _ => Drive::Floating,
    }
  }

  pub(crate) fn emit_quiet(&mut self, pins: u128) {
    let mut mask = pins & self.quiet;
    while mask != 0 {
      let pin = (mask.trailing_zeros() / 2) as usize;
      mask &= !(3 << (2 * pin));
      let code = pack_drives(1, |_| self.pin_drive(pin));
      if (self.drives >> (2 * pin)) & 3 != code {
        self.drives = (self.drives & !(3 << (2 * pin))) | code << (2 * pin);
        self.events.push(PinEvent { time: self.time, pin, drive: self.pin_drive(pin) });
      }
    }
  }

  pub(crate) fn pack(&self) -> u128 {
    pack_drives(PIN_COUNT, |pin| if self.quiet >> (2 * pin) & 3 != 0 { Drive::Floating } else { self.pin_drive(pin) })
  }

  fn af_level(&self, pin: usize) -> Option<bool> {
    if self.chip.f4() {
      let (port, bit) = location(pin);
      let function = self.reg(self.gpio_base(port) + 0x20 + 4 * (bit / 8)) >> (4 * (bit % 8)) & 0xF;
      F4_SOURCES.iter().filter(|(at, af, _)| *at == pin && *af == function).find_map(|(_, _, source)| self.source_level(*source))
    } else {
      let (_, sources) = F1_SOURCES.iter().find(|(at, _)| *at == pin)?;
      sources.iter().find_map(|source| self.source_level(*source))
    }
  }

  fn source_level(&self, source: Source) -> Option<bool> {
    match source {
      Source::Transmit(index) => (self.reg(self.uart_base(index) + 0xC) & 0x2008 == 0x2008).then_some(true),
      Source::Channel(index, channel) => self.channel_level(index, channel, false),
      Source::Complement(index, channel) => self.channel_level(index, channel, true),
    }
  }

  fn channel_level(&self, index: usize, channel: usize, complementary: bool) -> Option<bool> {
    let base = self.timer_base(index)?;
    if self.center_aligned(base) {
      return self.center_level(index, base, channel, complementary);
    }
    let enable = self.reg(base + 0x20) >> (4 * channel);
    let both = enable & 5 == 5;
    let (on, polarity) = if complementary { (enable & 4 != 0, enable & 8 != 0) } else { (enable & 1 != 0, enable & 2 != 0) };
    if !on || (index == 0 && self.reg(base + 0x44) & 0x8000 == 0) {
      return None;
    }
    let mode_register = self.reg(base + 0x18 + 4 * (channel as u32 / 2)) >> (8 * (channel % 2));
    if mode_register & 3 != 0 {
      return None;
    }
    let count = self.timers[index].count;
    let compare = self.reg(base + 0x34 + 4 * channel as u32);
    let reference = match (mode_register >> 4) & 7 {
      4 => false,
      5 => true,
      6 => count < compare,
      7 => count >= compare,
      _ => self.timers[index].reference[channel],
    };
    Some((reference ^ (complementary && both)) ^ polarity)
  }

  fn input_bit(&self, pin: usize) -> bool {
    let (port, bit) = location(pin);
    if self.known[port] >> bit & 1 != 0 {
      return self.level[port] >> bit & 1 != 0;
    }
    matches!(self.pin_drive(pin), Drive::High | Drive::PullUp)
  }

  fn input_register(&self, port: usize) -> u32 {
    (0..16).fold(0, |value, bit| match pin_at(port, bit) {
      Some(pin) if self.input_bit(pin) => value | 1 << bit,
      _ => value,
    })
  }

  pub(crate) fn external_input(&mut self, pin: usize, value: Option<bool>) {
    if pin >= PIN_COUNT {
      return;
    }
    let (port, bit) = location(pin);
    let before = self.input_bit(pin);
    match value {
      Some(level) => {
        self.known[port] |= 1 << bit;
        if level {
          self.level[port] |= 1 << bit;
        } else {
          self.level[port] &= !(1 << bit);
        }
      }
      None => self.known[port] &= !(1 << bit),
    }
    let after = self.input_bit(pin);
    if before == after {
      return;
    }
    if pin == BREAK_PIN {
      self.break_input();
    }
    let source = self.reg(self.exticr_base() + 4 * (bit / 4)) >> (4 * (bit % 4)) & 0xF;
    if source as usize != port {
      return;
    }
    let exti = self.exti_base();
    let edges = self.reg(exti + if after { 8 } else { 0xC });
    if edges >> bit & 1 != 0 {
      let pending = self.reg(exti + 0x14);
      self.set_reg(exti + 0x14, pending | 1 << bit);
      self.update_irqs();
    }
  }

  fn uart_clock(&self, index: usize) -> f64 {
    let high_speed = index == 0 || (index == 2 && self.chip.f4());
    self.bus_clock(high_speed).0
  }

  fn uart_baud(&self, index: usize) -> f64 {
    let base = self.uart_base(index);
    let divider = self.reg(base + 8);
    let divider = if self.reg(base + 0xC) & 0x8000 != 0 { (divider >> 4) * 8 + (divider & 7) } else { divider };
    if divider == 0 { 9600.0 } else { self.uart_clock(index) / divider as f64 }
  }

  fn byte_ticks(&self, index: usize) -> u64 {
    period(self.uart_baud(index)) * 10
  }

  fn console_uart(&self) -> Option<usize> {
    (0..3).find(|&index| self.reg(self.uart_base(index) + 0xC) & 0x2008 == 0x2008)
  }

  pub(crate) fn console_baud(&self) -> Option<u32> {
    self.console_uart().map(|index| self.uart_baud(index).round() as u32)
  }

  pub(crate) fn receive(&mut self, bytes: &[u8]) {
    let index = self.console_uart().unwrap_or(0);
    self.uarts[index].incoming.extend(bytes.iter().copied());
    if self.uarts[index].next_receive.is_none() && !self.uarts[index].incoming.is_empty() {
      self.uarts[index].next_receive = Some(self.time + self.byte_ticks(index));
    }
    self.reschedule();
  }

  fn uart_status(&self, index: usize) -> u32 {
    let status = self.reg(self.uart_base(index));
    (status & !0x80) | if self.uarts[index].holding.is_none() { 0x80 } else { 0 }
  }

  fn uart_write(&mut self, index: usize, offset: u32, value: u32) {
    let base = self.uart_base(index);
    match offset {
      0 => {
        let status = self.reg(base);
        self.set_reg(base, status & (value | !0x360));
      }
      4 => {
        if self.reg(base + 0xC) & 0x2008 != 0x2008 {
          return;
        }
        let status = self.reg(base);
        self.set_reg(base, status & !0x40);
        let byte = value as u8;
        if self.uarts[index].shifting.is_none() {
          self.uarts[index].shifting = Some((byte, self.time + self.byte_ticks(index)));
        } else {
          self.uarts[index].holding = Some(byte);
        }
      }
      _ => self.set_reg(base + offset, value),
    }
  }

  fn service_uarts(&mut self) {
    for index in 0..3 {
      let base = self.uart_base(index);
      if let Some((byte, done)) = self.uarts[index].shifting
        && self.time >= done
      {
        self.serial_out.push(byte);
        self.uart_next(index, done);
        if self.uarts[index].shifting.is_none() {
          let status = self.reg(base);
          self.set_reg(base, status | 0x40);
        }
      }
      if self.uarts[index].next_receive.is_some_and(|due| self.time >= due) {
        if let Some(byte) = self.uarts[index].incoming.pop_front()
          && self.reg(base + 0xC) & 0x2004 == 0x2004
        {
          let status = self.reg(base);
          if status & 0x20 != 0 {
            self.set_reg(base, status | 0x08);
          } else {
            self.set_reg(base + 4, byte as u32);
            self.set_reg(base, status | 0x20);
          }
        }
        self.uarts[index].next_receive = (!self.uarts[index].incoming.is_empty()).then(|| self.time + self.byte_ticks(index));
      }
    }
  }

  fn sync_timer(&mut self, index: usize) {
    let Some(base) = self.timer_base(index) else { return };
    let control = self.reg(base);
    if control & 1 == 0 {
      self.timers[index].synced = self.time;
      return;
    }
    let tick = self.timer_tick(index);
    let synced = self.timers[index].synced;
    if self.time < synced + tick {
      return;
    }
    let elapsed = (self.time - synced) / tick;
    self.timers[index].synced = synced + elapsed * tick;
    if self.center_aligned(base) {
      let flags = self.center_advance(index, base, elapsed);
      if flags & 1 != 0 {
        self.timers[index].prescale = self.reg(base + 0x28) & 0xFFFF;
        self.timer_trigger(index, base);
      }
      let status = self.reg(base + 0x10);
      self.set_reg(base + 0x10, status | flags);
      return;
    }
    let max = self.timer_max(index) as u64;
    let top = self.reg(base + 0x2C) as u64 & max;
    let compares: [u64; 4] = std::array::from_fn(|channel| self.reg(base + 0x34 + 4 * channel as u32) as u64);
    let modes: [u32; 4] = std::array::from_fn(|channel| self.reg(base + 0x18 + 4 * (channel as u32 / 2)) >> (8 * (channel % 2) + 4) & 7);
    let mut reference = self.timers[index].reference;
    let mut count = self.timers[index].count as u64;
    let mut remaining = elapsed;
    let mut flags = 0u32;
    let mut stopped = false;
    let matched = |flags: &mut u32, from: u64, to: u64, reference: &mut [bool; 4]| {
      for channel in 0..4 {
        if compares[channel] >= from && compares[channel] <= to {
          *flags |= 2 << channel;
          match modes[channel] {
            1 => reference[channel] = true,
            2 => reference[channel] = false,
            3 => reference[channel] = !reference[channel],
            _ => {}
          }
        }
      }
    };
    loop {
      let wrap_at = if count <= top { top } else { max };
      let to_wrap = wrap_at - count + 1;
      if remaining < to_wrap {
        matched(&mut flags, count + 1, count + remaining, &mut reference);
        count += remaining;
        break;
      }
      matched(&mut flags, count + 1, wrap_at, &mut reference);
      remaining -= to_wrap;
      count = 0;
      flags |= 1;
      self.timers[index].prescale = self.reg(base + 0x28) & 0xFFFF;
      matched(&mut flags, 0, 0, &mut reference);
      if control & 8 != 0 {
        stopped = true;
        break;
      }
      remaining %= top + 1;
    }
    if stopped {
      self.set_reg(base, control & !1);
    }
    if flags & 1 != 0 {
      self.timer_trigger(index, base);
    }
    self.timers[index].count = count as u32;
    self.timers[index].reference = reference;
    let status = self.reg(base + 0x10);
    self.set_reg(base + 0x10, status | flags);
  }

  fn timer_next(&self, index: usize) -> Option<u64> {
    let base = self.timer_base(index)?;
    if self.reg(base) & 1 == 0 {
      return None;
    }
    if self.center_aligned(base) {
      return Some(self.timers[index].synced + self.center_next(index, base) * self.timer_tick(index));
    }
    let max = self.timer_max(index) as u64;
    let top = self.reg(base + 0x2C) as u64 & max;
    let count = self.timers[index].count as u64;
    let wrap_at = if count <= top { top } else { max };
    let steps = (0..4)
      .map(|channel| self.reg(base + 0x34 + 4 * channel) as u64)
      .filter(|&compare| compare > count && compare <= wrap_at)
      .map(|compare| compare - count)
      .fold(wrap_at - count + 1, u64::min);
    Some(self.timers[index].synced + steps * self.timer_tick(index))
  }

  fn timer_write(&mut self, index: usize, offset: u32, value: u32) {
    let Some(base) = self.timer_base(index) else { return };
    self.sync_timer(index);
    match offset {
      0x10 => {
        let status = self.reg(base + 0x10);
        self.set_reg(base + 0x10, status & value);
      }
      0x14 => {
        let status = self.reg(base + 0x10);
        self.set_reg(base + 0x10, status | (value & 0x5F));
        if value & 1 != 0 {
          self.timers[index].count = 0;
          self.timers[index].phase = 0;
          self.timers[index].prescale = self.reg(base + 0x28) & 0xFFFF;
          self.timers[index].synced = self.time;
          self.center_load(index, base);
        }
        if value & 0x80 != 0 && index == 0 {
          let bdtr = self.reg(base + 0x44);
          self.set_reg(base + 0x44, bdtr & !0x8000);
        }
      }
      0x24 => {
        self.timers[index].count = value & self.timer_max(index);
        self.timers[index].phase = (value & self.timer_max(index)) as u64;
      }
      0x2C if self.reg(base) & 0x80 == 0 => {
        self.set_reg(base + offset, value);
        self.center_load(index, base);
      }
      0x34..=0x40 => {
        self.set_reg(base + offset, value);
        let channel = (offset - 0x34) / 4;
        let preload = self.reg(base + 0x18 + 4 * (channel / 2)) >> (8 * (channel % 2) + 3) & 1 != 0;
        if !preload {
          self.timers[index].compare[channel as usize] = value;
        }
      }
      0 => {
        let before = self.reg(base);
        self.set_reg(base, value);
        if before & 1 == 0 && value & 1 != 0 {
          self.timers[index].synced = self.time;
          if self.timers[index].top == 0 {
            self.center_load(index, base);
          }
        }
      }
      _ => self.set_reg(base + offset, value),
    }
  }

  fn timer_trigger(&mut self, index: usize, base: u32) {
    if self.reg(base + 4) >> 4 & 7 != 2 {
      return;
    }
    let source = match (self.chip.f4(), index) {
      (true, 1) => 6,
      (true, 2) => 8,
      (false, 2) => 4,
      _ => return,
    };
    let adc = self.adc_base();
    let control = self.reg(adc + 8);
    let (edge, select) = if self.chip.f4() { (control >> 28 & 3, control >> 24 & 0xF) } else { (control >> 20 & 1, control >> 17 & 7) };
    if control & 1 != 0 && edge != 0 && select == source && self.adc_done.is_none() {
      self.adc_start();
    }
  }

  fn break_input(&mut self) {
    let Some(base) = self.timer_base(0) else { return };
    let bdtr = self.reg(base + 0x44);
    if bdtr & 0x1000 == 0 {
      return;
    }
    let level = self.input_bit(BREAK_PIN);
    if level == (bdtr & 0x2000 != 0) {
      self.sync_timer(0);
      self.set_reg(base + 0x44, bdtr & !0x8000);
      let status = self.reg(base + 0x10);
      self.set_reg(base + 0x10, status | 0x80);
      self.drives_dirty = true;
      self.update_irqs();
      self.reschedule();
    }
  }

  fn adc_write(&mut self, offset: u32, value: u32) {
    let base = self.adc_base();
    match offset {
      0 => {
        let status = self.reg(base);
        self.set_reg(base, status & value);
      }
      8 => {
        let before = self.reg(base + 8);
        let start = if self.chip.f4() {
          value & 1 != 0 && value & 1 << 30 != 0
        } else {
          value & 1 << 22 != 0 || (before & 1 != 0 && value & 1 != 0 && value & 0xC == 0 && (before ^ value) & !(1 << 22) == 0)
        };
        self.set_reg(base + 8, value & !(1 << 30 | 1 << 22 | 0xC));
        if start {
          self.adc_start();
        }
      }
      _ => self.set_reg(base + offset, value),
    }
  }

  fn channel_volts(&self, channel: u32) -> f64 {
    match channel {
      0..=7 => self.analog[channel as usize],
      8 | 9 => self.analog[channel as usize + 8],
      16 | 18 => if self.chip.f4() { 0.76 } else { 1.43 },
      17 => 1.2,
      _ => 0.0,
    }
  }

  fn adc_channel(&self, rank: usize) -> u32 {
    let base = self.adc_base();
    let register = match rank {
      0..6 => 0x34,
      6..12 => 0x30,
      _ => 0x2C,
    };
    self.reg(base + register) >> (5 * (rank % 6)) & 0x1F
  }

  fn adc_length(&self) -> usize {
    let base = self.adc_base();
    if self.reg(base + 4) & 0x100 == 0 { 1 } else { ((self.reg(base + 0x2C) >> 20 & 0xF) + 1) as usize }
  }

  fn conversion_ticks(&self) -> u64 {
    if !self.chip.f4() {
      return ADC_TICKS;
    }
    let base = self.adc_base();
    let channel = self.adc_channel(self.adc_rank);
    let (register, slot) = if channel >= 10 { (0x0C, channel - 10) } else { (0x10, channel) };
    let code = self.reg(base + register) >> (3 * slot) & 7;
    let prescale = 2.0 * ((self.reg(base + 0x304) >> 16 & 3) + 1) as f64;
    let clock = self.bus_clock(true).0 / prescale;
    period(clock / (SAMPLE_CYCLES[code as usize] + 12.0))
  }

  pub(crate) fn adc_start(&mut self) {
    let base = self.adc_base();
    let status = self.reg(base);
    self.set_reg(base, status | 0x10);
    self.adc_rank = 0;
    self.adc_done = Some(self.time + self.conversion_ticks());
  }

  fn finish_conversion(&mut self) {
    let base = self.adc_base();
    let channel = self.adc_channel(self.adc_rank);
    let shift = if self.chip.f4() { 2 * ((self.reg(base + 4) >> 24) & 3) } else { 0 };
    let code = ((self.channel_volts(channel) / 3.3 * 4095.0).round().clamp(0.0, 4095.0) as u32) >> shift;
    let control = self.reg(base + 8);
    let value = if control & 1 << 11 != 0 { code << 4 } else { code };
    self.set_reg(base + 0x4C, value);
    let last = self.adc_rank + 1 >= self.adc_length();
    let status = self.reg(base);
    let each = !self.chip.f4() || control & 1 << 10 != 0;
    if each || last {
      self.set_reg(base, status | 2);
    }
    if control & 0x100 != 0
      && let Some(stream) = (if self.chip.f4() { self.dma_stream_for(base + 0x4C, true) } else { None })
    {
      self.dma_store(stream, value);
    }
    if !last {
      self.adc_rank += 1;
      self.adc_done = Some(self.time + self.conversion_ticks());
    } else if control & 3 == 3 {
      self.adc_rank = 0;
      self.adc_done = Some(self.time + self.conversion_ticks());
    }
  }

  pub(crate) fn dma_started(&mut self, stream: usize) {
    let peripheral = self.reg(crate::dma::stream_base(stream) + 8);
    let control = self.reg(crate::dma::stream_base(stream));
    if control >> 6 & 3 != 1 {
      return;
    }
    let Some(index) = (0..3).find(|&index| self.uart_base(index) + 4 == peripheral) else { return };
    let bytes = self.dma_read_block(stream);
    let base = self.uart_base(index);
    if self.reg(base + 0xC) & 0x2008 != 0x2008 || bytes.is_empty() {
      self.dma_finish(stream);
      return;
    }
    let status = self.reg(base);
    self.set_reg(base, status & !0x40);
    self.uarts[index].queue.extend(bytes);
    self.uarts[index].dma = Some(stream);
    if self.uarts[index].shifting.is_none() {
      self.uart_next(index, self.time);
    }
  }

  fn uart_next(&mut self, index: usize, from: u64) {
    let ticks = self.byte_ticks(index);
    let next = self.uarts[index].holding.take().or_else(|| self.uarts[index].queue.pop_front());
    self.uarts[index].shifting = next.map(|byte| (byte, from + ticks));
    if let Some(stream) = self.uarts[index].dma {
      let left = self.uarts[index].queue.len() as u32;
      self.set_reg(crate::dma::stream_base(stream) + 4, left);
      if left == 0 {
        self.uarts[index].dma = None;
        self.dma_finish(stream);
      }
    }
  }

  pub(crate) fn service_events(&mut self) {
    self.service_systick();
    for index in 0..5 {
      self.sync_timer(index);
    }
    if self.adc_done.is_some_and(|done| self.time >= done) {
      self.adc_done = None;
      self.finish_conversion();
    }
    self.service_uarts();
    self.drives_dirty |= self.timer_outputs_live();
    self.update_irqs();
    self.reschedule();
  }

  fn timer_outputs_live(&self) -> bool {
    (0..5).filter_map(|index| self.timer_base(index)).any(|base| self.reg(base) & 1 != 0 && self.reg(base + 0x20) & 0x5555 != 0)
  }

  fn reschedule(&mut self) {
    let mut wake = self.systick.next_zero.unwrap_or(u64::MAX).min(self.adc_done.unwrap_or(u64::MAX));
    for uart in &self.uarts {
      if let Some((_, done)) = uart.shifting {
        wake = wake.min(done);
      }
      if let Some(due) = uart.next_receive {
        wake = wake.min(due);
      }
    }
    for index in 0..5 {
      if let Some(next) = self.timer_next(index) {
        wake = wake.min(next);
      }
    }
    self.wake_at = wake;
  }

  pub(crate) fn update_irqs(&mut self) {
    let mut asserted = 0u128;
    let mut raise = |irq: u32, on: bool| {
      if on {
        asserted |= 1 << (16 + irq);
      }
    };
    for (index, irq) in [25, 28, 29, 30, 50].into_iter().enumerate() {
      let Some(base) = self.timer_base(index) else { continue };
      let active = self.reg(base + 0x10) & self.reg(base + 0xC) & 0x5F;
      if index == 0 {
        raise(25, active & 1 != 0);
        raise(27, active & 0x1E != 0);
        raise(24, self.reg(base + 0x10) & self.reg(base + 0xC) & 0x80 != 0);
      } else {
        raise(irq, active != 0);
      }
    }
    let uart_irqs = [37, 38, if self.chip.f4() { 71 } else { 39 }];
    for (index, irq) in uart_irqs.into_iter().enumerate() {
      let status = self.uart_status(index);
      let control = self.reg(self.uart_base(index) + 0xC);
      let receive = control & 0x20 != 0 && status & 0x28 != 0;
      raise(irq, status & control & 0xC0 != 0 || receive);
    }
    let adc = self.adc_base();
    raise(18, self.reg(adc) & 2 != 0 && self.reg(adc + 4) & 0x20 != 0);
    let exti = self.exti_base();
    let lines = self.reg(exti + 0x14) & self.reg(exti);
    for line in 0..5 {
      raise(6 + line, lines >> line & 1 != 0);
    }
    raise(23, lines & 0x3E0 != 0);
    raise(40, lines & 0xFC00 != 0);
    if self.chip.f4() {
      self.dma_irqs(&mut raise);
    }
    let mask = MANAGED_IRQS.iter().chain(crate::dma::DMA_IRQS.iter()).fold(1u128 << (16 + 71), |mask, irq| mask | 1 << (16 + irq));
    self.pending = (self.pending & !mask) | (asserted & !self.active);
  }

  fn block(&self, address: u32) -> Block {
    let page = address & !0x3FF;
    let offset = address & 0x3FF;
    if page == self.rcc_base() {
      return Block::Rcc(offset);
    }
    let gpio = self.gpio_base(0);
    let ports = if self.chip.f4() { 8 } else { 5 };
    if (gpio..gpio + 0x400 * ports).contains(&address) {
      return Block::Gpio(((address - gpio) / 0x400) as usize, offset);
    }
    if let Some(index) = (0..5).find(|&index| self.timer_base(index) == Some(page)) {
      return Block::Timer(index, offset);
    }
    if let Some(index) = (0..3).find(|&index| self.uart_base(index) == page) {
      return Block::Usart(index, offset);
    }
    if page == self.adc_base() {
      return Block::Adc(offset);
    }
    if page == self.exti_base() {
      return Block::Exti(offset);
    }
    if self.chip.f4() && crate::dma::is_dma(address) {
      return Block::Dma(address);
    }
    if page == 0x4000_7000 {
      return Block::Pwr(offset);
    }
    Block::Other
  }

  pub(crate) fn periph_read(&mut self, address: u32) -> u32 {
    let f4 = self.chip.f4();
    match self.block(address) {
      Block::Gpio(port, offset) => match (f4, offset) {
        (false, 8) | (true, 0x10) => self.input_register(port),
        (false, 0x10 | 0x14) | (true, 0x18) => 0,
        _ => self.reg(address),
      },
      Block::Timer(index, 0x24) => {
        self.sync_timer(index);
        match self.timer_base(index) {
          Some(base) if self.center_aligned(base) => self.center_count(index),
          _ => self.timers[index].count,
        }
      }
      Block::Usart(index, 0) => self.uart_status(index),
      Block::Usart(index, 4) => {
        let base = self.uart_base(index);
        let status = self.reg(base);
        self.set_reg(base, status & !0x28);
        self.update_irqs();
        self.reg(address) & 0x1FF
      }
      Block::Adc(0x4C) => {
        let base = self.adc_base();
        let status = self.reg(base);
        self.set_reg(base, status & !2);
        self.update_irqs();
        self.reg(address)
      }
      Block::Pwr(4) if f4 => self.reg(address) | 1 << 14,
      _ => self.reg(address),
    }
  }

  pub(crate) fn periph_write(&mut self, address: u32, value: u32) {
    let f4 = self.chip.f4();
    let block = self.block(address);
    if matches!(block, Block::Timer(..) | Block::Usart(..)) {
      self.drives_dirty = true;
    }
    match block {
      Block::Rcc(offset) => {
        let mirrored = match (f4, offset) {
          (_, 0) => (value & !0x0A02_0002) | (value & 0x0501_0001) << 1,
          (false, 4) | (true, 8) => (value & !0xC) | (value & 3) << 2,
          (false, 0x20 | 0x24) | (true, 0x70 | 0x74) => (value & !2) | (value & 1) << 1,
          _ => value,
        };
        self.set_reg(address, mirrored);
        self.update_clock();
      }
      Block::Gpio(port, offset) => {
        let odr = self.gpio_base(port) + self.odr_offset();
        let before = self.reg(odr);
        let output_only = matches!((f4, offset), (false, 0xC | 0x10 | 0x14) | (true, 0x14 | 0x18));
        match (f4, offset) {
          (false, 0x10) | (true, 0x18) => {
            let current = self.reg(odr);
            self.set_reg(odr, (current & !(value >> 16)) | (value & 0xFFFF));
          }
          (false, 0x14) => {
            let current = self.reg(odr);
            self.set_reg(odr, current & !(value & 0xFFFF));
          }
          (false, 8) | (true, 0x10) => {}
          _ => self.set_reg(address, value),
        }
        let mut changed = if output_only { (before ^ self.reg(odr)) & 0xFFFF } else { 0xFFFF };
        let mut pins = 0u128;
        while changed != 0 {
          let bit = changed.trailing_zeros();
          changed &= changed - 1;
          if let Some(pin) = pin_at(port, bit) {
            pins |= 3 << (2 * pin);
          }
        }
        if pins & !self.quiet != 0 {
          self.drives_dirty = true;
        }
        self.emit_quiet(pins);
        if output_only {
          return;
        }
      }
      Block::Timer(index, offset) => self.timer_write(index, offset, value),
      Block::Usart(index, offset) => self.uart_write(index, offset, value),
      Block::Adc(offset) => self.adc_write(offset, value),
      Block::Dma(address) => self.dma_write(address, value),
      Block::Exti(0x10) => {
        let exti = self.exti_base();
        let pending = self.reg(exti + 0x14);
        self.set_reg(exti + 0x14, pending | (value & self.reg(exti)));
      }
      Block::Exti(0x14) => {
        let exti = self.exti_base();
        let pending = self.reg(exti + 0x14);
        self.set_reg(exti + 0x14, pending & !value);
      }
      _ => self.set_reg(address, value),
    }
    self.update_irqs();
    self.reschedule();
  }
}
