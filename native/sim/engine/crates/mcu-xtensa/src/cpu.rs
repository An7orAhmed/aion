use crate::{Esp, TIMER_INTERRUPT};

pub(crate) const PS_INTLEVEL: u32 = 0xF;
pub(crate) const PS_EXCM: u32 = 1 << 4;
pub(crate) const PS_UM: u32 = 1 << 5;
const PS_CALLINC: u32 = 3 << 16;
pub(crate) const EPC1: usize = 177;
pub(crate) const EXCCAUSE: usize = 232;
pub(crate) const VECBASE: usize = 231;
const EPC_BASE: usize = 176;
const EPS_BASE: usize = 192;
const DEPC: usize = 192;
const SR_LBEG: u32 = 0;
const SR_LEND: u32 = 1;
const SR_LCOUNT: u32 = 2;
const SR_SAR: u32 = 3;
const SR_BR: u32 = 4;
const SR_SCOMPARE1: u32 = 12;
const SR_WINDOWBASE: u32 = 72;
const SR_WINDOWSTART: u32 = 73;
const SR_INTERRUPT: u32 = 226;
const SR_INTCLEAR: u32 = 227;
const SR_INTENABLE: u32 = 228;
const SR_PS: u32 = 230;
const SR_CCOUNT: u32 = 234;
const SR_PRID: u32 = 235;
const SR_CCOMPARE0: u32 = 240;
const TAKEN: u64 = 2;

const B4CONST: [u32; 16] = [u32::MAX, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 32, 64, 128, 256];
const B4CONSTU: [u32; 16] = [32768, 65536, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 32, 64, 128, 256];

fn sext(value: u32, bits: u32) -> u32 {
  let shift = 32 - bits;
  (((value << shift) as i32) >> shift) as u32
}

fn nsa(value: u32) -> u32 {
  let magnitude = if (value as i32) < 0 { !value } else { value };
  if magnitude == 0 { 31 } else { magnitude.leading_zeros() - 1 }
}

struct Fields {
  insn: u32,
  pc: u32,
  t: u32,
  s: u32,
  r: u32,
}

impl Fields {
  fn op1(&self) -> u32 {
    (self.insn >> 16) & 0xF
  }

  fn op2(&self) -> u32 {
    (self.insn >> 20) & 0xF
  }

  fn imm8(&self) -> u32 {
    (self.insn >> 16) & 0xFF
  }

  fn branch8(&self) -> u32 {
    self.pc.wrapping_add(4).wrapping_add(sext(self.imm8(), 8))
  }

  fn branch12(&self) -> u32 {
    self.pc.wrapping_add(4).wrapping_add(sext(self.insn >> 12, 12))
  }
}

impl Esp {
  #[inline]
  pub(crate) fn a(&self, index: u32) -> u32 {
    self.ar[self.wb + index as usize]
  }

  #[inline]
  fn set_a(&mut self, index: u32, value: u32) {
    let slot = self.wb + index as usize;
    self.ar[slot] = value;
  }

  fn bit(&self, index: u32) -> bool {
    self.br >> index & 1 != 0
  }

  fn set_bit(&mut self, index: u32, value: bool) {
    self.br = (self.br & !(1 << index)) | (value as u32) << index;
  }

  fn read_sr(&self, index: u32) -> u32 {
    match index {
      SR_LBEG => self.lbeg,
      SR_LEND => self.lend,
      SR_LCOUNT => self.lcount,
      SR_SAR => self.sar,
      SR_BR => self.br,
      SR_SCOMPARE1 => self.scompare1,
      SR_WINDOWBASE => (self.wb as u32 / 4) & 0xF,
      SR_WINDOWSTART => 1 << ((self.wb as u32 / 4) & 0xF),
      SR_INTERRUPT => self.interrupt,
      SR_INTENABLE => self.intenable,
      SR_PS => self.ps,
      SR_CCOUNT => self.ccount(),
      SR_PRID => self.layout().prid,
      SR_CCOMPARE0 => self.ccompare,
      _ => self.special[index as usize],
    }
  }

  fn write_sr(&mut self, index: u32, value: u32) {
    match index {
      SR_LBEG => self.lbeg = value,
      SR_LEND => self.lend = value,
      SR_LCOUNT => self.lcount = value,
      SR_SAR => self.sar = value & 0x3F,
      SR_BR => self.br = value & 0xFFFF,
      SR_SCOMPARE1 => self.scompare1 = value,
      SR_WINDOWBASE | SR_WINDOWSTART | SR_PRID => {}
      SR_INTERRUPT => self.interrupt |= value & !TIMER_INTERRUPT,
      SR_INTCLEAR => self.interrupt &= !(value & !TIMER_INTERRUPT),
      SR_INTENABLE => self.intenable = value,
      SR_PS => self.ps = value,
      SR_CCOUNT => self.set_ccount(value),
      SR_CCOMPARE0 => self.set_compare(value),
      _ => self.special[index as usize] = value,
    }
  }

  fn call_window(&mut self, increment: u32, ret: u32) {
    self.set_a(increment * 4, increment << 30 | (ret & 0x3FFF_FFFF));
    self.ps = (self.ps & !PS_CALLINC) | increment << 16;
  }

  fn entry(&mut self, register: u32, frame: u32) {
    let increment = ((self.ps & PS_CALLINC) >> 16) as usize * 4;
    let value = self.a(register).wrapping_sub(frame);
    let needed = self.wb + increment + 16;
    if self.ar.len() < needed {
      self.ar.resize(needed + 64, 0);
    }
    self.wb += increment;
    self.set_a(register, value);
  }

  fn retw(&mut self, pc: u32) -> u32 {
    let link = self.a(0);
    let increment = (link >> 30) as usize * 4;
    if increment == 0 || increment > self.wb {
      self.halt("Bad RETW");
      return pc;
    }
    self.wb -= increment;
    (pc & 0xC000_0000) | (link & 0x3FFF_FFFF)
  }

  fn illegal(&mut self) -> Option<u32> {
    self.halt("Illegal instruction");
    Some(self.pc)
  }

  pub(crate) fn execute(&mut self) -> u64 {
    let pc = self.pc;
    let insn = self.fetch(pc);
    let fields = Fields { insn, pc, t: (insn >> 4) & 0xF, s: (insn >> 8) & 0xF, r: (insn >> 12) & 0xF };
    let op0 = insn & 0xF;
    let size = if op0 >= 8 { 2 } else { 3 };
    let target = match op0 {
      0 => self.qrst(&fields),
      1 => {
        let address = (pc.wrapping_add(3) & !3).wrapping_add((0xFFFF_0000 | (insn >> 8)) << 2);
        let value = self.load(address, 4);
        self.set_a(fields.t, value);
        None
      }
      2 => self.lsai(&fields),
      5 => {
        let increment = (insn >> 4) & 3;
        let destination = (pc & !3).wrapping_add(sext(insn >> 6, 18) << 2).wrapping_add(4);
        if increment == 0 { self.set_a(0, pc.wrapping_add(3)) } else { self.call_window(increment, pc.wrapping_add(3)) }
        Some(destination)
      }
      6 => self.si(&fields),
      7 => self.branch(&fields),
      8..=0xD => self.narrow(op0, &fields),
      _ => self.illegal(),
    };
    match target {
      Some(destination) => {
        self.pc = destination;
        1 + TAKEN
      }
      None => {
        let mut next = pc.wrapping_add(size);
        if next == self.lend && self.lcount != 0 && self.ps & PS_EXCM == 0 {
          self.lcount -= 1;
          next = self.lbeg;
        }
        self.pc = next;
        1
      }
    }
  }

  fn qrst(&mut self, f: &Fields) -> Option<u32> {
    let (r, s, t) = (f.r, f.s, f.t);
    match f.op1() {
      0 => match f.op2() {
        0 => return self.st0(f),
        1 => self.set_a(r, self.a(s) & self.a(t)),
        2 => self.set_a(r, self.a(s) | self.a(t)),
        3 => self.set_a(r, self.a(s) ^ self.a(t)),
        4 => self.st1(f),
        5 => {}
        6 => match s {
          0 => self.set_a(r, self.a(t).wrapping_neg()),
          1 => self.set_a(r, (self.a(t) as i32).wrapping_abs() as u32),
          _ => return self.illegal(),
        },
        op2 @ 8..=0xB => self.set_a(r, (self.a(s) << (op2 - 8)).wrapping_add(self.a(t))),
        op2 @ 0xC..=0xF => self.set_a(r, (self.a(s) << (op2 - 0xC)).wrapping_sub(self.a(t))),
        _ => return self.illegal(),
      },
      1 => match f.op2() {
        op2 @ (0 | 1) => {
          let shift = 32 - (((op2 & 1) << 4) | t);
          self.set_a(r, if shift >= 32 { 0 } else { self.a(s) << shift });
        }
        op2 @ (2 | 3) => self.set_a(r, ((self.a(t) as i32) >> (((op2 & 1) << 4) | s)) as u32),
        4 => self.set_a(r, self.a(t) >> s),
        6 => {
          let index = (r << 4) | s;
          let old = self.read_sr(index);
          self.write_sr(index, self.a(t));
          self.set_a(t, old);
        }
        8 => self.set_a(r, ((((self.a(s) as u64) << 32) | self.a(t) as u64) >> self.sar) as u32),
        9 => self.set_a(r, ((self.a(t) as u64) >> self.sar) as u32),
        0xA => self.set_a(r, (((self.a(s) as u64) << 32) >> self.sar) as u32),
        0xB => self.set_a(r, ((self.a(t) as i32 as i64) >> self.sar) as u32),
        0xC => self.set_a(r, (self.a(s) & 0xFFFF) * (self.a(t) & 0xFFFF)),
        0xD => self.set_a(r, ((self.a(s) as i16 as i32) * (self.a(t) as i16 as i32)) as u32),
        0xE | 0xF => {}
        _ => return self.illegal(),
      },
      2 => {
        let (a, b) = (self.a(s), self.a(t));
        match f.op2() {
          0 => self.set_bit(r, self.bit(s) && self.bit(t)),
          1 => self.set_bit(r, self.bit(s) && !self.bit(t)),
          2 => self.set_bit(r, self.bit(s) || self.bit(t)),
          3 => self.set_bit(r, self.bit(s) || !self.bit(t)),
          4 => self.set_bit(r, self.bit(s) != self.bit(t)),
          8 => self.set_a(r, a.wrapping_mul(b)),
          0xA => self.set_a(r, ((a as u64 * b as u64) >> 32) as u32),
          0xB => self.set_a(r, ((a as i32 as i64 * b as i32 as i64) >> 32) as u32),
          0xC => self.set_a(r, a.checked_div(b).unwrap_or(0)),
          0xD => self.set_a(r, (a as i32).checked_div(b as i32).unwrap_or(0) as u32),
          0xE => self.set_a(r, a.checked_rem(b).unwrap_or(0)),
          0xF => self.set_a(r, (a as i32).checked_rem(b as i32).unwrap_or(0) as u32),
          _ => return self.illegal(),
        }
      }
      3 => {
        let (a, b) = (self.a(s), self.a(t));
        match f.op2() {
          0 => self.set_a(t, self.read_sr((r << 4) | s)),
          1 => self.write_sr((r << 4) | s, b),
          2 => self.set_a(r, sext(a, t + 8)),
          3 => {
            let limit = 1i64 << (t + 7);
            self.set_a(r, (a as i32 as i64).clamp(-limit, limit - 1) as u32);
          }
          4 => self.set_a(r, (a as i32).min(b as i32) as u32),
          5 => self.set_a(r, (a as i32).max(b as i32) as u32),
          6 => self.set_a(r, a.min(b)),
          7 => self.set_a(r, a.max(b)),
          8 if b == 0 => self.set_a(r, a),
          9 if b != 0 => self.set_a(r, a),
          0xA if (b as i32) < 0 => self.set_a(r, a),
          0xB if (b as i32) >= 0 => self.set_a(r, a),
          0xC if !self.bit(t) => self.set_a(r, a),
          0xD if self.bit(t) => self.set_a(r, a),
          8..=0xD => {}
          0xE => self.set_a(r, self.user[((s << 4) | t) as usize]),
          0xF => self.user[((r << 4) | s) as usize] = b,
          _ => return self.illegal(),
        }
      }
      op1 @ (4 | 5) => {
        let shift = ((op1 & 1) << 4) | s;
        let mask = ((1u64 << (f.op2() + 1)) - 1) as u32;
        self.set_a(r, (self.a(t) >> shift) & mask);
      }
      9 => {
        let address = self.a(s).wrapping_add((r << 2).wrapping_sub(64));
        match f.op2() {
          0 => {
            let value = self.load(address, 4);
            self.set_a(t, value);
          }
          4 => self.store(address, 4, self.a(t)),
          _ => return self.illegal(),
        }
      }
      _ => return self.illegal(),
    }
    None
  }

  fn st0(&mut self, f: &Fields) -> Option<u32> {
    let (r, s, t) = (f.r, f.s, f.t);
    match r {
      0 => {
        let (m, n) = (t >> 2, t & 3);
        match (m, n) {
          (2, 0) => return Some(self.a(0)),
          (2, 1) => return Some(self.retw(f.pc)),
          (2, 2) => return Some(self.a(s)),
          (3, 0) => {
            let destination = self.a(s);
            self.set_a(0, f.pc.wrapping_add(3));
            return Some(destination);
          }
          (3, n) => {
            let destination = self.a(s);
            self.call_window(n, f.pc.wrapping_add(3));
            return Some(destination);
          }
          _ => return self.illegal(),
        }
      }
      1 => self.set_a(t, self.a(s)),
      2 | 4 => {}
      3 => match (t, s) {
        (0, 0 | 1 | 4 | 5) => {
          self.ps &= !PS_EXCM;
          return Some(self.special[EPC1]);
        }
        (0, 2) => {
          self.ps &= !PS_EXCM;
          return Some(self.special[DEPC]);
        }
        (1, level) => {
          self.ps = self.special[EPS_BASE + level as usize];
          return Some(self.special[EPC_BASE + level as usize]);
        }
        _ => return self.illegal(),
      },
      5 => return self.illegal(),
      6 => {
        self.set_a(t, self.ps);
        self.ps = (self.ps & !PS_INTLEVEL) | s;
      }
      7 => {
        self.ps = (self.ps & !PS_INTLEVEL) | s;
        self.sleeping = true;
      }
      8..=0xB => {
        let width = if r < 0xA { 4 } else { 8 };
        let bits = (self.br >> s) & ((1 << width) - 1);
        let all = (1 << width) - 1;
        let value = if r & 1 == 0 { bits != 0 } else { bits == all };
        self.set_bit(t, value);
      }
      _ => return self.illegal(),
    }
    None
  }

  fn st1(&mut self, f: &Fields) {
    let (r, s, t) = (f.r, f.s, f.t);
    match r {
      0 => self.sar = self.a(s) & 31,
      1 => self.sar = 32 - (self.a(s) & 31),
      2 => self.sar = (self.a(s) & 3) * 8,
      3 => self.sar = 32 - (self.a(s) & 3) * 8,
      4 => self.sar = s | ((t & 1) << 4),
      8 => {
        let shift = sext(t, 4) as i32 * 4;
        self.wb = (self.wb as i64 + shift as i64).max(0) as usize;
        if self.ar.len() < self.wb + 16 {
          self.ar.resize(self.wb + 64, 0);
        }
      }
      0xE => self.set_a(t, nsa(self.a(s))),
      0xF => self.set_a(t, self.a(s).leading_zeros()),
      _ => {}
    }
  }

  fn lsai(&mut self, f: &Fields) -> Option<u32> {
    let (r, s, t) = (f.r, f.s, f.t);
    let imm = f.imm8();
    let base = self.a(s);
    match r {
      0 => {
        let value = self.load(base.wrapping_add(imm), 1);
        self.set_a(t, value);
      }
      1 => {
        let value = self.load(base.wrapping_add(imm << 1), 2);
        self.set_a(t, value);
      }
      2 | 0xB => {
        let value = self.load(base.wrapping_add(imm << 2), 4);
        self.set_a(t, value);
      }
      4 => self.store(base.wrapping_add(imm), 1, self.a(t)),
      5 => self.store(base.wrapping_add(imm << 1), 2, self.a(t)),
      6 | 0xF => self.store(base.wrapping_add(imm << 2), 4, self.a(t)),
      7 => {}
      9 => {
        let value = self.load(base.wrapping_add(imm << 1), 2);
        self.set_a(t, sext(value, 16));
      }
      0xA => self.set_a(t, sext((s << 8) | imm, 12)),
      0xC => self.set_a(t, base.wrapping_add(sext(imm, 8))),
      0xD => self.set_a(t, base.wrapping_add(sext(imm, 8) << 8)),
      0xE => {
        let address = base.wrapping_add(imm << 2);
        let old = self.load(address, 4);
        if old == self.scompare1 {
          self.store(address, 4, self.a(t));
        }
        self.set_a(t, old);
      }
      _ => return self.illegal(),
    }
    None
  }

  fn si(&mut self, f: &Fields) -> Option<u32> {
    let (r, s) = (f.r, f.s);
    let (n, m) = ((f.insn >> 4) & 3, (f.insn >> 6) & 3);
    let value = self.a(s);
    match n {
      0 => Some(f.pc.wrapping_add(4).wrapping_add(sext(f.insn >> 6, 18))),
      1 => {
        let taken = match m {
          0 => value == 0,
          1 => value != 0,
          2 => (value as i32) < 0,
          _ => (value as i32) >= 0,
        };
        taken.then(|| f.branch12())
      }
      2 => {
        let constant = B4CONST[r as usize];
        let taken = match m {
          0 => value == constant,
          1 => value != constant,
          2 => (value as i32) < constant as i32,
          _ => (value as i32) >= constant as i32,
        };
        taken.then(|| f.branch8())
      }
      _ => match m {
        0 => {
          self.entry(s, (f.insn >> 12) << 3);
          None
        }
        1 => match r {
          0 => (!self.bit(s)).then(|| f.branch8()),
          1 => self.bit(s).then(|| f.branch8()),
          8..=0xA => {
            self.lcount = value.wrapping_sub(1);
            self.lbeg = f.pc.wrapping_add(3);
            self.lend = f.pc.wrapping_add(4).wrapping_add(f.imm8());
            let skip = match r {
              9 => value == 0,
              0xA => (value as i32) <= 0,
              _ => false,
            };
            skip.then_some(self.lend)
          }
          _ => self.illegal(),
        },
        2 => (value < B4CONSTU[r as usize]).then(|| f.branch8()),
        _ => (value >= B4CONSTU[r as usize]).then(|| f.branch8()),
      },
    }
  }

  fn branch(&mut self, f: &Fields) -> Option<u32> {
    let (r, s, t) = (f.r, f.s, f.t);
    let (a, b) = (self.a(s), self.a(t));
    let taken = match r {
      0 => a & b == 0,
      1 => a == b,
      2 => (a as i32) < (b as i32),
      3 => a < b,
      4 => !a & b == 0,
      5 => a >> (b & 31) & 1 == 0,
      6 | 7 => a >> (((r & 1) << 4) | t) & 1 == 0,
      8 => a & b != 0,
      9 => a != b,
      0xA => (a as i32) >= (b as i32),
      0xB => a >= b,
      0xC => !a & b != 0,
      0xD => a >> (b & 31) & 1 != 0,
      _ => a >> (((r & 1) << 4) | t) & 1 != 0,
    };
    taken.then(|| f.branch8())
  }

  fn narrow(&mut self, op0: u32, f: &Fields) -> Option<u32> {
    let (r, s, t) = (f.r, f.s, f.t);
    match op0 {
      8 => {
        let value = self.load(self.a(s).wrapping_add(r << 2), 4);
        self.set_a(t, value);
      }
      9 => self.store(self.a(s).wrapping_add(r << 2), 4, self.a(t)),
      0xA => self.set_a(r, self.a(s).wrapping_add(self.a(t))),
      0xB => self.set_a(r, self.a(s).wrapping_add(if t == 0 { u32::MAX } else { t })),
      0xC => {
        if t & 8 == 0 {
          let imm = r | ((t & 7) << 4);
          self.set_a(s, if imm & 0x60 == 0x60 { (imm as i32 - 128) as u32 } else { imm });
        } else {
          let offset = r | ((t & 3) << 4);
          let zero = self.a(s) == 0;
          let taken = if t & 4 == 0 { zero } else { !zero };
          return taken.then(|| f.pc.wrapping_add(4).wrapping_add(offset));
        }
      }
      _ => match r {
        0 => self.set_a(t, self.a(s)),
        0xF => match t {
          0 => return Some(self.a(0)),
          1 => return Some(self.retw(f.pc)),
          2 | 3 => {}
          _ => return self.illegal(),
        },
        _ => return self.illegal(),
      },
    }
    None
  }
}
