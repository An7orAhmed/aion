use std::collections::BTreeMap;
use std::rc::Rc;
use mcu_arm::{Chip, Program, Stm32};
use mcu_core::Core;

fn main() {
  let args: Vec<String> = std::env::args().collect();
  let text = std::fs::read_to_string(&args[1]).unwrap();
  let symbols: Vec<(u32, String)> = std::fs::read_to_string(&args[2]).unwrap().lines().filter_map(|line| {
    let mut parts = line.split_whitespace();
    let address = u32::from_str_radix(parts.next()?, 16).ok()?;
    let kind = parts.next()?;
    let name = parts.next()?;
    matches!(kind, "T" | "t").then(|| (address & !1, name.to_string()))
  }).collect();
  let program = Rc::new(Program::from_hex(&text, Chip::STM32F401.largest()).unwrap());
  let mut mcu = Stm32::new(Chip::STM32F401, program, 25e6);
  mcu.run(2_000_000_000_000, false);
  let mut counts: BTreeMap<String, u64> = BTreeMap::new();
  let mut total = 0;
  for step in 0..1_000_000u64 {
    mcu.run(2_000_000_000_000 + step * 1_000_000, false);
    let pc = mcu.register(15);
    let name = symbols.iter().filter(|(address, _)| *address <= pc).last().map_or("?".to_string(), |(_, name)| name.clone());
    *counts.entry(name).or_default() += 1;
    total += 1;
  }
  let mut sorted: Vec<_> = counts.into_iter().collect();
  sorted.sort_by(|a, b| b.1.cmp(&a.1));
  for (name, count) in sorted.iter().take(25) {
    println!("{:6.2}% {}", *count as f64 * 100.0 / total as f64, name);
  }
}
