use crate::Stm32;

const LR: usize = 14;
const PC: usize = 15;

fn sign_extend(value: u32, bits: u32) -> u32 {
  let shift = 32 - bits;
  ((value << shift) as i32 >> shift) as u32
}

pub(crate) fn shift_c(value: u32, kind: u32, amount: u32, carry: bool) -> (u32, bool) {
  if kind == 4 {
    return ((carry as u32) << 31 | value >> 1, value & 1 != 0);
  }
  if amount == 0 {
    return (value, carry);
  }
  match kind {
    0 => match amount {
      1..=31 => (value << amount, value >> (32 - amount) & 1 != 0),
      32 => (0, value & 1 != 0),
      _ => (0, false),
    },
    1 => match amount {
      1..=31 => (value >> amount, value >> (amount - 1) & 1 != 0),
      32 => (0, value >> 31 != 0),
      _ => (0, false),
    },
    2 => match amount {
      1..=31 => (((value as i32) >> amount) as u32, value >> (amount - 1) & 1 != 0),
      _ => (((value as i32) >> 31) as u32, value >> 31 != 0),
    },
    _ => {
      let result = value.rotate_right(amount % 32);
      (result, result >> 31 != 0)
    }
  }
}

fn decode_shift(kind: u32, imm5: u32) -> (u32, u32) {
  match (kind, imm5) {
    (0, _) => (0, imm5),
    (1 | 2, 0) => (kind, 32),
    (3, 0) => (4, 1),
    _ => (kind, imm5),
  }
}

fn expand_imm(imm12: u32, carry: bool) -> (u32, bool) {
  if imm12 >> 10 == 0 {
    let byte = imm12 & 0xFF;
    let value = match (imm12 >> 8) & 3 {
      0 => byte,
      1 => byte << 16 | byte,
      2 => byte << 24 | byte << 8,
      _ => byte * 0x0101_0101,
    };
    (value, carry)
  } else {
    let value = (0x80 | (imm12 & 0x7F)).rotate_right((imm12 >> 7) & 0x1F);
    (value, value >> 31 != 0)
  }
}

pub(crate) fn add_with_carry(x: u32, y: u32, carry: bool) -> (u32, bool, bool) {
  let wide = x as u64 + y as u64 + carry as u64;
  let result = wide as u32;
  let overflow = ((x ^ result) & (y ^ result)) >> 31 != 0;
  (result, wide >> 32 != 0, overflow)
}

fn saturate_signed(value: i64, bits: u32) -> (u32, bool) {
  let max = (1i64 << (bits - 1)) - 1;
  let min = -(1i64 << (bits - 1));
  if value > max {
    (max as u32, true)
  } else if value < min {
    (min as u32, true)
  } else {
    (value as u32, false)
  }
}

fn saturate_unsigned(value: i64, bits: u32) -> (u32, bool) {
  let max = (1i64 << bits) - 1;
  if value > max {
    (max as u32, true)
  } else if value < 0 {
    (0, true)
  } else {
    (value as u32, false)
  }
}

fn register_list(list: u32) -> impl Iterator<Item = usize> {
  (0..16).filter(move |bit| list >> bit & 1 != 0)
}

impl Stm32 {
  pub(crate) fn condition(&self, code: u32) -> bool {
    let result = match code >> 1 {
      0 => self.z,
      1 => self.c,
      2 => self.n,
      3 => self.v,
      4 => self.c && !self.z,
      5 => self.n == self.v,
      6 => !self.z && self.n == self.v,
      _ => true,
    };
    if code & 1 != 0 && code != 15 { !result } else { result }
  }

  fn advance_it(&mut self) {
    self.it = if self.it & 7 == 0 { 0 } else { (self.it & 0xE0) | ((self.it << 1) & 0x1F) };
  }

  fn operand(&self, index: usize) -> u32 {
    if index == PC { self.r[PC].wrapping_add(4) } else { self.r[index] }
  }

  fn literal_base(&self) -> u32 {
    self.r[PC].wrapping_add(4) & !3
  }

  fn set_nz(&mut self, value: u32) {
    self.n = value >> 31 != 0;
    self.z = value == 0;
  }

  fn set_nzcv(&mut self, value: u32, carry: bool, overflow: bool) {
    self.set_nz(value);
    self.c = carry;
    self.v = overflow;
  }

  fn branch(&mut self, target: u32) {
    self.next = target & !1;
  }

  fn branch_exchange(&mut self, target: u32) {
    if self.ipsr != 0 && target >> 28 == 0xF {
      self.exception_return(target);
    } else {
      self.next = target & !1;
    }
  }

  fn write_register(&mut self, index: usize, value: u32) {
    if index == PC {
      self.branch(value);
    } else {
      self.r[index] = value;
    }
  }

  fn load_register(&mut self, index: usize, value: u32) {
    if index == PC {
      self.branch_exchange(value);
    } else {
      self.r[index] = value;
    }
  }

  pub(crate) fn execute(&mut self) -> u32 {
    let pc = self.r[PC];
    let first = self.fetch(pc) as u32;
    let wide = first >> 11 >= 0b11101;
    let second = if wide { self.fetch(pc.wrapping_add(2)) as u32 } else { 0 };
    self.next = pc.wrapping_add(if wide { 4 } else { 2 });
    let in_it = self.it & 0x0F != 0;
    if in_it {
      let pass = self.condition(self.it as u32 >> 4);
      self.advance_it();
      if !pass {
        self.r[PC] = self.next;
        return 1;
      }
    }
    let cycles = if wide { self.execute32(first, second) } else { self.execute16(first, in_it) };
    if !self.fault {
      self.r[PC] = self.next;
    }
    cycles
  }

  fn undefined(&mut self) -> u32 {
    self.fault = true;
    1
  }

  fn execute16(&mut self, h: u32, in_it: bool) -> u32 {
    let set = !in_it;
    let low = (h & 7) as usize;
    let mid = ((h >> 3) & 7) as usize;
    let high = ((h >> 8) & 7) as usize;
    let imm8 = h & 0xFF;
    match h >> 12 {
      0x0 | 0x1 => {
        let kind = (h >> 11) & 3;
        if kind != 3 {
          let (kind, amount) = decode_shift(kind, (h >> 6) & 0x1F);
          let (result, carry) = shift_c(self.r[mid], kind, amount, self.c);
          self.r[low] = result;
          if set {
            self.set_nz(result);
            self.c = carry;
          }
        } else {
          let op = (h >> 9) & 3;
          let operand = if op & 2 != 0 { (h >> 6) & 7 } else { self.r[((h >> 6) & 7) as usize] };
          let (result, carry, overflow) = if op & 1 == 0 {
            add_with_carry(self.r[mid], operand, false)
          } else {
            add_with_carry(self.r[mid], !operand, true)
          };
          self.r[low] = result;
          if set {
            self.set_nzcv(result, carry, overflow);
          }
        }
        1
      }
      0x2 | 0x3 => {
        let value = self.r[high];
        match (h >> 11) & 3 {
          0 => {
            self.r[high] = imm8;
            if set {
              self.set_nz(imm8);
            }
          }
          1 => {
            let (result, carry, overflow) = add_with_carry(value, !imm8, true);
            self.set_nzcv(result, carry, overflow);
          }
          2 => {
            let (result, carry, overflow) = add_with_carry(value, imm8, false);
            self.r[high] = result;
            if set {
              self.set_nzcv(result, carry, overflow);
            }
          }
          _ => {
            let (result, carry, overflow) = add_with_carry(value, !imm8, true);
            self.r[high] = result;
            if set {
              self.set_nzcv(result, carry, overflow);
            }
          }
        }
        1
      }
      0x4 => {
        if h & 0x0800 != 0 {
          let address = self.literal_base().wrapping_add(imm8 * 4);
          self.r[high] = self.read32(address);
          2
        } else if h & 0x0400 == 0 {
          self.data16((h >> 6) & 0xF, low, mid, set);
          1
        } else {
          let rd = (((h >> 4) & 8) | (h & 7)) as usize;
          let rm = ((h >> 3) & 0xF) as usize;
          match (h >> 8) & 3 {
            0 => {
              let result = self.operand(rd).wrapping_add(self.operand(rm));
              self.write_register(rd, result);
            }
            1 => {
              let (result, carry, overflow) = add_with_carry(self.operand(rd), !self.operand(rm), true);
              self.set_nzcv(result, carry, overflow);
            }
            2 => {
              let value = self.operand(rm);
              self.write_register(rd, value);
            }
            _ => {
              let target = self.operand(rm);
              if h & 0x80 != 0 {
                self.r[LR] = self.next | 1;
              }
              self.branch_exchange(target);
              return 3;
            }
          }
          if rd == PC { 3 } else { 1 }
        }
      }
      0x5 => {
        let rm = ((h >> 6) & 7) as usize;
        let address = self.r[mid].wrapping_add(self.r[rm]);
        match (h >> 9) & 7 {
          0 => self.write32(address, self.r[low]),
          1 => self.write16(address, self.r[low] as u16),
          2 => self.write8(address, self.r[low] as u8),
          3 => self.r[low] = self.read8(address) as i8 as u32,
          4 => self.r[low] = self.read32(address),
          5 => self.r[low] = self.read16(address) as u32,
          6 => self.r[low] = self.read8(address) as u32,
          _ => self.r[low] = self.read16(address) as i16 as u32,
        }
        2
      }
      0x6..=0x8 => {
        let imm5 = (h >> 6) & 0x1F;
        let load = h & 0x0800 != 0;
        let base = self.r[mid];
        match h >> 12 {
          0x6 => {
            let address = base.wrapping_add(imm5 * 4);
            if load { self.r[low] = self.read32(address) } else { self.write32(address, self.r[low]) }
          }
          0x7 => {
            let address = base.wrapping_add(imm5);
            if load { self.r[low] = self.read8(address) as u32 } else { self.write8(address, self.r[low] as u8) }
          }
          _ => {
            let address = base.wrapping_add(imm5 * 2);
            if load { self.r[low] = self.read16(address) as u32 } else { self.write16(address, self.r[low] as u16) }
          }
        }
        2
      }
      0x9 => {
        let address = self.r[13].wrapping_add(imm8 * 4);
        if h & 0x0800 != 0 {
          self.r[high] = self.read32(address);
        } else {
          self.write32(address, self.r[high]);
        }
        2
      }
      0xA => {
        let base = if h & 0x0800 != 0 { self.r[13] } else { self.literal_base() };
        self.r[high] = base.wrapping_add(imm8 * 4);
        1
      }
      0xB => self.misc16(h),
      0xC => {
        let list = h & 0xFF;
        let mut address = self.r[high];
        let count = list.count_ones();
        if h & 0x0800 != 0 {
          for index in register_list(list) {
            self.r[index] = self.read32(address);
            address = address.wrapping_add(4);
          }
          if list >> high & 1 == 0 {
            self.r[high] = address;
          }
        } else {
          for index in register_list(list) {
            self.write32(address, self.r[index]);
            address = address.wrapping_add(4);
          }
          self.r[high] = address;
        }
        1 + count
      }
      0xD => {
        let code = (h >> 8) & 0xF;
        match code {
          0xE => self.undefined(),
          0xF => {
            self.pend(11);
            1
          }
          _ => {
            if self.condition(code) {
              self.branch(self.operand(PC).wrapping_add(sign_extend(imm8 << 1, 9)));
              3
            } else {
              1
            }
          }
        }
      }
      0xE => {
        if h & 0x0800 != 0 {
          return self.undefined();
        }
        self.branch(self.operand(PC).wrapping_add(sign_extend((h & 0x7FF) << 1, 12)));
        3
      }
      _ => self.undefined(),
    }
  }

  fn data16(&mut self, op: u32, rdn: usize, rm: usize, set: bool) {
    let a = self.r[rdn];
    let b = self.r[rm];
    match op {
      0x0 | 0x1 | 0xC | 0xE | 0xF | 0x8 => {
        let result = match op {
          0x0 | 0x8 => a & b,
          0x1 => a ^ b,
          0xC => a | b,
          0xE => a & !b,
          _ => !b,
        };
        if op != 0x8 {
          self.r[rdn] = result;
        }
        if set || op == 0x8 {
          self.set_nz(result);
        }
      }
      0x2 | 0x3 | 0x4 | 0x7 => {
        let kind = match op {
          0x2 => 0,
          0x3 => 1,
          0x4 => 2,
          _ => 3,
        };
        let (result, carry) = shift_c(a, kind, b & 0xFF, self.c);
        self.r[rdn] = result;
        if set {
          self.set_nz(result);
          self.c = carry;
        }
      }
      0x5 | 0x6 | 0x9 | 0xA | 0xB => {
        let (result, carry, overflow) = match op {
          0x5 => add_with_carry(a, b, self.c),
          0x6 => add_with_carry(a, !b, self.c),
          0x9 => add_with_carry(!b, 0, true),
          0xA => add_with_carry(a, !b, true),
          _ => add_with_carry(a, b, false),
        };
        if op < 0xA {
          self.r[rdn] = result;
        }
        if set || op >= 0xA {
          self.set_nzcv(result, carry, overflow);
        }
      }
      _ => {
        let result = a.wrapping_mul(b);
        self.r[rdn] = result;
        if set {
          self.set_nz(result);
        }
      }
    }
  }

  fn misc16(&mut self, h: u32) -> u32 {
    let low = (h & 7) as usize;
    let mid = ((h >> 3) & 7) as usize;
    match (h >> 8) & 0xF {
      0x0 => {
        let offset = (h & 0x7F) * 4;
        self.r[13] = if h & 0x80 != 0 { self.r[13].wrapping_sub(offset) } else { self.r[13].wrapping_add(offset) };
        1
      }
      0x1 | 0x3 | 0x9 | 0xB => {
        let offset = ((h >> 9) & 1) << 6 | ((h >> 3) & 0x1F) << 1;
        if (self.r[low] != 0) == (h & 0x0800 != 0) {
          self.branch(self.operand(PC).wrapping_add(offset));
          3
        } else {
          1
        }
      }
      0x2 => {
        let value = self.r[mid];
        self.r[low] = match (h >> 6) & 3 {
          0 => value as i16 as u32,
          1 => value as i8 as u32,
          2 => value & 0xFFFF,
          _ => value & 0xFF,
        };
        1
      }
      0x4 | 0x5 => {
        let list = (h & 0xFF) | (h & 0x100) << 6;
        self.push_list(list);
        1 + list.count_ones()
      }
      0x6 => {
        if h & 0xFFE8 != 0xB660 {
          return self.undefined();
        }
        let disable = h & 0x10 != 0;
        if h & 2 != 0 {
          self.primask = disable;
        }
        if h & 1 != 0 {
          self.faultmask = disable;
        }
        1
      }
      0xA => {
        let value = self.r[mid];
        self.r[low] = match (h >> 6) & 3 {
          0 => value.swap_bytes(),
          1 => (value & 0x00FF_00FF) << 8 | (value >> 8) & 0x00FF_00FF,
          3 => (value as u16).swap_bytes() as i16 as u32,
          _ => return self.undefined(),
        };
        1
      }
      0xC | 0xD => {
        let list = (h & 0xFF) | (h & 0x100) << 7;
        self.pop_list(list);
        1 + list.count_ones()
      }
      0xE => 1,
      0xF => {
        if h & 0xF != 0 {
          self.it = (h & 0xFF) as u8;
        } else {
          self.hint((h >> 4) & 0xF);
        }
        1
      }
      _ => self.undefined(),
    }
  }

  fn hint(&mut self, op: u32) {
    match op {
      2 => {
        if self.event {
          self.event = false;
        } else {
          self.sleeping = true;
        }
      }
      3 => self.sleeping = true,
      4 => self.event = true,
      _ => {}
    }
  }

  fn push_list(&mut self, list: u32) {
    let mut address = self.r[13].wrapping_sub(4 * list.count_ones());
    self.r[13] = address;
    for index in register_list(list) {
      self.write32(address, self.r[index]);
      address = address.wrapping_add(4);
    }
  }

  fn pop_list(&mut self, list: u32) {
    let mut address = self.r[13];
    let mut target = None;
    for index in register_list(list) {
      let value = self.read32(address);
      if index == PC {
        target = Some(value);
      } else if index != 13 {
        self.r[index] = value;
      }
      address = address.wrapping_add(4);
    }
    self.r[13] = address;
    if let Some(value) = target {
      self.branch_exchange(value);
    }
  }

  fn execute32(&mut self, h1: u32, h2: u32) -> u32 {
    match (h1 >> 11) & 3 {
      1 => {
        if h1 & 0x0400 != 0 {
          self.coprocessor(h1, h2)
        } else if h1 & 0x0200 != 0 {
          self.data_shifted(h1, h2)
        } else if h1 & 0x0040 != 0 {
          self.dual_exclusive(h1, h2)
        } else {
          self.multiple(h1, h2)
        }
      }
      2 => {
        if h2 & 0x8000 != 0 {
          self.branch_misc(h1, h2)
        } else if h1 & 0x0200 != 0 {
          self.plain_immediate(h1, h2)
        } else {
          self.modified_immediate(h1, h2)
        }
      }
      _ => {
        if h1 & 0x0400 != 0 {
          return self.coprocessor(h1, h2);
        }
        let op2 = (h1 >> 4) & 0x7F;
        if op2 & 0x60 == 0 {
          self.single(h1, h2)
        } else if op2 & 0x70 == 0x20 {
          self.data_register(h1, h2)
        } else if op2 & 0x78 == 0x30 {
          self.multiply(h1, h2)
        } else if op2 & 0x78 == 0x38 {
          self.long_multiply(h1, h2)
        } else {
          self.undefined()
        }
      }
    }
  }

  fn coprocessor(&mut self, h1: u32, h2: u32) -> u32 {
    if h1 >> 12 != 0xE || (h2 >> 9) & 7 != 5 || !self.chip.f4() || (self.reg(crate::bus::CPACR) >> 20) & 0xF != 0xF {
      return self.undefined();
    }
    self.control |= 4;
    self.floating(h1, h2)
  }

  fn data_op(&mut self, op: u32, rd: usize, rn: usize, operand: u32, carry: bool, set: bool) -> u32 {
    let a = self.operand(rn);
    let discard = rd == PC && set;
    let logical = |result: u32, this: &mut Stm32| {
      if set {
        this.set_nz(result);
        this.c = carry;
      }
      result
    };
    let result = match op {
      0x0 => logical(a & operand, self),
      0x1 => logical(a & !operand, self),
      0x2 => logical(if rn == PC { operand } else { a | operand }, self),
      0x3 => logical(if rn == PC { !operand } else { a | !operand }, self),
      0x4 => logical(a ^ operand, self),
      0x6 => operand,
      0x8 | 0xA | 0xB | 0xD | 0xE => {
        let (result, carry, overflow) = match op {
          0x8 => add_with_carry(a, operand, false),
          0xA => add_with_carry(a, operand, self.c),
          0xB => add_with_carry(a, !operand, self.c),
          0xD => add_with_carry(a, !operand, true),
          _ => add_with_carry(!a, operand, true),
        };
        if set {
          self.set_nzcv(result, carry, overflow);
        }
        result
      }
      _ => return self.undefined(),
    };
    if !discard {
      self.write_register(rd, result);
    }
    1
  }

  fn data_shifted(&mut self, h1: u32, h2: u32) -> u32 {
    let op = (h1 >> 5) & 0xF;
    let rn = (h1 & 0xF) as usize;
    let rd = ((h2 >> 8) & 0xF) as usize;
    let rm = (h2 & 0xF) as usize;
    let imm5 = ((h2 >> 12) & 7) << 2 | (h2 >> 6) & 3;
    let (kind, amount) = decode_shift((h2 >> 4) & 3, imm5);
    let (shifted, carry) = shift_c(self.r[rm], kind, amount, self.c);
    if op == 0x6 {
      let base = self.r[rn];
      self.r[rd] = if h2 & 0x20 != 0 { (base & 0xFFFF_0000) | (shifted & 0xFFFF) } else { (shifted & 0xFFFF_0000) | (base & 0xFFFF) };
      return 1;
    }
    self.data_op(op, rd, rn, shifted, carry, h1 & 0x10 != 0)
  }

  fn modified_immediate(&mut self, h1: u32, h2: u32) -> u32 {
    let imm12 = (h1 >> 10 & 1) << 11 | (h2 >> 12 & 7) << 8 | h2 & 0xFF;
    let (value, carry) = expand_imm(imm12, self.c);
    let op = (h1 >> 5) & 0xF;
    if op == 0x6 {
      return self.undefined();
    }
    self.data_op(op, ((h2 >> 8) & 0xF) as usize, (h1 & 0xF) as usize, value, carry, h1 & 0x10 != 0)
  }

  fn plain_immediate(&mut self, h1: u32, h2: u32) -> u32 {
    let rn = (h1 & 0xF) as usize;
    let rd = ((h2 >> 8) & 0xF) as usize;
    let imm12 = (h1 >> 10 & 1) << 11 | (h2 >> 12 & 7) << 8 | h2 & 0xFF;
    let lsb = (h2 >> 12 & 7) << 2 | (h2 >> 6) & 3;
    let field = h2 & 0x1F;
    let value = self.r[rn];
    match (h1 >> 4) & 0x1F {
      0x00 => self.r[rd] = (if rn == PC { self.literal_base() } else { value }).wrapping_add(imm12),
      0x0A => self.r[rd] = (if rn == PC { self.literal_base() } else { value }).wrapping_sub(imm12),
      0x04 => self.r[rd] = (h1 & 0xF) << 12 | imm12,
      0x0C => self.r[rd] = (self.r[rd] & 0xFFFF) | ((h1 & 0xF) << 12 | imm12) << 16,
      0x10 | 0x12 | 0x18 | 0x1A => {
        let kind = if h1 & 0x20 != 0 { 2 } else { 0 };
        let (operand, _) = shift_c(value, kind, lsb, false);
        let (result, saturated) = if h1 & 0x80 == 0 {
          saturate_signed(operand as i32 as i64, field + 1)
        } else {
          saturate_unsigned(operand as i32 as i64, field)
        };
        self.r[rd] = result;
        self.q |= saturated;
      }
      0x14 | 0x1C => {
        let width = field + 1;
        let extracted = if width >= 32 { value >> lsb } else { (value >> lsb) & ((1 << width) - 1) };
        self.r[rd] = if h1 & 0x80 == 0 { sign_extend(extracted, width.min(32)) } else { extracted };
      }
      0x16 => {
        if field < lsb {
          return self.undefined();
        }
        let width = field - lsb + 1;
        let mask = if width >= 32 { u32::MAX } else { ((1u32 << width) - 1) << lsb };
        let source = if rn == PC { 0 } else { value << lsb };
        self.r[rd] = (self.r[rd] & !mask) | (source & mask);
      }
      _ => return self.undefined(),
    }
    1
  }

  fn branch_misc(&mut self, h1: u32, h2: u32) -> u32 {
    let op1 = (h2 >> 12) & 7;
    let op = (h1 >> 4) & 0x7F;
    let s = (h1 >> 10) & 1;
    let j1 = (h2 >> 13) & 1;
    let j2 = (h2 >> 11) & 1;
    let imm11 = h2 & 0x7FF;
    match op1 & 5 {
      0 => {
        if op & 0x38 != 0x38 {
          let code = (h1 >> 6) & 0xF;
          if self.condition(code) {
            let offset = sign_extend(s << 20 | j2 << 19 | j1 << 18 | (h1 & 0x3F) << 12 | imm11 << 1, 21);
            self.branch(self.operand(PC).wrapping_add(offset));
            return 3;
          }
          return 1;
        }
        match op {
          0x38 | 0x39 => self.write_special(h2 & 0xFF, self.r[(h1 & 0xF) as usize], (h2 >> 10) & 3),
          0x3A => {
            if h2 & 0x700 == 0 {
              self.hint(h2 & 0xFF);
            }
          }
          0x3B => {
            if (h2 >> 4) & 0xF == 2 {
              self.exclusive = false;
            }
          }
          0x3E | 0x3F => self.r[((h2 >> 8) & 0xF) as usize] = self.read_special(h2 & 0xFF),
          _ => return self.undefined(),
        }
        1
      }
      1 | 5 => {
        let i1 = !(j1 ^ s) & 1;
        let i2 = !(j2 ^ s) & 1;
        let offset = sign_extend(s << 24 | i1 << 23 | i2 << 22 | (h1 & 0x3FF) << 12 | imm11 << 1, 25);
        if op1 & 4 != 0 {
          self.r[LR] = self.next | 1;
        }
        self.branch(self.operand(PC).wrapping_add(offset));
        3
      }
      _ => self.undefined(),
    }
  }

  fn read_special(&self, sysm: u32) -> u32 {
    match sysm {
      0..=7 => {
        let mut value = 0;
        if sysm & 4 == 0 {
          value |= self.flags();
        }
        if sysm & 1 != 0 {
          value |= self.ipsr;
        }
        value
      }
      8 => if self.control & 2 == 0 { self.r[13] } else { self.other_sp },
      9 => if self.control & 2 != 0 { self.r[13] } else { self.other_sp },
      16 => self.primask as u32,
      17 | 18 => self.basepri as u32,
      19 => self.faultmask as u32,
      20 => self.control,
      _ => 0,
    }
  }

  fn write_special(&mut self, sysm: u32, value: u32, mask: u32) {
    match sysm {
      0..=3 => {
        if mask & 2 != 0 {
          self.n = value >> 31 & 1 != 0;
          self.z = value >> 30 & 1 != 0;
          self.c = value >> 29 & 1 != 0;
          self.v = value >> 28 & 1 != 0;
          self.q = value >> 27 & 1 != 0;
        }
      }
      8 => {
        if self.control & 2 == 0 { self.r[13] = value & !3 } else { self.other_sp = value & !3 }
      }
      9 => {
        if self.control & 2 != 0 { self.r[13] = value & !3 } else { self.other_sp = value & !3 }
      }
      16 => self.primask = value & 1 != 0,
      17 => self.basepri = (value & 0xF0) as u8,
      18 => {
        let level = (value & 0xF0) as u8;
        if level != 0 && (self.basepri == 0 || level < self.basepri) {
          self.basepri = level;
        }
      }
      19 => self.faultmask = value & 1 != 0,
      20 => {
        if self.ipsr == 0 {
          self.select_stack(value & 2 != 0);
          self.control = (self.control & !1) | (value & 1);
        }
        self.control = (self.control & !4) | (value & 4);
      }
      _ => {}
    }
  }

  pub(crate) fn flags(&self) -> u32 {
    (self.n as u32) << 31 | (self.z as u32) << 30 | (self.c as u32) << 29 | (self.v as u32) << 28 | (self.q as u32) << 27
  }

  fn multiple(&mut self, h1: u32, h2: u32) -> u32 {
    let rn = (h1 & 0xF) as usize;
    let list = h2 & 0xDFFF;
    let count = list.count_ones();
    let load = h1 & 0x10 != 0;
    let writeback = h1 & 0x20 != 0;
    let base = self.r[rn];
    let (mut address, end) = match (h1 >> 7) & 3 {
      1 => (base, base.wrapping_add(4 * count)),
      2 => (base.wrapping_sub(4 * count), base.wrapping_sub(4 * count)),
      _ => return self.undefined(),
    };
    if load {
      let mut target = None;
      for index in register_list(list) {
        let value = self.read32(address);
        if index == PC { target = Some(value) } else { self.r[index] = value }
        address = address.wrapping_add(4);
      }
      if writeback && list >> rn & 1 == 0 {
        self.r[rn] = end;
      }
      if let Some(value) = target {
        self.branch_exchange(value);
      }
    } else {
      for index in register_list(list) {
        self.write32(address, self.r[index]);
        address = address.wrapping_add(4);
      }
      if writeback {
        self.r[rn] = end;
      }
    }
    1 + count
  }

  fn dual_exclusive(&mut self, h1: u32, h2: u32) -> u32 {
    let rn = (h1 & 0xF) as usize;
    let rt = ((h2 >> 12) & 0xF) as usize;
    let rd = ((h2 >> 8) & 0xF) as usize;
    let imm8 = h2 & 0xFF;
    let op1 = (h1 >> 7) & 3;
    let op2 = (h1 >> 4) & 3;
    match (op1, op2) {
      (0, 0) => {
        let address = self.r[rn].wrapping_add(imm8 * 4);
        self.store_exclusive(rd, address, self.r[rt], 4);
      }
      (0, 1) => {
        let address = self.r[rn].wrapping_add(imm8 * 4);
        self.r[rt] = self.read32(address);
        self.exclusive = true;
      }
      (1, 0) => {
        let rd = (h2 & 0xF) as usize;
        let address = self.r[rn];
        match (h2 >> 4) & 0xF {
          4 => self.store_exclusive(rd, address, self.r[rt], 1),
          5 => self.store_exclusive(rd, address, self.r[rt], 2),
          _ => return self.undefined(),
        }
      }
      (1, 1) => {
        let base = self.operand(rn);
        let index = self.r[(h2 & 0xF) as usize];
        match (h2 >> 4) & 0xF {
          0 => {
            let offset = self.read8(base.wrapping_add(index)) as u32;
            self.branch(self.operand(PC).wrapping_add(offset * 2));
            return 4;
          }
          1 => {
            let offset = self.read16(base.wrapping_add(index * 2)) as u32;
            self.branch(self.operand(PC).wrapping_add(offset * 2));
            return 4;
          }
          4 => {
            self.r[rt] = self.read8(base) as u32;
            self.exclusive = true;
          }
          5 => {
            self.r[rt] = self.read16(base) as u32;
            self.exclusive = true;
          }
          _ => return self.undefined(),
        }
      }
      _ => {
        let base = if rn == PC { self.literal_base() } else { self.r[rn] };
        let offset = imm8 * 4;
        let target = if h1 & 0x80 != 0 { base.wrapping_add(offset) } else { base.wrapping_sub(offset) };
        let address = if h1 & 0x100 != 0 { target } else { base };
        if h1 & 0x10 != 0 {
          self.r[rt] = self.read32(address);
          self.r[rd] = self.read32(address.wrapping_add(4));
        } else {
          self.write32(address, self.r[rt]);
          self.write32(address.wrapping_add(4), self.r[rd]);
        }
        if h1 & 0x20 != 0 {
          self.r[rn] = target;
        }
        return 3;
      }
    }
    2
  }

  fn store_exclusive(&mut self, status: usize, address: u32, value: u32, size: u32) {
    if self.exclusive {
      match size {
        1 => self.write8(address, value as u8),
        2 => self.write16(address, value as u16),
        _ => self.write32(address, value),
      }
      self.r[status] = 0;
    } else {
      self.r[status] = 1;
    }
    self.exclusive = false;
  }

  fn single(&mut self, h1: u32, h2: u32) -> u32 {
    let rn = (h1 & 0xF) as usize;
    let rt = ((h2 >> 12) & 0xF) as usize;
    let size = (h1 >> 5) & 3;
    let load = h1 & 0x10 != 0;
    let signed = h1 & 0x100 != 0;
    let address = if rn == PC && load {
      let offset = h2 & 0xFFF;
      if h1 & 0x80 != 0 { self.literal_base().wrapping_add(offset) } else { self.literal_base().wrapping_sub(offset) }
    } else if h1 & 0x80 != 0 {
      self.r[rn].wrapping_add(h2 & 0xFFF)
    } else if h2 & 0x800 != 0 {
      let offset = h2 & 0xFF;
      let base = self.r[rn];
      let target = if h2 & 0x200 != 0 { base.wrapping_add(offset) } else { base.wrapping_sub(offset) };
      if h2 & 0x100 != 0 {
        self.r[rn] = target;
      }
      if h2 & 0x400 != 0 { target } else { base }
    } else if (h2 >> 6) & 0x3F == 0 {
      self.r[rn].wrapping_add(self.r[(h2 & 0xF) as usize] << ((h2 >> 4) & 3))
    } else {
      return self.undefined();
    };
    if load {
      if rt == PC && size < 2 {
        return 1;
      }
      let value = match (size, signed) {
        (0, false) => self.read8(address) as u32,
        (0, true) => self.read8(address) as i8 as u32,
        (1, false) => self.read16(address) as u32,
        (1, true) => self.read16(address) as i16 as u32,
        _ => self.read32(address),
      };
      self.load_register(rt, value);
    } else {
      let value = self.r[rt];
      match size {
        0 => self.write8(address, value as u8),
        1 => self.write16(address, value as u16),
        _ => self.write32(address, value),
      }
    }
    2
  }

  fn data_register(&mut self, h1: u32, h2: u32) -> u32 {
    let op1 = (h1 >> 4) & 0xF;
    let op2 = (h2 >> 4) & 0xF;
    let rn = (h1 & 0xF) as usize;
    let rd = ((h2 >> 8) & 0xF) as usize;
    let rm = (h2 & 0xF) as usize;
    if op1 & 8 == 0 && op2 == 0 {
      let (result, carry) = shift_c(self.r[rn], (op1 >> 1) & 3, self.r[rm] & 0xFF, self.c);
      self.r[rd] = result;
      if op1 & 1 != 0 {
        self.set_nz(result);
        self.c = carry;
      }
      return 1;
    }
    if op1 & 8 == 0 && op2 & 8 != 0 {
      let value = self.r[rm].rotate_right(((h2 >> 4) & 3) * 8);
      let add = if rn == PC { 0 } else { self.r[rn] };
      self.r[rd] = match op1 {
        0 => add.wrapping_add(value as i16 as u32),
        1 => add.wrapping_add(value & 0xFFFF),
        2 => {
          let low = (add as u16).wrapping_add(value as i8 as u16);
          let high = ((add >> 16) as u16).wrapping_add((value >> 16) as i8 as u16);
          (high as u32) << 16 | low as u32
        }
        3 => {
          let low = (add as u16).wrapping_add((value & 0xFF) as u16);
          let high = ((add >> 16) as u16).wrapping_add(((value >> 16) & 0xFF) as u16);
          (high as u32) << 16 | low as u32
        }
        4 => add.wrapping_add(value as i8 as u32),
        5 => add.wrapping_add(value & 0xFF),
        _ => return self.undefined(),
      };
      return 1;
    }
    if op1 & 0xC == 8 && op2 & 0xC == 8 {
      let value = self.r[rm];
      self.r[rd] = match (op1 & 3, op2 & 3) {
        (1, 0) => value.swap_bytes(),
        (1, 1) => (value & 0x00FF_00FF) << 8 | (value >> 8) & 0x00FF_00FF,
        (1, 2) => value.reverse_bits(),
        (1, 3) => (value as u16).swap_bytes() as i16 as u32,
        (3, 0) => value.leading_zeros(),
        (0, op) => {
          let a = self.r[rm] as i32 as i64;
          let b = self.r[rn] as i32 as i64;
          let doubled = if op & 1 != 0 {
            let (value, saturated) = saturate_signed(b * 2, 32);
            self.q |= saturated;
            value as i32 as i64
          } else {
            b
          };
          let raw = if op & 2 != 0 { a - doubled } else { a + doubled };
          let (result, saturated) = saturate_signed(raw, 32);
          self.q |= saturated;
          result
        }
        _ => return self.undefined(),
      };
      return 1;
    }
    self.undefined()
  }

  fn multiply(&mut self, h1: u32, h2: u32) -> u32 {
    let op1 = (h1 >> 4) & 7;
    let op2 = (h2 >> 4) & 3;
    let rn = (h1 & 0xF) as usize;
    let ra = ((h2 >> 12) & 0xF) as usize;
    let rd = ((h2 >> 8) & 0xF) as usize;
    let rm = (h2 & 0xF) as usize;
    let a = self.r[rn];
    let b = self.r[rm];
    match (op1, op2) {
      (0, 0) => {
        let product = a.wrapping_mul(b);
        self.r[rd] = if ra == PC { product } else { product.wrapping_add(self.r[ra]) };
      }
      (0, 1) => self.r[rd] = self.r[ra].wrapping_sub(a.wrapping_mul(b)),
      (1, _) => {
        let x = (if op2 & 2 != 0 { a >> 16 } else { a }) as i16 as i32;
        let y = (if op2 & 1 != 0 { b >> 16 } else { b }) as i16 as i32;
        let product = x * y;
        if ra == PC {
          self.r[rd] = product as u32;
        } else {
          let (result, overflow) = product.overflowing_add(self.r[ra] as i32);
          self.q |= overflow;
          self.r[rd] = result as u32;
        }
      }
      (3, _) => {
        let y = (if op2 & 1 != 0 { b >> 16 } else { b }) as i16 as i64;
        let product = ((a as i32 as i64 * y) >> 16) as i32;
        if ra == PC {
          self.r[rd] = product as u32;
        } else {
          let (result, overflow) = product.overflowing_add(self.r[ra] as i32);
          self.q |= overflow;
          self.r[rd] = result as u32;
        }
      }
      _ => return self.undefined(),
    }
    1
  }

  fn long_multiply(&mut self, h1: u32, h2: u32) -> u32 {
    let op1 = (h1 >> 4) & 7;
    let op2 = (h2 >> 4) & 0xF;
    let rn = (h1 & 0xF) as usize;
    let lo = ((h2 >> 12) & 0xF) as usize;
    let hi = ((h2 >> 8) & 0xF) as usize;
    let rm = (h2 & 0xF) as usize;
    let a = self.r[rn];
    let b = self.r[rm];
    let accumulator = (self.r[hi] as u64) << 32 | self.r[lo] as u64;
    let result = match (op1, op2) {
      (0, 0) => (a as i32 as i64 * b as i32 as i64) as u64,
      (2, 0) => a as u64 * b as u64,
      (4, 0) => (a as i32 as i64 * b as i32 as i64).wrapping_add(accumulator as i64) as u64,
      (6, 0) => (a as u64 * b as u64).wrapping_add(accumulator),
      (6, 6) => a as u64 * b as u64 + self.r[lo] as u64 + self.r[hi] as u64,
      (1, 0xF) => {
        self.r[hi] = if b == 0 { 0 } else { (a as i32).wrapping_div(b as i32) as u32 };
        return 6;
      }
      (3, 0xF) => {
        self.r[hi] = a.checked_div(b).unwrap_or(0);
        return 6;
      }
      _ => return self.undefined(),
    };
    self.r[lo] = result as u32;
    self.r[hi] = (result >> 32) as u32;
    2
  }
}
