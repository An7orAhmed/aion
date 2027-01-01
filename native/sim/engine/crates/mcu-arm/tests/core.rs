use std::fs;
use std::path::PathBuf;
use std::rc::Rc;

use mcu_arm::{Chip, Program, Stm32};
use mcu_core::{Core, Drive};

const MILLISECOND: u64 = 1_000_000_000;

fn boot(name: &str, chip: Chip) -> Stm32 {
  let text = fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/firmware").join(name)).unwrap();
  Stm32::new(chip, Rc::new(Program::from_hex(&text, chip).unwrap()), 0.0)
}

fn probe(chip: Chip, name: &str, clock: f64, greeting: &str) {
  let mut mcu = boot(name, chip);
  mcu.set_analog(0, 1.65);
  mcu.run(20 * MILLISECOND, false);
  assert_eq!(mcu.clock(), clock, "pc {:08x}", mcu.register(15));
  assert!(mcu.serial_baud().is_some_and(|baud| baud.abs_diff(115200) < 200));
  mcu.serial_input(b"abc");
  let mut toggles = 0;
  let mut last = mcu.drive(32);
  let mut high = 0u64;
  let mut sampled = 0u64;
  let mut now = mcu.now();
  while now < 400 * MILLISECOND {
    mcu.run(now + 10_000_000, false);
    let drive = mcu.drive(32);
    if drive != last {
      toggles += 1;
      last = drive;
    }
    if mcu.drive(8) == Drive::High {
      high += 1;
    }
    sampled += 1;
    now = mcu.now();
  }
  let text = String::from_utf8(mcu.take_serial()).unwrap();
  assert!(text.starts_with(greeting), "{text:?}");
  assert!(text.contains("A511") || text.contains("A512"), "{text:?}");
  assert!(text.contains("bcd"), "{text:?}");
  assert!((5..=9).contains(&toggles), "{toggles}");
  let share = high as f64 / sampled as f64;
  assert!((share - 0.25).abs() < 0.05, "{share}");
  assert_eq!(mcu.drive(28), Drive::PullUp);
}

#[test]
fn blue_pill_runs_arduino_sketch() {
  probe(Chip::STM32F103, "probe_f103.hex", 72e6, "ready\r\n-0.381\r\n");
}

#[test]
fn black_pill_runs_arduino_sketch() {
  probe(Chip::STM32F401, "probe_f401.hex", 84e6, "ready\r\n-0.371\r\n");
}
