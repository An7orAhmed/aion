use std::collections::VecDeque;

use crate::cpu::Avr;

pub const PINB: u16 = 0x23;
pub const PORTB: u16 = 0x25;
pub const TIFR0: u16 = 0x35;
pub const TIFR1: u16 = 0x36;
pub const TIFR2: u16 = 0x37;
pub const PCIFR: u16 = 0x3B;
pub const EIFR: u16 = 0x3C;
pub const EIMSK: u16 = 0x3D;
pub const EECR: u16 = 0x3F;
pub const EEDR: u16 = 0x40;
pub const EEARL: u16 = 0x41;
pub const EEARH: u16 = 0x42;
pub const TCCR0A: u16 = 0x44;
pub const TCCR0B: u16 = 0x45;
pub const TCNT0: u16 = 0x46;
pub const OCR0A: u16 = 0x47;
pub const OCR0B: u16 = 0x48;
pub const SPCR: u16 = 0x4C;
pub const SPSR: u16 = 0x4D;
pub const SPDR: u16 = 0x4E;
pub const SMCR: u16 = 0x53;
pub const SPL: u16 = 0x5D;
pub const SPH: u16 = 0x5E;
pub const SREG: u16 = 0x5F;
pub const PCICR: u16 = 0x68;
pub const EICRA: u16 = 0x69;
pub const PCMSK0: u16 = 0x6B;
pub const TIMSK0: u16 = 0x6E;
pub const TIMSK1: u16 = 0x6F;
pub const TIMSK2: u16 = 0x70;
pub const ADCL: u16 = 0x78;
pub const ADCH: u16 = 0x79;
pub const ADCSRA: u16 = 0x7A;
pub const ADCSRB: u16 = 0x7B;
pub const ADMUX: u16 = 0x7C;
pub const TCCR1A: u16 = 0x80;
pub const TCCR1B: u16 = 0x81;
pub const TCCR1C: u16 = 0x82;
pub const TCNT1L: u16 = 0x84;
pub const TCNT1H: u16 = 0x85;
pub const ICR1L: u16 = 0x86;
pub const ICR1H: u16 = 0x87;
pub const OCR1AL: u16 = 0x88;
pub const OCR1AH: u16 = 0x89;
pub const OCR1BL: u16 = 0x8A;
pub const OCR1BH: u16 = 0x8B;
pub const TCCR2A: u16 = 0xB0;
pub const TCCR2B: u16 = 0xB1;
pub const TCNT2: u16 = 0xB2;
pub const OCR2A: u16 = 0xB3;
pub const OCR2B: u16 = 0xB4;
pub const TWBR: u16 = 0xB8;
pub const TWSR: u16 = 0xB9;
pub const TWDR: u16 = 0xBB;
pub const TWCR: u16 = 0xBC;
pub const UCSR0A: u16 = 0xC0;
pub const UCSR0B: u16 = 0xC1;
pub const UCSR0C: u16 = 0xC2;
pub const UBRR0L: u16 = 0xC4;
pub const UBRR0H: u16 = 0xC5;
pub const UDR0: u16 = 0xC6;

const RXC: u8 = 0x80;
const TXC: u8 = 0x40;
const UDRE: u8 = 0x20;
const U2X: u8 = 0x02;
const RXEN: u8 = 0x10;
const TXEN: u8 = 0x08;
const ADEN: u8 = 0x80;
const ADSC: u8 = 0x40;
const ADATE: u8 = 0x20;
const ADIF: u8 = 0x10;
const ADIE: u8 = 0x08;
const SPIF: u8 = 0x80;
const SPE: u8 = 0x40;
const MSTR: u8 = 0x10;
const DORD: u8 = 0x20;
const CPOL: u8 = 0x08;
const CPHA: u8 = 0x04;
const MOSI: u8 = 1 << 3;
const MISO: u8 = 1 << 4;
const SCK: u8 = 1 << 5;
const SDA: u8 = 1 << 4;
const SCL: u8 = 1 << 5;
const MIN_SPI_HALF: u64 = 8;
const TWINT: u8 = 0x80;
const TWEA: u8 = 0x40;
const TWSTA: u8 = 0x20;
const TWSTO: u8 = 0x10;
const TWEN: u8 = 0x04;
const EERIE: u8 = 0x08;
const EEMPE: u8 = 0x04;
const EEPE: u8 = 0x02;
const EERE: u8 = 0x01;
const ADC_PRESCALES: [u64; 8] = [2, 2, 4, 8, 16, 32, 64, 128];
const SPI_DIVIDERS: [u64; 4] = [4, 16, 64, 128];
const COMPARE_PINS: [[(usize, u8); 2]; 3] = [[(2, 6), (2, 5)], [(0, 1), (0, 2)], [(0, 3), (2, 3)]];
const TIMER_CONTROL: [(u16, u16); 3] = [(TCCR0A, TCCR0B), (TCCR1A, TCCR1B), (TCCR2A, TCCR2B)];

#[derive(Clone, Default)]
pub struct Uart {
  pub tx_shift: u8,
  pub tx_done: Option<u64>,
  pub tx_buffer: Option<u8>,
  pub rx_queue: VecDeque<u8>,
  pub rx_at: Option<u64>,
  pub rx_data: u8,
}

#[derive(Clone, Default)]
pub struct Adc {
  pub done: Option<u64>,
  pub warmed: bool,
}

#[derive(Clone, Default)]
pub struct Spi {
  pub next: Option<u64>,
  pub half: u64,
  pub phase: u8,
  pub shift: u8,
  pub received: u8,
  pub mosi: bool,
  pub sck: bool,
}

#[derive(Clone, Copy)]
pub enum Line {
  Sda(bool),
  Scl(bool),
  Sample,
  Done,
}

#[derive(Clone, Copy, Default)]
pub enum Pending {
  #[default]
  Start,
  Address,
  Write,
  Read(bool),
  Stop,
}

#[derive(Clone)]
pub struct Twi {
  pub next: Option<u64>,
  pub script: VecDeque<Line>,
  pub pending: Pending,
  pub sda: bool,
  pub scl: bool,
  pub active: bool,
  pub addressing: bool,
  pub reading: bool,
  pub repeated: bool,
  pub shift: u8,
}

impl Default for Twi {
  fn default() -> Twi {
    Twi {
      next: None,
      script: VecDeque::new(),
      pending: Pending::Start,
      sda: true,
      scl: true,
      active: false,
      addressing: false,
      reading: false,
      repeated: false,
      shift: 0,
    }
  }
}

fn earliest(times: &[Option<u64>]) -> u64 {
  times.iter().flatten().copied().min().unwrap_or(u64::MAX)
}

impl Avr {
  fn byte(&self, address: u16) -> u8 {
    self.data[address as usize]
  }

  fn byte_mut(&mut self, address: u16) -> &mut u8 {
    &mut self.data[address as usize]
  }

  fn spi_master(&self) -> bool {
    self.byte(SPCR) & (SPE | MSTR) == SPE | MSTR
  }

  fn twi_enabled(&self) -> bool {
    self.byte(TWCR) & TWEN != 0
  }

  pub(crate) fn directions(&self, port: usize) -> u8 {
    let mut directions = self.data[PINB as usize + 3 * port + 1];
    if port == 0 && self.spi_master() {
      directions &= !MISO;
    }
    if port == 1 && self.twi_enabled() {
      directions &= !(SDA | SCL);
      if !self.twi.sda {
        directions |= SDA;
      }
      if !self.twi.scl {
        directions |= SCL;
      }
    }
    if port == 2 {
      let control = self.byte(UCSR0B);
      if control & TXEN != 0 {
        directions |= 2;
      }
      if control & RXEN != 0 {
        directions &= !1;
      }
    }
    directions
  }

  pub(crate) fn outputs(&self, port: usize) -> u8 {
    let mut outputs = self.data[PORTB as usize + 3 * port];
    for (timer, pins) in self.timers.iter().zip(COMPARE_PINS) {
      for (channel, (pin_port, bit)) in pins.into_iter().enumerate() {
        if pin_port == port && timer.connected(channel) {
          outputs = (outputs & !(1 << bit)) | ((timer.output[channel] as u8) << bit);
        }
      }
    }
    if port == 2 && self.byte(UCSR0B) & TXEN != 0 {
      outputs |= 2;
    }
    if port == 0 && self.spi_master() {
      let sck = self.spi.sck ^ (self.byte(SPCR) & CPOL != 0);
      outputs = (outputs & !(MOSI | SCK)) | if self.spi.mosi { MOSI } else { 0 } | if sck { SCK } else { 0 };
    }
    if port == 1 && self.twi_enabled() {
      outputs &= !(SDA | SCL);
    }
    outputs
  }

  pub(crate) fn refresh_pins(&mut self) {
    for port in 0..3 {
      let directions = self.directions(port);
      let pulls = self.data[PORTB as usize + 3 * port];
      let known = self.external_known[port];
      let outside = (known & self.external_value[port]) | (!known & pulls);
      let level = (directions & self.outputs(port)) | (!directions & outside);
      let changed = level ^ self.levels[port];
      self.levels[port] = level;
      if changed == 0 {
        continue;
      }
      if changed & self.byte(PCMSK0 + port as u16) != 0 {
        *self.byte_mut(PCIFR) |= 1 << port;
      }
      if port == 2 {
        for (index, bit) in [(0u8, 2u8), (1, 3)] {
          if changed & (1 << bit) == 0 {
            continue;
          }
          let rising = level & (1 << bit) != 0;
          let sense = (self.byte(EICRA) >> (2 * index)) & 3;
          if sense == 1 || (sense == 2 && !rising) || (sense == 3 && rising) {
            *self.byte_mut(EIFR) |= 1 << index;
          }
        }
      }
    }
  }

  fn pins_changed(&mut self) {
    self.refresh_pins();
    self.drives_dirty = true;
  }

  pub(crate) fn io_read(&mut self, address: u16) -> u8 {
    match address {
      0x23 | 0x26 | 0x29 => self.levels[(address - PINB) as usize / 3],
      TCNT0 => self.timers[0].counter as u8,
      TCNT2 => self.timers[2].counter as u8,
      TCNT1L => {
        let counter = self.timers[1].counter;
        self.temp = (counter >> 8) as u8;
        counter as u8
      }
      ICR1L => {
        let capture = self.timers[1].capture;
        self.temp = (capture >> 8) as u8;
        capture as u8
      }
      TCNT1H | ICR1H => self.temp,
      UDR0 => {
        *self.byte_mut(UCSR0A) &= !RXC;
        self.schedule_receive();
        self.uart.rx_data
      }
      SPDR => {
        *self.byte_mut(SPSR) &= !SPIF;
        self.spi.received
      }
      _ => self.byte(address),
    }
  }

  pub(crate) fn io_write(&mut self, address: u16, value: u8) {
    match address {
      0x23 | 0x26 | 0x29 => {
        *self.byte_mut(address + 2) ^= value;
        self.pins_changed();
      }
      0x24 | 0x25 | 0x27 | 0x28 | 0x2A | 0x2B => {
        *self.byte_mut(address) = value;
        self.pins_changed();
      }
      TIFR0 | TIFR1 | TIFR2 | PCIFR | EIFR => *self.byte_mut(address) &= !value,
      TCCR0A | TCCR0B | TCCR1A | TCCR1B | TCCR2A | TCCR2B => self.write_timer_control(address, value),
      TCCR1C => self.force_compare(1, value),
      TCNT0 => self.timers[0].counter = value as u16,
      TCNT2 => self.timers[2].counter = value as u16,
      TCNT1H | ICR1H | OCR1AH | OCR1BH => {
        self.temp = value;
        *self.byte_mut(address) = value;
      }
      TCNT1L => self.timers[1].counter = (self.temp as u16) << 8 | value as u16,
      ICR1L => {
        *self.byte_mut(address) = value;
        self.timers[1].capture = (self.temp as u16) << 8 | value as u16;
      }
      OCR1AL | OCR1BL => {
        *self.byte_mut(address) = value;
        *self.byte_mut(address + 1) = self.temp;
        let channel = ((address - OCR1AL) / 2) as usize;
        self.timers[1].write_compare(channel, (self.temp as u16) << 8 | value as u16);
      }
      OCR0A | OCR0B => {
        *self.byte_mut(address) = value;
        self.timers[0].write_compare((address - OCR0A) as usize, value as u16);
      }
      OCR2A | OCR2B => {
        *self.byte_mut(address) = value;
        self.timers[2].write_compare((address - OCR2A) as usize, value as u16);
      }
      UDR0 => self.transmit(value),
      UCSR0A => {
        let current = self.byte(UCSR0A);
        let cleared = if value & TXC != 0 { current & !TXC } else { current };
        *self.byte_mut(UCSR0A) = (cleared & !0x03) | (value & 0x03);
      }
      UCSR0B => {
        *self.byte_mut(UCSR0B) = value;
        self.pins_changed();
        self.schedule_receive();
      }
      ADCSRA => self.write_adc_control(value),
      ADCL | ADCH => {}
      EECR => self.write_eeprom_control(value),
      SPDR => self.write_spi(value),
      SPSR => *self.byte_mut(SPSR) = (self.byte(SPSR) & !1) | (value & 1),
      TWCR => self.write_twi_control(value),
      _ => *self.byte_mut(address) = value,
    }
  }

  pub(crate) fn write_bit(&mut self, address: u16, bit: u8, set: bool) {
    let mask = 1 << bit;
    match address {
      0x23 | 0x26 | 0x29 | TIFR0 | TIFR1 | TIFR2 | PCIFR | EIFR => {
        if set {
          self.io_write(address, mask);
        }
      }
      _ => {
        let current = self.byte(address);
        self.io_write(address, if set { current | mask } else { current & !mask });
      }
    }
  }

  fn write_timer_control(&mut self, address: u16, value: u8) {
    let index = TIMER_CONTROL.iter().position(|&(a, b)| a == address || b == address).unwrap();
    let timer = &mut self.timers[index];
    if address == TIMER_CONTROL[index].0 {
      timer.control_a = value;
    } else if index == 1 {
      timer.control_b = value;
    } else {
      timer.control_b = value & 0x3F;
    }
    let stored = if address == TIMER_CONTROL[index].1 && index != 1 { value & 0x3F } else { value };
    *self.byte_mut(address) = stored;
    if address == TIMER_CONTROL[index].1 && index != 1 {
      self.force_compare(index, value);
    }
    self.pins_changed();
  }

  fn force_compare(&mut self, index: usize, value: u8) {
    let mut changed = false;
    for channel in 0..2 {
      if value & (0x80 >> channel) != 0 {
        changed |= self.timers[index].force(channel);
      }
    }
    if changed {
      self.pins_changed();
    }
  }

  pub fn serial_baud(&self) -> Option<u32> {
    if self.byte(UCSR0B) & (TXEN | RXEN) == 0 {
      return None;
    }
    let rate = ((self.byte(UBRR0H) as f64 % 16.0) * 256.0) + self.byte(UBRR0L) as f64;
    let scale = if self.byte(UCSR0A) & U2X != 0 { 8.0 } else { 16.0 };
    Some((crate::cpu::CLOCK / (scale * (rate + 1.0))).round() as u32)
  }

  fn frame_cycles(&self) -> u64 {
    let rate = ((self.byte(UBRR0H) as u64 & 0xF) << 8) | self.byte(UBRR0L) as u64;
    let control = self.byte(UCSR0C);
    let data_bits = ((control >> 1) & 3) as u64 + 5;
    let parity = (control & 0x30 != 0) as u64;
    let stop = if control & 0x08 != 0 { 2 } else { 1 };
    let scale = if self.byte(UCSR0A) & U2X != 0 { 8 } else { 16 };
    (rate + 1) * scale * (1 + data_bits + parity + stop)
  }

  fn transmit(&mut self, value: u8) {
    if self.byte(UCSR0B) & TXEN == 0 {
      return;
    }
    if self.uart.tx_done.is_none() {
      self.uart.tx_shift = value;
      self.uart.tx_done = Some(self.cycles + self.frame_cycles());
      *self.byte_mut(UCSR0A) &= !TXC;
      self.reschedule();
    } else if self.uart.tx_buffer.is_none() {
      self.uart.tx_buffer = Some(value);
      *self.byte_mut(UCSR0A) &= !UDRE;
    }
  }

  pub(crate) fn schedule_receive(&mut self) {
    let ready = self.byte(UCSR0B) & RXEN != 0 && self.byte(UCSR0A) & RXC == 0;
    if ready && self.uart.rx_at.is_none() && !self.uart.rx_queue.is_empty() {
      self.uart.rx_at = Some(self.cycles + self.frame_cycles());
      self.reschedule();
    }
  }

  fn write_adc_control(&mut self, value: u8) {
    let current = self.byte(ADCSRA);
    let flag = if value & ADIF != 0 { 0 } else { current & ADIF };
    let running = current & ADSC;
    *self.byte_mut(ADCSRA) = (value & !ADIF & !ADSC) | flag | running;
    if value & ADEN == 0 {
      self.adc = Adc::default();
      *self.byte_mut(ADCSRA) &= !ADSC;
      self.reschedule();
      return;
    }
    if value & ADSC != 0 && self.adc.done.is_none() {
      self.start_conversion();
    }
  }

  fn start_conversion(&mut self) {
    let clocks = if self.adc.warmed { 13 } else { 25 };
    self.adc.warmed = true;
    let prescale = ADC_PRESCALES[(self.byte(ADCSRA) & 7) as usize];
    self.adc.done = Some(self.cycles + clocks * prescale);
    *self.byte_mut(ADCSRA) |= ADSC;
    self.reschedule();
  }

  fn finish_conversion(&mut self) {
    self.adc.done = None;
    let mux = self.byte(ADMUX);
    let volts = match mux & 0xF {
      channel @ 0..=7 => self.analog[channel as usize],
      8 => 0.314,
      14 => 1.1,
      _ => 0.0,
    };
    let reference = if mux >> 6 == 3 { 1.1 } else { 5.0 };
    let mut result = ((volts / reference) * 1024.0).floor().clamp(0.0, 1023.0) as u16;
    if mux & 0x20 != 0 {
      result <<= 6;
    }
    *self.byte_mut(ADCL) = result as u8;
    *self.byte_mut(ADCH) = (result >> 8) as u8;
    let control = self.byte(ADCSRA) | ADIF;
    let free_running = control & ADATE != 0 && self.byte(ADCSRB) & 7 == 0;
    *self.byte_mut(ADCSRA) = control & !ADSC;
    if free_running {
      self.start_conversion();
    }
  }

  fn write_eeprom_control(&mut self, value: u8) {
    if value & EEMPE != 0 && value & EEPE == 0 {
      self.eeprom_unlock_until = self.cycles + 4;
    }
    let address = (((self.byte(EEARH) as usize & 3) << 8) | self.byte(EEARL) as usize) & (self.eeprom.len() - 1);
    if value & EEPE != 0 && self.cycles <= self.eeprom_unlock_until {
      let mode = (value >> 4) & 3;
      let data = self.byte(EEDR);
      let cell = &mut self.eeprom[address];
      *cell = match mode {
        1 => 0xFF,
        2 => *cell & data,
        _ => data,
      };
      self.eeprom_unlock_until = 0;
    }
    if value & EERE != 0 {
      *self.byte_mut(EEDR) = self.eeprom[address];
      self.cycles += 4;
    }
    let unlocked = if self.cycles <= self.eeprom_unlock_until { EEMPE } else { 0 };
    *self.byte_mut(EECR) = (value & 0x38) | unlocked;
  }

  fn spi_lsb_first(&self) -> bool {
    self.byte(SPCR) & DORD != 0
  }

  fn spi_out_bit(&self) -> bool {
    let mask = if self.spi_lsb_first() { 1 } else { 0x80 };
    self.spi.shift & mask != 0
  }

  fn write_spi(&mut self, value: u8) {
    *self.byte_mut(SPSR) &= !SPIF;
    *self.byte_mut(SPDR) = value;
    if self.byte(SPCR) & SPE == 0 || self.spi.next.is_some() {
      return;
    }
    let divider = SPI_DIVIDERS[(self.byte(SPCR) & 3) as usize];
    let divider = if self.byte(SPSR) & 1 != 0 { divider / 2 } else { divider };
    self.spi.half = (divider / 2).max(MIN_SPI_HALF);
    self.spi.shift = value;
    self.spi.received = 0;
    self.spi.phase = 0;
    self.spi.sck = false;
    if self.byte(SPCR) & CPHA == 0 {
      self.spi.mosi = self.spi_out_bit();
    }
    self.spi.next = Some(self.cycles + self.spi.half);
    self.pins_changed();
    self.reschedule();
  }

  fn spi_sample(&mut self) {
    let miso = (self.levels[0] & MISO != 0) as u8;
    self.spi.received = if self.spi_lsb_first() {
      (self.spi.received >> 1) | (miso << 7)
    } else {
      (self.spi.received << 1) | miso
    };
  }

  fn spi_shift(&mut self) {
    self.spi.shift = if self.spi_lsb_first() { self.spi.shift >> 1 } else { self.spi.shift << 1 };
  }

  fn spi_edge(&mut self, at: u64) {
    let leading = self.spi.phase % 2 == 0;
    let late = self.byte(SPCR) & CPHA != 0;
    self.spi.phase += 1;
    self.spi.sck = leading;
    match (leading, late) {
      (true, false) | (false, true) => self.spi_sample(),
      (true, true) => {
        self.spi.mosi = self.spi_out_bit();
        self.spi_shift();
      }
      (false, false) => {
        self.spi_shift();
        if self.spi.phase < 16 {
          self.spi.mosi = self.spi_out_bit();
        }
      }
    }
    self.pins_changed();
    if self.spi.phase == 16 {
      self.spi.next = None;
      *self.byte_mut(SPSR) |= SPIF;
    } else {
      self.spi.next = Some(at + self.spi.half);
    }
  }

  fn twi_half(&self) -> u64 {
    let prescale = 1u64 << (2 * (self.byte(TWSR) & 3));
    (16 + 2 * self.byte(TWBR) as u64 * prescale) / 2
  }

  fn twi_begin(&mut self, pending: Pending, lines: Vec<Line>) {
    self.twi.pending = pending;
    self.twi.script = lines.into();
    self.twi.next = Some(self.cycles);
    self.reschedule();
  }

  fn twi_reset(&mut self) {
    self.twi = Twi::default();
  }

  fn write_twi_control(&mut self, value: u8) {
    let current = self.byte(TWCR);
    let flag = if value & TWINT != 0 { 0 } else { current & TWINT };
    *self.byte_mut(TWCR) = (value & !TWINT) | flag;
    if value & TWEN == 0 {
      self.twi_reset();
    } else if value & TWINT != 0 {
      if value & TWSTA != 0 {
        let repeated = self.twi.active;
        let lines = if repeated {
          vec![Line::Sda(true), Line::Scl(true), Line::Sda(false), Line::Scl(false), Line::Done]
        } else {
          vec![Line::Sda(false), Line::Scl(false), Line::Done]
        };
        self.twi.active = true;
        self.twi.repeated = repeated;
        self.twi_begin(Pending::Start, lines);
      } else if value & TWSTO != 0 {
        if self.twi.active {
          self.twi_begin(Pending::Stop, vec![Line::Sda(false), Line::Scl(true), Line::Sda(true), Line::Done]);
        } else {
          *self.byte_mut(TWCR) &= !TWSTO;
        }
      } else if self.twi.active && self.twi.reading && !self.twi.addressing {
        let ack = value & TWEA != 0;
        let mut lines = vec![Line::Sda(true)];
        for _ in 0..8 {
          lines.extend([Line::Scl(true), Line::Sample, Line::Scl(false)]);
        }
        lines.extend([Line::Sda(!ack), Line::Scl(true), Line::Scl(false), Line::Done]);
        self.twi_begin(Pending::Read(ack), lines);
      } else if self.twi.active {
        let byte = self.byte(TWDR);
        let mut lines = Vec::new();
        for bit in (0..8).rev() {
          lines.extend([Line::Sda(byte >> bit & 1 != 0), Line::Scl(true), Line::Scl(false)]);
        }
        lines.extend([Line::Sda(true), Line::Scl(true), Line::Sample, Line::Scl(false), Line::Done]);
        let pending = if self.twi.addressing { Pending::Address } else { Pending::Write };
        self.twi_begin(pending, lines);
      }
    }
    if (current ^ value) & TWEN != 0 {
      self.pins_changed();
    }
  }

  fn twi_status(&mut self, status: u8) {
    *self.byte_mut(TWSR) = (self.byte(TWSR) & 3) | status;
    *self.byte_mut(TWCR) |= TWINT;
  }

  fn twi_finish(&mut self) {
    let acked = self.twi.shift & 1 == 0;
    match self.twi.pending {
      Pending::Start => {
        self.twi.addressing = true;
        self.twi.reading = false;
        self.twi_status(if self.twi.repeated { 0x10 } else { 0x08 });
      }
      Pending::Address => {
        let read = self.byte(TWDR) & 1 != 0;
        self.twi.addressing = false;
        self.twi.reading = read && acked;
        let status = match (read, acked) {
          (false, true) => 0x18,
          (false, false) => 0x20,
          (true, true) => 0x40,
          (true, false) => 0x48,
        };
        self.twi_status(status);
      }
      Pending::Write => self.twi_status(if acked { 0x28 } else { 0x30 }),
      Pending::Read(ack) => {
        *self.byte_mut(TWDR) = self.twi.shift;
        self.twi_status(if ack { 0x50 } else { 0x58 });
      }
      Pending::Stop => {
        self.twi.active = false;
        self.twi.addressing = false;
        self.twi.reading = false;
        *self.byte_mut(TWCR) &= !TWSTO;
        *self.byte_mut(TWSR) = (self.byte(TWSR) & 3) | 0xF8;
      }
    }
  }

  fn twi_step(&mut self, at: u64) {
    self.twi.next = None;
    while let Some(line) = self.twi.script.pop_front() {
      match line {
        Line::Sda(level) | Line::Scl(level) => {
          if matches!(line, Line::Sda(_)) {
            self.twi.sda = level;
          } else {
            self.twi.scl = level;
          }
          self.pins_changed();
          self.twi.next = Some(at + self.twi_half());
          return;
        }
        Line::Sample => {
          let bit = (self.levels[1] & SDA != 0) as u8;
          self.twi.shift = (self.twi.shift << 1) | bit;
        }
        Line::Done => self.twi_finish(),
      }
    }
  }

  fn reschedule(&mut self) {
    self.next_event = earliest(&[self.uart.tx_done, self.uart.rx_at, self.adc.done, self.spi.next, self.twi.next]);
  }

  fn process_events(&mut self) {
    let now = self.cycles;
    if let Some(done) = self.uart.tx_done.filter(|&done| now >= done) {
      self.serial_out.push(self.uart.tx_shift);
      match self.uart.tx_buffer.take() {
        Some(next) => {
          self.uart.tx_shift = next;
          self.uart.tx_done = Some(done + self.frame_cycles());
          *self.byte_mut(UCSR0A) |= UDRE;
        }
        None => {
          self.uart.tx_done = None;
          *self.byte_mut(UCSR0A) |= TXC;
        }
      }
    }
    if self.uart.rx_at.is_some_and(|at| now >= at) {
      self.uart.rx_at = None;
      if let Some(byte) = self.uart.rx_queue.pop_front() {
        self.uart.rx_data = byte;
        *self.byte_mut(UCSR0A) |= RXC;
      }
    }
    if self.adc.done.is_some_and(|done| now >= done) {
      self.finish_conversion();
    }
    while let Some(at) = self.spi.next.filter(|&at| now >= at) {
      self.spi_edge(at);
    }
    while let Some(at) = self.twi.next.filter(|&at| now >= at) {
      self.twi_step(at);
    }
    self.reschedule();
  }

  pub(crate) fn advance(&mut self, cycles: u64) {
    let from = self.cycles;
    let to = from + cycles;
    self.cycles = to;
    let mut changed = false;
    for index in 0..3 {
      let Some(shift) = self.timers[index].shift() else {
        continue;
      };
      let ticks = (to >> shift) - (from >> shift);
      for _ in 0..ticks {
        let (flags, toggled) = self.timers[index].tick();
        self.data[TIFR0 as usize + index] |= flags;
        changed |= toggled;
      }
    }
    if changed {
      self.pins_changed();
    }
    if to >= self.next_event {
      self.process_events();
    }
  }

  fn external_pending(&self, index: u8) -> bool {
    if self.byte(EIMSK) & (1 << index) == 0 {
      return false;
    }
    let level_mode = (self.byte(EICRA) >> (2 * index)) & 3 == 0;
    let low = self.levels[2] & (1 << (2 + index)) == 0;
    self.byte(EIFR) & (1 << index) != 0 || (level_mode && low)
  }

  pub(crate) fn pending_vector(&self) -> Option<u8> {
    for index in 0..2 {
      if self.external_pending(index) {
        return Some(1 + index);
      }
    }
    let changes = self.byte(PCICR) & self.byte(PCIFR);
    if changes != 0 {
      return Some(3 + changes.trailing_zeros() as u8);
    }
    let timer_vectors = [(TIFR2, TIMSK2, 7u8), (TIFR1, TIMSK1, 10), (TIFR0, TIMSK0, 14)];
    for (flags, mask, base) in timer_vectors {
      let active = self.byte(flags) & self.byte(mask);
      if active == 0 {
        continue;
      }
      let order: &[(u8, u8)] = if base == 10 { &[(5, 0), (1, 1), (2, 2), (0, 3)] } else { &[(1, 0), (2, 1), (0, 2)] };
      for &(bit, offset) in order {
        if active & (1 << bit) != 0 {
          return Some(base + offset);
        }
      }
    }
    if self.byte(SPCR) & 0x80 != 0 && self.byte(SPSR) & SPIF != 0 {
      return Some(17);
    }
    let (status, control) = (self.byte(UCSR0A), self.byte(UCSR0B));
    for (flag, enable, vector) in [(RXC, 0x80, 18), (UDRE, 0x20, 19), (TXC, 0x40, 20)] {
      if status & flag != 0 && control & enable != 0 {
        return Some(vector);
      }
    }
    let adc = self.byte(ADCSRA);
    if adc & ADIF != 0 && adc & ADIE != 0 {
      return Some(21);
    }
    if self.byte(EECR) & EERIE != 0 {
      return Some(22);
    }
    if self.byte(TWCR) & 1 != 0 && self.byte(TWCR) & TWINT != 0 {
      return Some(24);
    }
    None
  }

  pub(crate) fn acknowledge(&mut self, vector: u8) {
    let (address, mask) = match vector {
      1 | 2 => (EIFR, 1 << (vector - 1)),
      3..=5 => (PCIFR, 1 << (vector - 3)),
      7 => (TIFR2, 2),
      8 => (TIFR2, 4),
      9 => (TIFR2, 1),
      10 => (TIFR1, 32),
      11 => (TIFR1, 2),
      12 => (TIFR1, 4),
      13 => (TIFR1, 1),
      14 => (TIFR0, 2),
      15 => (TIFR0, 4),
      16 => (TIFR0, 1),
      17 => (SPSR, SPIF),
      20 => (UCSR0A, TXC),
      21 => (ADCSRA, ADIF),
      _ => return,
    };
    *self.byte_mut(address) &= !mask;
  }
}
