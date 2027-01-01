use std::collections::BTreeMap;

use std::rc::Rc;

use khdl::model::DEFAULT_GMIN;
use serde::Serialize;

use crate::circuit::{Circuit, Env};
use crate::digital::Digital;
use crate::newton::{Newton, SolveError, Tolerances};

#[derive(Clone, Debug)]
pub struct OpOptions {
  pub reltol: f64,
  pub vntol: f64,
  pub abstol: f64,
  pub gmin: f64,
  pub max_iterations: usize,
}

impl Default for OpOptions {
  fn default() -> Self {
    Self {
      reltol: 1e-3,
      vntol: 1e-6,
      abstol: 1e-12,
      gmin: 1e-12,
      max_iterations: 100,
    }
  }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Warning {
  pub instance: String,
  pub message: String,
  pub value: f64,
  pub limit: f64,
  pub time: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct OpResult {
  pub nodes: BTreeMap<String, f64>,
  pub branches: BTreeMap<String, f64>,
  pub currents: BTreeMap<String, Vec<f64>>,
  pub outputs: BTreeMap<String, BTreeMap<String, f64>>,
  pub warnings: Vec<Warning>,
  pub iterations: usize,
}

impl OpOptions {
  pub fn tolerances(&self) -> Tolerances {
    Tolerances {
      reltol: self.reltol,
      vntol: self.vntol,
      abstol: self.abstol,
      max_iterations: self.max_iterations,
    }
  }
}

fn attempt(
  newton: &mut Newton,
  x: &mut [f64],
  env: &Env,
  tolerances: &Tolerances,
) -> Result<(), SolveError> {
  let saved = x.to_vec();
  let outcome = newton.solve(x, env, tolerances).map(|_| ());
  if outcome.is_err() {
    x.copy_from_slice(&saved);
  }
  outcome
}

fn gmin_stepping(
  newton: &mut Newton,
  x: &mut [f64],
  base: &Env,
  tolerances: &Tolerances,
  gmin: f64,
) -> Result<(), SolveError> {
  x.fill(0.0);
  let mut level = 1e-2;
  while level > gmin {
    attempt(
      newton,
      x,
      &Env {
        gmin: level,
        ..*base
      },
      tolerances,
    )?;
    level /= 10.0;
  }
  attempt(newton, x, base, tolerances)
}

fn source_stepping(
  newton: &mut Newton,
  x: &mut [f64],
  base: &Env,
  tolerances: &Tolerances,
) -> Result<(), SolveError> {
  x.fill(0.0);
  attempt(
    newton,
    x,
    &Env {
      source_scale: 0.0,
      ..*base
    },
    tolerances,
  )?;
  let mut scale = 0.0_f64;
  let mut step = 0.1_f64;
  while scale < 1.0 {
    let next = (scale + step).min(1.0);
    match attempt(
      newton,
      x,
      &Env {
        source_scale: next,
        ..*base
      },
      tolerances,
    ) {
      Ok(()) => {
        scale = next;
        step = (step * 1.5).min(0.5);
      }
      Err(SolveError::Singular(index)) => return Err(SolveError::Singular(index)),
      Err(error) => {
        step /= 2.0;
        if step < 1e-4 {
          return Err(error);
        }
      }
    }
  }
  Ok(())
}

pub fn dc_solve(
  newton: &mut Newton,
  x: &mut [f64],
  time: f64,
  options: &OpOptions,
  drives: &[f64],
) -> Result<(), String> {
  let circuit = Rc::clone(&newton.circuit);
  let tolerances = options.tolerances();
  let base = Env {
    drives,
    ..Env::dc(time, options.gmin)
  };
  let plain = attempt(newton, x, &base, &tolerances);
  let error = match plain {
    Ok(()) => return Ok(()),
    Err(SolveError::Singular(index)) => return Err(SolveError::Singular(index).describe(&circuit)),
    Err(error) => error,
  };
  if gmin_stepping(newton, x, &base, &tolerances, options.gmin).is_ok()
    || source_stepping(newton, x, &base, &tolerances).is_ok()
  {
    return Ok(());
  }
  x.fill(0.0);
  if newton.solve_damped(x, &base, &tolerances).is_ok() {
    return Ok(());
  }
  Err(match error {
    SolveError::NoConvergence => {
      format!("No convergence after {} iterations", options.max_iterations)
    }
    other => other.describe(&circuit),
  })
}

pub fn solve_op(circuit: Circuit, options: &OpOptions) -> Result<OpResult, String> {
  let circuit = Rc::new(circuit);
  let mut newton = Newton::new(Rc::clone(&circuit));
  let mut x = vec![0.0; circuit.size()];
  let mut digital = Digital::new(&circuit);
  digital.settle(&mut newton, &mut x, options, true)?;
  Ok(report(&circuit, &x, &digital.drives, newton.iterations))
}

fn report(circuit: &Circuit, x: &[f64], drives: &[f64], iterations: usize) -> OpResult {
  let mut result = OpResult {
    iterations,
    ..OpResult::default()
  };
  for (index, name) in circuit.names.iter().enumerate() {
    let target = if index < circuit.node_count {
      &mut result.nodes
    } else {
      &mut result.branches
    };
    target.insert(name.clone(), x[index]);
  }
  let mut local = Vec::new();
  let mut registers = khdl::vm::Registers::default();
  for device in &circuit.devices {
    circuit.evaluate(
      device,
      &device.plans.probe,
      x,
      &Env {
        drives,
        ..Env::dc(0.0, DEFAULT_GMIN)
      },
      &mut local,
      &mut registers,
    );
    let model = &device.model;
    let mut currents = vec![0.0; model.ports.len()];
    for &(row, reg) in &model.residual {
      if row < currents.len() {
        currents[row] = registers[reg as usize];
      }
    }
    result.currents.insert(device.name.clone(), currents);
    for check in &model.checks {
      let value = registers[check.value as usize];
      let limit = registers[check.max as usize];
      if registers[check.guard as usize] != 0.0 && value > limit {
        result.warnings.push(Warning {
          instance: device.name.clone(),
          message: check.message.clone(),
          value,
          limit,
          time: 0.0,
        });
      }
    }
    if !model.outputs.is_empty() {
      let outputs = model
        .outputs
        .iter()
        .map(|(name, reg)| (name.clone(), registers[*reg as usize]))
        .collect();
      result.outputs.insert(device.name.clone(), outputs);
    }
  }
  result
}
