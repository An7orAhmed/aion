use std::fs;
use std::path::PathBuf;

use khdl::model::{DEFAULT_TEMPERATURE, Model};
use khdl::vm::Inputs;
use khdl::{Diagnostic, ModuleAst, compile, compile_with, parse};

fn library_dir() -> PathBuf {
  PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models")
}

fn compile_one(source: &str) -> Model {
  let mut models = compile(source).unwrap_or_else(|errors| panic!("{errors:#?}"));
  assert_eq!(models.len(), 1);
  models.remove(0)
}

fn errors(source: &str) -> Vec<Diagnostic> {
  compile(source).expect_err("expected errors")
}

fn evaluate(model: &Model, unknowns: &[f64], params: &[f64]) -> (Vec<f64>, Vec<Vec<f64>>) {
  let size = model.unknown_count();
  let mut registers = Vec::new();
  let inputs = Inputs::new(unknowns, params);
  model.program.run(&inputs, &mut registers);
  let mut residual = vec![0.0; size];
  for &(row, reg) in &model.residual {
    residual[row] = registers[reg as usize];
  }
  let mut jacobian = vec![vec![0.0; size]; size];
  for &(row, column, reg) in &model.jacobian {
    jacobian[row][column] = registers[reg as usize];
  }
  (residual, jacobian)
}

#[test]
fn compiles_every_library_model() {
  let sources = library_sources();
  let modules = library_modules(&sources);
  for (path, source) in &sources {
    let models = compile_with(source, &modules).unwrap_or_else(|errors| panic!("{path}: {errors:#?}"));
    assert!(!models.is_empty());
    for model in &models {
      model.resolve_params(&[], DEFAULT_TEMPERATURE).unwrap();
    }
  }
  assert!(sources.len() >= 4);
}

fn library_sources() -> Vec<(String, String)> {
  fs::read_dir(library_dir())
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .map(|path| (path.display().to_string(), fs::read_to_string(&path).unwrap()))
    .collect()
}

fn library_modules(sources: &[(String, String)]) -> Vec<ModuleAst> {
  sources.iter().flat_map(|(_, source)| parse(source).unwrap()).collect()
}

const PAIR: &str = r#"
module half(p, n);
  inout p, n;
  electrical p, n;
  parameter real r = 1k;
  analog I(p, n) <+ V(p, n) / r;
endmodule
"#;

fn with_pair(body: &str) -> Result<Vec<Model>, Vec<Diagnostic>> {
  compile_with(body, &parse(PAIR).unwrap())
}

#[test]
fn instances_flatten_into_one_model() {
  let models = with_pair(
    r#"
module series(a, b);
  inout a, b;
  electrical a, b;
  parameter real r = 2k;
  half #(.r(r / 2)) top (a, mid);
  half bottom (.n(b), .p(mid));
  electrical mid;
endmodule
"#,
  )
  .unwrap_or_else(|errors| panic!("{errors:#?}"));
  let model = &models[0];
  assert_eq!(model.ports, ["a", "b"]);
  assert_eq!(model.node_count(), 3);
  let params = model.resolve_params(&[], DEFAULT_TEMPERATURE).unwrap();
  let (residual, _) = evaluate(model, &[3.0, 0.0, 1.0], &params);
  assert!((residual[0] - 2e-3).abs() < 1e-12);
  assert!((residual[1] + 1e-3).abs() < 1e-12);
  assert!((residual[2] + 1e-3).abs() < 1e-12);
}

#[test]
fn instances_report_bad_use() {
  let wrap = |line: &str| format!("module top(a, b);\n inout a, b;\n electrical a, b;\n {line}\nendmodule\n");
  let message = |line: &str| with_pair(&wrap(line)).expect_err("expected errors")[0].message.clone();
  assert!(message("missing m1 (a, b);").contains("not in the library"));
  assert!(message("half h1 (a);").contains("2 ports, 1 given"));
  assert!(message("half #(.x(1)) h1 (a, b);").contains("no parameter 'x'"));
  assert!(message("half h1 (.q(a), b);").contains("no port 'q'"));
  let looped = compile("module self_ref(a);\n inout a;\n electrical a;\n self_ref inner (a);\nendmodule\n");
  assert!(looped.expect_err("expected errors")[0].message.contains("contains itself"));
}

#[test]
fn resistor_is_linear_with_expected_stamp() {
  let model = compile_one(&fs::read_to_string(library_dir().join("resistor.vams")).unwrap());
  assert!(model.linear);
  assert_eq!(model.ports, ["p", "n"]);
  assert_eq!(model.checks.len(), 1);
  let params = model
    .resolve_params(&[("r".into(), 2000.0)], DEFAULT_TEMPERATURE)
    .unwrap();
  assert_eq!(params, [2000.0, 0.25, 0.0]);
  let (residual, jacobian) = evaluate(&model, &[3.0, 1.0], &params);
  assert_eq!(residual, [1e-3, -1e-3]);
  assert_eq!(jacobian, [[5e-4, -5e-4], [-5e-4, 5e-4]]);
  let info = model.info();
  assert_eq!(info.params[0].default, Some(1000.0));
  assert_eq!(info.params[0].ranges, ["(0, inf)"]);
}

#[test]
fn vsource_adds_branch_unknown() {
  let model = compile_one(&fs::read_to_string(library_dir().join("vsource.vams")).unwrap());
  assert_eq!(model.branches, ["V(p,n)"]);
  assert_eq!(model.unknown_count(), 3);
  assert!(model.linear);
  let params = model.resolve_params(&[], DEFAULT_TEMPERATURE).unwrap();
  let (residual, jacobian) = evaluate(&model, &[5.0, 0.0, 0.1], &params);
  assert_eq!(residual, [0.1, -0.1, 0.0]);
  assert_eq!(
    jacobian,
    [[0.0, 0.0, 1.0], [0.0, 0.0, -1.0], [1.0, -1.0, 0.0]]
  );
}

#[test]
fn ground_model_is_marked() {
  let model = compile_one(&fs::read_to_string(library_dir().join("ground.vams")).unwrap());
  assert!(model.is_ground());
  assert!(model.residual.is_empty());
}

#[test]
fn rejects_out_of_range_overrides() {
  let model = compile_one(&fs::read_to_string(library_dir().join("resistor.vams")).unwrap());
  let error = model
    .resolve_params(&[("r".into(), 0.0)], DEFAULT_TEMPERATURE)
    .unwrap_err();
  assert_eq!(error, "r must be (0, inf)");
  assert!(
    model
      .resolve_params(&[("x".into(), 1.0)], DEFAULT_TEMPERATURE)
      .is_err()
  );
}

const NONLINEAR: &str = r#"
module nl(a, b, c);
  inout a, b, c;
  electrical a, b, c, m;
  ground g;
  parameter real is = 1e-14;
  parameter real k = 2 * is from [0:inf);
  real v, w;
  analog begin
    v = V(a, b);
    w = 0;
    if (v > 0.1)
      w = exp(v / $vt) * is;
    else
      w = v * v * v + sin(v);
    case (k > 1)
      1: I(b, c) <+ tanh(V(b, c)) * k;
      default: I(b, c) <+ atan2(V(b), V(c) + 2) + pow(V(c, g) + 3, 1.5);
    endcase
    I(a, m) <+ w + sqrt(V(a, m) * V(a, m) + 1) - hypot(V(m), 2) / (V(m) + 3);
    I(m) <+ max(V(m), 0.2) + min(abs(V(a)), 0.5) + limexp(V(m, a));
  end
endmodule
"#;

#[test]
fn jacobian_matches_finite_differences() {
  let model = compile_one(NONLINEAR);
  assert!(!model.linear);
  assert_eq!(model.internal, ["m"]);
  let params = model.resolve_params(&[], DEFAULT_TEMPERATURE).unwrap();
  assert_eq!(params, [1e-14, 2e-14]);
  for point in [
    [0.3, 0.05, -0.4, 0.7],
    [-0.2, 0.4, 0.1, -0.3],
    [0.05, -0.1, 0.25, 0.15],
  ] {
    let (_, jacobian) = evaluate(&model, &point, &params);
    for column in 0..point.len() {
      let step = 1e-6;
      let mut high = point;
      let mut low = point;
      high[column] += step;
      low[column] -= step;
      let (up, _) = evaluate(&model, &high, &params);
      let (down, _) = evaluate(&model, &low, &params);
      for row in 0..point.len() {
        let numeric = (up[row] - down[row]) / (2.0 * step);
        let exact = jacobian[row][column];
        assert!(
          (numeric - exact).abs() <= 1e-6 * (1.0 + exact.abs()),
          "d{row}/d{column} at {point:?}: {exact} vs {numeric}"
        );
      }
    }
  }
}

#[test]
fn folds_constant_expressions() {
  let model = compile_one(
    "module c(p, n); inout p, n; electrical p, n; analog I(p, n) <+ V(p, n) * (2 * 3 - 5) + 0 * V(p) + (`M_PI - `M_PI); endmodule",
  );
  assert!(model.linear);
  assert_eq!(model.program.len(), 6);
}

#[test]
fn reports_errors_with_positions() {
  let found = errors(
    "module bad(p);\n  inout p;\n  electrical p;\n  analog I(p, q) <+ foo + idt(V(p));\nendmodule\n",
  );
  let summary: Vec<_> = found
    .iter()
    .map(|error| (error.line, error.column, error.message.as_str()))
    .collect();
  assert_eq!(
    summary,
    [
      (4, 15, "Unknown node 'q'"),
      (4, 21, "Unknown name 'foo'"),
      (4, 27, "'idt' is not supported yet")
    ]
  );
}

#[test]
fn recovers_after_syntax_errors() {
  let found = errors(
    "module a(p);\n  inout p\n  electrical p;\n  parameter real x = ;\nendmodule\nmodule b; endmodule\nmodule b; endmodule\n",
  );
  let lines: Vec<_> = found.iter().map(|error| error.line).collect();
  assert_eq!(lines, [3, 4, 1, 7]);
}

#[test]
fn rejects_conditional_voltage_contribution() {
  let found = errors(
    "module v(p, n); inout p, n; electrical p, n; parameter real x = 1; analog if (x) V(p, n) <+ 1; endmodule",
  );
  assert_eq!(
    found[0].message,
    "Conditional V() contributions are not supported yet"
  );
}

#[test]
fn rejects_bad_default() {
  let found =
    errors("module d(p); inout p; electrical p; parameter real r = 0 from (0:inf); endmodule");
  assert_eq!(found[0].message, "Default value: r must be (0, inf)");
}

#[test]
fn kit_in_reads_live_parameter() {
  let model = compile_one(
    "module s(p, n); inout p, n; electrical p, n; (* kit_live=\"slider\" *) parameter real level = 50 from [0:100]; analog I(p, n) <+ $kit_in(\"level\") * V(p, n); endmodule",
  );
  let (residual, _) = evaluate(&model, &[2.0, 0.0], &[30.0]);
  assert_eq!(residual[0], 60.0);
}

#[test]
fn kit_in_needs_live_parameter() {
  let found = errors(
    "module s(p); inout p; electrical p; parameter real level = 1; analog I(p) <+ $kit_in(\"level\") + $kit_in(\"other\"); endmodule",
  );
  let messages: Vec<_> = found.iter().map(|error| error.message.as_str()).collect();
  assert_eq!(
    messages,
    [
      "$kit_in needs a kit_live parameter named 'level'",
      "$kit_in needs a kit_live parameter named 'other'"
    ]
  );
}
