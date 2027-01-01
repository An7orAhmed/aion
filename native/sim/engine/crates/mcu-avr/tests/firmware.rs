use std::rc::Rc;

use mcu_avr::{Avr, CLOCK, Drive, Program};

fn board(hex: &str) -> Avr {
  Avr::new(Rc::new(Program::from_hex(hex).unwrap()))
}

fn cycles(seconds: f64) -> u64 {
  (seconds * CLOCK) as u64
}

fn edges(avr: &mut Avr, pin: usize, until: f64) -> Vec<(f64, Drive)> {
  let mut seen = Vec::new();
  let end = cycles(until);
  while avr.run(end, true) {
    seen.push((avr.time(), avr.drive(pin)));
  }
  seen.retain(|&(_, drive)| matches!(drive, Drive::High | Drive::Low));
  seen.dedup_by_key(|entry| entry.1);
  seen
}

#[test]
fn blink_toggles_every_half_second() {
  let mut avr = board(include_str!("firmware/blink.hex"));
  let seen = edges(&mut avr, 13, 2.2);
  let highs: Vec<f64> = seen.iter().filter(|entry| entry.1 == Drive::High).map(|entry| entry.0).collect();
  assert!(highs.len() >= 2, "{seen:?}");
  let period = highs[1] - highs[0];
  assert!((period - 1.0).abs() < 0.01, "period {period}");
}

#[test]
fn serial_greets_and_echoes() {
  let mut avr = board(include_str!("firmware/serial_echo.hex"));
  avr.run(cycles(0.1), false);
  assert_eq!(String::from_utf8(avr.take_serial()).unwrap(), "Hello from AVR\r\n");
  avr.serial_input(b"k");
  avr.run(cycles(0.2), false);
  assert_eq!(String::from_utf8(avr.take_serial()).unwrap(), "Got k\r\n");
  avr.run(cycles(1.1), false);
  assert_eq!(String::from_utf8(avr.take_serial()).unwrap(), "Tick 1\r\n");
}

#[test]
fn pot_sets_pwm_duty() {
  let mut avr = board(include_str!("firmware/pot_pwm.hex"));
  avr.set_analog(0, 1.25);
  avr.run(cycles(0.05), false);
  let text = String::from_utf8(avr.take_serial()).unwrap();
  assert_eq!(text.trim(), "256");
  let start = avr.cycles;
  let mut high = 0u64;
  let mut last = avr.cycles;
  let mut level = avr.drive(9);
  while avr.cycles < start + cycles(0.01) {
    avr.step(u64::MAX);
    if level == Drive::High {
      high += avr.cycles - last;
    }
    last = avr.cycles;
    level = avr.drive(9);
  }
  let duty = high as f64 / cycles(0.01) as f64;
  assert!((duty - 64.0 / 255.0).abs() < 0.02, "duty {duty}");
}

#[test]
fn button_lights_led() {
  let mut avr = board(include_str!("firmware/button_led.hex"));
  avr.run(cycles(0.01), false);
  assert_eq!(avr.drive(2), Drive::PullUp);
  assert_eq!(avr.drive(13), Drive::Low);
  avr.set_input(2, Some(false));
  avr.run(cycles(0.011), false);
  assert_eq!(avr.drive(13), Drive::High);
}
