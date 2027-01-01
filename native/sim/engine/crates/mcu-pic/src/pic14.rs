use std::collections::VecDeque;
use std::rc::Rc;

use mcu_core::{Core, Drive, pack_drives, parse_segments, period};

const INDF: u16 = 0x00;
const TMR0: u16 = 0x01;
const PCL: u16 = 0x02;
const STATUS: u16 = 0x03;
const FSR: u16 = 0x04;
const PORTA: u16 = 0x05;
const PORTB: u16 = 0x06;
const PCLATH: u16 = 0x0A;
const INTCON: u16 = 0x0B;
const PIR1: u16 = 0x0C;
const PIR2: u16 = 0x0D;
const TMR1L: u16 = 0x0E;
const TMR1H: u16 = 0x0F;
const T1CON: u16 = 0x10;
const TMR2: u16 = 0x11;
const T2CON: u16 = 0x12;
const CCPR1L: u16 = 0x15;
const CCP1CON: u16 = 0x17;
const RCSTA: u16 = 0x18;
const TXREG: u16 = 0x19;
const RCREG: u16 = 0x1A;
const CCPR2L: u16 = 0x1B;
const CCP2CON: u16 = 0x1D;
const ADRESH: u16 = 0x1E;
const ADCON0: u16 = 0x1F;
const OPTION: u16 = 0x81;
const TRISA: u16 = 0x85;
const PIE1: u16 = 0x8C;
const PIE2: u16 = 0x8D;
const PCON: u16 = 0x8E;
const OSCCAL: u16 = 0x90;
const PR2: u16 = 0x92;
const WPU: u16 = 0x95;
const IOC: u16 = 0x96;
const TXSTA: u16 = 0x98;
const SPBRG: u16 = 0x99;
const ADRESL: u16 = 0x9E;
const ADCON1: u16 = 0x9F;

const CARRY: u8 = 1;
const DIGIT: u8 = 2;
const ZERO: u8 = 4;
const GIE: u8 = 0x80;
const PEIE: u8 = 0x40;
const ADC_TIME: f64 = 20e-6;
const EEPROM_TIME: f64 = 4e-3;
const SLEEP_CHUNK: u64 = 4096;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Chip {
  Pic12f675,
  Pic16f877a,
  Pic16f876a,
}

struct Spec {
  flash: usize,
  eeprom: usize,
  ports: &'static [u8],
  channels: &'static [usize],
  ee_data: u16,
  ee_address: u16,
  ee_control: u16,
}

const SPEC_675: Spec = Spec { flash: 0x800, eeprom: 128, ports: &[0x3F], channels: &[0, 1, 2, 4], ee_data: 0x9A, ee_address: 0x9B, ee_control: 0x9C };
const SPEC_877: Spec = Spec {
  flash: 0x2000,
  eeprom: 256,
  ports: &[0x3F, 0xFF, 0xFF, 0xFF, 0x07],
  channels: &[0, 1, 2, 3, 5, 30, 31, 32],
  ee_data: 0x10C,
  ee_address: 0x10D,
  ee_control: 0x18C,
};
const SPEC_876: Spec = Spec { ports: &[0x3F, 0xFF, 0xFF], channels: &[0, 1, 2, 3, 5], ..SPEC_877 };
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Variant {
  pub flash: usize,
  pub eeprom: usize,
  pub adc_bits: u8,
  pub adc_channels: usize,
  pub ccp: usize,
  pub uart: bool,
}

const fn variant(flash: usize, eeprom: usize, adc_bits: u8, adc_channels: usize, ccp: usize, uart: bool) -> Variant {
  Variant { flash, eeprom, adc_bits, adc_channels, ccp, uart }
}

const VARIANTS_675: [Variant; 3] = [variant(0x400, 128, 10, 4, 0, false), variant(0x400, 128, 0, 0, 0, false), variant(0x800, 256, 10, 4, 0, false)];
const VARIANTS_877: [Variant; 6] = [
  variant(0x2000, 256, 10, 8, 2, true),
  variant(0x2000, 256, 10, 8, 2, true),
  variant(0x1000, 128, 10, 8, 2, true),
  variant(0x1000, 128, 10, 8, 2, true),
  variant(0x2000, 0, 8, 8, 2, true),
  variant(0x1000, 0, 8, 8, 2, true),
];
const VARIANTS_876: [Variant; 8] = [
  variant(0x2000, 256, 10, 5, 2, true),
  variant(0x2000, 256, 10, 5, 2, true),
  variant(0x1000, 128, 10, 5, 2, true),
  variant(0x1000, 128, 10, 5, 2, true),
  variant(0x800, 64, 10, 5, 1, true),
  variant(0x2000, 0, 8, 5, 2, true),
  variant(0x1000, 0, 8, 5, 2, true),
  variant(0x800, 0, 8, 5, 1, false),
];

const PCFG_ANALOG: [u8; 16] = [0xFF, 0xFF, 0x1F, 0x1F, 0x0B, 0x0B, 0, 0, 0xFF, 0x3F, 0x3F, 0x3F, 0x1F, 0x0F, 0x01, 0x0D];

impl Chip {
  fn spec(self) -> &'static Spec {
    match self {
      Chip::Pic12f675 => &SPEC_675,
      Chip::Pic16f877a => &SPEC_877,
      Chip::Pic16f876a => &SPEC_876,
    }
  }

  pub fn variants(self) -> &'static [Variant] {
    match self {
      Chip::Pic12f675 => &VARIANTS_675,
      Chip::Pic16f877a => &VARIANTS_877,
      Chip::Pic16f876a => &VARIANTS_876,
    }
  }

  pub fn variant(self, index: f64) -> Variant {
    let variants = self.variants();
    variants[(index.max(0.0).round() as usize).min(variants.len() - 1)]
  }

  fn midrange(self) -> bool {
    self != Chip::Pic12f675
  }

  pub fn pin_count(self) -> usize {
    self.spec().ports.iter().map(|mask| mask.count_ones() as usize).sum()
  }
}

pub struct Program {
  words: Vec<u16>,
  eeprom: Vec<u8>,
}

impl Program {
  pub fn from_hex(text: &str, chip: Chip) -> Result<Program, String> {
    let spec = chip.spec();
    let mut words = vec![0x3FFF; spec.flash];
    let mut eeprom = vec![0xFF; spec.eeprom];
    for segment in parse_segments(text)? {
      for (offset, &byte) in segment.bytes.iter().enumerate() {
        let address = segment.address as usize + offset;
        let word = address / 2;
        if word < spec.flash {
          let shift = 8 * (address & 1);
          words[word] = (words[word] & !(0xFF << shift) | (byte as u16) << shift) & 0x3FFF;
        } else if (0x2100..0x2100 + spec.eeprom).contains(&word) && address & 1 == 0 {
          eeprom[word - 0x2100] = byte;
        } else if word >= 0x2000 && word < 0x2100 {
          continue;
        } else if word < 0x2000 {
          return Err(format!("Program does not fit in {} words", spec.flash));
        }
      }
    }
    if chip == Chip::Pic12f675 && words[0x3FF] == 0x3FFF {
      words[0x3FF] = 0x3480;
    }
    Ok(Program { words, eeprom })
  }
}

#[derive(Clone, Default)]
struct Uart {
  shifting: Option<(u8, u64)>,
  holding: Option<u8>,
  fifo: VecDeque<u8>,
  incoming: VecDeque<u8>,
  next_receive: Option<u64>,
}

#[derive(Clone)]
pub struct Pic14 {
  chip: Chip,
  variant: Variant,
  program: Rc<Program>,
  ram: Vec<u8>,
  eeprom: Vec<u8>,
  w: u8,
  pc: u16,
  stack: [u16; 8],
  depth: usize,
  cycles: u64,
  tcy: u64,
  fosc: f64,
  sleeping: bool,
  known: [u8; 5],
  level: [u8; 5],
  analog: Vec<f64>,
  prescale: [u32; 3],
  postscale: u32,
  duty: [u16; 2],
  pwm: [bool; 2],
  adc_done: Option<u64>,
  eeprom_done: Option<u64>,
  uart: Uart,
  serial_out: Vec<u8>,
  drives: u128,
  drives_dirty: bool,
}

impl Pic14 {
  pub fn new(chip: Chip, program: Rc<Program>, fosc: f64) -> Pic14 {
    Pic14::with_variant(chip, chip.variant(0.0), program, fosc)
  }

  pub fn with_variant(chip: Chip, variant: Variant, program: Rc<Program>, fosc: f64) -> Pic14 {
    let eeprom = program.eeprom.clone();
    let mut pic = Pic14 {
      chip,
      variant,
      program,
      ram: vec![0; 0x200],
      eeprom,
      w: 0,
      pc: 0,
      stack: [0; 8],
      depth: 0,
      cycles: 0,
      tcy: period(fosc / 4.0),
      fosc,
      sleeping: false,
      known: [0; 5],
      level: [0; 5],
      analog: vec![0.0; chip.pin_count()],
      prescale: [0; 3],
      postscale: 0,
      duty: [0; 2],
      pwm: [false; 2],
      adc_done: None,
      eeprom_done: None,
      uart: Uart::default(),
      serial_out: Vec::new(),
      drives: 0,
      drives_dirty: false,
    };
    pic.ram[STATUS as usize] = 0x18;
    pic.ram[OPTION as usize] = 0xFF;
    pic.ram[PCON as usize] = 0x03;
    pic.ram[PR2 as usize] = 0xFF;
    pic.ram[TXSTA as usize] = 0x02;
    for port in 0..chip.spec().ports.len() {
      pic.ram[TRISA as usize + port] = chip.spec().ports[port];
    }
    match chip {
      Chip::Pic12f675 => {
        pic.ram[ADCON1 as usize] = 0x0F;
        pic.ram[WPU as usize] = 0x37;
        pic.ram[OSCCAL as usize] = 0x80;
      }
      Chip::Pic16f877a | Chip::Pic16f876a => {
        pic.ram[0x9C] = 0x07;
      }
    }
    pic.drives = pic.pack();
    pic
  }

  pub fn cycles(&self) -> u64 {
    self.cycles
  }

  pub fn eeprom(&self) -> &[u8] {
    &self.eeprom
  }

  fn time(&self) -> u64 {
    self.cycles * self.tcy
  }

  fn after(&self, seconds: f64) -> u64 {
    self.time() + (seconds * mcu_core::TICKS_PER_SECOND) as u64
  }

  fn canonical(&self, address: u16) -> u16 {
    let bank = address >> 7;
    let low = address & 0x7F;
    match low {
      0 | 2 | 3 | 4 | 0x0A | 0x0B => return low,
      1 => return if bank & 1 == 0 { TMR0 } else { OPTION },
      _ => {}
    }
    match self.chip {
      Chip::Pic12f675 => {
        let address = address & 0xFF;
        if (0xA0..0xE0).contains(&address) { address - 0x80 } else { address }
      }
      Chip::Pic16f877a | Chip::Pic16f876a => match address {
        _ if low >= 0x70 => low,
        0x106 => PORTB,
        0x186 => TRISA + 1,
        _ => address,
      },
    }
  }

  fn bank_address(&self, file: u8) -> u16 {
    let status = self.ram[STATUS as usize];
    (((status >> 5) & 3) as u16) << 7 | file as u16
  }

  fn port_of(&self, pin: usize) -> (usize, u8) {
    let mut index = pin;
    for (port, &mask) in self.chip.spec().ports.iter().enumerate() {
      let count = mask.count_ones() as usize;
      if index < count {
        return (port, index as u8);
      }
      index -= count;
    }
    (0, 0)
  }

  fn analog_mask(&self, port: usize) -> u8 {
    match self.chip {
      Chip::Pic12f675 => {
        let ansel = self.ram[ADCON1 as usize] & 0x0F;
        if port == 0 { (ansel & 0x07) | (ansel & 0x08) << 1 } else { 0 }
      }
      Chip::Pic16f877a | Chip::Pic16f876a => {
        let mask = PCFG_ANALOG[(self.ram[ADCON1 as usize] & 0x0F) as usize];
        match port {
          0 => (mask & 0x0F) | (mask & 0x10) << 1,
          4 => mask >> 5,
          _ => 0,
        }
      }
    }
  }

  fn port_value(&self, port: usize) -> u8 {
    let tris = self.ram[TRISA as usize + port];
    let latch = self.ram[PORTA as usize + port];
    let pulled = self.pull_ups(port);
    let input = (self.level[port] & self.known[port]) | (pulled & !self.known[port]);
    let open_drain = if self.chip.midrange() && port == 0 { 0x10 } else { 0 };
    let sensed = (input & tris) | (latch & !tris & !open_drain) | (input & !tris & open_drain);
    sensed & !self.analog_mask(port) & self.chip.spec().ports[port]
  }

  fn pull_ups(&self, port: usize) -> u8 {
    if self.ram[OPTION as usize] & 0x80 != 0 {
      return 0;
    }
    match (self.chip, port) {
      (Chip::Pic12f675, 0) => self.ram[WPU as usize] & 0x37,
      (Chip::Pic16f877a | Chip::Pic16f876a, 1) => 0xFF,
      _ => 0,
    }
  }

  fn pwm_pin(&self, port: usize, bit: u8) -> Option<usize> {
    match (self.chip, port, bit) {
      (Chip::Pic16f877a | Chip::Pic16f876a, 2, 2) => Some(0),
      (Chip::Pic16f877a | Chip::Pic16f876a, 2, 1) => Some(1),
      _ => None,
    }
  }

  fn pwm_enabled(&self, unit: usize) -> bool {
    let control = if unit == 0 { CCP1CON } else { CCP2CON };
    unit < self.variant.ccp && self.ram[control as usize] & 0x0C == 0x0C
  }

  fn pin_drive(&self, pin: usize) -> Drive {
    let (port, bit) = self.port_of(pin);
    let mask = 1 << bit;
    if self.ram[TRISA as usize + port] & mask == 0 {
      let high = match self.pwm_pin(port, bit) {
        Some(unit) if self.pwm_enabled(unit) => self.pwm[unit],
        _ => self.ram[PORTA as usize + port] & mask != 0,
      };
      if high && self.chip.midrange() && port == 0 && bit == 4 {
        return Drive::Floating;
      }
      return if high { Drive::High } else { Drive::Low };
    }
    if self.pull_ups(port) & mask != 0 { Drive::PullUp } else { Drive::Floating }
  }

  fn pack(&self) -> u128 {
    pack_drives(self.chip.pin_count(), |pin| self.pin_drive(pin))
  }

  fn read(&mut self, address: u16) -> u8 {
    let address = self.canonical(address);
    match address {
      INDF => {
        let target = self.indirect();
        if target & 0x7F == 0 { 0 } else { self.read(target) }
      }
      PCL => self.pc as u8,
      PORTA..=0x09 => {
        let port = (address - PORTA) as usize;
        if port < self.chip.spec().ports.len() { self.port_value(port) } else { 0 }
      }
      RCREG if self.variant.uart => {
        let value = self.uart.fifo.pop_front().unwrap_or(0);
        self.refresh_uart_flags();
        value
      }
      _ => self.ram[address as usize],
    }
  }

  fn indirect(&self) -> u16 {
    (((self.ram[STATUS as usize] >> 7) as u16) << 8) | self.ram[FSR as usize] as u16
  }

  fn write(&mut self, address: u16, value: u8) {
    let address = self.canonical(address);
    match address {
      INDF => {
        let target = self.indirect();
        if target & 0x7F != 0 {
          self.write(target, value);
        }
      }
      PCL => {
        self.ram[PCL as usize] = value;
        self.pc = (self.ram[PCLATH as usize] as u16) << 8 | value as u16;
      }
      STATUS => self.ram[STATUS as usize] = (value & 0xE7) | (self.ram[STATUS as usize] & 0x18),
      TMR0 => {
        self.ram[TMR0 as usize] = value;
        self.prescale[0] = 0;
      }
      PORTA..=0x09 | 0x85..=0x89 | OPTION | WPU | ADCON1 | CCP1CON | CCP2CON => {
        let input_only = if self.chip == Chip::Pic12f675 && address == TRISA { 0x08 } else { 0 };
        self.ram[address as usize] = value | input_only;
        self.drives_dirty = true;
      }
      TXREG if self.variant.uart => self.transmit(value),
      TXSTA | RCSTA if self.variant.uart => {
        self.ram[address as usize] = value;
        self.refresh_uart_flags();
      }
      ADCON0 => {
        self.ram[ADCON0 as usize] = value;
        let go = if self.chip == Chip::Pic12f675 { 0x02 } else { 0x04 };
        if value & go != 0 && value & 1 != 0 && self.variant.adc_channels > 0 && self.adc_done.is_none() {
          self.adc_done = Some(self.after(ADC_TIME));
        }
      }
      _ if address == self.chip.spec().ee_control => self.eeprom_control(value),
      _ => self.ram[address as usize] = value,
    }
  }

  fn eeprom_control(&mut self, value: u8) {
    let spec = self.chip.spec();
    let control = spec.ee_control as usize;
    let address = self.ram[spec.ee_address as usize] as usize;
    if value & 0x01 != 0 {
      if self.chip.midrange() && value & 0x80 != 0 {
        let word = self.program.words[((self.ram[0x10F] as usize) << 8 | address) % self.variant.flash];
        self.ram[spec.ee_data as usize] = word as u8;
        self.ram[0x10E] = (word >> 8) as u8;
      } else {
        self.ram[spec.ee_data as usize] = if self.variant.eeprom > 0 { self.eeprom[address % self.variant.eeprom] } else { 0 };
      }
    }
    self.ram[control] = (self.ram[control] & 0x02) | (value & 0x8C);
    if value & 0x02 != 0 && value & 0x04 != 0 && self.eeprom_done.is_none() {
      if value & 0x80 == 0 && self.variant.eeprom > 0 {
        self.eeprom[address % self.variant.eeprom] = self.ram[spec.ee_data as usize];
      }
      self.ram[control] |= 0x02;
      self.eeprom_done = Some(self.after(EEPROM_TIME));
    }
  }

  fn baud_ticks(&self) -> u64 {
    let divider = if self.ram[TXSTA as usize] & 0x04 != 0 { 16.0 } else { 64.0 };
    let bit = divider * (self.ram[SPBRG as usize] as f64 + 1.0) / self.fosc;
    (bit * 10.0 * mcu_core::TICKS_PER_SECOND) as u64
  }

  fn transmit(&mut self, value: u8) {
    if self.ram[TXSTA as usize] & 0x20 == 0 {
      return;
    }
    if self.uart.shifting.is_none() {
      self.uart.shifting = Some((value, self.time() + self.baud_ticks()));
    } else {
      self.uart.holding = Some(value);
    }
    self.refresh_uart_flags();
  }

  fn refresh_uart_flags(&mut self) {
    if !self.variant.uart {
      return;
    }
    let mut flags = self.ram[PIR1 as usize] & !0x30;
    if self.uart.holding.is_none() && self.ram[TXSTA as usize] & 0x20 != 0 {
      flags |= 0x10;
    }
    if !self.uart.fifo.is_empty() {
      flags |= 0x20;
    }
    self.ram[PIR1 as usize] = flags;
    let idle = if self.uart.shifting.is_none() { 0x02 } else { 0 };
    self.ram[TXSTA as usize] = (self.ram[TXSTA as usize] & !0x02) | idle;
  }

  fn service_events(&mut self) {
    let now = self.time();
    if self.adc_done.is_some_and(|done| now >= done) {
      self.adc_done = None;
      self.finish_conversion();
    }
    if self.eeprom_done.is_some_and(|done| now >= done) {
      self.eeprom_done = None;
      let control = self.chip.spec().ee_control as usize;
      self.ram[control] &= !0x02;
      match self.chip {
        Chip::Pic12f675 => self.ram[PIR1 as usize] |= 0x80,
        Chip::Pic16f877a | Chip::Pic16f876a => self.ram[PIR2 as usize] |= 0x10,
      }
    }
    if let Some((value, done)) = self.uart.shifting
      && now >= done
    {
      self.serial_out.push(value);
      self.uart.shifting = self.uart.holding.take().map(|next| (next, now + self.baud_ticks()));
      self.refresh_uart_flags();
    }
    if self.uart.next_receive.is_some_and(|due| now >= due) {
      if let Some(byte) = self.uart.incoming.pop_front() {
        if self.ram[RCSTA as usize] & 0x90 == 0x90 {
          if self.uart.fifo.len() < 2 {
            self.uart.fifo.push_back(byte);
          } else {
            self.ram[RCSTA as usize] |= 0x02;
          }
        }
      }
      self.uart.next_receive = if self.uart.incoming.is_empty() { None } else { Some(now + self.baud_ticks()) };
      self.refresh_uart_flags();
    }
  }

  fn next_event(&self) -> u64 {
    [self.adc_done, self.eeprom_done, self.uart.shifting.map(|(_, done)| done), self.uart.next_receive]
      .into_iter()
      .flatten()
      .min()
      .unwrap_or(u64::MAX)
  }

  fn finish_conversion(&mut self) {
    let control = self.ram[ADCON0 as usize];
    let (channel, right, go) = match self.chip {
      Chip::Pic12f675 => ((control >> 2) & 3, control & 0x80 != 0, 0x02),
      Chip::Pic16f877a | Chip::Pic16f876a => ((control >> 3) & 7, self.ram[ADCON1 as usize] & 0x80 != 0, 0x04),
    };
    let pin = if (channel as usize) < self.variant.adc_channels { self.chip.spec().channels[channel as usize] } else { usize::MAX };
    let reference = match self.chip {
      Chip::Pic12f675 if control & 0x40 != 0 => self.analog[1],
      Chip::Pic16f877a | Chip::Pic16f876a if matches!(self.ram[ADCON1 as usize] & 0x0F, 1 | 3 | 5 | 8 | 10..=13 | 15) => self.analog[3],
      _ => 5.0,
    };
    let low = match self.chip {
      Chip::Pic16f877a | Chip::Pic16f876a if matches!(self.ram[ADCON1 as usize] & 0x0F, 8 | 11..=13 | 15) => self.analog[2],
      _ => 0.0,
    };
    let span = (reference - low).max(1e-3);
    let full = ((1u32 << self.variant.adc_bits) - 1) as f64;
    let result = (((self.analog.get(pin).copied().unwrap_or(0.0) - low) / span * full).round()).clamp(0.0, full) as u16;
    if self.variant.adc_bits == 8 {
      self.ram[ADRESH as usize] = result as u8;
    } else if right {
      self.ram[ADRESH as usize] = (result >> 8) as u8;
      self.ram[ADRESL as usize] = result as u8;
    } else {
      self.ram[ADRESH as usize] = (result >> 2) as u8;
      self.ram[ADRESL as usize] = (result << 6) as u8;
    }
    self.ram[ADCON0 as usize] &= !go;
    self.ram[PIR1 as usize] |= 0x40;
  }

  fn tick(&mut self, count: u32) {
    self.cycles += count as u64;
    let option = self.ram[OPTION as usize];
    if option & 0x20 == 0 {
      let rate = if option & 0x08 != 0 { 1 } else { 2 << (option & 7) };
      self.prescale[0] += count;
      let steps = self.prescale[0] / rate;
      self.prescale[0] %= rate;
      let total = self.ram[TMR0 as usize] as u32 + steps;
      if total > 0xFF {
        self.ram[INTCON as usize] |= 0x04;
      }
      self.ram[TMR0 as usize] = total as u8;
    }
    let t1con = self.ram[T1CON as usize];
    if t1con & 0x03 == 0x01 {
      let rate = 1 << ((t1con >> 4) & 3);
      self.prescale[1] += count;
      let steps = self.prescale[1] / rate;
      self.prescale[1] %= rate;
      let value = (self.ram[TMR1H as usize] as u32) << 8 | self.ram[TMR1L as usize] as u32;
      let total = value + steps;
      if total > 0xFFFF {
        self.ram[PIR1 as usize] |= 0x01;
      }
      self.ram[TMR1L as usize] = total as u8;
      self.ram[TMR1H as usize] = (total >> 8) as u8;
    }
    if self.chip.midrange() && self.ram[T2CON as usize] & 0x04 != 0 {
      self.tick_timer2(count);
    }
  }

  fn timer2_rate(&self) -> u32 {
    match self.ram[T2CON as usize] & 3 {
      0 => 1,
      1 => 4,
      _ => 16,
    }
  }

  fn tick_timer2(&mut self, count: u32) {
    let rate = self.timer2_rate();
    for _ in 0..count {
      self.prescale[2] += 1;
      if self.prescale[2] >= rate {
        self.prescale[2] = 0;
        if self.ram[TMR2 as usize] == self.ram[PR2 as usize] {
          self.ram[TMR2 as usize] = 0;
          self.latch_duty();
          self.postscale += 1;
          if self.postscale > ((self.ram[T2CON as usize] >> 3) & 0x0F) as u32 {
            self.postscale = 0;
            self.ram[PIR1 as usize] |= 0x02;
          }
        } else {
          self.ram[TMR2 as usize] = self.ram[TMR2 as usize].wrapping_add(1);
        }
      }
      self.update_pwm(rate);
    }
  }

  fn latch_duty(&mut self) {
    for unit in 0..2 {
      let (low, control) = if unit == 0 { (CCPR1L, CCP1CON) } else { (CCPR2L, CCP2CON) };
      self.duty[unit] = (self.ram[low as usize] as u16) << 2 | ((self.ram[control as usize] >> 4) & 3) as u16;
    }
  }

  fn update_pwm(&mut self, rate: u32) {
    let fine = (self.ram[TMR2 as usize] as u32 * rate + self.prescale[2]) * 4;
    for unit in 0..2 {
      if !self.pwm_enabled(unit) {
        continue;
      }
      let high = fine < self.duty[unit] as u32 * rate;
      if high != self.pwm[unit] {
        self.pwm[unit] = high;
        self.drives_dirty = true;
      }
    }
  }

  fn pending(&self, require_global: bool) -> bool {
    let intcon = self.ram[INTCON as usize];
    if require_global && intcon & GIE == 0 {
      return false;
    }
    let core = (intcon >> 3) & intcon & 0x07 != 0;
    let peripheral = (self.ram[PIR1 as usize] & self.ram[PIE1 as usize]) | (self.ram[PIR2 as usize] & self.ram[PIE2 as usize]);
    core || (intcon & PEIE != 0 && peripheral != 0)
  }

  fn push(&mut self, address: u16) {
    self.stack[self.depth % 8] = address;
    self.depth = (self.depth + 1) % 8;
  }

  fn pop(&mut self) -> u16 {
    self.depth = (self.depth + 7) % 8;
    self.stack[self.depth]
  }

  fn set_flags(&mut self, mask: u8, value: u8) {
    let status = &mut self.ram[STATUS as usize];
    *status = (*status & !mask) | (value & mask);
  }

  fn zero(&mut self, value: u8) {
    self.set_flags(ZERO, if value == 0 { ZERO } else { 0 });
  }

  fn store(&mut self, file: u8, to_file: bool, value: u8) {
    if to_file {
      self.write(self.bank_address(file), value);
    } else {
      self.w = value;
    }
  }

  fn add(&mut self, a: u8, b: u8) -> u8 {
    let sum = a as u16 + b as u16;
    let digit = (a & 0x0F) + (b & 0x0F) > 0x0F;
    let result = sum as u8;
    let flags = (sum > 0xFF) as u8 * CARRY | digit as u8 * DIGIT | (result == 0) as u8 * ZERO;
    self.set_flags(CARRY | DIGIT | ZERO, flags);
    result
  }

  fn subtract(&mut self, a: u8, b: u8) -> u8 {
    let result = a.wrapping_sub(b);
    let flags = (a >= b) as u8 * CARRY | ((a & 0x0F) >= (b & 0x0F)) as u8 * DIGIT | (result == 0) as u8 * ZERO;
    self.set_flags(CARRY | DIGIT | ZERO, flags);
    result
  }

  fn execute(&mut self) -> u32 {
    let flash = self.variant.flash as u16;
    let word = self.program.words[(self.pc % flash) as usize];
    self.pc = (self.pc + 1) & 0x1FFF;
    let file = (word & 0x7F) as u8;
    let to_file = word & 0x80 != 0;
    let literal = word as u8;
    let pc_before = self.pc;
    let mut cycles = 1;
    match word >> 12 {
      0 => {
        let operation = (word >> 8) & 0x0F;
        if operation == 0 {
          match word {
            0x0008 => {
              self.pc = self.pop();
              return 2;
            }
            0x0009 => {
              self.pc = self.pop();
              self.ram[INTCON as usize] |= GIE;
              return 2;
            }
            0x0063 => {
              self.sleeping = true;
              self.set_flags(0x18, 0x10);
            }
            0x0064 => self.set_flags(0x18, 0x18),
            0x0062 => self.ram[OPTION as usize] = self.w,
            _ if word & 0x80 != 0 => self.write(self.bank_address(file), self.w),
            _ => {}
          }
          return if self.pc != pc_before { 2 } else { 1 };
        }
        if operation == 1 {
          if to_file {
            self.write(self.bank_address(file), 0);
          } else {
            self.w = 0;
          }
          self.zero(0);
          return if self.pc != pc_before { 2 } else { 1 };
        }
        let value = self.read(self.bank_address(file));
        let result = match operation {
          2 => self.subtract(value, self.w),
          3 => {
            let result = value.wrapping_sub(1);
            self.zero(result);
            result
          }
          4 => {
            let result = value | self.w;
            self.zero(result);
            result
          }
          5 => {
            let result = value & self.w;
            self.zero(result);
            result
          }
          6 => {
            let result = value ^ self.w;
            self.zero(result);
            result
          }
          7 => self.add(value, self.w),
          8 => {
            self.zero(value);
            value
          }
          9 => {
            let result = !value;
            self.zero(result);
            result
          }
          10 => {
            let result = value.wrapping_add(1);
            self.zero(result);
            result
          }
          11 => value.wrapping_sub(1),
          12 => {
            let carry = self.ram[STATUS as usize] & CARRY;
            self.set_flags(CARRY, value & 1);
            value >> 1 | carry << 7
          }
          13 => {
            let carry = self.ram[STATUS as usize] & CARRY;
            self.set_flags(CARRY, value >> 7);
            value << 1 | carry
          }
          14 => value.rotate_left(4),
          _ => value.wrapping_add(1),
        };
        self.store(file, to_file, result);
        if matches!(operation, 11 | 15) && result == 0 {
          self.pc = (self.pc + 1) & 0x1FFF;
          cycles = 2;
        }
      }
      1 => {
        let bit = 1u8 << ((word >> 7) & 7);
        let address = self.bank_address(file);
        match (word >> 10) & 3 {
          0 => {
            let value = self.read(address);
            self.write(address, value & !bit);
          }
          1 => {
            let value = self.read(address);
            self.write(address, value | bit);
          }
          kind => {
            let set = self.read(address) & bit != 0;
            if set == (kind == 3) {
              self.pc = (self.pc + 1) & 0x1FFF;
              cycles = 2;
            }
          }
        }
      }
      2 => {
        let target = ((self.ram[PCLATH as usize] as u16 & 0x18) << 8) | (word & 0x7FF);
        if word & 0x800 == 0 {
          self.push(self.pc);
        }
        self.pc = target;
        return 2;
      }
      _ => match (word >> 8) & 0x0F {
        0..=3 => self.w = literal,
        4..=7 => {
          self.w = literal;
          self.pc = self.pop();
          return 2;
        }
        8 => {
          self.w |= literal;
          self.zero(self.w);
        }
        9 => {
          self.w &= literal;
          self.zero(self.w);
        }
        10 => {
          self.w ^= literal;
          self.zero(self.w);
        }
        12 | 13 => self.w = self.subtract(literal, self.w),
        _ => self.w = self.add(literal, self.w),
      },
    }
    if self.pc != pc_before && cycles == 1 && word >> 12 == 0 {
      cycles = 2;
    }
    cycles
  }

  fn interrupt(&mut self) {
    self.push(self.pc);
    self.ram[INTCON as usize] &= !GIE;
    self.pc = 4;
  }

  pub fn step(&mut self, limit: u64) {
    if self.sleeping {
      if !self.pending(false) {
        let target = self.next_event().min(limit);
        let chunk = target.saturating_sub(self.time()).div_ceil(self.tcy).clamp(1, SLEEP_CHUNK);
        self.cycles += chunk;
        self.service_events();
        return;
      }
      self.sleeping = false;
    }
    if self.pending(true) {
      self.interrupt();
      self.tick(2);
    } else {
      let cycles = self.execute();
      self.tick(cycles);
    }
    if self.time() >= self.next_event() {
      self.service_events();
    }
  }

  fn external_edge(&mut self, port: usize, bit: u8, rising: bool) {
    let interrupt_pin = match self.chip {
      Chip::Pic12f675 => (0, 2),
      Chip::Pic16f877a | Chip::Pic16f876a => (1, 0),
    };
    if (port, bit) == interrupt_pin && rising == (self.ram[OPTION as usize] & 0x40 != 0) {
      self.ram[INTCON as usize] |= 0x02;
    }
    let tris = self.ram[TRISA as usize + port] & (1 << bit) != 0;
    let watched = match self.chip {
      Chip::Pic12f675 => port == 0 && self.ram[IOC as usize] & (1 << bit) != 0,
      Chip::Pic16f877a | Chip::Pic16f876a => port == 1 && bit >= 4,
    };
    if tris && watched {
      self.ram[INTCON as usize] |= 0x01;
    }
  }
}

impl Core for Pic14 {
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
    self.chip.pin_count()
  }

  fn drive(&self, pin: usize) -> Drive {
    self.pin_drive(pin)
  }

  fn set_input(&mut self, pin: usize, value: Option<bool>) {
    let (port, bit) = self.port_of(pin);
    let mask = 1 << bit;
    let before = (self.level[port] & self.known[port] & mask) != 0;
    match value {
      Some(high) => {
        self.known[port] |= mask;
        self.level[port] = if high { self.level[port] | mask } else { self.level[port] & !mask };
      }
      None => self.known[port] &= !mask,
    }
    let after = (self.level[port] & self.known[port] & mask) != 0;
    if before != after {
      self.external_edge(port, bit, after);
    }
  }

  fn set_analog(&mut self, pin: usize, volts: f64) {
    if let Some(slot) = self.analog.get_mut(pin) {
      *slot = volts;
    }
  }

  fn serial_input(&mut self, bytes: &[u8]) {
    if !self.variant.uart {
      return;
    }
    self.uart.incoming.extend(bytes.iter().copied());
    if self.uart.next_receive.is_none() {
      self.uart.next_receive = Some(self.time() + self.baud_ticks());
    }
  }

  fn take_serial(&mut self) -> Vec<u8> {
    std::mem::take(&mut self.serial_out)
  }

  fn serial_baud(&self) -> Option<u32> {
    if !self.variant.uart || self.ram[RCSTA as usize] & 0x80 == 0 {
      return None;
    }
    let divider = if self.ram[TXSTA as usize] & 0x04 != 0 { 16.0 } else { 64.0 };
    Some((self.fosc / (divider * (self.ram[SPBRG as usize] as f64 + 1.0))).round() as u32)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn chip(words: &[u16], chip: Chip) -> Pic14 {
    let mut program = Program { words: vec![0x3FFF; chip.spec().flash], eeprom: vec![0xFF; chip.spec().eeprom] };
    program.words[..words.len()].copy_from_slice(words);
    Pic14::new(chip, Rc::new(program), 4e6)
  }

  #[test]
  fn adds_and_branches() {
    let mut pic = chip(&[0x3005, 0x3E03, 0x00A0, 0x0BA0, 0x2803, 0x2805], Chip::Pic16f877a);
    pic.run(200 * pic.tcy, false);
    assert_eq!(pic.w, 8);
    assert_eq!(pic.ram[0x20], 0);
    assert_eq!(pic.pc, 5);
  }

  #[test]
  fn drives_output_through_banks() {
    let mut pic = chip(&[0x1683, 0x0185, 0x1283, 0x3001, 0x0085, 0x2805], Chip::Pic12f675);
    pic.run(20 * pic.tcy, false);
    assert_eq!(pic.drive(0), Drive::High);
    assert_eq!(pic.drive(1), Drive::Low);
  }

  #[test]
  fn small_midrange_drives_portb_and_skips_missing_channels() {
    assert_eq!(Chip::Pic16f876a.pin_count(), 22);
    let mut pic = chip(&[0x1683, 0x0186, 0x1283, 0x3001, 0x0086, 0x303D, 0x009F, 0x2807], Chip::Pic16f876a);
    pic.run(200 * pic.tcy, false);
    assert_eq!(pic.drive(6), Drive::High);
    assert_eq!(pic.drive(7), Drive::Low);
    assert_eq!(pic.ram[ADCON0 as usize] & 0x04, 0);
  }

  #[test]
  fn variants_follow_their_adc_width() {
    let words = [0x1683, 0x3080, 0x009F, 0x1283, 0x3005, 0x009F, 0x2806];
    let mut wide = chip(&words, Chip::Pic16f876a);
    let mut narrow = chip(&words, Chip::Pic16f876a);
    narrow.variant = Chip::Pic16f876a.variant(7.0);
    for pic in [&mut wide, &mut narrow] {
      pic.analog[0] = 2.5;
      pic.run(200 * pic.tcy, false);
    }
    assert_eq!(wide.ram[ADRESH as usize], 0x02);
    assert_eq!(narrow.ram[ADRESH as usize], 128);
    assert!(!narrow.variant.uart && narrow.variant.ccp == 1);
  }

  #[test]
  fn subtract_sets_carry_when_no_borrow() {
    let mut pic = chip(&[0x3003, 0x3C05, 0x2802], Chip::Pic16f877a);
    pic.run(10 * pic.tcy, false);
    assert_eq!(pic.w, 2);
    assert_eq!(pic.ram[STATUS as usize] & CARRY, CARRY);
  }
}
