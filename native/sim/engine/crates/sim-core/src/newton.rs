use khdl::vm::Registers;
use std::rc::Rc;

use crate::circuit::{Circuit, Env};
use crate::sparse::{LinearSolver, SparseMatrix};

const NO_SLOT: usize = usize::MAX;
const FIRST_REACH: f64 = 1.0;
const REACH_GROWTH: f64 = 1.3;
const DAMPED_ROUNDS: usize = 3;

struct Damper {
  reach: Vec<f64>,
  last: Vec<f64>,
}

impl Damper {
  fn new(nodes: usize) -> Self {
    Self {
      reach: vec![FIRST_REACH; nodes],
      last: vec![0.0; nodes],
    }
  }

  fn shorten(&mut self, index: usize, step: f64) -> f64 {
    let Some(reach) = self.reach.get_mut(index) else {
      return step;
    };
    *reach *= if step * self.last[index] < 0.0 { 0.5 } else { REACH_GROWTH };
    let short = step.clamp(-*reach, *reach);
    self.last[index] = short;
    short
  }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tolerances {
  pub reltol: f64,
  pub vntol: f64,
  pub abstol: f64,
  pub max_iterations: usize,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum SolveError {
  Singular(usize),
  NoConvergence,
  Diverged(usize),
}

impl SolveError {
  pub fn describe(self, circuit: &Circuit) -> String {
    match self {
      SolveError::Singular(index) => format!("Circuit is singular at {}", circuit.names[index]),
      SolveError::Diverged(index) => format!("Solution diverged at {}", circuit.names[index]),
      SolveError::NoConvergence => "No convergence".into(),
    }
  }
}

pub struct Newton {
  pub circuit: Rc<Circuit>,
  matrix: SparseMatrix,
  slots: Vec<Vec<usize>>,
  diagonal: Vec<usize>,
  solver: LinearSolver,
  factored_for: Option<(f64, f64, f64)>,
  limit_old: Vec<f64>,
  limit_delta: Vec<f64>,
  rhs: Vec<f64>,
  local: Vec<f64>,
  registers: Vec<Registers>,
  limit_registers: Vec<Registers>,
  args: Vec<f64>,
  pub iterations: usize,
}

impl Newton {
  pub fn new(circuit: Rc<Circuit>) -> Self {
    let size = circuit.size();
    let limit_count = circuit.limit_count;
    let device_count = circuit.devices.len();
    let mut entries: Vec<(usize, usize)> = (0..size).map(|index| (index, index)).collect();
    for device in &circuit.devices {
      for &(row, column, _) in &device.model.jacobian {
        if let (Some(row), Some(column)) = (device.map[row], device.map[column]) {
          entries.push((row, column));
        }
      }
    }
    let matrix = SparseMatrix::from_entries(size, entries);
    let slots = circuit
      .devices
      .iter()
      .map(|device| {
        device
          .model
          .jacobian
          .iter()
          .map(
            |&(row, column, _)| match (device.map[row], device.map[column]) {
              (Some(row), Some(column)) => matrix.slot(row, column).unwrap_or(NO_SLOT),
              _ => NO_SLOT,
            },
          )
          .collect()
      })
      .collect();
    let diagonal = (0..size)
      .map(|index| matrix.slot(index, index).unwrap_or(NO_SLOT))
      .collect();
    Newton {
      circuit,
      matrix,
      slots,
      diagonal,
      solver: LinearSolver::default(),
      factored_for: None,
      limit_old: vec![0.0; limit_count],
      limit_delta: vec![0.0; limit_count],
      rhs: vec![0.0; size],
      local: Vec::new(),
      registers: vec![Registers::default(); device_count],
      limit_registers: vec![Registers::default(); device_count],
      args: Vec::new(),
      iterations: 0,
    }
  }

  pub fn factor_counts(&self) -> (usize, usize) {
    (self.solver.factorizations, self.solver.refactorizations)
  }

  fn limit_values(&mut self, x: &[f64], env: &Env, apply: bool) -> bool {
    let circuit = Rc::clone(&self.circuit);
    let mut active = false;
    for (device, registers) in circuit
      .devices
      .iter()
      .zip(&mut self.limit_registers)
      .filter(|(device, _)| !device.model.limits.is_empty())
    {
      circuit.evaluate_limits(device, x, env, &mut self.local, registers);
      for (index, limit) in device.model.limits.iter().enumerate() {
        let slot = device.limit_offset + index;
        let value = registers[limit.value as usize];
        let limited = if apply {
          self.args.clear();
          self.args.extend(limit.args.iter().map(|&reg| registers[reg as usize]));
          limit.kind.apply(value, self.limit_old[slot], &self.args)
        } else {
          value
        };
        let delta = if limited.is_finite() {
          limited - value
        } else {
          0.0
        };
        active |= delta.abs() > 1e-12 * (1.0 + value.abs());
        self.limit_delta[slot] = delta;
        self.limit_old[slot] = value + delta;
      }
    }
    active
  }

  fn assemble(&mut self, x: &[f64], env: &Env, with_matrix: bool) {
    let circuit = Rc::clone(&self.circuit);
    let env = Env {
      limits: &self.limit_delta,
      ..*env
    };
    if with_matrix {
      self.matrix.clear();
    }
    self.rhs.fill(0.0);
    for ((device, slots), registers) in circuit.devices.iter().zip(&self.slots).zip(&mut self.registers) {
      circuit.evaluate(device, &device.plans.solve, x, &env, &mut self.local, registers);
      for &(row, reg) in &device.model.residual {
        if let Some(row) = device.map[row] {
          self.rhs[row] -= registers[reg as usize];
        }
      }
      if with_matrix {
        for (&slot, &(_, _, reg)) in slots.iter().zip(&device.model.jacobian) {
          if slot != NO_SLOT {
            self.matrix.add_at(slot, registers[reg as usize]);
          }
        }
      }
    }
    let nodes = circuit.node_count;
    for ((rhs, &slot), value) in self.rhs[..nodes]
      .iter_mut()
      .zip(&self.diagonal[..nodes])
      .zip(&x[..nodes])
    {
      if with_matrix {
        self.matrix.add_at(slot, env.gmin);
      }
      *rhs -= env.gmin * value;
    }
  }

  pub fn invalidate(&mut self) {
    self.factored_for = None;
  }

  pub fn replace_circuit(&mut self, circuit: Rc<Circuit>) {
    self.circuit = circuit;
    self.factored_for = None;
  }

  pub fn solve(
    &mut self,
    x: &mut [f64],
    env: &Env,
    tolerances: &Tolerances,
  ) -> Result<usize, SolveError> {
    self.iterate(x, env, tolerances, None)
  }

  pub fn solve_damped(
    &mut self,
    x: &mut [f64],
    env: &Env,
    tolerances: &Tolerances,
  ) -> Result<usize, SolveError> {
    let patient = Tolerances {
      max_iterations: tolerances.max_iterations * DAMPED_ROUNDS,
      ..*tolerances
    };
    let damper = Damper::new(self.circuit.node_count);
    self.iterate(x, env, &patient, Some(damper))
  }

  fn iterate(
    &mut self,
    x: &mut [f64],
    env: &Env,
    tolerances: &Tolerances,
    mut damper: Option<Damper>,
  ) -> Result<usize, SolveError> {
    let circuit = Rc::clone(&self.circuit);
    let linear = circuit.is_linear();
    self.limit_values(x, env, false);
    for iteration in 1..=tolerances.max_iterations {
      self.iterations += 1;
      let limiting = iteration > 1 && self.limit_values(x, env, true);
      let key = (env.coeff, env.gmin, env.source_scale);
      let reuse = linear && self.factored_for == Some(key);
      self.assemble(x, env, !reuse);
      if !reuse {
        self.factored_for = None;
        self
          .solver
          .factor(&self.matrix)
          .map_err(SolveError::Singular)?;
        if linear {
          self.factored_for = Some(key);
        }
      }
      self.solver.solve(&mut self.rhs);

      let mut converged = !limiting;
      for (index, value) in x.iter_mut().enumerate() {
        let full = self.rhs[index];
        let step = match &mut damper {
          Some(damper) if full.is_finite() => damper.shorten(index, full),
          _ => full,
        };
        let next = *value + step;
        if !next.is_finite() {
          return Err(SolveError::Diverged(index));
        }
        let floor = if index < circuit.node_count {
          tolerances.vntol
        } else {
          tolerances.abstol
        };
        if full.abs() > tolerances.reltol * value.abs().max(next.abs()) + floor {
          converged = false;
        }
        *value = next;
      }
      if linear || converged {
        return Ok(iteration);
      }
    }
    Err(SolveError::NoConvergence)
  }
}
