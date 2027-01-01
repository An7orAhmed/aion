use std::rc::Rc;
use mcu_arm::{Chip, Program, Stm32};
use mcu_core::Core;

fn main() {
  let args: Vec<String> = std::env::args().collect();
  let text = std::fs::read_to_string(&args[1]).unwrap();
  let seconds: f64 = args.get(2).map_or(1.0, |v| v.parse().unwrap());
  let program = Rc::new(Program::from_hex(&text, Chip::STM32F401.largest()).unwrap());
  let mut mcu = Stm32::new(Chip::STM32F401, program, 25e6);
  mcu.set_input(31, Some(false));
  mcu.set_quiet((20..25).fold(0u128, |mask, pin| mask | 1 << pin));
  let watch: Vec<u32> = args[3..].iter().map(|v| u32::from_str_radix(v.trim_start_matches("0x"), 16).unwrap()).collect();
  let start = std::time::Instant::now();
  let steps = 20;
  for step in 1..=steps {
    let until = (seconds * step as f64 / steps as f64 * 1e12) as u64;
    if std::env::var("STOP").is_ok() { while mcu.now() < until { mcu.run(until, true); } } else { mcu.run(until, false); }
    let values: Vec<String> = watch.iter().map(|&a| format!("{:08x}", mcu.read_memory(a))).collect();
    let serial = String::from_utf8_lossy(&mcu.take_serial()).replace('\n', "|");
    println!("t={:.3} pc={:08x} clk={:.0} {} {}", until as f64 / 1e12, mcu.register(15), mcu.clock(), values.join(" "), &serial[..serial.len().min(200)]);
  }
  println!("wall {:?}", start.elapsed());
}
