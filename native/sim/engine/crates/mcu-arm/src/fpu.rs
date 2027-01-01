use crate::Stm32;

fn expand_imm(imm8: u32) -> u32 {
  let b6 = (imm8 >> 6) & 1;
  (imm8 >> 7) << 31 | (1 - b6) << 30 | (b6 * 0x1F) << 25 | (imm8 & 0x3F) << 19
}

impl Stm32 {
  fn float_at(&self, index: u32) -> f32 {
    f32::from_bits(self.s[index as usize & 31])
  }

  fn set_single(&mut self, index: u32, value: f32) {
    self.s[index as usize & 31] = value.to_bits();
  }

  fn round_mode(&self, value: f32) -> f32 {
    match (self.fpscr >> 22) & 3 {
      0 => value.round_ties_even(),
      1 => value.ceil(),
      2 => value.floor(),
      _ => value.trunc(),
    }
  }

  pub(crate) fn floating(&mut self, h1: u32, h2: u32) -> u32 {
    let double = h2 & 0x100 != 0;
    match h1 >> 8 {
      0xEC | 0xED => {
        if h1 & 0xFFE0 == 0xEC40 {
          let rt = ((h2 >> 12) & 0xF) as usize;
          let rt2 = (h1 & 0xF) as usize;
          let vm = h2 & 0xF;
          let m = (h2 >> 5) & 1;
          let first = if double { (m << 4 | vm) * 2 } else { vm << 1 | m } as usize & 31;
          let second = (first + 1) & 31;
          if h1 & 0x10 != 0 {
            self.r[rt] = self.s[first];
            self.r[rt2] = self.s[second];
          } else {
            self.s[first] = self.r[rt];
            self.s[second] = self.r[rt2];
          }
          return 2;
        }
        self.transfer(h1, h2, double)
      }
      0xEE => {
        if h2 & 0x10 != 0 {
          self.register_transfer(h1, h2, double)
        } else if double {
          self.undefined_fp()
        } else {
          self.arithmetic(h1, h2)
        }
      }
      _ => self.undefined_fp(),
    }
  }

  fn undefined_fp(&mut self) -> u32 {
    self.fault = true;
    1
  }

  fn transfer(&mut self, h1: u32, h2: u32, double: bool) -> u32 {
    let rn = (h1 & 0xF) as usize;
    let vd = (h2 >> 12) & 0xF;
    let d = (h1 >> 6) & 1;
    let imm8 = h2 & 0xFF;
    let first = if double { (d << 4 | vd) * 2 } else { vd << 1 | d } as usize;
    let load = h1 & 0x10 != 0;
    let up = h1 & 0x80 != 0;
    let (address, words) = if h1 & 0x100 != 0 && h1 & 0x20 == 0 {
      let base = if rn == 15 { self.r[15].wrapping_add(4) & !3 } else { self.r[rn] };
      let address = if up { base.wrapping_add(imm8 * 4) } else { base.wrapping_sub(imm8 * 4) };
      (address, if double { 2 } else { 1 })
    } else {
      let words = if double { imm8 & !1 } else { imm8 };
      let base = self.r[rn];
      let address = if up { base } else { base.wrapping_sub(imm8 * 4) };
      if h1 & 0x20 != 0 {
        self.r[rn] = if up { base.wrapping_add(imm8 * 4) } else { base.wrapping_sub(imm8 * 4) };
      }
      (address, words)
    };
    for word in 0..words as usize {
      let at = address.wrapping_add(4 * word as u32);
      let index = (first + word) & 31;
      if load {
        self.s[index] = self.read32(at);
      } else {
        self.write32(at, self.s[index]);
      }
    }
    1 + words
  }

  fn register_transfer(&mut self, h1: u32, h2: u32, double: bool) -> u32 {
    let rt = ((h2 >> 12) & 0xF) as usize;
    let load = h1 & 0x10 != 0;
    if double {
      let index = (((h2 >> 7) & 1) << 4 | (h1 & 0xF)) * 2 + ((h1 >> 5) & 1);
      if load {
        self.r[rt] = self.s[index as usize & 31];
      } else {
        self.s[index as usize & 31] = self.r[rt];
      }
      return 1;
    }
    match (h1 >> 5) & 7 {
      0 => {
        let index = ((h1 & 0xF) << 1 | (h2 >> 7) & 1) as usize;
        if load {
          self.r[rt] = self.s[index];
        } else {
          self.s[index] = self.r[rt];
        }
      }
      7 => {
        if !load {
          self.fpscr = self.r[rt];
        } else if rt == 15 {
          self.n = self.fpscr >> 31 & 1 != 0;
          self.z = self.fpscr >> 30 & 1 != 0;
          self.c = self.fpscr >> 29 & 1 != 0;
          self.v = self.fpscr >> 28 & 1 != 0;
        } else {
          self.r[rt] = self.fpscr;
        }
      }
      _ => return self.undefined_fp(),
    }
    1
  }

  fn compare(&mut self, a: f32, b: f32) {
    let flags = if a.is_nan() || b.is_nan() {
      0b0011
    } else if a == b {
      0b0110
    } else if a < b {
      0b1000
    } else {
      0b0010
    };
    self.fpscr = (self.fpscr & 0x0FFF_FFFF) | flags << 28;
  }

  fn arithmetic(&mut self, h1: u32, h2: u32) -> u32 {
    let sd = ((h2 >> 12) & 0xF) << 1 | (h1 >> 6) & 1;
    let sn = (h1 & 0xF) << 1 | (h2 >> 7) & 1;
    let sm = (h2 & 0xF) << 1 | (h2 >> 5) & 1;
    let negate = h2 & 0x40 != 0;
    let d = self.float_at(sd);
    let n = self.float_at(sn);
    let m = self.float_at(sm);
    let result = match ((h1 >> 4) & 0xF) & 0xB {
      0x0 => if negate { d - n * m } else { d + n * m },
      0x1 => if negate { -d - n * m } else { -d + n * m },
      0x2 => if negate { -(n * m) } else { n * m },
      0x3 => if negate { n - m } else { n + m },
      0x8 => {
        self.set_single(sd, n / m);
        return 14;
      }
      0x9 => if negate { (-n).mul_add(m, -d) } else { n.mul_add(m, -d) },
      0xA => if negate { (-n).mul_add(m, d) } else { n.mul_add(m, d) },
      _ => return self.other(h1, h2, sd, sm),
    };
    self.set_single(sd, result);
    1
  }

  fn other(&mut self, h1: u32, h2: u32, sd: u32, sm: u32) -> u32 {
    if h2 & 0x40 == 0 {
      self.s[sd as usize] = expand_imm((h1 & 0xF) << 4 | (h2 & 0xF));
      return 1;
    }
    let bit7 = h2 & 0x80 != 0;
    let m = self.float_at(sm);
    match h1 & 0xF {
      0x0 => self.set_single(sd, if bit7 { m.abs() } else { m }),
      0x1 => {
        if bit7 {
          self.set_single(sd, m.sqrt());
          return 14;
        }
        self.set_single(sd, -m);
      }
      0x4 => self.compare(self.float_at(sd), m),
      0x5 => self.compare(self.float_at(sd), 0.0),
      0x8 => {
        let raw = self.s[sm as usize];
        self.set_single(sd, if bit7 { raw as i32 as f32 } else { raw as f32 });
      }
      0xC | 0xD => {
        let rounded = if bit7 { m.trunc() } else { self.round_mode(m) };
        self.s[sd as usize] = if h1 & 1 != 0 { rounded as i32 as u32 } else { rounded as u32 };
      }
      _ => return self.undefined_fp(),
    }
    1
  }
}
