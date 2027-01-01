use std::collections::VecDeque;
use std::rc::Rc;

use crate::decode::{Op, Pointer, Step, decode, is_two_words};
use crate::hex::parse_hex;
use crate::io::*;
use crate::timer::Timer;
pub use mcu_core::Drive;
use mcu_core::{Core, period};

pub const FLASH_WORDS: usize = 0x4000;
pub const DATA_SIZE: usize = 0x900;
pub const CLOCK: f64 = 16e6;
pub const PIN_COUNT: usize = 20;
const ANALOG_PINS: usize = 14;
const SLEEP_CHUNK: u64 = 16;

const CARRY: u8 = 1;
const ZERO: u8 = 2;
const NEGATIVE: u8 = 4;
const OVERFLOW: u8 = 8;
const SIGN: u8 = 16;
const TRANSFER: u8 = 64;
const INTERRUPT: u8 = 128;
const ARITHMETIC: u8 = 0x3F;
const LOGIC: u8 = ZERO | NEGATIVE | OVERFLOW | SIGN;
const SHIFT: u8 = LOGIC | CARRY;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct AvrChip {
  pub flash: usize,
  pub ram_end: u16,
  pub eeprom: usize,
  pub vector_words: u32,
}

pub const AVR_CHIPS: [AvrChip; 4] = [
  AvrChip { flash: 32 * 1024, ram_end: 0x8FF, eeprom: 1024, vector_words: 2 },
  AvrChip { flash: 16 * 1024, ram_end: 0x4FF, eeprom: 512, vector_words: 2 },
  AvrChip { flash: 8 * 1024, ram_end: 0x4FF, eeprom: 512, vector_words: 1 },
  AvrChip { flash: 4 * 1024, ram_end: 0x2FF, eeprom: 256, vector_words: 1 },
];

impl AvrChip {
  pub fn variant(index: f64) -> AvrChip {
    AVR_CHIPS[(index.round().max(0.0) as usize).min(AVR_CHIPS.len() - 1)]
  }
}

pub struct Program {
  words: Vec<u16>,
  ops: Vec<Op>,
}

impl Program {
  pub fn from_bytes(bytes: &[u8]) -> Result<Program, String> {
    if bytes.len() > FLASH_WORDS * 2 {
      return Err("Program does not fit in 32 KB flash".into());
    }
    let mut words = vec![0xFFFF; FLASH_WORDS];
    for (index, pair) in bytes.chunks(2).enumerate() {
      words[index] = pair[0] as u16 | (*pair.get(1).unwrap_or(&0xFF) as u16) << 8;
    }
    let ops = words.iter().map(|&word| decode(word)).collect();
    Ok(Program { words, ops })
  }

  pub fn from_hex(text: &str) -> Result<Program, String> {
    Program::from_bytes(&parse_hex(text)?)
  }

  pub fn from_words(words: &[u16]) -> Program {
    let bytes: Vec<u8> = words.iter().flat_map(|word| word.to_le_bytes()).collect();
    Program::from_bytes(&bytes).expect("program fits")
  }

  fn byte(&self, address: u16) -> u8 {
    let word = self.words[(address as usize >> 1) & (FLASH_WORDS - 1)];
    (word >> (8 * (address & 1))) as u8
  }
}

#[derive(Clone)]
pub struct Avr {
  pub(crate) program: Rc<Program>,
  chip: AvrChip,
  pub(crate) data: Vec<u8>,
  pub(crate) eeprom: Vec<u8>,
  pub pc: u32,
  pub cycles: u64,
  pub(crate) sleeping: bool,
  interrupt_delay: bool,
  pub(crate) temp: u8,
  pub(crate) timers: [Timer; 3],
  pub(crate) external_known: [u8; 3],
  pub(crate) external_value: [u8; 3],
  pub(crate) levels: [u8; 3],
  pub(crate) analog: [f64; 8],
  pub(crate) uart: Uart,
  pub(crate) adc: Adc,
  pub(crate) spi: Spi,
  pub(crate) twi: Twi,
  pub(crate) eeprom_unlock_until: u64,
  pub(crate) next_event: u64,
  pub(crate) drives_dirty: bool,
  drives: u64,
  pub serial_out: Vec<u8>,
}

fn add_flags(a: u8, b: u8, result: u8) -> u8 {
  let carries = (a & b) | (b & !result) | (!result & a);
  let overflow = ((a & b & !result) | (!a & !b & result)) >> 7;
  let negative = result >> 7;
  (carries >> 7)
    | ((result == 0) as u8) << 1
    | negative << 2
    | overflow << 3
    | (negative ^ overflow) << 4
    | ((carries >> 3) & 1) << 5
}

fn sub_flags(a: u8, b: u8, result: u8) -> u8 {
  let borrows = (!a & b) | (b & result) | (result & !a);
  let overflow = ((a & !b & !result) | (!a & b & result)) >> 7;
  let negative = result >> 7;
  (borrows >> 7)
    | ((result == 0) as u8) << 1
    | negative << 2
    | overflow << 3
    | (negative ^ overflow) << 4
    | ((borrows >> 3) & 1) << 5
}

fn logic_flags(result: u8) -> u8 {
  let negative = result >> 7;
  ((result == 0) as u8) << 1 | negative << 2 | negative << 4
}

fn count_flags(result: u8, overflow: bool) -> u8 {
  let negative = result >> 7;
  let overflow = overflow as u8;
  ((result == 0) as u8) << 1 | negative << 2 | overflow << 3 | (negative ^ overflow) << 4
}

fn shift_flags(result: u8, carry: u8) -> u8 {
  let negative = result >> 7;
  let overflow = negative ^ carry;
  carry | ((result == 0) as u8) << 1 | negative << 2 | overflow << 3 | (negative ^ overflow) << 4
}

impl Avr {
  pub fn new(program: Rc<Program>) -> Avr {
    Avr::with_chip(program, AVR_CHIPS[0])
  }

  pub fn with_chip(program: Rc<Program>, chip: AvrChip) -> Avr {
    let mut avr = Avr {
      program,
      chip,
      data: vec![0; DATA_SIZE],
      eeprom: vec![0xFF; chip.eeprom],
      pc: 0,
      cycles: 0,
      sleeping: false,
      interrupt_delay: false,
      temp: 0,
      timers: [Timer::new(false, false), Timer::new(true, false), Timer::new(false, true)],
      external_known: [0; 3],
      external_value: [0; 3],
      levels: [0; 3],
      analog: [0.0; 8],
      uart: Uart::default(),
      adc: Adc::default(),
      spi: Spi::default(),
      twi: Twi::default(),
      eeprom_unlock_until: 0,
      next_event: u64::MAX,
      drives_dirty: false,
      drives: 0,
      serial_out: Vec::new(),
    };
    avr.set_stack(chip.ram_end);
    avr.data[UCSR0A as usize] = 0x20;
    avr.data[UCSR0C as usize] = 0x06;
    avr.data[TWSR as usize] = 0xF8;
    avr.data[TWDR as usize] = 0xFF;
    avr.drives = avr.drive_bits();
    avr
  }

  pub fn time(&self) -> f64 {
    self.cycles as f64 / CLOCK
  }

  pub fn register(&self, index: usize) -> u8 {
    self.data[index]
  }

  pub fn set_register(&mut self, index: usize, value: u8) {
    self.data[index] = value;
  }

  pub fn sreg(&self) -> u8 {
    self.data[SREG as usize]
  }

  pub fn stack(&self) -> u16 {
    u16::from_le_bytes([self.data[SPL as usize], self.data[SPH as usize]])
  }

  pub fn eeprom(&self) -> &[u8] {
    &self.eeprom
  }

  fn set_stack(&mut self, value: u16) {
    let [low, high] = value.to_le_bytes();
    self.data[SPL as usize] = low;
    self.data[SPH as usize] = high;
  }

  fn set_flags(&mut self, mask: u8, values: u8) {
    let sreg = &mut self.data[SREG as usize];
    *sreg = (*sreg & !mask) | (values & mask);
  }

  fn flag(&self, mask: u8) -> bool {
    self.data[SREG as usize] & mask != 0
  }

  fn pair(&self, index: usize) -> u16 {
    u16::from_le_bytes([self.data[index], self.data[index + 1]])
  }

  fn set_pair(&mut self, index: usize, value: u16) {
    let [low, high] = value.to_le_bytes();
    self.data[index] = low;
    self.data[index + 1] = high;
  }

  fn pointer_index(pointer: Pointer) -> usize {
    match pointer {
      Pointer::X => 26,
      Pointer::Y => 28,
      Pointer::Z => 30,
    }
  }

  pub(crate) fn read(&mut self, address: u16) -> u8 {
    match address {
      0..0x20 => self.data[address as usize],
      0x20..0x100 => self.io_read(address),
      _ => *self.data.get(address as usize).unwrap_or(&0),
    }
  }

  pub(crate) fn write(&mut self, address: u16, value: u8) {
    match address {
      0..0x20 => self.data[address as usize] = value,
      0x20..0x100 => self.io_write(address, value),
      _ => {
        if let Some(slot) = self.data.get_mut(address as usize) {
          *slot = value;
        }
      }
    }
  }

  fn push(&mut self, value: u8) {
    let stack = self.stack();
    self.write(stack, value);
    self.set_stack(stack.wrapping_sub(1));
  }

  fn pop(&mut self) -> u8 {
    let stack = self.stack().wrapping_add(1);
    self.set_stack(stack);
    self.read(stack)
  }

  fn push_pc(&mut self, pc: u32) {
    self.push(pc as u8);
    self.push((pc >> 8) as u8);
  }

  fn pop_pc(&mut self) -> u32 {
    let high = self.pop() as u32;
    let low = self.pop() as u32;
    (high << 8 | low) & (FLASH_WORDS as u32 - 1)
  }

  fn fetch(&mut self) -> u16 {
    let word = self.program.words[self.pc as usize & (FLASH_WORDS - 1)];
    self.pc = (self.pc + 1) & (FLASH_WORDS as u32 - 1);
    word
  }

  fn skip(&mut self) -> u32 {
    let word = self.program.words[self.pc as usize & (FLASH_WORDS - 1)];
    let size = if is_two_words(word) { 2 } else { 1 };
    self.pc = (self.pc + size) & (FLASH_WORDS as u32 - 1);
    1 + size
  }

  fn relative(&mut self, offset: i32) {
    self.pc = (self.pc as i32 + offset) as u32 & (FLASH_WORDS as u32 - 1);
  }

  fn add(&mut self, destination: u8, source: u8, carry: bool) {
    let (a, b) = (self.data[destination as usize], self.data[source as usize]);
    let result = a.wrapping_add(b).wrapping_add(carry as u8);
    self.data[destination as usize] = result;
    self.set_flags(ARITHMETIC, add_flags(a, b, result));
  }

  fn subtract(&mut self, destination: u8, b: u8, chained: bool, store: bool) {
    let a = self.data[destination as usize];
    let borrow = chained && self.flag(CARRY);
    let result = a.wrapping_sub(b).wrapping_sub(borrow as u8);
    let mut flags = sub_flags(a, b, result);
    if chained && !self.flag(ZERO) {
      flags &= !ZERO;
    }
    self.set_flags(ARITHMETIC, flags);
    if store {
      self.data[destination as usize] = result;
    }
  }

  fn logic(&mut self, destination: u8, result: u8) {
    self.data[destination as usize] = result;
    self.set_flags(LOGIC, logic_flags(result));
  }

  fn multiply(&mut self, product: u16, fractional: bool) -> u32 {
    let carry = (product >> 15) as u8;
    let result = if fractional { product << 1 } else { product };
    self.set_pair(0, result);
    self.set_flags(CARRY | ZERO, carry | ((result == 0) as u8) << 1);
    2
  }

  fn load(&mut self, pointer: Pointer, step: Step, offset: u8) -> u16 {
    let index = Self::pointer_index(pointer);
    let mut address = self.pair(index);
    match step {
      Step::PreDec => {
        address = address.wrapping_sub(1);
        self.set_pair(index, address);
      }
      Step::PostInc => self.set_pair(index, address.wrapping_add(1)),
      Step::Plain => {}
    }
    address.wrapping_add(offset as u16)
  }

  fn execute(&mut self) -> u32 {
    let op = self.program.ops[self.pc as usize & (FLASH_WORDS - 1)];
    self.pc = (self.pc + 1) & (FLASH_WORDS as u32 - 1);
    match op {
      Op::Nop | Op::Break | Op::Wdr | Op::Spm | Op::Unknown(_) => 1,
      Op::Movw(d, r) => {
        let value = self.pair(r as usize);
        self.set_pair(d as usize, value);
        1
      }
      Op::Mul(d, r) => {
        let product = self.data[d as usize] as u16 * self.data[r as usize] as u16;
        self.multiply(product, false)
      }
      Op::Muls(d, r) => {
        let product = self.data[d as usize] as i8 as i16 * self.data[r as usize] as i8 as i16;
        self.multiply(product as u16, false)
      }
      Op::Mulsu(d, r) => {
        let product = self.data[d as usize] as i8 as i16 * self.data[r as usize] as i16;
        self.multiply(product as u16, false)
      }
      Op::Fmul(d, r) => {
        let product = self.data[d as usize] as u16 * self.data[r as usize] as u16;
        self.multiply(product, true)
      }
      Op::Fmuls(d, r) => {
        let product = self.data[d as usize] as i8 as i16 * self.data[r as usize] as i8 as i16;
        self.multiply(product as u16, true)
      }
      Op::Fmulsu(d, r) => {
        let product = self.data[d as usize] as i8 as i16 * self.data[r as usize] as i16;
        self.multiply(product as u16, true)
      }
      Op::Add(d, r) => {
        self.add(d, r, false);
        1
      }
      Op::Adc(d, r) => {
        let carry = self.flag(CARRY);
        self.add(d, r, carry);
        1
      }
      Op::Sub(d, r) => {
        self.subtract(d, self.data[r as usize], false, true);
        1
      }
      Op::Sbc(d, r) => {
        self.subtract(d, self.data[r as usize], true, true);
        1
      }
      Op::Cp(d, r) => {
        self.subtract(d, self.data[r as usize], false, false);
        1
      }
      Op::Cpc(d, r) => {
        self.subtract(d, self.data[r as usize], true, false);
        1
      }
      Op::Subi(d, k) => {
        self.subtract(d, k, false, true);
        1
      }
      Op::Sbci(d, k) => {
        self.subtract(d, k, true, true);
        1
      }
      Op::Cpi(d, k) => {
        self.subtract(d, k, false, false);
        1
      }
      Op::Cpse(d, r) => {
        if self.data[d as usize] == self.data[r as usize] { self.skip() } else { 1 }
      }
      Op::And(d, r) => {
        self.logic(d, self.data[d as usize] & self.data[r as usize]);
        1
      }
      Op::Or(d, r) => {
        self.logic(d, self.data[d as usize] | self.data[r as usize]);
        1
      }
      Op::Eor(d, r) => {
        self.logic(d, self.data[d as usize] ^ self.data[r as usize]);
        1
      }
      Op::Andi(d, k) => {
        self.logic(d, self.data[d as usize] & k);
        1
      }
      Op::Ori(d, k) => {
        self.logic(d, self.data[d as usize] | k);
        1
      }
      Op::Mov(d, r) => {
        self.data[d as usize] = self.data[r as usize];
        1
      }
      Op::Ldi(d, k) => {
        self.data[d as usize] = k;
        1
      }
      Op::Ldd(d, pointer, offset) => {
        let address = self.load(pointer, Step::Plain, offset);
        self.data[d as usize] = self.read(address);
        2
      }
      Op::Std(pointer, offset, r) => {
        let address = self.load(pointer, Step::Plain, offset);
        self.write(address, self.data[r as usize]);
        2
      }
      Op::Ld(d, pointer, step) => {
        let address = self.load(pointer, step, 0);
        self.data[d as usize] = self.read(address);
        2
      }
      Op::St(pointer, step, r) => {
        let value = self.data[r as usize];
        let address = self.load(pointer, step, 0);
        self.write(address, value);
        2
      }
      Op::Lds(d) => {
        let address = self.fetch();
        self.data[d as usize] = self.read(address);
        2
      }
      Op::Sts(r) => {
        let address = self.fetch();
        self.write(address, self.data[r as usize]);
        2
      }
      Op::Lpm(d, increment) => {
        let address = self.pair(30);
        self.data[d as usize] = self.program.byte(address);
        if increment {
          self.set_pair(30, address.wrapping_add(1));
        }
        3
      }
      Op::Push(r) => {
        self.push(self.data[r as usize]);
        2
      }
      Op::Pop(d) => {
        self.data[d as usize] = self.pop();
        2
      }
      Op::Com(d) => {
        let result = !self.data[d as usize];
        self.data[d as usize] = result;
        self.set_flags(SHIFT, logic_flags(result) | CARRY);
        1
      }
      Op::Neg(d) => {
        let a = self.data[d as usize];
        self.subtract_from_zero(d, a);
        1
      }
      Op::Swap(d) => {
        self.data[d as usize] = self.data[d as usize].rotate_left(4);
        1
      }
      Op::Inc(d) => {
        let result = self.data[d as usize].wrapping_add(1);
        self.data[d as usize] = result;
        self.set_flags(LOGIC, count_flags(result, result == 0x80));
        1
      }
      Op::Dec(d) => {
        let result = self.data[d as usize].wrapping_sub(1);
        self.data[d as usize] = result;
        self.set_flags(LOGIC, count_flags(result, result == 0x7F));
        1
      }
      Op::Asr(d) => {
        let a = self.data[d as usize];
        let result = (a >> 1) | (a & 0x80);
        self.data[d as usize] = result;
        self.set_flags(SHIFT, shift_flags(result, a & 1));
        1
      }
      Op::Lsr(d) => {
        let a = self.data[d as usize];
        let result = a >> 1;
        self.data[d as usize] = result;
        self.set_flags(SHIFT, shift_flags(result, a & 1));
        1
      }
      Op::Ror(d) => {
        let a = self.data[d as usize];
        let result = (a >> 1) | (self.flag(CARRY) as u8) << 7;
        self.data[d as usize] = result;
        self.set_flags(SHIFT, shift_flags(result, a & 1));
        1
      }
      Op::Jmp => {
        let target = self.fetch();
        self.pc = target as u32 & (FLASH_WORDS as u32 - 1);
        3
      }
      Op::Call => {
        let target = self.fetch();
        self.push_pc(self.pc);
        self.pc = target as u32 & (FLASH_WORDS as u32 - 1);
        4
      }
      Op::Rjmp(offset) => {
        self.relative(offset as i32);
        2
      }
      Op::Rcall(offset) => {
        self.push_pc(self.pc);
        self.relative(offset as i32);
        3
      }
      Op::Ijmp => {
        self.pc = self.pair(30) as u32 & (FLASH_WORDS as u32 - 1);
        2
      }
      Op::Icall => {
        self.push_pc(self.pc);
        self.pc = self.pair(30) as u32 & (FLASH_WORDS as u32 - 1);
        3
      }
      Op::Ret => {
        self.pc = self.pop_pc();
        4
      }
      Op::Reti => {
        self.pc = self.pop_pc();
        self.set_flags(INTERRUPT, INTERRUPT);
        self.interrupt_delay = true;
        4
      }
      Op::Bset(bit) => {
        self.set_flags(1 << bit, 0xFF);
        if bit == 7 {
          self.interrupt_delay = true;
        }
        1
      }
      Op::Bclr(bit) => {
        self.set_flags(1 << bit, 0);
        1
      }
      Op::Brbs(bit, offset) => {
        if self.flag(1 << bit) {
          self.relative(offset as i32);
          2
        } else {
          1
        }
      }
      Op::Brbc(bit, offset) => {
        if !self.flag(1 << bit) {
          self.relative(offset as i32);
          2
        } else {
          1
        }
      }
      Op::Sleep => {
        if self.data[SMCR as usize] & 1 != 0 {
          self.sleeping = true;
        }
        1
      }
      Op::Adiw(d, k) => {
        let a = self.pair(d as usize);
        let result = a.wrapping_add(k as u16);
        self.set_pair(d as usize, result);
        let high = (a >> 15) as u8;
        let negative = (result >> 15) as u8;
        let overflow = !high & negative & 1;
        let carry = !negative & high & 1;
        self.set_flags(SHIFT, carry | ((result == 0) as u8) << 1 | negative << 2 | overflow << 3 | (negative ^ overflow) << 4);
        2
      }
      Op::Sbiw(d, k) => {
        let a = self.pair(d as usize);
        let result = a.wrapping_sub(k as u16);
        self.set_pair(d as usize, result);
        let high = (a >> 15) as u8;
        let negative = (result >> 15) as u8;
        let overflow = high & !negative & 1;
        let carry = negative & !high & 1;
        self.set_flags(SHIFT, carry | ((result == 0) as u8) << 1 | negative << 2 | overflow << 3 | (negative ^ overflow) << 4);
        2
      }
      Op::In(d, address) => {
        self.data[d as usize] = self.read(address as u16 + 0x20);
        1
      }
      Op::Out(address, r) => {
        self.write(address as u16 + 0x20, self.data[r as usize]);
        1
      }
      Op::Cbi(address, bit) => {
        self.write_bit(address as u16 + 0x20, bit, false);
        2
      }
      Op::Sbi(address, bit) => {
        self.write_bit(address as u16 + 0x20, bit, true);
        2
      }
      Op::Sbic(address, bit) => {
        if self.read(address as u16 + 0x20) & (1 << bit) == 0 { self.skip() } else { 1 }
      }
      Op::Sbis(address, bit) => {
        if self.read(address as u16 + 0x20) & (1 << bit) != 0 { self.skip() } else { 1 }
      }
      Op::Sbrc(r, bit) => {
        if self.data[r as usize] & (1 << bit) == 0 { self.skip() } else { 1 }
      }
      Op::Sbrs(r, bit) => {
        if self.data[r as usize] & (1 << bit) != 0 { self.skip() } else { 1 }
      }
      Op::Bst(d, bit) => {
        let value = if self.data[d as usize] & (1 << bit) != 0 { TRANSFER } else { 0 };
        self.set_flags(TRANSFER, value);
        1
      }
      Op::Bld(d, bit) => {
        let mask = 1 << bit;
        let value = self.data[d as usize];
        self.data[d as usize] = if self.flag(TRANSFER) { value | mask } else { value & !mask };
        1
      }
    }
  }

  fn subtract_from_zero(&mut self, destination: u8, a: u8) {
    let result = 0u8.wrapping_sub(a);
    self.data[destination as usize] = result;
    let negative = result >> 7;
    let overflow = (result == 0x80) as u8;
    let flags = (result != 0) as u8
      | ((result == 0) as u8) << 1
      | negative << 2
      | overflow << 3
      | (negative ^ overflow) << 4
      | (((result | a) >> 3) & 1) << 5;
    self.set_flags(ARITHMETIC, flags);
  }

  fn enter_interrupt(&mut self, vector: u8) {
    self.acknowledge(vector);
    self.push_pc(self.pc);
    self.set_flags(INTERRUPT, 0);
    self.pc = self.chip.vector_words * vector as u32;
  }

  pub fn step(&mut self, limit: u64) {
    if self.sleeping {
      if self.pending_vector().is_none() {
        let chunk = SLEEP_CHUNK.min(limit.saturating_sub(self.cycles)).min(self.next_event.saturating_sub(self.cycles)).max(1);
        self.advance(chunk);
        return;
      }
      self.sleeping = false;
    }
    if !self.interrupt_delay && self.flag(INTERRUPT) {
      if let Some(vector) = self.pending_vector() {
        self.enter_interrupt(vector);
        self.advance(4);
        return;
      }
    }
    self.interrupt_delay = false;
    let cycles = self.execute();
    self.advance(cycles as u64);
  }

  pub fn run(&mut self, until: u64, stop_on_change: bool) -> bool {
    while self.cycles < until {
      self.step(until);
      if stop_on_change && self.take_drive_change() {
        return true;
      }
    }
    false
  }

  pub fn take_drive_change(&mut self) -> bool {
    if !self.drives_dirty {
      return false;
    }
    self.drives_dirty = false;
    let bits = self.drive_bits();
    let changed = bits != self.drives;
    self.drives = bits;
    changed
  }

  fn drive_bits(&self) -> u64 {
    (0..PIN_COUNT).fold(0, |bits, pin| bits | (self.pin_drive_bits(pin) << (2 * pin)))
  }

  fn pin_drive_bits(&self, pin: usize) -> u64 {
    let (port, bit) = pin_port(pin);
    let mask = 1 << bit;
    if self.directions(port) & mask != 0 {
      if self.outputs(port) & mask != 0 { 3 } else { 2 }
    } else if self.data[PORTB as usize + 3 * port] & mask != 0 {
      1
    } else {
      0
    }
  }

  pub fn drive(&self, pin: usize) -> Drive {
    Drive::from_bits(self.pin_drive_bits(pin))
  }

  pub fn set_input(&mut self, pin: usize, value: Option<bool>) {
    let (port, bit) = pin_port(pin);
    let mask = 1 << bit;
    match value {
      Some(high) => {
        self.external_known[port] |= mask;
        if high {
          self.external_value[port] |= mask;
        } else {
          self.external_value[port] &= !mask;
        }
      }
      None => self.external_known[port] &= !mask,
    }
    self.refresh_pins();
  }

  pub fn set_analog(&mut self, channel: usize, volts: f64) {
    if let Some(slot) = self.analog.get_mut(channel) {
      *slot = volts;
    }
  }

  pub fn serial_input(&mut self, bytes: &[u8]) {
    self.uart.rx_queue.extend(bytes.iter().copied());
    self.schedule_receive();
  }

  pub fn take_serial(&mut self) -> Vec<u8> {
    std::mem::take(&mut self.serial_out)
  }

  pub fn rx_pending(&self) -> &VecDeque<u8> {
    &self.uart.rx_queue
  }
}

pub fn pin_port(pin: usize) -> (usize, u8) {
  match pin {
    0..8 => (2, pin as u8),
    8..14 => (0, (pin - 8) as u8),
    _ => (1, (pin - 14) as u8),
  }
}

impl Core for Avr {
  fn now(&self) -> u64 {
    self.cycles * period(CLOCK)
  }

  fn run(&mut self, until: u64, stop_on_change: bool) {
    let step = period(CLOCK);
    Avr::run(self, until.div_ceil(step), stop_on_change);
  }

  fn take_drive_change(&mut self) -> bool {
    Avr::take_drive_change(self)
  }

  fn pin_count(&self) -> usize {
    PIN_COUNT
  }

  fn drive(&self, pin: usize) -> Drive {
    Avr::drive(self, pin)
  }

  fn set_input(&mut self, pin: usize, value: Option<bool>) {
    Avr::set_input(self, pin, value)
  }

  fn set_analog(&mut self, pin: usize, volts: f64) {
    if let Some(channel) = pin.checked_sub(ANALOG_PINS) {
      Avr::set_analog(self, channel, volts)
    }
  }

  fn serial_input(&mut self, bytes: &[u8]) {
    Avr::serial_input(self, bytes)
  }

  fn take_serial(&mut self) -> Vec<u8> {
    Avr::take_serial(self)
  }

  fn serial_baud(&self) -> Option<u32> {
    Avr::serial_baud(self)
  }
}
