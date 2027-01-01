use super::Param;
use super::i2c::Target;

const ADDRESS: u8 = 0x68;
const CLOCK_HALT: u8 = 0x80;
const TIME_REGISTERS: usize = 7;
const START: i64 = 1_767_268_800;
const DAY: i64 = 86_400;

pub struct Rtc {
  registers: [u8; 64],
  pointer: usize,
  received: usize,
  epoch: i64,
  since: f64,
  halted: bool,
  changed: bool,
  seeded: bool,
}

fn bcd(value: i64) -> u8 {
  ((value / 10) << 4 | value % 10) as u8
}

fn decimal(value: u8) -> i64 {
  (value >> 4) as i64 * 10 + (value & 0x0F) as i64
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
  let year = if month <= 2 { year - 1 } else { year };
  let era = year.div_euclid(400);
  let year_of_era = year - era * 400;
  let shifted = (month + 9) % 12;
  let day_of_year = (153 * shifted + 2) / 5 + day - 1;
  let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
  era * 146_097 + day_of_era - 719_468
}

fn civil_from_days(days: i64) -> (i64, i64, i64) {
  let days = days + 719_468;
  let era = days.div_euclid(146_097);
  let day_of_era = days - era * 146_097;
  let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
  let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
  let shifted = (5 * day_of_year + 2) / 153;
  let day = day_of_year - (153 * shifted + 2) / 5 + 1;
  let month = if shifted < 10 { shifted + 3 } else { shifted - 9 };
  let year = year_of_era + era * 400 + (month <= 2) as i64;
  (year, month, day)
}

impl Rtc {
  pub fn new() -> Rtc {
    Rtc {
      registers: [0; 64],
      pointer: 0,
      received: 0,
      epoch: START,
      since: 0.0,
      halted: false,
      changed: false,
      seeded: false,
    }
  }

  fn seconds(&self, time: f64) -> i64 {
    if self.halted { self.epoch } else { self.epoch + (time - self.since).max(0.0).floor() as i64 }
  }

  fn latch(&mut self, time: f64) {
    let seconds = self.seconds(time);
    let days = seconds.div_euclid(DAY);
    let clock = seconds.rem_euclid(DAY);
    let (year, month, day) = civil_from_days(days);
    let halt = if self.halted { CLOCK_HALT } else { 0 };
    self.registers[0] = bcd(clock % 60) | halt;
    self.registers[1] = bcd(clock / 60 % 60);
    self.registers[2] = bcd(clock / 3600);
    self.registers[3] = ((days + 4).rem_euclid(7) + 1) as u8;
    self.registers[4] = bcd(day);
    self.registers[5] = bcd(month);
    self.registers[6] = bcd(year.rem_euclid(100));
  }

  fn hours(value: u8) -> i64 {
    if value & 0x40 == 0 {
      return decimal(value & 0x3F);
    }
    let hour = decimal(value & 0x1F) % 12;
    if value & 0x20 != 0 { hour + 12 } else { hour }
  }

  fn commit(&mut self, time: f64) {
    let registers = &self.registers;
    let days = days_from_civil(
      2000 + decimal(registers[6]),
      decimal(registers[5] & 0x1F).clamp(1, 12),
      decimal(registers[4] & 0x3F).clamp(1, 31),
    );
    let clock = Rtc::hours(registers[2]) * 3600 + decimal(registers[1] & 0x7F) * 60 + decimal(registers[0] & 0x7F);
    self.epoch = days * DAY + clock;
    self.since = time;
    self.halted = registers[0] & CLOCK_HALT != 0;
  }
}

impl Target for Rtc {
  fn address(&self) -> u8 {
    ADDRESS
  }

  fn begin(&mut self, read: bool, time: f64) {
    if !self.changed {
      self.latch(time);
    }
    if !read {
      self.received = 0;
    }
  }

  fn write(&mut self, byte: u8, _time: f64) {
    if self.received == 0 {
      self.pointer = (byte & 0x3F) as usize;
    } else {
      self.registers[self.pointer] = byte;
      self.changed |= self.pointer < TIME_REGISTERS;
      self.pointer = (self.pointer + 1) & 0x3F;
    }
    self.received += 1;
  }

  fn read(&mut self, _time: f64) -> u8 {
    let byte = self.registers[self.pointer];
    self.pointer = (self.pointer + 1) & 0x3F;
    byte
  }

  fn end(&mut self, time: f64) {
    if std::mem::take(&mut self.changed) {
      self.commit(time);
    }
  }

  fn configure(&mut self, param: Param) {
    let epoch = param("epoch");
    if !self.seeded && param("start") < 0.5 && epoch > 0.0 {
      self.epoch = epoch.floor() as i64;
    }
    self.seeded = true;
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn calendar_round_trip() {
    assert_eq!(civil_from_days(START.div_euclid(DAY)), (2026, 1, 1));
    for days in [0, 10_957, 20_454, 30_000] {
      let (year, month, day) = civil_from_days(days);
      assert_eq!(days_from_civil(year, month, day), days);
    }
  }

  #[test]
  fn clock_runs_and_sets() {
    let mut rtc = Rtc::new();
    rtc.begin(true, 61.5);
    assert_eq!(&rtc.registers[..7], &[0x01, 0x01, 0x12, 5, 0x01, 0x01, 0x26]);
    rtc.begin(false, 70.0);
    for byte in [0, 0x30, 0x59, 0x23, 1, 0x31, 0x12, 0x27] {
      rtc.write(byte, 70.0);
    }
    rtc.end(70.0);
    rtc.begin(true, 71.0);
    assert_eq!(&rtc.registers[..7], &[0x31, 0x59, 0x23, 6, 0x31, 0x12, 0x27]);
  }
}
