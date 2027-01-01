#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Bit {
  Zero,
  One,
  X,
  Z,
}

impl Bit {
  pub fn from_char(ch: char) -> Option<Bit> {
    match ch {
      '0' => Some(Bit::Zero),
      '1' => Some(Bit::One),
      'x' | 'X' => Some(Bit::X),
      'z' | 'Z' | '?' => Some(Bit::Z),
      _ => None,
    }
  }

  pub fn to_char(self) -> char {
    match self {
      Bit::Zero => '0',
      Bit::One => '1',
      Bit::X => 'x',
      Bit::Z => 'z',
    }
  }

  pub fn is_known(self) -> bool {
    matches!(self, Bit::Zero | Bit::One)
  }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Logic {
  pub width: u32,
  pub aval: u64,
  pub bval: u64,
}

pub const MAX_WIDTH: u32 = 64;

fn mask(width: u32) -> u64 {
  if width >= 64 { u64::MAX } else { (1u64 << width) - 1 }
}

impl Logic {
  pub fn new(width: u32, aval: u64, bval: u64) -> Logic {
    let keep = mask(width);
    Logic {
      width,
      aval: aval & keep,
      bval: bval & keep,
    }
  }

  pub fn from_u64(value: u64, width: u32) -> Logic {
    Logic::new(width, value, 0)
  }

  pub fn bit(bit: Bit) -> Logic {
    Logic::filled(bit, 1)
  }

  pub fn filled(bit: Bit, width: u32) -> Logic {
    let all = mask(width);
    match bit {
      Bit::Zero => Logic::new(width, 0, 0),
      Bit::One => Logic::new(width, all, 0),
      Bit::X => Logic::new(width, all, all),
      Bit::Z => Logic::new(width, 0, all),
    }
  }

  pub fn x(width: u32) -> Logic {
    Logic::filled(Bit::X, width)
  }

  pub fn z(width: u32) -> Logic {
    Logic::filled(Bit::Z, width)
  }

  pub fn is_known(&self) -> bool {
    self.bval == 0
  }

  pub fn value(&self) -> Option<u64> {
    self.is_known().then_some(self.aval)
  }

  pub fn get(&self, index: u32) -> Bit {
    if index >= self.width {
      return Bit::X;
    }
    match ((self.aval >> index) & 1, (self.bval >> index) & 1) {
      (0, 0) => Bit::Zero,
      (1, 0) => Bit::One,
      (0, _) => Bit::Z,
      _ => Bit::X,
    }
  }

  pub fn with(&self, index: u32, bit: Bit) -> Logic {
    if index >= self.width {
      return *self;
    }
    let one = 1u64 << index;
    let (a, b) = match bit {
      Bit::Zero => (0, 0),
      Bit::One => (one, 0),
      Bit::X => (one, one),
      Bit::Z => (0, one),
    };
    Logic::new(self.width, (self.aval & !one) | a, (self.bval & !one) | b)
  }

  pub fn resize(&self, width: u32) -> Logic {
    Logic::new(width, self.aval, self.bval)
  }

  pub fn slice(&self, lsb: u32, width: u32) -> Logic {
    if lsb >= 64 {
      return Logic::x(width);
    }
    let outside = mask(width) & !mask(self.width.saturating_sub(lsb));
    Logic::new(width, (self.aval >> lsb) | outside, (self.bval >> lsb) | outside)
  }

  pub fn insert(&self, lsb: u32, part: Logic) -> Logic {
    if lsb >= self.width {
      return *self;
    }
    let field = mask(part.width) << lsb;
    Logic::new(
      self.width,
      (self.aval & !field) | ((part.aval << lsb) & field),
      (self.bval & !field) | ((part.bval << lsb) & field),
    )
  }

  pub fn concat(parts: &[Logic]) -> Logic {
    let mut result = Logic::new(0, 0, 0);
    for part in parts {
      let width = (result.width + part.width).min(MAX_WIDTH);
      result = Logic::new(
        width,
        result.aval.checked_shl(part.width).unwrap_or(0) | part.aval,
        result.bval.checked_shl(part.width).unwrap_or(0) | part.bval,
      );
    }
    result
  }

  fn unknown_bits(&self) -> u64 {
    self.bval
  }

  fn normalized(&self) -> Logic {
    Logic::new(self.width, self.aval | self.bval, self.bval)
  }

  pub fn not(&self) -> Logic {
    let x = self.unknown_bits();
    Logic::new(self.width, !self.aval | x, x)
  }

  pub fn and(&self, other: &Logic) -> Logic {
    let (a, b) = (self.normalized(), other.normalized());
    let zero = (!a.aval & !a.bval) | (!b.aval & !b.bval);
    let one = (a.aval & !a.bval) & (b.aval & !b.bval);
    let x = !zero & !one;
    Logic::new(self.width, one | x, x)
  }

  pub fn or(&self, other: &Logic) -> Logic {
    let (a, b) = (self.normalized(), other.normalized());
    let one = (a.aval & !a.bval) | (b.aval & !b.bval);
    let zero = (!a.aval & !a.bval) & (!b.aval & !b.bval);
    let x = !zero & !one;
    Logic::new(self.width, one | x, x)
  }

  pub fn xor(&self, other: &Logic) -> Logic {
    let x = self.bval | other.bval;
    Logic::new(self.width, (self.aval ^ other.aval) | x, x)
  }

  pub fn xnor(&self, other: &Logic) -> Logic {
    self.xor(other).not()
  }

  pub fn reduce_and(&self) -> Bit {
    let all = mask(self.width);
    let zero = !self.aval & !self.bval & all;
    if zero != 0 {
      Bit::Zero
    } else if self.bval == 0 {
      Bit::One
    } else {
      Bit::X
    }
  }

  pub fn reduce_or(&self) -> Bit {
    let one = self.aval & !self.bval;
    if one != 0 {
      Bit::One
    } else if self.bval == 0 {
      Bit::Zero
    } else {
      Bit::X
    }
  }

  pub fn reduce_xor(&self) -> Bit {
    if self.bval != 0 {
      Bit::X
    } else if self.aval.count_ones() % 2 == 1 {
      Bit::One
    } else {
      Bit::Zero
    }
  }

  pub fn truth(&self) -> Bit {
    self.reduce_or()
  }

  pub fn is_true(&self) -> bool {
    self.truth() == Bit::One
  }

  fn arithmetic(&self, other: &Logic, op: impl Fn(u64, u64) -> Option<u64>) -> Logic {
    match (self.value(), other.value()) {
      (Some(a), Some(b)) => op(a, b).map_or(Logic::x(self.width), |value| Logic::from_u64(value, self.width)),
      _ => Logic::x(self.width),
    }
  }

  pub fn add(&self, other: &Logic) -> Logic {
    self.arithmetic(other, |a, b| Some(a.wrapping_add(b)))
  }

  pub fn sub(&self, other: &Logic) -> Logic {
    self.arithmetic(other, |a, b| Some(a.wrapping_sub(b)))
  }

  pub fn mul(&self, other: &Logic) -> Logic {
    self.arithmetic(other, |a, b| Some(a.wrapping_mul(b)))
  }

  pub fn div(&self, other: &Logic) -> Logic {
    self.arithmetic(other, |a, b| a.checked_div(b))
  }

  pub fn rem(&self, other: &Logic) -> Logic {
    self.arithmetic(other, |a, b| a.checked_rem(b))
  }

  pub fn pow(&self, other: &Logic) -> Logic {
    self.arithmetic(other, |a, b| Some(a.wrapping_pow(b.min(u32::MAX as u64) as u32)))
  }

  pub fn neg(&self) -> Logic {
    Logic::from_u64(0, self.width).sub(self)
  }

  pub fn shl(&self, amount: &Logic) -> Logic {
    match amount.value() {
      Some(shift) => Logic::new(
        self.width,
        self.aval.checked_shl(shift.min(64) as u32).unwrap_or(0),
        self.bval.checked_shl(shift.min(64) as u32).unwrap_or(0),
      ),
      None => Logic::x(self.width),
    }
  }

  pub fn shr(&self, amount: &Logic) -> Logic {
    match amount.value() {
      Some(shift) => Logic::new(
        self.width,
        self.aval.checked_shr(shift.min(64) as u32).unwrap_or(0),
        self.bval.checked_shr(shift.min(64) as u32).unwrap_or(0),
      ),
      None => Logic::x(self.width),
    }
  }

  fn compare(&self, other: &Logic, test: impl Fn(u64, u64) -> bool) -> Bit {
    match (self.value(), other.value()) {
      (Some(a), Some(b)) if test(a, b) => Bit::One,
      (Some(_), Some(_)) => Bit::Zero,
      _ => Bit::X,
    }
  }

  pub fn equals(&self, other: &Logic) -> Bit {
    let known = !self.bval & !other.bval & mask(self.width.max(other.width));
    if (self.aval ^ other.aval) & known != 0 {
      Bit::Zero
    } else if self.bval | other.bval != 0 {
      Bit::X
    } else {
      Bit::One
    }
  }

  pub fn identical(&self, other: &Logic) -> bool {
    self.aval == other.aval && self.bval == other.bval
  }

  pub fn less(&self, other: &Logic) -> Bit {
    self.compare(other, |a, b| a < b)
  }

  pub fn less_equal(&self, other: &Logic) -> Bit {
    self.compare(other, |a, b| a <= b)
  }

  pub fn resolve(&self, other: &Logic) -> Logic {
    let mut result = *self;
    for index in 0..self.width {
      let bit = match (self.get(index), other.get(index)) {
        (Bit::Z, theirs) => theirs,
        (ours, Bit::Z) => ours,
        (ours, theirs) if ours == theirs => ours,
        _ => Bit::X,
      };
      result = result.with(index, bit);
    }
    result
  }

  pub fn text(&self) -> String {
    (0..self.width).rev().map(|index| self.get(index).to_char()).collect()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn bits(text: &str) -> Logic {
    let mut value = Logic::from_u64(0, text.len() as u32);
    for (index, ch) in text.chars().rev().enumerate() {
      value = value.with(index as u32, Bit::from_char(ch).unwrap());
    }
    value
  }

  #[test]
  fn bitwise_ops_follow_four_state_tables() {
    assert_eq!(bits("01xz").and(&bits("1111")).text(), "01xx");
    assert_eq!(bits("01xz").and(&bits("0000")).text(), "0000");
    assert_eq!(bits("01xz").or(&bits("1111")).text(), "1111");
    assert_eq!(bits("01xz").or(&bits("0000")).text(), "01xx");
    assert_eq!(bits("01xz").xor(&bits("1111")).text(), "10xx");
    assert_eq!(bits("01xz").not().text(), "10xx");
  }

  #[test]
  fn arithmetic_wraps_and_poisons_unknowns() {
    assert_eq!(bits("1111").add(&Logic::from_u64(1, 4)).text(), "0000");
    assert_eq!(bits("0x01").add(&Logic::from_u64(1, 4)).text(), "xxxx");
    assert_eq!(Logic::from_u64(9, 4).div(&Logic::from_u64(0, 4)).text(), "xxxx");
    assert_eq!(Logic::from_u64(3, 8).neg().value(), Some(253));
  }

  #[test]
  fn equality_and_case_equality_differ_on_unknowns() {
    assert_eq!(bits("1x").equals(&bits("1x")), Bit::X);
    assert_eq!(bits("1x").equals(&bits("0x")), Bit::Zero);
    assert!(bits("1x").identical(&bits("1x")));
    assert_eq!(bits("101").reduce_xor(), Bit::Zero);
    assert_eq!(bits("1z1").reduce_and(), Bit::X);
    assert_eq!(bits("0z1").reduce_and(), Bit::Zero);
  }

  #[test]
  fn slicing_concat_and_resolution() {
    let value = bits("1100xz10");
    assert_eq!(value.slice(2, 4).text(), "00xz");
    assert_eq!(value.slice(6, 4).text(), "xx11");
    assert_eq!(value.insert(0, bits("01")).text(), "1100xz01");
    assert_eq!(Logic::concat(&[bits("10"), bits("z1")]).text(), "10z1");
    assert_eq!(bits("z10z").resolve(&bits("1z0z")).text(), "110z");
    assert_eq!(bits("01").resolve(&bits("10")).text(), "xx");
  }
}
