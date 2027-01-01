use std::rc::Rc;
use mcu_arm::{Chip, Program, Stm32};
use mcu_core::Core;

fn arg(name: &str, default: f64) -> f64 {
  std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

fn main() {
  let args: Vec<String> = std::env::args().collect();
  let text = std::fs::read_to_string(&args[1]).unwrap();
  let seconds: f64 = args[2].parse().unwrap();
  let program = Rc::new(Program::from_hex(&text, Chip::STM32F401.largest()).unwrap());
  let mut mcu = Stm32::new(Chip::STM32F401, program, 25e6);
  let (battery, mains, ntc, panel, current) = (arg("BAT", 1.5), arg("MAINS", 0.79), arg("NTC", 1.6), arg("PANEL", 2.9), arg("CUR", 1.6375));
  let mains_off = arg("MAINS_OFF", 99.0);
  let bias = 2020.0 / 4095.0 * 3.3;
  let step = 1e-6;
  let (mut stage1, mut stage2) = (bias, bias);
  let gain = arg("GAIN", 0.6);
  let mut t = 0.0;
  let mut out = String::new();
  while t < seconds {
    let wave = (2.0 * std::f64::consts::PI * 50.0 * t).sin();
    let live = if t < mains_off { mains } else { 0.0 };
    mcu.set_analog(0, battery);
    mcu.set_analog(1, bias + live * wave);
    let level = |drive: mcu_core::Drive| if drive == mcu_core::Drive::High { 3.3 } else { 0.0 };
    let sum = (level(mcu.drive(8)) + level(mcu.drive(30))) / 2.0;
    let target = bias + gain * (sum - 1.65);
    stage1 += (target - stage1) * step / (3e3 * 47e-9);
    stage2 += (stage1 - stage2) * step / (1e3 * 100e-9);
    let relay = mcu.drive(16) == mcu_core::Drive::High;
    mcu.set_analog(6, if relay { stage2 } else { bias + live * wave });
    mcu.set_analog(7, current);
    mcu.set_analog(4, ntc);
    mcu.set_analog(5, panel);
    t += step;
    if (t / step) as u64 % 2000 == 0 && t > arg("TRACE", 99.0) && t < arg("TRACE", 99.0) + 0.04 {
      eprintln!("{:.4} fb={:.3} pa8={:?} pb14={:?}", t, stage2, mcu.drive(8), mcu.drive(30));
    }
    mcu.run((t * 1e12) as u64, false);
    out.push_str(&String::from_utf8_lossy(&mcu.take_serial()));
  }
  print!("{out}");
}
