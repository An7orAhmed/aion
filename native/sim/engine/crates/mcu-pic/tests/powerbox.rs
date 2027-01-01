use std::rc::Rc;

use mcu_core::{Core, Drive};
use mcu_pic::{Dspic, DspicChip, DspicProgram};

const RE0: usize = 11;
const RC13: usize = 6;
const PS_PER_MS: u64 = 1_000_000_000;

fn high(mcu: &Dspic, pin: usize) -> bool {
  mcu.drive(pin) == Drive::High
}

#[test]
fn powerbox_drives_bridge() {
  let Ok(path) = std::env::var("POWERBOX_HEX") else { return };
  let text = std::fs::read_to_string(path).unwrap();
  let program = Rc::new(DspicProgram::from_hex(&text, DspicChip::Dspic30f2010).unwrap());
  let mut mcu = Dspic::with_chip(DspicChip::Dspic30f2010, program, 6.144e6);
  assert!((mcu.clock() - 24.576e6).abs() < 1.0);
  for (pin, volts) in [2.5, 2.5, 2.5, 2.2, 2.5, 4.4].into_iter().enumerate() {
    mcu.set_analog(pin, volts);
  }
  let watch_from = 3_500 * PS_PER_MS;
  let stop = 4_000 * PS_PER_MS;
  let mut previous = [false; 4];
  let mut last_off = [0u64; 2];
  let mut shortest_gap = u64::MAX;
  let mut overlap = false;
  let mut rising = 0u32;
  let mut leg_high = vec![[0u64; 2]; ((stop - watch_from) / PS_PER_MS) as usize];
  let mut last_time = 0u64;
  while mcu.now() < stop {
    mcu.run(stop, true);
    let now = mcu.now();
    if now > watch_from {
      let bin = (((now - 1 - watch_from) / PS_PER_MS) as usize).min(leg_high.len() - 1);
      for leg in 0..2 {
        if previous[leg * 2 + 1] {
          leg_high[bin][leg] += now - last_time.max(watch_from);
        }
      }
    }
    last_time = now;
    let state: Vec<bool> = (0..4).map(|index| high(&mcu, RE0 + index)).collect();
    for index in 0..4 {
      if state[index] && !previous[index] && now > watch_from {
        shortest_gap = shortest_gap.min(now - last_off[index / 2]);
        if index == 1 {
          rising += 1;
        }
      }
      if !state[index] && previous[index] {
        last_off[index / 2] = now;
      }
      previous[index] = state[index];
    }
    overlap |= (state[0] && state[1]) || (state[2] && state[3]);
  }
  assert!(high(&mcu, RC13));
  assert!(!overlap);
  assert!(shortest_gap >= 2_000_000, "gap {shortest_gap}");
  let carrier = rising as f64 / 0.5;
  assert!((carrier - 8_910.0).abs() < 50.0, "carrier {carrier}");
  let balance: Vec<f64> = leg_high.iter().map(|[a, b]| *a as f64 - *b as f64).collect();
  let crossings: Vec<usize> = (1..balance.len()).filter(|&index| balance[index - 1] < 0.0 && balance[index] >= 0.0).collect();
  let periods: Vec<usize> = crossings.windows(2).map(|pair| pair[1] - pair[0]).collect();
  assert!(periods.len() >= 20, "periods {periods:?}");
  assert!(periods.iter().all(|period| (19..=21).contains(period)), "periods {periods:?}");
}
