use khdl::vm::Registers;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::rc::Rc;

use serde::{Deserialize, Serialize};

use crate::circuit::{Circuit, Env};
use crate::digital::Digital;
use crate::newton::{Newton, SolveError, Tolerances};
use crate::op::{OpOptions, Warning};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Method {
  #[default]
  Trap,
  Gear2,
  Euler,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct TranOptions {
  pub tstop: f64,
  pub tstep: f64,
  pub tmax: f64,
  pub method: Method,
  pub reltol: f64,
  pub vntol: f64,
  pub abstol: f64,
  pub gmin: f64,
  pub trtol: f64,
  pub chgtol: f64,
  pub max_iterations: usize,
  pub max_points: usize,
  pub endless: bool,
  pub uic: bool,
}

impl Default for TranOptions {
  fn default() -> Self {
    let op = OpOptions::default();
    Self {
      tstop: 1e-3,
      tstep: 0.0,
      tmax: 0.0,
      method: Method::Trap,
      reltol: op.reltol,
      vntol: op.vntol,
      abstol: op.abstol,
      gmin: op.gmin,
      trtol: 7.0,
      chgtol: 1e-14,
      max_iterations: 20,
      max_points: 1_000_000,
      endless: false,
      uic: false,
    }
  }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct TranResult {
  pub times: Vec<f64>,
  pub nodes: BTreeMap<String, Vec<f64>>,
  pub branches: BTreeMap<String, Vec<f64>>,
  pub warnings: Vec<Warning>,
  pub accepted: usize,
  pub rejected: usize,
  pub iterations: usize,
}

struct Point {
  time: f64,
  charges: Vec<f64>,
}

struct Integration {
  coeff: f64,
  previous: f64,
  before: f64,
  current: f64,
  order: u32,
  error_factor: f64,
}

fn integration(method: Method, times: &[f64], step: f64) -> Integration {
  let h = step;
  let h1 = times
    .get(1)
    .map_or(f64::INFINITY, |&older| times[0] - older);
  let h2 = times
    .get(2)
    .map_or(f64::INFINITY, |&older| times[1] - older);
  match method {
    Method::Euler => Integration {
      coeff: 1.0 / h,
      previous: -1.0 / h,
      before: 0.0,
      current: 0.0,
      order: 1,
      error_factor: h / (h + h1),
    },
    Method::Trap => Integration {
      coeff: 2.0 / h,
      previous: -2.0 / h,
      before: 0.0,
      current: -1.0,
      order: 2,
      error_factor: h * h / (2.0 * (h + h1) * (h + h1 + h2)),
    },
    Method::Gear2 => Integration {
      coeff: (2.0 * h + h1) / (h * (h + h1)),
      previous: -(h + h1) / (h * h1),
      before: h / (h1 * (h + h1)),
      current: 0.0,
      order: 2,
      error_factor: 4.0 / 3.0 * h * h / ((h + h1) * (h + h1 + h2)),
    },
  }
}

fn extrapolate(history: &VecDeque<Point>, count: usize, index: usize, time: f64) -> f64 {
  (0..count)
    .map(|j| {
      let weight: f64 = (0..count)
        .filter(|&m| m != j)
        .map(|m| (time - history[m].time) / (history[j].time - history[m].time))
        .product();
      weight * history[j].charges[index]
    })
    .sum()
}

#[derive(Default)]
struct Warnings {
  list: Vec<Warning>,
  index: HashMap<(String, String), usize>,
}

impl Warnings {
  fn add(&mut self, instance: &str, message: &str, value: f64, limit: f64, time: f64) {
    let key = (instance.to_string(), message.to_string());
    match self.index.get(&key) {
      Some(&position) => {
        let warning = &mut self.list[position];
        if value > warning.value {
          warning.value = value;
          warning.limit = limit;
          warning.time = time;
        }
      }
      None => {
        self.index.insert(key, self.list.len());
        self.list.push(Warning {
          instance: instance.into(),
          message: message.into(),
          value,
          limit,
          time,
        });
      }
    }
  }
}

struct Probe {
  local: Vec<f64>,
  registers: Vec<Registers>,
  terminals: Vec<f64>,
  violations: Vec<(usize, usize, f64, f64)>,
}

impl Probe {
  fn charges(&mut self, circuit: &Circuit, x: &[f64], env: &Env) -> Vec<f64> {
    let mut charges = vec![0.0; circuit.charge_count];
    self.violations.clear();
    let mut offset = 0;
    for (index, device) in circuit.devices.iter().enumerate() {
      let registers = &mut self.registers[index];
      circuit.evaluate(device, &device.plans.probe, x, env, &mut self.local, registers);
      let model = &device.model;
      for (slot, &reg) in model.charges.iter().enumerate() {
        charges[device.charge_offset + slot] = registers[reg as usize];
      }
      let ports = model.ports.len();
      self.terminals[offset..offset + ports].fill(0.0);
      for &(row, reg) in &model.residual {
        if row < ports {
          self.terminals[offset + row] = registers[reg as usize];
        }
      }
      offset += ports;
      for &(_, reg) in &model.outputs {
        self.terminals[offset] = registers[reg as usize];
        offset += 1;
      }
      offset += device.native_outputs;
      for (slot, check) in model.checks.iter().enumerate() {
        let value = registers[check.value as usize];
        let limit = registers[check.max as usize];
        if registers[check.guard as usize] != 0.0 && value > limit {
          self.violations.push((index, slot, value, limit));
        }
      }
    }
    charges
  }

  fn accept(&self, circuit: &Circuit, time: f64, warnings: &mut Warnings, terminals: &mut [f64]) {
    let mut offset = 0;
    for device in &circuit.devices {
      let span = device.model.ports.len() + device.model.outputs.len();
      terminals[offset..offset + span].copy_from_slice(&self.terminals[offset..offset + span]);
      offset += span + device.native_outputs;
    }
    for &(index, slot, value, limit) in &self.violations {
      let device = &circuit.devices[index];
      warnings.add(&device.name, &device.model.checks[slot].message, value, limit, time);
    }
  }

  fn events(
    &mut self,
    circuit: &Circuit,
    x: &[f64],
    time: f64,
    epsilon: f64,
    gmin: f64,
  ) -> (f64, f64) {
    let after = time + epsilon;
    let env = Env::dc(after, gmin);
    let mut next = f64::INFINITY;
    let mut bound = f64::INFINITY;
    for (device, registers) in circuit.devices.iter().zip(&mut self.registers) {
      let model = &device.model;
      if model.breakpoints.is_empty() && model.bound_steps.is_empty() {
        continue;
      }
      circuit.evaluate(device, &device.plans.events, x, &env, &mut self.local, registers);
      let active =
        |registers: &[f64], event: &khdl::model::Event| registers[event.guard as usize] != 0.0;
      for event in model
        .breakpoints
        .iter()
        .filter(|event| active(registers, event))
      {
        let value = registers[event.value as usize];
        if value.is_finite() && value > after {
          next = next.min(value);
        }
      }
      for event in model
        .bound_steps
        .iter()
        .filter(|event| active(registers, event))
      {
        let value = registers[event.value as usize];
        if value.is_finite() && value > 0.0 {
          bound = bound.min(value);
        }
      }
    }
    (next, bound)
  }
}

pub struct Transient {
  circuit: Rc<Circuit>,
  newton: Newton,
  options: TranOptions,
  tolerances: Tolerances,
  hmax: f64,
  hmin: f64,
  epsilon: f64,
  probe: Probe,
  digital: Digital,
  warnings: Warnings,
  history: VecDeque<Point>,
  currents: Vec<f64>,
  past: Vec<f64>,
  trial: Vec<f64>,
  x: Vec<f64>,
  terminals: Vec<f64>,
  time: f64,
  h: f64,
  euler_steps: u8,
  forced: usize,
  stuck: usize,
  next_break: f64,
  bound: f64,
  pub accepted: usize,
  pub rejected: usize,
}

impl Transient {
  pub fn new(circuit: Circuit, options: &TranOptions) -> Result<Self, String> {
    let tstop = options.tstop;
    if !(tstop.is_finite() && tstop > 0.0) {
      return Err("Stop time must be positive".into());
    }
    let tstep = if options.tstep > 0.0 {
      options.tstep
    } else {
      tstop / 100.0
    };
    let hmax = if options.tmax > 0.0 {
      options.tmax
    } else {
      tstep.min(tstop / 50.0)
    };
    let scale = if options.endless { tstop.min(tstep * 1e3) } else { tstop };
    let epsilon = scale * 1e-9;
    let op = OpOptions {
      reltol: options.reltol,
      vntol: options.vntol,
      abstol: options.abstol,
      gmin: options.gmin,
      ..OpOptions::default()
    };
    let tolerances = Tolerances {
      reltol: options.reltol,
      vntol: options.vntol,
      abstol: options.abstol,
      max_iterations: options.max_iterations,
    };

    let circuit = Rc::new(circuit);
    let size = circuit.size();
    let mut newton = Newton::new(Rc::clone(&circuit));
    let mut x = vec![0.0; size];
    let mut digital = Digital::new(&circuit);
    if options.uic {
      digital.prime(&x);
    } else {
      digital
        .settle(&mut newton, &mut x, &op, false)
        .map_err(|error| format!("Operating point: {error}"))?;
    }

    let mut warnings = Warnings::default();
    let terminal_count = circuit
      .devices
      .iter()
      .map(|device| device.model.ports.len() + device.model.outputs.len() + device.native_outputs)
      .sum();
    let mut terminals = vec![0.0; terminal_count];
    let mut probe = Probe {
      local: Vec::new(),
      registers: vec![Registers::default(); circuit.devices.len()],
      terminals: terminals.clone(),
      violations: Vec::new(),
    };
    let dc = Env {
      drives: &digital.drives,
      ..Env::dc(0.0, options.gmin)
    };
    let initial = probe.charges(&circuit, &x, &dc);
    probe.accept(&circuit, 0.0, &mut warnings, &mut terminals);
    digital.write_outputs(&circuit, &mut terminals);
    let (next_break, bound) = probe.events(&circuit, &x, 0.0, epsilon, options.gmin);
    let next_break = next_break.min(digital.next_break(0.0, epsilon));
    let charge_count = circuit.charge_count;

    Ok(Self {
      newton,
      options: options.clone(),
      tolerances,
      hmax,
      hmin: scale * 1e-12,
      epsilon,
      probe,
      digital,
      warnings,
      forced: 0,
      stuck: 0,
      history: VecDeque::from([Point {
        time: 0.0,
        charges: initial,
      }]),
      currents: vec![0.0; charge_count],
      past: vec![0.0; charge_count],
      trial: vec![0.0; size],
      x,
      terminals,
      time: 0.0,
      h: (tstop / 100.0).min(tstep) / 10.0,
      euler_steps: EULER_STEPS,
      next_break,
      bound,
      accepted: 0,
      rejected: 0,
      circuit,
    })
  }

  pub fn circuit(&self) -> &Circuit {
    &self.circuit
  }

  pub fn time(&self) -> f64 {
    self.time
  }

  pub fn solution(&self) -> &[f64] {
    &self.x
  }

  pub fn terminals(&self) -> &[f64] {
    &self.terminals
  }

  pub fn warnings(&self) -> &[Warning] {
    &self.warnings.list
  }

  pub fn iterations(&self) -> usize {
    self.newton.iterations
  }

  pub fn take_screens(&mut self) -> Vec<(usize, crate::native::Screen)> {
    self.digital.take_screens()
  }

  pub fn take_serial(&mut self) -> Vec<(String, Vec<u8>)> {
    self.digital.take_serial(&self.circuit)
  }

  pub fn serial_bauds(&self) -> Vec<(String, u32)> {
    self.digital.serial_bauds(&self.circuit)
  }

  pub fn stopped_chips(&self) -> Vec<(String, String)> {
    self.digital.stopped_chips(&self.circuit)
  }

  pub fn serial_input(&mut self, device_name: &str, bytes: &[u8]) -> Result<(), String> {
    if !self.digital.serial_input(&self.circuit, device_name, bytes) {
      return Err(format!("{device_name} has no running firmware"));
    }
    self.refresh_events();
    Ok(())
  }

  pub fn set_param(&mut self, device_name: &str, param: &str, value: f64) -> Result<(), String> {
    let mut circuit = (*self.circuit).clone();
    let temperature = circuit.temperature;
    let device = circuit
      .devices
      .iter_mut()
      .find(|device| device.name == device_name)
      .ok_or_else(|| format!("No part {device_name}"))?;
    let index = device
      .model
      .param_index(param)
      .ok_or_else(|| format!("{device_name} has no parameter '{param}'"))?;
    let spec = &device.model.params[index];
    if let Some(range) = spec.ranges.iter().find(|range| !range.allows(value)) {
      return Err(format!("{param} must be {}", range.describe()));
    }
    if device.params[index] == value {
      return Ok(());
    }
    device.params[index] = value;
    device.specialize(temperature);
    let circuit = Rc::new(circuit);
    self.newton.replace_circuit(Rc::clone(&circuit));
    self.circuit = circuit;
    self.euler_steps = EULER_STEPS;
    self.h = self.h.min(self.hmax * 1e-3).max(self.hmin * 10.0);
    self.digital.refresh(&self.circuit);
    self.refresh_events();
    Ok(())
  }

  pub fn done(&self) -> bool {
    !self.options.endless && self.time >= self.options.tstop - self.epsilon
  }

  fn horizon(&self) -> f64 {
    if self.options.endless {
      self.next_break
    } else {
      self.next_break.min(self.options.tstop)
    }
  }

  pub fn step(&mut self) -> Result<(), String> {
    while !self.done() {
      if self.attempt()? {
        break;
      }
    }
    Ok(())
  }

  fn attempt(&mut self) -> Result<bool, String> {
    let options = &self.options;
    let circuit = &*self.circuit;
    let time = self.time;
    let target = self.horizon();
    let gap = target - time;
    let wanted = self.h.min(self.hmax).min(self.bound);
    let (step, lands) = if gap <= wanted * (1.0 + 1e-9) {
      (gap, true)
    } else if gap < 2.0 * wanted {
      (gap / 2.0, false)
    } else {
      (wanted, false)
    };

    let history = &self.history;
    let times: Vec<f64> = history.iter().map(|point| point.time).collect();
    let method = if self.euler_steps > 0 || (options.method == Method::Gear2 && history.len() < 2) {
      Method::Euler
    } else {
      options.method
    };
    let rule = integration(method, &times, step);
    for (index, value) in self.past.iter_mut().enumerate() {
      let before = history.get(1).map_or(0.0, |point| point.charges[index]);
      *value = rule.previous * history[0].charges[index]
        + rule.before * before
        + rule.current * self.currents[index];
    }
    let env = Env {
      time: time + step,
      coeff: rule.coeff,
      history: &self.past,
      limits: &[],
      drives: &self.digital.drives,
      gmin: options.gmin,
      source_scale: 1.0,
    };

    self.trial.copy_from_slice(&self.x);
    match self.newton.solve(&mut self.trial, &env, &self.tolerances) {
      Ok(_) => {}
      Err(SolveError::Singular(index)) => {
        return Err(format!(
          "{} at t = {}",
          SolveError::Singular(index).describe(circuit),
          time + step
        ));
      }
      Err(_) => {
        self.rejected += 1;
        self.euler_steps = EULER_STEPS;
        if step / 8.0 >= self.hmin {
          self.h = step / 8.0;
          return Ok(false);
        }
        let mut damped = self.x.clone();
        if self.newton.solve_damped(&mut damped, &env, &self.tolerances).is_ok() {
          self.trial = damped;
        } else {
          if !self.trial.iter().all(|value| value.is_finite()) {
            self.trial.copy_from_slice(&self.x);
          }
          return self.force(step, lands, target, rule.coeff);
        }
      }
    }

    let charges = self.probe.charges(circuit, &self.trial, &env);
    let next_currents: Vec<f64> = charges
      .iter()
      .zip(&self.past)
      .map(|(charge, history)| rule.coeff * charge + history)
      .collect();
    let points = rule.order as usize + 1;
    let mut ratio: f64 = 0.0;
    if history.len() >= points {
      for (index, &charge) in charges.iter().enumerate() {
        let predicted = extrapolate(history, points, index, time + step);
        let error = (rule.error_factor * (charge - predicted)).abs();
        let charge_scale =
          options.reltol * charge.abs().max(history[0].charges[index].abs()) + options.chgtol;
        let current_scale = (options.reltol
          * next_currents[index].abs().max(self.currents[index].abs())
          + options.abstol)
          * step;
        ratio = ratio.max(error / (options.trtol * charge_scale.max(current_scale)));
      }
    }
    let cap = if ratio < QUIET { GROWTH } else { 2.0 };
    let growth = if ratio > 0.0 {
      (0.9 * ratio.powf(-1.0 / (rule.order as f64 + 1.0))).min(cap)
    } else {
      cap
    };
    if ratio > 1.0 && step * growth.max(0.1) >= self.hmin {
      self.rejected += 1;
      self.h = step * growth.max(0.1);
      return Ok(false);
    }
    if ratio > 1.0 {
      return self.force(step, lands, target, rule.coeff);
    }
    self.stuck = 0;

    let now = if lands { target } else { time + step };
    std::mem::swap(&mut self.x, &mut self.trial);
    self.probe.accept(circuit, now, &mut self.warnings, &mut self.terminals);
    self.history.push_front(Point { time: now, charges });
    self.history.truncate(4);
    self.currents = next_currents;
    self.accepted += 1;
    self.time = now;
    self.h = step * growth;
    self.euler_steps = if lands {
      EULER_STEPS
    } else {
      self.euler_steps.saturating_sub(1)
    };
    self.sync(time);
    self.refresh_events();
    if lands {
      let share = if ratio < QUIET { 1.0 } else { 0.1 };
      self.h = self.h.min(share * (self.horizon() - now));
    }
    Ok(true)
  }
}

impl Transient {
  fn force(&mut self, step: f64, lands: bool, target: f64, coeff: f64) -> Result<bool, String> {
    self.stuck += 1;
    if self.stuck > 1000 {
      return Err(format!("Simulation stuck at t = {}", self.time));
    }
    self.forced += 1;
    let circuit = Rc::clone(&self.circuit);
    let now = if lands { target } else { self.time + step };
    let env = Env {
      time: self.time + step,
      coeff,
      history: &self.past,
      limits: &[],
      drives: &self.digital.drives,
      gmin: self.options.gmin,
      source_scale: 1.0,
    };
    let charges = self.probe.charges(&circuit, &self.trial, &env);
    let currents: Vec<f64> = charges
      .iter()
      .zip(&self.past)
      .map(|(charge, history)| coeff * charge + history)
      .collect();
    std::mem::swap(&mut self.x, &mut self.trial);
    self.probe.accept(&circuit, now, &mut self.warnings, &mut self.terminals);
    self.warnings.add("", "Timestep too small", self.forced as f64, 0.0, now);
    self.history.push_front(Point { time: now, charges });
    self.history.truncate(4);
    self.currents = currents;
    self.accepted += 1;
    let start = self.time;
    self.time = now;
    self.h = (step * 10.0).max(self.hmin * 10.0);
    self.euler_steps = EULER_STEPS;
    self.sync(start);
    self.refresh_events();
    Ok(true)
  }

  fn sync(&mut self, start: f64) {
    if self.digital.is_empty() {
      return;
    }
    if self.digital.step(&self.trial, start, &self.x, self.time) {
      self.newton.invalidate();
      self.euler_steps = EULER_STEPS;
    }
    self.digital.write_outputs(&self.circuit, &mut self.terminals);
    if let Some(name) = self.digital.stalled(&self.circuit) {
      self
        .warnings
        .add(&name, "Logic loop does not settle", 1.0, 0.0, self.time);
    }
  }

  fn refresh_events(&mut self) {
    let (next, bound) =
      self
        .probe
        .events(&self.circuit, &self.x, self.time, self.epsilon, self.options.gmin);
    self.next_break = next.min(self.digital.next_break(self.time, self.epsilon));
    self.bound = bound;
  }
}

const EULER_STEPS: u8 = 2;
const GROWTH: f64 = 16.0;
const QUIET: f64 = 1e-6;

pub fn solve_tran(circuit: Circuit, options: &TranOptions) -> Result<TranResult, String> {
  let options = &TranOptions {
    endless: false,
    ..options.clone()
  };
  let mut run = Transient::new(circuit, options)?;
  let mut result = TranResult::default();
  let mut series: Vec<Vec<f64>> = vec![Vec::new(); run.circuit.size()];
  let mut record = |run: &Transient, result: &mut TranResult| {
    result.times.push(run.time);
    for (values, value) in series.iter_mut().zip(&run.x) {
      values.push(*value);
    }
  };
  record(&run, &mut result);
  while !run.done() {
    run.step()?;
    record(&run, &mut result);
    if result.times.len() > options.max_points {
      return Err(format!("More than {} points", options.max_points));
    }
  }
  let circuit = &run.circuit;
  for (index, (name, values)) in circuit.names.iter().zip(series).enumerate() {
    let target = if index < circuit.node_count {
      &mut result.nodes
    } else {
      &mut result.branches
    };
    target.insert(name.clone(), values);
  }
  result.warnings = run.warnings.list.clone();
  result.accepted = run.accepted;
  result.rejected = run.rejected;
  result.iterations = run.iterations();
  Ok(result)
}
