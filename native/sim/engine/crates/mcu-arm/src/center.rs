use crate::Stm32;

const MAIN_OUTPUT_ENABLE: u32 = 0x8000;
const RUN_OFF_STATE: u32 = 0x800;
const IDLE_OFF_STATE: u32 = 0x400;

fn dead_counts(bdtr: u32) -> u64 {
  let code = bdtr & 0xFF;
  (match code >> 5 {
    0..=3 => code & 0x7F,
    4 | 5 => (64 + (code & 0x3F)) * 2,
    6 => (32 + (code & 0x1F)) * 8,
    _ => (32 + (code & 0x1F)) * 16,
  }) as u64
}

fn inside(position: u64, start: u64, length: u64, period: u64) -> bool {
  length > 0 && (position + period - start % period) % period < length
}

#[derive(Clone, Copy)]
struct Window {
  start: u64,
  length: u64,
}

impl Stm32 {
  pub(crate) fn center_aligned(&self, base: u32) -> bool {
    self.reg(base) >> 5 & 3 != 0
  }

  pub(crate) fn center_load(&mut self, index: usize, base: u32) {
    let max = self.timer_max(index);
    let timer = &mut self.timers[index];
    timer.top = (self.regs.get(&(base + 0x2C)).copied().unwrap_or(0) & max).max(1);
    for channel in 0..4 {
      timer.compare[channel] = self.regs.get(&(base + 0x34 + 4 * channel as u32)).copied().unwrap_or(0);
    }
  }

  pub(crate) fn center_count(&self, index: usize) -> u32 {
    let timer = &self.timers[index];
    let top = timer.top as u64;
    (if timer.phase <= top { timer.phase } else { 2 * top - timer.phase }) as u32
  }

  pub(crate) fn center_advance(&mut self, index: usize, base: u32, ticks: u64) -> u32 {
    let mut remaining = ticks;
    let mut flags = 0;
    loop {
      let top = self.timers[index].top as u64;
      let phase = self.timers[index].phase;
      let span = if phase < top { top - phase } else { 2 * top - phase };
      if remaining < span {
        self.timers[index].phase = phase + remaining;
        break;
      }
      remaining -= span;
      self.timers[index].phase = if phase < top { top } else { 0 };
      flags |= 1;
      self.center_load(index, base);
      let period = 2 * self.timers[index].top as u64;
      if remaining >= period {
        remaining %= period;
      }
    }
    if self.timers[index].phase >= 2 * self.timers[index].top as u64 {
      self.timers[index].phase = 0;
    }
    flags
  }

  fn reference_window(&self, index: usize, base: u32, channel: usize) -> Window {
    let timer = &self.timers[index];
    let period = 2 * timer.top as u64;
    let compare = (timer.compare[channel] as u64).min(timer.top as u64 + 1);
    let mode = self.reg(base + 0x18 + 4 * (channel as u32 / 2)) >> (8 * (channel % 2) + 4) & 7;
    match mode {
      6 => Window { start: period - compare.min(timer.top as u64), length: (2 * compare).min(period) },
      7 => Window { start: compare, length: period.saturating_sub(2 * compare) },
      5 => Window { start: 0, length: period },
      _ => Window { start: 0, length: 0 },
    }
  }

  fn output_windows(&self, index: usize, base: u32, channel: usize) -> (Window, Window, u32) {
    let period = 2 * self.timers[index].top as u64;
    let enables = self.reg(base + 0x20) >> (4 * channel) & 0xF;
    let reference = self.reference_window(index, base, channel);
    let inverse = Window { start: (reference.start + reference.length) % period, length: period - reference.length };
    let none = Window { start: 0, length: 0 };
    let delayed = |window: Window, dead: u64| Window { start: window.start + dead, length: window.length.saturating_sub(dead) };
    match (enables & 1 != 0, enables & 4 != 0) {
      (true, true) => {
        let dead = if index == 0 { dead_counts(self.reg(base + 0x44)) / (self.timers[index].prescale as u64 + 1) } else { 0 };
        (delayed(reference, dead), delayed(inverse, dead), enables)
      }
      (true, false) => (reference, none, enables),
      (false, true) => (none, reference, enables),
      _ => (none, none, enables),
    }
  }

  pub(crate) fn center_level(&self, index: usize, base: u32, channel: usize, complementary: bool) -> Option<bool> {
    let bdtr = if index == 0 { self.reg(base + 0x44) } else { MAIN_OUTPUT_ENABLE };
    let (main, comp, enables) = self.output_windows(index, base, channel);
    let (enabled, polarity, window) = if complementary { (enables & 4 != 0, enables & 8 != 0, comp) } else { (enables & 1 != 0, enables & 2 != 0, main) };
    if bdtr & MAIN_OUTPUT_ENABLE == 0 {
      return (bdtr & IDLE_OFF_STATE != 0 && enables & 5 != 0).then_some(false);
    }
    if !enabled {
      return (bdtr & RUN_OFF_STATE != 0 && enables & 5 != 0).then_some(polarity);
    }
    let period = 2 * self.timers[index].top as u64;
    Some(inside(self.timers[index].phase, window.start, window.length, period) ^ polarity)
  }

  pub(crate) fn center_next(&self, index: usize, base: u32) -> u64 {
    let timer = &self.timers[index];
    let top = timer.top as u64;
    let period = 2 * top;
    let phase = timer.phase;
    let until = |edge: u64| {
      let steps = (edge % period + period - phase) % period;
      if steps == 0 { period } else { steps }
    };
    let mut next = if self.reg(base + 0xC) & 1 != 0 || self.reg(base + 4) >> 4 & 7 == 2 { until(0).min(until(top)) } else { period };
    let live = index != 0 || self.reg(base + 0x44) & MAIN_OUTPUT_ENABLE != 0;
    if live {
      for channel in 0..4 {
        let (main, comp, _) = self.output_windows(index, base, channel);
        for window in [main, comp] {
          if window.length > 0 && window.length < period {
            next = next.min(until(window.start)).min(until(window.start + window.length));
          }
        }
      }
    }
    next
  }
}
