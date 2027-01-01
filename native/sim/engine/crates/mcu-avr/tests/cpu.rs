use std::rc::Rc;

use mcu_avr::{AVR_CHIPS, Avr, Drive, Program};

fn two(base: u16, d: u8, r: u8) -> u16 {
  base | ((r as u16 & 0x10) << 5) | ((d as u16) << 4) | (r as u16 & 0xF)
}

fn immediate(base: u16, d: u8, k: u8) -> u16 {
  base | ((k as u16 & 0xF0) << 4) | ((d as u16 - 16) << 4) | (k as u16 & 0xF)
}

fn ldi(d: u8, k: u8) -> u16 {
  immediate(0xE000, d, k)
}

fn one(base: u16, d: u8) -> u16 {
  base | ((d as u16) << 4)
}

fn out(address: u8, r: u8) -> u16 {
  0xB800 | ((address as u16 & 0x30) << 5) | ((r as u16) << 4) | (address as u16 & 0xF)
}

fn input(d: u8, address: u8) -> u16 {
  0xB000 | ((address as u16 & 0x30) << 5) | ((d as u16) << 4) | (address as u16 & 0xF)
}

fn sbi(address: u8, bit: u8) -> u16 {
  0x9A00 | ((address as u16) << 3) | bit as u16
}

fn branch(base: u16, offset: i8) -> u16 {
  base | (((offset as u16) & 0x7F) << 3)
}

fn rjmp(offset: i16) -> u16 {
  0xC000 | (offset as u16 & 0xFFF)
}

fn sts(address: u16, r: u8) -> [u16; 2] {
  [one(0x9200, r), address]
}

fn lds(d: u8, address: u16) -> [u16; 2] {
  [one(0x9000, d), address]
}

const ADD: u16 = 0x0C00;
const SUB: u16 = 0x1800;
const SBC: u16 = 0x0800;
const CP: u16 = 0x1400;
const CPC: u16 = 0x0400;
const DEC: u16 = 0x940A;
const INC: u16 = 0x9403;
const BRNE: u16 = 0xF401;
const RET: u16 = 0x9508;
const RETI: u16 = 0x9518;
const SEI: u16 = 0x9478;
const CARRY: u8 = 1;
const ZERO: u8 = 2;
const NEGATIVE: u8 = 4;
const OVERFLOW: u8 = 8;
const SIGN: u8 = 16;
const HALF: u8 = 32;

fn machine(words: &[u16]) -> Avr {
  Avr::new(Rc::new(Program::from_words(words)))
}

fn run_words(words: &[u16], count: usize) -> Avr {
  let mut avr = machine(words);
  for _ in 0..count {
    avr.step(u64::MAX);
  }
  avr
}

#[test]
fn add_sets_signed_overflow() {
  let avr = run_words(&[ldi(16, 0x7F), ldi(17, 1), two(ADD, 16, 17)], 3);
  assert_eq!(avr.register(16), 0x80);
  assert_eq!(avr.sreg() & 0x3F, NEGATIVE | OVERFLOW | HALF);
  let avr = run_words(&[ldi(16, 0xFF), ldi(17, 1), two(ADD, 16, 17)], 3);
  assert_eq!(avr.sreg() & 0x3F, CARRY | ZERO | HALF);
}

#[test]
fn chained_subtract_keeps_zero_rule() {
  let words = [ldi(24, 0), ldi(25, 1), ldi(26, 1), ldi(27, 0), two(SUB, 24, 26), two(SBC, 25, 27)];
  let avr = run_words(&words, 6);
  assert_eq!((avr.register(24), avr.register(25)), (0xFF, 0x00));
  assert_eq!(avr.sreg() & (ZERO | CARRY), 0);
  let words = [ldi(24, 5), ldi(25, 7), ldi(26, 5), ldi(27, 7), two(CP, 24, 26), two(CPC, 25, 27)];
  assert_eq!(run_words(&words, 6).sreg() & ZERO, ZERO);
  let words = [ldi(16, 0), ldi(17, 1), two(SUB, 16, 17)];
  assert_eq!(run_words(&words, 3).sreg() & 0x3F, CARRY | NEGATIVE | SIGN | HALF);
}

#[test]
fn counts_loop_cycles() {
  let mut avr = machine(&[ldi(16, 10), one(DEC, 16), branch(BRNE, -2), rjmp(-1)]);
  while avr.pc != 3 {
    avr.step(u64::MAX);
  }
  assert_eq!(avr.cycles, 1 + 10 + 9 * 2 + 1);
}

#[test]
fn call_and_return_restore_stack() {
  let words = [0x940E, 4, ldi(16, 1), rjmp(-1), ldi(20, 5), RET];
  let mut avr = machine(&words);
  let stack = avr.stack();
  avr.step(u64::MAX);
  assert_eq!((avr.pc, avr.stack()), (4, stack - 2));
  avr.step(u64::MAX);
  avr.step(u64::MAX);
  assert_eq!((avr.pc, avr.stack(), avr.register(20)), (2, stack, 5));
  assert_eq!(avr.cycles, 4 + 1 + 4);
}

#[test]
fn multiplies_and_shifts() {
  let avr = run_words(&[ldi(16, 200), ldi(17, 3), two(0x9C00, 16, 17)], 3);
  assert_eq!(u16::from_le_bytes([avr.register(0), avr.register(1)]), 600);
  let avr = run_words(&[ldi(16, 0x81), one(0x9405, 16)], 2);
  assert_eq!(avr.register(16), 0xC0);
  assert_eq!(avr.sreg() & CARRY, CARRY);
  let avr = run_words(&[ldi(16, 0x7F), one(INC, 16)], 2);
  assert_eq!(avr.sreg() & (OVERFLOW | NEGATIVE), OVERFLOW | NEGATIVE);
  let avr = run_words(&[ldi(16, 1), one(0x9401, 16)], 2);
  assert_eq!(avr.register(16), 0xFF);
  assert_eq!(avr.sreg() & CARRY, CARRY);
  let avr = run_words(&[ldi(24, 0xFF), ldi(25, 0), 0x9601], 3);
  assert_eq!((avr.register(24), avr.register(25)), (0, 1));
}

#[test]
fn drives_pins_and_reads_inputs() {
  let mut avr = run_words(&[sbi(0x04, 5), sbi(0x05, 5), sbi(0x05, 0), input(16, 0x03)], 3);
  assert!(avr.take_drive_change());
  assert_eq!(avr.drive(13), Drive::High);
  assert_eq!(avr.drive(8), Drive::PullUp);
  assert_eq!(avr.drive(7), Drive::Floating);
  avr.set_input(8, Some(false));
  avr.step(u64::MAX);
  assert_eq!(avr.register(16), 0b10_0000);
  let mut avr = run_words(&[sbi(0x04, 5), sbi(0x03, 5), sbi(0x03, 5)], 2);
  avr.take_drive_change();
  assert_eq!(avr.drive(13), Drive::High);
  avr.step(u64::MAX);
  avr.take_drive_change();
  assert_eq!(avr.drive(13), Drive::Low);
}

#[test]
fn timer_overflow_interrupt() {
  let mut words = vec![0u16; 40];
  words[0] = 0x940C;
  words[1] = 34;
  words[32] = rjmp(7);
  let main = [ldi(16, 1), out(0x25, 16), sts(0x6E, 16)[0], 0x6E, SEI, rjmp(-1)];
  words[34..34 + main.len()].copy_from_slice(&main);
  words.extend([one(INC, 20), RETI]);
  let mut avr = machine(&words);
  avr.run(256 * 10 + 100, false);
  assert_eq!(avr.register(20), 10);
}

#[test]
fn small_chips_use_one_word_vectors() {
  let mut words = vec![0u16; 40];
  words[0] = rjmp(33);
  words[16] = rjmp(23);
  let main = [ldi(16, 1), out(0x25, 16), sts(0x6E, 16)[0], 0x6E, SEI, rjmp(-1)];
  words[34..34 + main.len()].copy_from_slice(&main);
  words.extend([one(INC, 20), RETI]);
  let mut avr = Avr::with_chip(Rc::new(Program::from_words(&words)), AVR_CHIPS[2]);
  assert_eq!(avr.stack(), 0x4FF);
  avr.run(256 * 10 + 100, false);
  assert_eq!(avr.register(20), 10);
}

#[test]
fn uart_sends_after_a_frame() {
  let mut words = vec![ldi(16, 103), ldi(17, 0x08), ldi(18, b'A')];
  words.extend(sts(0xC4, 16));
  words.extend(sts(0xC1, 17));
  words.extend(sts(0xC6, 18));
  words.push(rjmp(-1));
  let mut avr = machine(&words);
  avr.run(16_000, false);
  assert!(avr.serial_out.is_empty());
  assert_eq!(avr.drive(1), Drive::High);
  avr.run(17_000, false);
  assert_eq!(avr.take_serial(), b"A");
}

#[test]
fn uart_receives_queued_bytes() {
  let mut words = vec![ldi(16, 103), ldi(17, 0x10)];
  words.extend(sts(0xC4, 16));
  words.extend(sts(0xC1, 17));
  words.extend(lds(18, 0xC0));
  words.push(0xFF27);
  words.push(rjmp(-4));
  words.extend(lds(20, 0xC6));
  words.push(rjmp(-1));
  let mut avr = machine(&words);
  avr.serial_input(b"Z");
  avr.run(20_000, false);
  assert_eq!(avr.register(20), b'Z');
}

#[test]
fn adc_converts_voltage() {
  let mut words = vec![ldi(16, 0x40), ldi(17, 0xC7)];
  words.extend(sts(0x7C, 16));
  words.extend(sts(0x7A, 17));
  words.extend(lds(18, 0x7A));
  words.push(0xFD26);
  words.push(rjmp(-4));
  words.extend(lds(24, 0x78));
  words.extend(lds(25, 0x79));
  words.push(rjmp(-1));
  let mut avr = machine(&words);
  avr.set_analog(0, 2.5);
  avr.run(10_000, false);
  assert_eq!(u16::from_le_bytes([avr.register(24), avr.register(25)]), 512);
}

#[test]
fn eeprom_write_then_read() {
  let words = [
    ldi(16, 7),
    out(0x21, 16),
    ldi(17, 0x5A),
    out(0x20, 17),
    sbi(0x1F, 2),
    sbi(0x1F, 1),
    sbi(0x1F, 0),
    input(20, 0x20),
    rjmp(-1),
  ];
  let mut avr = machine(&words);
  avr.run(100, false);
  assert_eq!(avr.eeprom()[7], 0x5A);
  assert_eq!(avr.register(20), 0x5A);
}

#[test]
fn fast_pwm_drives_compare_pin() {
  let mut words = vec![sbi(0x0A, 6), ldi(16, 0x83), out(0x24, 16), ldi(16, 64), out(0x27, 16), ldi(16, 1), out(0x25, 16)];
  words.push(rjmp(-1));
  let mut avr = machine(&words);
  avr.run(20, false);
  let mut high = 0;
  let mut edges = 0;
  let mut last = avr.drive(6);
  for _ in 0..256 * 8 {
    avr.step(u64::MAX);
    avr.take_drive_change();
    let now = avr.drive(6);
    if now != last {
      edges += 1;
      last = now;
    }
    high += (now == Drive::High) as u32;
  }
  assert!(edges >= 14, "edges {edges} high {high}");
  assert!((high as i32 - (65 * 8 - 32)).abs() < 8, "high {high}");
}

#[test]
fn parses_hex_program() {
  let program = Program::from_hex(":02000000FFCF30\n:00000001FF\n").unwrap();
  let mut avr = Avr::new(Rc::new(program));
  avr.step(u64::MAX);
  assert_eq!(avr.pc, 0);
}
