#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pointer {
  X,
  Y,
  Z,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
  Plain,
  PostInc,
  PreDec,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
  Nop,
  Movw(u8, u8),
  Muls(u8, u8),
  Mulsu(u8, u8),
  Fmul(u8, u8),
  Fmuls(u8, u8),
  Fmulsu(u8, u8),
  Cpc(u8, u8),
  Sbc(u8, u8),
  Add(u8, u8),
  Cpse(u8, u8),
  Cp(u8, u8),
  Sub(u8, u8),
  Adc(u8, u8),
  And(u8, u8),
  Eor(u8, u8),
  Or(u8, u8),
  Mov(u8, u8),
  Cpi(u8, u8),
  Sbci(u8, u8),
  Subi(u8, u8),
  Ori(u8, u8),
  Andi(u8, u8),
  Ldd(u8, Pointer, u8),
  Std(Pointer, u8, u8),
  Lds(u8),
  Sts(u8),
  Ld(u8, Pointer, Step),
  St(Pointer, Step, u8),
  Lpm(u8, bool),
  Pop(u8),
  Push(u8),
  Com(u8),
  Neg(u8),
  Swap(u8),
  Inc(u8),
  Asr(u8),
  Lsr(u8),
  Ror(u8),
  Dec(u8),
  Jmp,
  Call,
  Bset(u8),
  Bclr(u8),
  Ret,
  Reti,
  Sleep,
  Break,
  Wdr,
  Spm,
  Ijmp,
  Icall,
  Adiw(u8, u8),
  Sbiw(u8, u8),
  Cbi(u8, u8),
  Sbic(u8, u8),
  Sbi(u8, u8),
  Sbis(u8, u8),
  Mul(u8, u8),
  In(u8, u8),
  Out(u8, u8),
  Rjmp(i16),
  Rcall(i16),
  Ldi(u8, u8),
  Brbs(u8, i8),
  Brbc(u8, i8),
  Bld(u8, u8),
  Bst(u8, u8),
  Sbrc(u8, u8),
  Sbrs(u8, u8),
  Unknown(u16),
}

pub fn is_two_words(word: u16) -> bool {
  let jump_or_call = word & 0xFE0C == 0x940C;
  let direct = word & 0xFC0F == 0x9000;
  jump_or_call || direct
}

fn signed(value: u16, bits: u32) -> i16 {
  let shift = 16 - bits;
  ((value << shift) as i16) >> shift
}

pub fn decode(word: u16) -> Op {
  let d5 = ((word >> 4) & 0x1F) as u8;
  let r5 = ((word & 0x0F) | ((word >> 5) & 0x10)) as u8;
  let d4 = 16 + ((word >> 4) & 0x0F) as u8;
  let k8 = (((word >> 4) & 0xF0) | (word & 0x0F)) as u8;
  let bit = (word & 7) as u8;
  match word >> 12 {
    0x0 => match (word >> 10) & 3 {
      0 => match (word >> 8) & 3 {
        0 if word == 0 => Op::Nop,
        0 => Op::Unknown(word),
        1 => Op::Movw((((word >> 4) & 0xF) * 2) as u8, ((word & 0xF) * 2) as u8),
        2 => Op::Muls(d4, 16 + (word & 0xF) as u8),
        _ => {
          let d = 16 + ((word >> 4) & 7) as u8;
          let r = 16 + (word & 7) as u8;
          match ((word >> 7) & 1, (word >> 3) & 1) {
            (0, 0) => Op::Mulsu(d, r),
            (0, _) => Op::Fmul(d, r),
            (_, 0) => Op::Fmuls(d, r),
            _ => Op::Fmulsu(d, r),
          }
        }
      },
      1 => Op::Cpc(d5, r5),
      2 => Op::Sbc(d5, r5),
      _ => Op::Add(d5, r5),
    },
    0x1 => match (word >> 10) & 3 {
      0 => Op::Cpse(d5, r5),
      1 => Op::Cp(d5, r5),
      2 => Op::Sub(d5, r5),
      _ => Op::Adc(d5, r5),
    },
    0x2 => match (word >> 10) & 3 {
      0 => Op::And(d5, r5),
      1 => Op::Eor(d5, r5),
      2 => Op::Or(d5, r5),
      _ => Op::Mov(d5, r5),
    },
    0x3 => Op::Cpi(d4, k8),
    0x4 => Op::Sbci(d4, k8),
    0x5 => Op::Subi(d4, k8),
    0x6 => Op::Ori(d4, k8),
    0x7 => Op::Andi(d4, k8),
    0x8 | 0xA => {
      let offset = (((word >> 8) & 0x20) | ((word >> 7) & 0x18) | (word & 7)) as u8;
      let pointer = if word & 8 != 0 { Pointer::Y } else { Pointer::Z };
      if word & 0x200 != 0 {
        Op::Std(pointer, offset, d5)
      } else {
        Op::Ldd(d5, pointer, offset)
      }
    }
    0x9 => decode_nine(word, d5, r5),
    0xB => {
      let address = (((word >> 5) & 0x30) | (word & 0xF)) as u8;
      if word & 0x800 != 0 {
        Op::Out(address, d5)
      } else {
        Op::In(d5, address)
      }
    }
    0xC => Op::Rjmp(signed(word & 0xFFF, 12)),
    0xD => Op::Rcall(signed(word & 0xFFF, 12)),
    0xE => Op::Ldi(d4, k8),
    _ => {
      let offset = signed((word >> 3) & 0x7F, 7) as i8;
      match (word >> 10) & 3 {
        0 => Op::Brbs(bit, offset),
        1 => Op::Brbc(bit, offset),
        2 if word & 8 != 0 => Op::Unknown(word),
        2 if word & 0x200 != 0 => Op::Bst(d5, bit),
        2 => Op::Bld(d5, bit),
        _ if word & 8 != 0 => Op::Unknown(word),
        _ if word & 0x200 != 0 => Op::Sbrs(d5, bit),
        _ => Op::Sbrc(d5, bit),
      }
    }
  }
}

fn decode_nine(word: u16, d5: u8, r5: u8) -> Op {
  let io = ((word >> 3) & 0x1F) as u8;
  let bit = (word & 7) as u8;
  match (word >> 8) & 0xF {
    0 | 1 => match word & 0xF {
      0x0 => Op::Lds(d5),
      0x1 => Op::Ld(d5, Pointer::Z, Step::PostInc),
      0x2 => Op::Ld(d5, Pointer::Z, Step::PreDec),
      0x4 => Op::Lpm(d5, false),
      0x5 => Op::Lpm(d5, true),
      0x9 => Op::Ld(d5, Pointer::Y, Step::PostInc),
      0xA => Op::Ld(d5, Pointer::Y, Step::PreDec),
      0xC => Op::Ld(d5, Pointer::X, Step::Plain),
      0xD => Op::Ld(d5, Pointer::X, Step::PostInc),
      0xE => Op::Ld(d5, Pointer::X, Step::PreDec),
      0xF => Op::Pop(d5),
      _ => Op::Unknown(word),
    },
    2 | 3 => match word & 0xF {
      0x0 => Op::Sts(d5),
      0x1 => Op::St(Pointer::Z, Step::PostInc, d5),
      0x2 => Op::St(Pointer::Z, Step::PreDec, d5),
      0x9 => Op::St(Pointer::Y, Step::PostInc, d5),
      0xA => Op::St(Pointer::Y, Step::PreDec, d5),
      0xC => Op::St(Pointer::X, Step::Plain, d5),
      0xD => Op::St(Pointer::X, Step::PostInc, d5),
      0xE => Op::St(Pointer::X, Step::PreDec, d5),
      0xF => Op::Push(d5),
      _ => Op::Unknown(word),
    },
    4 | 5 => match word & 0xF {
      0x0 => Op::Com(d5),
      0x1 => Op::Neg(d5),
      0x2 => Op::Swap(d5),
      0x3 => Op::Inc(d5),
      0x5 => Op::Asr(d5),
      0x6 => Op::Lsr(d5),
      0x7 => Op::Ror(d5),
      0xA => Op::Dec(d5),
      0xC | 0xD => Op::Jmp,
      0xE | 0xF => Op::Call,
      0x8 if word & 0xFF0F == 0x9408 => {
        let flag = ((word >> 4) & 7) as u8;
        if word & 0x80 != 0 { Op::Bclr(flag) } else { Op::Bset(flag) }
      }
      0x8 => match word {
        0x9508 => Op::Ret,
        0x9518 => Op::Reti,
        0x9588 => Op::Sleep,
        0x9598 => Op::Break,
        0x95A8 => Op::Wdr,
        0x95C8 => Op::Lpm(0, false),
        0x95E8 => Op::Spm,
        _ => Op::Unknown(word),
      },
      0x9 => match word {
        0x9409 => Op::Ijmp,
        0x9509 => Op::Icall,
        _ => Op::Unknown(word),
      },
      _ => Op::Unknown(word),
    },
    6 | 7 => {
      let pair = 24 + 2 * ((word >> 4) & 3) as u8;
      let constant = (((word >> 2) & 0x30) | (word & 0xF)) as u8;
      if word & 0x100 != 0 { Op::Sbiw(pair, constant) } else { Op::Adiw(pair, constant) }
    }
    0x8 => Op::Cbi(io, bit),
    0x9 => Op::Sbic(io, bit),
    0xA => Op::Sbi(io, bit),
    0xB => Op::Sbis(io, bit),
    _ => Op::Mul(d5, r5),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn decodes_common_words() {
    assert_eq!(decode(0x0000), Op::Nop);
    assert_eq!(decode(0x0F01), Op::Add(16, 17));
    assert_eq!(decode(0xE0F5), Op::Ldi(31, 5));
    assert_eq!(decode(0x9A25), Op::Sbi(4, 5));
    assert_eq!(decode(0x9508), Op::Ret);
    assert_eq!(decode(0x9478), Op::Bset(7));
    assert_eq!(decode(0x94F8), Op::Bclr(7));
    assert_eq!(decode(0x940C), Op::Jmp);
    assert_eq!(decode(0x940E), Op::Call);
    assert_eq!(decode(0xCFFF), Op::Rjmp(-1));
    assert_eq!(decode(0xF7F1), Op::Brbc(1, -2));
    assert_eq!(decode(0x9701), Op::Sbiw(24, 1));
    assert_eq!(decode(0x8108), Op::Ldd(16, Pointer::Y, 0));
    assert_eq!(decode(0xA18F), Op::Ldd(24, Pointer::Y, 39));
    assert_eq!(decode(0x91EF), Op::Pop(30));
    assert_eq!(decode(0xB98A), Op::Out(0x0A, 24));
    assert!(is_two_words(0x940C) && is_two_words(0x9100) && is_two_words(0x9300));
    assert!(!is_two_words(0x9101));
  }
}
