use std::collections::HashMap;

use khdl::ast::Direction;
use khdl::digital::Family;
use khdl::logic::Bit;
use mcu_core::Drive;
use sim_digital::Instance;

use crate::circuit::Circuit;
use crate::mcu::{self, Controller};
use crate::native;
use crate::newton::Newton;
use crate::op::{OpOptions, dc_solve};

const SETTLE_ROUNDS: usize = 64;
const NO_RAMP: f64 = -1.0;
const FROM: usize = 0;
const TO: usize = 1;
const START: usize = 2;
const END: usize = 3;
const CONDUCTANCE: usize = 4;
const PULL_UP: f64 = 35e3;

static AVR: Family = Family { name: "avr", vil: 1.5, vih: 3.0, voh: 5.0, vol: 0.0, rout: 25.0, rise: 1e-8 };
static LVCMOS: Family = Family { name: "lvcmos", vil: 1.0, vih: 2.0, voh: 3.3, vol: 0.0, rout: 40.0, rise: 1e-8 };
static CMOS: Family = Family { name: "cmos", vil: 1.5, vih: 3.0, voh: 5.0, vol: 0.0, rout: 50.0, rise: 1e-8 };

enum Engine {
  Logic(Instance),
  Mcu(Box<dyn Controller>),
  Native(native::Device),
}

impl Engine {
  fn set_input(&mut self, pin: usize, bit: Bit, time: f64) {
    match self {
      Engine::Logic(instance) => instance.set_input(pin, bit, time),
      Engine::Mcu(mcu) => mcu.set_input(pin, bit, time),
      Engine::Native(device) => device.set_input(pin, bit, time),
    }
  }

  fn logic_time(&self) -> Option<f64> {
    match self {
      Engine::Logic(instance) => instance.next_time(),
      Engine::Mcu(_) | Engine::Native(_) => None,
    }
  }

  fn next_time(&mut self) -> Option<f64> {
    match self {
      Engine::Logic(instance) => instance.next_time(),
      Engine::Mcu(mcu) => Some(mcu.next_time()),
      Engine::Native(device) => device.next_time(),
    }
  }

  fn stalled(&self) -> bool {
    matches!(self, Engine::Logic(instance) if instance.stalled())
  }
}

struct Part {
  device: usize,
  engine: Engine,
  family: &'static Family,
  offset: usize,
  terminal: usize,
  nodes: Vec<Option<usize>>,
  directions: Vec<Direction>,
  sensed: Vec<Bit>,
  linked: Vec<bool>,
}

pub struct Digital {
  parts: Vec<Part>,
  links: Vec<Vec<Vec<(usize, usize)>>>,
  order: Vec<usize>,
  pub drives: Vec<f64>,
}

fn voltage(x: &[f64], node: Option<usize>) -> f64 {
  node.map_or(0.0, |index| x[index])
}

fn family_of(circuit: &Circuit, device: usize) -> &'static Family {
  let device = &circuit.devices[device];
  let index = device
    .model
    .param_index("family")
    .map_or(0.0, |index| device.params[index]);
  Family::of(index)
}

fn param_of(device: &crate::circuit::Device, name: &str) -> f64 {
  device.model.param_index(name).map_or(0.0, |index| device.params[index])
}

fn level_at(slot: &[f64], time: f64) -> f64 {
  if time >= slot[END] {
    slot[TO]
  } else {
    slot[FROM] + (slot[TO] - slot[FROM]) * (time - slot[START]) / (slot[END] - slot[START])
  }
}

impl Part {
  fn sense(&self, pin: usize, value: f64) -> Bit {
    if value >= self.family.vih {
      Bit::One
    } else if value <= self.family.vil {
      Bit::Zero
    } else {
      match self.sensed[pin] {
        Bit::One => Bit::One,
        Bit::Zero => Bit::Zero,
        _ => Bit::X,
      }
    }
  }

  fn threshold(&self, bit: Bit) -> f64 {
    match bit {
      Bit::One => self.family.vih,
      Bit::Zero => self.family.vil,
      _ => (self.family.vih + self.family.vil) / 2.0,
    }
  }

  fn sample(&mut self, x: &[f64], previous: Option<(&[f64], f64)>, now: f64) {
    for pin in 0..self.nodes.len() {
      if self.directions[pin] == Direction::Output || self.linked[pin] {
        continue;
      }
      let value = voltage(x, self.nodes[pin]);
      let bit = self.sense(pin, value);
      if bit == self.sensed[pin] {
        continue;
      }
      let time = match previous {
        Some((before, start)) => {
          let old = voltage(before, self.nodes[pin]);
          let fraction = if value != old {
            ((self.threshold(bit) - old) / (value - old)).clamp(0.0, 1.0)
          } else {
            1.0
          };
          start + (now - start) * fraction
        }
        None => now,
      };
      self.sensed[pin] = bit;
      self.engine.set_input(pin, bit, time);
    }
    if let Engine::Mcu(mcu) = &mut self.engine {
      for pin in 0..self.nodes.len() {
        mcu.set_analog(pin, voltage(x, self.nodes[pin]));
      }
    }
  }

}

fn bit_level(family: &Family, bit: Bit) -> Option<(f64, f64)> {
  match bit {
    Bit::One => Some((family.voh, 1.0 / family.rout)),
    Bit::Zero => Some((family.vol, 1.0 / family.rout)),
    Bit::X => Some(((family.voh + family.vol) / 2.0, 1.0 / family.rout)),
    Bit::Z => None,
  }
}

fn drive_level(family: &Family, drive: Drive) -> Option<(f64, f64)> {
  match drive {
    Drive::High => bit_level(family, Bit::One),
    Drive::Low => bit_level(family, Bit::Zero),
    Drive::PullUp => Some((family.voh, 1.0 / PULL_UP)),
    Drive::Floating => None,
  }
}

impl Part {

  fn drive(&self, drives: &mut [f64], x: &[f64], pin: usize, level: Option<(f64, f64)>, now: f64, ramp: bool) {
    let rise = if ramp { self.family.rise } else { 0.0 };
    self.drive_over(drives, x, pin, level, now, rise);
  }

  fn drive_over(&self, drives: &mut [f64], x: &[f64], pin: usize, level: Option<(f64, f64)>, now: f64, rise: f64) {
    let start = self.offset + 5 * pin;
    let slot = &mut drives[start..start + 5];
    let current = if slot[CONDUCTANCE] == 0.0 {
      voltage(x, self.nodes[pin])
    } else {
      level_at(slot, now)
    };
    let (target, conductance) = level.unwrap_or((current, 0.0));
    let ramped = rise > 0.0 && conductance > 0.0;
    slot[FROM] = if ramped { current } else { target };
    slot[TO] = target;
    slot[START] = if ramped { now } else { NO_RAMP };
    slot[END] = if ramped { now + rise } else { NO_RAMP };
    slot[CONDUCTANCE] = conductance;
  }

  fn update(&mut self, drives: &mut [f64], x: &[f64], now: f64, ramp: bool) -> bool {
    let family = self.family;
    let levels: Vec<(usize, Option<(f64, f64)>)> = match &mut self.engine {
      Engine::Logic(instance) => instance
        .run_until(now)
        .into_iter()
        .map(|(pin, _, bit)| (pin, bit_level(family, bit)))
        .collect(),
      Engine::Mcu(mcu) => mcu
        .run_until(now)
        .into_iter()
        .map(|(pin, drive)| (pin, drive_level(family, drive)))
        .collect(),
      Engine::Native(device) => device
        .run_until(now)
        .into_iter()
        .map(|(pin, bit)| (pin, bit_level(family, bit)))
        .collect(),
    };
    let mut changed = false;
    for &(pin, level) in &levels {
      if !self.linked[pin] {
        self.drive(drives, x, pin, level, now, ramp);
        changed = true;
      }
    }
    let analog = match &mut self.engine {
      Engine::Native(device) => device.take_analog(),
      _ => Vec::new(),
    };
    for (pin, volts, rise) in analog {
      {
        let level = Some((volts, 1.0 / self.family.rout));
        self.drive_over(drives, x, pin, level, now, if ramp { rise } else { 0.0 });
        changed = true;
      }
    }
    changed
  }
}

impl Digital {
  pub fn new(circuit: &Circuit) -> Digital {
    let mut terminal = 0;
    let parts = circuit
      .devices
      .iter()
      .enumerate()
      .filter_map(|(index, device)| {
        let start = terminal + device.model.ports.len() + device.model.outputs.len();
        terminal = start + device.native_outputs;
        let (engine, family, directions) = if let Some(design) = device.model.digital.clone() {
          let directions = design.pins.iter().map(|pin| pin.direction).collect();
          (Engine::Logic(Instance::new(design, &device.params)), family_of(circuit, index), directions)
        } else {
          let pins = device.model.native_pins();
          let kind = device.model.native()?;
          let param = |name: &str| param_of(device, name);
          let (engine, family) = match &device.firmware {
            Some(firmware) => (Engine::Mcu(mcu::create(firmware, &param)), if mcu::supply(kind) < 4.0 { &LVCMOS } else { &AVR }),
            None if mcu::is_mcu(kind) => return None,
            None => (Engine::Native(native::create(kind, pins, &param)?), &CMOS),
          };
          (engine, family, vec![Direction::Inout; pins])
        };
        let pins = directions.len();
        Some(Part {
          device: index,
          engine,
          family,
          offset: device.drive_offset,
          terminal: start,
          nodes: device.map[..pins].to_vec(),
          directions,
          sensed: vec![Bit::Z; pins],
          linked: vec![false; pins],
        })
      })
      .collect();
    let mut digital = Digital {
      links: Vec::new(),
      order: Vec::new(),
      parts,
      drives: vec![0.0; circuit.drive_count],
    };
    digital.link(circuit);
    let zeros = vec![0.0; circuit.size()];
    for part in &digital.parts {
      let Engine::Logic(instance) = &part.engine else { continue };
      for pin in 0..part.nodes.len() {
        if part.directions[pin] != Direction::Input {
          let level = bit_level(part.family, instance.pin_value(pin));
          part.drive(&mut digital.drives, &zeros, pin, level, 0.0, false);
        }
      }
    }
    digital
  }

  fn link(&mut self, circuit: &Circuit) {
    let mut users: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
    for (index, device) in circuit.devices.iter().enumerate() {
      for (port, node) in device.map.iter().take(device.model.ports.len()).enumerate() {
        if let Some(node) = node {
          users.entry(*node).or_default().push((index, port));
        }
      }
    }
    let owner: HashMap<usize, usize> = self.parts.iter().enumerate().map(|(index, part)| (part.device, index)).collect();
    self.links = self.parts.iter().map(|part| vec![Vec::new(); part.nodes.len()]).collect();
    for index in 0..self.parts.len() {
      if !matches!(self.parts[index].engine, Engine::Mcu(_)) {
        continue;
      }
      let mut quiet = 0u128;
      let mut found = Vec::new();
      for pin in 0..self.parts[index].nodes.len().min(128) {
        let Some(node) = self.parts[index].nodes[pin] else { continue };
        let targets: Option<Vec<(usize, usize)>> = users[&node]
          .iter()
          .filter(|&&(device, port)| !(device == self.parts[index].device && port == pin))
          .map(|&(device, port)| {
            let target = *owner.get(&device)?;
            match &self.parts[target].engine {
              Engine::Native(native) if port < self.parts[target].nodes.len() && native.input_only(port) => Some((target, port)),
              _ => None,
            }
          })
          .collect();
        if let Some(targets) = targets.filter(|targets| !targets.is_empty()) {
          quiet |= 1 << pin;
          found.push((pin, targets));
        }
      }
      let Engine::Mcu(mcu) = &mut self.parts[index].engine else { continue };
      if quiet == 0 || !mcu.set_quiet(quiet) {
        continue;
      }
      for (pin, targets) in found {
        self.parts[index].linked[pin] = true;
        for &(target, port) in &targets {
          self.parts[target].linked[port] = true;
        }
        self.links[index][pin] = targets;
      }
    }
    let (first, rest): (Vec<usize>, Vec<usize>) = (0..self.parts.len()).partition(|&index| matches!(self.parts[index].engine, Engine::Mcu(_)));
    self.order = first.into_iter().chain(rest).collect();
  }

  pub fn is_empty(&self) -> bool {
    self.parts.is_empty()
  }

  pub fn refresh(&mut self, circuit: &Circuit) {
    for part in &mut self.parts {
      let device = &circuit.devices[part.device];
      match &mut part.engine {
        Engine::Logic(_) => part.family = family_of(circuit, part.device),
        Engine::Native(native) => native.configure(&|name| param_of(device, name)),
        Engine::Mcu(_) => {}
      }
    }
  }

  fn update(&mut self, x: &[f64], now: f64, ramp: bool) -> bool {
    let mut changed = false;
    for position in 0..self.order.len() {
      let index = self.order[position];
      changed |= self.parts[index].update(&mut self.drives, x, now, ramp);
      let Engine::Mcu(mcu) = &mut self.parts[index].engine else { continue };
      if self.links[index].iter().all(Vec::is_empty) {
        continue;
      }
      for (time, pin, drive) in mcu.take_events() {
        let bit = match drive {
          Drive::High | Drive::PullUp => Bit::One,
          Drive::Low => Bit::Zero,
          Drive::Floating => Bit::Z,
        };
        for &(target, port) in &self.links[index][pin] {
          self.parts[target].engine.set_input(port, bit, time);
        }
      }
    }
    changed
  }

  pub fn settle(
    &mut self,
    newton: &mut Newton,
    x: &mut [f64],
    options: &OpOptions,
    advance: bool,
  ) -> Result<(), String> {
    dc_solve(newton, x, 0.0, options, &self.drives)?;
    let mut time = 0.0;
    for _ in 0..SETTLE_ROUNDS {
      if self.is_empty() {
        break;
      }
      for part in &mut self.parts {
        part.sample(x, None, time);
      }
      if !self.update(x, time, false) {
        let next = self
          .parts
          .iter()
          .filter_map(|part| part.engine.logic_time())
          .reduce(f64::min);
        match next {
          Some(next) if advance => time = next,
          _ => break,
        }
        continue;
      }
      newton.invalidate();
      dc_solve(newton, x, 0.0, options, &self.drives)?;
    }
    Ok(())
  }

  pub fn prime(&mut self, x: &[f64]) {
    for part in &mut self.parts {
      part.sample(x, None, 0.0);
    }
    self.update(x, 0.0, false);
  }

  pub fn step(&mut self, before: &[f64], start: f64, x: &[f64], now: f64) -> bool {
    for part in &mut self.parts {
      part.sample(x, Some((before, start)), now);
    }
    self.update(x, now, true)
  }

  pub fn next_break(&mut self, now: f64, epsilon: f64) -> f64 {
    let mut next = f64::INFINITY;
    for part in &mut self.parts {
      if let Some(time) = part.engine.next_time() {
        next = next.min(time.max(now + epsilon));
      }
      for pin in 0..part.nodes.len() {
        let end = self.drives[part.offset + 5 * pin + END];
        if end > now + epsilon {
          next = next.min(end);
        }
      }
    }
    next
  }

  pub fn write_outputs(&self, circuit: &Circuit, terminals: &mut [f64]) {
    for part in &self.parts {
      if let Engine::Native(device) = &part.engine {
        let count = circuit.devices[part.device].native_outputs;
        device.outputs(&mut terminals[part.terminal..part.terminal + count]);
      }
    }
  }

  pub fn take_screens(&mut self) -> Vec<(usize, native::Screen)> {
    let mut screens = Vec::new();
    for part in &mut self.parts {
      if let Engine::Native(device) = &mut part.engine {
        if let Some(screen) = device.take_screen() {
          screens.push((part.device, screen));
        }
      }
    }
    screens
  }

  pub fn take_serial(&mut self, circuit: &Circuit) -> Vec<(String, Vec<u8>)> {
    let mut output = Vec::new();
    for part in &mut self.parts {
      if let Engine::Mcu(mcu) = &mut part.engine {
        let bytes = mcu.take_serial();
        if !bytes.is_empty() {
          output.push((circuit.devices[part.device].name.clone(), bytes));
        }
      }
    }
    output
  }

  pub fn serial_bauds(&self, circuit: &Circuit) -> Vec<(String, u32)> {
    self
      .parts
      .iter()
      .filter_map(|part| match &part.engine {
        Engine::Mcu(mcu) => mcu.serial_baud().map(|baud| (circuit.devices[part.device].name.clone(), baud)),
        _ => None,
      })
      .collect()
  }

  pub fn stopped_chips(&self, circuit: &Circuit) -> Vec<(String, String)> {
    self
      .parts
      .iter()
      .filter_map(|part| match &part.engine {
        Engine::Mcu(mcu) => mcu.stopped().map(|reason| (circuit.devices[part.device].name.clone(), reason)),
        _ => None,
      })
      .collect()
  }

  pub fn serial_input(&mut self, circuit: &Circuit, name: &str, bytes: &[u8]) -> bool {
    for part in &mut self.parts {
      if let Engine::Mcu(mcu) = &mut part.engine {
        if circuit.devices[part.device].name == name {
          mcu.serial_input(bytes);
          return true;
        }
      }
    }
    false
  }

  pub fn stalled(&self, circuit: &Circuit) -> Option<String> {
    self
      .parts
      .iter()
      .find(|part| part.engine.stalled())
      .map(|part| circuit.devices[part.device].name.clone())
  }
}
