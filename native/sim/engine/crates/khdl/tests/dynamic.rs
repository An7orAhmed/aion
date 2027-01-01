use std::fs;
use std::path::PathBuf;

use khdl::compile;
use khdl::model::{DEFAULT_TEMPERATURE, Model};
use khdl::vm::Inputs;

fn library_model(name: &str) -> Model {
  let path =
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("../../../library/models/{name}.vams"));
  compile(&fs::read_to_string(path).unwrap())
    .unwrap()
    .remove(0)
}

struct Evaluation {
  residual: Vec<f64>,
  jacobian: Vec<Vec<f64>>,
  registers: Vec<f64>,
}

fn evaluate(model: &Model, inputs: &Inputs) -> Evaluation {
  let size = model.unknown_count();
  let mut registers = Vec::new();
  model.program.run(inputs, &mut registers);
  let mut residual = vec![0.0; size];
  for &(row, reg) in &model.residual {
    residual[row] = registers[reg as usize];
  }
  let mut jacobian = vec![vec![0.0; size]; size];
  for &(row, column, reg) in &model.jacobian {
    jacobian[row][column] = registers[reg as usize];
  }
  Evaluation {
    residual,
    jacobian,
    registers,
  }
}

fn params(model: &Model, overrides: &[(&str, f64)]) -> Vec<f64> {
  let overrides: Vec<(String, f64)> = overrides
    .iter()
    .map(|(name, value)| (name.to_string(), *value))
    .collect();
  model
    .resolve_params(&overrides, DEFAULT_TEMPERATURE)
    .unwrap()
}

fn close(a: f64, b: f64) -> bool {
  (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1e-12)
}

#[test]
fn capacitor_charge_uses_integration_inputs() {
  let model = library_model("capacitor");
  assert!(model.linear);
  assert_eq!(model.charges.len(), 1);
  let values = params(&model, &[]);
  let history = [0.5];
  let inputs = Inputs {
    coeff: 2.0,
    history: &history,
    ..Inputs::new(&[3.0, 1.0], &values)
  };
  let result = evaluate(&model, &inputs);
  assert!(close(result.registers[model.charges[0] as usize], 2e-6));
  assert!(close(result.residual[0], 0.500004));
  assert!(close(result.jacobian[0][0], 2e-6));
  assert!(close(result.jacobian[0][1], -2e-6));
  let dc = evaluate(&model, &Inputs::new(&[3.0, 1.0], &values));
  assert_eq!(dc.residual, [0.0, 0.0]);
}

#[test]
fn inductor_probes_its_branch_current() {
  let model = library_model("inductor");
  assert_eq!(model.branches, ["V(p,n)"]);
  assert!(model.linear);
  let values = params(&model, &[("l", 1e-3)]);
  let history = [0.25];
  let inputs = Inputs {
    coeff: 10.0,
    history: &history,
    ..Inputs::new(&[1.0, 0.0, 0.2], &values)
  };
  let result = evaluate(&model, &inputs);
  assert!(close(result.registers[model.charges[0] as usize], 2e-4));
  assert!(close(result.residual[2], 1.0 - (10.0 * 2e-4 + 0.25)));
  assert_eq!(result.jacobian[2][0], 1.0);
  assert_eq!(result.jacobian[2][1], -1.0);
  assert!(close(result.jacobian[2][2], -0.01));
}

#[test]
fn diode_limit_corrects_residual() {
  let model = library_model("diode");
  assert!(!model.linear);
  assert_eq!(model.limits.len(), 2);
  let values = params(&model, &[]);
  let unknowns = [0.7, 0.0];
  let mut limit_registers = Vec::new();
  model
    .limit_program
    .run(&Inputs::new(&unknowns, &values), &mut limit_registers);
  let limit = &model.limits[0];
  assert_eq!(limit_registers[limit.value as usize], 0.7);
  let vte = limit_registers[limit.args[0] as usize];
  assert!(close(
    vte,
    DEFAULT_TEMPERATURE * 1.380649e-23 / 1.602176634e-19
  ));

  let current = |v: f64| 1e-14 * ((v / vte).exp() - 1.0) + 1e-12 * v;
  let slope = |v: f64| 1e-14 / vte * (v / vte).exp() + 1e-12;
  let delta = [-0.05];
  let inputs = Inputs {
    limits: &delta,
    ..Inputs::new(&unknowns, &values)
  };
  let result = evaluate(&model, &inputs);
  let expected = current(0.65) - slope(0.65) * -0.05;
  assert!(close(result.residual[0], expected));
  assert!(close(result.jacobian[0][0], slope(0.65)));
}

#[test]
fn diode_junction_charge_is_continuous() {
  let model = library_model("diode");
  let values = params(&model, &[("cjo", 1e-12), ("vj", 0.8), ("m", 0.4)]);
  let charge = |v: f64| {
    let mut registers = Vec::new();
    model
      .program
      .run(&Inputs::new(&[v, 0.0], &values), &mut registers);
    registers[model.charges[0] as usize]
  };
  let edge = 0.5 * 0.8;
  assert!((charge(edge - 1e-9) - charge(edge + 1e-9)).abs() < 1e-20);
  let slope = (charge(1e-6) - charge(-1e-6)) / 2e-6;
  assert!((slope - 1e-12).abs() < 1e-17);
}

fn pulse_at(model: &Model, values: &[f64], time: f64) -> (f64, f64) {
  let inputs = Inputs {
    time,
    ..Inputs::new(&[0.0, 0.0, 0.0], values)
  };
  let result = evaluate(model, &inputs);
  let breakpoint = &model.breakpoints[0];
  assert_eq!(result.registers[breakpoint.guard as usize], 1.0);
  (
    -result.residual[2],
    result.registers[breakpoint.value as usize],
  )
}

#[test]
fn pulse_source_reports_value_and_next_corner() {
  let model = library_model("vsource");
  let values = params(
    &model,
    &[
      ("wave", 2.0),
      ("dc", 0.0),
      ("level", 5.0),
      ("rise", 1e-6),
      ("width", 10e-6),
      ("fall", 1e-6),
      ("period", 20e-6),
    ],
  );
  let cases = [
    (0.5e-6, 2.5, 1e-6),
    (5e-6, 5.0, 11e-6),
    (11.5e-6, 2.5, 12e-6),
    (15e-6, 0.0, 20e-6),
    (25e-6, 5.0, 31e-6),
  ];
  for (time, value, next) in cases {
    let (actual, corner) = pulse_at(&model, &values, time);
    assert!(close(actual, value), "{time}: {actual}");
    assert!(close(corner, next), "{time}: {corner}");
  }
}

#[test]
fn sine_source_bounds_step_and_scales() {
  let model = library_model("vsource");
  let values = params(
    &model,
    &[("wave", 1.0), ("dc", 1.0), ("ampl", 2.0), ("freq", 50.0)],
  );
  let inputs = Inputs {
    time: 5e-3,
    source_scale: 0.5,
    ..Inputs::new(&[0.0, 0.0, 0.0], &values)
  };
  let result = evaluate(&model, &inputs);
  assert!(close(-result.residual[2], 0.5 * 3.0));
  let bound = &model.bound_steps[0];
  assert_eq!(result.registers[bound.guard as usize], 1.0);
  assert!(close(result.registers[bound.value as usize], 0.02 / 50.0));
}

#[test]
fn dynamic_errors() {
  let messages = |source: &str| -> Vec<String> {
    compile(source)
      .expect_err("expected errors")
      .into_iter()
      .map(|error| error.message)
      .collect()
  };
  let wrap = |body: &str| {
    format!(
      "module m(p, n);\n  inout p, n;\n  electrical p, n;\n  analog begin\n    {body}\n  end\nendmodule\n"
    )
  };
  assert_eq!(
    messages(&wrap(
      "I(p, n) <+ $limit($limit(V(p, n), \"pnjlim\", 1, 1), \"pnjlim\", 1, 1);"
    )),
    ["$limit cannot be nested"]
  );
  assert_eq!(
    messages(&wrap("I(p, n) <+ $limit(V(p, n), \"bogus\");")),
    ["Unknown limiter 'bogus', use pnjlim or fetlim"]
  );
  assert_eq!(
    messages(&wrap("I(p, n) <+ V(p, n);\n    I(p, n) <+ I(p, n);")),
    ["Current probes need a V() branch, not an I() branch"]
  );
  assert_eq!(
    messages(&wrap("I(p, n) <+ $simparam(\"nope\");")),
    ["Unknown simparam 'nope'"]
  );
}
